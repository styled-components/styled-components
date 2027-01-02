import { Dict } from '../../../types';
import { register } from '../shorthands';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

function inputSecurityHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || t.kind !== TokenKind.Ident || !stream.eof()) return null;
  if (t.name === 'auto') return { secureTextEntry: true };
  if (t.name === 'none') return { secureTextEntry: false };
  return null;
}

register('inputSecurity', inputSecurityHandler);
