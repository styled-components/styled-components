---
'styled-components': minor
---

React Native on Linux (`@react-native-gtk/gtk` 0.89+ and `Platform.OS === 'linux'`): `styled-components/native` resolves all 19 CSS system colors on GTK (mapping 17 to libadwaita theme tokens and `GrayText` / `VisitedText` to adaptive `light-dark()` Adwaita palette values), resolves CSS generic font families (`serif`, `sans-serif`, `monospace`, `cursive`, `fantasy`, `emoji`, `math`, `fangsong`, `system-ui`, and `ui-*`) to Fontconfig/Pango families on GTK and generic Linux targets, reports desktop fine-pointer and hover media capabilities (`hover: hover`, `pointer: fine`), and warns in development when unsupported `corner-shape: squircle`, `text-decoration-style: dotted | dashed`, `vertical-align`, `text-wrap: balance | pretty`, `hyphens: auto`, or `interactivity: inert` focus-leak constructs are used on GTK. Upstream Linux gaps are tracked in https://styled-components.com/docs/compatibility.
