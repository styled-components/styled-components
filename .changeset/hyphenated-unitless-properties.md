---
'styled-components': patch
---

Numbers for unitless properties in object styles render without a unit when the key is hyphenated (including `-webkit-line-clamp`), matching the camelCase spelling:

```ts
const Item = styled.div({ 'z-index': 5, 'flex-grow': 1, 'margin-top': 4 });
// z-index: 5; flex-grow: 1; margin-top: 4px;
```

Components that set a unitless property to a number through a hyphenated key get a new class name on upgrade because the emitted CSS changes.
