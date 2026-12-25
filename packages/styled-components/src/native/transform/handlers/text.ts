import { Dict } from '../../../types';
import { getReactNativePlatformOS, warnOnce } from '../dev';
import {
  colorTokenToRnStyleValue,
  consumeColor,
  consumeDimensionLike,
  tokenToValue,
  withoutSlashes,
} from '../shorthandHelpers';
import { register } from '../shorthands';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';
import { isLengthMathFunction } from './spacing';

const DECORATION_LINES = new Set(['none', 'underline', 'line-through', 'overline', 'blink']);
const DECORATION_STYLES = new Set(['solid', 'double', 'dotted', 'dashed', 'wavy']);

const TEXT_ALIGN_NATIVE_PASS = new Set(['auto', 'left', 'right', 'center', 'justify']);

/** Maps CSS `text-align` keywords onto React Native's `textAlign` surface. */
export function textAlignHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const t = stream.consume();
  if (!t || t.kind !== TokenKind.Ident || !stream.eof()) return null;
  const value = t.name;

  if (value === 'start' || value === 'match-parent') {
    return { textAlign: 'left' };
  }
  if (value === 'end') {
    return { textAlign: 'right' };
  }
  if (value === 'justify-all') {
    if (__DEV__) {
      warnOnce(
        'native-text-align-justify-all-degrades',
        '`text-align: justify-all` falls back to `justify` on React Native because iOS and Android cannot justify the final line separately. rn-web keeps the authored value. Use `text-align: justify` to make the fallback explicit.',
        value
      );
    }
    return { textAlign: 'justify' };
  }
  if (TEXT_ALIGN_NATIVE_PASS.has(value)) {
    return { textAlign: value };
  }
  return null;
}

register('textAlignAll', textAlignHandler);

/** Warns once on Android and Windows when an explicit `text-decoration-color` is authored. */
export function warnIfUnsupportedTextDecorationColor(rawColor: string): void {
  if (!__DEV__) return;
  const os = getReactNativePlatformOS();
  if (os !== 'android' && os !== 'windows') return;
  const platform = os === 'windows' ? 'Windows' : 'Android';
  warnOnce(
    os === 'windows'
      ? 'native-text-decoration-color-windows'
      : 'native-text-decoration-color-android',
    `\`text-decoration-color\` is ignored on ${platform} in React Native. Underlines use the text color there; iOS and rn-web keep the authored color. Set the text \`color\` to the underline color you want so every platform matches.`,
    rawColor
  );
}

/** Warns once on Windows or Linux (GTK) when an unsupported `text-decoration-style` is authored. */
export function warnIfUnsupportedTextDecorationStyle(style: string): void {
  if (!__DEV__) return;
  const normalized = style.trim().toLowerCase();
  if (normalized === 'solid' || normalized === 'none' || normalized === 'wavy') return;
  if (!DECORATION_STYLES.has(normalized)) return;
  const os = getReactNativePlatformOS();
  if (os === 'gtk') {
    if (normalized === 'double') return;
    warnOnce(
      'native-text-decoration-style-gtk',
      `\`text-decoration-style: ${normalized}\` is ignored on Linux (GTK) in React Native, which draws solid and double underlines only. Put a \`border-bottom\` with \`border-style: ${normalized}\` on a wrapping View if Linux (GTK) needs a styled underline.`,
      normalized
    );
    return;
  }
  if (os !== 'windows') return;
  warnOnce(
    'native-text-decoration-style-windows',
    `\`text-decoration-style: ${normalized}\` is ignored on Windows in React Native, which draws solid underlines and line-throughs only. Put a \`border-bottom\` with \`border-style: ${normalized}\` on a wrapping View if Windows needs a styled underline.`,
    normalized
  );
}

/**
 * Splits `text-decoration: <line> || <style> || <color> || <thickness>` into
 * React Native longhands, normalizing dual-line forms into canonical order.
 */
export function textDecorationShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  let line: string | null = null;
  let style: string | null = null;
  let color: Token | null = null;
  let thickness: string | null = null;

  for (let t = stream.peek(); t !== undefined; t = stream.peek()) {
    if (
      t.kind === TokenKind.Length ||
      t.kind === TokenKind.Percent ||
      isLengthMathFunction(t) ||
      (t.kind === TokenKind.Ident && (t.name === 'auto' || t.name === 'from-font'))
    ) {
      if (thickness !== null) return null;
      thickness = t.raw;
      stream.consume();
      continue;
    }
    if (t.kind === TokenKind.Ident && DECORATION_LINES.has(t.name)) {
      if (line !== null) return null;
      const collected: string[] = [t.name];
      stream.consume();
      for (
        let next = stream.peek();
        next?.kind === TokenKind.Ident && DECORATION_LINES.has(next.name);
        next = stream.peek()
      ) {
        if (collected.indexOf(next.name) !== -1) return null;
        collected.push(next.name);
        stream.consume();
      }
      if (collected.length > 1 && collected.indexOf('none') !== -1) return null;
      collected.sort().reverse();
      line = collected.join(' ');
      continue;
    }
    if (t.kind === TokenKind.Ident && DECORATION_STYLES.has(t.name)) {
      if (style !== null) return null;
      style = t.name;
      stream.consume();
      if (style === 'wavy') {
        if (__DEV__) {
          warnOnce(
            'native-text-decoration-style-wavy',
            '`text-decoration-style: wavy` is ignored on React Native because iOS and Android cannot draw wavy underlines. Falling back to solid. Use `solid`, `double`, `dotted`, or `dashed` for a style that renders.',
            style
          );
        }
        style = 'solid';
      } else if (__DEV__) {
        warnIfUnsupportedTextDecorationStyle(style);
      }
      continue;
    }
    const c = consumeColor(stream);
    if (c !== null) {
      if (color !== null) return null;
      color = c;
      continue;
    }
    return null;
  }

  if (__DEV__ && color !== null) {
    warnIfUnsupportedTextDecorationColor(color.raw);
  }
  const out: Dict<unknown> = {
    textDecorationColor: color !== null ? colorTokenToRnStyleValue(color) : undefined,
    textDecorationLine: line !== null ? line : 'none',
    textDecorationStyle: style !== null ? style : 'solid',
  };
  if (__DEV__ && thickness !== null) {
    warnOnce(
      'native-text-decoration-thickness-unsupported',
      '`text-decoration-thickness: ' +
        thickness +
        '` has no effect on React Native; iOS and Android draw a fixed-position underline with no thickness, offset, or position control. For a heavier or offset underline, put a `border-bottom` on a wrapping View.',
      thickness
    );
  }
  return out;
}

function makeUnsupportedTextDecorationLonghand(
  cssName: string,
  code: string
): (tokens: Token[]) => Dict<unknown> | null {
  return (tokens: Token[]): Dict<unknown> | null => {
    const raw = tokens
      .map(t => t.raw)
      .join(' ')
      .trim();
    if (raw.length === 0) return null;
    if (__DEV__) {
      warnOnce(
        code,
        '`' +
          cssName +
          ': ' +
          raw +
          '` has no effect on React Native; iOS and Android draw a fixed-position underline with no thickness, offset, or position control. For a heavier or offset underline, put a `border-bottom` on a wrapping View.',
        raw
      );
    }
    return {};
  };
}

/** Drops `text-decoration-thickness` on React Native with a development warning. */
export const textDecorationThicknessHandler = makeUnsupportedTextDecorationLonghand(
  'text-decoration-thickness',
  'native-text-decoration-thickness-unsupported'
);
/** Drops `text-underline-offset` on React Native with a development warning. */
export const textUnderlineOffsetHandler = makeUnsupportedTextDecorationLonghand(
  'text-underline-offset',
  'native-text-underline-offset-unsupported'
);
/** Drops `text-underline-position` on React Native with a development warning. */
export const textUnderlinePositionHandler = makeUnsupportedTextDecorationLonghand(
  'text-underline-position',
  'native-text-underline-position-unsupported'
);

/** Parses `text-decoration-line: <line>{1,4}`, rejecting `none` combined with other keywords. */
export function textDecorationLineShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const lines: string[] = [];
  for (let t = stream.consume(); t !== undefined; t = stream.consume()) {
    if (t.kind !== TokenKind.Ident || !DECORATION_LINES.has(t.name)) return null;
    if (lines.indexOf(t.name) !== -1) return null;
    lines.push(t.name);
  }
  if (lines.length === 0) return null;
  if (lines.length > 1 && lines.indexOf('none') !== -1) return null;
  lines.sort().reverse();
  return { textDecorationLine: lines.join(' ') };
}

/**
 * Splits `text-shadow: none | <shadow>#` onto React Native's three text-shadow
 * longhands, keeping the first (topmost) layer when multiple shadows are listed.
 */
export function textShadowShorthand(tokens: Token[], rawValue: string): Dict<unknown> | null {
  const layers = splitShadowLayers(tokens);
  const parsed: ParsedShadow[] = [];
  for (let i = 0; i < layers.length; i++) {
    if (layers.length > 1 && isNoneLayer(layers[i])) return null;
    const s = parseShadow(layers[i]);
    if (s === null) return null;
    parsed.push(s);
  }
  if (parsed.length === 0) return null;
  if (parsed.length > 1 && __DEV__) {
    warnOnce(
      'native-text-shadow-multiple',
      '`text-shadow: ' +
        rawValue +
        '` declares ' +
        parsed.length +
        ' shadow layers, but React Native renders a single shadow per Text. Only the first (topmost) layer was applied. To layer more shadows, stack duplicate Text elements with one shadow each.',
      rawValue
    );
  }
  const s = parsed[0];
  return {
    textShadowColor: s.color,
    textShadowOffset: s.offset,
    textShadowRadius: s.radius,
  };
}

function splitShadowLayers(tokens: Token[]): Token[][] {
  const layers: Token[][] = [];
  let current: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind === TokenKind.Comma) {
      layers.push(current);
      current = [];
    } else {
      current.push(tokens[i]);
    }
  }
  layers.push(current);
  return layers;
}

function isNoneLayer(layer: Token[]): boolean {
  return layer.length === 1 && layer[0].kind === TokenKind.Ident && layer[0].name === 'none';
}

/** Expands `shadow-offset: <x> [<y>]` to `{ shadowOffset: { width, height } }`. */
export function shadowOffsetShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const x = consumeDimensionLike(stream);
  if (x === null) return null;
  const y = !stream.eof() ? consumeDimensionLike(stream) : x;
  if (y === null || !stream.eof()) return null;
  return { shadowOffset: { height: tokenToValue(y), width: tokenToValue(x) } };
}

/** Expands `text-shadow-offset: <x> [<y>]` to `{ textShadowOffset: { width, height } }`. */
export function textShadowOffsetShorthand(tokens: Token[]): Dict<unknown> | null {
  const r = shadowOffsetShorthand(tokens);
  if (r === null) return null;
  return { textShadowOffset: r.shadowOffset };
}

interface ParsedShadow {
  color: unknown;
  offset: { height: number | string; width: number | string };
  radius: number | string;
}

function parseShadow(tokens: Token[]): ParsedShadow | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const first = stream.peek();
  if (
    first &&
    first.kind === TokenKind.Ident &&
    first.name === 'none' &&
    stream.tokens.length === 1
  ) {
    return { color: 'black', offset: { height: 0, width: 0 }, radius: 0 };
  }

  let offsetX: Token | null = null;
  let offsetY: Token | null = null;
  let radius: Token | null = null;
  let color: Token | null = null;

  while (!stream.eof()) {
    if (offsetX === null) {
      const x = consumeDimensionLike(stream);
      if (x !== null) {
        offsetX = x;
        const y = consumeDimensionLike(stream);
        if (y === null) return null;
        offsetY = y;
        const save = stream.save();
        const r = consumeDimensionLike(stream);
        if (r !== null) radius = r;
        else stream.rewind(save);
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

  if (offsetX === null || offsetY === null) return null;
  return {
    color: color !== null ? colorTokenToRnStyleValue(color) : 'black',
    offset: { height: tokenToValue(offsetY), width: tokenToValue(offsetX) },
    radius: radius !== null ? tokenToValue(radius) : 0,
  };
}
