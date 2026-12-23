import { SPECIAL_CASE_PROPS } from '../models/compileNative';
import { classifyRuleNow } from '../parser/nativePlan';
import {
  findMatchingParen,
  splitTopLevelKeyword,
  startsWithBoolKeyword,
  type Tri,
} from './boolCondition';
import { registerSupportsMatcher } from './features/registry';
import { transformDecl } from './transform';
import { runWithWarningsSuppressed } from './transform/dev';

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

const cache = new Map<string, boolean>();

export function matchSupports(condition: string): boolean {
  let hit = cache.get(condition);
  if (hit !== undefined) return hit;
  const result = evalCondition(condition) === true;
  cache.set(condition, result);
  return result;
}

registerSupportsMatcher(matchSupports);

/** Test-only: the cache survives across styled components by design. */
export function resetSupportsCacheForTest(): void {
  cache.clear();
}

const PROP_NAME_RE = /^-?[A-Za-z][A-Za-z0-9-]*$/;
const IMPORTANT_TAIL_RE = /!\s*important\s*$/i;

function evalCondition(input: string): Tri {
  const s = input.trim();
  if (s.length === 0) return null;

  // `not <supports-in-parens>`. The keyword needs trailing whitespace:
  // `not(...)` tokenizes as a function token, which is <general-enclosed>.
  if (startsWithBoolKeyword(s, 'not')) {
    const inner = evalInParens(s.slice(3).trim());
    return inner === null ? null : !inner;
  }

  const split = splitTopLevelKeyword(s);
  if (split === null) return null;
  if (split.op === null) return evalInParens(s);

  let acc = split.op === 'and';
  for (let i = 0; i < split.terms.length; i++) {
    const r = evalInParens(split.terms[i]);
    if (r === null) return null;
    acc = split.op === 'and' ? acc && r : acc || r;
  }
  return acc;
}

function evalInParens(input: string): Tri {
  const s = input.trim();
  if (s.length === 0) return null;

  if (s.charCodeAt(0) === 0x28 /* ( */) {
    // The group must span the whole term.
    if (findMatchingParen(s, 0) !== s.length - 1) return null;
    const inner = s.slice(1, -1).trim();
    const innerSplit = splitTopLevelKeyword(inner);
    // Nested condition forms recurse; everything else is a declaration
    // or <general-enclosed>.
    if (
      startsWithBoolKeyword(inner, 'not') ||
      inner.charCodeAt(0) === 0x28 ||
      innerSplit === null ||
      innerSplit.op !== null
    ) {
      return evalCondition(inner);
    }
    const colon = inner.indexOf(':');
    if (colon !== -1) {
      const prop = inner.slice(0, colon).trim();
      // Anything that is not a plain property name (e.g. a nested
      // function before the colon) is <general-enclosed>: false.
      if (!PROP_NAME_RE.test(prop)) return false;
      let value = inner.slice(colon + 1).trim();
      // "Declaration cannot include semicolon" (grammar-invalid).
      if (value.indexOf(';') !== -1) return null;
      // `!important` is part of <declaration> and does not affect
      // support; any other `!` token invalidates the declaration leaf.
      value = value.replace(IMPORTANT_TAIL_RE, '').trim();
      if (value.indexOf('!') !== -1) return false;
      if (value.length === 0) return false;
      return declarationSupported(prop, value);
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
  const c0 = sel.charCodeAt(0);
  const normalized = c0 === 0x3a || c0 === 0x5b ? `&${sel}` : sel;
  const cls = classifyRuleNow([normalized]);
  if (cls.kind === 'list') {
    for (let i = 0; i < cls.members.length; i++) {
      if (cls.members[i].kind === 'unsupported') return false;
    }
    return cls.members.length > 0;
  }
  return cls.kind !== 'unsupported';
}

/** Dual-emitted and engine-lifted keys handled by the native compiler rather than raw RN style props. */
const ENGINE_SUPPORTED_KEYS = new Set([
  'anchorName',
  'animationName',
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
  'scrollTimelineName',
  'transition',
  'transitionBehavior',
  'transitionDelay',
  'transitionDuration',
  'transitionProperty',
  'transitionTimingFunction',
  'viewTimelineName',
]);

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
  }
  return emitted;
}
