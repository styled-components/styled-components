import { Dict } from '../../../types';
import { register } from '../shorthands';
import { consumeDimensionLike, tokenToValue, withoutSlashes } from '../shorthandHelpers';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';
import {
  clampNumericResult,
  mathRangeOf,
  numericResultToRn,
  resolveStaticMathFunction,
} from './mathFns';

function twoValue(tokens: Token[], startKey: string, endKey: string): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const first = consumeDimensionLike(stream);
  if (first === null) return null;
  let second = first;
  if (!stream.eof()) {
    const s = consumeDimensionLike(stream);
    if (s === null) return null;
    second = s;
  }
  if (!stream.eof()) return null;
  return {
    [startKey]: tokenToValue(first),
    [endKey]: tokenToValue(second),
  };
}

function marginInlineShorthand(tokens: Token[]) {
  return twoValue(tokens, 'marginInlineStart', 'marginInlineEnd');
}
function marginBlockShorthand(tokens: Token[]) {
  return twoValue(tokens, 'marginBlockStart', 'marginBlockEnd');
}
function paddingInlineShorthand(tokens: Token[]) {
  return twoValue(tokens, 'paddingInlineStart', 'paddingInlineEnd');
}
function paddingBlockShorthand(tokens: Token[]) {
  return twoValue(tokens, 'paddingBlockStart', 'paddingBlockEnd');
}
function insetInlineShorthand(tokens: Token[]) {
  return twoValue(tokens, 'insetInlineStart', 'insetInlineEnd');
}
function insetBlockShorthand(tokens: Token[]) {
  return twoValue(tokens, 'insetBlockStart', 'insetBlockEnd');
}

function insetShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const values = [];
  while (!stream.eof()) {
    const t = consumeDimensionLike(stream);
    if (t === null) return null;
    values.push(tokenToValue(t));
    if (values.length > 4) return null;
  }
  if (values.length === 0) return null;
  let top, right, bottom, left;
  if (values.length === 1) {
    top = right = bottom = left = values[0];
  } else if (values.length === 2) {
    top = bottom = values[0];
    right = left = values[1];
  } else if (values.length === 3) {
    top = values[0];
    right = left = values[1];
    bottom = values[2];
  } else {
    [top, right, bottom, left] = values;
  }
  return { top, right, bottom, left };
}

function logicalSize(tokens: Token[], rnKey: string, allowNone: boolean): Dict<unknown> | null {
  const stream = new TokenStream(withoutSlashes(tokens));
  const first = stream.peek();
  if (!first) return null;
  if (allowNone && first.kind === TokenKind.Ident && first.name === 'none') {
    stream.consume();
    return stream.eof() ? { [rnKey]: 'none' } : null;
  }
  const dim = consumeDimensionLike(stream);
  if (dim === null || !stream.eof()) return null;
  if (dim.kind === TokenKind.Function) {
    const numeric = resolveStaticMathFunction(dim);
    if (
      numeric !== null &&
      (numeric.unit === '' || numeric.unit === 'px' || numeric.unit === '%')
    ) {
      const range = mathRangeOf(rnKey);
      return {
        [rnKey]: numericResultToRn(
          range === undefined ? numeric : clampNumericResult(numeric, range)
        ),
      };
    }
    return { [rnKey]: dim.raw };
  }
  if (
    (dim.kind === TokenKind.Length ||
      dim.kind === TokenKind.Number ||
      dim.kind === TokenKind.Percent) &&
    dim.value < 0
  ) {
    return null;
  }
  return { [rnKey]: tokenToValue(dim) };
}

register('marginInline', marginInlineShorthand);
register('marginBlock', marginBlockShorthand);
register('paddingInline', paddingInlineShorthand);
register('paddingBlock', paddingBlockShorthand);
register('insetInline', insetInlineShorthand);
register('insetBlock', insetBlockShorthand);
register('inset', insetShorthand);
register('inlineSize', tokens => logicalSize(tokens, 'width', false));
register('blockSize', tokens => logicalSize(tokens, 'height', false));
register('minInlineSize', tokens => logicalSize(tokens, 'minWidth', false));
register('maxInlineSize', tokens => logicalSize(tokens, 'maxWidth', true));
register('minBlockSize', tokens => logicalSize(tokens, 'minHeight', false));
register('maxBlockSize', tokens => logicalSize(tokens, 'maxHeight', true));
