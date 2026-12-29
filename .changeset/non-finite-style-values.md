---
'styled-components': patch
---

Non-finite numeric values in style objects (`NaN`, `Infinity`, `-Infinity`) are dropped instead of emitting invalid declarations such as `width: NaNpx`.
