/**
 * Component-creation benches across libraries with zeroed internals.
 *
 * Measures only the cost of `styled.div\`...\`` / `styled(Base)\`...\``:
 * how much work each library does at construction time. Both styled-components
 * v7 and emotion parse templates lazily on first render rather than eagerly at
 * creation. The lifecycle picture lives in `ssr.mjs`.
 *
 * Before every timed sample (outside the timer), each library is instantiated
 * into a fresh isolated module scope via `createModuleInstantiator` so global
 * ID allocators, component counters, shorthand caches, and memoizers start at
 * zero on every invocation while V8's compiled machine code stays warm.
 *
 * Each sample times creating a realistic batch of `BATCH_SIZE` distinct
 * components (distinct frozen `TemplateStringsArray`s) and reports the
 * per-component duration.
 */

import './lib/prod-env.mjs';
import { createRequire } from 'node:module';
import { do_not_optimize, group, run } from 'mitata';
import { benchFresh, createModuleInstantiator, unwrap, V6_LABEL } from './lib/fresh-module.mjs';
import { printTable } from './lib/print-table.mjs';

const require = createRequire(import.meta.url);

const makeV6 = createModuleInstantiator(require.resolve('styled-components-v6'));
const makeV7 = createModuleInstantiator(require.resolve('styled-components'));
const makeEmotion = createModuleInstantiator(require.resolve('@emotion/styled'));

const BATCH_SIZE = 200;

const makeTpl = parts => {
  Object.defineProperty(parts, 'raw', { value: Object.freeze(parts.slice()) });
  return Object.freeze(parts);
};

const staticPool = Array.from({ length: BATCH_SIZE }, (_, i) =>
  makeTpl([`color:red; font-size:14px; --uid:${i};`])
);

const interpPool = Array.from({ length: BATCH_SIZE }, (_, i) =>
  makeTpl(['color:', `; padding:8px; --uid:${i};`])
);

const basePool = Array.from({ length: BATCH_SIZE }, (_, i) => makeTpl([`color:red; --base:${i};`]));

const extPool = Array.from({ length: BATCH_SIZE }, (_, i) =>
  makeTpl([`font-weight:bold; --ext:${i};`])
);

const colorFn = p => (p.$odd ? 'red' : 'blue');

// Pre-warm V8's TurboFan tiers on the shared compiled module functions so the
// first timed sample does not include initial JIT compilation.
for (const make of [makeV6, makeV7, makeEmotion]) {
  for (let w = 0; w < 20; w++) {
    const lib = unwrap(make());
    for (let i = 0; i < BATCH_SIZE; i++) {
      const S = lib.div(staticPool[i]);
      const D = lib.div(interpPool[i], colorFn);
      const E = lib(S)(extPool[i]);
      do_not_optimize(D);
      do_not_optimize(E);
    }
  }
}

const benchBatch = (label, make, runBatch) =>
  benchFresh(label, () => unwrap(make()), runBatch, { divisor: BATCH_SIZE });

group(`creation: styled.div static (${BATCH_SIZE}/batch, zeroed internals)`, () => {
  const runStatic = lib => {
    for (let i = 0; i < BATCH_SIZE; i++) {
      do_not_optimize(lib.div(staticPool[i]));
    }
  };
  benchBatch(V6_LABEL, makeV6, runStatic);
  benchBatch('styled-components v7', makeV7, runStatic);
  benchBatch('@emotion/styled', makeEmotion, runStatic);
});

group(`creation: styled.div with interpolation (${BATCH_SIZE}/batch, zeroed internals)`, () => {
  const runInterp = lib => {
    for (let i = 0; i < BATCH_SIZE; i++) {
      do_not_optimize(lib.div(interpPool[i], colorFn));
    }
  };
  benchBatch(V6_LABEL, makeV6, runInterp);
  benchBatch('styled-components v7', makeV7, runInterp);
  benchBatch('@emotion/styled', makeEmotion, runInterp);
});

group(`creation: styled(Base) extension (${BATCH_SIZE}/batch, zeroed internals)`, () => {
  const runExt = lib => {
    for (let i = 0; i < BATCH_SIZE; i++) {
      const B = lib.div(basePool[i]);
      do_not_optimize(lib(B)(extPool[i]));
    }
  };
  benchBatch(V6_LABEL, makeV6, runExt);
  benchBatch('styled-components v7', makeV7, runExt);
  benchBatch('@emotion/styled', makeEmotion, runExt);
});

// Use `quiet` so mitata records stats without printing its auto-scaled
// table; our `printTable` post-formats with a single µs unit across rows.
const result = await run({ format: 'quiet' });
printTable(result, { unit: 'µs' });
