import { Dict } from '../../types';
import { Token } from './tokens';

/**
 * Shorthand expander: takes a tokenized decl value (and the original
 * unparsed value string) and returns a partial style object. Handlers
 * may return `null` to indicate the value failed to parse; the caller
 * then falls back to a string pass-through with a dev warning.
 *
 * `rawValue` is the exact authored value. Most handlers ignore it and
 * work off tokens; a handler may quote it in a warning.
 */
export type ShorthandHandler = (tokens: Token[], rawValue: string) => Dict<unknown> | null;

interface ShorthandRegistryState {
  registry: Record<string, ShorthandHandler>;
}

const SHORTHAND_SYMBOL = Symbol.for('styled-components.native.shorthands');

function getState(): ShorthandRegistryState {
  const g = globalThis as Record<symbol, ShorthandRegistryState | undefined>;
  let state = g[SHORTHAND_SYMBOL];
  if (state === undefined) {
    state = {
      registry: Object.create(null),
    };
    g[SHORTHAND_SYMBOL] = state;
  }
  return state;
}

export function register(prop: string, handler: ShorthandHandler): void {
  const { registry } = getState();
  registry[prop] = handler;
}

export function getShorthand(prop: string): ShorthandHandler | undefined {
  const { registry } = getState();
  return registry[prop];
}
