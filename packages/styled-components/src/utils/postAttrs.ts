/**
 * Arity-2 attrs (`(props, ast) => ...`): the `ast` accessor handed to the
 * callback and the render-time loop that invokes arity-2 callbacks in order.
 */
import { isCustomProperty } from '../parser/scan';
import type { CompiledAst, Dict } from '../types';
import { themeValue } from './themePath';

/** Resolves a declaration key or dotted theme path for a render; `undefined` when absent. */
type PostAttrsLookup = (keyOrPath: string) => unknown;

type PostAttrCallback = (p: object, ast: CompiledAst) => unknown;

/** True for an arity-2 attrs entry, the form that receives `ast`. */
export function isPostAttr(attr: unknown): attr is PostAttrCallback {
  return typeof attr === 'function' && attr.length >= 2;
}

/** True when any entry in the attrs chain is an arity-2 callback. */
export function hasPostAttrs(attrs: ReadonlyArray<unknown>): boolean {
  return attrs.some(isPostAttr);
}

/** Convert a kebab-case CSS prop to its camelCase form (no allocation when already camel); a custom property (`--x`) stays verbatim. */
export function camelizeProp(prop: string): string {
  return isCustomProperty(prop) || !prop.includes('-')
    ? prop
    : prop.replace(/-+(.?)/g, (_, c: string) => c.toUpperCase());
}

/**
 * Apply the arity-2 attrs in `attrs` order to `context` with a live `ast`
 * over the host's `lookup`.
 */
export function applyPostAttrs<Context extends object>(
  context: Context,
  attrs: ReadonlyArray<unknown>,
  lookup: PostAttrsLookup,
  merge: (context: Context, resolved: Dict<unknown>) => void,
  onPop: (key: string) => void
): void {
  let ast: CompiledAst | undefined;
  for (const attr of attrs) {
    if (isPostAttr(attr)) {
      if (!ast) {
        const cache = new Map<string, unknown>();
        const get = (k: string, f?: unknown, pop?: boolean): unknown => {
          const isDot = k.includes('.');
          let v = cache.get(k);
          if (v === undefined && !cache.has(k)) {
            cache.set(
              k,
              (v = isDot ? themeValue((context as { theme?: unknown }).theme, k) : lookup(k))
            );
          }
          if (pop && !isDot && v !== undefined) onPop(k);
          return v === undefined ? f : v;
        };
        ast = {
          peek: (k: string, f?: unknown) => get(k, f),
          pop: (k: string, f?: unknown) => get(k, f, true),
        } as CompiledAst;
      }
      merge(context, attr({ ...context }, ast) as Dict<unknown>);
    }
  }
}
