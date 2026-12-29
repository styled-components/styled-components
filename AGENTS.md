This file is the repo's only agent instructions file; there is no CLAUDE.md. It stays compact and high-signal: structural invariants, must-follow principles (each naming its guardrail or depth doc), pointers to key documentation and folder structure, and commonly needed general-use utilities. Everything else lives in a named home (`docs/`, package READMEs, check headers, or source comments). Never add narration, history, backlog, drifting figures, searchable code trivia, or a second copy of a homed fact; move out-of-place lines home in the change that finds them.

## CSS surface

- Support only standards-compliant CSS in authored styles; never invent non-CSS kebab-case aliases for React Native-only props (platform-specific RN keys belong in `style={{}}` or upstream RN).
- Aim for 100% CSS spec parity across web, iOS, Android, macOS, Windows, and Linux: polyfill every CSS feature faithfully achievable on RN (and add rn-web bridge transforms where it diverges); track genuinely blocked features in `packages/styled-components/docs/rn-css-compatibility.md`.

## Basics

- GitHub Issues is the backlog; never record backlog items here.
- Package manager is pnpm (`packageManager` in `package.json`; config in `pnpm-workspace.yaml`, never `.npmrc`). Resolve undeclared imports only via `packageExtensions` (checked by `pnpm verify`; Metro side in `scripts/metro-workspace.cjs`). Keep dependency install scripts off; allow a package only on demonstrated breakage with a one-line reason beside the allowlist entry.
- Formatting and linting use Biome (`biome.jsonc`, pre-commit via lint-staged; `pnpm format` repo-wide; tidy Markdown/YAML by hand). Suppress formatting with `// biome-ignore format: <reason>` (spaced, never hyphenated or `// prettier-ignore`).
- Conventional commits: `(feat|fix|chore|refactor|test|docs|style|perf|build|ci): [description]` (short: title, or title plus one tight sentence). Fetch origin before starting or rebasing; prefer fast-forward, fall back to rebase, no merge commits, never `git stash` (use a temp commit). Push fixes to an open PR without asking; ask consent before any other push (one-time). Update lockfile when deps change and confirm the new version works.
- Plain American English for comments, docs, test titles, and user-visible strings (define terms of art at first use; keep original spelling only in verbatim spec quotes), no em-dashes, bare `https://styled-components.com` links (never `www`), no attribution footers, and no specific AI provider names in contributor docs ("An AI coding assistant"). Do not hard-wrap prose in PRs, issues, or GitHub comments (commit bodies may wrap at 72 chars).

## Critical Constraints

- Prove cost before landing: measure shipped bundle bytes, emitted output bytes (CSS, HTML, RSC payload), and render time before vs. after; justify any regression in the commit body (PR descriptions and changesets report no regression).
- Server component styles: no server component renders `<style>`; render `ScStyle` (`ScGlobalStyle` for globals). Never use `precedence` or `href` on `<style>`, and never skip an instance's `ScStyle` via a request-scoped ledger (both lose styles under Suspense). Browser builds always use CSSOM injection (`extractCSS()` returns CSS text), ordered by the sheet position list. See `docs/react.md`.
- Native DOM isolation: native entry must never transitively import DOM code via value imports; use `import type` and `Symbol.for()` checks instead of `instanceof` (guarded by `treeshake.test.ts` across `native/dist`).
- Server detection draws on three independent signals (`__SERVER__`, `IS_RSC`, `styleSheet.server`), never a universal union: pick the minimum subset per gate, never suppress DOM work purely on `__SERVER__` (gate on `IS_RSC || styleSheet.server`), and preserve a sheet forced into server mode when `__SERVER__` is false (#3551; tags stay DOM tags). Gate `React.useRef` behind `!__SERVER__ && !IS_RSC`, never `typeof React.useRef === 'function'`.
- Render evaluation and hooks: never skip evaluating interpolations or `attrs` functions across renders and never add a props-equal render cache (#5788; cross-render bailout is `React.memo`'s job). Hooks may branch only on build/load-time constants (`__SERVER__`, `IS_RSC`), never per-render data; never add a `use`-prefixed helper that calls no hooks (guarded by Biome `correctness/useHookAtTopLevel` and `memoization.test.tsx`). Every constant-gated hook branch carries `biome-ignore lint/correctness/useHookAtTopLevel:` naming the constant.
- No passive or layout effects in library source: `useEffect` and `useLayoutEffect` are banned outside tests (`no-effects` GritQL + `noRestrictedImports`). Prefer ref callbacks via `useComposedRef` (`src/native/composeRef.ts`, never hand-rolled `useMemo`; see `docs/react.md`), `useSyncExternalStore`, then `useInsertionEffect` (stylesheet writes only; cannot schedule state updates; refs unattached). Any unavoidable site carries `biome-ignore lint/plugin/no-effects:` naming what was tried and why it failed (measured).
- In-house v7 CSS parser is the sole emission path; extend `emit-web.test.ts` or `src/parser/wpt-corpus/test/` when changing emission.

## Mandates

- React 19+ peer floor (v7). Backward compatibility binds only public API surfaces; rewrite internals freely for emergent complexity.
- `strict` is on and types are law: no `as any`, `!`, or `@ts-expect-error` (except negative-behavior assertions in type tests). Resolve escape hatches in touched code; required `any` carries `biome-ignore` quoting the `unknown` compiler error (test, bench, and profiling code is currently exempt).
- Strict TDD: add failing tests encoding the contract before editing production code; prove red with an unfiltered run of the whole test file (`-t` skips cache-warming tests). No user-visible behavior change ships without failing-before tests.
- Tests assert logic, edge cases, and failure modes, never visual appearance or brittle CSS/class snapshots (except units computing those strings). Prefer full-output or normalized inline snapshots, extend existing tests first, and treat snapshot drift as a suspected regression. Keep branch coverage above 80% (`PULL_REQUEST=1 pnpm --filter styled-components test:web`) and local suites well under 30s.
- Tests never assert on elapsed time: prove linear-time claims with `expectLinearGrowth` (`packages/styled-components/src/test/growth.ts`; `expectQuadraticGrowth` when quadratic is by design). Direct clock reads (caught by `.biome/no-wall-clock.grit`), aliased clock reads, and sub-default test timeouts are all banned.
- Hot paths never pay for edge cases; optimize for low memory pressure and monomorphism, and prove wins with realistic microbenchmarks (revert regressions; see `docs/performance.md`).
- Mirror render-path, interpolation, and `attrs` changes across web (`models/StyledComponent.ts`, `models/WebStyle.ts`) and native (`models/StyledNativeComponent.ts`, `models/NativeStyle.ts`), or state why one is exempt.
- Ground every CSS-touching test and implementation in the current `drafts.csswg.org` editor's draft (never MDN, TR, or recall): fetch `/tmp/<module>.html` via `curl -s https://drafts.csswg.org/<module>/` and quote the normative clause verbatim above the test (exceptions in `docs/css-polyfills.md`). Document spec ambiguity beside the test with the CSSWG issue link.
- Every native CSS polyfill requires a spec-driven validation block before refactoring (`docs/css-polyfills.md`), a verifiable omniplatform widget in `packages/native-showcase` (`src/widgets/registry.ts`; see `packages/native-showcase/README.md`), `warnOnce` with a stable `code` dropping unsupported constructs, and an update to `packages/styled-components/docs/rn-css-compatibility.md`.

## Method

- Fix causes, not symptoms (no governors, `as any`, updated-to-green snapshots, disabled lints, swallowing `try`/`catch`, sleeps over races, or `|| ''` over `undefined`). Name unavoidable suppressions and file a GitHub Issue.
- Before calling work done, argue the case that it is wrong (hunt breaking inputs, unsupported claims, skipped requirements) and ground every claim in fresh evidence (`file:line` or command output; distinguish observed from inferred).
- A reported defect names a class: search for every instance across code, tests, callers, docs, and config and fix them all (or list what remains and why).
- Verify primitives before layering workarounds; prefer check outputs where absence is visible.
- Before deleting code, state its user-visible behavior and confirm replacement coverage; after deleting a module, grep for orphaned handlers, CI steps, comments, and docs.
- One fact, one home: derive values at point of use; after changing a behavior, name, or value, grep the repo and update every record in the same session.

## Security & Build Invariants

- Security boundary: authored template CSS and style-object keys are developer-trusted; interpolated `${...}` and style-object values are untrusted runtime data that cannot alter template-authored blocks or leave delimiters unclosed. Preserve all four structural guards, browser-identical `scanQPB` tokenization, and linear-time regexes (no catastrophic backtracking; prefer `indexOf` + single-pass scanning). See `docs/security.md`.
- Build constants (`__SERVER__`, `__NATIVE__`, `__NATIVE_WEB__`, `__DEV__`, `__VERSION__`) are substituted per bundle for DCE: wrap contiguous dev blocks in outermost `if (__DEV__)` (never rely only on `warnOnce` or construct args outside `__DEV__`); `__NATIVE_WEB__` is web-bridge-only; `IS_BROWSER` is runtime and cannot DCE; `IS_RSC` folds to `false` outside the server build. Keep all substitution sites in sync (`docs/bundling.md`).
- Packaging: prefer `browser` over `exports` (avoids TS2742 and Jest/Metro mismatch; edge SSR is unsupported and throws errors 19/20); subpaths use physical `<subpath>/package.json` entries listed in `files`; first-party plugins and types export only from `styled-components/plugins`; `styled-components/native` selects Hermes vs. rn-web via Metro platform-extension files. Never list public or cross-bundle members in `packages/styled-components/scripts/internalPropertyNames.cjs` (mark reachable entries `@internal`). See `docs/bundling.md`.

## Code & Release Conventions

- Use JSDoc (`/** */`) on exported members, functions, types, and fields; keep comments minimal and explaining current non-obvious "why" only. Put CSS spec citations next to tests, never in production source or `warnOnce` messages. Warnings name the construct and an actionable fix without internals.
- Alphabetize type, interface, and object-literal fields in written or edited code unless order is load-bearing (comment why). Reuse exported constants over repeated string literals; functions with 4+ args take an options object for optionals. Prompt a split question when a non-test source file passes ~1,000 lines.
- Public-facing changes carry a changeset (separate entries for new features and breaking changes; skip only internal refactors, tooling, tests, and fixes to code introduced within the same unreleased version, folding fixes on an unreleased feature into its changeset; output changes with identical rendered result are not major; never edit `CHANGELOG.md`). Every doc, comment, changeset, and PR text describes current behavior with no journey narration; consumer-facing changesets, PR descriptions, and public docs describe user-observable behavior only (no internal APIs or unrelated gap catalogs; link https://styled-components.com/docs/compatibility; announce removals of released behavior as "has been removed in favor of `X`").
- After editing `packages/styled-components/src/utils/errors.md` (the sole canonical error catalog; ignore frozen repo-root `src/utils/errors.md`), run `pnpm --filter styled-components generateErrors` and commit regenerated `packages/styled-components/src/utils/errors.ts` (delete any stray `errors.js`).

## Common Commands

- `pnpm verify`: local verification gate (`scripts/verify.mjs`, includes `knip` and `check:type-resolution`)
- `pnpm test`: web, native, and type suites (`pnpm --filter styled-components test:web` / `test:native` / `test:types`)
- `pnpm build`: type-check (`prebuild`), Rollup build, and `test:build` (`postbuild`) against `dist`
- `pnpm format`: Biome format and lint repo-wide (`pnpm format:check` in CI)
- `pnpm --filter styled-components typecheck`: library source type-check (`src/test/` helpers check in `test:types`)
- `pnpm --filter styled-components test:types:dist`: CI-gated published `.d.ts` check after `pnpm build` (not run by `verify`, `test`, or `build`; see `docs/typescript-performance.md`)
- `pnpm --filter styled-components size` / `bench` / `type-perf`: bundle size (`docs/bundling.md`), web/RSC benchmarks (`docs/performance.md`), and consumer type-check budgets (`docs/typescript-performance.md`)
- `pnpm --filter sandbox dev` / `test:browser`: Next.js dev server and Playwright suite against built `dist`

## Documentation

- `docs/`: contributor specs by topic (React/RSC, React Native, CSS polyfills, bundling, security, performance, TypeScript types, testing). Put earned contributor specs here, module "why" in source JSDoc, and link (never paste) CSSWG clauses in prose docs.
- `packages/styled-components/docs/`: consumer-facing docs, including `rn-css-compatibility.md` (native CSS parity ledger).
- `packages/*/README.md`: per-package setup and workflows.
- Consumer feature summary: https://styled-components.com/llms.txt (read when touching consumer-facing behavior).
