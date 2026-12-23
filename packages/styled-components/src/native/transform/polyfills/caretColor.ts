import { Dict } from '../../../types';
import { getReactNativePlatformOS, warnOnce } from '../dev';
import { colorTokenToRnStyleValue, consumeColor } from '../shorthandHelpers';
import { register } from '../shorthands';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

/**
 * `caret-color: auto | <color> [auto | <color>]?`. `auto` resolves to
 * currentColor.
 */

function caretColorShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const first = stream.peek();
  if (first === undefined) return null;
  const firstIsAuto = first.kind === TokenKind.Ident && first.name === 'auto';
  if (firstIsAuto) {
    stream.consume();
  } else if (consumeColor(stream) === null) {
    return null;
  }

  if (!stream.eof()) {
    const second = stream.peek();
    if (second === undefined) return null;
    const secondIsAuto = second.kind === TokenKind.Ident && second.name === 'auto';
    if (secondIsAuto) {
      stream.consume();
    } else if (consumeColor(stream) === null) {
      return null;
    }
    if (!stream.eof()) return null;
    if (__DEV__) {
      warnOnce(
        'native-caret-color-block',
        "`caret-color`'s second value only affects block carets, which React Native does not render on iOS or Android. The first value still applies. Write a single color to drop the warning."
      );
    }
  }

  return emitCaretColor(firstIsAuto ? null : first);
}

const CARET_SHAPES = new Set(['bar', 'block', 'underscore']);

function emitCaretColor(token: Token | null): Dict<unknown> {
  if (token === null) return { caretColor: 'auto' };
  const v = colorTokenToRnStyleValue(token);
  if (getReactNativePlatformOS() === 'ios') {
    if (__DEV__) {
      warnOnce(
        'native-caret-color-ios',
        '`caret-color` also tints the text-selection highlight on iOS, which colors the caret and the selection together. Android keeps the spec semantics where only the caret is colored. Omit `caret-color` to keep the platform default selection color.'
      );
    }
    return { caretColor: v, cursorColor: v, selectionColor: v };
  }
  return { caretColor: v, cursorColor: v };
}

function caretShorthand(tokens: Token[]): Dict<unknown> | null {
  if (tokens.length === 0) return null;
  const stream = new TokenStream(tokens);
  let colorToken: Token | null = null;
  let sawColor = false;
  let shape: string | null = null;
  let sawAnimation = false;

  while (!stream.eof()) {
    const t = stream.peek();
    if (t === undefined) break;
    if (t.kind === TokenKind.Ident && CARET_SHAPES.has(t.name)) {
      if (shape !== null) return null;
      shape = t.name;
      stream.consume();
      continue;
    }
    if (t.kind === TokenKind.Ident && t.name === 'manual') {
      if (sawAnimation) return null;
      sawAnimation = true;
      stream.consume();
      if (__DEV__) {
        warnOnce(
          'native-caret-animation-unsupported',
          '`caret-animation: manual` is ignored on React Native because iOS and Android control caret blinking natively. Remove the keyword.',
          'manual'
        );
      }
      continue;
    }
    if (t.kind === TokenKind.Ident && t.name === 'auto') {
      if (!sawColor) {
        sawColor = true;
        colorToken = null;
        stream.consume();
        continue;
      }
      if (shape === null) {
        shape = 'auto';
        stream.consume();
        continue;
      }
      if (!sawAnimation) {
        sawAnimation = true;
        stream.consume();
        continue;
      }
      return null;
    }
    if (!sawColor) {
      const c = consumeColor(stream);
      if (c !== null) {
        sawColor = true;
        colorToken = c;
        continue;
      }
    }
    return null;
  }

  if (__DEV__ && shape !== null && shape !== 'auto') {
    warnOnce(
      'native-caret-shape-unsupported',
      '`caret-shape: ' +
        shape +
        '` is ignored on React Native because iOS and Android only render the platform bar caret. Remove the shape keyword.',
      shape
    );
  }

  return emitCaretColor(colorToken);
}

register('caretColor', caretColorShorthand);
register('caret', caretShorthand);
