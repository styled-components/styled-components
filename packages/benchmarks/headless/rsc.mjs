/**
 * Two-graph RSC -> SSR registry emit at scale (styled-components v7) with
 * zeroed internals between invocations.
 *
 * Before every timed invocation (outside the timer), loads a fresh SSR module
 * instance (with `React.createContext` intact), binds a fresh
 * `styled-components/server-styles` shim to it, then loads a fresh RSC module
 * instance (with `React.createContext` removed so `IS_RSC` is `true`) against
 * that shim and defines 20 dynamic components. Every internal cache
 * (`tupleCache`, `resolvedSource`, `groupIDRegister`, `mainSheet`, etc.)
 * starts empty on every sample.
 */

import './lib/prod-env.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import React, { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { do_not_optimize, group, run } from 'mitata';
import { benchFresh, createIsolatedLoader, unwrap } from './lib/fresh-module.mjs';
import { printTable } from './lib/print-table.mjs';

const require = createRequire(import.meta.url);
const scEntryPath = require.resolve('styled-components');
const serverStylesPath = require.resolve('styled-components/server-styles');

const makeV7Scope = createIsolatedLoader();

const COMPONENT_COUNT = 20;

const setupRsc = compCount => {
  const ssrScope = makeV7Scope();
  const ssrMod = ssrScope.load(scEntryPath);
  const serverStyles = ssrScope.load(serverStylesPath);
  assert.equal(serverStyles.ScStyle, ssrMod.ScStyle, 'server-styles must bind to the SSR graph');

  // Load the RSC copy in a fresh scope seeded only with the SSR graph's server-styles shim.
  const rscScope = makeV7Scope([[serverStylesPath, ssrScope.cache.get(serverStylesPath)]]);
  const realCreateContext = React.createContext;
  delete React.createContext;
  let rscMod;
  try {
    rscMod = rscScope.load(scEntryPath);
  } finally {
    React.createContext = realCreateContext;
  }

  const rscStyled = unwrap(rscMod);
  assert.notEqual(rscMod, ssrMod, 'RSC and SSR graphs must be distinct module instances');

  const comps = Array.from(
    { length: compCount },
    (_, idx) => rscStyled.div`
      color: ${p => (p.$odd ? 'red' : 'blue')};
      padding: ${p => (p.$wide ? '12px' : '8px')};
      --cid: ${idx};
    `
  );

  return { ServerStyleSheet: ssrMod.ServerStyleSheet, comps };
};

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

const renderRsc = ({ comps, ServerStyleSheet }, n) => {
  const sheet = new ServerStyleSheet();
  try {
    const html = renderToString(sheet.collectStyles(buildTree(comps, n)));
    return html + sheet.getStyleTags();
  } finally {
    sheet.seal();
  }
};

// Smoke-check on a throwaway fresh scope.
const sampleOutput = renderRsc(setupRsc(10), 10);
const styleMatch = sampleOutput.match(/<style[^>]*data-styled[^>]*>([\s\S]+?)<\/style>/);
assert.ok(
  styleMatch && styleMatch[1].trim().length > 0,
  'RSC two-graph render emitted no <style data-styled> CSS'
);

// Pre-warm V8 JIT tiers before measurement.
for (let w = 0; w < 10; w++) {
  do_not_optimize(renderRsc(setupRsc(COMPONENT_COUNT), 100));
}

const SCALES = [1, 10, 100, 1000];

for (const n of SCALES) {
  const compCount = Math.min(COMPONENT_COUNT, n);
  group(`RSC renderToString - ${n} components (zeroed internals)`, () => {
    benchFresh(
      'styled-components v7 (RSC -> SSR)',
      () => setupRsc(compCount),
      ctx => do_not_optimize(renderRsc(ctx, n))
    );
  });
}

const result = await run({ format: 'quiet' });
printTable(result, { unit: 'ms' });
