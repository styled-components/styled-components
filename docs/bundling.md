# Bundling and Dead-Code Elimination

The `__DEV__` and `__*` build-constant scheme is load-bearing for both correctness and size: each rollup bundle literal-replaces a different set of constants so rollup and terser can strip the branches that bundle must not ship. Get the scheme wrong and a native bundle keeps a `document.` reference (crashes Hermes at module eval), or a production browser bundle keeps a dev warning table (dead weight). This doc records the concrete failure modes behind the policy in AGENTS.md.

## Build-constant substitution and DCE

`rollup.config.mjs` runs `rollup-plugin-replace` per bundle before terser. Each `__*` constant is replaced with a JavaScript literal, so the branch it guards becomes statically dead and gets eliminated. Keep all build-constant declaration and substitution sites in sync: ambient declarations (`packages/styled-components/src/global.d.ts`, plus `packages/styled-components/src/constants.ts` for `__VERSION__`), `packages/styled-components/rollup.config.mjs`, Jest globals (`packages/styled-components/src/test/globals.ts`, with `packages/styled-components/src/test/native-setup.ts` overriding `__NATIVE__` to `true`), showcase Babel configs (`packages/native-showcase/babel.config.js` and `packages/native-showcase-linux/babel.config.js`), `packages/styled-components/src/native/bunProfileGlobals.ts`, and `packages/benchmarks/webpack.config.js` (for `__VERSION__`). The replacements per bundle:

| bundle              | `__SERVER__` | `__NATIVE__` | `__NATIVE_WEB__` | `__DEV__` | `IS_RSC` expr |
| ------------------- | ------------ | ------------ | ---------------- | --------- | ------------- |
| standalone (dev)    | `false`      | `false`      | `false`          | `true`    | `false`       |
| standalone (prod)   | `false`      | `false`      | `false`          | `false`   | `false`       |
| server (ESM)        | `true`       | `false`      | `false`          | deferred  | runtime       |
| server (CommonJS)   | `true`       | `false`      | `false`          | `true` / `false`, one file each | runtime |
| browser             | `false`      | `false`      | `false`          | deferred  | `false`       |
| native (Hermes)     | `false`      | `true`       | `false`          | deferred  | `false`       |
| plugins             | `false`      | `false`      | `false`          | deferred  | `false`       |
| native/core         | `false`      | `true`       | `false`          | deferred  | `false`       |
| native/features/*   | `false`      | `true`       | `false`          | deferred  | `false`       |
| reanimated          | `false`      | `true`       | `false`          | deferred  | `false`       |
| web-bridge (rn-web) | `false`      | `false`      | `true`           | deferred  | `false`       |

Two entries are not plain literals:

- `__DEV__` "deferred" means the bundle substitutes the string `(process.env.NODE_ENV !== 'production')` rather than a literal. The consumer's bundler then folds `NODE_ENV` and DCEs the dead branch on the consumer side. Only the two standalone bundles and the server CommonJS pair (below) ship a hard `true` / `false`: the standalone bundles are prebuilt and minified here with no downstream bundler to defer to, and Node loads the server pair with no bundler at all.

  The parentheses are load-bearing, because substitution is textual and the replacement is an expression, not a value. Without them `if (!__DEV__) return;` emits `if (!process.env.NODE_ENV !== 'production') return;`, which parses as `(!process.env.NODE_ENV) !== 'production'` and is therefore always true. Every such guard in the library inverts: warnings never fire and errors serve their terse production text in development. Nothing catches it upstream, since Jest defines `__DEV__` as a real boolean (which tests can flip to `false` and restore in `finally` to exercise production branches) and source-level tests never see the substituted form. `treeshake.test.ts` locks it from the other end, asserting no emitted bundle contains `!process.env.NODE_ENV` and that a built bundle really does warn and throw readable errors.

  A deferred `__DEV__` in a bundle that never takes the dev branch (`const IS_DEV = __DEV__` with no reader, an `if (__DEV__)` whose body is dead) leaves a `process.env.NODE_ENV` read that rollup keeps, since by default it treats a property read and a global read as possible side effects. Terser then reduces the read to a bare `process;`. A consumer bundler that replaces only `process.env.NODE_ENV` textually (Vite) leaves that `process;`, which throws a ReferenceError at module load in a browser. Every config inherits `treeshake: { propertyReadSideEffects: false, unknownGlobalSideEffects: false }` from `configBase`; neither setting alone drops the read. `treeshake.test.ts` ("never reads the process global once NODE_ENV is replaced") scans every built file for `process` as a whole operand.

- The server bundle's CommonJS output, the package `main` that Node.js loads when no bundler sits in between (an Express server, Vite SSR's external dependencies, Jest), ships twice: `styled-components.development.cjs.js` with `__DEV__` as literal `true`, and `styled-components.production.cjs.js` with literal `false`. Unbundled, a deferred `__DEV__` is a `process.env` read, a native environment lookup, on every check, and several run on each styled component render. `styled-components.cjs.js` is a small entry, written in `rollup.config.mjs`, that tests `process.env.NODE_ENV` once when it loads and re-exports one of the two files, as React's CommonJS entry does. A bundler that resolves `main` replaces that test and keeps only the file it picks. The server component shim requires the entry while the picked file is still loading and keeps the entry's first `exports` object, so the entry copies the file's exports onto that object as well. `treeshake.test.ts` ("server CommonJS entry without a bundler") counts the reads across renders.

- `IS_RSC` is defined in `utils/isRsc.ts` as `typeof React.createContext === 'undefined'`. Every bundle except `server` replaces that exact expression with `false` (via a zero-delimiter `replace`), which DCEs every branch gated on it. The `import React` in that file stays only for the browser, standalone, and web-bridge bundles, where the edge-runtime guard reads `React.createContext` (see "Edge runtime"). The `server` bundle leaves the expression as a genuine runtime check, because a server build must detect an RSC environment at request time rather than at build time.

### Build-time `__*` versus runtime `IS_BROWSER`

`__SERVER__`, `__NATIVE__`, `__NATIVE_WEB__`, and `__DEV__` are replaced with literals at build time, so a branch guarded by one of them is gone from the emitted bundle. `IS_BROWSER` is different:

```js
export const IS_BROWSER = typeof window !== 'undefined' && typeof document !== 'undefined';
```

It is a real runtime expression, evaluated in the consumer's environment, and no bundler can tree-shake code behind it. Both branches of `if (IS_BROWSER)` ship. Reach for `IS_BROWSER` only when the decision genuinely must be made at runtime (the same bundle runs in both a browser and a non-browser JS host). When the decision is fixed per bundle, gate on the matching `__*` constant so the dead side is eliminated. The native-build DOM-isolation invariant (no `document.` in `native/dist`) depends on this: a `document.` access reachable only through `IS_BROWSER` would survive into the native bundle, whereas one behind `if (!__NATIVE__)` is stripped.

## The terser module-scope DCE trap

AGENTS.md requires message strings and their argument construction to live inside an `if (__DEV__) { ... }`, preferring the outermost applicable guard over trusting `warnOnce` to skip work. The mechanism behind that rule: terser eliminates dead branches _inside_ a function body, but it does not eliminate a module-scope `const` whose initializer constructs a value, even when the only consumer is a dev-only guarded function.

```js
// module scope: survives the production bundle
const FIRST_PARTY = new Set(['rsc', 'rtl']);

export function warnThing(name) {
  if (process.env.NODE_ENV === 'production') return;
  if (FIRST_PARTY.has(name)) warnOnce(/* ... */);
}
```

Terser strips the function body's dead branch correctly, but `new Set([...])` runs at module init, so terser treats it as a possible side effect and keeps `FIRST_PARTY` and its string literals in the bundle. The symptom is a `treeshake.test.ts` needle assertion failing after a refactor hoists what looked like a pure constant out of the function. The trap applies to bundles that ship `__DEV__` deferred to the consumer's `NODE_ENV` and are minified downstream; the standalone production build substitutes literal `false`, and rollup prunes the dead code itself.

The fix is to remove the top-level reference, moving the literals inside the guarded body so they share the dead branch:

```js
export function warnThing(name) {
  if (process.env.NODE_ENV === 'production') return;
  if (name === 'rsc' || name === 'rtl') warnOnce(/* ... */);
  // or build `new Set([...])` here, past the guard
}
```

A `/*#__PURE__*/` annotation on the constructor is not a reliable fix: terser 5.46 drops a pure-annotated binding when minifying as an ES module or with `toplevel`, but keeps it in a CommonJS bundle minified without `toplevel`, and the consumer chooses those settings. Removing the top-level binding is the move. The same shape bites any module-scope literal builder that only a dev path reads: `Map`, `Object.freeze({...})`, a frozen lookup table. `treeshake.test.ts` is the regression gate; without it these ship silently.

## Testing tree-shaking

Two traps produce a tree-shaking test that passes while proving nothing:

- Asserting that a plugin's `.name` survives is not evidence its body was eliminated or kept: a minifier can constant-fold a bare `.name` read and inline the string. Exercise a load-bearing hook the plugin exposes (its declaration, rewrite, or transform function).
- A needle built by concatenation in source (`'-webkit-' + 'backdrop-filter'`) need not appear contiguously after minification. Use needles written as single literals in source: full selector strings and object keys.

## Bundle size and property mangling

- The size metric is the consumer bundle defined once in `scripts/consumerBundle.js` (webpack, production mode, a typical import of the browser ESM). The "production bundle size with real bundler tree-shaking" test and `pnpm --filter styled-components size` both measure it; `size --attribute` charges its bytes to source files through the composed source maps.
- `rollup.config.mjs` enables Terser `hoist_funs: true`, `passes: 3`, `unsafe_arrows: true`, and `unsafe_methods: true`. Never enable `unsafe_comps`, which corrupts `NaN` guards.
- Browser builds gate `StreamFlush` (`src/sheet/serverOrder.ts`) on `__SERVER__`, gate `StyleSheet#toString()` (`outputSheet`) on `__SERVER__ || __DEV__`, and select `makeBrowserGroupedTag` directly (dropping `makeServerGroupedTag`).
- Terser renames only the property names listed in `packages/styled-components/scripts/internalPropertyNames.cjs`; every other property name ships verbatim at each occurrence. Keep frequently accessed internal keys short or list them. The list's doc comment states which names qualify.
- Each bundle gets its own mapping, so a listed field must never cross a bundle boundary, and a sheet handed between the CommonJS and ES module copies of the library has differently named members (mixing the two copies is unsupported).
- The source suites cannot see mangling. `src/test/dist-behavior.test.js`, run by `test:build`, exercises the built bundles and is the guard for a list change: its "published type declarations" block fails on a listed name declared in the emitted `.d.ts` or used by the reanimated bundle's sources, and its "mangled property name boundaries" block scans `src/native/transform/` property names and JavaScript built-in prototypes against the mangle list.

## d.ts bundling and TS2742

The package maps server bundles to their browser variants with a `browser` field, not an `exports` field:

```jsonc
"browser": {
  "./dist/styled-components.cjs.js": "./dist/styled-components.browser.cjs.js",
  "./dist/styled-components.esm.js": "./dist/styled-components.browser.esm.js"
}
```

An `exports`-based mapping caused TS2742 in downstream composite projects. TS2742 reads:

```
The inferred type of 'X' cannot be named without a reference to '...'.
This is likely not portable. A type annotation is necessary.
```

It fires during declaration emit: the compiler infers a type whose name it can only express through a module path it does not consider portable, and instead of writing that path it errors. Routing the server-to-browser mapping through `exports` conditions put the resolver on a path where the emitted declaration's inferred types resolved through condition-dependent module specifiers, and a consumer compiling with `declaration` on (as composite projects do) hit the non-portable-name case. The flat `browser` map sidesteps the `exports`-condition resolution entirely: bundlers read it for the file swap, and the type resolver keeps following `main` / `module` / `types` to stable specifiers, so the inferred declaration types stay nameable. A maintainer who reintroduces `exports` here will see the same TS2742 surface in a consumer build, not in this repo's own type-check.

No `exports` map can keep every current consumer on the file it resolves today, even with TS2742 solved. Jest under jsdom and Metro (Expo web) send identical conditions (`default`, `require` or `import`, `browser`) yet land on different files (`server.cjs` versus `browser.esm`). A candidate map that passes every bundler, Next.js byte-identity, composite TypeScript (5.4 to 7.0), and the #5648 / #5659 cases still moves every Jest-jsdom suite onto the browser build.

## Edge runtime

Server rendering on an edge runtime is unsupported. Next.js applies the `browser` file map to edge bundles, so the server loads the browser build:

- A server component fails `next build`: the browser build calls `React.createContext` at module load, and the `react-server` build of React has none. Error 19 reports this, thrown from a guard in `utils/isRsc.ts` (`!IS_RSC && !React.createContext`).
- A client component renders unstyled HTML with no error, as it does on any runtime without a style registry, because client styles inject through `useInsertionEffect`, which never runs on the server. With a `ServerStyleSheet` registry (the documented Next.js setup), the first `<style>` creation fails at request time. Error 20 reports this, thrown from a `typeof document` guard at the top of `makeStyleTag` in `src/sheet/dom.ts`.

Both messages tell the reader to use the Node.js runtime. Guard 1 is gated `!__SERVER__ && !__NATIVE__`, so only the bundles where it can fire carry it. Neither guard spells `typeof React.createContext === 'undefined'`, which every non-server bundle replaces with `false`.

## Server component shim

`styled-components/server-styles` is the client-component module a server component host loads for `ScStyle` and `ScGlobalStyle` (see [react.md](react.md) "Server component styles"). The rules that keep it working:

- The shim re-exports both elements from the package's own name, which stays external, so the host's client graph resolves its own copy of the main entry (the browser build in a browser) and no second copy ships.
- `'use client';` is terser's `format.preamble`: rollup drops a source directive and terser drops a banner, and a preamble keeps sourcemap columns correct.
- Only the server build imports the shim, by name. `treeshake.moduleSideEffects` marks it side-effect free, so a build whose binding tree-shakes away keeps no bare `import 'styled-components/server-styles'`; the standalone UMD lists it as external for the same reason.
- The shim and the server and browser builds are minified apart, so both element names and their wire props stay out of the mangle list (`packages/styled-components/scripts/internalPropertyNames.cjs`).
- The native TypeScript plugin excludes the shim source, so no shim declaration ships under `native/`.
- Inside the repo the package's own name resolves to source for the type checker and Jest (`tsconfig.json` `paths`, the Jest base `moduleNameMapper`), and to `dist` for `test:build` through the root `workspace:*` link.

The "server component shim" blocks in `treeshake.test.ts` and `dist-behavior.test.js` lock each rule against the built files.

## Published files and subpaths

Subpaths (`native`, `native/core`, `native/features`, `native/features/*`, `native/reanimated`, `native/web-bridge`, `plugins`, `server-styles`) use physical `<subpath>/package.json` directories listed in `packages/styled-components/package.json`'s `files` array.

- First-party plugins and plugin types (`SCPlugin`, `DeclResult`, `DeclTransform`, `SelectorTransform`) export only from `styled-components/plugins`, never from the package root.
- `styled-components/native` selects Hermes versus the rn-web bridge through Metro platform-extension files (`styled-components.native.js` versus `.web.js` and the `.js` bridge fallback), never a `browser` map (Metro applies `browser` on native too; guarded by `treeshake.test.ts`).

The package's `files` list includes `native`, and the workspace install puts dependencies in `native/node_modules`, so `files` excludes `!native/node_modules`. `test-utils` stays out of `files`: its Jest setup imports `jest-fail-on-console` and `../src`, neither of which ships, so only the repo's own Jest configs can load it. CI publishes through `pnpm release` (`changeset publish`, which packs with pnpm and honors `files`). The "published package contents" block in `src/test/treeshake.test.ts` (run by `test:build`) fails if the packed list holds any `node_modules` or `test-utils` path, or drops a native entry point. It reads `npm pack --dry-run`, whose list matches pnpm's, because the pinned pnpm has no dry-run pack.
