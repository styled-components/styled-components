/**
 * Shared by `emit-web.ts` (web at-rule emission) and `nativePlan.ts`
 * (native at-rule classification). Kept in its own module so neither
 * emitter pulls in the other.
 */
export const isKeyframesName = (name: string): boolean =>
  // vendor prefixes: -webkit-keyframes, -moz-keyframes, -o-keyframes
  name === 'keyframes' || /^(?:-[a-z]+-)?keyframes$/i.test(name);
