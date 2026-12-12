---
'styled-components': patch
---

Numbers for unitless properties in object styles render without a unit when the key is hyphenated or vendor-prefixed, the same way the camelCase spelling renders:

```ts
const Item = styled.div({ 'z-index': 5, 'flex-grow': 1, 'margin-top': 4 });
// z-index: 5; flex-grow: 1; margin-top: 4px;
```

Components that set a unitless property to a number through a hyphenated or vendor-prefixed key get a new class name on upgrade, since the emitted CSS changes.
