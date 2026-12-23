import { Dict } from '../../../types';
import { warnOnce } from '../dev';
import { isGenericFamily, resolveGenericFamily } from '../polyfills/genericFamily';
import { clampToRange, mathRangeOf, resolveStaticMathFunction } from '../polyfills/mathFns';
import { buildResolver } from '../polyfills/resolvers';
import { tokenToValue, withoutSlashes } from '../shorthandHelpers';
import { decodeName } from '../tokenize';
import { AngleToken, LengthToken, lengthToken, sentinelToken, Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';
import { ABSOLUTE_LENGTH_PX_PER_UNIT } from '../units';

const FONT_STYLES = new Set(['italic', 'oblique']);
const FONT_WEIGHTS = new Set([
  '100',
  '200',
  '300',
  '400',
  '500',
  '600',
  '700',
  '800',
  '900',
  'bold',
  'bolder',
  'lighter',
  'normal',
]);
const FONT_VARIANTS = new Set(['small-caps']);

const FONT_WIDTH_KEYWORDS = new Set([
  'ultra-condensed',
  'extra-condensed',
  'condensed',
  'semi-condensed',
  'semi-expanded',
  'expanded',
  'extra-expanded',
  'ultra-expanded',
]);
const ABSOLUTE_SIZE_PX: Record<string, number> = {
  'xx-small': 9,
  'x-small': 10,
  small: 13,
  medium: 16,
  large: 18,
  'x-large': 24,
  'xx-large': 32,
  'xxx-large': 48,
};
const RELATIVE_SIZE_SENTINELS: Record<string, string> = {
  larger: '\0+',
  smaller: '\0-',
};
const SYSTEM_FONT_KEYWORDS = new Set([
  'caption',
  'icon',
  'menu',
  'message-box',
  'small-caption',
  'status-bar',
]);

function warnFontUnsupported(reason: 'width' | 'relative' | 'system', value: string): void {
  if (!__DEV__) return;
  if (reason === 'width') {
    warnOnce(
      'native-font-width-unsupported',
      '`font: ' +
        value +
        '` uses a font-width / font-stretch keyword. React Native does not control glyph width; the declaration is ignored. rn-web keeps the authored value. Remove the keyword and pick a font family that has the width you want.',
      value
    );
    return;
  }
  if (reason === 'relative') {
    warnOnce(
      'native-font-relative-size-unsupported',
      '`font: ' +
        value +
        '` uses a relative-size keyword (smaller / larger), which React Native does not support. Use a specific length such as `14px`.',
      value
    );
    return;
  }
  warnOnce(
    'native-font-system-name-unsupported',
    '`font: ' +
      value +
      '` is a system font name. There is no cross-platform mapping; pick a font-family explicitly.',
    value
  );
}

function rawTokens(tokens: Token[]): string {
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === TokenKind.Comma) {
      out += ',';
      continue;
    }
    if (out.length !== 0) out += ' ';
    out += t.raw;
  }
  return out;
}

/** `font: [<style>] [<weight>] [<variant>] <size>[/<line-height>] <family>`. */
export function fontShorthand(tokens: Token[]): Dict<unknown> | null {
  if (tokens.length === 1 && tokens[0].kind === TokenKind.Ident) {
    const name = tokens[0].name;
    if (SYSTEM_FONT_KEYWORDS.has(name)) {
      warnFontUnsupported('system', name);
      return {};
    }
  }
  // Substitute keyword font-sizes with deterministic values so web,
  // iOS, and Android resolve identically. Absolute-size keywords fold
  // to the CSS reference pixel value; relative-size keywords emit a
  // sentinel string the cascade resolver turns into the next ramp
  // entry (or a 1.2 / 1/1.2 factor) at render time.
  const normalized: Token[] = new Array(tokens.length);
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === TokenKind.Ident) {
      if (FONT_WIDTH_KEYWORDS.has(t.name)) {
        warnFontUnsupported('width', rawTokens(tokens));
        return {};
      }
      const sentinel = RELATIVE_SIZE_SENTINELS[t.name];
      if (sentinel !== undefined) {
        normalized[i] = sentinelToken(sentinel, '', '');
        continue;
      }
      const px = ABSOLUTE_SIZE_PX[t.name];
      if (px !== undefined) {
        normalized[i] = lengthToken(px + 'px', px, 'px');
        continue;
      }
    }
    normalized[i] = t;
  }
  const stream = new TokenStream(normalized);

  let fontStyle: string | undefined;
  let fontWeight: string | number | undefined;
  let fontVariant: string[] | undefined;

  // Up to 3 leading keywords (style/weight/variant), any order
  for (let i = 0; i < 3; i++) {
    const t = stream.peek();
    if (t === undefined) break;
    if (t.kind === TokenKind.Ident && t.name === 'normal') {
      stream.consume();
      continue;
    }
    if (fontStyle === undefined && t.kind === TokenKind.Ident && FONT_STYLES.has(t.name)) {
      fontStyle = t.name;
      stream.consume();
      continue;
    }
    if (
      fontWeight === undefined &&
      ((t.kind === TokenKind.Ident && FONT_WEIGHTS.has(t.name)) ||
        (t.kind === TokenKind.Number && FONT_WEIGHTS.has(String(t.value))))
    ) {
      fontWeight = t.kind === TokenKind.Number ? t.value : t.name;
      stream.consume();
      continue;
    }
    if (fontVariant === undefined && t.kind === TokenKind.Ident && FONT_VARIANTS.has(t.name)) {
      fontVariant = [t.name];
      stream.consume();
      continue;
    }
    break;
  }

  // Required: font-size
  const sizeTok = stream.consume();
  if (
    !sizeTok ||
    (sizeTok.kind !== TokenKind.Length &&
      sizeTok.kind !== TokenKind.Percent &&
      sizeTok.kind !== TokenKind.Function &&
      sizeTok.kind !== TokenKind.Sentinel)
  ) {
    return null;
  }
  const fontSize =
    sizeTok.kind === TokenKind.Sentinel
      ? sizeTok.raw
      : sizeTok.kind === TokenKind.Function
        ? foldMathToken(sizeTok, 'fontSize')
        : tokenToValue(sizeTok);
  if (fontSize === null) return null;

  let lineHeight: number | string | undefined;
  if (stream.peek()?.kind === TokenKind.Slash) {
    stream.consume();
    const lhTok = stream.consume();
    if (!lhTok) return null;
    if (lhTok.kind === TokenKind.Number) lineHeight = lhTok.value;
    else if (lhTok.kind === TokenKind.Length || lhTok.kind === TokenKind.Percent) {
      if (lhTok.kind === TokenKind.Percent && typeof fontSize === 'number') {
        lineHeight = (fontSize * lhTok.value) / 100;
      } else {
        lineHeight = tokenToValue(lhTok);
      }
    } else if (lhTok.kind === TokenKind.Function) {
      const math = foldMathToken(lhTok, 'lineHeight');
      if (math === null) return null;
      lineHeight = math;
    } else return null;
  }

  // Required: font-family (one or more idents/strings)
  const fontFamily = readFontFamily(stream);
  if (fontFamily === null) return null;

  const hasFamilyFallbacks = !stream.eof();
  if (__DEV__ && hasFamilyFallbacks) {
    warnOnce(
      'native-font-family-fallbacks-dropped',
      '`font-family` accepts one family on React Native. Extra comma-separated fallbacks are ignored on iOS and Android. List only the family you want.',
      fontFamily.name
    );
  }

  const resolvedFamily =
    !fontFamily.quoted && isGenericFamily(fontFamily.name)
      ? resolveGenericFamily(fontFamily.name)
      : fontFamily.name;

  const out: Dict<unknown> = {
    fontStyle: fontStyle !== undefined ? fontStyle : 'normal',
    fontWeight: fontWeight !== undefined ? fontWeight : 'normal',
    fontVariant: fontVariant !== undefined ? fontVariant : [],
    fontSize,
    fontFamily: resolvedFamily,
  };
  if (lineHeight !== undefined) out.lineHeight = lineHeight;
  return out;
}

/**
 * `font-family: <family-name>+, …`. RN's `fontFamily` is a single string, so
 * comma-separated fallback lists collapse to the first family with a one-time
 * warn. Generic keywords (`serif`, `system-ui`, etc.) resolve to a platform
 * face.
 */
export function fontFamilyShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const family = readFontFamily(stream);
  if (family === null) return null;

  const hasFallbacks = !stream.eof();
  if (__DEV__ && hasFallbacks) {
    warnOnce(
      'native-font-family-fallbacks-dropped',
      '`font-family` accepts one family on React Native. Extra comma-separated fallbacks are ignored on iOS and Android. List only the family you want.',
      family.name
    );
  }

  // Generic keyword resolution: bare idents only (quoted strings are
  // author-supplied face names).
  if (!family.quoted && isGenericFamily(family.name)) {
    return { fontFamily: resolveGenericFamily(family.name) };
  }
  return { fontFamily: family.name };
}

/**
 * `font-style: normal | italic | oblique [ <angle [-90deg,90deg]> | left | right ]?`.
 * RN's fontStyle only accepts `normal | italic`, so `oblique` (and its angle /
 * direction arguments) collapses to `italic` on native with a dev warn naming
 * the dropped argument. Out-of-range angles are rejected.
 */
const OBLIQUE_DIRECTION = new Set(['left', 'right']);

export function fontStyleHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const first = stream.consume();
  if (!first || first.kind !== TokenKind.Ident) return null;
  const name = first.name;

  if (name === 'normal' || name === 'italic') {
    if (!stream.eof()) return null;
    return { fontStyle: name };
  }

  if (name === 'oblique') {
    if (stream.eof()) return { fontStyle: 'italic' };
    const arg = stream.consume();
    if (!arg || !stream.eof()) return null;
    if (arg.kind === TokenKind.Ident && arg.name && OBLIQUE_DIRECTION.has(arg.name)) {
      return { fontStyle: 'italic' };
    }
    if (arg.kind !== TokenKind.Angle) return null;
    const deg = degreesOf(arg);
    if (deg === null || deg < -90 || deg > 90) return null;
    if (__DEV__) {
      warnOnce(
        'native-font-oblique-angle-dropped',
        '`font-style: oblique <angle>` maps to `italic` on React Native because RN cannot control glyph slant. For exact slant, use an italic font face or a slant-axis variable font.',
        arg.raw
      );
    }
    return { fontStyle: 'italic' };
  }
  return null;
}

/** Convert an Angle token's value into degrees regardless of source unit. */
function degreesOf(t: AngleToken): number | null {
  switch (t.unit) {
    case 'deg':
      return t.value;
    case 'rad':
      return (t.value * 180) / Math.PI;
    case 'grad':
      return (t.value * 360) / 400;
    case 'turn':
      return t.value * 360;
    default:
      return null;
  }
}

/**
 * Length-token fold shared by `line-height` / `letter-spacing` /
 * `font-size`: px / unitless pass through as-is, other absolute units
 * fold via the shared absolute-unit ratio table, and everything else (em / rem /
 * lh / rlh / viewport / container) defers to `buildResolver` so parser
 * acceptance tracks resolver coverage automatically.
 */
type LengthFold =
  | { kind: 'value'; value: number }
  | { kind: 'resolver'; raw: string }
  | { kind: 'unsupported' };

function foldLengthToken(t: LengthToken): LengthFold {
  if (t.unit === 'px' || t.unit === '') return { kind: 'value', value: t.value };
  const absRatio = ABSOLUTE_LENGTH_PX_PER_UNIT[t.unit];
  if (absRatio !== undefined) return { kind: 'value', value: t.value * absRatio };
  if (buildResolver(t.raw) !== null) return { kind: 'resolver', raw: t.raw };
  return { kind: 'unsupported' };
}

/**
 * Math-function counterpart of {@link foldLengthToken}: a static result folds
 * to a number held to the range of the native style key `key`; one that needs
 * the render environment (em, rem, viewport units) keeps its authored text for
 * the resolver, which holds its result to the same range; `null` drops the
 * declaration. A percentage in these properties refers to the font size, which
 * the math resolver cannot anchor (it resolves against the container width),
 * so any percentage drops.
 */
function foldMathToken(t: Token, key: string): number | string | null {
  const folded = resolveStaticMathFunction(t);
  if (folded !== null && (folded.unit === '' || folded.unit === 'px')) {
    const range = mathRangeOf(key);
    return range === undefined ? folded.value : clampToRange(folded.value, range);
  }
  if (t.raw.indexOf('%') !== -1 || buildResolver(t.raw) === null) return null;
  return t.raw;
}

/**
 * `line-height` handler. Numeric multipliers and px resolve at compile
 * time; absolute lengths fold via the unit ratio table; everything else delegates
 * to buildResolver so coverage tracks the resolver automatically.
 */
export function lineHeightHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || !stream.eof()) return null;

  if (t.kind === TokenKind.Number) return { lineHeight: t.value };
  if (t.kind === TokenKind.Length) {
    const folded = foldLengthToken(t);
    if (folded.kind === 'value') return { lineHeight: folded.value };
    if (folded.kind === 'resolver') return { lineHeight: folded.raw };
    if (__DEV__) {
      warnOnce(
        'native-line-height-unit-unsupported',
        '`line-height: ' +
          t.raw +
          '` is ignored on React Native. Use a unitless multiplier (`line-height: 1.4`), px (`line-height: 20px`), or a font-relative / viewport / container unit.',
        t.unit
      );
    }
    return {};
  }
  if (t.kind === TokenKind.Percent) {
    // Percent anchors at the inherited font-size like em.
    return { lineHeight: t.value / 100 + 'em' };
  }
  if (t.kind === TokenKind.Function) {
    const math = foldMathToken(t, 'lineHeight');
    return math === null ? null : { lineHeight: math };
  }
  if (t.kind === TokenKind.Ident && t.name === 'normal') return {};
  return null;
}

/**
 * `letter-spacing` handler. Numeric and px values resolve at compile time;
 * absolute lengths fold via the unit ratio table; everything else delegates to
 * buildResolver.
 */
export function letterSpacingHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || !stream.eof()) return null;

  if (t.kind === TokenKind.Number) return { letterSpacing: t.value };
  if (t.kind === TokenKind.Length) {
    const folded = foldLengthToken(t);
    if (folded.kind === 'value') return { letterSpacing: folded.value };
    if (folded.kind === 'resolver') return { letterSpacing: folded.raw };
    if (__DEV__) {
      warnOnce(
        'native-letter-spacing-unit-unsupported',
        '`letter-spacing: ' +
          t.raw +
          '` is ignored on React Native. Use a number, px, or a font-relative / viewport / container unit.',
        t.unit
      );
    }
    return {};
  }
  if (t.kind === TokenKind.Function) {
    const math = foldMathToken(t, 'letterSpacing');
    return math === null ? null : { letterSpacing: math };
  }
  if (t.kind === TokenKind.Ident && t.name === 'normal') return { letterSpacing: 0 };
  return null;
}

/**
 * Standalone `font-size` handler. Routes through the same sentinels the
 * `font:` shorthand emits so the cascade resolver can fold relative-size
 * keywords and percentages at render time.
 */
export function fontSizeHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || !stream.eof()) return null;

  if (t.kind === TokenKind.Ident) {
    const name = t.name;
    const sentinel = RELATIVE_SIZE_SENTINELS[name];
    if (sentinel !== undefined) return { fontSize: sentinel };
    const px = ABSOLUTE_SIZE_PX[name];
    if (px !== undefined) return { fontSize: px };
    return null;
  }

  if (t.kind === TokenKind.Number && t.value === 0) {
    return { fontSize: 0 };
  }

  if (t.kind === TokenKind.Length) {
    if (t.value < 0) return null;
    const folded = foldLengthToken(t);
    if (folded.kind === 'value') return { fontSize: folded.value };
    if (folded.kind === 'resolver') return { fontSize: folded.raw };
    return null;
  }

  if (t.kind === TokenKind.Percent) {
    if (t.value < 0) return null;
    return { fontSize: t.value / 100 + 'em' };
  }

  if (t.kind === TokenKind.Function) {
    const math = foldMathToken(t, 'fontSize');
    return math === null ? null : { fontSize: math };
  }

  return null;
}

/** `font-variant: <ident>+`. RN keeps the array form. */
export function fontVariantShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const out: string[] = [];
  while (!stream.eof()) {
    const t = stream.consume();
    if (!t || (t.kind !== TokenKind.Ident && t.kind !== TokenKind.Comma)) return null;
    if (t.kind === TokenKind.Ident) out.push(t.name);
  }
  if (out.length === 0) return null;
  return { fontVariant: out };
}

const NUMERIC_FIGURE_VALUES = new Set(['lining-nums', 'oldstyle-nums']);
const NUMERIC_SPACING_VALUES = new Set(['proportional-nums', 'tabular-nums']);
const NUMERIC_UNSUPPORTED_VALUES = new Set([
  'diagonal-fractions',
  'ordinal',
  'slashed-zero',
  'stacked-fractions',
]);
const CAPS_UNSUPPORTED_VALUES = new Set([
  'all-petite-caps',
  'all-small-caps',
  'petite-caps',
  'titling-caps',
  'unicase',
]);

/** `font-variant-numeric` longhand emitting React Native's `fontVariant` array. */
export function fontVariantNumericHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const first = stream.peek();
  if (first === undefined) return null;
  if (first.kind === TokenKind.Ident && first.name === 'normal') {
    stream.consume();
    return stream.eof() ? { fontVariant: [] } : null;
  }

  let sawFigure = false;
  let sawSpacing = false;
  let sawFraction = false;
  let sawOrdinal = false;
  let sawSlashedZero = false;
  const out: string[] = [];

  while (!stream.eof()) {
    const t = stream.consume();
    if (!t || t.kind !== TokenKind.Ident) return null;
    const name = t.name;
    if (NUMERIC_FIGURE_VALUES.has(name)) {
      if (sawFigure) return null;
      sawFigure = true;
      out.push(name);
    } else if (NUMERIC_SPACING_VALUES.has(name)) {
      if (sawSpacing) return null;
      sawSpacing = true;
      out.push(name);
    } else if (NUMERIC_UNSUPPORTED_VALUES.has(name)) {
      if (name === 'diagonal-fractions' || name === 'stacked-fractions') {
        if (sawFraction) return null;
        sawFraction = true;
      } else if (name === 'ordinal') {
        if (sawOrdinal) return null;
        sawOrdinal = true;
      } else {
        if (sawSlashedZero) return null;
        sawSlashedZero = true;
      }
      if (__DEV__) {
        warnOnce(
          'native-font-variant-numeric-unsupported',
          '`font-variant-numeric: ' +
            name +
            "` is ignored on React Native. Use 'lining-nums', 'oldstyle-nums', 'proportional-nums', 'tabular-nums', or 'normal'.",
          name
        );
      }
    } else {
      return null;
    }
  }

  return out.length > 0 ? { fontVariant: out } : {};
}

/** `font-variant-caps` longhand emitting React Native's `fontVariant` array. */
export function fontVariantCapsHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || t.kind !== TokenKind.Ident || !stream.eof()) return null;
  const name = t.name;
  if (name === 'normal') return { fontVariant: [] };
  if (name === 'small-caps') return { fontVariant: ['small-caps'] };
  if (CAPS_UNSUPPORTED_VALUES.has(name)) {
    if (__DEV__) {
      warnOnce(
        'native-font-variant-caps-unsupported',
        '`font-variant-caps: ' +
          name +
          "` is ignored on React Native. Use 'small-caps' or 'normal'.",
        name
      );
    }
    return {};
  }
  return null;
}

/**
 * `aspect-ratio: auto || <ratio>`. `auto` alone yields `'auto'`. A ratio
 * (combined with `auto` or not) emits the number: non-replaced boxes use
 * the specified ratio per spec, and RN exposes no natural-ratio surface
 * so the same value applies to image-like components too (that replaced
 * case is the one documented deviation). A degenerate ratio (a zero
 * component) behaves as `auto` rather than failing the declaration.
 */
export function aspectRatioShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  let auto = false;
  let sawRatio = false;
  let ratio: number | null = null;

  for (let t = stream.peek(); t !== undefined; t = stream.peek()) {
    if (!auto && t.kind === TokenKind.Ident && t.name === 'auto') {
      auto = true;
      stream.consume();
      continue;
    }
    if (!sawRatio && t.kind === TokenKind.Number) {
      const numerator = t.value;
      stream.consume();
      sawRatio = true;
      let divisor = 1;
      if (stream.peek()?.kind === TokenKind.Slash) {
        stream.consume();
        const d = stream.consume();
        if (!d || d.kind !== TokenKind.Number) return null;
        divisor = d.value;
      }
      if (numerator < 0 || divisor < 0) return null;
      // Degenerate (zero component): leave `ratio` null so the
      // declaration behaves as `auto`.
      if (numerator > 0 && divisor > 0) ratio = numerator / divisor;
      continue;
    }
    return null;
  }

  if (ratio !== null) return { aspectRatio: ratio };
  if (auto || sawRatio) return { aspectRatio: 'auto' };
  return null;
}

interface FontFamilyName {
  name: string;
  quoted: boolean;
}

function readFontFamily(stream: TokenStream): FontFamilyName | null {
  // Read the first family name. CSS allows multiple fallback families
  // separated by commas; RN's `fontFamily` is a single string; we
  // return the first family and document the limitation. Use `raw` not
  // `name` for the bare-ident path so the family's original casing is
  // preserved (RN is case-sensitive when matching platform fonts). The
  // `quoted` flag flows back to the generic-family gate; quotes opt the
  // family out of generic resolution regardless of the spelling inside.
  const t = stream.consume();
  if (!t) return null;
  if (t.kind === TokenKind.String) return { name: t.text, quoted: true };
  if (t.kind === TokenKind.Ident) {
    const parts = [decodeName(t.raw)];
    for (let next = stream.peek(); next?.kind === TokenKind.Ident; next = stream.peek()) {
      parts.push(decodeName(next.raw));
      stream.consume();
    }
    const name = parts.join(' ');
    return name === '' ? null : { name, quoted: false };
  }
  return null;
}
