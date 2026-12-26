---
'styled-components': patch
---

Numbers for `readingOrder`, `flexLineCount`, `maxLines`, `hyphenateLimitLines`, `textAutospaceSize`, `columnSpan`, `bookmarkLevel`, `floatDefer`, `voiceBalance`, and `environmentIntensity` in object styles render without a unit, in camelCase or hyphenated keys:

```ts
const Item = styled.div({ readingOrder: -1, maxLines: 3 });
// reading-order: -1; max-lines: 3;
```

Components that set any of these properties to a number get a new class name on upgrade, since the emitted CSS changes.
