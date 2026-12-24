---
'styled-components': patch
---

Fixes several React Native and `react-native-web` edge cases: preserves styles on `styled.Pressable` when combined with CSS animations, transitions, or `position: sticky`; supports `input-security: auto`, `-webkit-line-clamp`, and `.attrs()` override precedence on `react-native-web`; fixes `@supports` evaluation for animation/timeline properties and Kleene logic, `var()` on folded shorthands and `createTheme` `PlatformColor` overrides, CSS named colors and relative-color `none` carry-forward in `color-mix()`, CSS absolute length units in math functions, and animation delay, driver-switching, pause, and `position: sticky` push-off behavior.
