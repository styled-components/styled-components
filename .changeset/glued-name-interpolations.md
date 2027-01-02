---
'styled-components': patch
---

Interpolations and composed `css` partials written against each other or against the rest of a property name or selector (such as `${side}-top: 1px`, `${'margin-'}${'top'}: 1px`, `${prefix}box-shadow: none`, or `${block}__title`) stay joined as part of that name instead of being split from it.
