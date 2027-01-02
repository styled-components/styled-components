import { Dict } from '../../types';
import { getColorMathPack } from '../features/registry';
import { hasRelativeFromPrefix } from './polyfills/relativeColorPrefix';
import { getSystemColorPlatformColor, isCssSystemColorKeyword } from './polyfills/systemColors';
import { Token, TokenKind } from './tokens';
import { tokenize } from './tokenize';
import { TokenStream } from './tokenStream';
import { ABSOLUTE_LENGTH_PX_PER_UNIT } from './units';

/**
 * Strip a {@link TokenKind.Slash} interlopers from a token array so
 * 1-4 value parsers can operate on space-separated tokens cleanly.
 * Most shorthands reject slashes outright; a few (`aspect-ratio`, `font`)
 * want the slash, so they don't use this helper.
 */
export function withoutSlashes(tokens: Token[]): Token[] {
  let hasSlash = false;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind === TokenKind.Slash) {
      hasSlash = true;
      break;
    }
  }
  if (!hasSlash) return tokens;
  return tokens.filter(t => t.kind !== TokenKind.Slash);
}

/**
 * Read the next "value" token that counts as a length-like unit for
 * directional shorthands (margin/padding/border*): LENGTH (inc. 0),
 * NUMBER (bare; css-to-react-native style, emits as-is), PERCENT, theme
 * SENTINEL (resolved at render time), or a deferred CSS Function (`env`,
 * `calc`, `min`, `max`, `clamp`, `light-dark`) that the runtime resolver
 * pipeline picks up after shorthand expansion.
 * Returns the token or `null` on mismatch.
 */
export function consumeDimensionLike(stream: TokenStream): Token | null {
  const t = stream.peek();
  if (!t || acceptDimensionLike(t) === null) return null;
  stream.consume();
  return t;
}

/**
 * Read the next "color-like" token: hex, color keyword, CSS Color 4 system
 * color keyword, color function, `currentColor`. Conservative; anything RN's
 * normalize-colors accepts.
 */
export function consumeColor(stream: TokenStream): Token | null {
  const t = stream.peek();
  if (!t) return null;
  if (t.kind === TokenKind.Hash) {
    stream.consume();
    return t;
  }
  if (t.kind === TokenKind.Function) {
    const name = t.name || '';
    // rgb / rgba / hsl / hsla / hwb / lab / lch / oklab / oklch / color / color-mix / contrast-color
    if (
      name === 'rgb' ||
      name === 'rgba' ||
      name === 'hsl' ||
      name === 'hsla' ||
      name === 'hwb' ||
      name === 'lab' ||
      name === 'lch' ||
      name === 'oklab' ||
      name === 'oklch' ||
      name === 'color' ||
      name === 'color-mix' ||
      name === 'contrast-color' ||
      name === 'light-dark'
    ) {
      stream.consume();
      return t;
    }
  }
  if (t.kind === TokenKind.Ident) {
    const n = t.name || '';
    if (
      n === 'currentcolor' ||
      n === 'transparent' ||
      Object.prototype.hasOwnProperty.call(NAMED_COLOR_HEX, n) ||
      isCssSystemColorKeyword(n)
    ) {
      stream.consume();
      return t;
    }
  }
  // A theme sentinel (`\0sc:colors.fg:#000`) is a whole color value the
  // resolver pass converts at render time.
  if (t.kind === TokenKind.Sentinel) {
    stream.consume();
    return t;
  }
  return null;
}

/** True when `arg` tokenizes as exactly one {@link consumeColor} atom. */
export function isSingleTokenColorArg(arg: string): boolean {
  const tokens = tokenize(arg);
  if (tokens.length === 0) return false;
  const stream = new TokenStream(tokens);
  if (consumeColor(stream) === null) return false;
  return stream.eof();
}

const MODERN_COLOR_FN_NAMES = new Set([
  'oklch',
  'oklab',
  'lch',
  'lab',
  'color',
  'color-mix',
  'contrast-color',
]);

/** Map a color token's authored substring to an RN color value. */
export function colorTokenToRnStyleValue(t: Token): unknown {
  if (t.kind === TokenKind.Function) {
    const name = t.name;
    const isModern =
      MODERN_COLOR_FN_NAMES.has(name) ||
      ((name === 'rgb' || name === 'rgba' || name === 'hsl' || name === 'hsla' || name === 'hwb') &&
        hasRelativeFromPrefix(t.raw, name.length));
    if (isModern) {
      const folded = getColorMathPack()?.staticColorFunctionToHex(t);
      if (folded !== null && folded !== undefined) return folded;
    }
  }
  return cssColorRawToRnStyleValue(t.raw);
}

/** Same as {@link colorTokenToRnStyleValue} for raw declaration substrings. */
export function cssColorRawToRnStyleValue(raw: string): unknown {
  const folded = getSystemColorPlatformColor(raw);
  return folded !== null ? folded : raw;
}

/**
 * Convert a token to the string value RN expects for that property.
 * For dimension-like tokens this is a number (or `'50%'` / `'auto'` string);
 * for colors / keywords / functions it's the raw source substring.
 */
export function tokenToValue(t: Token): number | string {
  if (t.kind === TokenKind.Length) {
    if (t.unit === 'px' || t.unit === '') return t.value;
    if (t.value === 0) return 0;
    const absRatio = ABSOLUTE_LENGTH_PX_PER_UNIT[t.unit];
    if (absRatio !== undefined) return t.value * absRatio;
    return t.raw;
  }
  if (t.kind === TokenKind.Number) return t.value;
  if (t.kind === TokenKind.Percent) return t.raw;
  return t.raw;
}

/**
 * Directional 1-4 expansion. Pre-computed `keys` avoid per-call string
 * concat (`prefix + dir + suffix`) which was a measurable cold-path cost.
 * Single-value form emits `bareKey` for CSSTN parity (`{borderWidth: 10}`).
 */
export function directional(
  tokens: Token[],
  bareKey: string,
  keys: readonly [string, string, string, string]
): Dict<unknown> | null {
  const stripped = withoutSlashes(tokens);
  const len = stripped.length;
  if (len < 1 || len > 4) return null;
  const values: Token[] = new Array(len);
  for (let i = 0; i < len; i++) {
    const t = acceptDimensionLike(stripped[i]);
    if (t === null) return null;
    values[i] = t;
  }
  if (len === 1) return { [bareKey]: tokenToValue(values[0]) };
  // 1→aaaa  2→abab  3→abcb  4→abcd
  const top = values[0];
  const right = values[1];
  const bottom = len >= 3 ? values[2] : top;
  const left = len === 4 ? values[3] : right;
  return {
    [keys[0]]: tokenToValue(top),
    [keys[1]]: tokenToValue(right),
    [keys[2]]: tokenToValue(bottom),
    [keys[3]]: tokenToValue(left),
  };
}

/**
 * Directional 1-4 expansion but with color tokens (borderColor).
 * Single-value emits the bare prop (RN accepts scalar `borderColor`).
 */
export function directionalColor(
  tokens: Token[],
  bareKey: string,
  keys: readonly [string, string, string, string]
): Dict<unknown> | null {
  const stripped = withoutSlashes(tokens);
  const stream = new TokenStream(stripped);
  const values: Token[] = [];
  while (values.length < 4 && !stream.eof()) {
    const t = consumeColor(stream);
    if (t === null) return null;
    values.push(t);
  }
  if (!stream.eof() || values.length === 0) return null;

  if (values.length === 1) {
    return { [bareKey]: colorTokenToRnStyleValue(values[0]) };
  }

  const [top, right = top, bottom = top, left = right] = values;
  const out: Dict<unknown> = {};
  out[keys[0]] = colorTokenToRnStyleValue(top);
  out[keys[1]] = colorTokenToRnStyleValue(right);
  out[keys[2]] = colorTokenToRnStyleValue(bottom);
  out[keys[3]] = colorTokenToRnStyleValue(left);
  return out;
}

/** Predicate-only form for callers that already hold the token. */
function acceptDimensionLike(t: Token): Token | null {
  const k = t.kind;
  if (k === TokenKind.Length || k === TokenKind.Number || k === TokenKind.Percent) return t;
  if (k === TokenKind.Ident && t.name === 'auto') return t;
  if (k === TokenKind.Function) {
    const name = t.name || '';
    if (name === 'env' || name === 'calc' || name === 'min' || name === 'max' || name === 'clamp') {
      return t;
    }
  }
  return null;
}

/** All 148 CSS Color 4 named colors mapped to 6-digit lowercase hex strings. */
export const NAMED_COLOR_HEX: Readonly<Record<string, string>> = {
  aliceblue: 'f0f8ff',
  antiquewhite: 'faebd7',
  aqua: '00ffff',
  aquamarine: '7fffd4',
  azure: 'f0ffff',
  beige: 'f5f5dc',
  bisque: 'ffe4c4',
  black: '000000',
  blanchedalmond: 'ffebcd',
  blue: '0000ff',
  blueviolet: '8a2be2',
  brown: 'a52a2a',
  burlywood: 'deb887',
  cadetblue: '5f9ea0',
  chartreuse: '7fff00',
  chocolate: 'd2691e',
  coral: 'ff7f50',
  cornflowerblue: '6495ed',
  cornsilk: 'fff8dc',
  crimson: 'dc143c',
  cyan: '00ffff',
  darkblue: '00008b',
  darkcyan: '008b8b',
  darkgoldenrod: 'b8860b',
  darkgray: 'a9a9a9',
  darkgreen: '006400',
  darkgrey: 'a9a9a9',
  darkkhaki: 'bdb76b',
  darkmagenta: '8b008b',
  darkolivegreen: '556b2f',
  darkorange: 'ff8c00',
  darkorchid: '9932cc',
  darkred: '8b0000',
  darksalmon: 'e9967a',
  darkseagreen: '8fbc8f',
  darkslateblue: '483d8b',
  darkslategray: '2f4f4f',
  darkslategrey: '2f4f4f',
  darkturquoise: '00ced1',
  darkviolet: '9400d3',
  deeppink: 'ff1493',
  deepskyblue: '00bfff',
  dimgray: '696969',
  dimgrey: '696969',
  dodgerblue: '1e90ff',
  firebrick: 'b22222',
  floralwhite: 'fffaf0',
  forestgreen: '228b22',
  fuchsia: 'ff00ff',
  gainsboro: 'dcdcdc',
  ghostwhite: 'f8f8ff',
  gold: 'ffd700',
  goldenrod: 'daa520',
  gray: '808080',
  green: '008000',
  greenyellow: 'adff2f',
  grey: '808080',
  honeydew: 'f0fff0',
  hotpink: 'ff69b4',
  indianred: 'cd5c5c',
  indigo: '4b0082',
  ivory: 'fffff0',
  khaki: 'f0e68c',
  lavender: 'e6e6fa',
  lavenderblush: 'fff0f5',
  lawngreen: '7cfc00',
  lemonchiffon: 'fffacd',
  lightblue: 'add8e6',
  lightcoral: 'f08080',
  lightcyan: 'e0ffff',
  lightgoldenrodyellow: 'fafad2',
  lightgray: 'd3d3d3',
  lightgreen: '90ee90',
  lightgrey: 'd3d3d3',
  lightpink: 'ffb6c1',
  lightsalmon: 'ffa07a',
  lightseagreen: '20b2aa',
  lightskyblue: '87cefa',
  lightslategray: '778899',
  lightslategrey: '778899',
  lightsteelblue: 'b0c4de',
  lightyellow: 'ffffe0',
  lime: '00ff00',
  limegreen: '32cd32',
  linen: 'faf0e6',
  magenta: 'ff00ff',
  maroon: '800000',
  mediumaquamarine: '66cdaa',
  mediumblue: '0000cd',
  mediumorchid: 'ba55d3',
  mediumpurple: '9370db',
  mediumseagreen: '3cb371',
  mediumslateblue: '7b68ee',
  mediumspringgreen: '00fa9a',
  mediumturquoise: '48d1cc',
  mediumvioletred: 'c71585',
  midnightblue: '191970',
  mintcream: 'f5fffa',
  mistyrose: 'ffe4e1',
  moccasin: 'ffe4b5',
  navajowhite: 'ffdead',
  navy: '000080',
  oldlace: 'fdf5e6',
  olive: '808000',
  olivedrab: '6b8e23',
  orange: 'ffa500',
  orangered: 'ff4500',
  orchid: 'da70d6',
  palegoldenrod: 'eee8aa',
  palegreen: '98fb98',
  paleturquoise: 'afeeee',
  palevioletred: 'db7093',
  papayawhip: 'ffefd5',
  peachpuff: 'ffdab9',
  peru: 'cd853f',
  pink: 'ffc0cb',
  plum: 'dda0dd',
  powderblue: 'b0e0e6',
  purple: '800080',
  rebeccapurple: '663399',
  red: 'ff0000',
  rosybrown: 'bc8f8f',
  royalblue: '4169e1',
  saddlebrown: '8b4513',
  salmon: 'fa8072',
  sandybrown: 'f4a460',
  seagreen: '2e8b57',
  seashell: 'fff5ee',
  sienna: 'a0522d',
  silver: 'c0c0c0',
  skyblue: '87ceeb',
  slateblue: '6a5acd',
  slategray: '708090',
  slategrey: '708090',
  snow: 'fffafa',
  springgreen: '00ff7f',
  steelblue: '4682b4',
  tan: 'd2b48c',
  teal: '008080',
  thistle: 'd8bfd8',
  tomato: 'ff6347',
  turquoise: '40e0d0',
  violet: 'ee82ee',
  wheat: 'f5deb3',
  white: 'ffffff',
  whitesmoke: 'f5f5f5',
  yellow: 'ffff00',
  yellowgreen: '9acd32',
};
