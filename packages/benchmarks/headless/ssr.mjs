/**
 * SSR benches across scale tiers (1, 10, 100, 1000 components per page) with
 * zeroed internals between invocations.
 *
 * Cross-library: styled-components 6.7.0, styled-components v7, and
 * @emotion/styled.
 *
 * Before every timed invocation (outside the timer), each library is loaded
 * into a fresh isolated module scope so every internal cache (tupleCache,
 * resolvedSource, lazy template parses, group ID allocator, stylis caches,
 * EmotionCache, isPropValid memoizer) starts empty.
 *
 * - Scale rows (`SSR renderToString - N components`): define 20 distinct
 *   components outside the timer on the fresh module scope, then time a single
 *   request's `renderToString` + per-request sheet/cache (`ServerStyleSheet`
 *   for SC, `<CacheProvider value={createCache({ key: 'css' })}>` for Emotion)
 *   + style extraction.
 * - Cold first-request row: time both component creation and rendering 100
 *   elements into a fresh per-request sheet/cache on the fresh module scope.
 */

import './lib/prod-env.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { do_not_optimize, group, run } from 'mitata';
import {
  benchFresh,
  createIsolatedLoader,
  createModuleInstantiator,
  unwrap,
  V6_LABEL,
} from './lib/fresh-module.mjs';
import { printTable } from './lib/print-table.mjs';

const require = createRequire(import.meta.url);

const makeV6 = createModuleInstantiator(require.resolve('styled-components-v6'));
const makeV7 = createModuleInstantiator(require.resolve('styled-components'));
const emStyledEntry = require.resolve('@emotion/styled');
const emReactEntry = require.resolve('@emotion/react');
const emCacheEntry = createRequire(emReactEntry).resolve('@emotion/cache');
const makeEmotionScope = createIsolatedLoader();

const COMPONENT_COUNT = 20;

const makeComponents = (lib, count) =>
  Array.from(
    { length: count },
    (_, idx) => lib.div`
      color: ${p => (p.$odd ? 'red' : 'blue')};
      padding: ${p => (p.$wide ? '12px' : '8px')};
      --cid: ${idx};
    `
  );

const buildTree = (comps, n) => {
  const children = new Array(n);
  for (let k = 0; k < n; k++) {
    children[k] = createElement(
      comps[k % comps.length],
      { key: k, $odd: (k & 1) === 1, $wide: (k & 3) === 0 },
      'x'
    );
  }
  return createElement('div', null, children);
};

const setupSC = (make, compCount) => {
  const mod = make();
  const lib = unwrap(mod);
  return {
    Sheet: mod.ServerStyleSheet,
    comps: compCount > 0 ? makeComponents(lib, compCount) : null,
    lib,
  };
};

const setupEmotion = compCount => {
  const scope = makeEmotionScope();
  const styledMod = scope.load(emStyledEntry);
  const reactMod = scope.load(emReactEntry);
  const cacheMod = scope.load(emCacheEntry);
  const lib = unwrap(styledMod);
  return {
    CacheProvider: reactMod.CacheProvider,
    comps: compCount > 0 ? makeComponents(lib, compCount) : null,
    createCache: unwrap(cacheMod),
    lib,
  };
};

const renderSC = ({ comps, Sheet }, n) => {
  const sheet = new Sheet();
  try {
    const html = renderToString(sheet.collectStyles(buildTree(comps, n)));
    return html + sheet.getStyleTags();
  } finally {
    sheet.seal();
  }
};

const renderEmotion = ({ CacheProvider, comps, createCache }, n) => {
  const cache = createCache({ key: 'css' });
  return renderToString(createElement(CacheProvider, { value: cache }, buildTree(comps, n)));
};

const renderColdSC = (ctx, n) =>
  renderSC({ Sheet: ctx.Sheet, comps: makeComponents(ctx.lib, COMPONENT_COUNT) }, n);

const renderColdEmotion = (ctx, n) =>
  renderEmotion(
    {
      CacheProvider: ctx.CacheProvider,
      comps: makeComponents(ctx.lib, COMPONENT_COUNT),
      createCache: ctx.createCache,
    },
    n
  );

const assertHasStyleTag = (label, output) => {
  const match = output.match(/<style[^>]*>([\s\S]+?)<\/style>/);
  assert.ok(match && match[1].trim().length > 0, `${label} emitted no <style> CSS`);
};

// Smoke-check on throwaway fresh scopes before benchmarking.
assertHasStyleTag(V6_LABEL, renderSC(setupSC(makeV6, 10), 10));
assertHasStyleTag('styled-components v7', renderSC(setupSC(makeV7, 10), 10));
assertHasStyleTag('@emotion/styled', renderEmotion(setupEmotion(10), 10));

// Pre-warm V8 JIT tiers across fresh scopes before measurement.
for (let w = 0; w < 10; w++) {
  do_not_optimize(renderSC(setupSC(makeV6, COMPONENT_COUNT), 100));
  do_not_optimize(renderSC(setupSC(makeV7, COMPONENT_COUNT), 100));
  do_not_optimize(renderEmotion(setupEmotion(COMPONENT_COUNT), 100));
}

const SCALES = [1, 10, 100, 1000];

for (const n of SCALES) {
  const compCount = Math.min(COMPONENT_COUNT, n);
  group(`SSR renderToString - ${n} components (zeroed internals)`, () => {
    benchFresh(
      V6_LABEL,
      () => setupSC(makeV6, compCount),
      ctx => do_not_optimize(renderSC(ctx, n))
    );
    benchFresh(
      'styled-components v7',
      () => setupSC(makeV7, compCount),
      ctx => do_not_optimize(renderSC(ctx, n))
    );
    benchFresh(
      '@emotion/styled',
      () => setupEmotion(compCount),
      ctx => do_not_optimize(renderEmotion(ctx, n))
    );
  });
}

group('SSR cold first-request (create + render, N=100, zeroed internals)', () => {
  benchFresh(
    V6_LABEL,
    () => setupSC(makeV6, 0),
    ctx => do_not_optimize(renderColdSC(ctx, 100))
  );
  benchFresh(
    'styled-components v7',
    () => setupSC(makeV7, 0),
    ctx => do_not_optimize(renderColdSC(ctx, 100))
  );
  benchFresh(
    '@emotion/styled',
    () => setupEmotion(0),
    ctx => do_not_optimize(renderColdEmotion(ctx, 100))
  );
});

// Force `ms` across every scale tier so the comparison across N=1 / 10 /
// 100 / 1000 is on the same axis (otherwise mitata picks µs for the small
// tiers and ms for the large ones, making side-by-side reading harder).
const result = await run({ format: 'quiet' });
printTable(result, { unit: 'ms' });
