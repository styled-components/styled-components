---
'styled-components': major
---

`StyleSheet.prototype.toString()` returns an empty string in production browser builds in favor of `extractCSS()` for reading active browser styles. Server rendering and development browser builds continue to return the sheet CSS.
