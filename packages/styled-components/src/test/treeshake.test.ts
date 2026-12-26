/**
 * Tree-shaking, dead-code elimination, and published-package shape tests.
 *
 * These verify that the built output correctly eliminates code based on
 * build-time constants, that the ESM/browser/native builds don't
 * include code intended for other targets, and that the package manifest
 * declares what the built output needs.
 */
import fs from 'fs';
import path from 'path';
import errorMap from '../utils/errors';
import { findFreeNodeGlobalRefs, NODE_GLOBAL_NAMES } from './nodeGlobalScan';

const distDir = path.resolve(__dirname, '../../dist');
const nativeDistDir = path.resolve(__dirname, '../../native/dist');

const read = (file: string) => fs.readFileSync(path.join(distDir, file), 'utf8');
const readNative = (file: string) => fs.readFileSync(path.join(nativeDistDir, file), 'utf8');

describe('findFreeNodeGlobalRefs', () => {
  it('flags a free reference reached through a member expression', () => {
    const refs = findFreeNodeGlobalRefs('function f() {\n  return process.versions;\n}');
    expect(refs).toHaveLength(1);
    expect(refs[0].name).toBe('process');
    expect(refs[0].snippet).toContain('process.versions');
  });

  it('flags a free reference used as a call target', () => {
    const refs = findFreeNodeGlobalRefs(';Buffer.from(x)');
    expect(refs).toHaveLength(1);
    expect(refs[0].name).toBe('Buffer');
    expect(refs[0].snippet).toContain('Buffer.from(x)');
  });

  it('allows the direct operand of typeof', () => {
    expect(findFreeNodeGlobalRefs('if (typeof process !== "undefined") {}')).toEqual([]);
  });

  it('allows process.env member access', () => {
    expect(findFreeNodeGlobalRefs('const env = process.env.NODE_ENV;')).toEqual([]);
  });

  it('does not flag a string literal that merely contains the word "process"', () => {
    expect(
      findFreeNodeGlobalRefs('const msg = "the rehydration process, a missing theme";')
    ).toEqual([]);
  });

  it('covers every documented Node-only global name', () => {
    for (const name of NODE_GLOBAL_NAMES) {
      const refs = findFreeNodeGlobalRefs(`f(${name});`);
      expect(refs).toHaveLength(1);
      expect(refs[0].name).toBe(name);
    }
  });

  it("does not flag a declaration that happens to share a global's name", () => {
    // A syntactic check, not a scope resolver: it skips the binding position
    // itself (so declaring `process` is never flagged), but a later read of
    // that same name is indistinguishable from a real global reference and
    // is still flagged. A bundler has no reason to name a variable exactly
    // `process`, `Buffer`, etc., so this is an accepted limitation.
    expect(findFreeNodeGlobalRefs('function process(a, b) { return a + b; }')).toEqual([]);
    expect(findFreeNodeGlobalRefs('const process = 1;')).toEqual([]);
    expect(findFreeNodeGlobalRefs('import { process } from "x";')).toEqual([]);
  });
});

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

  it('eliminates RSC React.version check and style-tag escape', () => {
    const serverESM = read('styled-components.esm.js');
    expect(serverESM).toMatch(/parseInt\([^)]*\.version/);
    expect(serverESM).toContain('(s)(tyle)');
    expect(browserESM).not.toMatch(/parseInt\([^)]*\.version/);
    expect(browserCJS).not.toMatch(/parseInt\([^)]*\.version/);
    expect(browserESM).not.toContain('(s)(tyle)');
    expect(browserCJS).not.toContain('(s)(tyle)');
  });

  it('eliminates configureServerStyles server implementation', () => {
    const serverESM = read('styled-components.esm.js');
    expect(serverESM).toContain('styled-components.serverStyles');
    expect(browserESM).not.toContain('styled-components.serverStyles');
    expect(browserCJS).not.toContain('styled-components.serverStyles');
  });

  it('exports createTheme', () => {
    expect(browserESM).toContain('createTheme');
  });

  /**
   * Bundlers replace `process.env.NODE_ENV` but leave the bare `process` global
   * (and the other Node-only globals below) alone, so any other unguarded read
   * throws in a browser without a polyfill (#5819). An AST walk (not a regex)
   * so a free reference is never missed by a punctuation lookbehind (a regex
   * requiring an operator before `process` misses `return process.versions`,
   * since a space precedes it there) and prose in dev warning strings never
   * trips a false positive (a string literal is opaque to the parser, unlike
   * a looser regex matching the word "process" anywhere).
   */
  it('never references a Node-only global outside a typeof guard or process.env', () => {
    expect(findFreeNodeGlobalRefs(browserESM)).toEqual([]);
    expect(findFreeNodeGlobalRefs(browserCJS)).toEqual([]);
  });

  it('eliminates ServerStyleSheet streaming internals', () => {
    expect(browserESM).not.toContain('CLOSING_TAG');
    expect(browserESM).not.toContain('appendStyleChunks');
    expect(browserESM).not.toContain('Transform');
  });
});

describe('edge runtime guard: browser build', () => {
  // Next.js applies the package's browser file map to edge bundles, so a server
  // component loads the browser build against the react-server build of React,
  // which has no createContext. The guard turns that crash into error 19.
  const browserCJSPath = path.join(distDir, 'styled-components.browser.cjs.js');

  const load = (reactModule: () => unknown): { default: unknown } => {
    let loaded: { default: unknown } | undefined;
    try {
      jest.isolateModules(() => {
        jest.doMock('react', reactModule);
        loaded = require(browserCJSPath);
      });
    } finally {
      jest.dontMock('react');
    }
    return loaded as { default: unknown };
  };

  it('throws error 19 when React has no createContext', () => {
    const withoutCreateContext = () => {
      const { createContext, ...rest } = jest.requireActual('react');
      return rest;
    };

    expect(() => load(withoutCreateContext)).toThrow(errorMap[19].trim());
  });

  it('loads when React has createContext', () => {
    const loaded = load(() => jest.requireActual('react'));

    expect(typeof loaded.default).toBe('function');
  });
});

describe('dead-code elimination: server build', () => {
  let serverESM: string;
  let serverCJS: string;

  beforeAll(() => {
    serverESM = read('styled-components.esm.js');
    serverCJS = read('styled-components.cjs.js');
  });

  it('eliminates __SERVER__ identifier', () => {
    expect(serverESM).not.toContain('__SERVER__');
    expect(serverCJS).not.toContain('__SERVER__');
  });

  it('exports createTheme', () => {
    expect(serverESM).toContain('createTheme');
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

  it('excludes configureServerStyles from standalone UMD bundles', () => {
    expect(minified).not.toContain('configureServerStyles');
    expect(read('styled-components.js')).not.toContain('configureServerStyles');
  });
});

describe('standalone build source maps', () => {
  it.each(['styled-components.js.map', 'styled-components.min.js.map'])(
    '%s traces the bundled stylis back to its original source',
    file => {
      const { sources }: { sources: string[] } = JSON.parse(read(file));
      const stylisFolders = sources
        .filter(source => source.includes('/stylis/'))
        .map(source => source.replace(/^.*\/(stylis\/.*)\/[^/]+$/, '$1'));

      expect([...new Set(stylisFolders)]).toEqual(['stylis/src']);
    }
  );
});

describe('native build isolation', () => {
  let nativeCJS: string;
  let nativeESM: string;

  beforeAll(() => {
    nativeCJS = readNative('styled-components.native.cjs.js');
    nativeESM = readNative('styled-components.native.esm.js');
  });

  it('does not contain unguarded document or window references', () => {
    // RN/Hermes fails at module evaluation time on bare `document.` or
    // `window.` access. `typeof window` guards are fine.
    expect(nativeCJS.match(/\bdocument\./g) || []).toHaveLength(0);
    expect(nativeESM.match(/\bdocument\./g) || []).toHaveLength(0);
    expect(nativeCJS.match(/\bwindow\./g) || []).toHaveLength(0);
    expect(nativeESM.match(/\bwindow\./g) || []).toHaveLength(0);
  });

  it('does not contain createTheme (requires DOM)', () => {
    expect(nativeCJS).not.toContain('createTheme');
    expect(nativeESM).not.toContain('createTheme');
  });

  it('eliminates IS_RSC createContext check', () => {
    expect(nativeCJS).not.toContain('typeof React.createContext');
    expect(nativeESM).not.toContain('typeof React.createContext');
  });

  it('does not contain StyleSheetManager (web-only)', () => {
    // StyleSheetManager manages DOM <style> tags - should not
    // be bundled into native. Check for the export, not error strings.
    expect(nativeCJS).not.toMatch(/exports\.StyleSheetManager/);
  });
});

describe('stylisPluginRSC tree-shaking', () => {
  it('is excluded from the standalone UMD bundle', () => {
    const minified = read('styled-components.min.js');
    expect(minified).not.toContain('stylisPluginRSC');
    expect(minified).not.toContain('rewriteSelector');
    expect(minified).not.toContain(':not(style[data-styled])');
  });

  it('is available in ESM builds for downstream tree-shaking', () => {
    const browserESM = read('styled-components.browser.esm.js');
    const serverESM = read('styled-components.esm.js');
    expect(browserESM).toContain('stylisPluginRSC');
    expect(serverESM).toContain('stylisPluginRSC');
  });

  // A plugin with no name throws error 15 at first render, so losing it breaks every production build using the plugin.
  it.each(['styled-components.esm.js', 'styled-components.browser.esm.js'])(
    'keeps its name through a production bundle of %s',
    async file => {
      const webpack = require('webpack');
      const os = require('os');
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-plugin-name-'));
      const entryFile = path.join(tmpDir, 'entry.js');

      try {
        fs.writeFileSync(
          entryFile,
          [
            `import { stylisPluginRSC } from '${distDir}/${file}';`,
            'const plugins = [stylisPluginRSC];',
            'globalThis.__scPluginName = plugins[0].name;',
          ].join('\n')
        );

        const stats: any = await new Promise((resolve, reject) => {
          webpack(
            {
              mode: 'production',
              entry: entryFile,
              target: 'node',
              output: { path: tmpDir, filename: 'bundle.js' },
              externals: {
                react: 'commonjs react',
                'react-dom': 'commonjs react-dom',
                '@emotion/is-prop-valid': 'commonjs @emotion/is-prop-valid',
                stylis: 'commonjs stylis',
              },
            },
            (err: any, stats: any) => (err ? reject(err) : resolve(stats))
          );
        });

        if (stats.hasErrors()) {
          throw new Error(stats.compilation.errors.map((e: any) => e.message).join('\n'));
        }

        new Function('require', fs.readFileSync(path.join(tmpDir, 'bundle.js'), 'utf8'))(require);

        expect(Reflect.get(globalThis, '__scPluginName')).toBe('stylisPluginRSC');
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    },
    30000
  );

  it('is eliminated by webpack when unused', async () => {
    const webpack = require('webpack');
    const os = require('os');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-treeshake-'));
    const entryFile = path.join(tmpDir, 'entry.js');
    const outputFile = path.join(tmpDir, 'bundle.js');

    try {
      fs.writeFileSync(
        entryFile,
        `import styled from '${distDir}/styled-components.browser.esm.js';\nconsole.log(styled.div);\n`
      );

      const stats: any = await new Promise((resolve, reject) => {
        webpack(
          {
            mode: 'production',
            entry: entryFile,
            output: { path: tmpDir, filename: 'bundle.js' },
            externals: { react: 'React', 'react-dom': 'ReactDOM' },
          },
          (err: any, stats: any) => (err ? reject(err) : resolve(stats))
        );
      });

      if (stats.hasErrors()) {
        throw new Error(stats.compilation.errors.map((e: any) => e.message).join('\n'));
      }

      const bundle = fs.readFileSync(outputFile, 'utf8');
      expect(bundle).not.toContain('rewriteSelector');
      expect(bundle).not.toContain('stylisPluginRSC');
      expect(bundle).not.toContain(':not(style[data-styled])');

      // Sanity: core styled-components code IS present
      expect(bundle.length).toBeGreaterThan(1000);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30000);
});

describe('bundle size', () => {
  it('standalone minified bundle is under 13kB gzip', () => {
    const zlib = require('zlib');
    const minified = fs.readFileSync(path.join(distDir, 'styled-components.min.js'));
    const gzipped = zlib.gzipSync(minified);
    const sizeKB = gzipped.length / 1024;

    console.log(`  styled-components.min.js: ${sizeKB.toFixed(2)}kB gzip`);

    expect(sizeKB).toBeLessThan(13);
  });

  it('production bundle size with real bundler tree-shaking', async () => {
    const webpack = require('webpack');
    const zlib = require('zlib');
    const os = require('os');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc-size-'));
    const entryFile = path.join(tmpDir, 'entry.js');

    try {
      fs.writeFileSync(
        entryFile,
        [
          `import styled, { css, keyframes, createGlobalStyle, ThemeProvider } from '${distDir}/styled-components.browser.esm.js';`,
          'const fade = keyframes`from{opacity:1}to{opacity:0}`;',
          'const mixin = css`color: red;`;',
          'const GlobalStyle = createGlobalStyle`body{margin:0}`;',
          'const Box = styled.div`${mixin}animation:${fade} 1s;`;',
          'const Link = styled(Box)`text-decoration:none;`;',
          'export { Box, Link, GlobalStyle, ThemeProvider };',
        ].join('\n')
      );

      const stats: any = await new Promise((resolve, reject) => {
        webpack(
          {
            mode: 'production',
            entry: entryFile,
            output: { path: tmpDir, filename: 'bundle.js', library: { type: 'module' } },
            experiments: { outputModule: true },
            externals: {
              react: 'react',
              'react-dom': 'react-dom',
              '@emotion/is-prop-valid': '@emotion/is-prop-valid',
              stylis: 'stylis',
            },
          },
          (err: any, stats: any) => (err ? reject(err) : resolve(stats))
        );
      });

      if (stats.hasErrors()) {
        throw new Error(stats.compilation.errors.map((e: any) => e.message).join('\n'));
      }

      const bundle = fs.readFileSync(path.join(tmpDir, 'bundle.js'), 'utf8');
      const gzipped = zlib.gzipSync(bundle);
      const sizeKB = gzipped.length / 1024;

      console.log(`  production bundle (webpack): ${sizeKB.toFixed(2)}kB gzip`);

      // Verify unused exports are tree-shaken
      expect(bundle).not.toContain('WithTheme');
      expect(bundle).not.toContain('stylisPluginRSC');
      expect(bundle).not.toContain('configureServerStyles');
      expect(bundle).not.toContain('rewriteSelector');
      expect(bundle).not.toContain(':not(style[data-styled])');
      expect(bundle).not.toContain('ServerStyleSheet');
      expect(bundle).not.toContain('isStyledComponent');

      expect(sizeKB).toBeLessThan(9);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }, 30000);
});

describe('published tarball contents', () => {
  it('excludes any node_modules paths and includes the native subpath entry', () => {
    const { execFileSync } = require('child_process');
    const pkgRoot = path.resolve(__dirname, '../..');
    const raw = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: pkgRoot,
      encoding: 'utf8',
    });
    const [{ files }] = JSON.parse(raw) as [{ files: { path: string }[] }];
    const paths = files.map(f => f.path);

    expect(paths.filter(p => p.includes('node_modules/'))).toEqual([]);
    expect(paths.filter(p => p.startsWith('native/dist/dist/'))).toEqual([]);
    expect(paths).toContain('native/package.json');
    expect(paths).toContain('native/dist/styled-components.native.cjs.js');
    expect(paths).toContain('native/dist/styled-components.native.esm.js');
    expect(paths).toContain('native/dist/native/index.d.ts');
  }, 30000);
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
});

/** Rules in docs/build-architecture.md, "Type package dependencies". */
describe('published type dependencies', () => {
  const pkgRoot = path.resolve(__dirname, '../..');
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgRoot, 'package.json'), 'utf8'));
  const dependencies: Record<string, string> = pkg.dependencies ?? {};

  /** Bare package names imported anywhere in the emitted declarations. */
  const importedByDeclarations = (): Set<string> => {
    const names = new Set<string>();
    const specifier = /(?:\bfrom\s+|\bimport\s*\(\s*)['"]([^'"]+)['"]/g;

    const visit = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);

        if (entry.isDirectory()) visit(full);
        else if (entry.name.endsWith('.d.ts')) {
          for (const [, spec] of fs.readFileSync(full, 'utf8').matchAll(specifier)) {
            if (spec.startsWith('.')) continue;
            const parts = spec.split('/');
            names.add(spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]);
          }
        }
      }
    };

    visit(distDir);
    return names;
  };

  const shipsOwnTypes = (name: string) => {
    const dir = path.dirname(require.resolve(`${name}/package.json`, { paths: [pkgRoot] }));
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    return (
      Boolean(manifest.types || manifest.typings) || fs.existsSync(path.join(dir, 'index.d.ts'))
    );
  };

  const major = (range: string) => range.replace(/^\D*/, '').split('.')[0];

  it('declares no @types package as a peer dependency', () => {
    const typesPeers = Object.keys(pkg.peerDependencies ?? {}).filter(name =>
      name.startsWith('@types/')
    );

    expect(typesPeers).toEqual([]);
  });

  it('carries a matching @types dependency for every untyped dependency the declarations import', () => {
    const imported = importedByDeclarations();

    /** Positive controls: a scan that matched nothing would pass vacuously. */
    expect(imported).toContain('react');
    expect(imported).toContain('stylis');

    const untyped = [...imported].filter(name => name in dependencies && !shipsOwnTypes(name));
    const unmatched = untyped.filter(
      name => major(dependencies[`@types/${name}`] ?? '') !== major(dependencies[name])
    );

    expect(untyped).toContain('stylis');
    expect(unmatched).toEqual([]);
  });
});
