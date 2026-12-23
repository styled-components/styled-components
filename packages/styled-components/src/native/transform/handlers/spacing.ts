import { Dict } from '../../../types';
import {
  consumeDimensionLike,
  directional,
  tokenToValue,
  withoutSlashes,
} from '../shorthandHelpers';
import { warnOnce } from '../dev';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

// Pre-computed key sets; avoids per-call `prefix + dir + suffix`
// concatenation that showed up as ~6% of cold-compile time.
const MARGIN_KEYS = ['marginTop', 'marginRight', 'marginBottom', 'marginLeft'] as const;
const PADDING_KEYS = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'] as const;
const BORDER_WIDTH_KEYS = [
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
] as const;
/**
 * Per-corner radius longhands in CSS corner order (top-left, then
 * clockwise). Shared with the `corner-shape` fold, which zeroes the
 * corners an author declared `square`.
 */
export const BORDER_RADIUS_KEYS = [
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
] as const;

export function marginShorthand(tokens: Token[]) {
  return directional(tokens, 'margin', MARGIN_KEYS);
}

export function paddingShorthand(tokens: Token[]) {
  return directional(tokens, 'padding', PADDING_KEYS);
}

/** `border-width: X [Y [Z [W]]]` → four directional widths. */
export function borderWidthShorthand(tokens: Token[]) {
  return directional(tokens, 'borderWidth', BORDER_WIDTH_KEYS);
}

/** `border-radius: X [Y [Z [W]]]` (simple form). Slash-separated
 * elliptical radii are browser-only; RN exposes circular corner radii. */
export function borderRadiusShorthand(tokens: Token[]) {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].kind === TokenKind.Slash) {
      const raw = rawTokens(tokens);
      const circular = collapseCircularSlashRadius(tokens);
      if (circular !== null) return circular;
      if (__DEV__) {
        warnOnce(
          'native-border-radius-elliptical',
          '`border-radius: ' +
            raw +
            '` is ignored on React Native because iOS and Android cannot draw separate horizontal and vertical corner radii. Use one radius per corner, such as `border-radius: 10px`.',
          raw
        );
      }
      return {};
    }
  }
  return directional(tokens, 'borderRadius', BORDER_RADIUS_KEYS);
}

/**
 * `gap` handler. RN 0.85 has native `gap` (single value) plus separate `rowGap`
 * / `columnGap`; the two-value shorthand splits accordingly.
 */
export function gapShorthand(tokens: Token[]): Dict<unknown> | null {
  if (tokens.length === 1 && tokens[0].kind === TokenKind.Ident && tokens[0].name === 'normal') {
    return { gap: 'normal' };
  }
  const stream = new TokenStream(withoutSlashes(tokens));
  const first = consumeDimensionLike(stream);
  if (first === null) return null;
  if (stream.eof()) return { gap: tokenToValue(first) };
  const second = consumeDimensionLike(stream);
  if (second === null || !stream.eof()) return null;
  return { rowGap: tokenToValue(first), columnGap: tokenToValue(second) };
}

function rawTokens(tokens: Token[]): string {
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === TokenKind.Slash) {
      out += out.length === 0 ? '/' : ' /';
      continue;
    }
    if (out.length !== 0) out += ' ';
    out += t.raw;
  }
  return out;
}

function collapseCircularSlashRadius(tokens: Token[]): Dict<unknown> | null {
  const horizontal: Token[] = [];
  const vertical: Token[] = [];
  let target = horizontal;
  let sawSlash = false;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === TokenKind.Slash) {
      if (sawSlash || target.length === 0) return null;
      sawSlash = true;
      target = vertical;
      continue;
    }
    if (!isRadiusValue(t)) return null;
    target.push(t);
  }

  if (!sawSlash || vertical.length === 0 || horizontal.length > 4 || vertical.length > 4) {
    return null;
  }

  const h = expandRadiusValues(horizontal);
  const v = expandRadiusValues(vertical);
  for (let i = 0; i < 4; i++) {
    if (tokenToValue(h[i]) !== tokenToValue(v[i])) return null;
  }

  if (
    tokenToValue(h[0]) === tokenToValue(h[1]) &&
    tokenToValue(h[0]) === tokenToValue(h[2]) &&
    tokenToValue(h[0]) === tokenToValue(h[3])
  ) {
    return { borderRadius: tokenToValue(h[0]) };
  }

  return {
    borderTopLeftRadius: tokenToValue(h[0]),
    borderTopRightRadius: tokenToValue(h[1]),
    borderBottomRightRadius: tokenToValue(h[2]),
    borderBottomLeftRadius: tokenToValue(h[3]),
  };
}

function expandRadiusValues(values: Token[]): [Token, Token, Token, Token] {
  const topLeft = values[0];
  const topRight = values[1] ?? topLeft;
  const bottomRight = values[2] ?? topLeft;
  const bottomLeft = values[3] ?? topRight;
  return [topLeft, topRight, bottomRight, bottomLeft];
}

function isRadiusValue(t: Token): boolean {
  if (t.kind === TokenKind.Length || t.kind === TokenKind.Number || t.kind === TokenKind.Percent) {
    return true;
  }
  return isLengthMathFunction(t) || (t.kind === TokenKind.Function && t.name === 'env');
}

/** True for a `calc` / `min` / `max` / `clamp` call, the math functions a length slot defers to the render-time resolver. */
export function isLengthMathFunction(t: Token): boolean {
  if (t.kind !== TokenKind.Function) return false;
  const name = t.name || '';
  return name === 'calc' || name === 'min' || name === 'max' || name === 'clamp';
}

function twoCornerRadius(
  tokens: Token[],
  propName: string,
  corners: readonly [string, string]
): Dict<unknown> | null {
  let sawSlash = false;
  const horizontal: Token[] = [];
  const vertical: Token[] = [];
  let target = horizontal;

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === TokenKind.Slash) {
      if (sawSlash || horizontal.length === 0) return null;
      sawSlash = true;
      target = vertical;
      continue;
    }
    if (!isRadiusValue(t)) return null;
    if (
      (t.kind === TokenKind.Length ||
        t.kind === TokenKind.Number ||
        t.kind === TokenKind.Percent) &&
      t.value < 0
    ) {
      return null;
    }
    target.push(t);
  }

  if (horizontal.length < 1 || horizontal.length > 2) return null;
  if (sawSlash) {
    if (vertical.length < 1 || vertical.length > 2) return null;
    const h0 = tokenToValue(horizontal[0]);
    const h1 = tokenToValue(horizontal[1] ?? horizontal[0]);
    const v0 = tokenToValue(vertical[0]);
    const v1 = tokenToValue(vertical[1] ?? vertical[0]);
    if (h0 === v0 && h1 === v1) {
      return { [corners[0]]: h0, [corners[1]]: h1 };
    }
    if (__DEV__) {
      const raw = rawTokens(tokens);
      warnOnce(
        'native-border-radius-elliptical',
        '`' +
          propName +
          ': ' +
          raw +
          '` is ignored on React Native because iOS and Android cannot draw separate horizontal and vertical corner radii. Use one radius per corner, such as `' +
          propName +
          ': 10px`.',
        propName + ':' + raw
      );
    }
    return {};
  }

  const first = tokenToValue(horizontal[0]);
  const second = tokenToValue(horizontal[1] ?? horizontal[0]);
  return { [corners[0]]: first, [corners[1]]: second };
}

/** 2-corner `border-top-radius` shorthand. */
export function borderTopRadiusShorthand(tokens: Token[]): Dict<unknown> | null {
  return twoCornerRadius(tokens, 'border-top-radius', [
    'borderTopLeftRadius',
    'borderTopRightRadius',
  ]);
}

/** 2-corner `border-right-radius` shorthand. */
export function borderRightRadiusShorthand(tokens: Token[]): Dict<unknown> | null {
  return twoCornerRadius(tokens, 'border-right-radius', [
    'borderTopRightRadius',
    'borderBottomRightRadius',
  ]);
}

/** 2-corner `border-bottom-radius` shorthand. */
export function borderBottomRadiusShorthand(tokens: Token[]): Dict<unknown> | null {
  return twoCornerRadius(tokens, 'border-bottom-radius', [
    'borderBottomLeftRadius',
    'borderBottomRightRadius',
  ]);
}

/** 2-corner `border-left-radius` shorthand. */
export function borderLeftRadiusShorthand(tokens: Token[]): Dict<unknown> | null {
  return twoCornerRadius(tokens, 'border-left-radius', [
    'borderTopLeftRadius',
    'borderBottomLeftRadius',
  ]);
}

/** 2-corner `border-block-start-radius` shorthand. */
export function borderBlockStartRadiusShorthand(tokens: Token[]): Dict<unknown> | null {
  return twoCornerRadius(tokens, 'border-block-start-radius', [
    'borderStartStartRadius',
    'borderStartEndRadius',
  ]);
}

/** 2-corner `border-block-end-radius` shorthand. */
export function borderBlockEndRadiusShorthand(tokens: Token[]): Dict<unknown> | null {
  return twoCornerRadius(tokens, 'border-block-end-radius', [
    'borderEndStartRadius',
    'borderEndEndRadius',
  ]);
}

/** 2-corner `border-inline-start-radius` shorthand. */
export function borderInlineStartRadiusShorthand(tokens: Token[]): Dict<unknown> | null {
  return twoCornerRadius(tokens, 'border-inline-start-radius', [
    'borderStartStartRadius',
    'borderEndStartRadius',
  ]);
}

/** 2-corner `border-inline-end-radius` shorthand. */
export function borderInlineEndRadiusShorthand(tokens: Token[]): Dict<unknown> | null {
  return twoCornerRadius(tokens, 'border-inline-end-radius', [
    'borderStartEndRadius',
    'borderEndEndRadius',
  ]);
}

function singleGapAlias(tokens: Token[], key: 'columnGap' | 'rowGap'): Dict<unknown> | null {
  if (tokens.length === 1 && tokens[0].kind === TokenKind.Ident && tokens[0].name === 'normal') {
    return { [key]: 'normal' };
  }
  const stream = new TokenStream(withoutSlashes(tokens));
  const value = consumeDimensionLike(stream);
  if (value === null || !stream.eof()) return null;
  return { [key]: tokenToValue(value) };
}

/** Legacy `grid-row-gap` alias for `row-gap`. */
export function gridRowGapAlias(tokens: Token[]): Dict<unknown> | null {
  return singleGapAlias(tokens, 'rowGap');
}

/** Legacy `grid-column-gap` alias for `column-gap`. */
export function gridColumnGapAlias(tokens: Token[]): Dict<unknown> | null {
  return singleGapAlias(tokens, 'columnGap');
}
