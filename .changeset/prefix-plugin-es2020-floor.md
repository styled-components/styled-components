---
'styled-components': minor
---

`prefixPlugin` targets the React 19 / ES2020 browser floor (Chrome 80+, Edge 80+, Safari 13.1+, Firefox 74+). It emits vendor prefixes for `appearance` (`-webkit-`, `-moz-`), `backdrop-filter` (`-webkit-`), `box-decoration-break` (`-webkit-`), `hyphens` (`-webkit-`), `line-clamp` (`-webkit-`), `mask` and `mask-*` (`-webkit-`), `tab-size` (`-moz-`), `text-size-adjust` (`-webkit-`), `user-select` (`-webkit-`), `image-set()` (`-webkit-`), and `:read-only` / `:read-write` (`:-moz-`). All `-ms-*` prefixes, `::placeholder` expansion, `position: -webkit-sticky`, and properties unprefixed below this floor (`clip-path`, `column-*` / `columns`, `filter`, `font-feature-settings`, `margin-inline-*`, `padding-inline-*`, `scroll-snap-type`, and `writing-mode`) are omitted; projects targeting older browsers can add a custom plugin alongside `prefixPlugin`.
