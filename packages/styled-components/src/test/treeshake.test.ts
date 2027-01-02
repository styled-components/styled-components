/**
 * Tree-shaking and dead-code elimination tests.
 *
 * These verify that the built output correctly eliminates code based on
 * build-time constants and that the ESM/browser/native builds don't
 * include code intended for other targets.
 */
import { spawnSync } from 'child_process';
import { builtinModules } from 'module';
import fs from 'fs';
import path from 'path';
import errorMap from '../utils/errors';

const { buildConsumerBundle } = require('../../scripts/consumerBundle');
const { version } = require('../../package.json');

const distDir = path.resolve(__dirname, '../../dist');
const nativeDistDir = path.resolve(__dirname, '../../native/dist');

const read = (file: string) => fs.readFileSync(path.join(distDir, file), 'utf8');
const readNative = (file: string) => fs.readFileSync(path.join(nativeDistDir, file), 'utf8');
/** The two server CommonJS builds that the `styled-components.cjs.js` entry picks between. */
const serverCJSBuilds = [
  'styled-components.development.cjs.js',
  'styled-components.production.cjs.js',
];
const jsFiles = (dir: string, prefix = ''): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap(entry => {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return jsFiles(path.join(dir, entry.name), rel);
      return entry.name.endsWith('.js') ? [rel] : [];
    })
    .sort();

let defaultConsumerBundle: Promise<{ bundle: string; map: string }> | undefined;
const getDefaultConsumerBundle = () => {
  defaultConsumerBundle ??= buildConsumerBundle({ distDir, sourceMap: true });
  return defaultConsumerBundle;
};

describe('dead-code elimination: browser build', () => {
  let browserESM: string;
  let browserCJS: string;

  beforeAll(() => {
    browserESM = read('styled-components.browser.esm.js');
    browserCJS = read('styled-components.browser.cjs.js');
  });

  it('eliminates __SERVER__ identifier', () => {
    expect(browserESM).not.toContain('__SERVER__');
    expect(browserCJS).not.toContain('__SERVER__');
  });

  it('eliminates IS_RSC createContext check', () => {
    expect(browserESM).not.toContain('typeof React.createContext');
    expect(browserCJS).not.toContain('typeof React.createContext');
  });

  it('exports createTheme', () => {
    expect(browserESM).toContain('createTheme');
  });

  it('eliminates ServerStyleSheet streaming internals', () => {
    expect(browserESM).not.toContain('CLOSING_TAG');
    expect(browserESM).not.toContain('appendStyleChunks');
    // The Node streaming `Transform` class. Anchor to the import to avoid
    // matching SVG attribute names in the inlined isPropValid regex
    // (`patternTransform`, `gradientTransform`, …).
    expect(browserESM).not.toMatch(/\bnew Transform\b/);
  });
});

/**
 * Next.js applies the `browser` file map to edge bundles, so a server render
 * on the edge runtime loads the browser build. A React Server Components copy
 * of React has no `createContext`, which the browser build would otherwise hit
 * as an anonymous TypeError at module load.
 */
describe('browser build on an edge-runtime server', () => {
  const browserBundle = path.join(distDir, 'styled-components.browser.cjs.js');
  /** The edge-runtime error is thrown as `throw <minified styledError>(19)`. */
  const edgeGuard = /throw \w+\(19\)/;

  afterEach(() => {
    jest.dontMock('react');
    jest.resetModules();
  });

  it('reports the edge-runtime fix when React has no createContext', () => {
    jest.doMock('react', () => {
      const { createContext: _createContext, ...serverComponentReact } =
        jest.requireActual('react');
      return serverComponentReact;
    });

    expect(() => require(browserBundle)).toThrow(new Error(errorMap[19].trim()));
  });

  it('loads when React has createContext', () => {
    expect(() => require(browserBundle)).not.toThrow();
  });

  it('carries the guard only in the bundles that can reach an edge runtime', () => {
    expect(read('styled-components.browser.cjs.js')).toMatch(edgeGuard);
    expect(read('styled-components.browser.esm.js')).toMatch(edgeGuard);
    for (const file of serverCJSBuilds) {
      expect(read(file)).not.toMatch(edgeGuard);
    }
    expect(read('styled-components.esm.js')).not.toMatch(edgeGuard);
    expect(readNative('styled-components.native.js')).not.toMatch(edgeGuard);
    expect(readNative('styled-components.native.esm.js')).not.toMatch(edgeGuard);
  });
});

describe('dead-code elimination: server build', () => {
  let serverESM: string;

  beforeAll(() => {
    serverESM = read('styled-components.esm.js');
  });

  it('eliminates __SERVER__ identifier', () => {
    expect(serverESM).not.toContain('__SERVER__');
    for (const file of serverCJSBuilds) {
      expect(read(file)).not.toContain('__SERVER__');
    }
  });

  it('exports createTheme', () => {
    expect(serverESM).toContain('createTheme');
  });

  it('eliminates development-only code from the production CommonJS build', () => {
    const production = read('styled-components.production.cjs.js');

    expect(production).not.toContain('process.env.NODE_ENV');
    expect(production).not.toContain('warnTooManyClasses');
    expect(read('styled-components.development.cjs.js')).toContain('warnTooManyClasses');
  });
});

/**
 * Node loads the `main` CommonJS file as is when no bundler sits in between (an Express server,
 * Vite SSR's external dependencies, Jest). Each `process.env` read there is a native lookup, so
 * the entry decides development or production once, when it loads, and a render reads nothing.
 */
describe('server CommonJS entry without a bundler', () => {
  const countNodeEnvReads = (nodeEnv: string) => {
    const script = `
      const env = process.env;
      let reads = 0;
      process.env = new Proxy(env, {
        get: (target, key) => {
          if (key === 'NODE_ENV') reads++;
          return target[key];
        },
      });
      const React = require('react');
      const { renderToString } = require('react-dom/server');
      const { default: styled, ServerStyleSheet } = require(${JSON.stringify(
        path.join(distDir, 'styled-components.cjs.js')
      )});
      const Box = styled.div\`color: red;\`;
      const render = () => {
        const sheet = new ServerStyleSheet();
        renderToString(sheet.collectStyles(React.createElement(Box, null, 'x')));
        sheet.getStyleTags();
        sheet.seal();
      };
      render();
      const first = reads;
      for (let i = 0; i < 10; i++) render();
      const rest = reads - first;
      const sealed = new ServerStyleSheet();
      sealed.seal();
      let sealedError = '';
      try {
        sealed.collectStyles(React.createElement(Box, null, 'x'));
      } catch (error) {
        sealedError = error.message;
      }
      console.log(JSON.stringify({ first, rest, sealedError }));
    `;
    const result = spawnSync(process.execPath, ['-e', script], {
      cwd: path.resolve(__dirname, '../..'),
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: nodeEnv },
    });

    expect(result.stderr).toBe('');
    return JSON.parse(result.stdout);
  };

  it.each([
    ['production', /^An error occurred\. See .*errors\.md#2 /],
    ['development', /^Can't collect styles once you've consumed a `ServerStyleSheet`'s styles!/],
  ])('reads NODE_ENV only on load in %s and loads that build', (nodeEnv, sealedError) => {
    const { first, rest, sealedError: message } = countNodeEnvReads(nodeEnv);

    expect(first).toBeGreaterThan(0);
    expect(rest).toBe(0);
    expect(message).toMatch(sealedError);
  });
});

describe('dead-code elimination: standalone production build', () => {
  let minified: string;

  beforeAll(() => {
    minified = read('styled-components.min.js');
  });

  it('eliminates __SERVER__ identifier', () => {
    expect(minified).not.toContain('__SERVER__');
  });

  it('eliminates IS_RSC createContext check', () => {
    expect(minified).not.toContain('typeof React.createContext');
  });

  it('eliminates development-only code', () => {
    expect(minified).not.toContain('process.env.NODE_ENV');
    expect(minified).not.toContain('warnTooManyClasses');
    expect(minified).not.toContain('checkDynamicCreation');
  });
});

/**
 * `__DEV__` is substituted textually, so the replacement has to be
 * parenthesized. A bare `process.env.NODE_ENV !== 'production'` rebinds under
 * any tighter operator: `!__DEV__` becomes `(!process.env.NODE_ENV) !==
 * 'production'`, which is always true, so every `if (!__DEV__) return;` guard
 * in the library inverts. That silences every warning and serves production
 * error text in development, and neither the build nor the source-level tests
 * can see it, because Jest defines `__DEV__` as a real boolean.
 */
describe('__DEV__ substitution in built output', () => {
  it.each(jsFiles(distDir))('leaves no rebound negation in %s', file => {
    expect(read(file)).not.toContain('!process.env.NODE_ENV');
  });

  it.each(jsFiles(nativeDistDir))('leaves no rebound negation in native/%s', file => {
    expect(readNative(file)).not.toContain('!process.env.NODE_ENV');
  });

  /**
   * A bundler that replaces only `process.env.NODE_ENV` textually (Vite) leaves any other
   * `process` reference in place, and a browser has no `process` global. A dead property read
   * terser reduces to a bare `process;` statement throws a ReferenceError at module load.
   * Flagged: `process` as a whole operand, a statement or a comma-sequence member (`}process;`,
   * `a(),process,b()`, `(0,process)`). Allowed forms, none of which match:
   * - `typeof process`: the guard that makes the member reads safe.
   * - `process.env` and `process?.env` member reads: only emitted behind that guard.
   * - the word in prose (error text, comments), which a space precedes.
   * A plain identifier match is not practical: the standalone UMD file keeps prose comments.
   */
  const deadProcessRead = /(?<=^|[;{}(,])process(?=[;,)])/g;
  const unguardedProcessReads = (source: string) =>
    source
      .replaceAll('process.env.NODE_ENV', '"production"')
      .split('\n')
      .flatMap((line, index) =>
        [...line.matchAll(deadProcessRead)].map(
          match =>
            `${index + 1}:${match.index}: ${line.slice(Math.max(0, match.index - 30), match.index + 30)}`
        )
      );

  it.each(jsFiles(distDir))(
    'never reads the process global once NODE_ENV is replaced in %s',
    file => {
      expect(unguardedProcessReads(read(file))).toEqual([]);
    }
  );

  it.each(jsFiles(nativeDistDir))(
    'never reads the process global once NODE_ENV is replaced in native/%s',
    file => {
      expect(unguardedProcessReads(readNative(file))).toEqual([]);
    }
  );

  it('throws readable errors outside production', () => {
    const { ServerStyleSheet } = require(path.join(distDir, 'styled-components.cjs.js'));
    const sheet = new ServerStyleSheet();
    sheet.seal();

    // The catalog text, not the terse production form that only links to it.
    expect(() => sheet.getStyleTags()).toThrow(/one off instance for each server-side render/);
    expect(() => sheet.getStyleTags()).not.toThrow(/An error occurred\. See https/);
  });

  it('emits warnings outside production', () => {
    const { createTheme } = require(path.join(distDir, 'styled-components.cjs.js'));
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

    try {
      createTheme({ shadow: 'drop-shadow(0 0 2px' });

      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('unbalanced parentheses');
    } finally {
      warn.mockRestore();
    }
  });
});

describe('native build isolation', () => {
  let nativeCJS: string;
  let nativeESM: string;

  beforeAll(() => {
    nativeCJS = readNative('styled-components.native.js');
    nativeESM = readNative('styled-components.native.esm.js');
  });

  it('does not contain unguarded document or window references', () => {
    // RN/Hermes fails at module evaluation time on bare `document.` or
    // `window.` access. `typeof window` guards are fine.
    // The regex excludes `.window.` and `.document.` (property accesses like
    // `event.window.width` from Dimensions `change` callbacks, which are
    // NOT references to the global `window`/`document`).
    const unguardedDocument = /(^|[^.\w])document\./g;
    const unguardedWindow = /(^|[^.\w])window\./g;
    const files: Array<[string, string]> = [
      ['styled-components.native.js', nativeCJS],
      ['styled-components.native.esm.js', nativeESM],
      ['core.native.js', readNative('core.native.js')],
      ['core.native.esm.js', readNative('core.native.esm.js')],
    ];
    const featuresDir = path.join(nativeDistDir, 'features');
    for (const entry of fs.readdirSync(featuresDir)) {
      if (entry.endsWith('.native.js') || entry.endsWith('.native.esm.js')) {
        files.push([`features/${entry}`, readNative(path.join('features', entry))]);
      }
    }
    const chunksDir = path.join(nativeDistDir, 'chunks');
    if (fs.existsSync(chunksDir)) {
      for (const entry of fs.readdirSync(chunksDir)) {
        if (entry.endsWith('.native.js') || entry.endsWith('.native.esm.js')) {
          files.push([`chunks/${entry}`, readNative(path.join('chunks', entry))]);
        }
      }
    }
    for (const [name, content] of files) {
      expect({ file: name, matches: content.match(unguardedDocument) || [] }).toEqual({
        file: name,
        matches: [],
      });
      expect({ file: name, matches: content.match(unguardedWindow) || [] }).toEqual({
        file: name,
        matches: [],
      });
    }
  });

  it('exports createTheme via the native-only path (no DOM/GlobalStyle import)', () => {
    // The native entry delegates to `./core.native.js`, which imports from
    // `createTheme.native.ts` and emits sentinel leaves resolved by the
    // runtime resolver layer; no `document.*` calls, no `createGlobalStyle`
    // transitively.
    const coreCJS = readNative('core.native.js');
    const coreESM = readNative('core.native.esm.js');
    expect(coreCJS).toContain('createTheme');
    expect(coreESM).toContain('createTheme');
    expect(nativeCJS).toContain('./core.native.js');
    expect(nativeESM).toContain('./core.native.esm.js');
  });

  it('eliminates IS_RSC createContext check', () => {
    expect(nativeCJS).not.toContain('typeof React.createContext');
    expect(nativeESM).not.toContain('typeof React.createContext');
  });

  it('does not contain StyleSheetManager (web-only)', () => {
    // StyleSheetManager manages DOM <style> tags;should not
    // be bundled into native. Check for the export, not error strings.
    expect(nativeCJS).not.toMatch(/exports\.StyleSheetManager/);
  });

  it('drops the rn-web $$css styleq transport from the Hermes bundle', () => {
    // The $$css styleq marker lives only in the rn-web bridge, so its
    // absence proves the bridge stays out of the Hermes bundle.
    expect(nativeCJS).not.toContain('$$css');
    expect(nativeESM).not.toContain('$$css');
  });
});

describe('rn-web bridge build', () => {
  let bridgeCJS: string;
  let bridgeESM: string;

  beforeAll(() => {
    bridgeCJS = readNative('styled-components.web.js');
    bridgeESM = readNative('styled-components.web.esm.js');
  });

  it('exists and is meaningfully smaller than the Hermes native core bundle', () => {
    const hermesCoreCJS = readNative('core.native.js');
    expect(bridgeCJS.length).toBeGreaterThan(0);
    expect(bridgeCJS.length).toBeLessThan(hermesCoreCJS.length);
  });

  it('eliminates the native CSS engine (compileNative, native polyfills, color math)', () => {
    // The bridge routes through the web pipeline; the native engine
    // and every polyfill it carries (light-dark, oklch synthesis,
    // viewport-unit collapse, calc, etc.) tree-shakes away. The
    // colorMath OKLab path's distinctive constant is one proof point.
    expect(bridgeCJS).not.toContain('4122214708');
    expect(bridgeESM).not.toContain('4122214708');
    // Animated bridge has no role on the bridge either; CSS animations
    // come through the web pipeline.
    expect(bridgeCJS).not.toContain('createAnimatedComponent');
    expect(bridgeESM).not.toContain('createAnimatedComponent');
  });

  it.each(['styled-components.web.js', 'styled-components.web.esm.js'])(
    '%s bundles no module of the native declaration transform or animation engine',
    file => {
      const { sources }: { sources: string[] } = JSON.parse(readNative(file + '.map'));
      const engineSources = sources.filter(source =>
        /\/src\/native\/(transform|animation)\//.test(source)
      );

      expect(sources.length).toBeGreaterThan(0);
      expect(engineSources).toEqual([]);
    }
  );

  it('keeps the 16-element matrix → matrix3d rewrite for rn-web preprocess', () => {
    // rn-web's preprocess.js emits `matrix(a,b,c,...,p)` for any
    // `transform:[{matrix:[...]}]` regardless of element count, which
    // the browser rejects. The bridge's `rewrite3dMatrices` shim
    // converts 16-element entries to `{ matrix3d: [...] }` before
    // rn-web sees them — the property name must survive minification.
    expect(bridgeCJS).toContain('matrix3d');
    expect(bridgeESM).toContain('matrix3d');
  });

  it('uses the styleq $$css escape hatch to compose classNames with rn-web atomic CSS', () => {
    // The `$$css: true` literal is the bridge's contract with rn-web's
    // styleq. If this string disappears, the bridge no longer reaches
    // the DOM through rn-web's createDOMProps path.
    expect(bridgeCJS).toContain('$$css');
    expect(bridgeESM).toContain('$$css');
  });
});

/**
 * The rn-web bridge rewrites run inside the compiler behind `__NATIVE_WEB__`, which only the
 * bridge bundle sets. Each sentinel is one literal of the rewrites: the var()-with-unit repair and
 * the `align-content` the emitter writes for `vertical-align` (each once in the bridge), the
 * `:disabled` token rewrite (twice: its two spellings), and `read-write`, a key of the pseudo-class
 * map the `:not` wrap reads, which the web bundles must not pull in.
 */
describe('rn-web bridge rewrites', () => {
  const onceInBridge = ['calc(var(', 'align-content'];
  const inBridge = ['aria-disabled=true', 'read-write'];

  it.each([
    ...serverCJSBuilds,
    'styled-components.esm.js',
    'styled-components.browser.cjs.js',
    'styled-components.browser.esm.js',
    'styled-components.js',
    'styled-components.min.js',
  ])('%s carries no sentinel', file => {
    const bundle = read(file);

    for (const sentinel of [...onceInBridge, ...inBridge]) {
      expect(bundle).not.toContain(sentinel);
    }
  });

  it.each(['styled-components.web.js', 'styled-components.web.esm.js'])(
    '%s carries each sentinel',
    file => {
      const bundle = readNative(file);

      for (const sentinel of onceInBridge) {
        expect(bundle.split(sentinel)).toHaveLength(2);
      }
      for (const sentinel of inBridge) {
        expect(bundle).toContain(sentinel);
      }
    }
  );
});

describe('Hermes native build keeps the Animated-bridge adapter', () => {
  let nativeCJS: string;
  let nativeESM: string;

  beforeAll(() => {
    nativeCJS = readNative('styled-components.native.js');
    nativeESM = readNative('styled-components.native.esm.js');
  });

  it('lazy-loads animations instead of inlining createAnimatedComponent into the root entry', () => {
    expect(nativeCJS).not.toContain('createAnimatedComponent');
    expect(nativeESM).not.toContain('createAnimatedComponent');
    expect(nativeCJS).toContain('./features/animations.native.js');
    expect(nativeESM).toContain('./features/animations.native.js');
  });

  it('keeps the animation and reanimated adapters in their standalone bundles', () => {
    const readWithChunks = (entry: string) => {
      const code = readNative(entry);
      const chunks = [...code.matchAll(/\.\.\/chunks\/[^"']+/g)].map(m =>
        readNative(m[0].slice(3))
      );
      return [code, ...chunks].join('\n');
    };
    expect(readWithChunks('features/animations.native.js')).toContain('createAnimatedComponent');
    expect(readWithChunks('features/animations.native.esm.js')).toContain(
      'createAnimatedComponent'
    );
    expect(readNative('core.native.js')).not.toContain('createAnimatedComponent');
    expect(readNative('core.native.esm.js')).not.toContain('createAnimatedComponent');
    expect(readNative('reanimated.native.js')).toContain('createAnimatedComponent');
    expect(readNative('reanimated.native.esm.js')).toContain('createAnimatedComponent');
    expect(readNative('reanimated.native.js')).toContain('reanimated');
    expect(readNative('reanimated.native.esm.js')).toContain('reanimated');
    for (const ext of ['.js', '.web.js', '.web.esm.js']) {
      const stub = readNative(`reanimated${ext}`);
      expect(stub.length).toBeGreaterThan(0);
      expect(stub.length).toBeLessThan(64);
      expect(stub).not.toContain('reanimated');
      expect(stub).not.toContain('createAnimatedComponent');
    }
  });
});

describe('native subpath platform-extension entries', () => {
  // Metro applies a package.json `browser` object-map on every platform, so the
  // old map silently routed the rn-web bridge onto iOS/Android. The fix ships
  // the engines as platform-extension files (`.native.js` Hermes, `.web.js` +
  // `.js` fallback bridge) with an extensionless `main` and no `browser` map, so
  // Metro resolves the engine per platform at the file layer. These lock that
  // file layout and the package.json shape that drives it.
  const nativePkg = JSON.parse(
    fs.readFileSync(path.resolve(nativeDistDir, '../package.json'), 'utf8')
  );

  it('main is extensionless so Metro applies platform extensions', () => {
    // `.native.js` / `.web.js` / `.js` only resolve per-platform when the field
    // value carries no extension of its own.
    expect(nativePkg.main).toBe('./dist/styled-components');
  });

  it('ships no browser object-map (the bug source)', () => {
    expect(nativePkg.browser).toBeUndefined();
  });

  it('module points at the rn-web bridge ESM for tree-shaking web bundlers', () => {
    expect(nativePkg.module).toBe('./dist/styled-components.web.esm.js');
  });

  it('the .native.js entry is the Hermes engine dispatcher, not the bridge', () => {
    const nativeJS = readNative('styled-components.native.js');
    expect(nativeJS).toContain('./core.native.js');
    expect(nativeJS).toContain('./features/animations.native.js');
    expect(nativeJS).not.toContain('$$css');
  });

  it('the .web.js and .js entries are the rn-web bridge', () => {
    // A web-side fallback must never land on the Hermes engine; `.web.js` carries
    // the styleq `$$css` escape hatch and drops the native Animated bridge, and
    // `.js` is a 1-line CJS shim re-exporting `.web.js`.
    const webJS = readNative('styled-components.web.js');
    const fallbackJS = readNative('styled-components.js');
    expect(webJS).toContain('$$css');
    expect(webJS).not.toContain('createAnimatedComponent');
    expect(fallbackJS).toBe("module.exports = require('./styled-components.web.js');\n");
    expect(fs.existsSync(path.join(nativeDistDir, 'styled-components.js.map'))).toBe(false);
  });

  it('every native subpath package.json resolves main/module/types to real files', () => {
    // A subpath redirector pointing at a renamed dist file silently breaks the
    // import. Renaming the bridge outputs without updating this is exactly how
    // `styled-components/native/web-bridge` broke. Lock the native engine, the
    // rn-web bridge, and reanimated subpaths together.
    const nativeRoot = path.resolve(nativeDistDir, '..');
    // The native subpath `main` is the extensionless platform-extension base, so
    // accept `<base>.js` for a target with no extension of its own.
    const resolvesToFile = (p: string) =>
      fs.existsSync(p) || (path.extname(p) === '' && fs.existsSync(`${p}.js`));
    for (const rel of [
      'package.json',
      'core/package.json',
      'web-bridge/package.json',
      'reanimated/package.json',
      'features/package.json',
      'features/anchor/package.json',
      'features/animations/package.json',
      'features/color-math/package.json',
      'features/grid/package.json',
      'features/paint/package.json',
      'features/scroll/package.json',
    ]) {
      const pkgPath = path.join(nativeRoot, rel);
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const pkgDir = path.dirname(pkgPath);
      if (
        rel.startsWith('features/') ||
        rel === 'core/package.json' ||
        rel === 'reanimated/package.json'
      ) {
        expect(pkg.browser).toBeUndefined();
        expect(path.extname(pkg.main)).toBe('');
        expect(pkg.module.endsWith('.web.esm.js')).toBe(true);
      }
      for (const field of ['main', 'module', 'types'] as const) {
        if (!pkg[field]) continue;
        const target = path.resolve(pkgDir, pkg[field]);
        expect(`${rel} ${field}=${pkg[field]} resolves=${resolvesToFile(target)}`).toBe(
          `${rel} ${field}=${pkg[field]} resolves=true`
        );
      }
    }
  });

  it('ships tiny web no-op stubs for every feature pack', () => {
    for (const name of ['index', 'anchor', 'animations', 'color-math', 'grid', 'paint', 'scroll']) {
      for (const ext of ['.js', '.web.js', '.web.esm.js']) {
        const stub = readNative(`features/${name}${ext}`);
        expect(stub.length).toBeGreaterThan(0);
        expect(stub.length).toBeLessThan(1024);
        expect(stub).not.toContain('createAnimatedComponent');
        expect(stub).not.toContain('4122214708');
      }
    }
  });
});

/**
 * `styled-components/server-styles` is a client-component module: a server component host
 * imports it by name, so the server build keeps it external, and no other build ever
 * reaches it.
 */
describe('server component shim', () => {
  const shimFiles = ['server-styles.cjs.js', 'server-styles.esm.js'];
  const shimName = 'styled-components/server-styles';
  const shimPackageDir = path.resolve(distDir, '../server-styles');

  it.each(shimFiles)('%s starts with the client directive', file => {
    expect(read(file).split('\n')[0]).toBe("'use client';");
  });

  it('is imported by name from the server build only', () => {
    for (const file of serverCJSBuilds) {
      expect(read(file)).toContain(shimName);
    }
    expect(read('styled-components.esm.js')).toContain(shimName);
  });

  it.each([
    'styled-components.browser.cjs.js',
    'styled-components.browser.esm.js',
    'styled-components.js',
    'styled-components.min.js',
    'plugins.cjs.js',
    'plugins.esm.js',
  ])('%s never reaches the shim', file => {
    expect(read(file)).not.toContain(shimName);
  });

  it.each(jsFiles(nativeDistDir))('native/%s never reaches the shim', file => {
    expect(readNative(file)).not.toContain(shimName);
  });

  it.each(['styled-components.js', 'styled-components.min.js'])(
    '%s carries neither server component element',
    file => {
      const standalone = read(file);

      expect(standalone).not.toContain('ScStyle');
      expect(standalone).not.toContain('ScGlobalStyle');
    }
  );

  it('declares no internal element in the shim declaration', () => {
    const declaration = read('server-styles.d.ts');

    expect(declaration).not.toContain('ScStyle');
    expect(declaration).not.toContain('ScGlobalStyle');
  });

  it('subpath package.json resolves main/module/types to real files', () => {
    const shimPackage = JSON.parse(
      fs.readFileSync(path.join(shimPackageDir, 'package.json'), 'utf8')
    );

    for (const field of ['main', 'module', 'types'] as const) {
      const target = path.resolve(shimPackageDir, shimPackage[field]);

      expect(`${field}=${shimPackage[field]} resolves=${fs.existsSync(target)}`).toBe(
        `${field}=${shimPackage[field]} resolves=true`
      );
    }
  });
});

describe('plugins tree-shaking', () => {
  it('is available in the plugins subpath bundles for downstream tree-shaking', () => {
    // First-party plugins live in the dedicated `styled-components/plugins`
    // subpath, so they should be present in those bundles and only those.
    const pluginsESM = read('plugins.esm.js');
    const pluginsCJS = read('plugins.cjs.js');
    expect(pluginsESM).toContain('prefixPlugin');
    expect(pluginsCJS).toContain('prefixPlugin');
    expect(pluginsESM).toContain('rtlPlugin');
    expect(pluginsCJS).toContain('rtlPlugin');
  });

  it('is eliminated by webpack when unused', async () => {
    const { bundle } = await buildConsumerBundle({
      distDir,
      entrySource: `import styled from '${distDir}/styled-components.browser.esm.js';\nconsole.log(styled.div);\n`,
    });

    expect(bundle).not.toContain('prefixPlugin');
    expect(bundle).not.toContain(':-moz-read-only');
    expect(bundle).not.toContain('backdrop-filter');

    // Sanity: core styled-components code IS present
    expect(bundle.length).toBeGreaterThan(1000);
  }, 30000);
});

describe('per-plugin DCE from plugins subpath', () => {
  // Unique needles that survive minification. Exercise the hooks so terser
  // cannot constant-fold `.name` and drop the plugin body.
  const PREFIX_NEEDLE = ':-moz-read-only';
  const PREFIX_NEEDLE_B = 'backdrop-filter';
  const RTL_NEEDLE = 'border-top-left-radius';

  async function webpackBundle(entrySource: string): Promise<string> {
    const { bundle } = await buildConsumerBundle({ distDir, entrySource });

    return bundle;
  }

  it('keeps rtlPlugin and drops prefix when only rtl is imported', async () => {
    const bundle = await webpackBundle(
      [
        `import { rtlPlugin } from '${distDir}/plugins.esm.js';`,
        `console.log(rtlPlugin.name, rtlPlugin.decl && rtlPlugin.decl('padding-left','1px'));`,
      ].join('\n')
    );
    expect(bundle).toContain(RTL_NEEDLE);
    expect(bundle).not.toContain(PREFIX_NEEDLE);
    expect(bundle).not.toContain(PREFIX_NEEDLE_B);
  }, 30000);

  it('keeps prefixPlugin and drops rtl when only prefix is imported', async () => {
    const bundle = await webpackBundle(
      [
        `import { prefixPlugin } from '${distDir}/plugins.esm.js';`,
        `console.log(prefixPlugin.name, prefixPlugin.decl && prefixPlugin.decl('backdrop-filter','blur(1px)'), prefixPlugin.rw && prefixPlugin.rw('a:read-only'));`,
      ].join('\n')
    );
    expect(bundle).toContain(PREFIX_NEEDLE);
    expect(bundle).toContain(PREFIX_NEEDLE_B);
    expect(bundle).not.toContain(RTL_NEEDLE);
  }, 30000);
});

/**
 * The namespace placement code (`utils/namespace.ts`) is reachable only through a configured
 * compiler, which only `StyleSheetManager` builds. The needles are single regex literals in
 * source, so a minifier cannot rename or split them.
 */
describe('namespace tree-shaking', () => {
  const ROOT_ITEM_NEEDLE = '::view-transition';
  const PSEUDO_ELEMENT_NEEDLE = 'first-letter';

  it('is eliminated by webpack from a bundle that never imports StyleSheetManager', async () => {
    const { bundle } = await getDefaultConsumerBundle();

    expect(bundle).not.toContain(ROOT_ITEM_NEEDLE);
    expect(bundle).not.toContain(PSEUDO_ELEMENT_NEEDLE);
    // Control: the bundle still compiles styles.
    expect(bundle).toContain('sc-');
  }, 30000);

  it('is kept by webpack in a bundle that renders StyleSheetManager with a namespace', async () => {
    const { bundle } = await buildConsumerBundle({
      distDir,
      entrySource: [
        `import React from 'react';`,
        `import { StyleSheetManager } from '${distDir}/styled-components.browser.esm.js';`,
        `console.log(React.createElement(StyleSheetManager, { namespace: '#app' }));`,
      ].join('\n'),
    });

    expect(bundle).toContain(ROOT_ITEM_NEEDLE);
    expect(bundle).toContain(PSEUDO_ELEMENT_NEEDLE);
  }, 30000);
});

/**
 * Streaming SSR flush bookkeeping (`sheet/serverOrder.ts`), sheet reconstruction
 * (`sheet/reconstructSheet.ts`), `ServerStyleSheet` (`models/ServerStyleSheet.tsx`),
 * and the server-component style elements (`models/ScStyle.ts`) are reachable only
 * through their dedicated entry points. Composing the webpack and Rollup sourcemaps
 * verifies their exact mapped bytes survive only when those entry points are imported.
 */
describe('sheet streaming and reconstruction tree-shaking', () => {
  const { SourceMapConsumer } = require('source-map');
  const createEsmMap = () =>
    new SourceMapConsumer(
      JSON.parse(
        fs.readFileSync(path.join(distDir, 'styled-components.browser.esm.js.map'), 'utf8')
      )
    );
  let esmMap: ReturnType<typeof createEsmMap> | undefined;
  const getEsmMap = () => {
    esmMap ??= createEsmMap();
    return esmMap;
  };

  const mappedSources = async (entrySource?: string): Promise<Set<string>> => {
    const { map } =
      entrySource === undefined
        ? await getDefaultConsumerBundle()
        : await buildConsumerBundle({ distDir, entrySource, sourceMap: true });
    const bundleMap = new SourceMapConsumer(JSON.parse(map));
    const browserMap = getEsmMap();
    const sources = new Set<string>();

    bundleMap.eachMapping(
      (mapping: { originalColumn: number; originalLine: number; source: string | null }) => {
        if (!mapping.source || !mapping.source.includes('styled-components.browser.esm.js')) return;
        const orig = browserMap.originalPositionFor({
          column: mapping.originalColumn,
          line: mapping.originalLine,
        });
        if (orig.source) sources.add(orig.source.replace(/^.*\/src\//, 'src/'));
      }
    );

    return sources;
  };

  it('drops serverOrder.ts, reconstructSheet.ts, ScStyle.ts, and ServerStyleSheet.tsx from a default consumer bundle', async () => {
    const sources = await mappedSources();

    expect(sources.has('src/sheet/Order.ts')).toBe(true);
    expect(sources.has('src/sheet/serverOrder.ts')).toBe(false);
    expect(sources.has('src/sheet/reconstructSheet.ts')).toBe(false);
    expect(sources.has('src/models/ScStyle.ts')).toBe(false);
    expect(sources.has('src/models/ServerStyleSheet.tsx')).toBe(false);
  }, 30000);

  it('drops serverOrder.ts and retains reconstructSheet.ts and ServerStyleSheet.tsx when ServerStyleSheet and StyleSheetManager are imported', async () => {
    const sources = await mappedSources(
      [
        `import React from 'react';`,
        `import { ServerStyleSheet, StyleSheetManager } from '${distDir}/styled-components.browser.esm.js';`,
        `const sheet = new ServerStyleSheet();`,
        `console.log(sheet, React.createElement(StyleSheetManager, { nonce: 'abc' }));`,
      ].join('\n')
    );

    expect(sources.has('src/sheet/serverOrder.ts')).toBe(false);
    expect(sources.has('src/sheet/reconstructSheet.ts')).toBe(true);
    expect(sources.has('src/models/ServerStyleSheet.tsx')).toBe(true);
  }, 30000);

  it('retains ScStyle.ts when ScStyle and ScGlobalStyle are imported', async () => {
    const sources = await mappedSources(
      [
        `import React from 'react';`,
        `import { ScGlobalStyle, ScStyle } from '${distDir}/styled-components.browser.esm.js';`,
        `console.log(React.createElement(ScStyle, { chain: [], keyframes: [], outers: [] }), React.createElement(ScGlobalStyle, { id: 'g', keyframes: [], rules: [], seq: 1 }));`,
      ].join('\n')
    );

    expect(sources.has('src/models/ScStyle.ts')).toBe(true);
  }, 30000);
});

/**
 * A package the consumer never lists resolves only when the install hoists it;
 * strict layouts (pnpm without hoisting, Yarn PnP) throw at runtime. Every
 * built JavaScript file may therefore reach only Node built-ins and packages
 * the library declares as dependencies or peers.
 */
describe('built bundles reach only declared packages', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')
  ) as { dependencies?: object; peerDependencies?: object };
  const allowed = new Set([
    ...Object.keys(pkg.dependencies ?? {}),
    ...Object.keys(pkg.peerDependencies ?? {}),
    ...builtinModules,
  ]);
  /** The package's own name, which only the server build and the server component shim reach (the shim's `export ... from 'styled-components'`, the server build's import of `styled-components/server-styles`). */
  const ownName = 'styled-components';
  const mayReachOwnName = new Set([
    'server-styles.cjs.js',
    'server-styles.esm.js',
    ...serverCJSBuilds,
    'styled-components.esm.js',
  ]);
  const bareSpecifier =
    /\brequire\(["']([^"'./][^"']*)["']\)|(?:^|[;}])(?:import|export)\b[^;]*?\bfrom\s*["']([^"'./][^"']*)["']|(?:^|[;}])import\s*["']([^"'./][^"']*)["']/gm;
  const packageName = (id: string) =>
    id
      .replace(/^node:/, '')
      .split('/', id.startsWith('@') ? 2 : 1)
      .join('/');
  const reached = (source: string) =>
    new Set([...source.matchAll(bareSpecifier)].map(m => packageName(m[1] ?? m[2] ?? m[3])));

  /** Packages each entry must reach, proving the scan sees the bundle's imports. */
  const mustReach: Record<string, string[]> = {
    'plugins.cjs.js': [],
    'plugins.esm.js': [],
    'server-styles.cjs.js': [ownName],
    'server-styles.esm.js': [ownName],
    'styled-components.cjs.js': [],
    'styled-components.development.cjs.js': ['react', ownName],
    'styled-components.production.cjs.js': ['react', ownName],
    'styled-components.esm.js': ['react', ownName],
    'native/core.js': [],
    'native/core.web.js': [],
    'native/core.web.esm.js': [],
    'native/features/anchor.js': [],
    'native/features/anchor.native.esm.js': ['react'],
    'native/features/anchor.native.js': ['react'],
    'native/features/anchor.web.esm.js': [],
    'native/features/anchor.web.js': [],
    'native/features/animations.js': [],
    'native/features/animations.native.esm.js': ['react'],
    'native/features/animations.native.js': ['react'],
    'native/features/animations.web.esm.js': [],
    'native/features/animations.web.js': [],
    'native/features/color-math.js': [],
    'native/features/color-math.native.esm.js': [],
    'native/features/color-math.native.js': [],
    'native/features/color-math.web.esm.js': [],
    'native/features/color-math.web.js': [],
    'native/features/grid.js': [],
    'native/features/grid.native.esm.js': [],
    'native/features/grid.native.js': [],
    'native/features/grid.web.esm.js': [],
    'native/features/grid.web.js': [],
    'native/features/index.js': [],
    'native/features/index.native.esm.js': ['react'],
    'native/features/index.native.js': ['react'],
    'native/features/index.web.esm.js': [],
    'native/features/index.web.js': [],
    'native/features/paint.js': [],
    'native/features/paint.native.esm.js': ['react'],
    'native/features/paint.native.js': ['react'],
    'native/features/paint.web.esm.js': [],
    'native/features/paint.web.js': [],
    'native/features/scroll.js': [],
    'native/features/scroll.native.esm.js': [],
    'native/features/scroll.native.js': [],
    'native/features/scroll.web.esm.js': [],
    'native/features/scroll.web.js': [],
    'native/reanimated.js': [],
    'native/reanimated.native.esm.js': ['react', 'react-native-reanimated'],
    'native/reanimated.native.js': ['react', 'react-native-reanimated'],
    'native/reanimated.web.esm.js': [],
    'native/reanimated.web.js': [],
    'native/styled-components.js': [],
    'native/styled-components.native.esm.js': [],
    'native/styled-components.native.js': [],
    'native/styled-components.web.esm.js': ['react', 'react-native', 'react-native-web'],
    'native/styled-components.web.js': ['react', 'react-native', 'react-native-web'],
  };
  const bundles = [
    ...jsFiles(distDir).map(file => ({ file, source: () => read(file) })),
    ...jsFiles(nativeDistDir).map(file => ({
      file: `native/${file}`,
      source: () => readNative(file),
    })),
  ];

  it.each(bundles)('$file', ({ file, source }) => {
    const used = reached(source());
    const undeclared = [...used].filter(
      name => !allowed.has(name) && !(name === ownName && mayReachOwnName.has(file))
    );

    const expected = file.startsWith('native/chunks/') ? [] : (mustReach[file] ?? ['react']);
    expect(undeclared).toEqual([]);
    expect([...used]).toEqual(expect.arrayContaining(expected));
  });
});

describe('bundle size', () => {
  // Ceilings sit just above the current figures so any regression trips here.
  // `pnpm --filter styled-components test:build` prints each live number.
  // v7 release targets to ratchet toward: standalone 12.0kB, webpack 10.5kB.
  // A prerelease stamps a much longer version than a PR build, so each ceiling measures
  // with a fixed-length version: a PR that passes here also passes when it publishes.
  it('standalone minified bundle stays under its gzip ceiling', () => {
    const zlib = require('zlib');
    const minified = read('styled-components.min.js');
    const gzipped = zlib.gzipSync(minified.replaceAll(version, '0.0.0'));
    const sizeKB = gzipped.length / 1024;

    console.log(`  styled-components.min.js: ${sizeKB.toFixed(2)}kB gzip`);

    expect(minified).toContain(version);
    // Dev-only warning dedupe must not leave a top-level globalThis side effect in prod bundles.
    expect(minified).not.toContain('warnOnce');

    // Carries every export, so this is the widest surface: the in-house parser,
    // arity-2 attrs tracing with its runtime fallback, and the server entry
    // points a consumer bundle would shake away. Holds the security fix that keeps
    // malformed CSS inside its statement, `createGlobalStyle` interpolations in render,
    // at-rules whose bodies are declaration blocks (`@view-transition`, `@page` margin boxes),
    // the automatic `view-transition-class` and chain-wide `container-name`, a namespace
    // joined onto root-anchored selectors, `keyframes` reading fragments and style objects the
    // way a styled template does, and the sheet's cascade order (wrappers after what they wrap,
    // tiers, cycle refusal).
    expect(sizeKB).toBeLessThan(17.25);
  });
  it('production bundle size with real bundler tree-shaking', async () => {
    const zlib = require('zlib');

    const { bundle } = await getDefaultConsumerBundle();
    const gzipped = zlib.gzipSync(bundle.replaceAll(version, '0.0.0'));
    const sizeKB = gzipped.length / 1024;

    console.log(`  production bundle (webpack): ${sizeKB.toFixed(2)}kB gzip`);

    expect(bundle).toContain(version);

    // Verify unused exports are tree-shaken (`ServerStyleSheet`, `ScStyle`, and
    // `ScGlobalStyle` are verified through composed sourcemaps in the suite above,
    // since minified identifiers disappear whether retained or dropped).
    expect(bundle).not.toContain('WithTheme');
    expect(bundle).not.toContain('isStyledComponent');
    // Dev-only warning dedupe must not leave a top-level globalThis side effect in prod bundles.
    expect(bundle).not.toContain('warnOnce');
    // Sheet serialization (`outputSheet`) is gated to `__SERVER__ || __DEV__` and dropped from prod browser bundles.
    expect(bundle).not.toContain('{content:"');
    // Plugins live on the `styled-components/plugins` subpath;no plugin
    // module code should leak into a main-entry import.
    expect(bundle).not.toContain('border-top-left-radius');
    expect(bundle).not.toContain('styled-components/plugins/rtl');

    // `styled.div` is synthesized on first access, so the element table does
    // not ship. A few camelCase SVG names remain in the shorthand shape
    // test; assert names that exist only in the dropped table.
    expect(bundle).not.toContain('blockquote');
    expect(bundle).not.toContain('feConvolveMatrix');
    expect(bundle).not.toContain('optgroup');
    // Control for the tag-name checks above: a string that IS present, proving
    // the probe reads a bundle it can actually match against.
    expect(bundle).toContain('sc-');

    // The in-house parser (Source, zero-AST push-grammar emit, fragment splicing,
    // interpolation-sentinel gating) is reachable from any styled call, so it
    // dominates what survives here and cannot shake away. The ceiling includes
    // the global-style instance registry shared across colliding ids.
    // v6.7.0 for this same entry is 11.67kB gzip. Holds the security fix that keeps
    // malformed CSS inside its statement, `createGlobalStyle` interpolations in render,
    // at-rules whose bodies are declaration blocks (`@view-transition`, `@page` margin boxes),
    // the automatic `view-transition-class` and chain-wide `container-name`, `keyframes`
    // reading fragments and style objects the way a styled template does, and the sheet's
    // cascade order, which every client sheet runs.
    expect(sizeKB).toBeLessThan(15.1);
  }, 30000);
});

/**
 * SES lockdown freezes every intrinsic, so `Object.prototype.toString` is
 * non-writable and a strict-mode `fn.toString = ...` throws. The check runs in
 * a child process because freezing the prototypes inside the Jest worker would
 * break the worker. The freeze runs before the bundles load, as lockdown does,
 * so module evaluation (the browser bundle's default sheet) runs frozen too.
 */
describe('built bundles under frozen intrinsics', () => {
  it('define keyframes, ServerStyleSheet, and styled components without assigning toString', () => {
    const { spawnSync } = require('child_process');
    const browserBundle = path.join(distDir, 'styled-components.browser.cjs.js');
    const serverBundle = path.join(distDir, 'styled-components.cjs.js');
    const script = `
      Object.freeze(Object.prototype);
      Object.freeze(Function.prototype);

      const browser = require(${JSON.stringify(browserBundle)});
      const server = require(${JSON.stringify(serverBundle)});

      const attempt = fn => {
        try {
          return { ok: fn() };
        } catch (error) {
          return { error: String(error && error.message) };
        }
      };
      const outcome = {};

      for (const [name, bundle] of [['browser', browser], ['server', server]]) {
        const fade = attempt(() => bundle.keyframes\`from{opacity:1}to{opacity:0}\`);

        outcome[name + ' keyframes'] = fade.error ? fade : { ok: typeof fade.ok.name === 'string' };
        // A keyframes object refuses string interpolation; the refusal proves the guard was installed.
        const refusal = fade.error ? fade : attempt(() => String(fade.ok));

        outcome[name + ' keyframes toString guard'] = refusal.error
          ? { error: refusal.error.split(String(fade.ok && fade.ok.name)).join('NAME') }
          : refusal;
        outcome[name + ' styled.div'] = attempt(
          () => typeof bundle.default.div\`color:red;\` === 'object'
        );
      }

      // An empty sheet emits no tags only when the sheet's toString runs;
      // Object's would yield "[object Object]".
      outcome['server ServerStyleSheet'] = attempt(
        () => new server.ServerStyleSheet().getStyleTags() === ''
      );

      console.log(JSON.stringify(outcome));
    `;

    // A development NODE_ENV makes the CJS bundles throw error 12's full text.
    const result = spawnSync(process.execPath, ['-e', script], {
      encoding: 'utf8',
      env: { ...process.env, NODE_ENV: 'development' },
    });

    // Error 12 is the keyframes toString guard.
    const keyframesGuard = { error: errorMap[12].trim().replace('%s', 'NAME') };

    expect({ status: result.status, stderr: result.stderr, stdout: result.stdout }).toEqual({
      status: 0,
      stderr: '',
      stdout:
        JSON.stringify({
          'browser keyframes': { ok: true },
          'browser keyframes toString guard': keyframesGuard,
          'browser styled.div': { ok: true },
          'server keyframes': { ok: true },
          'server keyframes toString guard': keyframesGuard,
          'server styled.div': { ok: true },
          'server ServerStyleSheet': { ok: true },
        }) + '\n',
    });
  });
});

describe('ESM tree-shakeability', () => {
  it('browser ESM uses named exports', () => {
    const browserESM = read('styled-components.browser.esm.js');
    expect(browserESM).toMatch(/export\s*\{/);
  });

  it('server ESM uses named exports', () => {
    const serverESM = read('styled-components.esm.js');
    expect(serverESM).toMatch(/export\s*\{/);
  });

  it('package.json declares sideEffects: false', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8'));
    expect(pkg.sideEffects).toBe(false);
  });

  it('package.json has browser field for build-specific resolution', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8'));
    expect(pkg.browser).toBeDefined();
    expect(pkg.browser['./dist/styled-components.cjs.js']).toBe(
      './dist/styled-components.browser.cjs.js'
    );
    expect(pkg.browser['./dist/styled-components.esm.js']).toBe(
      './dist/styled-components.browser.esm.js'
    );
  });

  it('supports a default import from native Node ESM', () => {
    const os = require('os');
    const { spawnSync } = require('child_process');
    const pkgDir = path.resolve(__dirname, '../..');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-node-esm-'));

    try {
      fs.mkdirSync(path.join(tmpDir, 'node_modules'), { recursive: true });
      fs.symlinkSync(pkgDir, path.join(tmpDir, 'node_modules', 'styled-components'), 'dir');

      const script = [
        "import styled, { css } from 'styled-components';",
        "if (typeof styled !== 'function') throw new Error(`default export was ${typeof styled}`);",
        "if (typeof styled.h1 !== 'function') throw new Error('styled.h1 is unavailable');",
        "if (styled.default !== styled) throw new Error('styled.default does not point at styled');",
        "if (typeof css !== 'function') throw new Error('named css export is unavailable');",
        "console.log('ok');",
      ].join('\n');

      const result = spawnSync(process.execPath, ['--input-type=module', '--eval', script], {
        cwd: tmpDir,
        encoding: 'utf8',
      });

      expect({ status: result.status, stdout: result.stdout, stderr: result.stderr }).toEqual({
        status: 0,
        stdout: 'ok\n',
        stderr: '',
      });
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});

/**
 * `files` includes `native`, and the workspace install puts the native
 * package's dependencies in `native/node_modules`, which would otherwise ship
 * to every consumer. The listing is a dry run, so nothing is written.
 */
describe('published package contents', () => {
  const { execFileSync } = require('child_process');
  const packageDir = path.resolve(__dirname, '../..');
  let packed: string[];

  beforeAll(() => {
    const listing: { files: { path: string }[] }[] = JSON.parse(
      execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
        cwd: packageDir,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
      })
    );
    packed = listing[0].files.map(file => file.path);
  });

  it('packs no node_modules path', () => {
    expect(packed.filter(file => file.includes('node_modules/'))).toEqual([]);
  });

  it('packs no repo-only test helpers', () => {
    expect(packed.filter(file => file.startsWith('test-utils/'))).toEqual([]);
  });

  it('packs the server component shim and its subpath redirector', () => {
    expect(packed).toEqual(
      expect.arrayContaining([
        'dist/server-styles.cjs.js',
        'dist/server-styles.d.ts',
        'dist/server-styles.esm.js',
        'server-styles/package.json',
      ])
    );
  });

  it('packs no shim declaration in the native package', () => {
    expect(
      packed.filter(file => file.startsWith('native/') && file.includes('server-styles'))
    ).toEqual([]);
  });

  it('still packs the native entry points', () => {
    expect(packed).toEqual(
      expect.arrayContaining([
        'native/package.json',
        'native/dist/styled-components.native.js',
        'native/reanimated/package.json',
        'native/web-bridge/package.json',
      ])
    );
  });

  it('declares optional @types peers for every untyped external package imported by published .d.ts files', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(packageDir, 'package.json'), 'utf8'));
    const dtsFiles = packed.filter(file => file.startsWith('dist/') && file.endsWith('.d.ts'));
    expect(dtsFiles.length).toBeGreaterThan(0);

    const externalPackages = new Set<string>();
    const expectedTypesPeers = new Set<string>();

    for (const rel of dtsFiles) {
      const content = fs.readFileSync(path.join(packageDir, rel), 'utf8');
      for (const match of content.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
        const spec = match[1];
        if (spec.startsWith('.') || spec === pkg.name || spec.startsWith(`${pkg.name}/`)) continue;
        const name = spec.startsWith('@') ? spec.split('/', 2).join('/') : spec.split('/', 1)[0];
        externalPackages.add(name);
      }
      for (const match of content.matchAll(/\/\/\/\s*<reference\s+types=['"]([^'"]+)['"]/g)) {
        expectedTypesPeers.add(`@types/${match[1]}`);
      }
    }

    for (const name of externalPackages) {
      const depPkgPath = require.resolve(`${name}/package.json`, { paths: [packageDir] });
      const depPkg = JSON.parse(fs.readFileSync(depPkgPath, 'utf8'));
      const hasBundledTypes = Boolean(
        depPkg.types ||
          depPkg.typings ||
          depPkg.exports?.['.']?.types ||
          fs.existsSync(path.join(path.dirname(depPkgPath), 'index.d.ts'))
      );
      if (!hasBundledTypes) {
        expectedTypesPeers.add(
          name.startsWith('@') ? `@types/${name.slice(1).replace('/', '__')}` : `@types/${name}`
        );
      }
    }

    const expected = [...expectedTypesPeers].sort();
    const declaredTypesPeers = Object.keys(pkg.peerDependencies ?? {})
      .filter(name => name.startsWith('@types/'))
      .sort();

    expect(declaredTypesPeers).toEqual(expected);
    for (const typesName of expected) {
      expect(pkg.peerDependenciesMeta?.[typesName]).toEqual({ optional: true });
    }
  });
});
