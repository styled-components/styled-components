import type KeyframesClass from '../models/Keyframes';
import type { CompiledKeyframes } from '../models/Keyframes';
import type StyleSheet from '../sheet';
import type { Compiler, RuleSet } from '../types';
import { AT } from '../utils/charCodes';
import { fifoSet } from '../utils/fifoMap';
import getComponentName from '../utils/getComponentName';
import { KEYFRAMES_SYMBOL } from '../utils/isKeyframes';
import isPlainObject from '../utils/isPlainObject';
import { objectToCSS } from '../utils/objectToCSS';
import { warnOnce } from '../utils/warnOnce';
import {
  InterpolationKind,
  type Node,
  NodeKind,
  type Root,
  type StaticAtRuleNode,
  type StaticDeclNode,
  type StaticNode,
  type StaticRoot,
  type StaticRuleNode,
  type TemplateValue,
} from './ast';
import { ensureAst, parse } from './parser';
import {
  isCustomProperty,
  normalize,
  staysOneField,
  STOP_COMMA,
  trimRange,
  wholeStatements,
} from './scan';
import {
  type FastPathFragment,
  getSource,
  isCssProduct,
  type Source,
  staticSlotValue,
  stringifyEmbeddedFragment,
} from './source';
import { compileWebSource, type EmitOptions } from './web-compile';

export { buildHashCSS, type FastPathFragment } from './source';
export { compileWebSource as compileWebFilled } from './web-compile';

/**
 * True when any slot in a fast-path fragments buffer resolved to a fragment.
 * A plain for-loop, not `.some()`: this runs on the per-render fast path and
 * must stay monomorphic so V8 inlines it at each call site.
 */
export function hasAnyFragment(fragments: (FastPathFragment | null)[]): boolean {
  for (let i = 0; i < fragments.length; i++) {
    if (fragments[i] !== null) return true;
  }
  return false;
}

/**
 * Resolve `Source` slots into a `string[]`. Dispatches on pre-classified
 * `kinds` so the hot path skips per-slot typeof checks.
 *
 * `outBuffer` is reused to keep warm renders allocation-free.
 * `compiler` + `outKeyframes` are both required to resolve `${kf}` slots;
 * the parser is pure, callers consume the buffer through their own
 * generate->inject pipeline. Absence of either bails on kf interpolation.
 * `outFragments` receives `${mixin}` slot resolutions for fragment splicing.
 *
 * Returns `null` on any shape that has no text form; the caller renders no
 * styles for it. The slots after one still run, since each may call hooks.
 */
export function evaluateForFastPath(
  source: Source,
  fillContext: unknown,
  outBuffer: string[] | undefined,
  compiler: Compiler | undefined,
  outFragments: (FastPathFragment | null)[],
  outKeyframes?: CompiledKeyframes[]
): string[] | null {
  const interps = source.interpolations;
  const n = interps.length;
  if (n === 0) {
    outFragments.length = 0;
    return EMPTY_FILLED;
  }
  const kinds = source.kinds;
  const statics = source.staticValues;
  const filled = outBuffer || [];
  if (filled.length > n) filled.length = n;
  if (outFragments.length > n) outFragments.length = n;
  let hasText = true;
  for (let i = 0; i < n; i++) {
    outFragments[i] = null;
    const rawKind = kinds[i];
    const kind = rawKind & InterpolationKind.Mask;
    if (kind === InterpolationKind.Static) {
      filled[i] = statics[i];
      continue;
    }

    const stateless = kind === InterpolationKind.StatelessFn;
    const slot = stateless ? (interps[i] as (ctx: unknown) => unknown)(fillContext) : interps[i];
    const resolved =
      typeof slot === 'string'
        ? slot
        : resolveInterpolation(slot, fillContext, compiler, outKeyframes);
    if (typeof resolved === 'string') {
      filled[i] = resolved;
    } else if (resolved === null) {
      if (
        __DEV__ &&
        stateless &&
        typeof slot === 'object' &&
        slot !== null &&
        !Array.isArray(slot) &&
        !isPlainObject(slot)
      ) {
        const name = getComponentName(interps[i] as never);
        warnOnce(
          'non-styled-selector',
          `${name} is not a styled component and cannot be referred to via component selector. Wrap it with styled() first. See https://styled-components.com/docs/advanced#referring-to-other-components for more details.`,
          name
        );
      }
      filled[i] = '';
      hasText = false;
    } else if (rawKind & InterpolationKind.Standalone) {
      outFragments[i] = resolved;
      filled[i] = '';
    } else {
      filled[i] = stringifyEmbeddedFragment(resolved);
    }
  }
  return hasText ? filled : null;
}

const EMPTY_FILLED: string[] = [];

/** A slot's text with nothing to add to a selector: empty, or a falsy number from `${count && mixin}`. */
const holdsNothing = (text: string): boolean => text === '' || text === '0' || text === 'NaN';

/**
 * Resolve a `css\`...\`` fragment slot into a `FastPathFragment`. The child's
 * interpolations evaluate against the parent's fill context so nested function
 * slots see the same props and theme. Returns `null` when the child lacks a
 * Source or any nested slot bails.
 */
function resolveFragment(
  rules: ReadonlyArray<unknown>,
  fillContext: unknown,
  compiler?: Compiler,
  outKeyframes?: CompiledKeyframes[]
): FastPathFragment | null {
  const source = getSource(rules as RuleSet<never>);
  if (!source) return null;
  const fragments: (FastPathFragment | null)[] = [];
  const filled = evaluateForFastPath(
    source,
    fillContext,
    undefined,
    compiler,
    fragments,
    outKeyframes
  );
  return (
    filled && { _src: source, filled, fragments: hasAnyFragment(fragments) ? fragments : null }
  );
}

const esc = (s: string): string => (s.indexOf('\0') === -1 ? s : s.replace(/\0/g, '\0\0'));

/**
 * Build a per-instance cache key from resolved interpolation values. NUL-tagged
 * delimiters with doubled embedded NULs keep keys injective across slot counts,
 * compiler prefixes, and nested fragments.
 *
 * The top-level 1-slot fast path returns `filled[0]` directly when there is no
 * prefix, fragment, or embedded NUL, reusing the slot's flat string identity so
 * V8's cached string hash stays warm across renders. Every encoded key starts
 * with `\0`, keeping the two forms disjoint.
 */
export function buildInterpKey(
  filled: ReadonlyArray<string>,
  fragments: ReadonlyArray<FastPathFragment | null> | null | undefined,
  prefix: string | null = ''
): string {
  if (prefix === '' && filled.length === 1 && !fragments?.[0] && filled[0].indexOf('\0') === -1) {
    return filled[0];
  }
  let key = prefix === null ? '' : '\0' + esc(prefix);
  for (let i = 0; i < filled.length; i++) {
    const frag = fragments?.[i];
    if (frag) {
      key += '\0{';
      for (const s of frag._src.strings) key += '\0;' + esc(s);
      key += buildInterpKey(frag.filled, frag.fragments, null) + '\0}';
    } else {
      key += '\0:' + esc(filled[i]);
    }
  }
  return key;
}

/**
 * Test wrapper: evaluate + emit in one call. Production renders split
 * the steps so per-instance caches can lookup between evaluate and emit.
 * `sheet`, when supplied, receives any `${kf}`-collected keyframes; matches
 * the real generate->inject contract that production callers implement.
 * @internal
 */
export function compileWeb(
  source: Source,
  fillContext: unknown,
  parentSelector: string,
  options?: EmitOptions,
  sheet?: StyleSheet,
  compiler?: Compiler
): string[] | null {
  const fragments: (FastPathFragment | null)[] = [];
  const keyframes: CompiledKeyframes[] = [];
  const filled = evaluateForFastPath(
    source,
    fillContext,
    undefined,
    compiler,
    fragments,
    keyframes
  );
  if (filled === null) return null;
  if (sheet) {
    for (const kf of keyframes) {
      if (!sheet.hasNameForId(kf.id, kf.name)) {
        sheet.insertRules(kf.id, kf.name, kf.rules);
      }
    }
  }
  return compileWebSource(
    source,
    filled,
    parentSelector,
    options,
    fragments.length ? fragments : null
  );
}

function resolveInterpolation(
  slot: unknown,
  fillContext: unknown,
  compiler?: Compiler,
  outKeyframes?: CompiledKeyframes[]
): string | FastPathFragment | null {
  const staticVal = staticSlotValue(slot);
  if (staticVal !== undefined) return staticVal;
  const t = typeof slot;
  if (t === 'symbol') return null;
  if (!__NATIVE__ && KEYFRAMES_SYMBOL in (slot as object)) {
    if (!compiler || !outKeyframes) return null;
    const compiled = (slot as KeyframesClass).compile(compiler);
    outKeyframes.push(compiled);
    return compiled.name;
  }
  if (isCssProduct(slot)) return resolveFragment(slot, fillContext, compiler, outKeyframes);

  if (Array.isArray(slot)) {
    let text = '';
    for (const el of slot) {
      const item = resolveInterpolation(el, fillContext, compiler, outKeyframes);
      if (item === null) return null;
      text += typeof item === 'string' ? item : stringifyEmbeddedFragment(item);
    }
    return text;
  }
  if (t === 'function') {
    return resolveInterpolation(
      (slot as (ctx: unknown) => unknown)(fillContext),
      fillContext,
      compiler,
      outKeyframes
    );
  }
  const toText = (slot as object).toString;
  if (toText && toText !== Object.prototype.toString) return String(slot);
  return isPlainObject(slot) ? objectToCSS(slot, fillContext) : null;
}

/**
 * Replace structural splices in node fields ({@link TemplateValue})
 * with their resolved string forms; lift `InterpolationNode` slots into
 * spliced siblings (string fragments or pre-parsed `${mixin}` ASTs).
 * Used by React Native only; tree-shaken out of web bundles.
 */
export function fillAst(
  nodes: Root,
  filled: ReadonlyArray<string>,
  fragments?: ReadonlyArray<FastPathFragment | null> | null
): StaticRoot {
  let out: StaticNode[] | null = null;
  let head = '';
  let headStart = 0;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (out && head && node.kind === NodeKind.Rule) {
      const selectors = joinSelectors(node.selectors, filled);
      const first = node.selectors[0];
      const startsWithSlot = typeof first !== 'string' && !first.chunks[0];
      if (
        (!startsWithSlot || staysOneField(normalize(selectors))) &&
        !atRuleEnds(head, selectors)
      ) {
        out.length = headStart;
        const rule = fillHead(head + selectors, fillAst(node.children, filled, fragments));
        for (let j = 0; j < rule.length; j++) out.push(rule[j]);
        head = '';
        continue;
      }
    }

    const filledNode = fillNode(node, filled, fragments);
    if (out === null && (filledNode as Node) === node) continue;
    if (out === null) out = nodes.slice(0, i) as StaticNode[];

    if (node.kind !== NodeKind.Interpolation || node.ended) {
      head = '';
    } else if (i + 1 < nodes.length && nodes[i + 1].kind !== NodeKind.Decl) {
      const fragment = fragments?.[node.index];
      const text = slotHeadText(
        fragment ? stringifyEmbeddedFragment(fragment) : filled[node.index],
        nodes[i + 1]
      );
      if (text === null) {
        head = '';
      } else if (text) {
        if (!head) headStart = out.length;
        head += text + ' ';
      }
    }

    if (Array.isArray(filledNode)) {
      for (let j = 0; j < filledNode.length; j++) out.push(filledNode[j]);
    } else if (filledNode !== undefined) {
      out.push(filledNode);
    }
  }
  return out === null ? (nodes as StaticRoot) : out;
}

function slotHeadText(value: string, next: Node): string | null {
  const text = trimRange(value);
  if (holdsNothing(text)) return '';

  const first = next.kind === NodeKind.Rule ? next.selectors[0] : '';
  const named = /^[\w-]+\s*:(\s?)/.exec(text);
  return !staysOneField(text) ||
    normalize(text) !== text ||
    (named &&
      (named[1] || !'*.#['.includes((typeof first === 'string' ? first : first.chunks[0])[0])))
    ? null
    : text;
}

function atRuleEnds(value: string, after: string): boolean {
  return /^@\S+\s+\S/.test(value) && !/^\s*(?:,|$)|^[\w\s-]*\(/.test(after);
}

function fillNode(
  node: Node,
  filled: ReadonlyArray<string>,
  fragments: ReadonlyArray<FastPathFragment | null> | null | undefined
): StaticNode | StaticNode[] | undefined {
  if (!node.dyn) return node as StaticNode;

  switch (node.kind) {
    case NodeKind.Decl: {
      const propRaw = realize(node.prop, filled);
      const valueRaw = realize(node.value, filled);
      if (propRaw === null || valueRaw === null) {
        return parseValue(fieldText(node.prop, filled) + ':' + fieldText(node.value, filled));
      }

      const prop = typeof node.prop !== 'string' ? trimRange(propRaw) : propRaw;
      if (!prop) return undefined;
      const custom = isCustomProperty(prop);
      const value = typeof node.value === 'string' ? valueRaw : trimRange(valueRaw);
      if (!value && !custom) return undefined;
      const decl: StaticDeclNode = { kind: NodeKind.Decl, prop, value };
      if (__NATIVE__) decl.dyn = true;
      return decl;
    }
    case NodeKind.Rule: {
      const children = fillAst(node.children, filled, fragments);
      const filledSelectors: string[] = [];
      for (let i = 0; i < node.selectors.length; i++) {
        const field = node.selectors[i];
        const sel = realize(field, filled, STOP_COMMA);
        const bare = sel === null || typeof field === 'string' ? null : trimRange(sel);
        if (sel === null || bare?.charCodeAt(0) === AT) {
          const first = node.selectors[0];
          const headText = joinSelectors(node.selectors, filled);
          let lead = '';
          if (typeof first !== 'string') {
            for (let k = 0; k < first.slots.length && !first.chunks[k]; k++) {
              const text = filled[first.slots[k]];
              if (!text || holdsNothing(trimRange(text))) {
                lead += text;
                continue;
              }
              const nextLead = lead + text;
              if (
                /[;}]\s*$/.test(normalize(text)) ||
                atRuleEnds(text, headText.slice(nextLead.length))
              ) {
                lead = nextLead;
                continue;
              }
              break;
            }
          }
          return parseValue(lead).concat(fillHead(headText.slice(lead.length), children));
        }
        if (bare === null || node.selectors.length === 1 || !holdsNothing(bare)) {
          filledSelectors.push(bare ?? sel);
        }
      }
      if (!filledSelectors.length) return undefined;
      const rule: StaticRuleNode = { children, kind: NodeKind.Rule, selectors: filledSelectors };
      if (__NATIVE__) rule.dyn = true;
      return rule;
    }
    case NodeKind.AtRule: {
      const children = node.children === null ? null : fillAst(node.children, filled, fragments);
      const prelude = realize(node.prelude, filled);
      if (typeof node.name !== 'string' || prelude === null) {
        const head = '@' + fieldText(node.name, filled) + ' ' + fieldText(node.prelude, filled);
        return children === null ? parseValue(head + ';') : fillHead(head, children);
      }
      const atRule: StaticAtRuleNode = {
        children,
        kind: NodeKind.AtRule,
        name: node.name,
        prelude,
      };
      if (__NATIVE__) atRule.dyn = true;
      return atRule;
    }
    case NodeKind.Interpolation: {
      const frag = fragments?.[node.index];
      return frag
        ? fillAst(ensureAst(frag._src), frag.filled, frag.fragments)
        : filled[node.index]
          ? parseValue(filled[node.index])
          : undefined;
    }
  }
}

function fillHead(head: string, children: StaticRoot): StaticNode[] {
  const nodes = parseValue(head + '{}');
  const block = staysOneField(normalize(head)) ? nodes[nodes.length - 1] : undefined;
  if (
    block &&
    ((block.kind === NodeKind.Rule && !block.children.length && block.selectors.join('')) ||
      (block.kind === NodeKind.AtRule && block.children?.length === 0))
  ) {
    return nodes
      .slice(0, -1)
      .concat(__NATIVE__ ? { ...block, children, dyn: true } : { ...block, children });
  }

  if (__DEV__) {
    const shown = head.slice(0, 80);
    warnOnce(
      'value-ended-head',
      `An interpolated value leaves "${shown}" with no selector or condition for the block after it, so that block was dropped. Write the selector or condition whole, with no \`;\`, before the \`{\`.`,
      shown
    );
  }
  return nodes.filter(node => node.kind !== NodeKind.AtRule || node.children !== null);
}

function joinSelectors(
  selectors: ReadonlyArray<string | TemplateValue>,
  filled: ReadonlyArray<string>
): string {
  return selectors.map(s => fieldText(s, filled)).join(',');
}

/** Splice the filled values between a field's pre-extracted chunks. */
export function fieldText(field: string | TemplateValue, filled: ReadonlyArray<string>): string {
  if (typeof field === 'string') return field;
  const { chunks, slots } = field;
  let out = chunks[0];
  for (let i = 0; i < slots.length; i++) {
    out += filled[slots[i]] + chunks[i + 1];
  }
  return out;
}

function realize(
  field: string | TemplateValue,
  filled: ReadonlyArray<string>,
  stop?: number
): string | null {
  if (typeof field === 'string') return field;
  const out = fieldText(field, filled);
  return staysOneField(out, stop) ? out : null;
}

let valueCache: Map<string, StaticRoot> | undefined;

function parseValue(s: string): StaticRoot {
  const cache = valueCache || (valueCache = new Map());
  const cached = cache.get(s);
  if (cached !== undefined) return cached;

  const parsed = parse(wholeStatements(s));
  fifoSet(cache, s, parsed, 200);
  return parsed;
}
