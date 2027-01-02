# Security Posture and Parser Guards

## Authored CSS vs. interpolated runtime values

Authored template CSS is developer-authored; the library does not sanitize it on the author's behalf. Interpolated `${...}` values and style-object values can carry runtime data; a style object's keys read as authored text.

A runtime value holds `property: value;` declarations or whole rules:
- On a component, it can add declarations, rules composed from the component's class (a selector such as `:not(&)` reaches outside it, as it would in authored CSS), and unscoped at-rules such as `@import`, `@font-face`, and `@keyframes`.
- In `createGlobalStyle`, where nothing scopes a rule, it can add any whole rule.
- It cannot change the blocks the template wrote. A paren, string, or bracket a value opens can close later in its declaration; one the template opens must close in the template.

## Four structural guards

Preserve all four guards when touching compiler, plugin, or SSR paths (the first three have regression tests):

1. **Block-preserving compilation**: The zero-AST push-grammar web compiler (`parser/scan.ts` and `parser/web-compile.ts`) and `fillAst` in `parser/compile.ts` (React Native only) keep a template's blocks from its authored text alone and parse a value that cannot stay in its field on its own, with `wholeStatements` in `parser/scan.ts` dropping what it leaves unmatched or open and warning in development.
2. **Post-join and post-plugin re-validation**: `wholeRule` and `formatDecl` in `parser/web-compile.ts` re-read every emitted head and every plugin rewrite, since joining and plugins write text after its parts were read. A rule holding the separator or starting with a group marker is dropped (rehydration reads server-rendered text through an HTML parser and a trim), and composed selector text is bounded.
3. **SSR style-body escaping**: `utils/escapeStyleSink.ts` ensures a value cannot close the `<style>` tag.
4. **React escaping**: React escapes `<style>` text and attributes for everything routed through `createElement`.

Text rewritten after these guards must insert no token-opening character (`(`, a quote, a bracket): a `(` written inside a `url` token ends it early.

## `scanQPB` tokenization invariants

`scanQPB` must tokenize strings, blocks, and `url` tokens the way a browser does: a `}` it reads as inside a string while a browser does not reaches server-rendered `<style>` text as a real close, turning the text after it into a global rule.

- `url(a'b)` is one token ending at the first `)`.
- A name holding an escape, or `url` straight after `&`, might mean `url`, so it counts as left open where the two readings differ.
- A raw newline ends a string.
- Only a block's mirror closes it.

Guarded by `"keeps rules inside the scope past a bad url with %s"` and `"emits nothing for %s, which a browser reads past its statement"` in `packages/styled-components/src/utils/test/compiler.test.ts`.

## Linear-time regex invariants

The in-house parser and native transform regexes run on user-influenced input and must stay linear-time:
- Never write a regex that can backtrack catastrophically: no `\s` inside a quantified class flanked by outer `\s*`, no lazy `[^X]+?` with a trailing `\s*`, no adjacent greedy-then-lazy `[^{}]` runs across a delimiter.
- Prefer `indexOf` plus anchored single-pass scanning over nested quantifiers.
- Give every hot-path regex an `expectLinearGrowth` regression test ([AGENTS.md](../AGENTS.md) "Mandates").
