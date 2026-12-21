/**
 * Integrated stress benchmarks for styled-components, rendered through
 * react-dom (`createRoot` into a detached container, every create, update and
 * unmount wrapped in `flushSync` so it commits before the call returns).
 *
 * Run this file only (with reduced iterations for faster / CI-friendly runs):
 *   pnpm --filter styled-components bench:web:stress
 *
 * Full web bench suite:
 *   pnpm --filter styled-components bench:web
 *
 * Optional env (see bench-utils.ts): SC_BENCH_ITER_SCALE, SC_BENCH_RUNS
 *
 * Runs in NODE_ENV=production (via setup.js) so isStatic fast-paths
 * activate and results reflect real-world performance.
 *
 * A render row whose interpolations must run throws if none ran, and a mount
 * that commits no DOM throws, so a row that did no work fails the file.
 *
 * Sections:
 *   - render at scale: mount/unmount, siblings, parent re-renders, attrs at 1K–10K children (warm, FIFO miss, unseen)
 *   - 10K decomposition: isolate createElement vs reconcile vs SC render vs React memo+contexts baseline
 *   - runtime hot path: direct webStyle.flush without React
 *   - arity-2 attrs render: a statically planned callback vs one that reads props
 *   - creation at scale: cost of styled() / attrs / extension factories (kept last so GroupIDAllocator stays clean for render rows)
 *
 * A row reads slower the more benches ran before it in the same process, so
 * compare a row across trees only when both run the same copy of this file in
 * its own jest process, and add new rows at the end.
 */

const React = require('react');
const { flushSync } = require('react-dom');
const { createRoot } = require('react-dom/client');
const styledMod = require('../../src');
const styled = styledMod.default || styledMod;
const { bench: _bench, COLORS, consume, scaleIterations } = require('./bench-utils');

const COLORS_256 = Array.from({ length: 256 }, (_, i) => '#' + i.toString(16).padStart(6, '0'));
let unseenColorSeq = 0x100000;
const nextUnseenColor = () => '#' + (unseenColorSeq++).toString(16).padStart(6, '0');
const noop = () => {};
const NO_PENDING_DEPS = [0];

/** Builds `size` distinct `TemplateStringsArray` objects so creation benches avoid reusing one callsite. */
function makeTemplatePool(size, buildParts) {
  const pool = new Array(size);
  for (let i = 0; i < size; i++) {
    const cooked = buildParts(i);
    Object.defineProperty(cooked, 'raw', { value: cooked.slice() });
    pool[i] = cooked;
  }
  return pool;
}

const webOpts = { runs: 3, nameWidth: 50 };
const bench = (name, iterations, fn) => _bench(name, iterations, fn, webOpts);

let r;
let interpolationCalls = 0;

/** Wraps a one-parameter interpolation so a row can prove it ran, keeping its arity. */
const counted = fn => p => {
  interpolationCalls++;
  return fn(p);
};

/**
 * Times a render row. With `interpolates`, throws if the timed loop ran no
 * interpolation, which means the render never executed.
 */
const benchRender = (name, iterations, fn, { interpolates = false } = {}) => {
  const callsBefore = interpolationCalls;

  try {
    const median = bench(name, iterations, fn);
    if (interpolates && interpolationCalls === callsBefore) {
      throw new Error(`bench row "${name}" ran no interpolations; its renders did not execute`);
    }
    return median;
  } catch (cause) {
    throw new Error(`bench row "${name}" failed: ${cause.message}`, { cause });
  }
};

/** Commits `element` into a fresh detached root before returning. */
const mount = element => {
  const container = document.createElement('div');
  const root = createRoot(container);

  flushSync(() => root.render(element));

  if (container.firstChild === null) {
    throw new Error('bench mount committed no DOM; the render did not execute');
  }

  return { root };
};

/** Commits `element` into an existing root before returning. */
const update = (mounted, element) => {
  flushSync(() => mounted.root.render(element));
};

const unmount = mounted => {
  flushSync(() => mounted.root.unmount());
};

/** Mounts and unmounts `element`, leaving no root behind. */
const mountAndUnmount = element => {
  unmount(mount(element));
};

describe('stress benchmarks', () => {
  it('render at scale', () => {
    const Simple = styled.div`
      color: red;
      font-size: 14px;
      margin: 0;
    `;
    const Dynamic = styled.div`
      color: ${counted(p => p.$color || 'red')};
      font-size: ${counted(p => p.$size || '14px')};
      margin: ${counted(p => p.$margin || '0')};
      padding: ${counted(p => p.$padding || '8px')};
      border: ${counted(p => p.$border || 'none')};
    `;
    const WithAttrs = styled.div.attrs({ role: 'button', tabIndex: 0 })`
      color: red;
      cursor: pointer;
    `;
    const Extended = styled(Simple)`
      font-weight: bold;
    `;
    const DeepExtended = styled(Extended)`
      text-decoration: underline;
    `;
    const Parent = styled.div`
      display: flex;
    `;
    const Child = styled.div`
      color: blue;
    `;

    console.log('\n--- Render (mount + unmount, median of 3) ---');
    benchRender('static component', 2_500, () => {
      mountAndUnmount(React.createElement(Simple));
    });
    benchRender(
      'dynamic (5 interpolations)',
      2_500,
      i => {
        mountAndUnmount(
          React.createElement(Dynamic, {
            $color: i % 3 ? 'red' : 'blue',
            $size: i % 2 ? '14px' : '16px',
            $margin: '0',
            $padding: '8px',
            $border: 'none',
          })
        );
      },
      { interpolates: true }
    );
    benchRender('component with attrs', 2_500, () => {
      mountAndUnmount(React.createElement(WithAttrs));
    });
    benchRender('extended component (1 level)', 2_500, () => {
      mountAndUnmount(React.createElement(Extended));
    });
    benchRender('extended component (2 levels)', 2_500, () => {
      mountAndUnmount(React.createElement(DeepExtended));
    });
    benchRender('nested (parent + child)', 2_500, () => {
      mountAndUnmount(React.createElement(Parent, null, React.createElement(Child)));
    });

    console.log('\n--- Many siblings ---');
    benchRender('10 siblings', 500, () => {
      const els = [];
      for (let i = 0; i < 10; i++) els.push(React.createElement(Simple, { key: i }));
      mountAndUnmount(React.createElement('div', null, ...els));
    });
    benchRender('50 siblings', 300, () => {
      const els = [];
      for (let i = 0; i < 50; i++) els.push(React.createElement(Simple, { key: i }));
      mountAndUnmount(React.createElement('div', null, ...els));
    });
    benchRender('100 siblings', 150, () => {
      const els = [];
      for (let i = 0; i < 100; i++) els.push(React.createElement(Simple, { key: i }));
      mountAndUnmount(React.createElement('div', null, ...els));
    });

    console.log('\n--- Dynamic siblings (unique CSS per component) ---');
    benchRender(
      '50 dynamic siblings',
      100,
      () => {
        const els = [];
        for (let j = 0; j < 50; j++) {
          els.push(
            React.createElement(Dynamic, {
              key: j,
              $color: j % 3 === 0 ? 'red' : j % 3 === 1 ? 'blue' : 'green',
              $size: 12 + (j % 4) + 'px',
            })
          );
        }
        mountAndUnmount(React.createElement('div', null, ...els));
      },
      { interpolates: true }
    );

    console.log('\n--- Parent re-render (equal props, React.memo bailout) ---');
    const StaticChild = styled.div`
      color: red;
      font-size: 14px;
    `;
    const DynamicChild = styled.div`
      color: ${counted(p => p.$color || 'red')};
      font-size: ${counted(p => p.$size || '14px')};
      padding: ${counted(p => p.$padding || '8px')};
    `;

    function StaticParent({ count, n }) {
      const children = [];
      for (let i = 0; i < n; i++) {
        children.push(React.createElement(StaticChild, { key: i }));
      }
      return React.createElement('div', { 'data-count': count }, ...children);
    }

    function DynamicParent({ count, n }) {
      const children = [];
      for (let i = 0; i < n; i++) {
        children.push(
          React.createElement(DynamicChild, {
            key: i,
            $color: 'red',
            $size: '14px',
            $padding: '8px',
          })
        );
      }
      return React.createElement('div', { 'data-count': count }, ...children);
    }

    let mounted = mount(React.createElement(StaticParent, { count: 0, n: 50 }));
    benchRender('50 static children, equal props (memo)', 500, i => {
      update(mounted, React.createElement(StaticParent, { count: i, n: 50 }));
    });
    unmount(mounted);

    mounted = mount(React.createElement(DynamicParent, { count: 0, n: 50 }));
    benchRender('50 dynamic children, equal props (memo)', 500, i => {
      update(mounted, React.createElement(DynamicParent, { count: i, n: 50 }));
    });
    unmount(mounted);

    mounted = mount(React.createElement(DynamicParent, { count: 0, n: 100 }));
    benchRender('100 dynamic children, equal props (memo)', 250, i => {
      update(mounted, React.createElement(DynamicParent, { count: i, n: 100 }));
    });
    unmount(mounted);

    console.log('\n--- Parent re-render (children props cycling 30 colors) ---');

    function CyclingParent({ count, n }) {
      const children = [];
      for (let i = 0; i < n; i++) {
        children.push(
          React.createElement(DynamicChild, {
            key: i,
            $color: COLORS[(i + count) % 30],
            $size: '14px',
            $padding: '8px',
          })
        );
      }
      return React.createElement('div', null, ...children);
    }

    mounted = mount(React.createElement(CyclingParent, { count: 0, n: 50 }));
    benchRender(
      '50 children cycling 30 colors',
      300,
      i => {
        update(mounted, React.createElement(CyclingParent, { count: i, n: 50 }));
      },
      { interpolates: true }
    );
    unmount(mounted);

    mounted = mount(React.createElement(CyclingParent, { count: 0, n: 100 }));
    benchRender(
      '100 children cycling 30 colors',
      150,
      i => {
        update(mounted, React.createElement(CyclingParent, { count: i, n: 100 }));
      },
      { interpolates: true }
    );
    unmount(mounted);

    console.log('\n--- Attrs overhead at scale (warm cache, 30 colors) ---');
    const NoAttrs = styled.div`
      color: ${counted(p => p.$color || 'red')};
    `;
    const StaticAttrs = styled.div.attrs({ role: 'button', tabIndex: 0 })`
      color: ${counted(p => p.$color || 'red')};
    `;
    const FnAttrs = styled.div.attrs(p => ({ 'data-color': p.$color }))`
      color: ${counted(p => p.$color || 'red')};
    `;
    const ThreeLevelAttrs = styled.div
      .attrs({ role: 'button' })
      .attrs({ tabIndex: 0 })
      .attrs(p => ({ 'aria-label': p.$color }))`
      color: ${counted(p => p.$color || 'red')};
    `;

    function AttrsParent({ count, n, Comp, palette = COLORS }) {
      const children = [];
      const len = palette.length;
      for (let i = 0; i < n; i++) {
        children.push(
          React.createElement(Comp, {
            key: i,
            $color: palette[(i + count) % len],
          })
        );
      }
      return React.createElement('div', null, ...children);
    }

    function UnseenAttrsParent({ n, Comp }) {
      const children = [];
      for (let i = 0; i < n; i++) {
        children.push(
          React.createElement(Comp, {
            key: i,
            $color: nextUnseenColor(),
          })
        );
      }
      return React.createElement('div', null, ...children);
    }

    let attrsRenderSeq = 0;
    for (const [label, Comp] of [
      ['no attrs', NoAttrs],
      ['static attrs', StaticAttrs],
      ['fn attrs', FnAttrs],
      ['3-level attrs', ThreeLevelAttrs],
    ]) {
      mounted = mount(React.createElement(AttrsParent, { count: 0, n: 1000, Comp }));
      benchRender(
        `1K, ${label}, warm cache (30 colors)`,
        100,
        () => {
          update(
            mounted,
            React.createElement(AttrsParent, { count: ++attrsRenderSeq, n: 1000, Comp })
          );
        },
        { interpolates: true }
      );
      unmount(mounted);
    }

    for (const [label, Comp] of [
      ['no attrs', NoAttrs],
      ['3-level attrs', ThreeLevelAttrs],
    ]) {
      mounted = mount(React.createElement(AttrsParent, { count: 0, n: 5000, Comp }));
      benchRender(
        `5K, ${label}, warm cache (30 colors)`,
        20,
        () => {
          update(
            mounted,
            React.createElement(AttrsParent, { count: ++attrsRenderSeq, n: 5000, Comp })
          );
        },
        { interpolates: true }
      );
      unmount(mounted);
    }

    mounted = mount(React.createElement(AttrsParent, { count: 0, n: 10000, Comp: NoAttrs }));
    benchRender(
      '10K, no attrs, warm cache (30 colors)',
      10,
      () => {
        update(
          mounted,
          React.createElement(AttrsParent, { count: ++attrsRenderSeq, n: 10000, Comp: NoAttrs })
        );
      },
      { interpolates: true }
    );
    unmount(mounted);

    mounted = mount(
      React.createElement(AttrsParent, { count: 0, n: 10000, Comp: ThreeLevelAttrs })
    );
    benchRender(
      '10K, 3-level attrs, warm cache (30 colors)',
      10,
      () => {
        update(
          mounted,
          React.createElement(AttrsParent, {
            count: ++attrsRenderSeq,
            n: 10000,
            Comp: ThreeLevelAttrs,
          })
        );
      },
      { interpolates: true }
    );
    unmount(mounted);

    console.log('\n--- Attrs overhead at scale (cache miss) ---');
    for (const [label, Comp] of [
      ['no attrs', NoAttrs],
      ['3-level attrs', ThreeLevelAttrs],
    ]) {
      mounted = mount(
        React.createElement(AttrsParent, { count: 0, n: 1000, Comp, palette: COLORS_256 })
      );
      benchRender(
        `1K, ${label}, 256 colors (FIFO miss, warm sheet)`,
        20,
        () => {
          update(
            mounted,
            React.createElement(AttrsParent, {
              count: ++attrsRenderSeq,
              n: 1000,
              Comp,
              palette: COLORS_256,
            })
          );
        },
        { interpolates: true }
      );
      unmount(mounted);
    }

    for (const [label, Comp] of [
      ['no attrs', NoAttrs],
      ['3-level attrs', ThreeLevelAttrs],
    ]) {
      mounted = mount(React.createElement(UnseenAttrsParent, { n: 100, Comp }));
      benchRender(
        `100, ${label}, unseen colors (emit + insert)`,
        10,
        () => {
          update(mounted, React.createElement(UnseenAttrsParent, { n: 100, Comp }));
        },
        { interpolates: true }
      );
      unmount(mounted);
    }

    console.log('\n--- Deep nesting ---');
    benchRender('5-level nesting', 500, () => {
      mountAndUnmount(
        React.createElement(
          Parent,
          null,
          React.createElement(
            Child,
            null,
            React.createElement(
              Extended,
              null,
              React.createElement(Simple, null, React.createElement(DeepExtended))
            )
          )
        )
      );
    });

    console.log('\n--- Parent re-render (changing props or children) ---');

    function PropsChangeParent({ count, n }) {
      const children = [];
      for (let i = 0; i < n; i++) {
        children.push(
          React.createElement(DynamicChild, {
            key: i,
            $color: 'red',
            $size: '14px',
            $padding: `${count % 16}px`,
          })
        );
      }
      return React.createElement('div', null, ...children);
    }

    function ChildrenChangeParent({ count, n }) {
      const children = [];
      for (let i = 0; i < n; i++) {
        children.push(
          React.createElement(
            DynamicChild,
            { key: i, $color: 'red', $size: '14px', $padding: '8px' },
            count
          )
        );
      }
      return React.createElement('div', null, ...children);
    }

    mounted = mount(React.createElement(PropsChangeParent, { count: 0, n: 50 }));
    benchRender(
      '50 dynamic children, props change',
      300,
      i => {
        update(mounted, React.createElement(PropsChangeParent, { count: i, n: 50 }));
      },
      { interpolates: true }
    );
    unmount(mounted);

    mounted = mount(React.createElement(ChildrenChangeParent, { count: 0, n: 50 }));
    benchRender(
      '50 dynamic children, children change',
      300,
      i => {
        update(mounted, React.createElement(ChildrenChangeParent, { count: i, n: 50 }));
      },
      { interpolates: true }
    );
    unmount(mounted);
  });

  it('10K decomposition (warm cache, 30 colors + cache misses)', () => {
    const N = 10_000;
    // Rendered rows are slow; the pure-JS rows take more iterations to read above timer noise.
    const ITERS = 10;
    const MISS_ITERS = 5;
    const UNSEEN_N = 200;
    const UNSEEN_ITERS = 5;
    const JS_ITERS = 500;

    console.log('\n--- 10K decomposition (warm cache, 30 colors) ---');

    // 1. React.createElement cost alone (no rendering)
    const tCreateElement = bench('createElement 10K elements', JS_ITERS, count => {
      for (let i = 0; i < N; i++) {
        consume(
          React.createElement('div', {
            key: i,
            style: { color: COLORS[(i + count) % 30] },
          })
        );
      }
    });

    // 2. React reconciliation: plain divs, no styled-components
    function PlainParent({ count }) {
      const children = [];
      for (let i = 0; i < N; i++) {
        children.push(
          React.createElement('div', {
            key: i,
            style: { color: COLORS[(i + count) % 30] },
          })
        );
      }
      return React.createElement('div', null, ...children);
    }
    let decompSeq = 0;
    let mounted = mount(React.createElement(PlainParent, { count: 0 }));
    const tPlain = bench('React reconcile 10K plain divs', ITERS, () => {
      update(mounted, React.createElement(PlainParent, { count: ++decompSeq }));
    });
    unmount(mounted);

    // 3. styled-components: full render (warm cache, 30 colors fits in tupleCache)
    const SCDiv = styled.div`
      color: ${counted(p => p.$color || 'red')};
    `;
    function SCParent({ count, n = N, palette = COLORS }) {
      const children = [];
      const len = palette.length;
      for (let i = 0; i < n; i++) {
        children.push(
          React.createElement(SCDiv, {
            key: i,
            $color: palette[(i + count) % len],
          })
        );
      }
      return React.createElement('div', null, ...children);
    }
    mounted = mount(React.createElement(SCParent, { count: 0 }));
    const tSCWarm = benchRender(
      'SC full render 10K (warm cache, 30 colors)',
      ITERS,
      () => {
        update(mounted, React.createElement(SCParent, { count: ++decompSeq }));
      },
      { interpolates: true }
    );
    unmount(mounted);

    // 3b. tupleCache FIFO miss (256 colors, warm sheet)
    mounted = mount(React.createElement(SCParent, { count: 0, palette: COLORS_256 }));
    benchRender(
      'SC full render 10K (256 colors, FIFO miss)',
      MISS_ITERS,
      () => {
        update(mounted, React.createElement(SCParent, { count: ++decompSeq, palette: COLORS_256 }));
      },
      { interpolates: true }
    );
    unmount(mounted);

    // 3c. Truly unseen colors (compiler.emit + sheet.insertRules)
    function SCUnseenParent({ n }) {
      const children = [];
      for (let i = 0; i < n; i++) {
        children.push(
          React.createElement(SCDiv, {
            key: i,
            $color: nextUnseenColor(),
          })
        );
      }
      return React.createElement('div', null, ...children);
    }
    mounted = mount(React.createElement(SCUnseenParent, { n: UNSEEN_N }));
    benchRender(
      'SC full render 200 (unseen colors, emit+insert)',
      UNSEEN_ITERS,
      () => {
        update(mounted, React.createElement(SCUnseenParent, { n: UNSEEN_N }));
      },
      { interpolates: true }
    );
    unmount(mounted);

    // 4. Isolate SC overhead: React.memo wrapper mirroring v7 (no style computation)
    const ThemeContext = styledMod.ThemeContext;
    const StyleSheetContext = styledMod.StyleSheetContext;
    const NoopStyled = React.memo(function NoopStyled(props) {
      React.useContext(ThemeContext);
      React.useContext(StyleSheetContext);
      React.useRef(null);
      React.useInsertionEffect(noop, NO_PENDING_DEPS);
      const out = {};
      for (const key in props) {
        if (key[0] !== '$' && key !== 'as' && key !== 'theme' && key !== 'ref') {
          out[key] = props[key];
        }
      }
      if (props.ref) out.ref = props.ref;
      out.className = 'sc-noop sc-abc';
      return React.createElement('div', out);
    });
    function NoopParent({ count }) {
      const children = [];
      for (let i = 0; i < N; i++) {
        children.push(
          React.createElement(NoopStyled, {
            key: i,
            $color: COLORS[(i + count) % 30],
          })
        );
      }
      return React.createElement('div', null, ...children);
    }
    mounted = mount(React.createElement(NoopParent, { count: 0 }));
    const tNoop = bench('React memo+contexts 10K (no style)', ITERS, () => {
      update(mounted, React.createElement(NoopParent, { count: ++decompSeq }));
    });
    unmount(mounted);

    // 5. Just the interpolation function calls (the irreducible minimum)
    const interpolationFn = p => p.$color || 'red';
    const tInterp = bench('interpolation fn 10K calls', JS_ITERS, count => {
      for (let i = 0; i < N; i++) {
        consume(interpolationFn({ $color: COLORS[(i + count) % 30] }));
      }
    });

    // 6. resolveContext equivalent: object spread + theme
    const tCtxSpread = bench('object spread (props+theme) 10K', JS_ITERS, count => {
      for (let i = 0; i < N; i++) {
        const props = { $color: COLORS[(i + count) % 30] };
        const ctx = { ...props, className: undefined, theme: {} };
        consume(ctx);
      }
    });

    // 7. buildPropsForElement equivalent: iterate+filter context keys
    const sampleCtx = { $color: 'red', theme: {}, className: undefined };
    const tPropsFilter = bench('props filtering 10K iterations', JS_ITERS, () => {
      for (let i = 0; i < N; i++) {
        const out = {};
        for (const key in sampleCtx) {
          if (sampleCtx[key] === undefined) continue;
          if (key[0] === '$' || key === 'as' || key === 'theme') continue;
          out[key] = sampleCtx[key];
        }
        consume(out);
      }
    });

    const renderIters = scaleIterations(ITERS);
    const jsIters = scaleIterations(JS_ITERS);
    const createElementPerIter = tCreateElement / jsIters;
    const plainPerIter = tPlain / renderIters;
    const scWarmPerIter = tSCWarm / renderIters;
    const noopPerIter = tNoop / renderIters;
    const interpPerIter = tInterp / jsIters;
    const ctxSpreadPerIter = tCtxSpread / jsIters;
    const propsFilterPerIter = tPropsFilter / jsIters;

    console.log('\n  Budget breakdown (normalized to ms/iter):');
    console.log(
      `  SC warm - NoopStyled (style overhead):        ${(scWarmPerIter - noopPerIter).toFixed(2)}ms/iter`
    );
    console.log(
      `  NoopStyled - plain divs (wrapper cost):       ${(noopPerIter - plainPerIter).toFixed(2)}ms/iter`
    );
    console.log(
      `  plain divs - createElement (reconciliation):  ${(plainPerIter - createElementPerIter).toFixed(2)}ms/iter`
    );
    console.log(
      `  pure JS (interp / spread / filter):           ${interpPerIter.toFixed(3)} / ${ctxSpreadPerIter.toFixed(3)} / ${propsFilterPerIter.toFixed(3)} ms/iter`
    );
  });

  it('runtime hot path (no React)', () => {
    // Direct calls into webStyle.flush;the SC core hot path that runs
    // inside React's render. Strips React reconciliation out so the
    // measurement reflects styled-components' own work. React-inclusive
    // view lives in 'render at scale' above and packages/benchmarks.
    const { mainSheet, mainCompiler } = require('../models/StyleSheetManager');

    const Static = styled.div`
      color: red;
      padding: 8px;
    `;
    const Dynamic = styled.div`
      color: ${p => p.$color};
      padding: 8px;
    `;
    const staticCtx = {};
    const stableCtx = { $color: 'red' };
    const cyclingCtxs = COLORS.slice(0, 30).map(c => ({ $color: c }));
    const flushOpts = { runs: 9, nameWidth: 50 };

    console.log('\n--- Runtime hot path (webStyle.flush, no React) ---');

    _bench(
      'static, repeat call',
      200_000,
      () => {
        consume(Static.webStyle.flush(staticCtx, mainSheet, mainCompiler));
      },
      flushOpts
    );

    _bench(
      'dynamic prop, stable value (tupleCache hit)',
      200_000,
      () => {
        consume(Dynamic.webStyle.flush(stableCtx, mainSheet, mainCompiler));
      },
      flushOpts
    );

    _bench(
      'dynamic prop, cycling 30 values (warm cache)',
      100_000,
      i => {
        consume(Dynamic.webStyle.flush(cyclingCtxs[i % 30], mainSheet, mainCompiler));
      },
      flushOpts
    );
  });

  it('arity-2 attrs render', () => {
    // A callback the construction-time trace folds into a static plan, and
    // one that reads props so it runs on every render miss.
    const PlannedPostAttrs = styled.div.attrs((_p, ast) => ({ 'data-tint': ast.pop('color') }))`
      color: red;
      cursor: pointer;
    `;
    // Written out rather than wrapped in `counted`: attrs reads the callback's arity.
    const LivePostAttrs = styled.div.attrs((p, ast) => {
      interpolationCalls++;
      return { 'data-tint': p.$on ? ast.pop('color') : 'off' };
    })`
      color: red;
      cursor: pointer;
    `;

    console.log('\n--- Arity-2 attrs render (mount + unmount, median of 3) ---');
    benchRender('arity-2 attrs, static plan (render miss)', 2_500, () => {
      mountAndUnmount(React.createElement(PlannedPostAttrs));
    });
    benchRender(
      'arity-2 attrs, live callback (render miss)',
      2_500,
      () => {
        mountAndUnmount(React.createElement(LivePostAttrs, { $on: true }));
      },
      { interpolates: true }
    );
  });

  // Kept last so creating 100K+ components does not bloat GroupIDAllocator ahead of render rows.
  it('creation at scale', () => {
    const POOL_SIZE = 1024;
    const POOL_MASK = POOL_SIZE - 1;
    const staticTemplates = makeTemplatePool(POOL_SIZE, i => [
      `color: #${i.toString(16).padStart(6, '0')}; font-size: 14px;`,
    ]);
    const interpTemplates = makeTemplatePool(POOL_SIZE, i => [
      'color: ',
      `; font-size: ${12 + (i % 8)}px;`,
    ]);
    const colorInterp = p => p.$color;

    console.log('\n--- Creation (100K iterations, median of 3) ---');
    // Reduced from 500K to avoid Map maximum size with 3 runs + warmup
    bench('styled.div static (1024 template pool)', 100_000, i => {
      r = styled.div(staticTemplates[i & POOL_MASK]);
      consume(r);
    });
    bench('styled.div fn interpolation (1024 template pool)', 100_000, i => {
      r = styled.div(interpTemplates[i & POOL_MASK], colorInterp);
      consume(r);
    });
    bench('styled.div with attrs', 100_000, () => {
      r = styled.div.attrs({ role: 'button' })`
        color: red;
      `;
      consume(r);
    });
    bench('styled(Component) extension', 100_000, () => {
      const Base = styled.div`
        color: red;
      `;
      r = styled(Base)`
        font-weight: bold;
      `;
      consume(r);
    });
    bench('3-level attrs chain', 100_000, () => {
      r = styled.div
        .attrs({ role: 'button' })
        .attrs({ tabIndex: 0 })
        .attrs({ 'aria-label': 'test' })`color: red;`;
      consume(r);
    });
  });
});
