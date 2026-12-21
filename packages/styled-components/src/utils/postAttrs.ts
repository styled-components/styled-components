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
  return isCustomProperty(prop) || prop.indexOf('-') === -1
    ? prop
    : prop.replace(/-+(.?)/g, (_, c: string) => c.toUpperCase());
}

/**
 * The `ast` handed to an arity-2 callback. Keys reach the host verbatim as
 * the author spelled them. Each key resolves once per accessor, so a pop
 * stays idempotent and a peek after a pop still reads the value; a pop of a
 * present declaration key reports through `onPop`.
 */
function createAstAccessor(
  lookup: PostAttrsLookup,
  onPop: (key: string) => void,
  onDot: (path: string) => unknown
): CompiledAst {
  const cache = new Map<string, unknown>();
  const get = (keyOrPath: string, fallback: unknown, pop?: boolean): unknown => {
    const isDot = keyOrPath.indexOf('.') !== -1;
    let v: unknown = cache.get(keyOrPath);
    if (v === undefined && !cache.has(keyOrPath)) {
      cache.set(keyOrPath, (v = isDot ? onDot(keyOrPath) : lookup(keyOrPath)));
    }
    if (pop && !isDot && v !== undefined) onPop(keyOrPath);
    return v !== undefined ? v : fallback;
  };
  return {
    peek: (keyOrPath: string, fallback?: unknown) => get(keyOrPath, fallback),
    pop: (keyOrPath: string, fallback?: unknown) => get(keyOrPath, fallback, true),
  } as CompiledAst;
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
  let ast: CompiledAst | null = null;
  for (let i = 0; i < attrs.length; i++) {
    const attr = attrs[i];
    if (!isPostAttr(attr)) continue;
    merge(
      context,
      attr(
        { ...context },
        ast ||
          (ast = createAstAccessor(lookup, onPop, path =>
            themeValue((context as { theme?: unknown }).theme, path)
          ))
      ) as Dict<unknown>
    );
  }
}
