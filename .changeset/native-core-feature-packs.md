---
'styled-components': minor
---

Added a modular `styled-components/native/core` entry point and opt-in `styled-components/native/features/*` feature packs (`animations`, `color-math`, `grid`, `anchor`, `scroll`, `paint`) so React Native apps can bundle only the CSS subsystems they use. Each feature subpath ships a lightweight no-op web stub for universal React Native Web setups, while `styled-components/native` continues to include every feature out of the box.
