import typescript from '@rollup/plugin-typescript';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import commonjs from 'rollup-plugin-commonjs';
import json from 'rollup-plugin-json';
import nodeResolve from 'rollup-plugin-node-resolve';
import replace from 'rollup-plugin-replace';
import sourceMaps from 'rollup-plugin-sourcemaps';
import terser from '@rollup/plugin-terser';
const req = createRequire(import.meta.url);

const pkg = req('./package.json');
const { INTERNAL_PROPERTY_NAMES } = req('./scripts/internalPropertyNames.cjs');

/**
 * NODE_ENV explicit replacement is only needed for standalone packages, as webpack
 * automatically will replace it otherwise in the downstream build.
 */

const cjs = {
  exports: 'named',
  interop: 'auto',
  format: 'cjs',
  sourcemap: true,
};

// Node maps native ESM default imports from CJS to module.exports.
const styledCJSInteropFooter = `
Object.assign(styled, exports);
Object.defineProperty(styled, '__esModule', { value: true });
module.exports = styled;
`;

const esm = {
  format: 'esm',
  interop: 'auto',
  sourcemap: true,
};

const getCJS = override => ({ ...cjs, ...override });
const getESM = override => ({ ...esm, ...override });

/**
 * `__DEV__` for the bundles that leave the decision to the consumer's bundler.
 * The parentheses are load-bearing: substitution is textual, so a bare
 * comparison rebinds under any tighter operator and silently inverts
 * `!__DEV__`.
 */
const DEFERRED_DEV = "(process.env.NODE_ENV !== 'production')";

const defaultTypescriptPlugin = typescript({
  // The build breaks if the tests are included by the typescript plugin.
  // Since un-excluding them in tsconfig.json, we must explicitly exclude them
  // here.
  exclude: ['**/*.test.ts', '**/*.test.tsx', 'dist', 'src/test/types.tsx'],
  outputToFilesystem: true,
  tsconfig: './tsconfig.json',
  compilerOptions: {
    noEmit: false,
    declaration: true,
    declarationMap: false,
    stripInternal: true,
  },
});

const nativeTypescriptPlugin = typescript({
  // The build breaks if the tests are included by the typescript plugin.
  // Since un-excluding them in tsconfig.json, we must explicitly exclude them
  // here. The server component shim is web-only: its tsconfig leaves the shim out of the
  // program (the plugin's own exclude filters transforms, not declaration emit, and web-only
  // sources that import the shim stay in the program, so the subpath maps to the element source).
  exclude: ['**/*.test.ts', '**/*.test.tsx', 'dist', 'src/server-styles.ts', 'src/test/types.tsx'],
  outputToFilesystem: true,
  tsconfig: './tsconfig.native.json',
  compilerOptions: {
    outDir: 'native/dist',
    noEmit: false,
    declaration: false,
  },
});

const basePlugins = [
  sourceMaps(),
  json(),
  nodeResolve(),
  commonjs({
    esmExternals: false,
    ignoreGlobal: true,
  }),
  replace({
    __VERSION__: JSON.stringify(pkg.version),
  }),
  /** @type {import('rollup').Plugin} */
  ({
    name: 'postprocessing',
    // Rollup 2 injects globalThis, which is nice, but doesn't really make sense for Microbundle.
    // Only ESM environments necessitate globalThis, and UMD bundles can't be properly loaded as ESM.
    // So we remove the globalThis check, replacing it with `this||self` to match Rollup 1's output:
    renderChunk(code, chunk, opts) {
      if (opts.format === 'umd') {
        // minified:
        code = code.replace(
          /([a-zA-Z$_]+)="undefined"!=typeof globalThis\?globalThis:(\1\|\|self)/,
          '$2'
        );
        // unminified:
        code = code.replace(
          /(global *= *)typeof +globalThis *!== *['"]undefined['"] *\? *globalThis *: *(global *\|\| *self)/,
          '$1$2'
        );
        return { code, map: null };
      }
    },
  }),
];

/** `preamble` is raw text terser writes before the minified code, so sourcemap columns stay correct. */
const createMinifier = (preamble, { mangleProperties = true } = {}) =>
  terser({
    compress: {
      hoist_funs: true,
      inline: 1,
      keep_infinity: true,
      passes: 2,
      pure_getters: true,
      reduce_funcs: false,
    },
    ...(mangleProperties && {
      mangle: {
        properties: {
          regex: new RegExp(`^(${INTERNAL_PROPERTY_NAMES.join('|')})$`),
        },
      },
    }),
    ecma: 2020,
    format: {
      wrap_func_args: false,
      comments: /^\s*([@#]__[A-Z]+__\s*$|@cc_on)/,
      preserve_annotations: true,
      ...(preamble && { preamble }),
    },
  });

// this should always be last
const minifierPlugin = createMinifier();
const multiChunkMinifierPlugin = createMinifier(undefined, { mangleProperties: false });

const commonPlugins = [defaultTypescriptPlugin, basePlugins];

/** The server component shim; only the server build imports it. */
const SERVER_STYLES_ID = 'styled-components/server-styles';

const configBase = {
  input: './src/index.ts',

  // \0 is rollup convention for generated in memory modules
  external: id => !id.startsWith('\0') && !id.startsWith('.') && !id.startsWith('/'),
  plugins: commonPlugins,

  // A `__DEV__` replaced by a `process.env.NODE_ENV` test leaves dead property reads in bundles
  // that never take the branch; terser reduces each to a bare `process;`, a ReferenceError in a
  // browser whose bundler only replaces NODE_ENV textually. An external import whose binding
  // tree-shakes away would otherwise stay as a bare `import 'x'`.
  treeshake: {
    moduleSideEffects: id => id !== SERVER_STYLES_ID,
    propertyReadSideEffects: false,
    unknownGlobalSideEffects: false,
  },
};

const globals = { react: 'React', 'react-dom': 'ReactDOM' };

const standaloneBaseConfig = {
  ...configBase,
  input: './src/index-standalone.ts',
  output: {
    file: 'dist/styled-components.js',
    format: 'umd',
    globals,
    name: 'styled',
    sourcemap: true,
    exports: 'named',
  },
  external: [...Object.keys(globals), SERVER_STYLES_ID],
  plugins: configBase.plugins.concat(
    replace({
      __SERVER__: JSON.stringify(false),
      __NATIVE__: JSON.stringify(false),
      __NATIVE_WEB__: JSON.stringify(false),
    }),
    replace({
      delimiters: ['', ''],
      "typeof React.createContext === 'undefined'": JSON.stringify(false),
    })
  ),
};

const standaloneConfig = {
  ...standaloneBaseConfig,
  plugins: standaloneBaseConfig.plugins.concat(
    replace({
      __DEV__: JSON.stringify(true),
      'process.env.NODE_ENV': JSON.stringify('development'),
    })
  ),
};

const standaloneProdConfig = {
  ...standaloneBaseConfig,
  output: {
    ...standaloneBaseConfig.output,
    file: 'dist/styled-components.min.js',
  },
  plugins: standaloneBaseConfig.plugins.concat(
    replace({
      __DEV__: JSON.stringify(false),
      'process.env.NODE_ENV': JSON.stringify('production'),
    }),
    minifierPlugin
  ),
};

const serverPlugins = (dev, ...plugins) =>
  configBase.plugins.concat(
    replace({
      __SERVER__: JSON.stringify(true),
      __NATIVE__: JSON.stringify(false),
      __NATIVE_WEB__: JSON.stringify(false),
      __DEV__: dev,
    }),
    ...plugins,
    minifierPlugin
  );

const serverConfig = {
  ...configBase,
  output: getESM({ file: 'dist/styled-components.esm.js' }),
  plugins: serverPlugins(DEFERRED_DEV),
};

/**
 * Node loads the CommonJS `main` without a bundler to replace `process.env.NODE_ENV`, and each
 * `process.env` read is a native lookup. So `main` is a small entry that picks a development or
 * production file once, when it loads; a bundler replaces the test and drops the other file.
 * The server component shim requires this entry while the build it picks is still loading, and
 * keeps the entry's first `exports` object, so the entry copies the build's exports onto it.
 */
const serverCJSEntry = `'use strict';

if (process.env.NODE_ENV === 'production') {
  module.exports = require('./styled-components.production.cjs.js');
} else {
  module.exports = require('./styled-components.development.cjs.js');
}

Object.assign(exports, module.exports);
`;

const serverCJSDevConfig = {
  ...configBase,
  output: getCJS({
    file: 'dist/styled-components.development.cjs.js',
    footer: styledCJSInteropFooter,
  }),
  plugins: serverPlugins(JSON.stringify(true)),
};

const serverCJSProdConfig = {
  ...configBase,
  output: getCJS({
    file: 'dist/styled-components.production.cjs.js',
    footer: styledCJSInteropFooter,
  }),
  plugins: serverPlugins(JSON.stringify(false), {
    name: 'server-cjs-entry',
    generateBundle() {
      this.emitFile({
        type: 'asset',
        fileName: 'styled-components.cjs.js',
        source: serverCJSEntry,
      });
    },
  }),
};

const browserConfig = {
  ...configBase,
  output: [
    getESM({ file: 'dist/styled-components.browser.esm.js' }),
    getCJS({ file: 'dist/styled-components.browser.cjs.js', footer: styledCJSInteropFooter }),
  ],
  plugins: configBase.plugins.concat(
    replace({
      __SERVER__: JSON.stringify(false),
      __NATIVE__: JSON.stringify(false),
      __NATIVE_WEB__: JSON.stringify(false),
      __DEV__: DEFERRED_DEV,
    }),
    replace({
      delimiters: ['', ''],
      "typeof React.createContext === 'undefined'": JSON.stringify(false),
    }),
    minifierPlugin
  ),
};

// Shared between the Hermes-target native bundle and the rn-web variant.
// The replace makes `IS_RSC` (`utils/isRsc.ts`) literal false here: the native modules call
// `React.createContext` at import, so a react-server build cannot load them.
const nativeBasePlugins = [
  nativeTypescriptPlugin,
  ...basePlugins,
  replace({
    delimiters: ['', ''],
    "typeof React.createContext === 'undefined'": JSON.stringify(false),
  }),
];

// The native subpath ships its engine builds as Metro platform-extension
// entries (`.native.js` for Hermes, `.web.js` + a plain `.js` fallback for the
// rn-web bridge) instead of a package.json `browser` object-map. Metro applies
// `browser` on every platform, not just web, so the old map silently routed the
// rn-web bridge onto iOS/Android. Platform extensions resolve at the file layer
// per platform, so Metro picks the Hermes engine natively and the bridge on web
// with no map. `native/package.json` `main` points at the extensionless base.
const NATIVE_FEATURE_REQUIRE_REWRITES = {
  "'./features/anchor'": "'./features/anchor.native.js'",
  "'./features/animations'": "'./features/animations.native.js'",
  "'./features/color-math'": "'./features/color-math.native.js'",
  "'./features/grid'": "'./features/grid.native.js'",
  "'./features/paint'": "'./features/paint.native.js'",
  "'./features/scroll'": "'./features/scroll.native.js'",
};

const NATIVE_EXTERNAL_RELATIVE_IDS = new Set([
  './core',
  './features/anchor',
  './features/animations',
  './features/color-math',
  './features/grid',
  './features/paint',
  './features/scroll',
]);

const nativeConfig = {
  ...configBase,
  input: './src/native/index.ts',
  external: id =>
    NATIVE_EXTERNAL_RELATIVE_IDS.has(id) ||
    (!id.startsWith('\0') && !id.startsWith('.') && !id.startsWith('/')),
  output: [
    getCJS({
      file: 'native/dist/styled-components.native.js',
      interop: 'esModule',
      paths: id => (id === './core' || id.endsWith('/src/native/core') ? './core.native.js' : id),
    }),
    getESM({
      file: 'native/dist/styled-components.native.esm.js',
      paths: id =>
        id === './core' || id.endsWith('/src/native/core') ? './core.native.esm.js' : id,
    }),
  ],
  // Declarations for all native entries are emitted once into `dist/native/` by
  // `defaultTypescriptPlugin`; `nativeTypescriptPlugin` skips declaration emit.
  plugins: [
    nativeTypescriptPlugin,
    sourceMaps(),
    json(),
    nodeResolve(),
    replace({
      delimiters: ['', ''],
      ...NATIVE_FEATURE_REQUIRE_REWRITES,
    }),
    replace({
      __VERSION__: JSON.stringify(pkg.version),
      __SERVER__: JSON.stringify(false),
      __NATIVE__: JSON.stringify(true),
      __NATIVE_WEB__: JSON.stringify(false),
      __DEV__: DEFERRED_DEV,
    }),
    replace({
      delimiters: ['', ''],
      "typeof React.createContext === 'undefined'": JSON.stringify(false),
    }),
    minifierPlugin,
  ],
};

const nativeFeatureExports = {
  anchor: { noop: ['registerAnchor'] },
  animations: { noop: ['registerAnimations', 'setAnimationDebug'] },
  'color-math': { noop: ['registerColorMath'] },
  grid: { noop: ['registerGrid'] },
  index: {
    identity: ['runElementPolyfill'],
    noop: [
      'getAnchorPack',
      'getColorMathPack',
      'getElementPolyfill',
      'getElementPolyfillPack',
      'getGridPack',
      'registerAllFeatures',
      'registerAnchorPack',
      'registerColorMathPack',
      'registerElementPolyfill',
      'registerGridPack',
    ],
  },
  paint: { noop: ['registerPaint'] },
  scroll: { noop: ['registerScroll'] },
};

function buildFeatureWebCJSStub({ identity = [], noop = [] }) {
  const lines = ["'use strict';", 'function noop() {}'];
  if (identity.length > 0) lines.push('function identity(x) { return x; }');
  for (const name of noop) lines.push(`exports.${name} = noop;`);
  for (const name of identity) lines.push(`exports.${name} = identity;`);
  return `${lines.join('\n')}\n`;
}

function buildFeatureWebESMStub({ identity = [], noop = [] }) {
  const lines = [];
  for (const name of noop) lines.push(`export function ${name}() {}`);
  for (const name of identity) lines.push(`export function ${name}(x) { return x; }`);
  return `${lines.join('\n')}\n`;
}

const nativeFeatureNames = Object.keys(nativeFeatureExports);

const nativeSharedInputs = {
  'core.native': './src/native/core.ts',
  ...Object.fromEntries(
    nativeFeatureNames.map(name => [`features/${name}.native`, `./src/native/features/${name}.ts`])
  ),
};

const nativeSharedPlugins = [
  ...nativeBasePlugins,
  replace({
    __SERVER__: JSON.stringify(false),
    __NATIVE__: JSON.stringify(true),
    __NATIVE_WEB__: JSON.stringify(false),
    __DEV__: DEFERRED_DEV,
  }),
  multiChunkMinifierPlugin,
];

const nativeSharedCJSConfig = {
  ...configBase,
  input: nativeSharedInputs,
  output: getCJS({
    dir: 'native/dist',
    entryFileNames: '[name].js',
    chunkFileNames: 'chunks/[name]-[hash].native.js',
  }),
  plugins: [
    ...nativeSharedPlugins,
    {
      name: 'native-shared-web-stubs',
      writeBundle() {
        writeFileSync(
          'native/dist/core.js',
          "module.exports = require('./styled-components.web.js');\n",
          'utf8'
        );
        writeFileSync(
          'native/dist/core.web.js',
          "module.exports = require('./styled-components.web.js');\n",
          'utf8'
        );
        writeFileSync(
          'native/dist/core.web.esm.js',
          "export * from './styled-components.web.esm.js';\nexport { default } from './styled-components.web.esm.js';\n",
          'utf8'
        );
        for (const name of nativeFeatureNames) {
          const spec = nativeFeatureExports[name];
          const cjsStub = buildFeatureWebCJSStub(spec);
          const esmStub = buildFeatureWebESMStub(spec);
          writeFileSync(`native/dist/features/${name}.js`, cjsStub, 'utf8');
          writeFileSync(`native/dist/features/${name}.web.js`, cjsStub, 'utf8');
          writeFileSync(`native/dist/features/${name}.web.esm.js`, esmStub, 'utf8');
        }
      },
    },
  ],
};

const nativeSharedESMConfig = {
  ...configBase,
  input: nativeSharedInputs,
  output: getESM({
    dir: 'native/dist',
    entryFileNames: '[name].esm.js',
    chunkFileNames: 'chunks/[name]-[hash].native.esm.js',
  }),
  plugins: nativeSharedPlugins,
};

const pluginsConfig = {
  ...configBase,
  input: './src/plugins/index.ts',
  output: [getESM({ file: 'dist/plugins.esm.js' }), getCJS({ file: 'dist/plugins.cjs.js' })],
  plugins: configBase.plugins.concat(
    replace({
      __SERVER__: JSON.stringify(false),
      __NATIVE__: JSON.stringify(false),
      __NATIVE_WEB__: JSON.stringify(false),
      __DEV__: DEFERRED_DEV,
    }),
    replace({
      delimiters: ['', ''],
      "typeof React.createContext === 'undefined'": JSON.stringify(false),
    }),
    minifierPlugin
  ),
};

/**
 * Client-component shim for server component hosts. `styled-components` stays external
 * (configBase.external), so the shim re-exports the host's own copy of the main entry instead of
 * bundling a second one. Rollup drops a source directive and terser drops a banner, so the
 * directive is terser's own preamble.
 */
const serverStylesConfig = {
  ...configBase,
  input: './src/server-styles.ts',
  output: [
    getESM({ file: 'dist/server-styles.esm.js' }),
    getCJS({ file: 'dist/server-styles.cjs.js' }),
  ],
  plugins: configBase.plugins.concat(createMinifier("'use client';")),
};

const reanimatedConfig = {
  ...configBase,
  input: './src/native/reanimated/index.ts',
  output: [
    getCJS({
      file: 'native/dist/reanimated.native.js',
    }),
    getESM({
      file: 'native/dist/reanimated.native.esm.js',
    }),
  ],
  plugins: [
    ...nativeBasePlugins,
    replace({
      __SERVER__: JSON.stringify(false),
      __NATIVE__: JSON.stringify(true),
      __NATIVE_WEB__: JSON.stringify(false),
      __DEV__: DEFERRED_DEV,
    }),
    minifierPlugin,
    {
      name: 'reanimated-web-stubs',
      writeBundle(options) {
        if (options.file === 'native/dist/reanimated.native.js') {
          writeFileSync('native/dist/reanimated.js', "'use strict';\n", 'utf8');
          writeFileSync('native/dist/reanimated.web.js', "'use strict';\n", 'utf8');
          writeFileSync('native/dist/reanimated.web.esm.js', 'export {};\n', 'utf8');
        }
      },
    },
  ],
};

// Experimental rn-web bridge entry. Routes consumers through the web
// pipeline (CSSOM insertRule, hashed className) and lifts our class
// into rn-web's atomic-CSS layer via styleq's `$$css` escape hatch.
// Builds against the web pipeline (`__NATIVE__: false`) so the native
// engine code tree-shakes out of this bundle; the only native code
// pulled in is the bridge shim itself.
const webBridgeConfig = {
  ...configBase,
  input: './src/native/web-bridge/index.tsx',
  // `.web.js` is the explicit web platform entry; `styled-components.js` is a
  // 1-line CJS shim re-exporting it as the extensionless-`main` fallback for
  // resolvers that do not apply platform extensions. `.web.esm.js` backs the
  // `module` field for tree-shaking web bundlers.
  output: [
    getCJS({
      file: 'native/dist/styled-components.web.js',
    }),
    getESM({
      file: 'native/dist/styled-components.web.esm.js',
    }),
  ],
  plugins: [
    ...nativeBasePlugins,
    replace({
      __SERVER__: JSON.stringify(false),
      __NATIVE__: JSON.stringify(false),
      __NATIVE_WEB__: JSON.stringify(true),
      __DEV__: DEFERRED_DEV,
    }),
    minifierPlugin,
    {
      name: 'web-bridge-cjs-fallback',
      writeBundle(options) {
        if (options.file === 'native/dist/styled-components.web.js') {
          writeFileSync(
            'native/dist/styled-components.js',
            "module.exports = require('./styled-components.web.js');\n",
            'utf8'
          );
        }
      },
    },
  ],
};

const allConfigs = [
  standaloneConfig,
  standaloneProdConfig,
  serverConfig,
  serverCJSDevConfig,
  serverCJSProdConfig,
  browserConfig,
  nativeConfig,
  nativeSharedCJSConfig,
  nativeSharedESMConfig,
  pluginsConfig,
  serverStylesConfig,
  reanimatedConfig,
  webBridgeConfig,
];

/**
 * `SC_BUILD_ONLY=size` builds only the two bundles the size metric reads (the
 * browser ESM and the standalone min.js); `scripts/size.mjs` sets it.
 */
const SIZE_BUNDLES = new Set([
  'dist/styled-components.browser.esm.js',
  'dist/styled-components.min.js',
]);

const buildOnly = process.env.SC_BUILD_ONLY;

if (buildOnly && buildOnly !== 'size') {
  throw new Error(`SC_BUILD_ONLY="${buildOnly}" is not supported; the only value is "size".`);
}

export default buildOnly
  ? allConfigs.filter(config =>
      [config.output].flat().some(output => SIZE_BUNDLES.has(output.file))
    )
  : allConfigs;
