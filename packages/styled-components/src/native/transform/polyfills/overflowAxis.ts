import { Dict } from '../../../types';
import { register } from '../shorthands';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

/** Sentinel key for horizontal/inline overflow longhands folded in compileNative. */
export const OVERFLOW_X_SENTINEL_KEY = '__sc_overflowX';
/** Sentinel key for vertical/block overflow longhands folded in compileNative. */
export const OVERFLOW_Y_SENTINEL_KEY = '__sc_overflowY';

const OVERFLOW_MAP: Record<string, string> = {
  auto: 'scroll',
  clip: 'hidden',
  hidden: 'hidden',
  scroll: 'scroll',
  visible: 'visible',
};

function overflowAxisHandler(tokens: Token[], sentinelKey: string): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || t.kind !== TokenKind.Ident || !stream.eof()) return null;
  const mapped = OVERFLOW_MAP[t.name];
  if (mapped === undefined) return null;
  return { [sentinelKey]: mapped };
}

register('overflowX', tokens => overflowAxisHandler(tokens, OVERFLOW_X_SENTINEL_KEY));
register('overflowY', tokens => overflowAxisHandler(tokens, OVERFLOW_Y_SENTINEL_KEY));
register('overflowInline', tokens => overflowAxisHandler(tokens, OVERFLOW_X_SENTINEL_KEY));
register('overflowBlock', tokens => overflowAxisHandler(tokens, OVERFLOW_Y_SENTINEL_KEY));
