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

/**
 * Sentinel key emitted by `corner-shape` for square corners so `compileNative`
 * can zero matching border radii without eagerly importing `cornerShape.ts`.
 */
export const CORNER_SQUARE_SENTINEL_KEY = '__sc_cornerSquare';

interface ShorthandRegistryState {
  lazyLoaders: Record<string, () => void>;
  registry: Record<string, ShorthandHandler>;
}

const SHORTHAND_SYMBOL = Symbol.for('styled-components.native.shorthands');

function getState(): ShorthandRegistryState {
  const g = globalThis as Record<symbol, ShorthandRegistryState | undefined>;
  let state = g[SHORTHAND_SYMBOL];
  if (state === undefined) {
    state = {
      lazyLoaders: Object.create(null),
      registry: Object.create(null),
    };
    g[SHORTHAND_SYMBOL] = state;
  } else if (state.lazyLoaders === undefined) {
    state.lazyLoaders = Object.create(null);
  }
  return state;
}

export function register(prop: string, handler: ShorthandHandler): void {
  const state = getState();
  state.registry[prop] = handler;
  delete state.lazyLoaders[prop];
}

/**
 * Register a deferred one-shot loader for a shorthand property. When
 * `getShorthand(prop)` is first called for `prop`, the loader runs (e.g.
 * executing a deferred `require('./features/...')` that calls `register`),
 * then returns the newly registered handler.
 */
export function registerLazy(prop: string, loader: () => void): void {
  const state = getState();
  if (state.registry[prop] !== undefined) return;
  state.lazyLoaders[prop] = loader;
}

export function getShorthand(prop: string): ShorthandHandler | undefined {
  const state = getState();
  const existing = state.registry[prop];
  if (existing !== undefined) return existing;
  const loader = state.lazyLoaders[prop];
  if (loader !== undefined) {
    delete state.lazyLoaders[prop];
    loader();
    return state.registry[prop];
  }
  return undefined;
}
