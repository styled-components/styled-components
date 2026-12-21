---
'styled-components': patch
---

Server rendering without a bundler (an Express or Fastify server, Vite SSR, Jest or Vitest) reads `NODE_ENV` once, when styled-components loads, and not on each styled component render. A page of plain styled components renders close to twice as fast in production. Apps whose server code goes through a bundler, such as Next.js, get the same output as before.
