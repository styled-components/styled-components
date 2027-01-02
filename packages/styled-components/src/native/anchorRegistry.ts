/**
 * Module-level registry of anchor rects for CSS Anchor Positioning.
 * Anchor names are app-global, matching the spec's global-by-default
 * naming; an element declaring `anchor-name: --x` publishes its
 * parent-relative onLayout rect here, and positioned siblings'
 * `anchor()` / `anchor-size()` resolvers read it at render time.
 *
 * Reactivity: rect changes bump a version counter and notify
 * subscribers; components whose CSS uses anchor functions subscribe
 * (useSyncExternalStore) and re-render when the version bumps,
 * re-resolving against the current rects.
 */

import React from 'react';
import { useComposedRef, type ElementProps } from './composeRef';
import { warnOnce } from './transform/dev';

export interface AnchorRect {
  height: number;
  parentHeight?: number;
  parentWidth?: number;
  width: number;
  x: number;
  y: number;
}

interface AnchorRegistryState {
  listeners: Set<() => void>;
  rects: Map<string, AnchorRect>;
  version: number;
}

const ANCHOR_REGISTRY_SYMBOL = Symbol.for('styled-components.native.anchors');

function getAnchorState(): AnchorRegistryState {
  const g = globalThis as Record<symbol, AnchorRegistryState | undefined>;
  let state = g[ANCHOR_REGISTRY_SYMBOL];
  if (state === undefined) {
    state = {
      listeners: new Set(),
      rects: new Map(),
      version: 0,
    };
    g[ANCHOR_REGISTRY_SYMBOL] = state;
  }
  return state;
}

function notify(state: AnchorRegistryState): void {
  state.version++;
  for (const l of state.listeners) l();
}

export function setAnchorRect(name: string, rect: AnchorRect): void {
  const state = getAnchorState();
  const prev = state.rects.get(name);
  if (
    prev !== undefined &&
    Math.abs(prev.x - rect.x) < 0.5 &&
    Math.abs(prev.y - rect.y) < 0.5 &&
    Math.abs(prev.width - rect.width) < 0.5 &&
    Math.abs(prev.height - rect.height) < 0.5 &&
    prev.parentWidth === rect.parentWidth &&
    prev.parentHeight === rect.parentHeight
  ) {
    return;
  }
  state.rects.set(name, rect);
  notify(state);
}

/** Publish an anchor rect with optional parent container dimensions for bottom/right insets. */
export const publishAnchorRect = setAnchorRect;

export function removeAnchor(name: string): void {
  const state = getAnchorState();
  if (state.rects.delete(name)) notify(state);
}

export function getAnchorRect(name: string): AnchorRect | undefined {
  return getAnchorState().rects.get(name);
}

export function subscribeAnchors(listener: () => void): () => void {
  const { listeners } = getAnchorState();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getAnchorVersion(): number {
  return getAnchorState().version;
}

/** Test-only: clear all anchors without notifying. */
export function resetAnchorsForTest(): void {
  const state = getAnchorState();
  state.rects.clear();
  state.listeners.clear();
  state.version = 0;
}

/**
 * Render-path hook for elements declaring `anchor-name`: composes an
 * onLayout that publishes the parent-relative rect under the name and
 * removes it on unmount or rename. Hook order is unconditional;
 * `name === undefined` is a no-op pass-through.
 */
export function useAnchorNamePublisher(
  name: string | undefined,
  elementProps: ElementProps
): ElementProps {
  // Keyed on `name`: React runs a ref callback's cleanup when its
  // identity changes, so a rename releases the old name before the next
  // layout publishes under the new one. The unmount-only effect this
  // replaces read the name from a ref and so never fired on rename,
  // stranding the old rect for `anchor()` consumers to keep reading.
  // Forwarding `ref` is part of the contract a composed target owes this
  // hook, not something the library can work around: the rect is
  // module-global state whose only removal path is the ref cleanup, so a
  // target that forwards onLayout but drops `ref` would register a rect
  // nothing could ever remove. Gating publication on the ref makes both
  // halves share one fate, turning an unfixable leak into an inert
  // feature plus a dev warning naming what the target must do.
  const attached = React.useRef(false);
  const ref = useComposedRef<unknown>(
    () => {
      attached.current = true;
      return () => {
        attached.current = false;
        if (name !== undefined) removeAnchor(name);
      };
    },
    elementProps.ref,
    [name]
  );
  if (name === undefined) return elementProps;
  const userOnLayout = elementProps.onLayout;
  const onLayout = (e: { nativeEvent?: { layout?: AnchorRect } } | null | undefined) => {
    const l = e?.nativeEvent?.layout;
    if (l) {
      if (attached.current) {
        setAnchorRect(name, { x: l.x, y: l.y, width: l.width, height: l.height });
      } else if (__DEV__) {
        warnOnce(
          'native-anchor-name-ref-dropped',
          `anchor-name: ${name} is inactive because the styled component never received a ref. A component that renders its own host without forwarding \`ref\` cannot participate. Forward the ref to the host element, or move anchor-name onto one that does.`,
          name
        );
      }
    }
    if (typeof userOnLayout === 'function') userOnLayout(e);
  };
  return { ...elementProps, onLayout, ref };
}
