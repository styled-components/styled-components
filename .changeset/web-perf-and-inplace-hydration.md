---
'styled-components': patch
---

Reduces compressed web bundle size by 12.7% for tree-shaken production builds and 13.7% for standalone minified builds, and improves 1,000-component SSR throughput by 14.4% over v6.7.0 (Apple M2 Pro, Node 24, React 19 production, zeroed internals between runs).

Browser hydration reuses the first matching server-rendered `<style>` element in place instead of creating a new element and re-inserting its rules, preserving server-rendered CSP nonces and reducing hydration time by 64% in Chrome 159 and 20% in WebKit 26.5 across 200 groups (600 rules) on 2,000 elements.
