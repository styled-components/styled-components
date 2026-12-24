import type { Dict } from '../../../types';
import type { KeyboardInsets, ResolveEnv, Resolver, SafeAreaInsets } from '../../resolverTypes';
import * as $ from '../../../utils/charCodes';
import { warnOnce } from '../dev';
import { isSafeThemePath } from '../sanitize';
import { tokenize, tokenizeFunctionArgs } from '../tokenize';
import { Token, TokenKind } from '../tokens';
import { fifoSet } from '../../../utils/fifoMap';
import { getKeyboardInsetsSnapshot } from '../../keyboardInsets';
import { getCssPropertyRegistration } from '../../propertyRegistry';
import { matchMedia } from '../../responsive';
import {
  evalBoolCondition,
  findMatchingParen,
  startsWithBoolKeyword,
  type Tri,
} from '../../boolCondition';
import { getAnchorPack, getColorMathPack, getSupportsMatcher } from '../../features/registry';
import { isSingleTokenColorArg } from '../shorthandHelpers';
import { INHERIT_SENTINEL_PREFIX } from './cssWideKeywords';
import {
  clampNumericResult,
  clampToRange,
  expandBareParens,
  identToNumeric,
  MathRange,
  mathRangeOf,
  NumericResult,
  numericResultToRn,
  resolveStaticMathFunction,
  scaleUnit,
  unifyUnits,
} from './mathFns';

export type { KeyboardInsets, ResolveEnv, Resolver, SafeAreaInsets };

/**
 * Escape a string so it can ride a sentinel fallback unmolested by the
 * tokenizer's terminator scan (whitespace / comma / slash). Used by
 * `createTheme.native` when it builds `\0<prefix>:<path>:<fallback>`
 * sentinels for leaf values that may contain those chars (typical
 * example: `'rgba(0,0,0,0.4)'`). Inverse of {@link unescapeSentinelFallback}.
 *
 * Escape lead is `\x01` (Start of Heading), an ASCII control byte that
 * never appears in CSS source, followed by a single ASCII letter that
 * codes the original char. The lead itself is escaped as `\x01x` so the
 * scheme is round-trippable.
 */
export function escapeSentinelFallback(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x01) out += '\x01x';
    else if (c === 0x20) out += '\x01s';
    else if (c === 0x09) out += '\x01t';
    else if (c === 0x0a) out += '\x01n';
    else if (c === 0x0d) out += '\x01r';
    else if (c === 0x2c) out += '\x01c';
    else if (c === 0x2f) out += '\x01f';
    else out += s[i];
  }
  return out;
}

/**
 * Inverse of {@link escapeSentinelFallback}. Fast-path returns the
 * input unchanged when no escape lead is present (the common case;
 * atomic leaves like numbers / hex colors don't carry escapes).
 */
function unescapeSentinelFallback(s: string): string {
  if (s.indexOf('\x01') === -1) return s;
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c !== 0x01) {
      out += s[i];
      continue;
    }
    const next = i + 1 < s.length ? s.charCodeAt(i + 1) : 0;
    if (next === 0x73 /* s */) out += ' ';
    else if (next === 0x74 /* t */) out += '\t';
    else if (next === 0x6e /* n */) out += '\n';
    else if (next === 0x72 /* r */) out += '\r';
    else if (next === 0x63 /* c */) out += ',';
    else if (next === 0x66 /* f */) out += '/';
    else if (next === 0x78 /* x */) out += '\x01';
    else {
      // Unknown escape; preserve the lead byte so the bug surfaces
      // visibly rather than being silently rewritten.
      out += s[i];
      continue;
    }
    i++;
  }
  return out;
}

// Number form `-?(?:\d+(?:\.\d+)?|\.\d+)` matches `123`, `123.45`, `.45`,
// and the negatives. Unambiguous (no overlap between branches) so the
// engine can't backtrack on long digit runs;closes CodeQL polynomial
// redos finding from PR #5735.
// Viewport-percentage length units. Default `v*` maps to the large
// viewport size; on RN small/large/dynamic all collapse to env.media
// (no URL-bar surface to differentiate). The inline / block forms (vi /
// vb) resolve to width / height in horizontal-tb (Yoga's only
// writing-mode).
const VP_UNIT_RE =
  /^(-?(?:\d+(?:\.\d+)?|\.\d+))(vw|vh|vi|vb|vmin|vmax|svw|svh|svi|svb|svmin|svmax|lvw|lvh|lvi|lvb|lvmin|lvmax|dvw|dvh|dvi|dvb|dvmin|dvmax)$/i;
const CQ_UNIT_RE = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(cqw|cqh|cqmin|cqmax|cqi|cqb)$/i;
// Font-relative lengths. `rem` and `rlh` anchor at the root; `em` and
// `lh` at the parent. RN has no DOM cascade; values come from
// {@link ResolveEnv.rootFontSize / fontSize / lineHeight}, populated by
// NativeStyleContext at render time.
//
// `rem` / `rlh` must come BEFORE `em` / `lh` in the alternation so
// Font-relative units: cascade-anchored (em / lh, parent) or root-anchored
// (rem / rlh, root). Font-metric forms (ex / cap / ch / ic and their
// r-variants) have no measurable glyph metrics on RN and fall through to
// fixed approximations in fontRelativeResolver. Alternation listed
// longest-first so `12rem` matches rem not `12r` + `em`.
const REM_UNIT_RE = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(rcap|rch|rex|ric|rem|rlh|cap|ch|em|ex|ic|lh)$/i;
const FALLBACK_UNIT_RE = /^-?(?:\d+(?:\.\d+)?|\.\d+)([a-z%]+)$/i;
const LENGTH_LITERAL_RE = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(px)?$/;
const NUMERIC_RE = /^(-?(?:\d+(?:\.\d+)?|\.\d+))([a-z%]*)$/i;

/**
 * Inspect a style-object value. If it references a pattern that must be
 * resolved at render time, return a {@link Resolver}. Otherwise `null`.
 *
 * `compileNative.extractResolvers` calls this for each base-style
 * value at compile time and stores the returned Resolvers on the
 * compiled bucket; the StyledNativeComponent render path then runs
 * them against the current env via {@link applyResolvers}.
 */
export function buildResolver(value: unknown, prop?: string): Resolver | null {
  if (typeof value !== 'string') return null;
  if (value.length === 0) return null;

  const c0 = value.charCodeAt(0);

  // Relative-size font-size sentinel emitted by the font shorthand.
  // `\0+` = larger, `\0-` = smaller. Resolved against env.fontSize at
  // render time so the same value lands on web, iOS, and Android.
  if (value.length === 2 && c0 === 0) {
    const c1 = value.charCodeAt(1);
    if (c1 === 0x2b /* + */) return env => relativeSize(env.fontSize, 1);
    if (c1 === 0x2d /* - */) return env => relativeSize(env.fontSize, -1);
  }

  // CSS-wide `inherit` / `unset` sentinel emitted by `cssWideKeywords.ts`.
  if (c0 === 0 && value.startsWith(INHERIT_SENTINEL_PREFIX)) {
    return cascadeInheritResolver(value.slice(INHERIT_SENTINEL_PREFIX.length));
  }

  // `font-weight: bolder | lighter` relative to inherited weight.
  const lc = c0 | 0x20;
  if (prop === 'fontWeight' && (lc === 0x62 /* b */ || lc === 0x6c) /* l */) {
    const lowerWeight = value.toLowerCase();
    if (lowerWeight === 'bolder' || lowerWeight === 'lighter') {
      const isBolder = lowerWeight === 'bolder';
      return env => resolveRelativeFontWeight(env.fontWeight, isBolder);
    }
  }

  // Whole-value `currentColor` (ASCII case-insensitive).
  if (
    value.length === 12 &&
    (c0 === 0x63 /* c */ || c0 === 0x43) /* C */ &&
    value.toLowerCase() === 'currentcolor'
  ) {
    return prop === 'color' ? parentCurrentColorResolver : currentColorResolver;
  }

  // createTheme placeholder; `\0<prefix>:<path>:<fallback>`. A whole-value
  // placeholder reaches here only when its theme value is not text.
  if (c0 === 0 && findSentinelTerminator(value, 0) === value.length) {
    return themeResolver(value);
  }

  // Viewport / container units start with a digit, `-`, `+`, or `.`. Skip
  // both regex tests for everything else (colors, idents, percent strings),
  // which dominate real-world base-dict contents.
  if ((c0 >= $.DIGIT_0 && c0 <= $.DIGIT_9) || c0 === $.HYPHEN || c0 === $.DOT || c0 === $.PLUS) {
    const vp = VP_UNIT_RE.exec(value);
    if (vp !== null) return viewportResolver(parseFloat(vp[1]), vp[2].toLowerCase());
    const cq = CQ_UNIT_RE.exec(value);
    if (cq !== null) return containerResolver(parseFloat(cq[1]), cq[2].toLowerCase());
    const rem = REM_UNIT_RE.exec(value);
    if (rem !== null) {
      return fontRelativeResolver(parseFloat(rem[1]), rem[2].toLowerCase());
    }
  }

  // Math functions (`calc`, `clamp`, `min`, `max`);when arms are entirely
  // static and same-unit, the static fold in transformDecl picks them up
  // before we get here. Two platform-divergent paths:
  //
  // • Web: static-mixed-unit expressions (e.g. `calc(33% - 5px)`) pass
  //   through to the browser's CSS engine, which resolves `%` against the
  //   real containing block at paint time;strictly more accurate than
  //   anything we could compute. Dynamic-arm calcs (env(), viewport
  //   units) fully evaluate via `mathFnResolver`.
  // • Native: Yoga can't parse calc strings, so `mathFnResolver` always
  //   evaluates with `NATIVE_MATH_OPTS`, which resolves each `%` against
  //   the nearest container's width (`env.container.width`) or the
  //   viewport (`env.media.width`) as a fallback. To get pixel-exact
  //   resolution, set `container-type: inline-size` on the layout root;
  //   otherwise calc resolves against viewport (close for top-level
  //   layouts, slightly off for nested cards).
  const lower = hasUpperInPrefix(value, 18) ? value.toLowerCase() : value;
  const lc0 = lower.charCodeAt(0);

  if (lc0 === 0x63 /* c */) {
    if (lower.startsWith('calc(') || lower.startsWith('clamp(') || lower.startsWith('cos(')) {
      return resolveMathFn(value, prop);
    }
    if (
      lower.startsWith('color-mix(') ||
      lower.startsWith('color(') ||
      lower.startsWith('contrast-color(')
    ) {
      return colorFnResolver(value);
    }
  }
  if (lc0 === 0x6d /* m */) {
    if (lower.startsWith('min(') || lower.startsWith('max(') || lower.startsWith('mod(')) {
      return resolveMathFn(value, prop);
    }
  }

  // Color functions (`oklch`, `oklab`, `lch`, `lab`);same shape: static
  // fold in transformDecl handles fully-literal channels; dynamic arms
  // (sibling-index(), env()) defer to colorFnResolver which substitutes + re-converts.
  if (lc0 === 0x6f /* o */ && (lower.startsWith('oklch(') || lower.startsWith('oklab('))) {
    return colorFnResolver(value);
  }

  // Non-numeric prefix; `light-dark(` and `lch`/`lab` color fns share `l`.
  if (lc0 === 0x6c /* l */) {
    if (lower.startsWith('light-dark(')) {
      const ld = lightDarkResolver(value, prop);
      if (ld !== null) return ld;
    }
    if (lower.startsWith('log(')) return resolveMathFn(value, prop);
    if (lower.startsWith('lch(') || lower.startsWith('lab(')) return colorFnResolver(value);
  }
  if (lc0 === 0x65 /* e */) {
    if (lower.startsWith('env(')) return envResolver(value, prop);
    if (lower.startsWith('exp(')) return resolveMathFn(value, prop);
  }

  if (lc0 === 0x72 /* r */) {
    if (lower.startsWith('round(line-width,')) return lineWidthRoundResolver(value);
    if (lower.startsWith('round(') || lower.startsWith('rem(')) return resolveMathFn(value, prop);
    if (lower.startsWith('random-item(')) return randomItemResolver(value, prop);
    if (lower.startsWith('random(')) return randomResolver(value, prop);
    if (lower.startsWith('rgb(') && hasRelativeFromPrefixInline(value, 3))
      return colorFnResolver(value);
    if (lower.startsWith('rgba(') && hasRelativeFromPrefixInline(value, 4))
      return colorFnResolver(value);
  }

  // Relative from-forms of hsl()/hsla()/hwb() route to colorFnResolver
  // for the same reason; absolute forms stay un-resolved for RN.
  if (lc0 === 0x68 /* h */) {
    if (lower.startsWith('hypot(')) return resolveMathFn(value, prop);
    if (
      (lower.startsWith('hsl(') || lower.startsWith('hwb(')) &&
      hasRelativeFromPrefixInline(value, 3)
    ) {
      return colorFnResolver(value);
    }
    if (lower.startsWith('hsla(') && hasRelativeFromPrefixInline(value, 4))
      return colorFnResolver(value);
  }

  // Tree-counting functions take no arguments; exact match only so a
  // malformed `sibling-index(2)` stays invalid.
  if (lc0 === 0x73 /* s */) {
    if (lower === 'sibling-index()') return siblingIndexResolver;
    if (lower === 'sibling-count()') return siblingCountResolver;
    if (lower.startsWith('sin(') || lower.startsWith('sqrt(') || lower.startsWith('sign(')) {
      return resolveMathFn(value, prop);
    }
  }

  if (lc0 === 0x74 /* t */ && lower.startsWith('tan(')) {
    return resolveMathFn(value, prop);
  }

  if (lc0 === 0x70 /* p */ && (lower.startsWith('pow(') || lower.startsWith('progress('))) {
    return resolveMathFn(value, prop);
  }

  if (lc0 === 0x69 /* i */) {
    if (lower.startsWith('if(')) return ifResolver(value, prop);
    if (lower.startsWith('inherit(')) return inheritResolver(value, prop);
  }

  if (lc0 === 0x66 /* f */ && lower.startsWith('first-valid(')) {
    return firstValidResolver(value, prop);
  }

  if (lc0 === 0x61 /* a */) {
    if (
      lower.startsWith('abs(') ||
      (prop === undefined &&
        (lower.startsWith('asin(') ||
          lower.startsWith('acos(') ||
          lower.startsWith('atan(') ||
          lower.startsWith('atan2(')))
    ) {
      return resolveMathFn(value, prop);
    }
    if (lower.startsWith('attr(')) {
      const r = attrResolver(value, prop);
      if (r !== null) return r.resolve;
    }
    // anchor() / anchor-size() need the destination property for the
    // spec's axis rules, so they only resolve when the caller knows it.
    if (prop !== undefined && lower.startsWith('anchor-size(')) {
      const r = getAnchorPack()?.buildAnchorResolver(value, prop, true) ?? null;
      if (r !== null) return r;
    } else if (prop !== undefined && lower.startsWith('anchor(')) {
      const r = getAnchorPack()?.buildAnchorResolver(value, prop, false) ?? null;
      if (r !== null) return r;
    }
  }

  // Multi-token values containing an embedded `light-dark(...)` call
  // (e.g. `box-shadow: 0 4px 8px light-dark(rgba(0,0,0,.2), rgba(255,255,255,.1))`).
  // The top-level dispatchers above only fire when the call IS the whole
  // value; here we substitute each call in place so the assembled string
  // reaches the layout / paint engine with concrete colors.
  if (value.indexOf('light-dark(') !== -1) {
    const r = embeddedLightDarkResolver(value);
    if (r !== null) return r;
  }

  // Embedded `currentColor` inside compound values (e.g. `box-shadow: 0 2px 4px currentColor`).
  if (value.length > 12 && CURRENT_COLOR_RE.test(value)) {
    return embeddedCurrentColorResolver(value);
  }

  return null;
}

const CURRENT_COLOR_RE = /(?:^|[^a-z0-9_-])currentcolor(?![a-z0-9_-])/i;

function effectiveColorScheme(env: ResolveEnv): 'light' | 'dark' | null | undefined {
  return env.colorScheme === 'light' || env.colorScheme === 'dark'
    ? env.colorScheme
    : env.media.colorScheme;
}

function defaultColorForEnv(env: ResolveEnv): string {
  return effectiveColorScheme(env) === 'dark' ? '#ffffff' : '#000000';
}

const currentColorResolver: Resolver = env =>
  env.color ?? env.parentColor ?? defaultColorForEnv(env);

const parentCurrentColorResolver: Resolver = env => env.parentColor ?? defaultColorForEnv(env);

function embeddedCurrentColorResolver(value: string): Resolver {
  const re = new RegExp(CURRENT_COLOR_RE.source, 'gi');
  return env => {
    const color = env.color ?? env.parentColor ?? defaultColorForEnv(env);
    return value.replace(re, match => {
      const idx = match.toLowerCase().indexOf('currentcolor');
      return match.slice(0, idx) + color;
    });
  };
}

function parseInheritedFontWeight(raw: string | number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const s = raw.trim().toLowerCase();
    if (s === 'normal') return 400;
    if (s === 'bold') return 700;
    const n = parseFloat(s);
    if (Number.isFinite(n)) return n;
  }
  return 400;
}

function resolveRelativeFontWeight(raw: string | number | undefined, bolder: boolean): string {
  const w = parseInheritedFontWeight(raw);
  if (w < 350) return bolder ? '400' : '100';
  if (w < 550) return bolder ? '700' : '100';
  if (w < 750) return bolder ? '900' : '400';
  return bolder ? '900' : '700';
}

function cascadeInheritResolver(key: string): Resolver | null {
  switch (key) {
    case 'color':
      return parentCurrentColorResolver;
    case 'colorScheme':
      return env => env.colorScheme ?? null;
    case 'direction':
      return env => env.direction;
    case 'fontFamily':
      return env => env.fontFamily ?? null;
    case 'fontSize':
      return env => env.fontSize;
    case 'fontStyle':
      return env => env.fontStyle ?? null;
    case 'fontWeight':
      return env => (env.fontWeight !== undefined ? String(env.fontWeight) : null);
    case 'letterSpacing':
      return env => env.letterSpacing ?? null;
    case 'lineHeight':
      return env => env.lineHeight;
    case 'textAlign':
      return env => env.textAlign ?? null;
    case 'textTransform':
      return env => env.textTransform ?? null;
    default:
      return null;
  }
}

/**
 * RN dimensions can't carry ±∞ or NaN;they would silently collapse to
 * 0, which is the worst kind of bug to debug. Catch the spec-defined
 * keywords at math-fn entry, warn the developer, and drop the
 * declaration. The regex requires non-ident-char boundaries so
 * substrings like `infinityPlanet` or `infinity-mode` don't trigger.
 */
const UNSUPPORTED_MATH_KEYWORD_RE = /(?:^|[^a-z0-9_-])(-?infinity|nan)(?![a-z0-9_-])/i;

/** True when the value names `infinity`, `-infinity` or `NaN`, which the math resolver warns about on its own. */
export function mentionsUnsupportedMathKeyword(value: string): boolean {
  return UNSUPPORTED_MATH_KEYWORD_RE.test(value);
}

function bailOnUnsupportedKeyword(value: string): boolean {
  const m = UNSUPPORTED_MATH_KEYWORD_RE.exec(value);
  if (m === null) return false;
  if (__DEV__) {
    warnOnce(
      'native-math-keyword',
      `\`${m[1]}\` cannot be used as a React Native dimension. Use a finite value instead, such as a large px value or a viewport unit.`,
      m[1].toLowerCase()
    );
  }
  return true;
}

function resolveMathFn(value: string, prop?: string): Resolver | null {
  if (bailOnUnsupportedKeyword(value)) return null;
  // Bare grouping parens are equivalent to nested `calc()`. Our tokenizer
  // doesn't emit Paren tokens; the cheapest path to grouping support is
  // to rewrite bare `(...)` as `calc(...)` before tokenization so the
  // existing nested-calc support handles them.
  const opts = prop !== undefined ? { ...NATIVE_MATH_OPTS, prop } : NATIVE_MATH_OPTS;
  const r = mathFnResolver(expandBareParens(value), opts);
  if (r === null) return null;
  // The range lookup runs once here, so a property without one adds nothing per render.
  const range = prop === undefined ? undefined : mathRangeOf(prop);
  if (range === undefined) return r;
  return env => clampMathResult(r(env), range);
}

/** A resolved math value held to the property's range; a percentage string holds to the lower bound, the only bound a length-percentage property has. */
function clampMathResult(v: number | string | null, range: MathRange): number | string | null {
  if (typeof v === 'number') return clampToRange(v, range);
  if (v !== null && v.charCodeAt(v.length - 1) === $.PERCENT && parseFloat(v) < range.min) {
    return range.min + '%';
  }
  return v;
}

function hasUpperInPrefix(v: string, endExclusive: number): boolean {
  const limit = v.length < endExclusive ? v.length : endExclusive;
  for (let i = 0; i < limit; i++) {
    const c = v.charCodeAt(i);
    if (c >= 0x41 && c <= 0x5a) return true;
  }
  return false;
}

function findMatchingClose(s: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      i = skipString(s, i, c);
      continue;
    }
    if (c === $.OPEN_PAREN) depth++;
    else if (c === $.CLOSE_PAREN) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Advance past a `'…'` / `"…"` string literal that begins at `i`,
 *  returning the index of the closing quote (`i` if unterminated, in
 *  which case the caller naturally walks to end-of-string). Honors
 *  `\<x>` CSS string escapes. */
function skipString(s: string, i: number, quote: number): number {
  const len = s.length;
  let j = i + 1;
  while (j < len) {
    const c = s.charCodeAt(j);
    if (c === 0x5c) {
      j += 2;
      continue;
    }
    if (c === quote) return j;
    j++;
  }
  return j;
}

const NATIVE_MATH_OPTS: BuildOpts = {
  resolvePercent: env => {
    const c = env.container;
    if (c !== null) {
      // Container exists but is pending its first measurement
      // (width === 0). Return null to drop the calc declaration for
      // one frame so the descendant auto-sizes rather than resolving
      // against the viewport; viewport-fallback over-sized
      // descendants and triggered un-recoverable flex-wrap overflow
      // on Android (Yoga didn't re-flow after the published width
      // arrived). After the first onLayout publishes, width is
      // positive and the calc resolves normally.
      return c.width > 0 ? c.width : null;
    }
    const w = env.media.width;
    return w > 0 ? w : null;
  },
};

/**
 * Resolve a viewport-percentage length. The four variants (default v*,
 * sv*, lv*, dv*) are independent on the web but collapse to a single
 * value on RN;no URL-bar surface, so dynamic = small = large = layout
 * viewport. Inline (`vi`) and block (`vb`) resolve to width / height
 * respectively in horizontal-tb writing-mode (Yoga's only mode).
 */
function viewportResolver(n: number, unit: string): Resolver {
  // Strip the variant prefix so the suffix decides the axis. `vmin`
  // / `vmax` keep the full ident (they have no axis suffix).
  const u =
    unit.length > 2 && (unit[0] === 's' || unit[0] === 'l' || unit[0] === 'd')
      ? unit.slice(1)
      : unit;
  return env => {
    const { width: w, height: h } = env.media;
    switch (u) {
      case 'vw':
      case 'vi': // inline axis = width in horizontal-tb
        return (n * w) / 100;
      case 'vh':
      case 'vb': // block axis = height in horizontal-tb
        return (n * h) / 100;
      case 'vmin':
        return (n * Math.min(w, h)) / 100;
      case 'vmax':
        return (n * Math.max(w, h)) / 100;
      default:
        return n;
    }
  };
}

/**
 * Font-relative length resolver: `rem`, `rlh`, `em`, `lh`. Multiplies
 * the numeric value by the appropriate cascade slot on render. RN has
 * no DOM cascade, so values come from {@link ResolveEnv.rootFontSize}
 * (rem / rlh anchor at root) and {@link ResolveEnv.fontSize} /
 * {@link ResolveEnv.lineHeight} (em / lh anchor at parent), populated
 * by NativeStyleContext at the boundary.
 *
 * `rlh` resolution: spec ties it to the root's line-height; v7 today
 * tracks only one cascade.lineHeight (parent-anchored), so `rlh` and
 * `lh` resolve identically at the root and increasingly diverge inside
 * a tree that overrides line-height on descendants. Track in
 * `project_known_open_issues.md` if the divergence matters for a real
 * use case.
 */
// Font-metric approximations, used because RN exposes no glyph metrics.
const EX_FRACTION = 0.5;
const CAP_FRACTION = 0.7;
const CH_FRACTION = 0.5;
const IC_FRACTION = 1.0;

function fontRelativeResolver(n: number, unit: string): Resolver {
  switch (unit) {
    case 'rem':
      return env => n * env.rootFontSize;
    case 'rlh':
      // See header note: today this matches lh once cascade.lineHeight
      // is propagated; spec-correct root-only behavior needs a
      // separate ResolveEnv.rootLineHeight slot.
      return env => n * env.lineHeight;
    case 'em':
      return env => n * env.fontSize;
    case 'lh':
      return env => n * env.lineHeight;
    case 'ex':
      return env => n * env.fontSize * EX_FRACTION;
    case 'cap':
      return env => n * env.fontSize * CAP_FRACTION;
    case 'ch':
      return env => n * env.fontSize * CH_FRACTION;
    case 'ic':
      return env => n * env.fontSize * IC_FRACTION;
    case 'rex':
      return env => n * env.rootFontSize * EX_FRACTION;
    case 'rcap':
      return env => n * env.rootFontSize * CAP_FRACTION;
    case 'rch':
      return env => n * env.rootFontSize * CH_FRACTION;
    case 'ric':
      return env => n * env.rootFontSize * IC_FRACTION;
    default:
      return env => n;
  }
}

const ABSOLUTE_SIZE_RAMP = [9, 10, 13, 16, 18, 24, 32, 48];
const RELATIVE_SIZE_FACTOR = 1.2;

// With-B form is intentionally unmatched; falls through to string passthrough.
const LINE_WIDTH_RE = /^round\(\s*line-width\s*,\s*([+-]?\d+(?:\.\d+)?)(px)?\s*\)$/i;

function lineWidthRoundResolver(value: string): Resolver | null {
  const m = LINE_WIDTH_RE.exec(value);
  if (m === null) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  return env => snapAsLineWidth(n, env.media.pixelRatio);
}

// snap-as-line-width: integer device pixels pass through; sub-device-pixel
// snaps to ±1 device pixel preserving sign; otherwise truncates toward
// zero to the nearest integer device pixel.
function snapAsLineWidth(cssPx: number, pixelRatio: number): number {
  const devicePx = cssPx * pixelRatio;
  if (Number.isInteger(devicePx)) return cssPx;
  const absDev = devicePx < 0 ? -devicePx : devicePx;
  if (absDev < 1) return (devicePx < 0 ? -1 : 1) / pixelRatio;
  return Math.trunc(devicePx) / pixelRatio;
}

function relativeSize(inherited: number, direction: 1 | -1): number {
  for (let i = 0; i < ABSOLUTE_SIZE_RAMP.length; i++) {
    if (ABSOLUTE_SIZE_RAMP[i] === inherited) {
      const next = i + direction;
      if (next >= 0 && next < ABSOLUTE_SIZE_RAMP.length) return ABSOLUTE_SIZE_RAMP[next];
      break;
    }
  }
  return direction === 1 ? inherited * RELATIVE_SIZE_FACTOR : inherited / RELATIVE_SIZE_FACTOR;
}

function containerResolver(n: number, unit: string): Resolver {
  return env => {
    // No eligible query container falls back to the small viewport size
    // for that axis. On RN the layout viewport is the small viewport (no
    // URL-bar surface to produce dvh/svh divergence), so env.media is
    // the correct fallback container size.
    //
    // Pending containers (width === 0 && height === 0, set by
    // `ContainerPublisher` before its first onLayout) defer to null so
    // the cq-bearing declaration drops for one frame, mirroring the
    // calc(%) defer behavior in `NATIVE_MATH_OPTS`.
    const c = env.container;
    if (c !== null && c.width === 0 && c.height === 0) return null;
    const w = c !== null ? c.width : env.media.width;
    const h = c !== null ? c.height : env.media.height;
    switch (unit) {
      case 'cqw':
      case 'cqi': // inline axis; horizontal in horizontal-tb (Yoga's only mode)
        return (n * w) / 100;
      case 'cqh':
      case 'cqb': // block axis; vertical in horizontal-tb (Yoga's only mode)
        return (n * h) / 100;
      case 'cqmin':
        return (n * Math.min(w, h)) / 100;
      case 'cqmax':
        return (n * Math.max(w, h)) / 100;
      default:
        return n;
    }
  };
}

/**
 * Resolver for `light-dark()`.
 *
 * Both color and image forms are accepted; mixing one image and one
 * color is a parse-time error and we return null so the caller drops
 * the declaration.
 *
 * Used color scheme determines the branch: "light or unknown" → first
 * arg, "dark" → second arg. We treat any non-`dark` value (including
 * undefined / null from a misconfigured Appearance API) as "unknown"
 * → first arg.
 *
 * Branches are parsed through {@link buildResolver} so they can
 * contain env(), viewport units, nested light-dark, or any other
 * render-time-resolvable expression. Argument-count and empty-
 * branch validation reject 0 / 1 / 3+ args and empty branches.
 */
function lightDarkResolver(value: string, prop?: string): Resolver | null {
  if (findMatchingClose(value, 'light-dark('.length - 1) !== value.length - 1) return null;
  const inner = value.slice('light-dark('.length, -1).trim();
  const commaIdx = singleTopLevelCommaIdx(inner);
  if (commaIdx === -1) return null;
  const light = inner.slice(0, commaIdx).trim();
  const dark = inner.slice(commaIdx + 1).trim();
  if (light.length === 0 || dark.length === 0) return null;
  // Mixing image + color forms is a parse-time error.
  if (isImageBranch(light) !== isImageBranch(dark)) return null;
  const lightR = buildResolver(light, prop);
  const darkR = buildResolver(dark, prop);
  // Dynamic branches (env(), viewport units, nested resolvers) evaluate
  // at render time; the OS color-scheme change re-renders via the
  // Appearance listener.
  return env => {
    const isDark = effectiveColorScheme(env) === 'dark';
    if (isDark) return darkR !== null ? darkR(env) : dark;
    return lightR !== null ? lightR(env) : light;
  };
}

/**
 * Categorize a `light-dark()` branch as <image>-form. The image form
 * accepts `<image> | none` where `<image>` is any value matching the
 * CSS Image type: `url()`, gradient functions (linear / radial / conic,
 * plus repeating-*), `image-set()`, `image()`, `cross-fade()`,
 * `element()`, `paint()`. Any other value (named color, hex, rgb,
 * calc, etc.) is treated as the color form.
 *
 * Nested `light-dark()` calls are currently classified as color form
 * (the common case); a nested light-dark whose own branches are
 * images would slip past this check, but visually inconsistent
 * rendering in that edge case is preferable to false rejections.
 */
function isImageBranch(s: string): boolean {
  if (s === 'none') return true;
  return (
    s.startsWith('url(') ||
    s.startsWith('linear-gradient(') ||
    s.startsWith('radial-gradient(') ||
    s.startsWith('conic-gradient(') ||
    s.startsWith('repeating-linear-gradient(') ||
    s.startsWith('repeating-radial-gradient(') ||
    s.startsWith('repeating-conic-gradient(') ||
    s.startsWith('image-set(') ||
    s.startsWith('image(') ||
    s.startsWith('cross-fade(') ||
    s.startsWith('element(') ||
    s.startsWith('paint(')
  );
}

/**
 * Compound-value resolver for strings that EMBED one or more
 * `light-dark(...)` calls (e.g. `box-shadow: 0 4px 8px
 * light-dark(rgba(0,0,0,.2), rgba(255,255,255,.1))`). The top-level
 * dispatch in {@link buildResolver} only catches values that ARE a
 * single light-dark call; this scanner finds embedded calls (top-level
 * or nested inside other functions) and substitutes each in place at
 * render time so the assembled string reaches RN with concrete colors.
 *
 * Boundary detection: only treats `light-dark(` as a function call when
 * the preceding char is whitespace, comma, slash, paren, or
 * start-of-string, so `mylight-dark(...)` (an identifier ending in `light-dark`) doesn't
 * trigger. Returns null when no calls are found or any call's body is
 * malformed (caller drops the decl).
 */
function embeddedLightDarkResolver(value: string): Resolver | null {
  const calls: Array<{ start: number; end: number; resolver: Resolver }> = [];
  const NEEDLE = 'light-dark(';
  let cursor = 0;
  while (cursor < value.length) {
    const idx = value.indexOf(NEEDLE, cursor);
    if (idx === -1) break;
    if (idx > 0) {
      const prev = value.charCodeAt(idx - 1);
      const isBoundary =
        prev === 0x20 || // space
        prev === 0x09 || // tab
        prev === 0x0a || // \n
        prev === 0x0d || // \r
        prev === 0x2c || // ,
        prev === 0x28 || // (
        prev === 0x2f; //   /
      if (!isBoundary) {
        cursor = idx + 1;
        continue;
      }
    }
    // Find the matching close paren, respecting nested parens inside
    // the call's body (e.g. `light-dark(rgba(...), rgba(...))`).
    const endIdx = findMatchingClose(value, idx + NEEDLE.length - 1);
    if (endIdx === -1) return null;
    const callStr = value.substring(idx, endIdx + 1);
    const r = lightDarkResolver(callStr);
    if (r === null) return null;
    calls.push({ start: idx, end: endIdx + 1, resolver: r });
    cursor = endIdx + 1;
  }
  if (calls.length === 0) return null;
  return env => {
    let out = '';
    let pos = 0;
    for (let i = 0; i < calls.length; i++) {
      const c = calls[i];
      if (pos < c.start) out += value.substring(pos, c.start);
      const v = c.resolver(env);
      if (v === null) return null;
      out += typeof v === 'number' ? String(v) : v;
      pos = c.end;
    }
    if (pos < value.length) out += value.substring(pos);
    return out;
  };
}

/**
 * `env(<name>[, <fallback>])`. Currently recognizes the safe-area-inset
 * family. Falls back to the literal fallback (if provided) or null for
 * everything else, which the caller interprets as "drop".
 */
function envResolver(value: string, prop?: string): Resolver | null {
  const inner = value.slice('env('.length, -1).trim();
  const commaIdx = topLevelCommaIdx(inner);
  const name = (commaIdx === -1 ? inner : inner.slice(0, commaIdx)).trim();
  // A bare comma signals "fallback was passed as empty". An empty
  // fallback substitutes the empty value, which makes the declaration
  // invalid at computed-value time;drop it instead of shipping an
  // empty string to RN. `null` here marks "no fallback".
  let fallback = commaIdx === -1 ? null : inner.slice(commaIdx + 1).trim();
  if (fallback === '') fallback = null;

  // The fallback may itself be another env(), light-dark(),
  // viewport unit, or static literal. Build a resolver if it's dynamic;
  // otherwise pre-parse the static literal.
  const fallbackR = fallback === null ? null : buildResolver(fallback, prop);
  const fallbackValue: number | string | null =
    fallbackR !== null ? null : fallback === null ? null : parseLengthLiteral(fallback);

  switch (name) {
    case 'safe-area-inset-top':
      return env => env.insets.top;
    case 'safe-area-inset-right':
      return env => env.insets.right;
    case 'safe-area-inset-bottom':
      return env => env.insets.bottom;
    case 'safe-area-inset-left':
      return env => env.insets.left;
    case 'keyboard-inset-top':
      return env => (env.keyboardInsets ?? getKeyboardInsetsSnapshot()).top;
    case 'keyboard-inset-right':
      return env => (env.keyboardInsets ?? getKeyboardInsetsSnapshot()).right;
    case 'keyboard-inset-bottom':
      return env => (env.keyboardInsets ?? getKeyboardInsetsSnapshot()).bottom;
    case 'keyboard-inset-left':
      return env => (env.keyboardInsets ?? getKeyboardInsetsSnapshot()).left;
    case 'keyboard-inset-width':
      return env => (env.keyboardInsets ?? getKeyboardInsetsSnapshot()).width;
    case 'keyboard-inset-height':
      return env => (env.keyboardInsets ?? getKeyboardInsetsSnapshot()).height;
    case 'preferred-text-scale':
      return env => env.media.fontScale;
    default:
      if (fallbackR !== null) return fallbackR;
      return () => fallbackValue;
  }
}

/**
 * Module-level sentinel marking the closure-local single-slot cache as
 * empty (no previous theme observed). Shared across every themeResolver
 * closure so we don't allocate a fresh marker per resolver.
 */
const NO_THEME_SEEN: object = {};

/** The own-property value at a split dot path of the theme, or `undefined` when any step is missing. */
function readThemePath(theme: ResolveEnv['theme'] | undefined, keys: string[]): unknown {
  let v: unknown = theme;
  for (let i = 0; i < keys.length; i++) {
    if (v == null || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, keys[i])) {
      return undefined;
    }
    v = Reflect.get(v, keys[i]);
  }
  return v;
}

/**
 * Resolves a createTheme placeholder whose theme value is not text (a
 * `PlatformColor` object): substitution leaves those in the style.
 */
function themeResolver(value: string): Resolver | null {
  const firstColon = value.indexOf(':', 1);
  if (firstColon === -1) return null;
  const secondColon = value.indexOf(':', firstColon + 1);
  const path =
    secondColon === -1 ? value.slice(firstColon + 1) : value.slice(firstColon + 1, secondColon);
  const rawFallback = secondColon === -1 ? '' : value.slice(secondColon + 1);
  if (!isSafeThemePath(path)) return null;
  // Decode escape sequences once at construction. The resolver is the only
  // consumer of fallback at render time, so this never re-runs per render.
  const fallback = unescapeSentinelFallback(rawFallback);
  const keys = path.split('.');

  // Single-slot identity cache. Theme is the only env field this resolver
  // reads, so caching `(theme identity → resolved value)` short-circuits the
  // dot-path walk on every render where the theme reference hasn't changed.
  // Within a typical app theme is allocated once per createTheme + persists
  // across renders, so the hit rate is dominated by re-renders.
  let lastTheme: object = NO_THEME_SEEN;
  let lastResult: number | string | null = fallback;

  return env => {
    if (env.theme === lastTheme) return lastResult;
    const v = readThemePath(env.theme, keys);
    // Known gap: the public `Resolver` type is narrower than what a ThemeProvider override can supply (a `PlatformColor` object, for example).
    const out = v === undefined || v === null ? fallback : (v as number | string);
    lastTheme = env.theme;
    lastResult = out;
    return out;
  };
}

/** `;`, `{`, or `}`: what ends a declaration or opens a rule. */
const isDeclarationBreak = (c: number): boolean => c === 0x3b || c === 0x7b || c === 0x7d;

/** Where a createTheme placeholder ends, or where a theme value breaks into a second declaration. */
function findValueEnd(text: string, start: number, inAtom: boolean): number {
  let depth = 0;
  let quote = 0;
  for (let i = start; i < text.length; i++) {
    const c = text.charCodeAt(i);
    // A placeholder's fallback escapes these, so any raw one ends it, quoted or not.
    if (
      inAtom &&
      (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x2c || c === 0x2f)
    ) {
      return i;
    }
    if (quote !== 0) {
      if (c === 0x5c /* \ */) i++;
      else if (c === quote) quote = 0;
    } else if (c === 0x22 /* " */ || c === 0x27 /* ' */) {
      quote = c;
    } else if (c === 0x28 /* ( */ || c === 0x5b /* [ */) {
      depth++;
    } else if (c === 0x29 /* ) */ || c === 0x5d /* ] */) {
      if (depth > 0) depth--;
      else if (inAtom) return i;
    } else if (depth === 0 && isDeclarationBreak(c)) {
      return i;
    }
  }
  return text.length;
}

const BARE_NUMBER_RE = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
const VALUE_BREAK_RE = /[;{}]/;

/**
 * Replace each createTheme placeholder (`\0<prefix>:<path>:<fallback>`) in
 * `text` with the theme's value read as text, so the declaration reads as if
 * that text were authored in the template. A missing, `null`, or non-finite
 * value reads as the fallback; a text that holds a second declaration or a rule
 * does too (with a dev warning). Any other non-text value (a `PlatformColor`
 * object) leaves its placeholder for {@link themeResolver}.
 *
 * `joined` marks text another interpolation built around the placeholder
 * (`${t.space}px` returned from a function): the placeholder then swallowed
 * the text after it, and a bare number re-takes the unit the fallback ends in.
 */
export function substituteThemeText(
  text: string,
  theme: ResolveEnv['theme'] | undefined,
  joined: boolean
): string {
  if (text.indexOf('\0') === -1) return text;
  let read = themeTextReads.get(text);
  if (read === undefined) {
    read = parseThemeText(text);
    fifoSet(themeTextReads, text, read, THEME_TEXT_CACHE_LIMIT);
  }
  if (read === null) return text;
  if (read.lastTheme === theme && read.lastJoined === joined) return read.lastText;

  const parts = read.parts;
  let out = '';
  let copied = 0;
  for (let i = 0; i < parts.length; i++) {
    const { end, fallback, keys, start, unit } = parts[i];
    const v = readThemePath(theme, keys);
    let replacement: string;
    if (typeof v === 'string' && v.charCodeAt(0) !== 0) {
      if (VALUE_BREAK_RE.test(v) && findValueEnd(v, 0, false) !== v.length) {
        if (__DEV__) {
          const path = keys.join('.');
          warnOnce(
            'native-theme-value-not-single',
            `The theme value at \`${path}\` holds more than one declaration or a rule, so its default is used. A theme value must be a single CSS value, such as "12px" or "red".`,
            path
          );
        }
        replacement = fallback;
      } else {
        replacement = joined && BARE_NUMBER_RE.test(v) ? v + unit : v;
      }
    } else if (typeof v === 'number' && Number.isFinite(v)) {
      replacement = joined ? String(v) + unit : String(v);
    } else if (v === undefined || v === null || typeof v === 'number' || typeof v === 'string') {
      replacement = fallback;
    } else {
      continue;
    }

    out += text.slice(copied, start) + replacement;
    copied = end;
  }
  const result = copied === 0 ? text : out + text.slice(copied);
  read.lastJoined = joined;
  read.lastText = result;
  read.lastTheme = theme;
  return result;
}

/** One createTheme placeholder found in a text: its span, its default text, and its theme path. */
export interface ThemeTextPart {
  end: number;
  fallback: string;
  keys: string[];
  start: number;
  unit: string;
}

interface ThemeTextRead {
  lastJoined: boolean;
  lastText: string;
  lastTheme: object | undefined;
  parts: ThemeTextPart[];
}

/**
 * The placeholders found in each text {@link substituteThemeText} has seen
 * (`null` for a text with none), each with the theme it last read, so a repeat
 * render under the same theme reuses the finished text. Placeholder texts come
 * from the code; the limit bounds the ones a function interpolation builds from props.
 */
const themeTextReads = new Map<string, ThemeTextRead | null>();
const THEME_TEXT_CACHE_LIMIT = 200;

function parseThemeText(text: string): ThemeTextRead | null {
  const parts = findThemePlaceholders(text);
  return parts.length === 0
    ? null
    : { lastJoined: false, lastText: text, lastTheme: NO_THEME_SEEN, parts };
}

/** The createTheme placeholders in `text`, in order. Other NUL markers (`\0+`, `\0-`, a server reference) are skipped. */
export function findThemePlaceholders(text: string): ThemeTextPart[] {
  const parts: ThemeTextPart[] = [];
  let at = text.indexOf('\0');
  while (at !== -1) {
    const end = findValueEnd(text, at + 1, true);
    const firstColon = text.indexOf(':', at + 1);
    const secondColon = firstColon === -1 ? -1 : text.indexOf(':', firstColon + 1);
    const pathEnd = secondColon === -1 || secondColon > end ? end : secondColon;
    const path = firstColon > at + 1 && firstColon < end ? text.slice(firstColon + 1, pathEnd) : '';
    if (path === '' || !isSafeThemePath(path)) {
      at = text.indexOf('\0', at + 1);
      continue;
    }

    const fallback = unescapeSentinelFallback(pathEnd === end ? '' : text.slice(pathEnd + 1, end));
    parts.push({ end, fallback, keys: path.split('.'), start: at, unit: fallbackUnit(fallback) });
    at = text.indexOf('\0', end);
  }
  return parts;
}

/**
 * Find the end index of the sentinel atom that starts at `start`.
 * Mirrors the tokenizer's `findSentinelEnd`; sentinels terminate at
 * whitespace, comma, slash, or end-of-string.
 */
function findSentinelTerminator(value: string, start: number): number {
  for (let i = start + 1; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x2c || c === 0x2f) {
      return i;
    }
  }
  return value.length;
}

/**
 * Extract the unit suffix from a sentinel fallback like `'55px'` so we
 * can re-attach it when the theme provides the unit-less numeric form.
 * Returns `''` for fallbacks that don't end in an alpha-or-percent unit
 * (numbers, hex colors, keywords, color functions).
 */
function fallbackUnit(fallback: string): string {
  const m = FALLBACK_UNIT_RE.exec(fallback);
  return m === null ? '' : m[1];
}

const siblingIndexResolver: Resolver = env => env.siblingIndex ?? 1;
const siblingCountResolver: Resolver = env => env.siblingCount ?? 1;

/**
 * Unit names accepted by attr()'s `<attr-unit>` type. The spec defines
 * <attr-unit> as a <custom-ident> that must match a known CSS dimension
 * unit (or `%`); unknown names trigger fallback rather than invalidity.
 */
const ATTR_KNOWN_UNITS = new Set([
  '%',
  'px',
  'em',
  'rem',
  'ex',
  'rex',
  'cap',
  'rcap',
  'ch',
  'rch',
  'ic',
  'ric',
  'lh',
  'rlh',
  'vw',
  'vh',
  'vi',
  'vb',
  'vmin',
  'vmax',
  'svw',
  'svh',
  'lvw',
  'lvh',
  'dvw',
  'dvh',
  'cqw',
  'cqh',
  'cqi',
  'cqb',
  'cqmin',
  'cqmax',
  'cm',
  'mm',
  'q',
  'in',
  'pt',
  'pc',
  'deg',
  'grad',
  'rad',
  'turn',
  's',
  'ms',
  'hz',
  'khz',
  'fr',
  'dpi',
  'dpcm',
  'dppx',
  'x',
]);

const ATTR_COLOR_FN_NAMES = new Set([
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'oklch',
  'oklab',
  'lch',
  'lab',
  'color',
  'color-mix',
  'contrast-color',
  'light-dark',
]);

/** Full-string CSS <number-token> form (no unit, optional exponent). */
const ATTR_NUMBER_TOKEN_RE = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/;

type AttrTypeSpec =
  | { kind: 'string' } // raw-string keyword or omitted type
  | { kind: 'number' }
  | { kind: 'unit'; unit: string | null } // null = unknown unit (always-fallback)
  | { kind: 'syntax'; syntax: 'length' | 'number' | 'percentage' | 'color' | 'any' | null };

/**
 * Parse a prop value as a CSS <number-token>. JS number props are
 * accepted directly (deviation noted in the spec block tests).
 */
function attrToNumber(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return ATTR_NUMBER_TOKEN_RE.test(trimmed) ? parseFloat(trimmed) : null;
}

/**
 * Normalize a fallback `<declaration-value>` for emission into an RN
 * style slot: `Npx` and bare numbers become numbers, everything else
 * passes through as the raw string (`50%`, `gray`, `auto`, ...).
 */
function normalizeAttrValue(s: string): number | string {
  const m = NUMERIC_RE.exec(s);
  if (m !== null && (m[2] === '' || m[2] === 'px')) return parseFloat(m[1]);
  return s;
}

/**
 * Build a render-time resolver for `attr(<attr-name> <attr-type>?,
 * <declaration-value>?)`. On React Native the attribute source is the
 * styled component's props ({@link ResolveEnv.props}), mirroring the
 * attribute-selector matcher. Returns `null` for malformed heads
 * (namespaced names, empty args); type/value mismatches resolve to the
 * fallback per spec, and a missing fallback on a typed attr() drops the
 * declaration (guaranteed-invalid). `prop` is the destination property
 * of the whole declaration, which a fallback expression's range check reads.
 * `operand` is the value as a math operand: a number result carries `px`
 * for a <length> type and no unit for a <number> or untyped one, and a
 * fallback is typed by its own text, like any other operand.
 */
function attrResolver(
  value: string,
  prop?: string
): {
  operand: (env: ResolveEnv) => NumericResult | null;
  resolve: (env: ResolveEnv) => number | string | null;
} | null {
  const toks = tokenize(value);
  if (toks.length !== 1 || toks[0].kind !== TokenKind.Function || toks[0].name !== 'attr') {
    return null;
  }
  const argsRaw = toks[0].args || '';
  const commaIdx = topLevelCommaIdx(argsRaw);
  const headRaw = (commaIdx === -1 ? argsRaw : argsRaw.slice(0, commaIdx)).trim();
  const fallbackRaw = commaIdx === -1 ? null : argsRaw.slice(commaIdx + 1).trim();
  // Namespaced attr names (`ns|name`) have no React-props analogue.
  if (headRaw.length === 0 || headRaw.indexOf('|') !== -1) return null;

  const wsIdx = headRaw.search(/\s/);
  const name = wsIdx === -1 ? headRaw : headRaw.slice(0, wsIdx);
  const typeRaw = wsIdx === -1 ? '' : headRaw.slice(wsIdx).trim();

  let type: AttrTypeSpec;
  if (typeRaw === '' || typeRaw === 'raw-string') {
    type = { kind: 'string' };
  } else if (typeRaw === 'number') {
    type = { kind: 'number' };
  } else if (typeRaw.startsWith('type(') && typeRaw.endsWith(')')) {
    const syntax = typeRaw.slice(5, -1).trim();
    if (syntax === '*') type = { kind: 'syntax', syntax: 'any' };
    else if (syntax === '<length>') type = { kind: 'syntax', syntax: 'length' };
    else if (syntax === '<number>') type = { kind: 'syntax', syntax: 'number' };
    else if (syntax === '<percentage>') type = { kind: 'syntax', syntax: 'percentage' };
    else if (syntax === '<color>') type = { kind: 'syntax', syntax: 'color' };
    else {
      if (__DEV__) {
        warnOnce(
          'native-attr-type-unsupported',
          `\`attr()\` with the syntax \`${syntax}\` is not supported on React Native. Supported forms: type(*), type(<length>), type(<number>), type(<percentage>), type(<color>), a unit name like px, the number keyword, or raw-string. The fallback value is used instead.`,
          syntax
        );
      }
      type = { kind: 'syntax', syntax: null };
    }
  } else {
    const unit = typeRaw.toLowerCase();
    type = { kind: 'unit', unit: ATTR_KNOWN_UNITS.has(unit) ? unit : null };
  }

  // "If the <attr-type> argument is omitted, the fallback defaults to the
  // empty string if omitted; otherwise, it defaults to the
  // guaranteed-invalid value if omitted."
  //
  // The fallback is a <declaration-value> that substitutes for the
  // attribute's value, so it re-enters value resolution: a dynamic
  // fallback (light-dark(), viewport units, math fns) gets its own
  // nested resolver, built once here.
  const fallbackResolver =
    fallbackRaw !== null && fallbackRaw !== '' ? buildResolver(fallbackRaw, prop) : null;
  const staticFallback: number | string | null =
    fallbackRaw !== null
      ? fallbackRaw === ''
        ? ''
        : normalizeAttrValue(fallbackRaw)
      : type.kind === 'string'
        ? ''
        : null;

  const operandUnit =
    (type.kind === 'unit' && type.unit === 'px') ||
    (type.kind === 'syntax' && type.syntax === 'length')
      ? 'px'
      : '';
  // A fallback substitutes its own tokens, so as a math operand it has the type
  // of the expression those tokens build (an empty or absent fallback has none).
  const fallbackOperand =
    fallbackRaw !== null && fallbackRaw !== '' ? buildExpression(tokenize(fallbackRaw)) : null;

  // Fallback construction is a pure env read (no subscription side effects), so
  // `getFallback` runs only on the paths that need it; the common
  // present-and-valid-prop cases never touch it.
  const resolveWith = (env: ResolveEnv, getFallback: () => number | string | null) => {
    const props = env.props;
    const raw = props == null ? undefined : props[name];
    if (raw === undefined || raw === null) return getFallback();

    switch (type.kind) {
      case 'string':
        return typeof raw === 'string' ? raw : String(raw);
      case 'number': {
        const n = attrToNumber(raw);
        return n === null ? getFallback() : n;
      }
      case 'unit': {
        if (type.unit === null) return getFallback();
        const n = attrToNumber(raw);
        if (n === null) return getFallback();
        if (type.unit === 'px') return n;
        return n + type.unit;
      }
      case 'syntax':
        return resolveAttrSyntax(type.syntax, raw, getFallback);
    }
  };

  const resolve = (env: ResolveEnv) =>
    resolveWith(env, () => (fallbackResolver !== null ? fallbackResolver(env) : staticFallback));

  const operand = (env: ResolveEnv): NumericResult | null => {
    let fellBack = false;
    const v = resolveWith(env, () => {
      fellBack = true;
      return null;
    });
    if (!fellBack) return valueToNumeric(v, operandUnit);
    return fallbackOperand === null ? null : fallbackOperand(env);
  };

  return { operand, resolve };
}

function resolveAttrSyntax(
  syntax: 'length' | 'number' | 'percentage' | 'color' | 'any' | null,
  raw: unknown,
  getFallback: () => number | string | null
): number | string | null {
  if (syntax === null) return getFallback();
  if (syntax === 'any') return typeof raw === 'string' ? raw : String(raw);
  if (syntax === 'number') {
    const n = attrToNumber(raw);
    return n === null ? getFallback() : n;
  }
  // RN number props conventionally mean device px; accept for <length>.
  if (syntax === 'length' && typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : getFallback();
  }
  if (typeof raw !== 'string') return getFallback();
  const toks = tokenize(raw.trim());
  if (toks.length !== 1) return getFallback();
  const t = toks[0];
  if (syntax === 'length') {
    if (t.kind === TokenKind.Number && t.value === 0) return 0;
    if (t.kind !== TokenKind.Length) return getFallback();
    if (t.unit === 'px' || t.unit === '') return t.value;
    // Dynamic length units re-enter the resolver pipeline as strings;
    // RN itself can't consume them, so anything non-px falls back.
    return getFallback();
  }
  if (syntax === 'percentage') {
    return t.kind === TokenKind.Percent ? t.value + '%' : getFallback();
  }
  // <color>: structural validation only (hash, color function, or ident);
  // ident names are not checked against the named-color table.
  if (t.kind === TokenKind.Hash) return raw.trim();
  if (t.kind === TokenKind.Function && ATTR_COLOR_FN_NAMES.has(t.name || '')) return raw.trim();
  if (t.kind === TokenKind.Ident) return raw.trim();
  return getFallback();
}

function topLevelCommaIdx(s: string): number {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      i = skipString(s, i, c);
      continue;
    }
    if (c === $.OPEN_PAREN) depth++;
    else if (c === $.CLOSE_PAREN) depth--;
    else if (c === $.COMMA && depth === 0) return i;
  }
  return -1;
}

/** Return the comma index iff exactly one top-level comma exists; -1 otherwise. */
function singleTopLevelCommaIdx(s: string): number {
  let depth = 0;
  let found = -1;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === $.OPEN_PAREN) depth++;
    else if (c === $.CLOSE_PAREN) depth--;
    else if (c === $.COMMA && depth === 0) {
      if (found !== -1) return -1;
      found = i;
    }
  }
  return found;
}

function parseLengthLiteral(s: string): number | string | null {
  const m = LENGTH_LITERAL_RE.exec(s.trim());
  if (m !== null) return parseFloat(m[1]);
  return s; // percent / auto / whatever; caller will pass through
}

/**
 * Options threaded through math-fn evaluation. `resolvePercent` (when
 * provided) converts `<n>%` operands into px at render time using the
 * supplied base width;critical on native, where Yoga can't resolve
 * `calc(% - px)` itself. Web's static-mixed-unit path skips this and
 * passes the raw calc string through to the CSS engine.
 */
interface BuildOpts {
  resolvePercent?: (env: ResolveEnv) => number | null;
  /**
   * Destination style property, when known. Enables operands whose
   * resolution is property-dependent (anchor() axis rules).
   */
  prop?: string;
}

/**
 * Runtime resolver for `calc()` / `min()` / `max()` / `clamp()`. Used
 * for both dynamic-arm cases (env(), viewport / container
 * units, light-dark(), nested math fns) and the native static-mixed
 * path (where `opts.resolvePercent` does the % → px conversion the
 * layout engine would normally do).
 */
function mathFnResolver(value: string, opts?: BuildOpts): Resolver | null {
  const tokens = tokenize(value);
  if (tokens.length !== 1 || tokens[0].kind !== TokenKind.Function) return null;
  const fn = tokens[0];
  const name = fn.name || '';
  // "the computed value of a percentage is the specified percentage":
  // when every dimensional operand is a percent (numbers and
  // number-valued functions like sibling-index() are unitless), the
  // result stays a percent string and the host resolves it against the
  // property's own reference box (the parent for width / height). The
  // eager % -> px conversion in `resolvePercent` only applies to MIXED
  // expressions, which React Native cannot represent symbolically.
  let effOpts = opts;
  if (opts !== undefined && opts.resolvePercent !== undefined && isPurePercentMathFn(fn)) {
    effOpts = opts.prop !== undefined ? { prop: opts.prop } : undefined;
  }
  const isMinMaxClamp = name === 'min' || name === 'max' || name === 'clamp';
  if (DYNAMIC_MATH_FNS.has(name)) {
    const evalFn = dynamicMathFnEval(name, fn, effOpts);
    if (evalFn === null) return null;
    return env => {
      const r = evalFn(env);
      return r === null ? null : numericToCss(r);
    };
  }
  if (name !== 'calc' && !isMinMaxClamp) return null;
  const unit = staticMathUnit(fn);
  if (unit === null) return null;
  // A style key takes a number, a length or a percentage; a color channel (no `prop`) may take an angle.
  if (opts?.prop !== undefined && unit !== '' && unit !== 'px' && unit !== UNKNOWN_UNIT)
    return null;
  return isMinMaxClamp
    ? minMaxClampResolverFromFn(name, fn, effOpts)
    : calcResolverFromFn(fn, effOpts);
}

const DYNAMIC_MATH_FNS = new Set([
  'abs',
  'acos',
  'asin',
  'atan',
  'atan2',
  'cos',
  'exp',
  'hypot',
  'log',
  'mod',
  'pow',
  'progress',
  'rem',
  'round',
  'sign',
  'sin',
  'sqrt',
  'tan',
]);

const ROUND_STRATEGIES = new Set(['down', 'nearest', 'to-zero', 'up']);

function hasDynamicMathToken(fn: Token): boolean {
  const args = tokenizeFunctionArgs(fn);
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    if (t.kind === TokenKind.Percent) return true;
    if (t.kind === TokenKind.Length && t.unit !== 'px' && t.unit !== '') return true;
    if (t.kind === TokenKind.Function) {
      const name = t.name || '';
      if (
        name === 'env' ||
        name === 'sibling-index' ||
        name === 'sibling-count' ||
        name === 'attr' ||
        name === 'anchor' ||
        name === 'anchor-size' ||
        name === 'light-dark' ||
        name === 'inherit' ||
        name === 'random'
      ) {
        return true;
      }
      if (hasDynamicMathToken(t)) return true;
    }
  }
  return false;
}

function splitTokensByComma(tokens: Token[]): Token[][] {
  const groups: Token[][] = [];
  let current: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === TokenKind.Comma) {
      groups.push(current);
      current = [];
    } else {
      current.push(t);
    }
  }
  if (current.length > 0) groups.push(current);
  return groups;
}

function dynamicMathFnEval(
  name: string,
  fn: Token,
  opts?: BuildOpts
): ((env: ResolveEnv) => NumericResult | null) | null {
  const staticFold = resolveStaticMathFunction(fn);
  if (staticFold !== null) return () => staticFold;
  if (!hasDynamicMathToken(fn)) return null;

  const args = tokenizeFunctionArgs(fn);
  let leadingKeyword: string | null = null;
  let groups = splitTokensByComma(args);

  if (name === 'round') {
    if (
      groups.length >= 2 &&
      groups[0].length === 1 &&
      groups[0][0].kind === TokenKind.Ident &&
      ROUND_STRATEGIES.has(groups[0][0].name)
    ) {
      leadingKeyword = groups[0][0].name;
      groups = groups.slice(1);
    }
    if (groups.length < 1 || groups.length > 2) return null;
  } else if (name === 'progress') {
    if (groups.length !== 3) return null;
    if (
      groups[0].length > 1 &&
      groups[0][0].kind === TokenKind.Ident &&
      groups[0][0].name === 'no-clamp'
    ) {
      leadingKeyword = 'no-clamp';
      groups[0] = groups[0].slice(1);
    }
    if (
      groups[1].length > 1 &&
      groups[1][0].kind === TokenKind.Ident &&
      groups[1][0].name === 'from'
    ) {
      groups[1] = groups[1].slice(1);
    }
    if (
      groups[2].length > 1 &&
      groups[2][0].kind === TokenKind.Ident &&
      groups[2][0].name === 'to'
    ) {
      groups[2] = groups[2].slice(1);
    }
  } else if (
    name === 'abs' ||
    name === 'sign' ||
    name === 'sqrt' ||
    name === 'exp' ||
    name === 'sin' ||
    name === 'cos' ||
    name === 'tan' ||
    name === 'asin' ||
    name === 'acos' ||
    name === 'atan'
  ) {
    if (groups.length !== 1) return null;
  } else if (name === 'mod' || name === 'rem' || name === 'pow' || name === 'atan2') {
    if (groups.length !== 2) return null;
  } else if (name === 'log') {
    if (groups.length < 1 || groups.length > 2) return null;
  } else if (name === 'hypot') {
    if (groups.length === 0) return null;
  }

  const armEvals: Array<(env: ResolveEnv) => NumericResult | null> = [];
  for (let i = 0; i < groups.length; i++) {
    const e = buildExpression(groups[i], opts);
    if (e === null) return null;
    armEvals.push(e);
  }

  const evalDynamic = (env: ResolveEnv): NumericResult | null => {
    const parts: string[] = [];
    for (let i = 0; i < armEvals.length; i++) {
      const r = armEvals[i](env);
      if (r === null || !Number.isFinite(r.value)) return null;
      parts.push(r.unit === '' ? String(r.value) : `${r.value}${r.unit}`);
    }
    let callStr: string;
    if (name === 'round' && leadingKeyword !== null) {
      callStr = `round(${leadingKeyword}, ${parts.join(', ')})`;
    } else if (name === 'progress' && leadingKeyword === 'no-clamp') {
      callStr = `progress(no-clamp ${parts[0]}, ${parts[1]}, ${parts[2]})`;
    } else {
      callStr = `${name}(${parts.join(', ')})`;
    }
    const toks = tokenize(callStr);
    if (toks.length !== 1 || toks[0].kind !== TokenKind.Function) return null;
    return resolveStaticMathFunction(toks[0]);
  };

  // Probe argument types against a finite sample env: if every arm resolves
  // to a concrete value yet `resolveStaticMathFunction` rejects the call
  // (e.g. `pow(2, 1em)` or `sin(1em)`), the operand types are invalid for
  // every env and must drop at compile time.
  let allArmsProbed = true;
  for (let i = 0; i < armEvals.length; i++) {
    const r = armEvals[i](MATH_TYPE_PROBE_ENV);
    if (r === null || !Number.isFinite(r.value)) {
      allArmsProbed = false;
      break;
    }
  }
  if (allArmsProbed && evalDynamic(MATH_TYPE_PROBE_ENV) === null) return null;

  return evalDynamic;
}

const MATH_TYPE_PROBE_ENV: ResolveEnv = {
  container: { height: 300, width: 300 },
  customProperties: null,
  direction: 'ltr',
  fontSize: 16,
  insets: { bottom: 0, left: 0, right: 0, top: 0 },
  lineHeight: 20,
  media: {
    colorScheme: 'light',
    fontScale: 1,
    height: 844,
    pixelRatio: 2,
    reduceMotion: false,
    width: 390,
  },
  rootFontSize: 16,
  siblingCount: 2,
  siblingIndex: 1,
  theme: {},
};

/** The unit of an operand whose type only render time can tell. */
const UNKNOWN_UNIT = '?';

/**
 * The unit a `calc()` / `min()` / `max()` / `clamp()` call produces, found from its
 * operands' types alone: `''` for a number, `px` for a length or percentage, another
 * unit for an angle, {@link UNKNOWN_UNIT} when an operand's type is known only at
 * render, and `null` when operands that must agree do not. Runs when the resolver is
 * built, so a mismatch the text shows never reaches render.
 */
function staticMathUnit(fn: Token): string | null {
  if (fn.name === 'calc') return expressionUnit(tokenizeFunctionArgs(fn));
  return minMaxClampUnit(fn);
}

function minMaxClampUnit(fn: Token): string | null {
  const args = tokenizeFunctionArgs(fn);
  const isClamp = fn.name === 'clamp';
  let unit = UNKNOWN_UNIT;
  let current: Token[] = [];
  let arm = 0;
  for (let i = 0; i <= args.length; i++) {
    const t = args[i];
    if (t !== undefined && t.kind !== TokenKind.Comma) {
      current.push(t);
      continue;
    }
    const isNone =
      isClamp &&
      (arm === 0 || arm === 2) &&
      current.length === 1 &&
      current[0].kind === TokenKind.Ident &&
      current[0].name === 'none';
    if (!isNone) {
      const armUnit = expressionUnit(current);
      if (armUnit === null) return null;
      if (unit === UNKNOWN_UNIT) unit = armUnit;
      else if (armUnit !== UNKNOWN_UNIT && armUnit !== unit) return null;
    }
    current = [];
    arm++;
  }
  return unit;
}

/** The unit of one operand token, or `null` when the math function nested in it is invalid. */
function operandUnit(t: Token): string | null {
  switch (t.kind) {
    case TokenKind.Number:
      return '';
    case TokenKind.Length:
      return t.unit === '' ? '' : 'px';
    case TokenKind.Percent:
      return 'px';
    case TokenKind.Angle:
      return 'deg';
    case TokenKind.Ident:
      return t.name === 'pi' || t.name === 'e' ? '' : UNKNOWN_UNIT;
    case TokenKind.Function: {
      const name = t.name || '';
      if (name === 'sibling-index' || name === 'sibling-count') return '';
      if (name === 'calc' || name === 'min' || name === 'max' || name === 'clamp') {
        return staticMathUnit(t);
      }
      const folded = resolveStaticMathFunction(t);
      if (folded === null) return UNKNOWN_UNIT;
      return folded.unit === '%' ? 'px' : folded.unit;
    }
    default:
      return UNKNOWN_UNIT;
  }
}

/** Sequence form of {@link staticMathUnit}: operands joined by `+ - * /`, with `*` and `/` first. */
function expressionUnit(tokens: Token[]): string | null {
  const units: string[] = [];
  const ops: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (i % 2 === 0) {
      const unit = operandUnit(t);
      if (unit === null) return null;
      units.push(unit);
    } else if (t.kind === TokenKind.Slash) {
      ops.push('/');
    } else if (t.kind === TokenKind.Op) {
      ops.push(t.op);
    } else {
      return UNKNOWN_UNIT;
    }
  }
  if (units.length !== ops.length + 1) return UNKNOWN_UNIT;

  for (let i = 0; i < ops.length; ) {
    const op = ops[i];
    if (op !== '*' && op !== '/') {
      i++;
      continue;
    }
    const a = units[i];
    const b = units[i + 1];
    const unit =
      a === UNKNOWN_UNIT || b === UNKNOWN_UNIT
        ? UNKNOWN_UNIT
        : scaleUnit(op, { unit: a, value: 0 }, { unit: b, value: 0 });
    if (unit === null) return null;
    units.splice(i, 2, unit);
    ops.splice(i, 1);
  }
  let unit = units[0];
  for (let i = 1; i < units.length; i++) {
    const next = units[i];
    if (unit === UNKNOWN_UNIT) unit = next;
    else if (next !== UNKNOWN_UNIT && next !== unit) return null;
  }
  return unit;
}

/**
 * True when a math function's operand tree contains at least one percent
 * and no other dimensional operand: numbers, arithmetic, and
 * number-valued functions (nested math, sibling-index() /
 * sibling-count()) are fine; any length or env-dependent
 * length function makes the expression mixed.
 */
function isPurePercentMathFn(fn: Token): boolean {
  return scanPurePercent(fn) === 1;
}

/** 0 = no percent seen (yet), 1 = percent seen, -1 = mixed/unknown. */
function scanPurePercent(fn: Token): 0 | 1 | -1 {
  const args = tokenizeFunctionArgs(fn);
  let saw: 0 | 1 = 0;
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    switch (t.kind) {
      case TokenKind.Percent:
        saw = 1;
        continue;
      case TokenKind.Number:
      case TokenKind.Op:
      case TokenKind.Slash:
      case TokenKind.Comma:
      case TokenKind.Ident:
        continue;
      case TokenKind.Function: {
        const inner = t.name || '';
        if (inner === 'calc' || inner === 'min' || inner === 'max' || inner === 'clamp') {
          const nested = scanPurePercent(t);
          if (nested === -1) return -1;
          if (nested === 1) saw = 1;
          continue;
        }
        if (inner === 'sibling-index' || inner === 'sibling-count') continue;
        return -1;
      }
      default:
        return -1;
    }
  }
  return saw;
}

function calcResolverFromFn(fn: Token, opts?: BuildOpts): Resolver | null {
  const armEval = buildExpression(tokenizeFunctionArgs(fn), opts);
  if (armEval === null) return null;
  return env => {
    const r = armEval(env);
    if (r === null) return null;
    return numericToCss(r);
  };
}

function minMaxClampResolverFromFn(name: string, fn: Token, opts?: BuildOpts): Resolver | null {
  const evalFn = minMaxClampEvalFromFn(name, fn, opts);
  if (evalFn === null) return null;
  return env => {
    const r = evalFn(env);
    if (r === null) return null;
    return numericToCss(r);
  };
}

/** Like {@link minMaxClampResolverFromFn}, keeping the result's unit for an enclosing expression. */
function minMaxClampEvalFromFn(
  name: string,
  fn: Token,
  opts?: BuildOpts
): ((env: ResolveEnv) => NumericResult | null) | null {
  const args = tokenizeFunctionArgs(fn);
  const groups: Token[][] = [];
  let current: Token[] = [];
  for (let i = 0; i < args.length; i++) {
    const t = args[i];
    if (t.kind === TokenKind.Comma) {
      groups.push(current);
      current = [];
    } else {
      current.push(t);
    }
  }
  if (current.length > 0) groups.push(current);
  if (groups.length === 0) return null;
  if (name === 'clamp' && groups.length !== 3) return null;

  // clamp's MIN and MAX arms accept the keyword `none`, disabling that
  // side of the clamp:
  //   clamp(none, VAL, MAX) === min(VAL, MAX)
  //   clamp(MIN, VAL, none) === max(MIN, VAL)
  //   clamp(none, VAL, none) === calc(VAL)
  // `none` is invalid in min() / max() arms, in clamp's VAL arm, or in
  // any sub-expression.
  const armResolvers: Array<((env: ResolveEnv) => NumericResult | null) | null> = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    // clamp's MIN (arm 0) and MAX (arm 2) accept `none`, which disables
    // that side. `none` is invalid in VAL (arm 1), min(), max(), or any
    // sub-expression.
    if (
      name === 'clamp' &&
      (i === 0 || i === 2) &&
      g.length === 1 &&
      g[0].kind === TokenKind.Ident &&
      g[0].name === 'none'
    ) {
      armResolvers.push(null);
      continue;
    }
    if (
      name === 'clamp' &&
      i === 1 &&
      g.length === 1 &&
      g[0].kind === TokenKind.Ident &&
      g[0].name === 'none'
    ) {
      return null;
    }
    const e = buildExpression(g, opts);
    if (e === null) return null;
    armResolvers.push(e);
  }

  return env => {
    const operands: Array<NumericResult | null> = [];
    const realOperands: NumericResult[] = [];
    for (let i = 0; i < armResolvers.length; i++) {
      const ar = armResolvers[i];
      if (ar === null) {
        operands.push(null);
        continue;
      }
      const r = ar(env);
      if (r === null) return null;
      operands.push(r);
      realOperands.push(r);
    }
    const unit = unifyUnits(realOperands);
    if (unit === null) {
      if (__DEV__) {
        const first = realOperands[0].unit;
        const other = realOperands.find(o => o.unit !== first);
        warnMixedTypes(first, other === undefined ? first : other.unit);
      }
      return null;
    }

    let result: number;
    if (name === 'min') {
      result = realOperands[0].value;
      for (let i = 1; i < realOperands.length; i++) {
        if (realOperands[i].value < result) result = realOperands[i].value;
      }
    } else if (name === 'max') {
      result = realOperands[0].value;
      for (let i = 1; i < realOperands.length; i++) {
        if (realOperands[i].value > result) result = realOperands[i].value;
      }
    } else {
      // clamp(MIN, VAL, MAX) === max(MIN, min(VAL, MAX)). MIN wins
      // when MIN > MAX. `none` arms drop out of the comparison.
      const lo = operands[0];
      const val = operands[1];
      const hi = operands[2];
      if (val === null) return null;
      let v = val.value;
      if (hi !== null && v > hi.value) v = hi.value;
      if (lo !== null && v < lo.value) v = lo.value;
      result = v;
    }
    return { value: result, unit };
  };
}

/**
 * Build an evaluator for an expression sequence: `<operand> (<op> <operand>)*`.
 * Returns a function that, given a {@link ResolveEnv}, produces a
 * {@link NumericResult} (value + unit). Bails on syntactically malformed
 * sequences or unsupported operand kinds. `opts` threads the caller's
 * percent-resolution policy through nested operands.
 */
function buildExpression(
  tokens: Token[],
  opts?: BuildOpts
): ((env: ResolveEnv) => NumericResult | null) | null {
  if (tokens.length === 0) return null;

  // Type checking: `<number> + <length|percent>` is invalid (unitless 0
  // lengths aren't supported in math functions). Catch statically-typed
  // mismatches at construction time. Nested function tokens can resolve
  // to either kind, so they defer to runtime where the produced
  // NumericResult's unit fights it out. With a `*` or `/` present, the
  // token beside a `+` is only part of its operand, so `reduceMath` decides.
  const scaled = tokens.some(
    t => t.kind === TokenKind.Slash || (t.kind === TokenKind.Op && (t.op === '*' || t.op === '/'))
  );
  for (let i = 0; !scaled && i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== TokenKind.Op) continue;
    if (t.op !== '+' && t.op !== '-') continue;
    const left = tokens[i - 1];
    const right = tokens[i + 1];
    if (left === undefined || right === undefined) continue;
    const ln = isStaticNumberKind(left);
    const rn = isStaticNumberKind(right);
    const ld = isStaticDimensionKind(left);
    const rd = isStaticDimensionKind(right);
    if ((ln && rd) || (ld && rn)) return null;
  }

  const operandEvals: Array<(env: ResolveEnv) => NumericResult | null> = [];
  const ops: string[] = [];
  let expectOperand = true;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (!expectOperand) {
      if (
        t.kind === TokenKind.Op &&
        (t.op === '+' || t.op === '-' || t.op === '*' || t.op === '/')
      ) {
        ops.push(t.op);
        expectOperand = true;
        continue;
      }
      if (t.kind === TokenKind.Slash) {
        ops.push('/');
        expectOperand = true;
        continue;
      }
      return null;
    }
    const e = buildOperand(t, opts);
    if (e === null) return null;
    operandEvals.push(e);
    expectOperand = false;
  }

  if (expectOperand || operandEvals.length !== ops.length + 1) return null;
  const rp = opts?.resolvePercent;
  if (operandEvals.length === 1) {
    // Single-operand expression: still apply percent → px conversion so
    // the inner-calc passthrough path stays consistent with multi-operand.
    if (rp === undefined) return operandEvals[0];
    const eval0 = operandEvals[0];
    return env => {
      const r = eval0(env);
      if (r === null || r.unit !== '%') return r;
      const base = rp(env);
      if (base === null) return null;
      return { value: (r.value / 100) * base, unit: 'px' };
    };
  }

  return env => {
    const items: Array<NumericResult | string> = [];
    for (let i = 0; i < operandEvals.length; i++) {
      let r = operandEvals[i](env);
      if (r === null) return null;
      if (rp !== undefined && r.unit === '%') {
        // Native path: any operand surfacing as `%` (literal Percent
        // token, nested calc returning a percent string) converts to px against the container/viewport
        // base. Centralising the conversion here covers every operand
        // shape with one rule.
        const base = rp(env);
        if (base === null) return null;
        r = { value: (r.value / 100) * base, unit: 'px' };
      }
      items.push(r);
      if (i < ops.length) items.push(ops[i]);
    }
    return reduceMath(items);
  };
}

/**
 * Resolve a single token in numeric-arithmetic context. Returns null if
 * the token cannot produce a {@link NumericResult} at render time.
 */
function buildOperand(
  t: Token,
  opts?: BuildOpts
): ((env: ResolveEnv) => NumericResult | null) | null {
  if (t.kind === TokenKind.Number) {
    const v = t.value;
    return () => ({ value: v, unit: '' });
  }
  if (t.kind === TokenKind.Length) {
    const v = t.value;
    const unit = t.unit;
    if (unit === 'px' || unit === '') {
      return () => ({ value: v, unit });
    }
    // Viewport / container unit;defer to buildResolver, which produces
    // a number at render time. Inherit the original unit on the result so
    // outer arithmetic reports a coherent unit.
    const r = buildResolver(t.raw);
    if (r === null) return null;
    return env => valueToNumeric(r(env), 'px');
  }
  if (t.kind === TokenKind.Percent) {
    const v = t.value;
    return () => ({ value: v, unit: '%' });
  }
  if (t.kind === TokenKind.Angle) {
    const unit = t.unit || 'deg';
    let deg: number;
    if (unit === 'deg') deg = t.value;
    else if (unit === 'rad') deg = (t.value * 180) / Math.PI;
    else if (unit === 'grad') deg = t.value * 0.9;
    else if (unit === 'turn') deg = t.value * 360;
    else return null;
    return () => ({ unit: 'deg', value: deg });
  }
  if (t.kind === TokenKind.Ident) {
    // Math-context numeric constants. `pi` / `e` are <number>s.
    // `infinity` / `-infinity` / `NaN` warn + drop.
    const num = identToNumeric(t.name, t.raw);
    if (num === null) return null;
    return () => num;
  }
  if (t.kind === TokenKind.Function) {
    // Static fold first (cheap, common case for nested static math).
    const num = resolveStaticMathFunction(t);
    if (num !== null) return () => num;
    // Otherwise build a runtime resolver from the function's raw form.
    const inner = t.name || '';
    // Nested math keeps the unit its own expression produced.
    if (inner === 'calc') return buildExpression(tokenizeFunctionArgs(t), opts);
    if (inner === 'min' || inner === 'max' || inner === 'clamp') {
      return minMaxClampEvalFromFn(inner, t, opts);
    }
    if (DYNAMIC_MATH_FNS.has(inner)) {
      return dynamicMathFnEval(inner, t, opts);
    }
    if (inner === 'env' || inner === 'light-dark') {
      const r = buildResolver(t.raw);
      if (r === null) return null;
      const defaultUnit =
        inner === 'env' && (t.args || '').trim().startsWith('preferred-text-scale') ? '' : 'px';
      return env => valueToNumeric(r(env), defaultUnit);
    }
    if (inner === 'inherit') {
      const r = inheritResolver(t.raw, opts?.prop);
      if (r === null) return null;
      return env => valueToNumeric(r(env), 'px');
    }
    if (inner === 'sibling-index' || inner === 'sibling-count') {
      if ((t.args || '').trim() !== '') return null;
      const isIndex = inner === 'sibling-index';
      return env => ({
        value: isIndex ? (env.siblingIndex ?? 1) : (env.siblingCount ?? 1),
        unit: '',
      });
    }
    if (inner === 'attr') {
      const r = attrResolver(t.raw);
      return r === null ? null : r.operand;
    }
    if ((inner === 'anchor' || inner === 'anchor-size') && opts?.prop !== undefined) {
      const r =
        getAnchorPack()?.buildAnchorResolver(t.raw, opts.prop, inner === 'anchor-size') ?? null;
      if (r === null) return null;
      return env => valueToNumeric(r(env), 'px');
    }
  }
  return null;
}

/**
 * True when a token statically resolves to a CSS <number>. Numeric
 * constants `pi` / `e` count; `infinity` / `-infinity` / `NaN` are
 * caught earlier and never reach this check. Nested function tokens
 * defer to runtime.
 */
function isStaticNumberKind(t: Token): boolean {
  if (t.kind === TokenKind.Number) return true;
  if (t.kind === TokenKind.Ident) {
    const n = t.name;
    return n === 'pi' || n === 'e';
  }
  return false;
}

/**
 * True when a token statically resolves to a CSS <length> or
 * <percentage>. Nested function tokens defer to runtime.
 */
function isStaticDimensionKind(t: Token): boolean {
  return t.kind === TokenKind.Length || t.kind === TokenKind.Percent;
}

function valueToNumeric(v: number | string | null, defaultUnit: string): NumericResult | null {
  if (v === null) return null;
  if (typeof v === 'number') return { value: v, unit: defaultUnit };
  // Parse a string like '55', '55px', '10%', '12.5em' into NumericResult.
  const m = NUMERIC_RE.exec(v.trim());
  if (m === null) return null;
  return { value: parseFloat(m[1]), unit: m[2] || defaultUnit };
}

function reduceMath(items: Array<NumericResult | string>): NumericResult | null {
  // Pass 1: `*` and `/`
  for (let i = 1; i < items.length - 1; ) {
    const op = items[i];
    if (op === '*' || op === '/') {
      const a = items[i - 1] as NumericResult;
      const b = items[i + 1] as NumericResult;
      const unit = scaleUnit(op, a, b);
      if (unit === null) {
        if (__DEV__) warnMixedTypes(a.unit, b.unit);
        return null;
      }
      const v = op === '*' ? a.value * b.value : a.value / b.value;
      if (!Number.isFinite(v)) return null;
      items.splice(i - 1, 3, { value: v, unit });
    } else {
      i++;
    }
  }
  // Pass 2: `+` and `-`
  for (let i = 1; i < items.length - 1; ) {
    const op = items[i];
    if (op === '+' || op === '-') {
      const a = items[i - 1] as NumericResult;
      const b = items[i + 1] as NumericResult;
      if (a.unit !== b.unit) {
        if (__DEV__) warnMixedTypes(a.unit, b.unit);
        return null;
      }
      const v = op === '+' ? a.value + b.value : a.value - b.value;
      items.splice(i - 1, 3, { value: v, unit: a.unit });
    } else {
      i++;
    }
  }
  if (items.length !== 1) return null;
  return items[0] as NumericResult;
}

const TYPE_LABELS: Record<string, string> = { '': 'number', '%': 'percentage', px: 'length' };

/** Dev warning for operands whose types only render time showed to disagree. */
function warnMixedTypes(a: string, b: string): void {
  warnOnce(
    'native-math-mixed-types',
    `a math function combines a "${TYPE_LABELS[a] ?? a}" with a "${TYPE_LABELS[b] ?? b}", which CSS does not allow, so the declaration was ignored. Give every operand the same type.`,
    a + '|' + b
  );
}

function numericToCss(r: NumericResult): number | string {
  if (r.unit === '' || r.unit === 'px') return r.value;
  if (r.unit === '%') return `${r.value}%`;
  return `${r.value}${r.unit}`;
}

/** Function heads whose results are spliced into a color string at render time. */
function matchColorMathHead(
  value: string,
  i: number
): 'math' | 'resolver' | 'sibling' | 'var' | null {
  const c = value.charCodeAt(i);
  if (c === 0x63 /* c */) {
    if (
      value.startsWith('calc(', i) ||
      value.startsWith('clamp(', i) ||
      value.startsWith('cos(', i)
    )
      return 'math';
    return null;
  }
  if (c === 0x6d /* m */) {
    if (value.startsWith('min(', i) || value.startsWith('max(', i) || value.startsWith('mod(', i))
      return 'math';
    return null;
  }
  if (c === 0x73 /* s */) {
    if (value.startsWith('sibling-index()', i) || value.startsWith('sibling-count()', i)) {
      return 'sibling';
    }
    if (value.startsWith('sin(', i) || value.startsWith('sqrt(', i) || value.startsWith('sign(', i))
      return 'math';
    return null;
  }
  if (c === 0x6c /* l */) {
    if (value.startsWith('light-dark(', i)) return 'resolver';
    if (value.startsWith('log(', i)) return 'math';
    return null;
  }
  if (c === 0x76 /* v */ && value.startsWith('var(', i)) return 'var';
  if (c === 0x69 /* i */ && (value.startsWith('inherit(', i) || value.startsWith('if(', i))) {
    return 'resolver';
  }
  if (c === 0x65 /* e */) {
    if (value.startsWith('env(', i)) return 'resolver';
    if (value.startsWith('exp(', i)) return 'math';
    return null;
  }
  if (c === 0x61 /* a */) {
    if (value.startsWith('attr(', i)) return 'resolver';
    if (
      value.startsWith('abs(', i) ||
      value.startsWith('asin(', i) ||
      value.startsWith('acos(', i) ||
      value.startsWith('atan(', i) ||
      value.startsWith('atan2(', i)
    ) {
      return 'math';
    }
    return null;
  }
  if (c === 0x72 /* r */) {
    if (value.startsWith('random-item(', i) || value.startsWith('random(', i)) return 'resolver';
    if (value.startsWith('round(', i) || value.startsWith('rem(', i)) return 'math';
    return null;
  }
  if (c === 0x66 /* f */ && value.startsWith('first-valid(', i)) return 'resolver';
  if (c === 0x70 /* p */ && (value.startsWith('pow(', i) || value.startsWith('progress(', i))) {
    return 'math';
  }
  if (c === 0x68 /* h */ && value.startsWith('hypot(', i)) return 'math';
  if (c === 0x74 /* t */ && value.startsWith('tan(', i)) return 'math';
  return null;
}

function isIdentChar(c: number): boolean {
  return (
    (c >= 0x61 && c <= 0x7a) ||
    (c >= 0x41 && c <= 0x5a) ||
    (c >= 0x30 && c <= 0x39) ||
    c === 0x2d ||
    c === 0x5f
  );
}

/**
 * Runtime resolver for color functions (`oklch()` / `oklab()` / `lch()` /
 * `lab()` / `color-mix()` / `color()` / `contrast-color()` / relative forms)
 * when one or more arms are dynamic.
 */
function colorFnResolver(value: string): Resolver | null {
  interface Seg {
    end: number;
    resolver: Resolver;
    start: number;
  }
  const segments: Seg[] = [];
  let i = 0;
  const len = value.length;
  while (i < len) {
    const c = value.charCodeAt(i);
    if (isIdentChar(c)) {
      const prev = i > 0 ? value.charCodeAt(i - 1) : -1;
      const isBoundary =
        prev === -1 ||
        prev === 0x20 ||
        prev === 0x09 ||
        prev === 0x0a ||
        prev === 0x0d ||
        prev === 0x2c ||
        prev === 0x28 ||
        prev === 0x29 ||
        prev === 0x2f;
      const head = isBoundary ? matchColorMathHead(value, i) : null;
      if (head !== null) {
        const open = value.indexOf('(', i);
        const close = findMatchingClose(value, open);
        if (close !== -1) {
          const seg = value.substring(i, close + 1);
          const r: Resolver | null =
            head === 'var'
              ? env => substituteVars(seg, env.customProperties)
              : head === 'sibling' || head === 'resolver'
                ? buildResolver(seg)
                : resolveMathFn(seg);
          if (r !== null) {
            segments.push({ end: close + 1, resolver: r, start: i });
            i = close + 1;
            continue;
          }
        }
      }
      // Match standalone `currentColor` (ASCII case-insensitive) inside color functions.
      let j = i + 1;
      while (j < len && isIdentChar(value.charCodeAt(j))) j++;
      if (isBoundary && j - i === 12 && value.slice(i, j).toLowerCase() === 'currentcolor') {
        segments.push({ end: j, resolver: currentColorResolver, start: i });
      }
      i = j;
      continue;
    }
    i++;
  }
  if (segments.length === 0) return null;
  return env => {
    let out = '';
    let pos = 0;
    for (let k = 0; k < segments.length; k++) {
      const s = segments[k];
      if (pos < s.start) out += value.substring(pos, s.start);
      const v = s.resolver(env);
      if (v === null) return null;
      out += String(v);
      pos = s.end;
    }
    if (pos < value.length) out += value.substring(pos);
    const tokens = tokenize(out);
    if (tokens.length !== 1 || tokens[0].kind !== TokenKind.Function) return null;
    return getColorMathPack()?.staticColorFunctionToHex(tokens[0]) ?? null;
  };
}

// ============================================================================
// CSS Values 5 resolvers: if(), inherit(), first-valid(), random(), random-item()
// ============================================================================

function splitTopLevelByChar(s: string, sepCode: number): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      i = skipString(s, i, c);
      continue;
    }
    if (c === $.OPEN_PAREN) depth++;
    else if (c === $.CLOSE_PAREN) depth--;
    else if (c === sepCode && depth === 0) {
      parts.push(s.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(s.slice(start));
  return parts;
}

function indexOfTopLevelChar(s: string, targetCode: number): number {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      i = skipString(s, i, c);
      continue;
    }
    if (c === $.OPEN_PAREN) depth++;
    else if (c === $.CLOSE_PAREN) depth--;
    else if (c === targetCode && depth === 0) return i;
  }
  return -1;
}

function resolveBranchValue(
  raw: string,
  prop: string | undefined,
  env: ResolveEnv
): number | string | null {
  let text = raw.trim();
  if (text.length === 0) return null;
  if (indexOfUnquotedSubstring(text, 'var(', 0) !== -1) {
    const sub = substituteVars(text, env.customProperties);
    if (sub === null) return null;
    text = sub.trim();
    if (text.length === 0) return null;
  }
  const r = buildResolver(text, prop);
  if (r !== null) return r(env);
  const toks = tokenize(text);
  if (toks.length === 1 && toks[0].kind === TokenKind.Function) {
    const num = resolveStaticMathFunction(toks[0]);
    if (num !== null) {
      const range = prop === undefined ? undefined : mathRangeOf(prop);
      return numericResultToRn(range === undefined ? num : clampNumericResult(num, range));
    }
    const hex = getColorMathPack()?.staticColorFunctionToHex(toks[0]) ?? null;
    if (hex !== null) return hex;
  }
  return parseLengthLiteral(text);
}

function evalStyleTerm(raw: string, customProperties: ReadonlyMap<string, string> | null): Tri {
  const s = raw.trim();
  if (s.length === 0) return null;
  if (s.charCodeAt(0) === $.OPEN_PAREN && findMatchingParen(s, 0) === s.length - 1) {
    return evalBoolCondition(s.slice(1, -1), t => evalStyleTerm(t, customProperties));
  }
  if (startsWithBoolKeyword(s, 'not')) {
    const inner = evalStyleTerm(s.slice(3), customProperties);
    return inner === null ? null : !inner;
  }
  const colonIdx = indexOfTopLevelChar(s, 0x3a /* : */);
  if (colonIdx === -1) {
    if (!s.startsWith('--') || customProperties === null) return false;
    const v = customProperties.get(s);
    if (v === undefined) return false;
    const trimmed = v.trim();
    return trimmed.length > 0 && trimmed.toLowerCase() !== 'initial';
  }
  const propName = s.slice(0, colonIdx).trim();
  const expected = s.slice(colonIdx + 1).trim();
  if (!propName.startsWith('--') || customProperties === null) return false;
  const actual = customProperties.get(propName);
  return actual !== undefined && actual.trim() === expected;
}

function evalStyleQuery(
  query: string,
  customProperties: ReadonlyMap<string, string> | null
): boolean {
  return evalBoolCondition(query, t => evalStyleTerm(t, customProperties)) === true;
}

function evalIfTerm(raw: string, env: ResolveEnv): Tri {
  const s = raw.trim();
  if (s.length === 0) return null;
  const lower = s.toLowerCase();
  if (lower === 'else') return true;
  if (s.charCodeAt(0) === $.OPEN_PAREN && findMatchingParen(s, 0) === s.length - 1) {
    return evalBoolCondition(s.slice(1, -1), t => evalIfTerm(t, env));
  }
  if (startsWithBoolKeyword(s, 'not')) {
    const inner = evalIfTerm(s.slice(3), env);
    return inner === null ? null : !inner;
  }
  if (lower.startsWith('media(') && findMatchingParen(s, 5) === s.length - 1) {
    return matchMedia(s.slice(6, -1).trim(), env.media);
  }
  if (lower.startsWith('style(') && findMatchingParen(s, 5) === s.length - 1) {
    return evalStyleQuery(s.slice(6, -1), env.customProperties);
  }
  if (lower.startsWith('supports(') && findMatchingParen(s, 8) === s.length - 1) {
    const inner = s.slice(9, -1).trim();
    if (inner.length === 0) return false;
    const needsParens =
      inner.charCodeAt(0) !== $.OPEN_PAREN &&
      !startsWithBoolKeyword(inner, 'not') &&
      indexOfTopLevelChar(inner, 0x3a /* : */) !== -1;
    const supportsMatcher = getSupportsMatcher();
    return supportsMatcher !== undefined
      ? supportsMatcher(needsParens ? `(${inner})` : inner)
      : false;
  }
  return false;
}

function evalIfCondition(cond: string, env: ResolveEnv): boolean {
  return evalBoolCondition(cond, t => evalIfTerm(t, env)) === true;
}

function ifResolver(value: string, prop?: string): Resolver | null {
  if (value.charCodeAt(value.length - 1) !== $.CLOSE_PAREN) return null;
  const inner = value.slice('if('.length, -1).trim();
  if (inner.length === 0) return null;
  const rawBranches = splitTopLevelByChar(inner, 0x3b /* ; */);
  const branches: Array<{ cond: string; val: string }> = [];
  for (let i = 0; i < rawBranches.length; i++) {
    const part = rawBranches[i].trim();
    if (part.length === 0) continue;
    const colonIdx = indexOfTopLevelChar(part, 0x3a /* : */);
    if (colonIdx === -1) return null;
    const cond = part.slice(0, colonIdx).trim();
    const val = part.slice(colonIdx + 1).trim();
    if (cond.length === 0) return null;
    branches.push({ cond, val });
  }
  if (branches.length === 0) return null;
  return env => {
    for (let i = 0; i < branches.length; i++) {
      if (evalIfCondition(branches[i].cond, env)) {
        return resolveBranchValue(branches[i].val, prop, env);
      }
    }
    return null;
  };
}

function inheritResolver(value: string, prop?: string): Resolver | null {
  if (value.charCodeAt(value.length - 1) !== $.CLOSE_PAREN) return null;
  const inner = value.slice('inherit('.length, -1).trim();
  if (inner.length === 0) return null;
  const commaIdx = topLevelCommaIdx(inner);
  const name = (commaIdx === -1 ? inner : inner.slice(0, commaIdx)).trim();
  const hasFallback = commaIdx !== -1;
  const fallbackRaw = hasFallback ? inner.slice(commaIdx + 1).trim() : null;
  if (name.length < 3 || name.charCodeAt(0) !== 0x2d || name.charCodeAt(1) !== 0x2d) {
    return null;
  }
  return env => {
    const source =
      env.parentCustomProperties !== undefined ? env.parentCustomProperties : env.customProperties;
    const direct = source !== null ? source.get(name) : undefined;
    if (direct !== undefined) {
      return resolveBranchValue(direct, prop, env);
    }
    if (fallbackRaw !== null && fallbackRaw.length > 0) {
      return resolveBranchValue(fallbackRaw, prop, env);
    }
    return null;
  };
}

const CSS_WIDE_KEYWORDS = new Set(['inherit', 'initial', 'revert', 'revert-layer', 'unset']);

function isColorPropName(prop: string): boolean {
  return prop === 'color' || prop.endsWith('Color');
}

const BASIC_COLOR_FN_NAMES = new Set(['rgb', 'rgba', 'hsl', 'hsla', 'hwb']);

function isBasicHexColor(name: string): boolean {
  const len = name.length;
  return len === 3 || len === 4 || len === 6 || len === 8;
}

function isValidCandidateValue(
  raw: string,
  prop: string | undefined,
  env: ResolveEnv
): { valid: true; value: number | string } | { valid: false } {
  let text = raw.trim();
  if (text.length === 0) return { valid: false };
  if (CSS_WIDE_KEYWORDS.has(text.toLowerCase())) return { valid: false };
  if (indexOfUnquotedSubstring(text, 'var(', 0) !== -1) {
    const sub = substituteVars(text, env.customProperties);
    if (sub === null) return { valid: false };
    text = sub.trim();
    if (text.length === 0) return { valid: false };
  }

  const dyn = buildResolver(text, prop);
  if (dyn !== null) {
    const resolved = dyn(env);
    if (resolved !== null) return { valid: true, value: resolved };
    return { valid: false };
  }

  const toks = tokenize(text);
  if (toks.length === 0) return { valid: false };

  if (toks.length === 1 && toks[0].kind === TokenKind.Function) {
    const num = resolveStaticMathFunction(toks[0]);
    if (num !== null) {
      if (prop !== undefined && isColorPropName(prop)) return { valid: false };
      const range = prop === undefined ? undefined : mathRangeOf(prop);
      return {
        valid: true,
        value: numericResultToRn(range === undefined ? num : clampNumericResult(num, range)),
      };
    }
    const colorMath = getColorMathPack();
    const hex = colorMath?.staticColorFunctionToHex(toks[0]) ?? null;
    if (hex !== null) {
      if (prop !== undefined && mathRangeOf(prop) !== undefined) return { valid: false };
      return { valid: true, value: hex };
    }
    if (
      colorMath === undefined &&
      prop !== undefined &&
      isColorPropName(prop) &&
      BASIC_COLOR_FN_NAMES.has(toks[0].name)
    ) {
      return { valid: true, value: text };
    }
    return { valid: false };
  }

  if (prop !== undefined && isColorPropName(prop)) {
    if (toks.length === 1) {
      const colorMath = getColorMathPack();
      if (colorMath !== undefined) {
        if (colorMath.isStaticColorToken(toks[0])) return { valid: true, value: text };
      } else if (
        (toks[0].kind === TokenKind.Hash && isBasicHexColor(toks[0].name)) ||
        (toks[0].kind === TokenKind.Ident && isSingleTokenColorArg(text))
      ) {
        return { valid: true, value: text };
      }
    }
    return { valid: false };
  }

  const range = prop === undefined ? undefined : mathRangeOf(prop);
  if (range !== undefined) {
    if (toks.length === 1) {
      const t = toks[0];
      if (t.kind === TokenKind.Number) {
        return { valid: true, value: clampToRange(t.value, range) };
      }
      if (t.kind === TokenKind.Length && (t.unit === 'px' || t.unit === '')) {
        return { valid: true, value: clampToRange(t.value, range) };
      }
      if (t.kind === TokenKind.Percent) {
        return { valid: true, value: `${t.value}%` };
      }
      if (
        t.kind === TokenKind.Ident &&
        t.name === 'auto' &&
        prop !== 'opacity' &&
        prop !== 'zIndex'
      ) {
        return { valid: true, value: 'auto' };
      }
    }
    return { valid: false };
  }

  if (prop !== undefined) {
    const kebab = prop.replace(/[A-Z]/g, m => `-${m.toLowerCase()}`);
    const supportsMatcher = getSupportsMatcher();
    if (supportsMatcher !== undefined && !supportsMatcher(`(${kebab}: ${text})`)) {
      return { valid: false };
    }
  }

  const parsed = parseLengthLiteral(text);
  return parsed === null ? { valid: false } : { valid: true, value: parsed };
}

function firstValidResolver(value: string, prop?: string): Resolver | null {
  if (value.charCodeAt(value.length - 1) !== $.CLOSE_PAREN) return null;
  const inner = value.slice('first-valid('.length, -1).trim();
  if (inner.length === 0) return null;
  const candidates = splitTopLevelByChar(inner, 0x3b /* ; */);
  return env => {
    for (let i = 0; i < candidates.length; i++) {
      const check = isValidCandidateValue(candidates[i], prop, env);
      if (check.valid) return check.value;
    }
    return null;
  };
}

interface ParsedRandomKey {
  elementScoped: boolean;
  fixed: number | null;
  name: string | null;
  propertyScoped: boolean;
}

const FIXED_KEY_RE = /^fixed\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+))$/i;

function parseRandomKey(raw: string): ParsedRandomKey | null {
  const s = raw.trim();
  if (s.length === 0) return null;
  const fixedMatch = FIXED_KEY_RE.exec(s);
  if (fixedMatch !== null) {
    const n = parseFloat(fixedMatch[1]);
    if (!Number.isFinite(n) || n < 0 || n > 1) return null;
    return { elementScoped: false, fixed: n, name: null, propertyScoped: false };
  }
  const lower = s.toLowerCase();
  if (lower === 'auto') {
    return { elementScoped: true, fixed: null, name: null, propertyScoped: true };
  }
  const parts = s.split(/\s+/);
  let name: string | null = null;
  let elementScoped = false;
  let propertyScoped = false;
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    const pl = p.toLowerCase();
    if (pl === 'element-scoped' || pl === 'match-element') {
      elementScoped = true;
    } else if (pl === 'property-scoped' || pl === 'property-index-scoped') {
      propertyScoped = true;
    } else if (p.length >= 3 && p.startsWith('--') && name === null) {
      name = p;
    } else {
      return null;
    }
  }
  if (name === null && !elementScoped && !propertyScoped) return null;
  return { elementScoped, fixed: null, name, propertyScoped };
}

function hashSeedToUnit(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // Unsigned 32-bit integer divided by 2^32 yields a deterministic value in [0, 1).
  return (h >>> 0) / 4294967296;
}

function computeRandomBase(
  key: ParsedRandomKey,
  prop: string | undefined,
  rawExpr: string,
  env: ResolveEnv
): number {
  if (key.fixed !== null) return key.fixed;
  let seed = key.name ?? '';
  if (key.propertyScoped) seed += `|p:${prop ?? rawExpr}`;
  if (key.elementScoped) seed += `|e:${env.siblingIndex ?? 1}`;
  if (seed.length === 0) seed = rawExpr;
  return hashSeedToUnit(seed);
}

function randomResolver(value: string, prop?: string): Resolver | null {
  if (value.charCodeAt(value.length - 1) !== $.CLOSE_PAREN) return null;
  const inner = value.slice('random('.length, -1).trim();
  if (inner.length === 0) return null;
  const rawArgs = splitTopLevelByChar(inner, $.COMMA).map(a => a.trim());
  if (rawArgs.length < 2 || rawArgs.length > 4) return null;

  let key: ParsedRandomKey;
  let minStr: string;
  let maxStr: string;
  let stepStr: string | null = null;

  if (rawArgs.length === 4) {
    const parsedKey = parseRandomKey(rawArgs[0]);
    if (parsedKey === null) return null;
    key = parsedKey;
    minStr = rawArgs[1];
    maxStr = rawArgs[2];
    stepStr = rawArgs[3];
  } else if (rawArgs.length === 3) {
    const maybeKey = parseRandomKey(rawArgs[0]);
    if (maybeKey !== null) {
      key = maybeKey;
      minStr = rawArgs[1];
      maxStr = rawArgs[2];
    } else {
      key = { elementScoped: true, fixed: null, name: null, propertyScoped: true };
      minStr = rawArgs[0];
      maxStr = rawArgs[1];
      stepStr = rawArgs[2];
    }
  } else {
    key = { elementScoped: true, fixed: null, name: null, propertyScoped: true };
    minStr = rawArgs[0];
    maxStr = rawArgs[1];
  }

  const opts = prop !== undefined ? { ...NATIVE_MATH_OPTS, prop } : NATIVE_MATH_OPTS;
  const minEval = buildExpression(tokenize(expandBareParens(minStr)), opts);
  const maxEval = buildExpression(tokenize(expandBareParens(maxStr)), opts);
  const stepEval =
    stepStr === null ? null : buildExpression(tokenize(expandBareParens(stepStr)), opts);
  if (minEval === null || maxEval === null || (stepStr !== null && stepEval === null)) {
    return null;
  }

  const range = prop === undefined ? undefined : mathRangeOf(prop);

  return env => {
    const minR = minEval(env);
    const maxR = maxEval(env);
    const stepR = stepEval === null ? null : stepEval(env);
    if (minR === null || maxR === null || (stepEval !== null && stepR === null)) return null;
    const operands = stepR === null ? [minR, maxR] : [minR, maxR, stepR];
    const unit = unifyUnits(operands);
    if (unit === null) return null;

    const min = minR.value;
    const max = maxR.value < min ? min : maxR.value;
    const R = computeRandomBase(key, prop, value, env);

    let out: number;
    if (stepR === null) {
      out = min + R * (max - min);
    } else {
      const step = stepR.value;
      if (step <= 0 || !Number.isFinite(step)) return null;
      const epsilon = step / 1000 || Number.MIN_VALUE;
      let n = Math.floor((max - min) / step);
      if (
        Math.abs(max - (min + n * step)) > epsilon &&
        Math.abs(max - (min + (n + 1) * step)) <= epsilon
      ) {
        n += 1;
      }
      const stepIndex = R >= 1 ? n : Math.floor(R * (n + 1));
      const candidate = min + stepIndex * step;
      out = stepIndex === n && Math.abs(candidate - max) <= epsilon ? max : candidate;
    }

    const result = numericToCss({ unit, value: out });
    return range === undefined ? result : clampMathResult(result, range);
  };
}

function randomItemResolver(value: string, prop?: string): Resolver | null {
  if (value.charCodeAt(value.length - 1) !== $.CLOSE_PAREN) return null;
  const inner = value.slice('random-item('.length, -1).trim();
  if (inner.length === 0) return null;

  let keyRaw: string;
  let items: string[];

  const semiParts = splitTopLevelByChar(inner, 0x3b /* ; */);
  if (semiParts.length > 1) {
    const commaInFirst = topLevelCommaIdx(semiParts[0]);
    if (commaInFirst !== -1) {
      keyRaw = semiParts[0].slice(0, commaInFirst).trim();
      items = [
        semiParts[0].slice(commaInFirst + 1).trim(),
        ...semiParts.slice(1).map(s => s.trim()),
      ];
    } else {
      keyRaw = semiParts[0].trim();
      items = semiParts.slice(1).map(s => s.trim());
    }
  } else {
    const commaParts = splitTopLevelByChar(inner, $.COMMA);
    if (commaParts.length < 2) return null;
    keyRaw = commaParts[0].trim();
    items = commaParts.slice(1).map(s => s.trim());
  }

  const key = parseRandomKey(keyRaw);
  if (key === null || items.length === 0) return null;

  return env => {
    const R = computeRandomBase(key, prop, value, env);
    const idx = R >= 1 ? items.length - 1 : Math.floor(R * items.length);
    return resolveBranchValue(items[idx], prop, env);
  };
}

/**
 * Apply resolvers onto a style object in-place at render time. Returns
 * a NEW object (preserves the cached `base` object's identity).
 *
 * Hot path (no resolvers) is kept tiny so V8 inlines the call at the
 * many `applyResolvers(_, [], _)` use sites. The cached slow path
 * lives in {@link applyResolversWithCache} where a single-slot
 * identity cache on (resolvers, base, env) returns the previously
 * built output object when the inputs are reference-stable across
 * renders.
 */
export function applyResolvers(
  base: Dict<unknown>,
  resolvers: Array<[string, Resolver]>,
  env: ResolveEnv
): Dict<unknown> {
  if (resolvers.length === 0) return base;
  return applyResolversWithCache(base, resolvers, env);
}

const APPLY_CACHE: unique symbol = Symbol('sc-apply-cache');

interface ResolversWithCache extends Array<[string, Resolver]> {
  [APPLY_CACHE]?: { base: unknown; env: unknown; result: Dict<unknown> };
}

function applyResolversWithCache(
  base: Dict<unknown>,
  resolvers: Array<[string, Resolver]>,
  env: ResolveEnv
): Dict<unknown> {
  const stashed = (resolvers as ResolversWithCache)[APPLY_CACHE];
  if (stashed !== undefined && stashed.base === base && stashed.env === env) {
    return stashed.result;
  }
  const out = { ...base };
  for (let i = 0; i < resolvers.length; i++) {
    const pair = resolvers[i];
    const key = pair[0];
    const v = pair[1](env);
    if (v === null) delete out[key];
    else out[key] = v;
  }
  (resolvers as ResolversWithCache)[APPLY_CACHE] = { base, env, result: out };
  return out;
}

/**
 * Replace `var(--name, fallback?)` occurrences against the cascade-
 * published map. Missing target or cycle ⇒ fallback if provided,
 * otherwise `null` (the consuming declaration is invalid and dropped).
 * Cycle-safe via a visited set carried through recursion.
 */
export function substituteVars(
  value: string,
  customProperties: ReadonlyMap<string, string> | null,
  visited?: Set<string>,
  /** The component's OWN declarations; the only source a registered
   *  `inherits: false` property may read from (besides its initial). */
  own?: ReadonlyMap<string, string> | null
): string | null {
  if (indexOfUnquotedSubstring(value, 'var(', 0) === -1) return value;
  let out = '';
  let i = 0;
  const len = value.length;
  while (i < len) {
    const idx = indexOfUnquotedSubstring(value, 'var(', i);
    if (idx === -1) {
      out += value.substring(i);
      break;
    }
    out += value.substring(i, idx);
    const callEnd = findMatchingClose(value, idx + 3);
    if (callEnd === -1) return null;
    const args = value.substring(idx + 4, callEnd);
    const commaIdx = topLevelCommaIdx(args);
    const rawName = (commaIdx === -1 ? args : args.substring(0, commaIdx)).trim();
    const hasFallback = commaIdx !== -1;
    const fallback = hasFallback ? args.substring(commaIdx + 1).trim() : '';
    // The first argument can itself be a `var()` call (recursive
    // substitution). Resolve it before looking up the resulting name.
    let name = rawName;
    if (indexOfUnquotedSubstring(name, 'var(', 0) !== -1) {
      const resolvedName = substituteVars(name, customProperties, visited, own);
      if (resolvedName === null) {
        name = '';
      } else {
        name = resolvedName.trim();
      }
    }
    const localVisited = visited ?? new Set<string>();
    let resolved: string | null;
    if (name.length < 3 || name.charCodeAt(0) !== 0x2d || name.charCodeAt(1) !== 0x2d) {
      // Not a valid <custom-property-name>; treat the var() as referring
      // to the guaranteed-invalid value and let the fallback handle it.
      resolved = null;
    } else if (localVisited.has(name)) {
      resolved = null;
    } else {
      localVisited.add(name);
      // Registered properties (CSS Properties and Values API): an
      // `inherits: false` registration only reads the component's own
      // declarations, and an unset registered property resolves to its
      // typed initial value before the var() fallback is considered.
      const reg = getCssPropertyRegistration(name);
      let direct: string | undefined;
      if (reg !== undefined && !reg.inherits) {
        direct = own != null ? own.get(name) : undefined;
      } else {
        direct = customProperties !== null ? customProperties.get(name) : undefined;
      }
      if (direct === undefined && reg !== undefined && reg.initialValue !== null) {
        direct = reg.initialValue;
      }
      resolved =
        direct !== undefined ? substituteVars(direct, customProperties, localVisited, own) : null;
      localVisited.delete(name);
    }
    if (resolved === null) {
      // Bare trailing comma is a valid "empty fallback"; if the fallback
      // is empty (or itself fails to substitute) the consuming
      // declaration is invalid and the caller drops it.
      if (!hasFallback || fallback === '') return null;
      const substitutedFallback = substituteVars(fallback, customProperties, localVisited, own);
      if (substitutedFallback === null) return null;
      out += substitutedFallback;
    } else {
      out += resolved;
    }
    i = callEnd + 1;
  }
  return out;
}

/**
 * Quote-aware substring finder. Skips matches inside `"…"` / `'…'`
 * string literals (treating `\<x>` inside as an escape). Used to find
 * unquoted `var(--` (compile-time defer gate) and unquoted `var(`
 * (runtime walk that also catches `var(var(--name))` wrappers).
 */
export function indexOfUnquotedSubstring(value: string, needle: string, from: number): number {
  const firstHit = value.indexOf(needle, from);
  if (firstHit === -1) return -1;
  // No quotes between `from` and the first hit ⇒ definitely unquoted.
  if (value.lastIndexOf('"', firstHit) < from && value.lastIndexOf("'", firstHit) < from) {
    return firstHit;
  }
  const len = value.length;
  let i = from;
  while (i < len) {
    const c = value.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      const quote = c;
      i++;
      while (i < len) {
        const d = value.charCodeAt(i);
        if (d === 0x5c) {
          i += 2;
          continue;
        }
        if (d === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (value.startsWith(needle, i)) return i;
    i++;
  }
  return -1;
}

function hasRelativeFromPrefixInline(value: string, openParenIdx: number): boolean {
  let i = openParenIdx + 1;
  const n = value.length;
  while (i < n) {
    const c = value.charCodeAt(i);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c) i++;
    else break;
  }
  if (i + 4 >= n) return false;
  const f = value.charCodeAt(i);
  const r = value.charCodeAt(i + 1);
  const o = value.charCodeAt(i + 2);
  const m = value.charCodeAt(i + 3);
  if ((f !== 0x66 && f !== 0x46) || (r !== 0x72 && r !== 0x52)) return false;
  if ((o !== 0x6f && o !== 0x4f) || (m !== 0x6d && m !== 0x4d)) return false;
  const after = value.charCodeAt(i + 4);
  return after === 0x20 || after === 0x09 || after === 0x0a || after === 0x0d || after === 0x0c;
}
