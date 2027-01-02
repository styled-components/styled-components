---
'styled-components': minor
---

`StyleSheetManager` accepts a Constructable `CSSStyleSheet` as its `target` prop, writing rules directly into that stylesheet without creating a `<style>` element. Passing the same `CSSStyleSheet` instance to multiple `StyleSheetManager` trees shares a single stylesheet across Shadow Roots via `adoptedStyleSheets` (and across `document.adoptedStyleSheets`), preserving any rules already present in the target sheet before first render. This target is client-only: server-rendered `<style>` tags (including Declarative Shadow DOM tags) are not rehydrated into a `CSSStyleSheet` target, and external rules inserted ahead of styled-components' rules after first render are not tracked. Environments without Constructable Stylesheets continue to use DOM `HTMLElement` or `ShadowRoot` targets.
