import type { Dict } from '../../../types';
import type { ResolveEnv, Resolver } from '../../resolverTypes';

export type { ResolveEnv, Resolver };

/**
 * Apply resolvers onto a style object at render time and return a new object
 * without mutating `base`. A single-slot cache keyed on `(resolvers, base, env)`
 * returns the previous result when all three references are unchanged.
 */
export function applyResolvers(
  base: Dict<unknown>,
  resolvers: Array<[string, Resolver]>,
  env: ResolveEnv
): Dict<unknown> {
  if (resolvers.length === 0) return base;
  return applyResolversWithCache(base, resolvers, env);
}

const applyCache = new WeakMap<
  ReadonlyArray<[string, Resolver]>,
  WeakMap<object, { env: ResolveEnv; result: Dict<unknown> }>
>();

function applyResolversWithCache(
  base: Dict<unknown>,
  resolvers: Array<[string, Resolver]>,
  env: ResolveEnv
): Dict<unknown> {
  let byBase = applyCache.get(resolvers);
  if (byBase !== undefined) {
    const stashed = byBase.get(base);
    if (stashed !== undefined && stashed.env === env) {
      return stashed.result;
    }
  } else {
    byBase = new WeakMap();
    applyCache.set(resolvers, byBase);
  }
  const out = { ...base };
  for (let i = 0; i < resolvers.length; i++) {
    const pair = resolvers[i];
    const key = pair[0];
    const v = pair[1](env);
    if (v === null) delete out[key];
    else out[key] = v;
  }
  byBase.set(base, { env, result: out });
  return out;
}
