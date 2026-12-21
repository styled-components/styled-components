import type { BaseObject, RuleSet } from '../types';
import {
  CLOSE_BRACE,
  COLON,
  COMMA,
  OPEN_BRACE,
  OPEN_PAREN,
  SEMICOLON,
  SLASH,
} from '../utils/charCodes';
import { EMPTY_ARRAY } from '../utils/empties';
import {
  CAN_HOLD_REFERENCE,
  isServerOpaqueReference,
  referenceText,
} from '../utils/serverReference';
import { warnOnce } from '../utils/warnOnce';
import { InterpolationKind, type Root } from './ast';
import {
  type BlockVisitor,
  enterBlock,
  makeCtx,
  normalize,
  readBlock,
  scanQPB,
  SENTINEL_RE,
  STOP_COLON,
  STOP_FIELD,
  trimRange,
} from './scan';

/**
 * Frozen, normalized tagged-template. Constructed once per `styled()` call
 * (lazily, on first render) and reused across every subsequent render.
 * `_css` holds the normalized template text with `\0<n>\0` sentinels.
 * `kinds`/`staticValues` are parallel to `interpolations` for fast dispatch;
 * a `kinds` entry packs the {@link InterpolationKind} in `InterpolationKind.Mask`
 * and sets `InterpolationKind.Standalone` for a block-position slot.
 * `ast` is populated lazily on React Native via `ensureAst` and stays absent on web.
 */
export interface Source {
  /** @internal */
  _css: string;
  /** @internal */
  ast?: Root;
  /** @internal */
  interpolations: ReadonlyArray<unknown>;
  /** @internal */
  kinds: ReadonlyArray<number>;
  /** @internal */
  staticValues: ReadonlyArray<string>;
  /** @internal */
  strings: ReadonlyArray<string>;
}

/**
 * Resolved `${mixin}` fragment. Carried via a parallel side table so
 * the emitter can splice the child's source without re-parsing.
 */
export interface FastPathFragment {
  /** @internal */
  filled: string[];
  /** @internal */
  fragments: (FastPathFragment | null)[] | null;
  source: Source;
}

/**
 * Reconstruct the joined CSS string from `Source.strings` and resolved
 * interpolation values, the text class names hash so they stay stable across
 * server and client. Fragment slots expand recursively.
 */
export function buildHashCSS(
  strings: ReadonlyArray<string>,
  filled: ReadonlyArray<string>,
  fragments?: ReadonlyArray<FastPathFragment | null> | null
): string {
  let out = strings[0] || '';
  for (let i = 0; i < filled.length; i++) {
    const frag = fragments?.[i];
    out +=
      (frag ? buildHashCSS(frag.source.strings, frag.filled, frag.fragments) : filled[i]) +
      (strings[i + 1] || '');
  }
  return out;
}

/**
 * Stringify a fragment for embedded substitution. Trims outer whitespace
 * so multi-line fragment templates flow correctly in mid-value position
 * (e.g. `animation: ${frag} linear`).
 */
export function stringifyEmbeddedFragment(frag: FastPathFragment): string {
  return trimRange(buildHashCSS(frag.source.strings, frag.filled, frag.fragments));
}

let slotKinds: number[];

const slotVisitor: BlockVisitor = {
  onAtRule(_ns, _ne, _ps, _pe, hasBody, c) {
    if (hasBody) enterBlock(c, slotVisitor);
  },
  onDecl() {},
  onRule(_ss, _se, c) {
    enterBlock(c, slotVisitor);
  },
  onSlot(index) {
    slotKinds[index] |= InterpolationKind.Standalone;
  },
};

/**
 * Normalize and classify a template once. The strings and slots interleave as
 * `\0<n>\0` sentinels, and a lightweight `readBlock` scan marks block-position
 * slots with `InterpolationKind.Standalone` without allocating any AST nodes.
 */
export function parseSource(
  strings: ReadonlyArray<string>,
  interpolations: ReadonlyArray<unknown>
): Source {
  const n = interpolations.length;
  let css = strings[0] || '';
  let kinds: ReadonlyArray<number> = EMPTY_ARRAY;
  let staticValues: ReadonlyArray<string> = EMPTY_ARRAY;
  if (n) {
    const k: number[] = [];
    const sv: string[] = [];
    for (let i = 0; i < n; i++) {
      const slot = interpolations[i];
      const t = typeof slot;
      let kind = InterpolationKind.Static;
      let value = '';
      let id: string | undefined;
      if (t === 'string') {
        value = slot as string;
      } else if (t === 'number' || t === 'bigint') {
        value = String(slot);
      } else if (slot == null || slot === false) {
      } else if (CAN_HOLD_REFERENCE && isServerOpaqueReference(slot)) {
        value = referenceText(slot);
      } else if (
        (t === 'function' || t === 'object') &&
        (id = (slot as { styledComponentId?: string }).styledComponentId) !== undefined
      ) {
        value = '.' + id;
      } else if (isCssProduct(slot)) {
        kind = InterpolationKind.Fragment;
      } else {
        kind = t === 'function' ? InterpolationKind.StatelessFn : InterpolationKind.General;
      }
      k[i] = kind;
      sv[i] = value;
      css += '\0' + i + '\0' + (strings[i + 1] || '');
    }
    kinds = k;
    staticValues = sv;
    slotKinds = k;
  }

  const _css = normalize(css);
  if (n) readBlock(makeCtx(_css, n), slotVisitor);

  if (__DEV__) {
    let built = 0;
    let soFar = '';
    for (let i = 0; i < n; i++) {
      if (kinds[i] === InterpolationKind.Fragment) {
        while (built <= i) {
          soFar +=
            built === 0 ? strings[0] || '' : '\0' + (built - 1) + '\0' + (strings[built] || '');
          built++;
        }
        warnSwallowedFragment(
          soFar,
          strings[i] || '',
          (interpolations[i] as { [SOURCE_SLOT]: SourceSlot })[SOURCE_SLOT]
        );
      }
    }
  }
  return { _css, interpolations, kinds, staticValues, strings };
}

/**
 * Per-`RuleSet` template-input + lazy `Source` cache. Stored as a symbol-
 * keyed property on the rules array itself rather than via a `WeakMap`
 * entry: V8 adds a single hidden-class transition for the named slot and
 * skips the per-call weak-entry allocation (~40x cheaper in microbench,
 * same GC story because freeing the rules array drops the symbol slot
 * with it). Holds `[strings, interpolations]` until the first `getSource`
 * parse, then replaces the tuple with the `Source` directly so warm reads
 * skip an array indirection and drop the input tuple.
 */
type SourceSlot = [strings: ReadonlyArray<string>, interpolations: ReadonlyArray<unknown>] | Source;

/** Module-private symbol; users cannot reach it without
 *  `Object.getOwnPropertySymbols`, so the slot is invisible to typical
 *  consumers (iteration, spread, JSON, for..in). */
const SOURCE_SLOT: unique symbol = Symbol();

type RulesWithSlot = ReadonlyArray<unknown> & {
  [SOURCE_SLOT]?: SourceSlot;
};

/**
 * Record a `RuleSet`'s template inputs. The `Source` is lazily produced on
 * first `getSource(rules)` call. Used by the `css\`...\`` constructor.
 */
export function attachSourceInputs<T extends RuleSet<never>>(
  rules: T,
  strings: ReadonlyArray<string>,
  interpolations: ReadonlyArray<unknown>
): T {
  (rules as unknown as { [SOURCE_SLOT]: SourceSlot })[SOURCE_SLOT] = [strings, interpolations];
  return rules;
}

export function isCssProduct(arr: unknown): arr is RulesWithSlot & { [SOURCE_SLOT]: SourceSlot } {
  return Array.isArray(arr) && (arr as RulesWithSlot)[SOURCE_SLOT] !== undefined;
}

function parseAndCache(
  rules: RuleSet<never>,
  strings: ReadonlyArray<string>,
  interpolations: ReadonlyArray<unknown>
): Source {
  const source = parseSource(strings, interpolations);
  if (!Object.isFrozen(rules)) {
    (rules as unknown as { [SOURCE_SLOT]: SourceSlot })[SOURCE_SLOT] = source;
  }
  return source;
}

export function getSource(rules: RuleSet<never>): Source | undefined {
  const slot = (rules as unknown as RulesWithSlot)[SOURCE_SLOT];
  return Array.isArray(slot) ? parseAndCache(rules, slot[0], slot[1]) : slot;
}

/**
 * Synthesize a Source for a RuleSet built outside `css(...)`. Walks the
 * array, accumulating string chunks into template parts and lifting non-
 * string entries to interpolation slots. Idempotent: returns the existing
 * Source when already attached.
 */
export function synthesizeSourceForRuleSet(rules: RuleSet<never>): Source | null {
  const existing = getSource(rules);
  if (existing) return existing;
  const strings: string[] = [];
  const interpolations: unknown[] = [];
  let pending = '';
  const walk = (arr: ReadonlyArray<unknown>): void => {
    for (const chunk of arr) {
      if (chunk == null || chunk === false || chunk === '') continue;
      if (typeof chunk === 'string') pending += chunk;
      else if (Array.isArray(chunk)) walk(chunk);
      else {
        strings.push(pending);
        pending = '';
        interpolations.push(chunk);
      }
    }
  };
  walk(rules);
  strings.push(pending);
  return parseAndCache(rules, strings, interpolations);
}

function slotInputs(slot: SourceSlot): Pick<Source, 'strings' | 'interpolations'> {
  return Array.isArray(slot) ? { strings: slot[0], interpolations: slot[1] } : slot;
}

/**
 * Concatenate two RuleSets' Source inputs into one combined template.
 * Used by `styled(Base)\`...\`` extension on native. The seam between the
 * two arrays joins as a single CSS chunk (no slot bridges them).
 */
export function concatSourceInputs<Props extends BaseObject>(
  combinedRules: RuleSet<Props>,
  baseRules: RuleSet<never>,
  extensionRules: RuleSet<never>
): RuleSet<Props> {
  const baseSlot = (baseRules as unknown as RulesWithSlot)[SOURCE_SLOT];
  const extSlot = (extensionRules as unknown as RulesWithSlot)[SOURCE_SLOT];
  if (baseSlot === undefined || extSlot === undefined) return combinedRules;
  const { strings: baseStrings, interpolations: baseInterpolations } = slotInputs(baseSlot);
  const { strings: extStrings, interpolations: extInterpolations } = slotInputs(extSlot);
  const combinedStrings: string[] = [];
  for (let i = 0; i < baseStrings.length - 1; i++) combinedStrings.push(baseStrings[i]);
  combinedStrings.push((baseStrings[baseStrings.length - 1] || '') + (extStrings[0] || ''));
  for (let i = 1; i < extStrings.length; i++) combinedStrings.push(extStrings[i]);
  const combinedInterpolations: unknown[] = [];
  for (let i = 0; i < baseInterpolations.length; i++) {
    combinedInterpolations.push(baseInterpolations[i]);
  }
  for (let i = 0; i < extInterpolations.length; i++) {
    combinedInterpolations.push(extInterpolations[i]);
  }
  attachSourceInputs(combinedRules, combinedStrings, combinedInterpolations);
  return combinedRules;
}

/**
 * Dev warning for an embedded slot holding a `css\`...\`` fragment whose
 * source carries statements (`;` `{` `}`): the author left out the `;`
 * before it, so the fragment text lands inside the preceding declaration's
 * value. Value-position slots (prefix ends in `:` `,` `(` `/`) are the
 * intended embedded use and stay silent.
 */
function warnSwallowedFragment(sourceSoFar: string, prefix: string, slot: SourceSlot): void {
  const trimmed = prefix.trimEnd();
  const last = trimmed.charCodeAt(trimmed.length - 1);
  if (last === COLON || last === COMMA || last === OPEN_PAREN || last === SLASH) return;
  const strings = Array.isArray(slot) ? slot[0] : slot.strings;
  for (let i = 0; i < strings.length; i++) {
    const s = strings[i];
    for (let j = 0; j < s.length; j++) {
      const c = s.charCodeAt(j);
      if (c === SEMICOLON || c === OPEN_BRACE || c === CLOSE_BRACE) {
        const text = normalize(sourceSoFar);
        const textEnd = text.length;
        let from = 0;
        let k: number;
        while ((k = scanQPB(text, from, textEnd, STOP_FIELD)) < textEnd) {
          from = k + 1;
        }
        const statement = text.slice(from).trim();
        const colon = scanQPB(statement, 0, statement.length, STOP_COLON);
        if (colon >= statement.length) return;
        const property = statement.slice(0, colon).trim().replace(SENTINEL_RE, '${...}');
        warnOnce(
          'fragment-missing-semicolon',
          `a css fragment is interpolated inside the \`${property}\` declaration with no \`;\` before it, so the fragment text becomes part of that declaration's value. Add a \`;\` before the \`\${...}\` interpolation.`,
          statement
        );
        return;
      }
    }
  }
}
