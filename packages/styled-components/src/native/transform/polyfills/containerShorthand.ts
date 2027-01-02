import { Dict } from '../../../types';
import { register } from '../shorthands';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

const CONTAINER_TYPE_KEYWORDS = new Set(['inline-size', 'normal', 'scroll-state', 'size']);
const FORBIDDEN_CONTAINER_NAMES = new Set(['and', 'not', 'or']);

function parseContainerType(tokens: Token[]): string | null {
  if (tokens.length === 0) return null;
  const parts: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== TokenKind.Ident || !CONTAINER_TYPE_KEYWORDS.has(t.name)) return null;
    if (t.name === 'normal' && tokens.length > 1) return null;
    if (parts.indexOf(t.name) !== -1) return null;
    parts.push(t.name);
  }
  return parts.join(' ');
}

function parseContainerName(tokens: Token[]): string | null {
  if (tokens.length === 0) return null;
  if (tokens.length === 1 && tokens[0].kind === TokenKind.Ident && tokens[0].name === 'none') {
    return 'none';
  }
  const names: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== TokenKind.Ident || t.name === 'none' || FORBIDDEN_CONTAINER_NAMES.has(t.name)) {
      return null;
    }
    names.push(t.raw);
  }
  return names.join(' ');
}

function containerShorthand(tokens: Token[]): Dict<unknown> | null {
  if (tokens.length === 0) return null;
  const stream = new TokenStream(tokens);
  const left: Token[] = [];
  const right: Token[] = [];
  let sawSlash = false;

  while (!stream.eof()) {
    const t = stream.consume();
    if (!t) break;
    if (t.kind === TokenKind.Slash) {
      if (sawSlash) return null;
      sawSlash = true;
      continue;
    }
    if (sawSlash) right.push(t);
    else left.push(t);
  }

  if (sawSlash) {
    const name = parseContainerName(left);
    const type = parseContainerType(right);
    if (name === null || type === null) return null;
    if (name === 'none') return { containerType: type };
    return { containerName: name, containerType: type };
  }

  const bareType = parseContainerType(left);
  if (bareType !== null) {
    return { containerType: bareType };
  }

  const name = parseContainerName(left);
  if (name === null) return null;
  if (name === 'none') return { containerType: 'normal' };
  return { containerName: name, containerType: 'normal' };
}

register('container', containerShorthand);
