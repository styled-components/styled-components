import React from 'react';
import type { Dict, NativeTarget } from '../types';
import type { AnimatedInterpolationNode, AnimatedValue } from './animation/animatedTypes';
import type {
  AnimationDescriptor,
  RangeBoundary,
  TimelineAxis,
  TimelineRangeName,
  ViewSubjectLayout,
} from './animation/types';
import { resolveRangeBoundary, type NamedRangeRect } from './animation/range';
import { useComposedRef, type ElementProps } from './composeRef';
import {
  DEFAULT_SCROLL_TIMELINES,
  NativeStyleContext,
  type NativeStyleContextValue,
} from './NativeStyleContext';
import { warnOnce } from './transform/dev';
import { getRN } from './responsive';
import { isDebugEnabled } from './animation/debug';

/**
 * Debug trace, enabled via `setAnimationDebug(true)`. Shares the
 * `[sc/anim]` prefix with the animation adapter so one grep catches the
 * whole motion pipeline in Metro / Hermes inspector.
 */
function dbg(tag: string, ...args: unknown[]): void {
  console.log('[sc/anim]', tag, ...args);
}

/**
 * Imperative surface of a scroll host. ScrollView and FlatList
 * expose different subsets, so every member is optional.
 */
export interface ScrollHost {
  getNativeScrollRef?: () => unknown;
  getScrollableNode?: () => unknown;
  getScrollResponder?: () => {
    scrollTo?: (options: { animated: boolean; x?: number; y?: number }) => void;
  } | null;
  scrollTo?: (options: { animated: boolean; x?: number; y?: number }) => void;
  scrollToOffset?: (options: { animated: boolean; offset: number }) => void;
}

function isScrollHost(inst: unknown): inst is ScrollHost {
  return typeof inst === 'object' && inst !== null;
}

/** The fields the layout handlers read; tolerant of partial events. */
type LayoutEventLike =
  | {
      nativeEvent?: {
        layout?: { height: number; width: number; x: number; y: number };
      };
    }
  | null
  | undefined;

/** The fields the scroll handler reads; tolerant of partial events. */
type ScrollEventLike =
  | {
      nativeEvent?: {
        contentOffset?: { x?: number; y?: number };
        contentSize?: { height?: number; width?: number };
        layoutMeasurement?: { height?: number; width?: number };
      };
    }
  | null
  | undefined;

/**
 * Live state for one scroll progress timeline, published by a styled
 * scroll container. `offsetX` / `offsetY` are Animated.Values updated
 * from scroll events without re-rendering; the extents are plain
 * numbers whose changes re-publish the context value so consumers
 * rebuild their interpolations against the new scroll distance.
 */
export interface ScrollTimelineEntry {
  /** Animated.Value tracking contentOffset.x. */
  offsetX: AnimatedValue;
  /** Animated.Value tracking contentOffset.y. */
  offsetY: AnimatedValue;
  /**
   * UI-thread twins of offsetX / offsetY, mapped from the scroller's
   * native scroll event so native-driver-eligible interpolations
   * (opacity, transforms) keep pace with the finger. Kept SEPARATE from
   * the JS pair: a native-tagged value poisons every interpolation
   * chained off it, and layout-prop interpolations (width, colors) would
   * error with "not supported by native animated module". The JS scroll
   * handler echoes the same offsets into these via setValue ONLY until
   * the native event attaches (see nativeAttached), which keeps the
   * JS-side shadow readable in test renderers and pre-attachment
   * renders.
   */
  offsetXNative: AnimatedValue;
  offsetYNative: AnimatedValue;
  /** True when this host can drive the native pair from the UI thread. */
  nativeDriven: boolean;
  /**
   * Set once the native scroll event is attached (a real view tag
   * resolved). From then on the JS handler must NOT echo into the native
   * pair: each echo fires the JS-side update callback, re-rendering the
   * Animated consumer, and on the new architecture every such commit
   * rewrites the view with a one-frame-stale style snapshot, exactly
   * the JS-fights-native wobble the native pair exists to eliminate.
   */
  nativeAttached: boolean;
  /** Scrollable overflow minus container size, per axis. 0 = inactive. */
  extentX: number;
  extentY: number;
  /** Scrollport size per axis; view progress timelines need it to place
   *  the subject's visibility range. 0 = not yet measured. */
  viewportW: number;
  viewportH: number;
  /** Declared axis when this entry backs a named timeline. */
  axis: TimelineAxis;
  /**
   * Clone registry for `position: sticky` children. Each sticky child
   * publishes a layout-pinned twin of its rendered element; the
   * scroller's overlay host subscribes and renders them outside the
   * scrolling coordinate space.
   */
  stickyClones: StickyCloneRegistry;
  /**
   * `scroll-snap-align` children register their measured layout here;
   * the scroll container derives `snapToOffsets` from the registry.
   */
  snapTargets: SnapTargetRegistry;
  /** Scrollport `scroll-padding` edges for snap alignment and `auto` view insets. */
  scrollPadding: ScrollEdges;
  /** Active settled snap child id per axis for `:snapped` / `:snapped-x` / `:snapped-y`. */
  snapped: SnappedState;
  /** Ordered resting positions of `position: sticky` siblings for push-off. */
  stickyPositions: StickyPositionRegistry;
  /** Named view timelines registered by subject descendants (`view-timeline-name`). */
  viewTimelines: Map<string, NamedViewTimeline>;
  /** Listener/version registry bumped when `viewTimelines` changes. */
  viewTimelineRegistry: VersionedRegistry;
  /** Host instance captured by the publisher's composed ref; the snap
   *  settle corrector drives its imperative scrollTo through this. */
  host: ScrollHost | null;
}

/** 4-edge box offsets used by `scroll-padding` and `scroll-margin`. */
export interface ScrollEdges {
  bottom: number;
  left: number;
  right: number;
  top: number;
}

const ZERO_EDGES: ScrollEdges = Object.freeze({ bottom: 0, left: 0, right: 0, top: 0 });

/** Active settled snap target identifier per axis. */
export interface SnappedState {
  listeners: Set<() => void>;
  version: number;
  x: string | null;
  y: string | null;
}

/** Measured layout metadata for a named `view-timeline` subject. */
export interface NamedViewTimeline {
  axis: TimelineAxis;
  inset: string | null;
  subject: ViewSubjectLayout | null;
}

export interface StickyPositionEntry {
  height: number;
  top: number;
  y: number;
}

export interface StickyPositionRegistry {
  listeners: Set<() => void>;
  positions: Map<number, StickyPositionEntry>;
  version: number;
}

export interface SnapTargetEntry {
  align: string;
  childId?: string;
  h: number;
  margin?: ScrollEdges;
  stop: boolean;
  w: number;
  x: number;
  y: number;
}

export interface SnapTargetRegistry {
  listeners: Set<() => void>;
  targets: Map<object, SnapTargetEntry>;
  version: number;
}

export interface StickyCloneRegistry {
  clones: Map<number, React.ReactElement>;
  listeners: Set<() => void>;
  version: number;
}

/** Common listener/version shape of the per-entry registries. */
export interface VersionedRegistry {
  listeners: Set<() => void>;
  version: number;
}

function notifyRegistry(registry: VersionedRegistry): void {
  registry.version++;
  registry.listeners.forEach(l => l());
}

const noopUnsubscribe = () => {};

/** Re-render the caller whenever the registry's version bumps. Both
 *  callbacks are memoized on the registry so React reuses the
 *  subscription instead of scheduling a passive effect per render. */
export function useRegistryVersion(registry: VersionedRegistry | null): number {
  const subscribe = React.useCallback(
    (cb: () => void) => {
      if (registry === null) return noopUnsubscribe;
      registry.listeners.add(cb);
      return () => {
        registry.listeners.delete(cb);
      };
    },
    [registry]
  );
  const getVersion = React.useCallback(
    () => (registry === null ? 0 : registry.version),
    [registry]
  );
  return React.useSyncExternalStore(subscribe, getVersion, getVersion);
}

export type { ViewSubjectLayout };

export interface ScrollTimelineContextValue {
  /** Nearest ancestor styled scroll container's timeline. */
  nearest: ScrollTimelineEntry | null;
  /** Named timelines in scope (`scroll-timeline-name` ancestors). */
  named: Record<string, ScrollTimelineEntry>;
}

export { DEFAULT_SCROLL_TIMELINES };

export function createScrollTimelineEntry(axis: TimelineAxis): ScrollTimelineEntry | null {
  const Animated = getRN().Animated;
  if (!Animated) return null;
  const offsetX = new Animated.Value(0);
  const offsetY = new Animated.Value(0);
  const nativeDriven = typeof Animated.attachNativeEvent === 'function';
  return {
    offsetX,
    offsetY,
    offsetXNative: nativeDriven ? new Animated.Value(0) : offsetX,
    offsetYNative: nativeDriven ? new Animated.Value(0) : offsetY,
    nativeDriven,
    nativeAttached: false,
    extentX: 0,
    extentY: 0,
    viewportW: 0,
    viewportH: 0,
    axis,
    stickyClones: { clones: new Map(), listeners: new Set(), version: 0 },
    stickyPositions: { listeners: new Set(), positions: new Map(), version: 0 },
    snapTargets: { listeners: new Set(), targets: new Map(), version: 0 },
    scrollPadding: ZERO_EDGES,
    snapped: { listeners: new Set(), version: 0, x: null, y: null },
    viewTimelines: new Map(),
    viewTimelineRegistry: { listeners: new Set(), version: 0 },
    host: null,
  };
}

/** Register or update a named view timeline on the scroller entry. */
export function registerViewTimeline(
  entry: ScrollTimelineEntry,
  name: string,
  spec: NamedViewTimeline
): void {
  const prev = entry.viewTimelines.get(name);
  const sameSubject =
    prev !== undefined &&
    (prev.subject === spec.subject ||
      (prev.subject !== null &&
        spec.subject !== null &&
        prev.subject.x === spec.subject.x &&
        prev.subject.y === spec.subject.y &&
        prev.subject.width === spec.subject.width &&
        prev.subject.height === spec.subject.height));
  if (prev !== undefined && prev.axis === spec.axis && prev.inset === spec.inset && sameSubject) {
    return;
  }
  entry.viewTimelines.set(name, spec);
  notifyRegistry(entry.viewTimelineRegistry);
}

/** Remove a named view timeline from the scroller entry. */
export function unregisterViewTimeline(entry: ScrollTimelineEntry, name: string): void {
  if (entry.viewTimelines.delete(name)) {
    notifyRegistry(entry.viewTimelineRegistry);
  }
}

function parseInsetValue(raw: string, viewport: number, autoFallback: number): number {
  const s = raw.trim().toLowerCase();
  if (s === 'auto') return autoFallback;
  if (s === '0') return 0;
  if (s.endsWith('%')) {
    const n = Number.parseFloat(s.slice(0, -1));
    return Number.isFinite(n) ? (n / 100) * viewport : autoFallback;
  }
  if (s.endsWith('px') || s.endsWith('dp') || s.endsWith('pt')) {
    const n = Number.parseFloat(s.slice(0, -2));
    return Number.isFinite(n) ? n : autoFallback;
  }
  const n = Number.parseFloat(s);
  return Number.isFinite(n) ? n : autoFallback;
}

/** Parse a `view-timeline-inset` string into `[startPx, endPx]`. */
function parseViewTimelineInset(
  inset: string | null,
  viewport: number,
  autoStart: number,
  autoEnd: number
): [number, number] {
  if (inset === null || inset === '') return [autoStart, autoEnd];
  const parts = inset.trim().split(/\s+/);
  const start = parseInsetValue(parts[0], viewport, autoStart);
  const end = parts.length > 1 ? parseInsetValue(parts[1], viewport, autoEnd) : start;
  return [start, end];
}

/** block → y, inline → x; horizontal-tb is Yoga's only writing mode. */
function isHorizontalAxis(axis: TimelineAxis): boolean {
  return axis === 'inline' || axis === 'x';
}

export function axisOffsetNode(
  entry: ScrollTimelineEntry,
  axis: TimelineAxis,
  preferNative?: boolean
): AnimatedValue {
  if (preferNative === true && entry.nativeDriven) {
    return isHorizontalAxis(axis) ? entry.offsetXNative : entry.offsetYNative;
  }
  return isHorizontalAxis(axis) ? entry.offsetX : entry.offsetY;
}

export function axisExtent(entry: ScrollTimelineEntry, axis: TimelineAxis): number {
  return isHorizontalAxis(axis) ? entry.extentX : entry.extentY;
}

/**
 * Resolve an animation descriptor's timeline reference against the
 * published timelines. Returns the entry plus the effective axis, or
 * `null` for inactive timelines (no scroller in scope, unsupported
 * scroller keyword, unknown name).
 */
export function resolveTimelineEntry(
  desc: AnimationDescriptor,
  timelines: ScrollTimelineContextValue
): { entry: ScrollTimelineEntry; axis: TimelineAxis } | null {
  const timeline = desc.timeline;
  if (timeline.kind === 'scroll') {
    if (timeline.scroller !== 'nearest') {
      if (__DEV__) {
        warnOnce(
          'native-scroll-timeline-scroller-unsupported',
          `\`animation-timeline: scroll(${timeline.scroller})\` is not supported on React Native. Use \`scroll(nearest)\` (the default) inside a styled ScrollView, or a named timeline via \`scroll-timeline-name\`.`,
          timeline.scroller
        );
      }
      return null;
    }
    const entry = timelines.nearest;
    return entry === null ? null : { entry, axis: timeline.axis };
  }
  if (timeline.kind === 'named') {
    const entry = timelines.named[timeline.name];
    if (entry !== undefined) return { entry, axis: entry.axis };
    const nearest = timelines.nearest;
    if (nearest !== null) {
      const view = nearest.viewTimelines.get(timeline.name);
      if (view !== undefined) return { entry: nearest, axis: view.axis };
    }
    return null;
  }
  if (timeline.kind === 'view') {
    const entry = timelines.nearest;
    return entry === null ? null : { entry, axis: timeline.axis };
  }
  return null;
}

/**
 * Build the Animated node producing this animation's progress (0..1)
 * from a scroll timeline entry. Applies the attachment range and the
 * iteration/direction mapping over the finite range. Returns `null`
 * when the timeline is inactive (zero extent, empty range, infinite
 * iterations).
 */
export function buildScrollProgressNode(
  desc: AnimationDescriptor,
  entry: ScrollTimelineEntry,
  axis: TimelineAxis,
  viewSubject?: ViewSubjectLayout | null,
  preferNative?: boolean
): AnimatedInterpolationNode | null {
  const extent = axisExtent(entry, axis);

  // Scroll-offset px positions the progress interpolation maps to 0 / 1.
  let basePx0: number;
  let basePx1: number;
  const namedView =
    desc.timeline.kind === 'named' ? entry.viewTimelines.get(desc.timeline.name) : undefined;
  const isView = desc.timeline.kind === 'view' || namedView !== undefined;
  if (isView) {
    const effectiveSubject =
      namedView !== undefined ? (namedView.subject ?? viewSubject) : viewSubject;
    const effectiveInset =
      desc.timeline.kind === 'view' ? desc.timeline.inset : (namedView?.inset ?? null);
    const horizontal = isHorizontalAxis(axis);
    const vp = horizontal ? entry.viewportW : entry.viewportH;
    // Inactive until the scroller viewport and the subject have measured.
    if (!(vp > 0) || effectiveSubject === null || effectiveSubject === undefined) return null;
    const autoStart = horizontal ? entry.scrollPadding.left : entry.scrollPadding.top;
    const autoEnd = horizontal ? entry.scrollPadding.right : entry.scrollPadding.bottom;
    const [insetStart, insetEnd] = parseViewTimelineInset(effectiveInset, vp, autoStart, autoEnd);
    const effVp = vp - insetStart - insetEnd;
    const so = horizontal ? effectiveSubject.x : effectiveSubject.y;
    const sh = horizontal ? effectiveSubject.width : effectiveSubject.height;
    // Cover range in scroll offsets: starts when the subject's start edge
    // meets the visibility range's end edge (so - (vp - insetEnd)), ends
    // when its end edge leaves the visibility range's start edge
    // (so + sh - insetStart). With d = effVp the coincidence offsets
    // reduce to contain = [min(effVp, sh), max(effVp, sh)].
    const coverStart = so - vp + insetEnd;
    const coverLen = sh + effVp;
    // "If the 0% position and 100% position coincide ... the timeline is
    // inactive."
    if (!(coverLen > 0)) return null;
    const lo = Math.min(effVp, sh);
    const hi = Math.max(effVp, sh);
    const named: Partial<Record<TimelineRangeName, NamedRangeRect>> = {
      cover: { startPx: 0, endPx: coverLen },
      contain: { startPx: lo, endPx: hi },
      entry: { startPx: 0, endPx: lo },
      exit: { startPx: hi, endPx: coverLen },
      'entry-crossing': { startPx: 0, endPx: sh },
      'exit-crossing': { startPx: effVp, endPx: effVp + sh },
      scroll: { startPx: -coverStart, endPx: extent - coverStart },
    };
    const r0 = resolveRangeBoundary(desc.rangeStart, true, coverLen, named);
    const r1 = resolveRangeBoundary(desc.rangeEnd, false, coverLen, named);
    if (r0 === null || r1 === null || r1 <= r0) return null;
    basePx0 = coverStart + r0 * coverLen;
    basePx1 = coverStart + r1 * coverLen;
  } else {
    if (!(extent > 0)) return null;
    const r0 = resolveRangeBoundary(desc.rangeStart, true, extent, null);
    const r1 = resolveRangeBoundary(desc.rangeEnd, false, extent, null);
    if (r0 === null || r1 === null || r1 <= r0) return null;
    basePx0 = r0 * extent;
    basePx1 = r1 * extent;
  }

  const count = desc.iterationCount;
  if (!Number.isFinite(count)) {
    // Scroll-driven timelines are finite; an infinite iteration count
    // yields zero-duration iterations per spec, i.e. nothing to render.
    if (__DEV__) {
      warnOnce(
        'native-scroll-timeline-infinite-iterations',
        `The scroll-driven animation "${desc.name}" declares \`animation-iteration-count: infinite\`, which produces zero-length iterations on a finite timeline. Use a finite iteration count.`,
        desc.name
      );
    }
    return null;
  }
  if (count <= 0) return null;

  let progress = axisOffsetNode(entry, axis, preferNative).interpolate({
    inputRange: [basePx0, basePx1],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });

  const reverseAll = desc.direction === 'reverse' || desc.direction === 'alternate-reverse';
  const alternates = desc.direction === 'alternate' || desc.direction === 'alternate-reverse';

  if (count !== 1 || reverseAll) {
    // Map whole-range progress through the iteration structure: each
    // iteration spans 1/count of the range; alternate flips odd cycles.
    // Discontinuities (sawtooth resets) need an epsilon step because
    // interpolation input ranges must be monotonic.
    const inputRange: number[] = [];
    const outputRange: number[] = [];
    const whole = Math.ceil(count);
    const EPS = 1e-6;
    for (let k = 0; k < whole; k++) {
      const startP = k / count;
      const endP = Math.min((k + 1) / count, 1);
      if (endP - startP <= 1e-9) continue;
      const localEnd = Math.min(count - k, 1);
      let outStart = 0;
      let outEnd = localEnd;
      const flipped = reverseAll !== (alternates && k % 2 === 1);
      if (flipped) {
        outStart = 1;
        outEnd = 1 - localEnd;
      }
      if (inputRange.length > 0) {
        const prevOut = outputRange[outputRange.length - 1];
        if (prevOut !== outStart) {
          const step = Math.min(EPS, (endP - startP) * 0.5);
          inputRange.push(startP + step);
          outputRange.push(outStart);
        }
      } else {
        inputRange.push(startP);
        outputRange.push(outStart);
      }
      inputRange.push(endP);
      outputRange.push(outEnd);
    }
    progress = progress.interpolate({
      inputRange,
      outputRange,
      extrapolate: 'clamp',
    });
  }

  return progress;
}

/** Component names whose host views emit scroll events RN-side. */
const SCROLLABLE_TARGETS = new Set([
  'ScrollView',
  'FlatList',
  'SectionList',
  'VirtualizedList',
  'AnimatedScrollView',
]);

export function isScrollableTargetName(name: string | undefined): boolean {
  return name !== undefined && SCROLLABLE_TARGETS.has(name);
}

/** Parent-relative rectangle of a scroller, used to position the overlay host. */
type PublisherFrame = { h: number; w: number; x: number; y: number };

interface PublisherState {
  entry: ScrollTimelineEntry | null;
  contentW: number;
  contentH: number;
  /** Parent-relative frame of the scroller; positions the overlay host. */
  frame: PublisherFrame | null;
  viewportW: number;
  viewportH: number;
}

/**
 * Drive the entry's offsets from the UI thread as well: native-driver
 * interpolations (opacity / transform keyframes) then keep pace with the
 * finger instead of trailing the JS thread. The JS onScroll still runs
 * for extent bookkeeping, layout-prop interpolations, and anything
 * reading the values from JS; its setValue echo writes the value the
 * native mapping already applied for that event, so it is a steady-state
 * no-op (under JS jank it can momentarily rewind one frame, corrected by
 * the next UI-thread event - strictly better than the pure-JS path that
 * lagged continuously).
 *
 * Takes the committed host instance rather than looking one up, which is
 * what lets the caller run this from a ref callback: resolving a view tag
 * requires a mounted host, and a parameter states that where a dependency
 * array could only assume it.
 *
 * Returns the detach, or undefined when no native mapping was made.
 */
export function attachNativeScrollMapping(
  entry: ScrollTimelineEntry,
  inst: unknown
): (() => void) | undefined {
  const trace = __DEV__ && isDebugEnabled();
  if (!entry.nativeDriven) {
    if (trace) dbg('scroll-timeline attach: skipped, entry is not native-driven');
    return undefined;
  }
  const rn = getRN();
  const Animated = rn.Animated;
  if (!Animated || typeof Animated.attachNativeEvent !== 'function') {
    if (trace) dbg('scroll-timeline attach: skipped, Animated.attachNativeEvent unavailable');
    return undefined;
  }
  if (!isScrollHost(inst)) {
    if (trace) dbg('scroll-timeline attach: skipped, host ref is empty');
    return undefined;
  }
  // Prefer the host component ref like RN's own sticky-header attach;
  // attachNativeEvent resolves the tag via findNodeHandle internally
  // and SILENTLY no-ops when it can't, so pre-resolve in dev to make
  // a failed attachment loud instead of a quiet JS-paced fallback.
  const node =
    typeof inst.getNativeScrollRef === 'function'
      ? inst.getNativeScrollRef()
      : typeof inst.getScrollableNode === 'function'
        ? inst.getScrollableNode()
        : inst;
  if (node == null) {
    if (trace) dbg('scroll-timeline attach: skipped, scrollable node is empty');
    return undefined;
  }
  // Pre-resolve the tag: attachNativeEvent silently no-ops on a null
  // tag (after native-tagging the values), which would leave the echo
  // disabled with nothing driving the native pair. Test renderers
  // resolve no tags, so they keep the echo and stay observable.
  // Fabric public instances carry the tag directly, so a field read is
  // the whole resolution; `getRN()` deliberately exposes no
  // `findNodeHandle` to fall back to.
  const tag = resolveNativeViewTag(node);
  if (tag === null) {
    if (trace) dbg('scroll-timeline attach: no native view tag on the scroll host');
    if (__DEV__ && !isJestLikeHost()) {
      warnOnce(
        'native-scroll-timeline-attach-failed',
        'a styled scroll container could not be tracked, so its scroll-driven animations and position: sticky children may visibly trail fast scrolling. Make sure the styled scroll component forwards its `ref` to the underlying scroll view.',
        'attach'
      );
    }
    return undefined;
  }
  try {
    const sub = Animated.attachNativeEvent(node, 'onScroll', [
      { nativeEvent: { contentOffset: { x: entry.offsetXNative, y: entry.offsetYNative } } },
    ]);
    entry.nativeAttached = true;
    if (trace) dbg('scroll-timeline attach: ok, native scroll event attached to tag', tag);
    return () => {
      entry.nativeAttached = false;
      if (isDebugEnabled() && __DEV__) dbg('scroll-timeline attach: detached from tag', tag);
      sub.detach();
    };
  } catch (e) {
    if (trace) dbg('scroll-timeline attach: attachNativeEvent threw', e);
    // Hosts without native animated support (test renderers, exotic
    // scrollables) keep the JS-driven path.
    if (__DEV__) {
      warnOnce(
        'native-scroll-timeline-attach-failed',
        'a styled scroll container could not be tracked' +
          (e instanceof Error ? ` (${e.message})` : '') +
          ', so its scroll-driven animations and position: sticky children may visibly trail fast scrolling. Make sure the styled scroll component forwards its `ref` to the underlying scroll view.',
        'threw'
      );
    }
    return undefined;
  }
}

/**
 * Render-path hook for styled scroll containers: tracks offsets and
 * extents from the scroller's own events and returns the next
 * `ScrollTimelineContextValue` (or `null` when inactive) along with the
 * optional `StickyOverlayHost` element so the caller can fold the timeline
 * directly into the single `NativeStyleContext.Provider`.
 *
 * Hook order is unconditional; `active` only gates the prop work, so
 * non-scroller components pay two refs, a state slot, and a context
 * read.
 */
export function useScrollTimelinePublisher(
  active: boolean,
  namedDecl: { name: string; axis: TimelineAxis } | undefined,
  elementProps: ElementProps
): [
  ElementProps,
  ScrollTimelineContextValue | null,
  ScrollTimelineEntry | null,
  React.ReactElement | null,
] {
  const parent = React.useContext(NativeStyleContext).scrollTimeline;
  const stateRef = React.useRef<PublisherState | null>(null);
  const [version, setVersion] = React.useState(0);

  const axis = namedDecl?.axis ?? 'block';
  if (active && stateRef.current === null) {
    stateRef.current = {
      entry: createScrollTimelineEntry(axis),
      contentW: 0,
      contentH: 0,
      frame: null,
      viewportW: 0,
      viewportH: 0,
    };
  }
  const state = stateRef.current;
  const entry = active ? (state?.entry ?? null) : null;
  if (entry !== null && entry.axis !== axis) {
    entry.axis = axis;
  }
  const horizontal = elementProps.horizontal === true;
  const hostAttachRef = useComposedRef<unknown>(
    inst => {
      if (entry === null) return noopUnsubscribe;
      entry.host = isScrollHost(inst) ? inst : null;
      const detach = attachNativeScrollMapping(entry, inst);
      const inactiveAxis = horizontal ? 'y' : 'x';
      if (entry.snapped[inactiveAxis] !== null) {
        setSnappedChild(entry, inactiveAxis, null);
      }
      const activeAxis = horizontal ? 'x' : 'y';
      const viewport = horizontal ? entry.viewportW : entry.viewportH;
      if (entry.snapTargets.targets.size > 0 && viewport > 0) {
        const offsetNode = horizontal ? entry.offsetX : entry.offsetY;
        const curOff = typeof offsetNode.__getValue === 'function' ? offsetNode.__getValue() : 0;
        updateSnappedState(
          entry,
          activeAxis,
          curOff,
          viewport,
          horizontal ? entry.extentX : entry.extentY
        );
      }
      return () => {
        if (detach !== undefined) detach();
        entry.host = null;
      };
    },
    elementProps.ref,
    [entry, horizontal]
  );
  const viewTimelineVersion = useRegistryVersion(
    entry !== null ? entry.viewTimelineRegistry : null
  );
  const name = namedDecl?.name;
  // Identity changes only when extents bump `version` (or scope inputs
  // move), so descendants' context subscriptions stay stable across
  // unrelated scroller re-renders.
  const contextValue = React.useMemo<ScrollTimelineContextValue | null>(
    () =>
      entry === null
        ? null
        : {
            nearest: entry,
            named: name !== undefined ? { ...parent.named, [name]: entry } : parent.named,
          },
    [axis, entry, name, parent, version, viewTimelineVersion]
  );

  if (!active || state === null || entry === null || contextValue === null) {
    return [elementProps, null, null, null];
  }

  const refreshExtents = () => {
    const extentX = Math.max(0, state.contentW - state.viewportW);
    const extentY = Math.max(0, state.contentH - state.viewportH);
    if (
      extentX !== entry.extentX ||
      extentY !== entry.extentY ||
      state.viewportW !== entry.viewportW ||
      state.viewportH !== entry.viewportH
    ) {
      entry.extentX = extentX;
      entry.extentY = extentY;
      entry.viewportW = state.viewportW;
      entry.viewportH = state.viewportH;
      setVersion(v => v + 1);
    }
    const axis = horizontal ? 'x' : 'y';
    const viewport = horizontal ? entry.viewportW : entry.viewportH;
    if (entry.snapTargets.targets.size > 0 && viewport > 0 && entry.snapped[axis] === null) {
      const offsetNode = horizontal ? entry.offsetX : entry.offsetY;
      const curOff = typeof offsetNode.__getValue === 'function' ? offsetNode.__getValue() : 0;
      updateSnappedState(entry, axis, curOff, viewport, horizontal ? entry.extentX : entry.extentY);
    }
  };

  const userOnScroll = elementProps.onScroll;
  const userOnLayout = elementProps.onLayout;
  const userOnContentSizeChange = elementProps.onContentSizeChange;
  const userOnMomentumScrollEnd = elementProps.onMomentumScrollEnd;
  const userOnScrollEndDrag = elementProps.onScrollEndDrag;

  const updateSnappedFromEvent = (e: ScrollEventLike) => {
    if (entry.snapTargets.targets.size === 0) return;
    const ne = e?.nativeEvent;
    if (!ne?.contentOffset) return;
    const horizontal = elementProps.horizontal === true;
    const offset = horizontal ? (ne.contentOffset.x ?? 0) : (ne.contentOffset.y ?? 0);
    const viewport = horizontal ? entry.viewportW : entry.viewportH;
    const maxOff = horizontal ? entry.extentX : entry.extentY;
    updateSnappedState(entry, horizontal ? 'x' : 'y', offset, viewport, maxOff);
  };

  const onMomentumScrollEnd = (e: ScrollEventLike) => {
    updateSnappedFromEvent(e);
    if (typeof userOnMomentumScrollEnd === 'function') userOnMomentumScrollEnd(e);
  };
  const onScrollEndDrag = (e: ScrollEventLike) => {
    updateSnappedFromEvent(e);
    if (typeof userOnScrollEndDrag === 'function') userOnScrollEndDrag(e);
  };

  const onScroll = (e: ScrollEventLike) => {
    const ne = e?.nativeEvent;
    if (ne) {
      if (ne.contentOffset) {
        const x = ne.contentOffset.x ?? 0;
        const y = ne.contentOffset.y ?? 0;
        entry.offsetX.setValue(x);
        entry.offsetY.setValue(y);
        // Echo into the native pair ONLY until the native event attaches;
        // see the nativeAttached field note.
        if (entry.nativeDriven && !entry.nativeAttached) {
          entry.offsetXNative.setValue(x);
          entry.offsetYNative.setValue(y);
        }
      }
      if (ne.contentSize && ne.layoutMeasurement) {
        state.contentW = ne.contentSize.width ?? state.contentW;
        state.contentH = ne.contentSize.height ?? state.contentH;
        state.viewportW = ne.layoutMeasurement.width ?? state.viewportW;
        state.viewportH = ne.layoutMeasurement.height ?? state.viewportH;
        refreshExtents();
      }
    }
    if (typeof userOnScroll === 'function') userOnScroll(e);
  };
  const onLayout = (e: LayoutEventLike) => {
    const l = e?.nativeEvent?.layout;
    if (l) {
      state.viewportW = l.width;
      state.viewportH = l.height;
      const f = state.frame;
      if (f === null || f.x !== l.x || f.y !== l.y || f.w !== l.width || f.h !== l.height) {
        state.frame = { h: l.height, w: l.width, x: l.x, y: l.y };
        setVersion(v => v + 1);
      }
      refreshExtents();
    }
    if (typeof userOnLayout === 'function') userOnLayout(e);
  };
  const onContentSizeChange = (w: number, h: number) => {
    state.contentW = w;
    state.contentH = h;
    refreshExtents();
    if (typeof userOnContentSizeChange === 'function') userOnContentSizeChange(w, h);
  };

  const augmented: ElementProps = {
    ...elementProps,
    onScroll,
    onLayout,
    onContentSizeChange,
    onMomentumScrollEnd,
    onScrollEndDrag,
    ref: hostAttachRef,
  };
  if (augmented.scrollEventThrottle === undefined) augmented.scrollEventThrottle = 16;

  const stickyOverlay = React.createElement(StickyOverlayHost, {
    frame: state.frame,
    registry: entry.stickyClones,
  });
  return [augmented, contextValue, entry, stickyOverlay];
}

let viewComponentCache: NativeTarget | 'View' | null = null;
function getViewComponent(): NativeTarget | 'View' {
  if (viewComponentCache !== null) return viewComponentCache;
  let view: NativeTarget | 'View' = 'View';
  try {
    view = require('react-native').View ?? 'View';
  } catch {}
  viewComponentCache = view;
  return view;
}

/**
 * Sibling of a styled scroll container, absolutely positioned over its
 * measured frame, rendering the layout-pinned twins of its `position:
 * sticky` children. Being outside the scrolling coordinate space, a
 * stuck twin is stationary by construction: nothing updates per frame,
 * so it cannot trail or wobble during flings. `box-none` keeps the
 * host transparent to touches outside the twins themselves.
 */
function StickyOverlayHost(props: {
  frame: PublisherFrame | null;
  registry: StickyCloneRegistry;
}): React.ReactElement | null {
  const { frame, registry } = props;
  useRegistryVersion(registry);
  if (frame === null || registry.clones.size === 0) return null;
  return React.createElement(
    getViewComponent(),
    {
      pointerEvents: 'box-none',
      style: {
        height: frame.h,
        left: frame.x,
        overflow: 'hidden',
        position: 'absolute',
        top: frame.y,
        width: frame.w,
        zIndex: 10,
      },
    },
    ...registry.clones.values()
  );
}

const entryIds = new WeakMap<ScrollTimelineEntry, number>();
let nextEntryId = 1;

function getEntryId(entry: ScrollTimelineEntry): number {
  let id = entryIds.get(entry);
  if (id === undefined) {
    id = nextEntryId++;
    entryIds.set(entry, id);
  }
  return id;
}

function rangeBoundaryKey(b: RangeBoundary): string {
  if (b === 'normal') return 'n';
  return (b.rangeName ?? '') + ',' + b.value + b.unit + (b.calcRaw !== null ? ',' + b.calcRaw : '');
}

/**
 * Cache key for the built progress node; when any component changes,
 * the adapter rebuilds the keyframe interpolations against a fresh node.
 */
export function scrollTimelineKey(
  desc: AnimationDescriptor,
  entry: ScrollTimelineEntry,
  axis: TimelineAxis,
  viewSubject?: ViewSubjectLayout | null,
  preferNative?: boolean
): string {
  let key =
    (preferNative === true ? 'n:' : 'j:') +
    getEntryId(entry) +
    ':' +
    axisExtent(entry, axis) +
    ':' +
    axis +
    ':' +
    desc.iterationCount +
    ':' +
    desc.direction +
    ':' +
    rangeBoundaryKey(desc.rangeStart) +
    ':' +
    rangeBoundaryKey(desc.rangeEnd);
  const namedView =
    desc.timeline.kind === 'named' ? entry.viewTimelines.get(desc.timeline.name) : undefined;
  if (desc.timeline.kind === 'view' || namedView !== undefined) {
    const horizontal = isHorizontalAxis(axis);
    const vp = horizontal ? entry.viewportW : entry.viewportH;
    const subject = namedView !== undefined ? (namedView.subject ?? viewSubject) : viewSubject;
    const inset =
      desc.timeline.kind === 'view' ? (desc.timeline.inset ?? '') : (namedView?.inset ?? '');
    const so = subject ? (horizontal ? subject.x : subject.y) : -1;
    const sh = subject ? (horizontal ? subject.width : subject.height) : -1;
    const sp = entry.scrollPadding;
    key +=
      ':view:' +
      vp +
      ':' +
      so +
      ':' +
      sh +
      ':' +
      inset +
      ':' +
      sp.top +
      ',' +
      sp.right +
      ',' +
      sp.bottom +
      ',' +
      sp.left;
  }
  return key;
}

/**
 * Render-path hook for view progress subjects: captures the element's
 * layout from a composed onLayout so the adapter can place the subject
 * within its scroller's visibility range. Coordinates are
 * parent-relative, so the supported subjects are direct children of the
 * styled scroll container; deeper subjects keep an inactive timeline.
 *
 * Hook order is unconditional; `active` only gates the prop work.
 */
export function useViewTimelineSubject(
  active: boolean
): [ViewSubjectLayout | null, (props: Dict<unknown>) => Dict<unknown>] {
  const [layout, setLayout] = React.useState<ViewSubjectLayout | null>(null);
  const layoutRef = React.useRef<ViewSubjectLayout | null>(null);
  layoutRef.current = layout;

  if (!active) return [null, identityProps];

  const compose = (props: Dict<unknown>): Dict<unknown> => {
    const userOnLayout = props.onLayout;
    const onLayout = (e: LayoutEventLike) => {
      const l = e?.nativeEvent?.layout;
      if (l) {
        const prev = layoutRef.current;
        if (
          prev === null ||
          prev.x !== l.x ||
          prev.y !== l.y ||
          prev.width !== l.width ||
          prev.height !== l.height
        ) {
          setLayout({ x: l.x, y: l.y, width: l.width, height: l.height });
        }
      }
      if (typeof userOnLayout === 'function') userOnLayout(e);
    };
    return { ...props, onLayout };
  };
  return [layout, compose];
}

/**
 * `scroll-snap-align` child registration. The child reports its measured
 * layout (content-relative, so direct children of the scroll container
 * only, same constraint as view() subjects) plus its alignment into the
 * nearest styled scroll container's snap registry. The scroll container
 * derives `snapToOffsets` from the registry (see useSnapOffsets).
 */
export function useSnapTargetRegistration(
  target: { align: string; childId?: string; margin?: ScrollEdges; stop: boolean } | undefined,
  elementProps: ElementProps
): ElementProps {
  const parent = React.useContext(NativeStyleContext).scrollTimeline;
  const keyRef = React.useRef<object | null>(null);
  if (keyRef.current === null) keyRef.current = {};
  const key = keyRef.current;
  const layoutRef = React.useRef<{ h: number; w: number; x: number; y: number } | null>(null);
  const attached = React.useRef(false);

  const entry = target !== undefined ? parent.nearest : null;
  const registry = entry !== null ? entry.snapTargets : null;

  const ref = useComposedRef<unknown>(
    () => {
      attached.current = true;
      if (registry !== null && target !== undefined && layoutRef.current !== null) {
        const l = layoutRef.current;
        const nextEntry: SnapTargetEntry = {
          align: target.align,
          h: l.h,
          stop: target.stop,
          w: l.w,
          x: l.x,
          y: l.y,
        };
        if (target.childId !== undefined) nextEntry.childId = target.childId;
        if (target.margin !== undefined) nextEntry.margin = target.margin;
        registry.targets.set(key, nextEntry);
        notifyRegistry(registry);
      }
      return () => {
        attached.current = false;
        if (registry !== null && registry.targets.delete(key)) notifyRegistry(registry);
      };
    },
    elementProps.ref,
    [
      key,
      entry,
      target?.align,
      target?.stop,
      target?.childId,
      target?.margin?.top,
      target?.margin?.right,
      target?.margin?.bottom,
      target?.margin?.left,
    ]
  );
  if (target === undefined || registry === null) return elementProps;

  const userOnLayout = elementProps.onLayout;
  const onLayout = (e: LayoutEventLike) => {
    const l = e?.nativeEvent?.layout;
    if (l !== undefined) {
      layoutRef.current = { h: l.height, w: l.width, x: l.x, y: l.y };
      if (attached.current) {
        const prev = registry.targets.get(key);
        const m = target.margin;
        const pm = prev?.margin;
        const marginChanged =
          m !== pm &&
          (m === undefined ||
            pm === undefined ||
            m.top !== pm.top ||
            m.right !== pm.right ||
            m.bottom !== pm.bottom ||
            m.left !== pm.left);
        if (
          prev === undefined ||
          prev.x !== l.x ||
          prev.y !== l.y ||
          prev.w !== l.width ||
          prev.h !== l.height ||
          prev.align !== target.align ||
          prev.stop !== target.stop ||
          prev.childId !== target.childId ||
          marginChanged
        ) {
          const nextEntry: SnapTargetEntry = {
            align: target.align,
            h: l.height,
            stop: target.stop,
            w: l.width,
            x: l.x,
            y: l.y,
          };
          if (target.childId !== undefined) nextEntry.childId = target.childId;
          if (m !== undefined) nextEntry.margin = m;
          registry.targets.set(key, nextEntry);
          notifyRegistry(registry);
        }
      } else if (__DEV__) {
        warnOnce(
          'native-snap-align-ref-dropped',
          'scroll-snap-align is inactive because the styled component never received a ref. A component that renders its own host without forwarding `ref` cannot participate. Forward the ref to the host element, or move scroll-snap-align onto one that does.',
          'snap-align'
        );
      }
    }
    if (typeof userOnLayout === 'function') userOnLayout(e);
  };
  return { ...elementProps, onLayout, ref };
}

/** Pick the axis keyword from a 1-2 keyword scroll-snap-align value:
 *  one keyword applies to both axes; two are [block, inline]. */
function alignForAxis(align: string, horizontal: boolean): string {
  const space = align.indexOf(' ');
  if (space === -1) return align;
  return horizontal ? align.slice(space + 1) : align.slice(0, space);
}

/** Compute one snap target's clamped scroll offset along `horizontal`. */
function computeTargetSnapOffset(
  t: SnapTargetEntry,
  padding: ScrollEdges,
  horizontal: boolean,
  viewport: number,
  maxOff: number
): number | null {
  const align = alignForAxis(t.align, horizontal);
  if (align === 'none') return null;
  const pos = horizontal ? t.x : t.y;
  const size = horizontal ? t.w : t.h;
  const paddingStart = horizontal ? padding.left : padding.top;
  const paddingEnd = horizontal ? padding.right : padding.bottom;
  const m = t.margin ?? ZERO_EDGES;
  const marginStart = horizontal ? m.left : m.top;
  const marginEnd = horizontal ? m.right : m.bottom;
  let off: number;
  if (align === 'center') {
    off =
      pos +
      size / 2 -
      viewport / 2 +
      (marginEnd - marginStart) / 2 +
      (paddingEnd - paddingStart) / 2;
  } else if (align === 'end') {
    off = pos + size - viewport + marginEnd + paddingEnd;
  } else {
    off = pos - marginStart - paddingStart;
  }
  if (off < 0) off = 0;
  if (off > maxOff) off = maxOff;
  return off;
}

/**
 * Scroll-container side of CSS scroll snap: derive `snapToOffsets` from
 * the registered `scroll-snap-align` children. Offsets follow
 * css-scroll-snap-1 alignment (start / center / end of the snap area
 * against the snapport, accounting for scroller `scrollPadding` and
 * child `scrollMargin`), clamped to the scrollable extent. Any child
 * with `scroll-snap-stop: always` sets `disableIntervalMomentum`.
 * User-supplied snapToOffsets / snapToInterval win untouched.
 */
export function useSnapOffsets(
  active: boolean,
  entry: ScrollTimelineEntry | null,
  elementProps: ElementProps,
  scrollPadding?: ScrollEdges
): ElementProps {
  useRegistryVersion(entry !== null ? entry.snapTargets : null);
  // The derived array keeps its identity while the inputs hold so the
  // host's snapToOffsets prop compares equal across unrelated re-renders
  // (Paper deep-diffs it per commit; Fabric re-serializes on change).
  const cache = React.useRef<{ key: string; offsets: number[]; stop: boolean } | null>(null);

  if (entry !== null) entry.scrollPadding = scrollPadding ?? ZERO_EDGES;
  if (!active || entry === null) return elementProps;
  const padding = entry.scrollPadding;
  const registry = entry.snapTargets;
  if (registry.targets.size === 0) return elementProps;
  if (elementProps.snapToOffsets !== undefined || elementProps.snapToInterval !== undefined) {
    return elementProps;
  }

  const horizontal = elementProps.horizontal === true;
  const viewport = horizontal ? entry.viewportW : entry.viewportH;
  if (viewport <= 0) return elementProps;
  // Extent is exactly the maximum scroll offset (content minus viewport,
  // clamped to >= 0 by the publisher).
  const maxOff = horizontal ? entry.extentX : entry.extentY;

  const cacheKey =
    registry.version +
    ':' +
    viewport +
    ':' +
    maxOff +
    ':' +
    (horizontal ? 'x' : 'y') +
    ':' +
    padding.top +
    ',' +
    padding.right +
    ',' +
    padding.bottom +
    ',' +
    padding.left;
  let deduped: number[];
  let stop: boolean;
  if (cache.current !== null && cache.current.key === cacheKey) {
    deduped = cache.current.offsets;
    stop = cache.current.stop;
  } else {
    const offsets: number[] = [];
    stop = false;
    registry.targets.forEach(t => {
      if (t.stop) stop = true;
      const off = computeTargetSnapOffset(t, padding, horizontal, viewport, maxOff);
      if (off !== null) offsets.push(off);
    });
    offsets.sort((a, b) => a - b);
    deduped = offsets.length === 0 ? offsets : [offsets[0]];
    for (let i = 1; i < offsets.length; i++) {
      if (offsets[i] - deduped[deduped.length - 1] > 0.5) deduped.push(offsets[i]);
    }
    cache.current = { key: cacheKey, offsets: deduped, stop };
  }
  if (deduped.length === 0) return elementProps;
  const out: ElementProps = { ...elementProps, snapToOffsets: deduped };
  if (stop && out.disableIntervalMomentum === undefined) out.disableIntervalMomentum = true;
  return out;
}

const SNAP_MATCH_TOLERANCE = 1;

/** Set the settled snap child id on `entry` for `axis`, notifying on change. */
export function setSnappedChild(
  entry: ScrollTimelineEntry,
  axis: 'x' | 'y',
  childId: string | null
): void {
  if (entry.snapped[axis] === childId) return;
  entry.snapped[axis] = childId;
  notifyRegistry(entry.snapped);
}

/**
 * Resolve which registered snap target (if any) matches `scrollOffset`
 * along `axis` and update `entry.snapped[axis]`.
 */
export function updateSnappedState(
  entry: ScrollTimelineEntry,
  axis: 'x' | 'y',
  scrollOffset: number,
  viewport: number,
  maxOff: number
): string | null {
  const horizontal = axis === 'x';
  let bestId: string | null = null;
  let bestDist = SNAP_MATCH_TOLERANCE;
  entry.snapTargets.targets.forEach(t => {
    if (t.childId === undefined) return;
    const off = computeTargetSnapOffset(t, entry.scrollPadding, horizontal, viewport, maxOff);
    if (off === null) return;
    const dist = Math.abs(off - scrollOffset);
    if (dist <= bestDist) {
      bestDist = dist;
      bestId = t.childId;
    }
  });
  setSnappedChild(entry, axis, bestId);
  return bestId;
}

/**
 * Subscribe to whether `childId` is the currently settled snap target
 * along `axis` (`'x'`, `'y'`, or `'both'`, default `'both'`).
 */
export function useIsSnapped(childId: string, axis: 'x' | 'y' | 'both' = 'both'): boolean {
  const m = useSnappedMask(childId);
  return axis === 'x' ? (m & 1) !== 0 : axis === 'y' ? (m & 2) !== 0 : m !== 0;
}

/**
 * Subscribe once to whether `childId` is snapped on either axis.
 * Returns a bitmask: bit 1 (`1`) = x, bit 2 (`2`) = y, `3` = both.
 */
export function useSnappedMask(childId: string): number {
  const timelines = React.useContext(NativeStyleContext).scrollTimeline;
  const snapped = timelines.nearest !== null ? timelines.nearest.snapped : null;
  const subscribe = React.useCallback(
    (cb: () => void) => {
      if (snapped === null) return noopUnsubscribe;
      snapped.listeners.add(cb);
      return () => {
        snapped.listeners.delete(cb);
      };
    },
    [snapped]
  );
  const getSnapshot = React.useCallback(() => {
    if (snapped === null) return 0;
    return (snapped.x === childId ? 1 : 0) | (snapped.y === childId ? 2 : 0);
  }, [snapped, childId]);
  return React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/** True under test renderers, where view tags never resolve by design. */
function isJestLikeHost(): boolean {
  return typeof process !== 'undefined' && !!process.env?.JEST_WORKER_ID;
}

function identityProps(props: Dict<unknown>): Dict<unknown> {
  return props;
}

/**
 * Resolve a host instance's native view tag the way RN's animated event
 * attach does: Fabric public instances (ReactNativeElement) carry
 * `__nativeTag` and Paper host instances carry `_nativeTag`. Returns null
 * when no tag exists (test renderers).
 */
export function resolveNativeViewTag(node: unknown): number | null {
  if ((typeof node !== 'object' && typeof node !== 'function') || node === null) return null;
  if ('__nativeTag' in node && typeof node.__nativeTag === 'number') return node.__nativeTag;
  if ('_nativeTag' in node && typeof node._nativeTag === 'number') return node._nativeTag;
  return null;
}

const ANIMATED_WRAPPER_CACHE = new WeakMap<object, NativeTarget>();

/**
 * Animated-component wrapper for a host element type, cached per target
 * so the wrapped identity is render-stable (a fresh wrapper each render
 * would remount the element). Sticky twins need it to consume the
 * UI-thread opacity nodes.
 */
export function getAnimatedComponentCached(target: NativeTarget): NativeTarget | null {
  const Animated = getRN().Animated;
  if (!Animated || typeof Animated.createAnimatedComponent !== 'function') return null;
  if (typeof target !== 'function' && (typeof target !== 'object' || target === null)) return null;
  const cached = ANIMATED_WRAPPER_CACHE.get(target);
  if (cached !== undefined) return cached;
  const wrapped = Animated.createAnimatedComponent(target);
  ANIMATED_WRAPPER_CACHE.set(target, wrapped);
  return wrapped;
}

interface StickyLayout {
  height: number;
  width: number;
  x: number;
  y: number;
}

export interface StickyPosition {
  /** Compose the layout listener (and stuck-state accessibility flag)
   *  onto the in-flow element props. */
  compose: (props: Dict<unknown>) => Dict<unknown>;
  /** In-flow fade-out at the crossover, or null while inactive /
   *  unmeasured / outside a styled scroller. */
  layer: { opacity: AnimatedInterpolationNode } | null;
  /** Publish the layout-pinned twin of the final rendered element into
   *  the scroller's overlay. `style` is the element's resolved style
   *  WITHOUT the in-flow fade layer; `value` is the context value the
   *  element publishes to its own descendants. */
  register: (
    type: NativeTarget,
    props: Dict<unknown>,
    style: unknown,
    value: NativeStyleContextValue
  ) => void;
}

function noopRegister(): void {}

const INACTIVE_STICKY: StickyPosition = {
  compose: identityProps,
  layer: null,
  register: noopRegister,
};

let stickyIdCounter = 0;

/**
 * Render-path hook for `position: sticky` elements. The element renders
 * twice: the in-flow original keeps its layout slot, and a clone is
 * published into the nearest styled scroll container's overlay host,
 * absolutely pinned at the scrollport's top edge. Visibility hands off
 * at the crossover through complementary UI-thread opacity
 * interpolations over half a pixel of scroll, so the stuck position is
 * fixed by layout and never trails a fling. (Both per-frame translate
 * driving and React Native's own `stickyHeaderIndices` visibly shimmer
 * under scroll momentum on the new architecture; position must not
 * depend on per-frame updates at all.)
 *
 * Touch routing and accessibility flip with a JS-paced stuck flag;
 * binary, crossover-only, where a frame of latency is imperceptible.
 *
 * Direct children of the scroller only: the element's resting position
 * comes from its parent-relative onLayout. Hook order is unconditional;
 * `active` only gates the work.
 */
export function useStickyPosition(active: boolean, stickyTop?: number): StickyPosition {
  const timelines = React.useContext(NativeStyleContext).scrollTimeline;
  const [layout, setLayout] = React.useState<StickyLayout | null>(null);
  const layoutRef = React.useRef<StickyLayout | null>(null);
  layoutRef.current = layout;
  const idRef = React.useRef(0);
  if (idRef.current === 0) idRef.current = ++stickyIdCounter;
  const cloneRef = React.useRef<React.ReactElement | null>(null);

  const entry = active ? timelines.nearest : null;
  const inset = typeof stickyTop === 'number' && Number.isFinite(stickyTop) ? stickyTop : 0;
  const layoutY = layout === null ? null : layout.y;
  const layoutH = layout === null ? 0 : layout.height;
  const threshold = layoutY === null ? null : layoutY - inset;

  useRegistryVersion(entry !== null ? entry.stickyPositions : null);

  let nextStickyY: number | null = null;
  if (entry !== null && layoutY !== null) {
    entry.stickyPositions.positions.forEach((pos, otherId) => {
      if (otherId === idRef.current) return;
      if (pos.y > layoutY && (nextStickyY === null || pos.y < nextStickyY)) {
        nextStickyY = pos.y;
      }
    });
  }

  const pushDistance = layoutH + Math.max(0, inset);
  const pushEnd =
    nextStickyY !== null && layoutH > 0 ? nextStickyY - inset + Math.max(0, inset) : null;

  const fades = React.useMemo(() => {
    if (entry === null || threshold === null) {
      if (isDebugEnabled() && __DEV__ && active) {
        dbg(
          'sticky: twin not built,',
          entry === null ? 'no styled scroll container in scope' : 'awaiting onLayout'
        );
      }
      return null;
    }
    if (isDebugEnabled() && __DEV__) {
      dbg('sticky: overlay twin pinned, threshold =', threshold);
    }
    const offset = axisOffsetNode(entry, 'block', true);
    const inputRange = [threshold - 0.5, threshold];
    let pushTranslateY: AnimatedInterpolationNode | null = null;
    if (pushEnd !== null && layoutH > 0) {
      const pushStart = pushEnd - pushDistance;
      pushTranslateY = offset.interpolate({
        extrapolate: 'clamp',
        inputRange: [pushStart, pushEnd],
        outputRange: [0, -pushDistance],
      });
    }
    return {
      cloneOpacity: offset.interpolate({ extrapolate: 'clamp', inputRange, outputRange: [0, 1] }),
      inFlowOpacity: offset.interpolate({ extrapolate: 'clamp', inputRange, outputRange: [1, 0] }),
      pushTranslateY,
    };
  }, [entry, layoutH, pushDistance, pushEnd, threshold]);

  const layer = React.useMemo(
    () => (fades === null ? null : { opacity: fades.inFlowOpacity }),
    [fades]
  );

  // Stuck flag for touch routing and accessibility. JS-paced on purpose:
  // it changes only at the crossover, and pointerEvents / accessibility
  // props cannot be driven natively anyway.
  //
  // The Animated.Value is external mutable state, so this subscribes to
  // it rather than mirroring it into React state from an effect.
  //
  // Measured against the effect it replaces, over 120 frames per case
  // with one commit per frame: frames that do not cross the threshold
  // render 0 times either way (React's eager bailout already skipped an
  // unchanged setStuck), and frames that cross render once either way.
  // The saving is one render per subscribe, because the effect had to
  // call setStuck after commit to learn a value the render could already
  // have read. Do not restate this as a per-frame win; it is not one.
  //
  // Both callbacks are memoized because useSyncExternalStore treats
  // `subscribe`'s identity as a dependency array: an inline arrow would
  // remove and re-add the Animated listener every render.
  const subscribeStuck = React.useCallback(
    (onStoreChange: () => void) => {
      if (entry === null || threshold === null) return noopUnsubscribe;
      const sub = entry.offsetY.addListener(onStoreChange);
      return () => entry.offsetY.removeListener(sub);
    },
    [entry, threshold]
  );
  const getStuck = React.useCallback(() => {
    if (entry === null || threshold === null) return false;
    const v = typeof entry.offsetY.__getValue === 'function' ? entry.offsetY.__getValue() : 0;
    return v >= threshold && (pushEnd === null || v < pushEnd);
  }, [entry, pushEnd, threshold]);
  const stuck = React.useSyncExternalStore(subscribeStuck, getStuck, getStuck);

  const publishToken = entry === null ? null : {};
  // Publish the twin built by register() below. Runs on every render ONLY when
  // `entry !== null`; non-sticky dynamic components (`entry === null`) keep
  // stable `[null, null]` deps so React skips passive effects after mount.
  //
  // biome-ignore lint/plugin/no-effects: carve-out, measured rather than assumed. The obvious replacement is one inline ref callback covering this publish and the deregistration below, and it was built and measured against the commit-order baseline: a re-render went from one notifyRegistry call to two, because React runs a changed ref callback's cleanup before its setup, and between those two calls the registry is briefly missing the clone that StickyOverlayHost is subscribed to. Freezing the callback's identity removes the churn but also removes the per-render republish, so the overlay keeps a stale twin. useInsertionEffect cannot take this either: notifyRegistry schedules a render of StickyOverlayHost, which React rejects from an insertion effect. Retire this only if StickyOverlayHost stops re-rendering per notify, or if the clone stops capturing per-render props.
  React.useEffect(() => {
    if (entry === null) return;
    const registry = entry.stickyClones;
    const clone = cloneRef.current;
    if (clone !== null) {
      registry.clones.set(idRef.current, clone);
      notifyRegistry(registry);
    }
  }, [entry, publishToken]);

  // biome-ignore lint/plugin/no-effects: carve-out, the deregistration half of the publish above. It stays an effect for the same measured reason and must stay on the same phase as its publish: splitting the pair across the mutation and passive phases would delete the clone before paint and republish it after.
  React.useEffect(() => {
    if (entry === null) return;
    const registry = entry.stickyClones;
    const positions = entry.stickyPositions;
    return () => {
      if (positions.positions.delete(idRef.current)) notifyRegistry(positions);
      if (registry.clones.delete(idRef.current)) notifyRegistry(registry);
    };
  }, [entry]);

  if (!active) {
    cloneRef.current = null;
    return INACTIVE_STICKY;
  }

  const compose = (props: Dict<unknown>): Dict<unknown> => {
    const userOnLayout = props.onLayout;
    const onLayout = (e: LayoutEventLike) => {
      const l = e?.nativeEvent?.layout;
      if (l && typeof l.y === 'number') {
        const prev = layoutRef.current;
        const h = typeof l.height === 'number' ? l.height : 0;
        if (
          prev === null ||
          prev.x !== l.x ||
          prev.y !== l.y ||
          prev.width !== l.width ||
          prev.height !== h
        ) {
          setLayout({ height: h, width: l.width, x: l.x, y: l.y });
          if (entry !== null) {
            const posReg = entry.stickyPositions;
            const prevPos = posReg.positions.get(idRef.current);
            if (
              prevPos === undefined ||
              prevPos.y !== l.y ||
              prevPos.height !== h ||
              prevPos.top !== inset
            ) {
              posReg.positions.set(idRef.current, { height: h, top: inset, y: l.y });
              notifyRegistry(posReg);
            }
          }
        }
      }
      if (typeof userOnLayout === 'function') userOnLayout(e);
    };
    const out: Dict<unknown> = { ...props, onLayout };
    if (stuck) {
      // The pinned twin is the visible, interactive one now.
      out.accessibilityElementsHidden = true;
      out.importantForAccessibility = 'no-hide-descendants';
    }
    return out;
  };

  const register = (
    type: NativeTarget,
    props: Dict<unknown>,
    style: unknown,
    value: NativeStyleContextValue
  ): void => {
    if (entry === null || layout === null || fades === null) {
      cloneRef.current = null;
      return;
    }
    const { onLayout: _onLayout, ref: _ref, style: _style, ...rest } = props;
    const pinStyle: Dict<unknown> = {
      left: layout.x,
      opacity: fades.cloneOpacity,
      position: 'absolute',
      top: inset,
      width: layout.width,
    };
    if (fades.pushTranslateY !== null) {
      pinStyle.transform = [{ translateY: fades.pushTranslateY }];
    }
    // The overlay host sits outside the element's subtree, so the twin carries the element's own context value to its descendants.
    cloneRef.current = React.createElement(
      NativeStyleContext.Provider,
      { key: 'sc-sticky-' + idRef.current, value },
      React.createElement(type, {
        ...rest,
        accessibilityElementsHidden: !stuck,
        importantForAccessibility: stuck ? 'auto' : 'no-hide-descendants',
        pointerEvents: stuck ? 'auto' : 'none',
        style: [style, pinStyle],
      })
    );
  };

  return { compose, layer, register };
}
