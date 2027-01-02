/**
 * Consolidated render-state context for the native dynamic path.
 *
 * Carries the tree-pushed state v7's resolver needs in one provider:
 *
 *   - `container`: nearest + named CSS Container Query ancestors.
 *     Added by a component that declares `container-type`.
 *   - `cascade`: the per-tree-position style values downstream
 *     resolvers need to interpret cascade-dependent units and
 *     keywords (`em`, `lh`, `rlh`, `text-align: start | end`).
 *
 * Every styled component (outside server components) renders a provider
 * carrying its own value. A component that sets neither field passes the
 * value it read, so its consumers do not re-render.
 *
 * Why one consolidated context (rather than one per concern):
 *   - All fields update from in-tree Providers, not external
 *     subscriptions (those flow via `useMediaEnv`'s
 *     useSyncExternalStore).
 *   - Every consumer reads both fields. Splitting wouldn't reduce
 *     re-renders.
 *   - One stable object reference per distinct pair of field values keeps
 *     context consumers from re-rendering when neither field changed.
 *
 * Theme stays in `ThemeContext` (`models/ThemeProvider`): it's the
 * public ergonomic surface (`<ThemeProvider theme={…}>`) and the
 * public-API contract is worth preserving across the v7 reshape.
 *
 * Media + viewport env (width, color scheme, reduce-motion, font
 * scale) flow through `useMediaEnv` because they're external state,
 * not React-tree state.
 */
import React from 'react';
import type { FixedPortalHostStore } from './fixedPortal';
import type { ParentContextValue, SiblingInfo, SiblingsList } from './ParentContext';
import type { ScrollTimelineContextValue, ScrollTimelineEntry } from './scrollTimeline';
import type { SafeAreaInsets } from './transform/polyfills/resolvers';

/** One CSS Container Query ancestor's published metrics. */
export interface ContainerEntry {
  height: number;
  name?: string | undefined;
  width: number;
}

export interface ContainerContextValue {
  /** Map of named CSS Container Query ancestors up the tree. */
  named: Readonly<Record<string, ContainerEntry>>;
  /** Nearest unnamed CSS Container Query ancestor, if any. */
  nearest: ContainerEntry | null;
}

const EMPTY_NAMED: Readonly<Record<string, ContainerEntry>> = Object.freeze({});

const EMPTY_CONTAINER_CTX: ContainerContextValue = Object.freeze({
  named: EMPTY_NAMED,
  nearest: null,
});

const EMPTY_STR_ARRAY: ReadonlyArray<string> = Object.freeze([]);
const EMPTY_SIBLING_ENTRIES: ReadonlyArray<SiblingInfo> = Object.freeze([]);

export const EMPTY_SIBLINGS: SiblingsList = Object.freeze({ entries: EMPTY_SIBLING_ENTRIES });

export const DEFAULT_PARENT_CONTEXT: ParentContextValue = {
  ancestors: EMPTY_STR_ARRAY,
  parentId: null,
  parentTarget: null,
  prevSiblingId: null,
  prevSiblings: EMPTY_STR_ARRAY,
  prevSiblingsCount: 0,
  prevSiblingTarget: null,
  siblingIndex: -1,
  siblingIndexOfType: -1,
  siblings: EMPTY_SIBLINGS,
  totalSiblings: 0,
  totalSiblingsOfType: 0,
};

const EMPTY_NAMED_TIMELINES: Record<string, ScrollTimelineEntry> = Object.freeze({});

export const DEFAULT_SCROLL_TIMELINES: ScrollTimelineContextValue = Object.freeze({
  named: EMPTY_NAMED_TIMELINES,
  nearest: null,
});

export interface NativeCascadeValues {
  /** Inherited foreground color. Anchors `currentColor` and `Text` inheritance. */
  color?: string;
  /** Scoped `color-scheme` override (`'light' | 'dark'`), or `null` to defer to OS. */
  colorScheme?: 'light' | 'dark' | null;
  /** Parent's resolved font-size in px. Anchors `em` resolution. */
  fontSize: number;
  /** Inherited font-family. */
  fontFamily?: string;
  /** Inherited font-style. */
  fontStyle?: string;
  /** Inherited font-weight. */
  fontWeight?: string | number;
  /** Inherited letter-spacing in px. */
  letterSpacing?: number;
  /**
   * Parent's resolved line-height in px. Anchors `lh` resolution. RN's
   * `lineHeight` is always px once resolved, even when the source CSS
   * used a unitless multiplier (the resolver multiplies at compile time).
   */
  lineHeight: number;
  /** Root font size; anchors `rem` and `rlh`. */
  rootFontSize: number;
  /**
   * Inherited writing direction. Anchors `text-align: start | end`
   * resolution under horizontal-tb.
   */
  direction: 'ltr' | 'rtl';
  /** Inherited text-align. */
  textAlign?: string;
  /** Inherited text-transform. */
  textTransform?: string;
  /**
   * CSS custom properties contributed by every ancestor on the path to
   * the root, deep-merged so the nearest ancestor wins. Anchors `var()`
   * substitution at render time.
   * @internal
   */
  customProperties?: ReadonlyMap<string, string>;
  /**
   * Published by a `display: grid` container so its direct children can
   * size themselves. `ownerId` is the container's `styledComponentId`;
   * only children whose `parentId` equals it are grid items (the spec's
   * direct-children rule). `contentWidth` is the measured content-box
   * width in dp, `0` before the first layout.
   * @internal
   */
  grid?: {
    ownerId: string;
    columns: number;
    columnGap: number;
    rowGap: number;
    contentWidth: number;
  };
}

export interface NativeStyleContextValue {
  cascade: NativeCascadeValues;
  container: ContainerContextValue;
  fixedPortal: FixedPortalHostStore | null;
  parent: ParentContextValue;
  safeAreaInsets: SafeAreaInsets | null;
  scrollTimeline: ScrollTimelineContextValue;
}

export const DEFAULT_CASCADE: NativeCascadeValues = {
  direction: 'ltr',
  fontSize: 16,
  lineHeight: 24,
  rootFontSize: 16,
};

export const DEFAULT_NATIVE_STYLE: NativeStyleContextValue = {
  cascade: DEFAULT_CASCADE,
  container: EMPTY_CONTAINER_CTX,
  fixedPortal: null,
  parent: DEFAULT_PARENT_CONTEXT,
  safeAreaInsets: null,
  scrollTimeline: DEFAULT_SCROLL_TIMELINES,
};

const NATIVE_STYLE_CTX_KEY = Symbol.for('styled-components.native.styleContext');
const globalWithCtx = globalThis as Record<symbol, unknown>;

export const NativeStyleContext: React.Context<NativeStyleContextValue> =
  (globalWithCtx[NATIVE_STYLE_CTX_KEY] as React.Context<NativeStyleContextValue> | undefined) ??
  ((globalWithCtx[NATIVE_STYLE_CTX_KEY] =
    React.createContext<NativeStyleContextValue>(
      DEFAULT_NATIVE_STYLE
    )) as React.Context<NativeStyleContextValue>);

/**
 * The nearest styled ancestor's container entries and cascade values at its
 * current state (its press state, for a `Pressable`). The returned object is
 * the same until one of those values changes.
 */
export function useNativeStyleContext(): NativeStyleContextValue {
  return React.useContext(NativeStyleContext);
}
