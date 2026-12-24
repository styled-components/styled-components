/**
 * Shared debug-logging flag for the native animation + scroll timeline
 * machinery. Lives in its own leaf module so `scrollTimeline.ts` can
 * read it without importing `animation/index.ts` (which imports
 * scrollTimeline; a direct import would be circular).
 */
const ANIM_DEBUG_KEY = Symbol.for('styled-components.native.animDebug');

const globalStore = globalThis as Record<symbol, unknown>;

export function setDebugEnabled(on: boolean): void {
  globalStore[ANIM_DEBUG_KEY] = on;
}

export function isDebugEnabled(): boolean {
  return globalStore[ANIM_DEBUG_KEY] === true;
}
