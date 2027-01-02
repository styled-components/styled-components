import { SPECIAL_CASE_PROPS } from '../models/compileNative';
import { classifyRuleNow } from '../parser/nativePlan';
import { splitTopLevelCommas } from '../parser/scan';
import { fifoSet } from '../utils/fifoMap';
import { ANIMATION_LONGHAND_KEYS, TRANSITION_LONGHAND_KEYS } from './animation/types';
import {
  evalBoolCondition,
  findMatchingParen,
  splitTopLevelKeyword,
  startsWithBoolKeyword,
  type Tri,
} from './boolCondition';
import { registerSupportsMatcher } from './features/registry';
import { transformDecl } from './transform';
import { runWithWarningsSuppressed } from './transform/dev';
import { buildResolver, indexOfUnquotedSubstring } from './transform/polyfills/resolvers';

/**
 * Runtime evaluator for `@supports` preludes.
 *
 * A declaration leaf answers "does this
 * engine produce output the platform renders": the declaration runs
 * through the transform pipeline (with dev warnings suppressed, since
 * probing for a gap is the author's intent) and counts as supported when
 * every emitted key lands on an RN style attribute, a component prop the
 * engine lifts, or an engine-implemented sentinel. Handlers validate
 * values to the depth of their own grammar; plain passthrough properties
 * accept any value, mirroring RN's tolerance for unknown enum values.
 *
 * Results are cached per prelude string: conditions are compile-time
 * constants and the matcher runs on the per-render bucket walk.
 */

/**
 * Style keys RN 0.85 understands, extracted from
 * `react-native/Libraries/Components/View/ReactNativeStyleAttributes`
 * (the runtime registry RN itself validates style props against).
 * Regenerate against that file when the RN floor moves.
 */
const RN_STYLE_ATTRIBUTES = new Set([
  'alignContent',
  'alignItems',
  'alignSelf',
  'aspectRatio',
  'backfaceVisibility',
  'backgroundColor',
  'borderBlockColor',
  'borderBlockEndColor',
  'borderBlockStartColor',
  'borderBottomColor',
  'borderBottomEndRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
  'borderBottomStartRadius',
  'borderBottomWidth',
  'borderColor',
  'borderCurve',
  'borderEndColor',
  'borderEndEndRadius',
  'borderEndStartRadius',
  'borderEndWidth',
  'borderLeftColor',
  'borderLeftWidth',
  'borderRadius',
  'borderRightColor',
  'borderRightWidth',
  'borderStartColor',
  'borderStartEndRadius',
  'borderStartStartRadius',
  'borderStartWidth',
  'borderStyle',
  'borderTopColor',
  'borderTopEndRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderTopStartRadius',
  'borderTopWidth',
  'borderWidth',
  'bottom',
  'boxShadow',
  'boxSizing',
  'color',
  'columnGap',
  'cursor',
  'direction',
  'display',
  'elevation',
  'end',
  'experimental_backgroundImage',
  'experimental_backgroundPosition',
  'experimental_backgroundRepeat',
  'experimental_backgroundSize',
  'filter',
  'flex',
  'flexBasis',
  'flexDirection',
  'flexGrow',
  'flexShrink',
  'flexWrap',
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontVariant',
  'fontWeight',
  'gap',
  'height',
  'includeFontPadding',
  'inset',
  'insetBlock',
  'insetBlockEnd',
  'insetBlockStart',
  'insetInline',
  'insetInlineEnd',
  'insetInlineStart',
  'isolation',
  'justifyContent',
  'left',
  'letterSpacing',
  'lineHeight',
  'margin',
  'marginBlock',
  'marginBlockEnd',
  'marginBlockStart',
  'marginBottom',
  'marginEnd',
  'marginHorizontal',
  'marginInline',
  'marginInlineEnd',
  'marginInlineStart',
  'marginLeft',
  'marginRight',
  'marginStart',
  'marginTop',
  'marginVertical',
  'maxHeight',
  'maxWidth',
  'minHeight',
  'minWidth',
  'mixBlendMode',
  'objectFit',
  'opacity',
  'outlineColor',
  'outlineOffset',
  'outlineStyle',
  'outlineWidth',
  'overflow',
  'overlayColor',
  'padding',
  'paddingBlock',
  'paddingBlockEnd',
  'paddingBlockStart',
  'paddingBottom',
  'paddingEnd',
  'paddingHorizontal',
  'paddingInline',
  'paddingInlineEnd',
  'paddingInlineStart',
  'paddingLeft',
  'paddingRight',
  'paddingStart',
  'paddingTop',
  'paddingVertical',
  'pointerEvents',
  'position',
  'resizeMode',
  'right',
  'rowGap',
  'shadowColor',
  'shadowOffset',
  'shadowOpacity',
  'shadowRadius',
  'start',
  'textAlign',
  'textAlignVertical',
  'textDecorationColor',
  'textDecorationLine',
  'textDecorationStyle',
  'textShadowColor',
  'textShadowOffset',
  'textShadowRadius',
  'textTransform',
  'tintColor',
  'top',
  'transform',
  'transformOrigin',
  'userSelect',
  'verticalAlign',
  'width',
  'writingDirection',
  'zIndex',
]);

const SUPPORTS_CACHE_LIMIT = 200;
const cache = new Map<string, boolean>();

export function matchSupports(condition: string): boolean {
  const hit = cache.get(condition);
  if (hit !== undefined) return hit;
  const result = evalCondition(condition) === true;
  fifoSet(cache, condition, result, SUPPORTS_CACHE_LIMIT);
  return result;
}

registerSupportsMatcher(matchSupports);

/** Test-only: the cache survives across styled components by design. */
export function resetSupportsCacheForTest(): void {
  cache.clear();
}

const PROP_NAME_RE = /^(?:--[A-Za-z0-9_-]+|-?[A-Za-z][A-Za-z0-9-]*)$/;
const IMPORTANT_TAIL_RE = /!\s*important\s*$/i;

function evalCondition(input: string): Tri {
  const s = input.trim();
  if (s.length === 0) return null;

  if (startsWithBoolKeyword(s, 'not')) {
    const inner = evalInParens(s.slice(3).trim());
    return inner === null ? null : !inner;
  }

  return evalBoolCondition(s, evalInParens);
}

function hasTopLevelSemicolon(value: string): boolean {
  let depth = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      const quote = c;
      i++;
      while (i < value.length) {
        const d = value.charCodeAt(i);
        if (d === 0x5c) {
          i += 2;
          continue;
        }
        if (d === quote) break;
        i++;
      }
      continue;
    }
    if (c === 0x28 || c === 0x5b || c === 0x7b) depth++;
    else if ((c === 0x29 || c === 0x5d || c === 0x7d) && depth > 0) depth--;
    else if (c === 0x3b && depth === 0) return true;
  }
  return false;
}

function hasUnquotedBang(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      const quote = c;
      i++;
      while (i < value.length) {
        const d = value.charCodeAt(i);
        if (d === 0x5c) {
          i += 2;
          continue;
        }
        if (d === quote) break;
        i++;
      }
      continue;
    }
    if (c === 0x21) return true;
  }
  return false;
}

function evalInParens(input: string): Tri {
  const s = input.trim();
  if (s.length === 0) return null;

  if (s.charCodeAt(0) === 0x28 /* ( */) {
    if (findMatchingParen(s, 0) !== s.length - 1) return null;
    const inner = s.slice(1, -1).trim();
    const startsWithBool = startsWithBoolKeyword(inner, 'not') || inner.charCodeAt(0) === 0x28;
    const colon = inner.indexOf(':');
    const prop = !startsWithBool && colon !== -1 ? inner.slice(0, colon).trim() : '';
    if (prop.length > 0 && PROP_NAME_RE.test(prop)) {
      let value = inner.slice(colon + 1).trim();
      if (hasTopLevelSemicolon(value)) return null;
      // `!important` is part of <declaration> and does not affect
      // support; any other `!` token invalidates the declaration leaf.
      value = value.replace(IMPORTANT_TAIL_RE, '').trim();
      if (hasUnquotedBang(value)) return false;
      if (value.length === 0) return false;
      return declarationSupported(prop, value);
    }
    const innerSplit = splitTopLevelKeyword(inner);
    if (startsWithBool || innerSplit === null || innerSplit.op !== null) {
      const r = evalCondition(inner);
      return r === null ? false : r;
    }
    // `( <ident> <any-value>? )` is <general-enclosed>: false.
    return false;
  }

  const open = s.indexOf('(');
  if (
    open > 0 &&
    PROP_NAME_RE.test(s.slice(0, open)) &&
    findMatchingParen(s, open) === s.length - 1
  ) {
    if (s.slice(0, open).toLowerCase() === 'selector') {
      return selectorSupported(s.slice(open + 1, -1).trim());
    }
    return false;
  }
  return null;
}

function selectorSupported(sel: string): boolean {
  if (sel.length === 0) return false;
  const parts = splitTopLevelCommas(sel, false);
  if (parts.length === 0) return false;
  const normalized: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i].trim();
    if (part.length === 0) return false;
    const c0 = part.charCodeAt(0);
    normalized.push(c0 === 0x3a || c0 === 0x5b ? `&${part}` : part);
  }
  const cls = classifyRuleNow(normalized);
  if (cls.kind === 'list') {
    for (let i = 0; i < cls.members.length; i++) {
      if (cls.members[i].kind === 'unsupported') return false;
    }
    return cls.members.length > 0;
  }
  return cls.kind !== 'unsupported';
}

const ENGINE_SUPPORTED_KEYS = new Set([
  ...ANIMATION_LONGHAND_KEYS,
  ...TRANSITION_LONGHAND_KEYS,
  'accentColor',
  'anchorName',
  'backgroundBlendMode',
  'backgroundImage',
  'backgroundPosition',
  'backgroundRepeat',
  'backgroundSize',
  'colorScheme',
  'containerName',
  'containerType',
  'fieldSizing',
  'positionAnchor',
  'scrollTimelineAxis',
  'scrollTimelineName',
  'transition',
  'viewTimelineAxis',
  'viewTimelineInset',
  'viewTimelineName',
]);

const RN_ENUM_KEYWORDS: Readonly<Record<string, ReadonlySet<string>>> = {
  alignContent: new Set([
    'center',
    'flex-end',
    'flex-start',
    'space-around',
    'space-between',
    'space-evenly',
    'stretch',
  ]),
  alignItems: new Set(['baseline', 'center', 'flex-end', 'flex-start', 'stretch']),
  alignSelf: new Set(['auto', 'baseline', 'center', 'flex-end', 'flex-start', 'stretch']),
  boxSizing: new Set(['border-box', 'content-box']),
  display: new Set(['contents', 'flex', 'none']),
  flexDirection: new Set(['column', 'column-reverse', 'row', 'row-reverse']),
  flexWrap: new Set(['nowrap', 'wrap', 'wrap-reverse']),
  justifyContent: new Set([
    'center',
    'flex-end',
    'flex-start',
    'space-around',
    'space-between',
    'space-evenly',
  ]),
  overflow: new Set(['hidden', 'scroll', 'visible']),
  pointerEvents: new Set(['auto', 'box-none', 'box-only', 'none']),
  position: new Set(['absolute', 'fixed', 'relative', 'static', 'sticky']),
  userSelect: new Set(['all', 'auto', 'contain', 'none', 'text']),
};

const VALID_NOOP_VALUES: Readonly<Record<string, ReadonlySet<string>>> = {
  caret: new Set(['auto']),
  'caret-color': new Set(['auto']),
  'max-height': new Set(['initial', 'unset']),
  'max-width': new Set(['initial', 'unset']),
  'text-wrap': new Set(['auto', 'auto wrap', 'wrap', 'wrap auto']),
  'text-wrap-mode': new Set(['wrap']),
  'text-wrap-style': new Set(['auto']),
  'white-space': new Set(['normal']),
  'z-index': new Set(['initial', 'unset']),
};

function isValidNoOpDeclaration(prop: string, value: string): boolean {
  const allowed = VALID_NOOP_VALUES[prop.trim().toLowerCase()];
  if (allowed === undefined) return false;
  return allowed.has(value.trim().toLowerCase().replace(/\s+/g, ' '));
}

function declarationSupported(prop: string, value: string): boolean {
  const partial = runWithWarningsSuppressed(() => transformDecl(prop, value));
  let emitted = false;
  for (const key in partial) {
    emitted = true;
    if (
      !RN_STYLE_ATTRIBUTES.has(key) &&
      !ENGINE_SUPPORTED_KEYS.has(key) &&
      SPECIAL_CASE_PROPS[key] === undefined &&
      !key.startsWith('__sc') &&
      !key.startsWith('--')
    ) {
      return false;
    }
    const allowed = RN_ENUM_KEYWORDS[key];
    if (allowed !== undefined) {
      const v = partial[key];
      if (
        typeof v !== 'string' ||
        (!allowed.has(v.toLowerCase()) &&
          indexOfUnquotedSubstring(v, 'var(', 0) === -1 &&
          buildResolver(v, key) === null)
      ) {
        return false;
      }
    }
  }
  return emitted || isValidNoOpDeclaration(prop, value);
}
