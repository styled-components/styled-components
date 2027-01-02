---
'styled-components': minor
---

`styled-components/native/reanimated` now resolves to a no-op entry on web (`react-native-web`) so omniplatform apps can import it unconditionally without bundling or requiring `react-native-reanimated` on web.
