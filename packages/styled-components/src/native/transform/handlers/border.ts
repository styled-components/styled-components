import { splitTopLevelCommas } from '../../../parser/parser';
import { Dict } from '../../../types';
import { warnOnce } from '../dev';
import {
  colorTokenToRnStyleValue,
  consumeColor,
  consumeDimensionLike,
  directionalColor,
  tokenToValue,
  withoutSlashes,
} from '../shorthandHelpers';
import { tokenize } from '../tokenize';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

const BORDER_COLOR_KEYS = [
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
] as const;
const RN_BORDER_STYLES = new Set(['solid', 'dotted', 'dashed', 'none']);
export const CSS_LINE_STYLES = new Set([
  'none',
  'hidden',
  'dotted',
  'dashed',
  'solid',
  'double',
  'groove',
  'ridge',
  'inset',
  'outset',
]);
export const RN_OUTLINE_STYLES = new Set(['solid', 'dotted', 'dashed']);
export const WEB_ONLY_OUTLINE_STYLES = new Set([
  'auto',
  'double',
  'groove',
  'ridge',
  'inset',
  'outset',
]);

function warnUnsupportedBorderStyle(name: string): void {
  if (!__DEV__) return;
  warnOnce(
    'native-border-style-unsupported',
    '`border-style: ' +
      name +
      "` is ignored on React Native. iOS and Android render only 'solid', 'dotted', 'dashed', or 'none'. Use one of those styles.",
    name
  );
}

function warnMultipleBorderStyles(value: string): void {
  if (!__DEV__) return;
  warnOnce(
    'native-border-style-multiple',
    '`border-style: ' +
      value +
      '` uses per-side styles that React Native cannot express. iOS and Android use the first style. Write a single style to apply it to every side.',
    value
  );
}

function normalizeNativeBorderStyle(name: string): Dict<unknown> | null {
  if (name === 'hidden') return { borderStyle: 'none', borderWidth: 0 };
  if (RN_BORDER_STYLES.has(name)) return { borderStyle: name };
  if (__DEV__) warnUnsupportedBorderStyle(name);
  return null;
}

/**
 * Consumes an already-matched style token from `stream` and returns its
 * name, or returns `null` (without consuming) when `t` isn't a style
 * token for this shorthand. Shared by `border` and `outline`, which
 * differ only in which style keywords they accept and whether a match
 * warns.
 */
type StyleMatcher = (t: Token, stream: TokenStream) => string | null;

export function matchBorderStyle(t: Token, stream: TokenStream): string | null {
  if (t.kind === TokenKind.Ident && CSS_LINE_STYLES.has(t.name)) {
    stream.consume();
    return t.name;
  }
  return null;
}

function matchOutlineStyle(t: Token, stream: TokenStream): string | null {
  if (t.kind === TokenKind.Ident) {
    const name = t.name;
    const webOnly = WEB_ONLY_OUTLINE_STYLES.has(name);
    if (webOnly || RN_OUTLINE_STYLES.has(name)) {
      stream.consume();
      if (__DEV__ && webOnly) {
        warnOnce(
          'native-outline-style',
          '`outline-style: ' +
            name +
            "` is ignored on React Native. iOS and Android render only 'solid', 'dotted', or 'dashed'. Use one of those styles.",
          name
        );
      }
      return name;
    }
  }
  return null;
}

/**
 * Order-agnostic `width || style || color` scan shared by `border`,
 * `outline`, and logical border shorthands. `matchStyle` encapsulates the
 * per-shorthand style keyword set (and any warn side effect on match).
 */
export function consumeWidthStyleColor(
  stream: TokenStream,
  matchStyle: StyleMatcher
): { width: Token | null; style: string | null; color: Token | null } | null {
  let width: Token | null = null;
  let style: string | null = null;
  let color: Token | null = null;

  for (let t = stream.peek(); t !== undefined; t = stream.peek()) {
    if (style === null) {
      const matched = matchStyle(t, stream);
      if (matched !== null) {
        style = matched;
        continue;
      }
    }
    if (width === null) {
      const w = consumeDimensionLike(stream);
      if (w !== null) {
        width = w;
        continue;
      }
    }
    if (color === null) {
      const c = consumeColor(stream);
      if (c !== null) {
        color = c;
        continue;
      }
    }
    return null;
  }

  return { width, style, color };
}

/**
 * `border: <width> || <style> || <color>`; order-agnostic composite.
 * v7 fix vs. CSSTN: `border: none` now emits `borderStyle: 'none'`
 * (not `'solid'`), matching web.
 */
export function borderShorthand(tokens: Token[]): Dict<unknown> | null {
  if (
    tokens.length === 1 &&
    tokens[0].kind === TokenKind.Ident &&
    (tokens[0].name === 'none' || tokens[0].name === 'hidden')
  ) {
    return { borderWidth: 0, borderStyle: 'none', borderColor: 'transparent' };
  }
  const stream = new TokenStream(withoutSlashes(tokens));
  const parsed = consumeWidthStyleColor(stream, matchBorderStyle);
  if (parsed === null) return null;
  const { width, style, color } = parsed;

  if (style !== null) {
    const nativeStyle = normalizeNativeBorderStyle(style);
    if (nativeStyle === null) return {};
  }

  const out: Dict<unknown> = {};
  out.borderWidth = style === 'hidden' ? 0 : width !== null ? tokenToValue(width) : 1;
  out.borderStyle = style !== null ? (style !== 'hidden' ? style : 'none') : 'solid';
  out.borderColor = color !== null ? colorTokenToRnStyleValue(color) : 'black';
  return out;
}

/** `border-color: <color> [<color> [<color> [<color>]]]`. */
export function borderColorShorthand(tokens: Token[]) {
  return directionalColor(tokens, 'borderColor', BORDER_COLOR_KEYS);
}

/** Emits the shared warning when `outline: hidden` or `outline-style: hidden` is authored. */
export function warnOutlineHidden(construct: string): void {
  if (!__DEV__) return;
  warnOnce(
    'native-outline-style-hidden',
    '`' +
      construct +
      ': hidden` is invalid CSS; `hidden` is not a legal outline style. Use `outline-style: none` to remove the outline.',
    'hidden'
  );
}

/**
 * `outline: <width> || <style> || <color>`. RN 0.85 has the longhands but not
 * the shorthand; outlineStyle on RN is restricted to solid / dotted / dashed.
 * Web-only styles warn and pass through.
 */
export function outlineShorthand(tokens: Token[]): Dict<unknown> | null {
  if (tokens.length === 1 && tokens[0].kind === TokenKind.Ident && tokens[0].name === 'none') {
    return { outlineWidth: 0, outlineStyle: 'solid', outlineColor: 'transparent' };
  }
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === TokenKind.Ident && t.name === 'hidden') {
      if (__DEV__) warnOutlineHidden('outline');
      return {};
    }
  }
  const stream = new TokenStream(withoutSlashes(tokens));
  const parsed = consumeWidthStyleColor(stream, matchOutlineStyle);
  if (parsed === null) return null;
  const { width, style, color } = parsed;

  if (width === null && style === null && color === null) return null;
  const out: Dict<unknown> = {};
  if (width !== null) out.outlineWidth = tokenToValue(width);
  if (style !== null) out.outlineStyle = style;
  if (color !== null) out.outlineColor = colorTokenToRnStyleValue(color);
  return out;
}

/**
 * `border-style: <style>`; RN only accepts a single style, not per-side.
 * When multiple styles are supplied, we dev-warn and use the first.
 */
export function borderStyleShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const names: string[] = [];
  while (!stream.eof()) {
    const t = stream.consume();
    if (!t || t.kind !== TokenKind.Ident || !CSS_LINE_STYLES.has(t.name)) {
      return null;
    }
    names.push(t.name);
  }
  if (names.length === 0 || names.length > 4) return null;
  if (__DEV__ && names.length > 1 && hasMixedValues(names))
    warnMultipleBorderStyles(names.join(' '));
  return normalizeNativeBorderStyle(names[0]) ?? {};
}

function hasMixedValues(values: string[]): boolean {
  const first = values[0];
  for (let i = 1; i < values.length; i++) {
    if (values[i] !== first) return true;
  }
  return false;
}

interface PhysicalEdgeMapping {
  color: string;
  width: string;
}

const PHYSICAL_EDGE_MAP: Record<'bottom' | 'left' | 'right' | 'top', PhysicalEdgeMapping> = {
  bottom: { color: 'borderBottomColor', width: 'borderBottomWidth' },
  left: { color: 'borderLeftColor', width: 'borderLeftWidth' },
  right: { color: 'borderRightColor', width: 'borderRightWidth' },
  top: { color: 'borderTopColor', width: 'borderTopWidth' },
};

/** Emits the shared warning when a per-edge border style cannot be expressed on React Native. */
export function warnNoPerEdgeStyle(edge: string, value: string): void {
  if (!__DEV__) return;
  warnOnce(
    'native-border-per-edge-style',
    'Per-edge `border-' +
      edge +
      '-style: ' +
      value +
      '` is ignored on React Native because iOS and Android only support one `border-style` for the whole element. Use `border-style` for a uniform style.',
    edge + ':' + value
  );
}

function physicalEdgeBorderShorthand(
  tokens: Token[],
  edge: 'bottom' | 'left' | 'right' | 'top'
): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const parsed = consumeWidthStyleColor(stream, matchBorderStyle);
  if (parsed === null) return null;
  const { color, style, width } = parsed;
  if (width === null && style === null && color === null) return null;

  const out: Dict<unknown> = {};
  const map = PHYSICAL_EDGE_MAP[edge];
  if (style === 'none' || style === 'hidden') {
    out[map.width] = 0;
  } else if (width !== null) {
    out[map.width] = tokenToValue(width);
  }
  if (color !== null) out[map.color] = colorTokenToRnStyleValue(color);
  if (style !== null) warnNoPerEdgeStyle(edge, style);
  return out;
}

/** Per-side `border-top` shorthand. */
export function borderTopShorthand(tokens: Token[]): Dict<unknown> | null {
  return physicalEdgeBorderShorthand(tokens, 'top');
}

/** Per-side `border-right` shorthand. */
export function borderRightShorthand(tokens: Token[]): Dict<unknown> | null {
  return physicalEdgeBorderShorthand(tokens, 'right');
}

/** Per-side `border-bottom` shorthand. */
export function borderBottomShorthand(tokens: Token[]): Dict<unknown> | null {
  return physicalEdgeBorderShorthand(tokens, 'bottom');
}

/** Per-side `border-left` shorthand. */
export function borderLeftShorthand(tokens: Token[]): Dict<unknown> | null {
  return physicalEdgeBorderShorthand(tokens, 'left');
}

/** Sentinel key for `box-shadow-offset` folded in compileNative. */
export const BOX_SHADOW_OFFSET_SENTINEL = '__sc_boxShadowOffset';
/** Sentinel key for `box-shadow-blur` folded in compileNative. */
export const BOX_SHADOW_BLUR_SENTINEL = '__sc_boxShadowBlur';
/** Sentinel key for `box-shadow-spread` folded in compileNative. */
export const BOX_SHADOW_SPREAD_SENTINEL = '__sc_boxShadowSpread';
/** Sentinel key for `box-shadow-color` folded in compileNative. */
export const BOX_SHADOW_COLOR_SENTINEL = '__sc_boxShadowColor';
/** Sentinel key for `box-shadow-position` folded in compileNative. */
export const BOX_SHADOW_POSITION_SENTINEL = '__sc_boxShadowPosition';

function formatShadowLength(t: Token, allowNegative: boolean): string | null {
  if (t.kind === TokenKind.Number) {
    if (t.value !== 0) return null;
    return '0';
  }
  if (t.kind !== TokenKind.Length) return null;
  if (!allowNegative && t.value < 0) return null;
  const v = tokenToValue(t);
  if (typeof v === 'number') return v === 0 ? '0' : v + 'px';
  return v;
}

function splitShadowLayers(tokens: Token[]): Token[][] | null {
  const raw = tokens
    .map(t => t.raw)
    .join(' ')
    .trim();
  if (raw.length === 0) return null;
  const parts = splitTopLevelCommas(raw, true);
  if (parts.length === 0) return null;
  const layers: Token[][] = [];
  for (let i = 0; i < parts.length; i++) {
    const layerTokens = tokenize(parts[i]);
    if (layerTokens.length === 0) return null;
    layers.push(layerTokens);
  }
  return layers;
}

/** Longhand `box-shadow-offset` handler emitting a sentinel folded into `boxShadow`. */
export function boxShadowOffsetLonghand(tokens: Token[]): Dict<unknown> | null {
  const layers = splitShadowLayers(tokens);
  if (layers === null) return null;
  const out: string[] = [];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (layer.length === 1 && layer[0].kind === TokenKind.Ident && layer[0].name === 'none') {
      out.push('none');
      continue;
    }
    if (layer.length === 1) {
      const x = formatShadowLength(layer[0], true);
      if (x === null) return null;
      out.push(x + ' ' + x);
      continue;
    }
    if (layer.length === 2) {
      const x = formatShadowLength(layer[0], true);
      const y = formatShadowLength(layer[1], true);
      if (x === null || y === null) return null;
      out.push(x + ' ' + y);
      continue;
    }
    return null;
  }
  return { [BOX_SHADOW_OFFSET_SENTINEL]: out };
}

/** Longhand `box-shadow-blur` handler emitting a sentinel folded into `boxShadow`. */
export function boxShadowBlurLonghand(tokens: Token[]): Dict<unknown> | null {
  const layers = splitShadowLayers(tokens);
  if (layers === null) return null;
  const out: string[] = [];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (layer.length !== 1) return null;
    const blur = formatShadowLength(layer[0], false);
    if (blur === null) return null;
    out.push(blur);
  }
  return { [BOX_SHADOW_BLUR_SENTINEL]: out };
}

/** Longhand `box-shadow-spread` handler emitting a sentinel folded into `boxShadow`. */
export function boxShadowSpreadLonghand(tokens: Token[]): Dict<unknown> | null {
  const layers = splitShadowLayers(tokens);
  if (layers === null) return null;
  const out: string[] = [];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (layer.length !== 1) return null;
    const spread = formatShadowLength(layer[0], true);
    if (spread === null) return null;
    out.push(spread);
  }
  return { [BOX_SHADOW_SPREAD_SENTINEL]: out };
}

/** Longhand `box-shadow-color` handler emitting a sentinel folded into `boxShadow`. */
export function boxShadowColorLonghand(tokens: Token[]): Dict<unknown> | null {
  const layers = splitShadowLayers(tokens);
  if (layers === null) return null;
  const out: string[] = [];
  for (let i = 0; i < layers.length; i++) {
    const stream = new TokenStream(layers[i]);
    const color = consumeColor(stream);
    if (color === null || !stream.eof()) return null;
    out.push(color.raw);
  }
  return { [BOX_SHADOW_COLOR_SENTINEL]: out };
}

/** Longhand `box-shadow-position` handler emitting a sentinel folded into `boxShadow`. */
export function boxShadowPositionLonghand(tokens: Token[]): Dict<unknown> | null {
  const layers = splitShadowLayers(tokens);
  if (layers === null) return null;
  const out: string[] = [];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (layer.length !== 1 || layer[0].kind !== TokenKind.Ident) return null;
    const name = layer[0].name;
    if (name !== 'outset' && name !== 'inset') return null;
    out.push(name);
  }
  return { [BOX_SHADOW_POSITION_SENTINEL]: out };
}
