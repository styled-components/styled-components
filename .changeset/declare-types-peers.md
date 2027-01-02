---
'styled-components': patch
---

Declared `@types/react` (`>= 19.0.0`) as an optional peer dependency so TypeScript resolves React types from `styled-components`' published `.d.ts` files under isolated package layouts (such as pnpm's default or global virtual store and `npm install --install-strategy=nested`) without emitting peer warnings for JavaScript-only projects.
