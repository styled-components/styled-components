/**
 * Arity-2 attrs (`(props, ast) => ...`): the `ast` accessor handed to the
 * callback, the construction-time trace that folds a callback into a static
 * plan, and the render-time loop that applies plans or invokes the callbacks
 * the trace could not fold.
 *
 * The trace runs the callback once with a props Proxy and an `ast` that
 * resolves only static declarations; whatever it returns is the plan, so
 * `ast.pop('color') ?? 'fallback'` or `'#' + ast.peek('color')` yield the
 * same bytes the render path would. The trace bails to render-time
 * invocation (a `null` plan) when the callback throws, reads any prop, reads
 * a theme path or a templated declaration, or returns a non-object.
 */
import { NodeKind, type Root } from '../parser/ast';
import { fieldText } from '../parser/compile';
import { isCustomProperty } from '../parser/scan';
import type { CompiledAst, Dict } from '../types';
import { CAN_HOLD_REFERENCE, hasReferenceMarker } from './serverReference';
import { themeValue } from './themePath';

export interface PostAttrsPlan {
  /**
   * Pre-computed bag of element props to merge into context at render time.
   * @internal
   */
  output: Dict<unknown>;
  /**
   * Keys the callback popped, as written: inline `unset` on web, removed from the style on native.
   * @internal
   */
  popped: ReadonlySet<string> | null;
}

/** Resolves a declaration key or dotted theme path for a render; `undefined` when absent. */
type PostAttrsLookup = (keyOrPath: string) => unknown;

/**
 * Resolves a declaration key at construction: the static value, `undefined`
 * when absent, or `null` when the value is only knowable at render time.
 */
type StaticDeclLookup = (prop: string) => string | undefined | null;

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
 * Value of the last top-level declaration matching `prop` (the cascade
 * winner). `undefined`: no such declaration. `null`: the value is not
 * knowable here, because it is templated and `filled` is `null`, or because
 * it matched only through the camelCase form, where a native polyfill may
 * transform the runtime value.
 */
export function findBaseDecl(
  ast: Root,
  prop: string,
  filled: ReadonlyArray<string> | null
): string | undefined | null {
  const camelTarget = camelizeProp(prop);
  let found: string | undefined | null;
  for (let i = 0; i < ast.length; i++) {
    const node = ast[i];
    if (node.kind !== NodeKind.Decl || typeof node.prop !== 'string') continue;
    if (node.prop !== prop) {
      if (camelizeProp(node.prop) === camelTarget) found = null;
      continue;
    }
    const v = node.value;
    const text = typeof v === 'string' ? v : filled === null ? null : fieldText(v, filled);
    // A declaration holding a reference is dropped from the emitted CSS, so it is unwritten here.
    if (!(CAN_HOLD_REFERENCE && text !== null && hasReferenceMarker(text))) found = text;
  }
  return found;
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
 * Trace each arity-2 callback in `attrs` against the static declarations
 * `find` resolves. Output is parallel-indexed with the arity-2 entries in
 * iteration order; a `null` slot means the render path invokes the callback.
 * Returns `undefined` when `attrs` contains no arity-2 callbacks.
 */
export function buildPostAttrsPlans(
  attrs: ReadonlyArray<unknown>,
  find: StaticDeclLookup
): ReadonlyArray<PostAttrsPlan | null> | undefined {
  let plans: (PostAttrsPlan | null)[] | undefined;
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    if (!isPostAttr(a)) continue;

    let bailed = false;
    let popped: Set<string> | null = null;
    let result: unknown;
    try {
      // Empty target so unknown reads return undefined cleanly. Only the `get`
      // trap is needed: `has` and `ownKeys` short-circuit on an empty target.
      result = a(
        new Proxy(
          {},
          {
            get(_, prop) {
              if (typeof prop !== 'symbol') bailed = true;
            },
          }
        ),
        createAstAccessor(
          key => {
            const v = find(key);
            if (v === null) {
              bailed = true;
              return;
            }
            return v;
          },
          key => {
            (popped || (popped = new Set())).add(key);
          },
          () => {
            bailed = true;
          }
        )
      );
    } catch {
      bailed = true;
    }

    (plans || (plans = [])).push(
      bailed || !result || typeof result !== 'object' || Array.isArray(result)
        ? null
        : // Shallow-clone so the plan owns its `output` independent of the user's literal.
          { output: { ...(result as Dict<unknown>) }, popped }
    );
  }
  return plans;
}

/**
 * Apply the arity-2 attrs in `attrs` order to `context`: a traced plan
 * merges its output and replays its pops; an untraced callback runs with a
 * live `ast` over the host's `lookup`.
 */
export function applyPostAttrs<Context extends object>(
  context: Context,
  attrs: ReadonlyArray<unknown>,
  plans: ReadonlyArray<PostAttrsPlan | null>,
  lookup: PostAttrsLookup,
  merge: (context: Context, resolved: Dict<unknown>) => void,
  onPop: (key: string) => void
): void {
  let ast: CompiledAst | null = null;
  let planIdx = 0;
  for (let i = 0; i < attrs.length; i++) {
    const attr = attrs[i];
    if (!isPostAttr(attr)) continue;
    const plan = plans[planIdx++];

    if (plan) {
      merge(context, plan.output);
      plan.popped?.forEach(onPop);
    } else {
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
}
