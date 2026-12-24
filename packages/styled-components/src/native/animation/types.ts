import type { NativeTarget } from '../../types';
import type { NativeStyles } from '../../models/compileNative';
import type { ResolveEnv } from '../transform/polyfills/resolvers';

/**
 * Describes an easing function in spec-shaped form so the adapter
 * implementations don't re-parse CSS. Mirrors CSS Easing L1+L2.
 *
 * Adapters MUST translate this descriptor through their engine's
 * primitives. In particular, NEVER pass the named `ease`/`ease-in`/etc
 * keywords through to RN's `Easing.ease` or reanimated's `Easing.ease` ;
 * both engines ship `bezier(0.42, 0, 1, 1)` for `ease`, which is the CSS
 * `ease-in` curve, not the CSS `ease` curve. The canonical bezier
 * coefficient table in `./css-keywords.ts` is the source of truth.
 */
export type EasingDescriptor =
  | { kind: 'linear' }
  | { kind: 'cubic-bezier'; p: [number, number, number, number] }
  | {
      kind: 'steps';
      n: number;
      jump: 'jump-start' | 'jump-end' | 'jump-none' | 'jump-both';
    }
  | {
      kind: 'linear-stops';
      /**
       * Resampled stop list. Each entry is `[input 0..1, output 0..1]`.
       * Multi-position stops have already been expanded; X is monotonic
       * non-decreasing per spec.
       */
      stops: Array<[number, number]>;
    };

/**
 * Named segments of an animation timeline (Scroll-driven Animations L1).
 * Only view progress timelines define named ranges; scroll timelines
 * accept plain `<length-percentage>` boundaries only.
 */
export type TimelineRangeName =
  | 'cover'
  | 'contain'
  | 'entry'
  | 'exit'
  | 'entry-crossing'
  | 'exit-crossing'
  | 'scroll';

/**
 * One boundary of an animation attachment range. Single hidden class:
 * `calcRaw` is non-null only for mixed-unit calc() boundaries that need
 * the timeline extent to resolve (value/unit are placeholders then).
 */
export interface RangeOffset {
  /** `null` measures from the whole timeline rather than a named range. */
  rangeName: TimelineRangeName | null;
  value: number;
  unit: '%' | 'px';
  /** Raw `calc(...)` source for offsets that defer to resolve time. */
  calcRaw: string | null;
}

export type RangeBoundary = 'normal' | RangeOffset;

/** Scroll axis selector; block/inline map to y/x in horizontal-tb (Yoga's only writing mode). */
export type TimelineAxis = 'block' | 'inline' | 'x' | 'y';

/**
 * Parsed `<single-animation-timeline>`.
 * `named` carries the case-sensitive dashed-ident. `view` is parsed at
 * this layer; its engine support ships with view progress timelines.
 */
export type AnimationTimeline =
  | { kind: 'auto' }
  | { kind: 'none' }
  | { kind: 'named'; name: string }
  | { kind: 'scroll'; scroller: 'nearest' | 'root' | 'self'; axis: TimelineAxis }
  | { kind: 'view'; axis: TimelineAxis; inset: string | null };

export const AUTO_TIMELINE: AnimationTimeline = { kind: 'auto' };

/**
 * The view progress subject's layout within its scroll container,
 * captured from the subject's own onLayout. Coordinates are
 * parent-relative, which equals content-relative for direct children of
 * the scroller (the supported subset).
 */
export interface ViewSubjectLayout {
  height: number;
  width: number;
  x: number;
  y: number;
}

/**
 * Resolved CSS animation declaration;the L1+L2 longhand set, but
 * shaped for the adapter, not for serialization.
 */
export interface AnimationDescriptor {
  name: string;
  durationMs: number;
  timingFunction: EasingDescriptor;
  /** Negative delay = start advanced by abs(delay) (skip-ahead). */
  delayMs: number;
  /** `Infinity` for `animation-iteration-count: infinite`. */
  iterationCount: number;
  direction: 'normal' | 'reverse' | 'alternate' | 'alternate-reverse';
  fillMode: 'none' | 'forwards' | 'backwards' | 'both';
  playState: 'running' | 'paused';
  /**
   * `replace` overwrites the underlying value; `add` sums the effect value with
   * the underlying value; `accumulate` extends `add` across iteration boundaries.
   *
   * Adapter support: numeric props and transform components flow through `add`
   * via outputRange offset. Colors, mixed units, and `accumulate` fall back to
   * `replace`.
   */
  composition: 'replace' | 'add' | 'accumulate';
  /**
   * Attachment range boundaries. Application is only defined for
   * scroll/view timelines; the time-driven engine carries but ignores
   * them (the spec leaves time-driven application undefined).
   */
  rangeStart: RangeBoundary;
  rangeEnd: RangeBoundary;
  /** Timeline driving the animation's progress. */
  timeline: AnimationTimeline;
}

/**
 * Resolved CSS transition declaration. One descriptor per transitioning
 * property. `property: 'all'` means every animatable changed property.
 */
export interface TransitionDescriptor {
  property: 'all' | string;
  durationMs: number;
  timingFunction: EasingDescriptor;
  delayMs: number;
  /** L2: when 'allow-discrete', discrete properties flip at 50%. */
  behavior: 'normal' | 'allow-discrete';
}

/**
 * Spec-shaped event objects fired by adapters on animation / transition
 * completion. Mirrors the DOM `AnimationEvent` / `TransitionEvent`
 * shape (sans the synthetic-event ceremony that doesn't make sense
 * outside the browser).
 */
export interface NativeAnimationEvent {
  animationName: string;
  /** Active duration in seconds: duration times the iteration count. Does not include `animation-delay`. */
  elapsedTime: number;
}

export interface NativeTransitionEvent {
  propertyName: string;
  /** Transition duration in seconds. Does not include `transition-delay`. */
  elapsedTime: number;
}

/**
 * Inputs to the adapter's render-time hook. Reference-stable per render.
 */
export interface AnimatedStyleInput {
  /** Compiled output from `compileNative` (carries keyframes etc.). */
  compiled: NativeStyles;
  /** Final resolved style this render would have applied without animation. */
  // biome-ignore lint/suspicious/noExplicitAny: public adapter contract (AnimationAdapter is reachable from the reanimatedAdapter export). With `unknown`, an adapter reading `input.resolved.opacity` fails with TS18046: 'input.resolved' is of type 'unknown'.
  resolved: any;
  /** Element type the render path is about to create (e.g. RN's `View`). */
  target: NativeTarget;
  /** Render env (used for resolver re-runs and reduced-motion gating). */
  env: ResolveEnv;
  /**
   * View progress subject layout for `animation-timeline: view()`,
   * captured by the render path's composed onLayout. `null` until the
   * subject measures; absent when no animation uses a view timeline.
   */
  viewSubject?: ViewSubjectLayout | null;
  /**
   * User-supplied `onAnimationEnd` callback, lifted off the styled
   * component's React props. The Hermes adapter fires from
   * `Animated.timing.start`'s completion. The Reanimated 4
   * CSS-layer path does not yet receive completion events from upstream,
   * so this callback is not invoked there.
   */
  onAnimationEnd?: (event: NativeAnimationEvent) => void;
  /**
   * User-supplied `onTransitionEnd` callback. Same shape as
   * `onAnimationEnd`; fires per completing property. Not invoked on the
   * Reanimated 4 CSS-layer path for the same reason as `onAnimationEnd`.
   */
  onTransitionEnd?: (event: NativeTransitionEvent) => void;
}

/**
 * Output from the adapter's render-time hook. The render path uses
 * `elementType` as the React element type and `style` as the style prop.
 */
export interface AnimatedStyleOutput {
  /**
   * Style to pass to the element. May contain `Animated.Value` /
   * `Animated.AnimatedInterpolation` references in place of static
   * primitives for any property currently being driven.
   */
  // biome-ignore lint/suspicious/noExplicitAny: public adapter contract (AnimationAdapter is reachable from the reanimatedAdapter export). With `unknown`, a caller reading `output.style.opacity` fails with TS18046: 'out.style' is of type 'unknown'.
  style: any;
  /**
   * Element type the render path should use. Adapters wrap the native
   * target in an `Animated.createAnimatedComponent`-equivalent so the
   * element can consume Animated.Values.
   */
  elementType: NativeTarget;
  /**
   * When true, the render path wraps the animated element in a
   * `View` with `collapsable: false` to prevent Fabric from flattening
   * the parent and leaking the 3D compositing context into siblings.
   */
  isolate3d?: boolean;
}

/**
 * Adapter contract.
 *
 * Side-effect imports register the active adapter through
 * {@link setAnimationAdapter}. The default `Animated`-based adapter
 * registers when the native build is loaded; importing
 * `styled-components/native/reanimated` swaps it for the reanimated impl.
 *
 * The adapter exposes a single React hook `useAnimatedStyle` that the
 * styled-component slow path calls unconditionally. When no transitions
 * / animations / starting-style apply to the input, the hook returns
 * the input style + target unchanged.
 */
export interface AnimationAdapter {
  /** Adapter id for diagnostics + parity assertions in tests. */
  readonly id: string;
  /**
   * Render-time hook. Called once per slow-path render. The
   * implementation may call React hooks (state/ref/effect);its hook
   * order is fixed per component because the slow-path branch is
   * itself fixed at construction.
   */
  useAnimatedStyle(input: AnimatedStyleInput): AnimatedStyleOutput;
}

interface AnimationAdapterState {
  activeAdapter: AnimationAdapter | undefined;
}

const ADAPTER_SYMBOL = Symbol.for('styled-components.native.adapter');

function getAdapterState(): AnimationAdapterState {
  const g = globalThis as Record<symbol, AnimationAdapterState | undefined>;
  let state = g[ADAPTER_SYMBOL];
  if (state === undefined) {
    state = { activeAdapter: undefined };
    g[ADAPTER_SYMBOL] = state;
  }
  return state;
}

/**
 * Register an animation adapter. Called by side-effect modules:
 *   - `styled-components/native/animation` (default; auto-registered with
 *     the native build)
 *   - `styled-components/native/reanimated` (opt-in subpath; replaces the
 *     default)
 *
 * Calling this from user code is permitted but unusual;it lets
 * advanced consumers ship custom engines.
 */
export function setAnimationAdapter(adapter: AnimationAdapter | undefined): void {
  getAdapterState().activeAdapter = adapter;
}

/** The currently registered animation adapter, or `undefined` if none. */
export function getAnimationAdapter(): AnimationAdapter | undefined {
  return getAdapterState().activeAdapter;
}

/** Test utility: clears the active adapter. */
export function resetAnimationAdapter(): void {
  getAdapterState().activeAdapter = undefined;
}

/** Convenience: pass-through adapter response when nothing should animate. */
export function passthroughOutput(input: AnimatedStyleInput): AnimatedStyleOutput {
  return { style: input.resolved, elementType: input.target };
}

/**
 * Sentinel adapter used when no animation adapter is registered. Keeps the
 * `useAnimatedStyle` call site unconditional in the render path so hook
 * order stays stable per component lifetime.
 */
export const NOOP_ADAPTER: AnimationAdapter = {
  id: 'noop',
  useAnimatedStyle: passthroughOutput,
};

/**
 * Set of camelCase animation longhand keys. Used by the compileNative
 * extraction pass and `@supports` without pulling `parse-shorthand.ts`
 * into the core bundle.
 */
export const ANIMATION_LONGHAND_KEYS = new Set([
  'animationName',
  'animationDuration',
  'animationTimingFunction',
  'animationDelay',
  'animationIterationCount',
  'animationDirection',
  'animationFillMode',
  'animationPlayState',
  'animationComposition',
  'animationRangeStart',
  'animationRangeEnd',
  'animationTimeline',
]);

/**
 * Set of camelCase transition longhand keys.
 */
export const TRANSITION_LONGHAND_KEYS = new Set([
  'transitionProperty',
  'transitionDuration',
  'transitionTimingFunction',
  'transitionDelay',
  'transitionBehavior',
]);
