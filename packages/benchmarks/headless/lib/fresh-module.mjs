/**
 * Compiles CommonJS module trees once into V8 `vm.compileFunction` wrappers
 * and re-instantiates them into a fresh module cache on each call.
 *
 * Every benchmark invocation gets zeroed module-level internals (registries,
 * ID allocators, WeakMaps/Maps, memoizers, default caches, stylis state)
 * across all compared libraries without re-parsing source or discarding
 * V8's compiled `SharedFunctionInfo` / TurboFan machine code.
 *
 * Shared framework modules (`react`, `react-dom`) stay on Node's host cache
 * so React element/context identities remain valid.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import vm from 'node:vm';
import { bench } from 'mitata';

const hostRequire = createRequire(import.meta.url);

export const V6_LABEL = `styled-components ${hostRequire('styled-components-v6/package.json').version}`;

export const unwrap = mod => mod.default ?? mod;

const REACT_MODULE_RE = /[/\\]node_modules[/\\]react(?:-dom)?[/\\]/;

/** Isolates every non-builtin JS module except `react` / `react-dom`. */
export const defaultShouldIsolate = p =>
  !Module.isBuiltin(p) && !p.endsWith('.json') && !REACT_MODULE_RE.test(p);

const compiled = new Map();

function getCompiled(filename) {
  let entry = compiled.get(filename);
  if (entry !== undefined) return entry;

  const code = fs.readFileSync(filename, 'utf8');
  entry = {
    dir: path.dirname(filename),
    fn: vm.compileFunction(code, ['exports', 'require', 'module', '__filename', '__dirname'], {
      filename,
    }),
    nativeReq: Module.createRequire(filename),
    specs: new Map(),
  };
  compiled.set(filename, entry);
  return entry;
}

/**
 * Build a loader that executes every module matching `shouldIsolate(resolvedPath)`
 * into a fresh per-call cache while delegating everything else (e.g. `react`)
 * to Node's standard `require`.
 *
 * @param {(resolvedPath: string) => boolean} [shouldIsolate]
 */
export function createIsolatedLoader(shouldIsolate = defaultShouldIsolate) {
  return function createScope(seed) {
    const localCache = new Map(seed);

    function load(filename) {
      const hit = localCache.get(filename);
      if (hit !== undefined) return hit.exports;

      assert.ok(shouldIsolate(filename), `Entry module was not isolated: ${filename}`);

      const mod = { exports: {}, filename, id: filename, loaded: false };
      localCache.set(filename, mod);

      const entry = getCompiled(filename);
      const localReq = spec => {
        let target = entry.specs.get(spec);
        if (target === undefined) {
          const resolved = entry.nativeReq.resolve(spec);
          target = { isolate: shouldIsolate(resolved), resolved };
          entry.specs.set(spec, target);
        }
        return target.isolate ? load(target.resolved) : entry.nativeReq(target.resolved);
      };
      localReq.resolve = entry.nativeReq.resolve;

      entry.fn(mod.exports, localReq, mod, filename, entry.dir);
      mod.loaded = true;
      return mod.exports;
    }

    return { cache: localCache, load };
  };
}

/**
 * Create a zero-state instantiator for a single CommonJS entry point.
 *
 * @param {string} entryPath
 * @param {(resolvedPath: string) => boolean} [shouldIsolate]
 */
export function createModuleInstantiator(entryPath, shouldIsolate = defaultShouldIsolate) {
  const createScope = createIsolatedLoader(shouldIsolate);
  return () => createScope().load(entryPath);
}

/**
 * Register a mitata benchmark whose `setup()` runs outside the timer on every
 * sample and whose timed `runTimed(ctx)` duration is returned in nanoseconds.
 */
export function benchFresh(label, setup, runTimed, { divisor = 1 } = {}) {
  bench(label, function* () {
    yield {
      heap: false,
      manual() {
        const ctx = setup();
        const t0 = performance.now();
        runTimed(ctx);
        return ((performance.now() - t0) * 1e6) / divisor;
      },
    };
  });
}
