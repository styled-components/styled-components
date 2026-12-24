---
'styled-components': minor
---

Lazy-load optional React Native CSS feature packs (`animations`, `color-math`, `grid`, `anchor`, `scroll`, and `paint`) on first use when importing from `styled-components/native`. Apps that only use standard React Native styles avoid evaluating unused feature packs at startup under Metro `inlineRequires`, while `styled-components/native/core` remains available for explicit opt-in imports. Note that `animation`, `transition`, and `@starting-style` declarations must appear statically in a component's template (rather than being injected solely from opaque function interpolations) so React hook order remains constant across renders.
