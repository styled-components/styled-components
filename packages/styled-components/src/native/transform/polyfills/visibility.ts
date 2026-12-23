import type { Dict } from '../../../types';
import { warnOnce } from '../dev';
import { register } from '../shorthands';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

const HIDDEN_RESULT: Dict<unknown> = {
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
  opacity: 0,
  pointerEvents: 'none',
};

const VISIBLE_RESULT: Dict<unknown> = {
  accessibilityElementsHidden: false,
  importantForAccessibility: 'auto',
  opacity: 1,
  pointerEvents: 'auto',
};

function visibilityHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || t.kind !== TokenKind.Ident || !stream.eof()) return null;

  if (t.name === 'hidden') return { ...HIDDEN_RESULT };
  if (t.name === 'visible') return { ...VISIBLE_RESULT };
  if (t.name === 'collapse') {
    if (__DEV__) {
      warnOnce(
        'native-visibility-collapse',
        '`visibility: collapse` is not supported on React Native and is treated as `visibility: hidden`. Use `display: none` to remove layout space instead.',
        'collapse'
      );
    }
    return { ...HIDDEN_RESULT };
  }
  return null;
}

register('visibility', visibilityHandler);
