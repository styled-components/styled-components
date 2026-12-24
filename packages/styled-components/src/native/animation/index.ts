/**
 * Default animation adapter for the React Native build.
 *
 * Auto-registers itself via `setAnimationAdapter` at module load. The
 * styled-components native build pulls this file as a side effect, so
 * consumers get CSS `transition`, `@keyframes`, and `@starting-style`
 * working out of the box without any additional import.
 *
 * Implementation strategy:
 *   - Per transitioning property, hold a 0..1 progress `Animated.Value`
 *     plus a {prev, next} value pair. On any render where `next` differs
 *     from the value the property currently animates toward, snapshot
 *     the prior `next` as the new `prev`, reset progress to 0, and start
 *     a `timing` animation toward 1.
 *   - At render time, replace the property's literal value with an
 *     `Animated.interpolate({inputRange:[0,1], outputRange:[prev, next]})`.
 *     Numeric props, color strings, and per-component transform arrays
 *     all flow through the same shape.
 *   - The element is wrapped via cached `Animated.createAnimatedComponent`
 *     so it can consume the Animated.Value/interpolation refs.
 *
 * Native-driver eligibility tracks the verified RN 0.85 allowlist: opacity,
 * all transform components, every color prop, all 12 borderRadius corners,
 * shadow/zIndex/filter, and the legacy single-axis transform shortcuts.
 *
 * `@starting-style` support: on first mount, if transitions are present
 * and starting-style values differ from the target, the adapter starts
 * a transition from the starting-style value toward the target.
 *
 * `@keyframes` support: the adapter resolves compiled keyframe
 * definitions, builds multi-segment Animated interpolations with
 * per-frame easing, and drives them via Animated.timing/loop/sequence.
 * Supports all CSS `animation-direction`, `animation-fill-mode`,
 * `animation-play-state`, and `animation-iteration-count` values.
 */
import * as React from 'react';
import type { CompiledKeyframes } from '../../models/compileNative';
import type { Dict, NativeTarget } from '../../types';
import { fifoSet } from '../../utils/fifoMap';
import {
  AnimatedStyleInput,
  AnimatedStyleOutput,
  AnimationAdapter,
  AnimationDescriptor,
  EasingDescriptor,
  NativeAnimationEvent,
  NativeTransitionEvent,
  TransitionDescriptor,
  ViewSubjectLayout,
  passthroughOutput,
  setAnimationAdapter,
} from './types';
import { applyResolvers, type ResolveEnv } from '../transform/polyfills/resolvers';
import { getColorMathPack } from '../features/registry';
import { tokenize } from '../transform/tokenize';
import { TokenKind } from '../transform/tokens';
import { getRN } from '../responsive';
import { NativeStyleContext } from '../NativeStyleContext';
import {
  buildScrollProgressNode,
  resolveTimelineEntry,
  scrollTimelineKey,
  type ScrollTimelineContextValue,
} from '../scrollTimeline';
import type {
  AnimatedApi,
  CompositeAnimation,
  AnimatedValue,
  InterpolatableNode,
} from './animatedTypes';
import { evaluateCubicBezier, evaluateEasing, evaluateSteps } from './css-keywords';
import { setDebugEnabled } from './debug';

type AnimatedNS = AnimatedApi;

/**
 * Debug toggle. Call sites short-circuit on the local read so expensive
 * arg computation (template-literal interpolation, `describeTransform`)
 * doesn't run when debug is off. Toggled via {@link setAnimationDebug}.
 */
let debugEnabled = false;

/**
 * Resolve RN's `Animated` lazily through the shared `getRN()` cache so
 * the JS-teardown safety guarantees in `responsive.ts` apply here too.
 */
function getAnimated(): AnimatedNS | null {
  return getRN().Animated ?? null;
}

function dbg(tag: string, ...args: unknown[]): void {
  console.log('[sc/anim]', tag, ...args);
}

function describeTransform(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!Array.isArray(value)) return String(value);
  return (
    '[' +
    value
      .map((entry: unknown) => {
        if (!entry || typeof entry !== 'object') return String(entry);
        for (const [k, v] of Object.entries(entry)) {
          // Animated values / interpolations have characteristic methods.
          const isAnim =
            v && typeof v === 'object' && 'interpolate' in v && typeof v.interpolate === 'function';
          return `${k}:${isAnim ? '<anim>' : JSON.stringify(v)}`;
        }
        return '?';
      })
      .join(' ') +
    ']'
  );
}

const animatedComponentCache = new WeakMap<object, NativeTarget>();

function wrapTarget(target: NativeTarget): NativeTarget {
  const Animated = getAnimated();
  if (!Animated) return target;
  // String element types like 'View' aren't directly wrappable. Pass
  // them through; current RN versions tolerate Animated.Values on host
  // elements through the AnimatedComponent wrapper applied during
  // reconciliation.
  if (typeof target === 'string') return target;
  const cached = animatedComponentCache.get(target);
  if (cached) return cached;
  try {
    const wrapped: NativeTarget = Animated.createAnimatedComponent(target);
    animatedComponentCache.set(target, wrapped);
    return wrapped;
  } catch {
    return target;
  }
}

interface PropAnim {
  prev: unknown;
  next: unknown;
  progress: AnimatedValue;
  /**
   * Last `Animated.timing` handle started for this prop. `null` once the
   * timing settles (or no timing has run yet for the current `next`
   * value). Used to gate whether subsequent renders re-emit the
   * `AnimatedInterpolation` override; once settled, the static `next` in
   * `resolved` is the correct value and emitting an override only
   * triggers RN Android Fabric's "Unsupported type for radius property:
   * Null" warning on every commit (length-percentage props don't unwrap
   * Animated nodes through Fabric's prop-set serializer).
   */
  active: AnimationHandle | null;
  /**
   * Stable transform-kind order, growing as new modes introduce new
   * kinds. Reused across every render of the component so the emitted
   * transform array stays the same length + order;RN's `Animated.View`
   * needs a stable shape to connect its per-component graphs and keep
   * animations smooth.
   */
  transformKinds?: string[];
  /**
   * `transition-behavior: allow-discrete` flip state. When the
   * property's animation type is discrete (e.g. `display`,
   * `visibility`) and `allow-discrete` is set, the new value swaps in
   * at the 50% mark of the duration. The override emits `shown`
   * (= prev before the flip, next after); `flipTimeout` schedules the
   * swap and the bumpTick state setter triggers the re-render.
   */
  discrete?: {
    flipTimeout: ReturnType<typeof setTimeout> | null;
    shown: unknown;
  };
  /**
   * Reversing-shortening-factor for the current transition. Carries
   * forward across interruptions so a hover-out at 30% takes 30% of
   * the duration, then a re-reverse at 50% of that takes the
   * proportional remainder, and so on. `1` at rest / after a fresh
   * start (no prior interruption).
   */
  reversingFactor?: number;
  /**
   * Easing descriptor of the currently-active timing. Needed at
   * interruption time to compute `old_timing(t)` (the eased output at
   * the change moment) for the next transition's shortening factor.
   */
  activeEasing?: EasingDescriptor;
  /** Monotonic wall-clock start timestamp (`nowMs()`) of the active timing. */
  startedAt?: number;
  /** Effective duration (ms) of the active timing for wall-clock progress. */
  durationMs?: number;
  /** Delay (ms) of the active timing for wall-clock progress. */
  delayMs?: number;
  /** Whether the active timing runs on RN's native driver. */
  useNative?: boolean;
  /** Cached AnimatedInterpolation / transform override reused across mid-flight renders. */
  cachedOverride?: unknown;
}

/** Monotonic wall-clock timestamp in milliseconds (falls back to Date.now()). */
function nowMs(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    const t = performance.now();
    if (typeof t === 'number' && Number.isFinite(t)) return t;
  }
  return Date.now();
}

interface AnimationHandle {
  stop(): void;
}

interface AdapterScratch {
  props: Map<string, PropAnim>;
  /** Active timing handles for cleanup. */
  running: Set<AnimationHandle>;
  mounted?: boolean;
  anims?: AnimScratch[];
}

interface NormalizedFrame {
  offset: number;
  decls: Dict<unknown>;
  easing?: EasingDescriptor;
}

interface AnimScratch {
  delayDone?: boolean;
  delayMs?: number;
  delayTimer?: ReturnType<typeof setTimeout> | null;
  finished: boolean;
  frames: NormalizedFrame[];
  handle: AnimationHandle | null;
  initialProgress?: number;
  name: string;
  overrides: Dict<unknown>;
  pausedAt?: number;
  pausedIterIndex?: number;
  prevPlayState?: string;
  priorElapsedMs?: number;
  progress: AnimatedValue;
  startedAt?: number;
  timelineKey?: string;
  transformKinds?: string[];
  useNative?: boolean;
}

function createAnimScratch(Animated: AnimatedNS): AnimScratch {
  return {
    finished: false,
    frames: [],
    handle: null,
    name: '',
    overrides: {},
    progress: new Animated.Value(0),
  };
}

function createScratch(): AdapterScratch {
  return { props: new Map(), running: new Set() };
}

function stopAnimScratch(scratch: AdapterScratch, a: AnimScratch): void {
  if (a.delayTimer !== undefined && a.delayTimer !== null) {
    clearTimeout(a.delayTimer);
    a.delayTimer = null;
  }
  if (a.handle) {
    try {
      a.handle.stop();
    } catch {}
    scratch.running.delete(a.handle);
    a.handle = null;
  }
}

function clearPropsScratch(scratch: AdapterScratch): void {
  for (const [, p] of scratch.props) {
    if (p.active) {
      try {
        p.active.stop();
      } catch {}
      scratch.running.delete(p.active);
      p.active = null;
    }
    if (p.discrete && p.discrete.flipTimeout !== null) {
      clearTimeout(p.discrete.flipTimeout);
      p.discrete.flipTimeout = null;
    }
  }
  scratch.props.clear();
}

function clearAnimsScratch(scratch: AdapterScratch): void {
  if (!scratch.anims) return;
  for (let i = 0; i < scratch.anims.length; i++) {
    stopAnimScratch(scratch, scratch.anims[i]);
  }
  scratch.anims.length = 0;
}

function disposeScratch(scratch: AdapterScratch): void {
  clearPropsScratch(scratch);
  clearAnimsScratch(scratch);
  for (const r of scratch.running) {
    try {
      r.stop();
    } catch {}
  }
  scratch.running.clear();
}

/** Native-driver allowlist;verified against RN 0.85 source. */
const NATIVE_DRIVER_PROPS = new Set<string>([
  'opacity',
  'filter',
  'color',
  'backgroundColor',
  'borderColor',
  'borderTopColor',
  'borderBottomColor',
  'borderLeftColor',
  'borderRightColor',
  'borderStartColor',
  'borderEndColor',
  'tintColor',
  'borderRadius',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomLeftRadius',
  'borderBottomRightRadius',
  'borderTopStartRadius',
  'borderTopEndRadius',
  'borderBottomStartRadius',
  'borderBottomEndRadius',
  'borderStartStartRadius',
  'borderStartEndRadius',
  'borderEndStartRadius',
  'borderEndEndRadius',
  'zIndex',
  'elevation',
  'shadowOpacity',
  'shadowRadius',
  'transform',
  'scaleX',
  'scaleY',
  'translateX',
  'translateY',
]);

function nativeDriverSupportedOnPlatform(): boolean {
  const os = getRN().Platform?.OS;
  return os !== 'windows' && os !== 'macos';
}

function canUseNativeDriver(prop: string): boolean {
  if (!nativeDriverSupportedOnPlatform()) return false;
  return NATIVE_DRIVER_PROPS.has(prop);
}

function framesAllowNativeDriver(frames: NormalizedFrame[]): boolean {
  if (!nativeDriverSupportedOnPlatform()) return false;
  for (const p of frames) {
    for (const k in p.decls) {
      if (!NATIVE_DRIVER_PROPS.has(k)) return false;
    }
  }
  return true;
}

// Baked-curve timings must drive progress linearly; RN defaults to easeInOut.
const LINEAR_EASING = (t: number): number => t;

/** ~60fps frame budget. Used to size sample counts so the resampled curve
 *  carries at least one stop per displayed frame. */
const FRAME_MS = 1000 / 60;
/** Lower bound for cheap, short-duration transitions (matches v6 behavior). */
const MIN_SAMPLES = 32;
/** Upper bound. Caps memory/CPU on multi-second animations; the eye stops
 *  resolving extra stops well before this point. */
const MAX_SAMPLES = 240;

/**
 * Pick a sample count for a given segment duration. Targets ≥1 stop per
 * 60fps frame so the piecewise-linear approximation reads as a smooth
 * curve rather than a polyline at large value deltas.
 */
function samplesForDuration(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return MIN_SAMPLES;
  const n = Math.ceil(durationMs / FRAME_MS);
  if (n < MIN_SAMPLES) return MIN_SAMPLES;
  if (n > MAX_SAMPLES) return MAX_SAMPLES;
  return n;
}

/**
 * Resample a CSS easing descriptor onto RN's per-segment `interpolate`
 * (which is piecewise linear on the native driver). For cubic-bezier
 * and steps we sample the curve; for `linear-stops` we pass through;
 * for the canonical `linear` keyword we emit two stops.
 *
 * Trade-off: the native driver doesn't accept JS easing functions, so
 * approximating curves with multi-segment linear is the only way to
 * keep animations off-thread. The caller picks a sample count via
 * `samplesForDuration` so we always have ≥1 stop per displayed frame.
 */
const EASING_CACHE_LIMIT = 64;
const easingCurveCache = new Map<string, { input: number[]; output: number[] }>();
const LINEAR_UNIT_CURVE = { input: [0, 1], output: [0, 1] };

function easingCacheKey(easing: EasingDescriptor, samples: number): string {
  if (easing.kind === 'cubic-bezier') {
    const p = easing.p;
    return `cb:${p[0]},${p[1]},${p[2]},${p[3]}:${samples}`;
  }
  if (easing.kind === 'steps') {
    return `st:${easing.n}:${easing.jump}:${samples}`;
  }
  return '';
}

function easingToInterpolation(
  easing: EasingDescriptor,
  samples: number = MIN_SAMPLES
): { input: number[]; output: number[] } {
  if (easing.kind === 'linear') return LINEAR_UNIT_CURVE;
  if (easing.kind === 'linear-stops') {
    const input: number[] = [];
    const output: number[] = [];
    for (let i = 0; i < easing.stops.length; i++) {
      input.push(easing.stops[i][0]);
      output.push(easing.stops[i][1]);
    }
    return { input, output };
  }
  const key = easingCacheKey(easing, samples);
  const hit = easingCurveCache.get(key);
  if (hit !== undefined) return hit;
  const input: number[] = new Array(samples + 1);
  const output: number[] = new Array(samples + 1);
  for (let i = 0; i <= samples; i++) {
    const t = i / samples;
    input[i] = t;
    if (easing.kind === 'cubic-bezier') {
      const [a, b, c, d] = easing.p;
      output[i] = evaluateCubicBezier(a, b, c, d, t);
    } else {
      output[i] = evaluateSteps(easing.n, easing.jump, t);
    }
  }
  const entry = { input, output };
  fifoSet(easingCurveCache, key, entry, EASING_CACHE_LIMIT);
  return entry;
}

function buildInterpolation(
  progress: InterpolatableNode,
  prev: unknown,
  next: unknown,
  easing: EasingDescriptor,
  durationMs: number
): unknown {
  if (typeof prev === 'number' && typeof next === 'number') {
    const samples = easingToInterpolation(easing, samplesForDuration(durationMs));
    if (samples.input.length === 2) {
      return progress.interpolate({
        inputRange: [0, 1],
        outputRange: [prev, next],
      });
    }
    // Multi-segment: resample the prev→next path through the easing curve.
    const input = samples.input;
    const out: number[] = new Array(input.length);
    for (let i = 0; i < input.length; i++) {
      out[i] = prev + (next - prev) * samples.output[i];
    }
    return progress.interpolate({ inputRange: input, outputRange: out });
  }
  if (typeof prev === 'string' && typeof next === 'string') {
    return buildSegmentedInterpolation(
      progress,
      [
        { offset: 0, value: prev },
        { offset: 1, value: next },
      ],
      [easing],
      easing,
      durationMs
    );
  }
  // Other compound shapes: fall back to the static next value.
  return next;
}

interface TransformComponent {
  kind: string;
  value: number | string;
}

// Eager `[^)]*` with no flanking `\s*`; the caller trims the captured
// args anyway. Avoids polynomial backtracking on user-authored
// `transform:` values like `translate(<spaces>X` (no close paren).
const TRANSFORM_FN_RE = /([A-Za-z][A-Za-z0-9]*)\(([^)]*)\)/g;

function parseTransformString(s: string): TransformComponent[] {
  const out: TransformComponent[] = [];
  let match: RegExpExecArray | null;
  TRANSFORM_FN_RE.lastIndex = 0;
  while ((match = TRANSFORM_FN_RE.exec(s)) !== null) {
    pushTransformComponents(out, match[1], match[2].trim());
  }
  return out;
}

/**
 * RN's object-array transform form (`[{ translateX: n }, …]`) has no
 * `translate`/`translate3d` key and no 2-arg `scale`; those reject with
 * "Transform with key of <k> must have an array as the value". CSS
 * authors write the shorthand freely (and RN parses it fine as a static
 * string), so the animation path decomposes them into the per-axis keys
 * RN accepts. parseFloat drops the unit; percentage translate stays
 * unsupported either way since RN's transforms take dp, not percentages.
 */
function finiteOr(n: number, fallback: number): number {
  return Number.isFinite(n) ? n : fallback;
}

function parseTranslateArg(raw: string | undefined): number | string {
  if (raw === undefined) return 0;
  const trimmed = raw.trim();
  if (trimmed.endsWith('%') && Number.isFinite(parseFloat(trimmed))) return trimmed;
  return finiteOr(parseFloat(trimmed), 0);
}

function pushTransformComponents(out: TransformComponent[], kind: string, raw: string): void {
  if (kind === 'translate' || kind === 'translate3d') {
    const args = raw.split(',');
    out.push({ kind: 'translateX', value: parseTranslateArg(args[0]) });
    out.push({ kind: 'translateY', value: parseTranslateArg(args[1]) });
    return;
  }
  if (kind === 'scale' && raw.indexOf(',') !== -1) {
    const args = raw.split(',');
    const x = finiteOr(parseFloat(args[0]), 1);
    out.push({ kind: 'scaleX', value: x });
    out.push({ kind: 'scaleY', value: finiteOr(parseFloat(args[1]), x) });
    return;
  }
  out.push({ kind, value: parseTransformValue(kind, raw) });
}

function parseTransformValue(kind: string, raw: string): number | string {
  if (kind === 'translateX' || kind === 'translateY') {
    if (raw.endsWith('%') && Number.isFinite(parseFloat(raw))) return raw;
    return parseFloat(raw);
  }
  if (
    kind === 'translateZ' ||
    kind === 'scale' ||
    kind === 'scaleX' ||
    kind === 'scaleY' ||
    kind === 'perspective'
  ) {
    return parseFloat(raw);
  }
  return raw;
}

/**
 * CSS keywords that can NEVER be a color name and that appear as
 * common values on animatable RN style props (display, overflow,
 * pointerEvents, position, flexDirection, alignItems, etc.). When
 * both `prev` and `next` sit in this set, the prop is discrete.
 */
const DISCRETE_KEYWORDS = new Set<string>([
  'auto',
  'none',
  'flex',
  'block',
  'inline',
  'inline-block',
  'inline-flex',
  'grid',
  'inline-grid',
  'visible',
  'hidden',
  'collapse',
  'scroll',
  'overlay',
  'static',
  'relative',
  'absolute',
  'fixed',
  'sticky',
  'row',
  'column',
  'row-reverse',
  'column-reverse',
  'wrap',
  'nowrap',
  'wrap-reverse',
  'flex-start',
  'flex-end',
  'center',
  'space-between',
  'space-around',
  'space-evenly',
  'baseline',
  'stretch',
  'normal',
  'italic',
  'oblique',
  'underline',
  'line-through',
  'overline',
  'solid',
  'dashed',
  'dotted',
  'double',
  'box-none',
  'box-only',
  'ltr',
  'rtl',
  'inherit',
  'initial',
  'unset',
]);

/**
 * Whether `prev` and `next` can be smoothly interpolated by RN's
 * `Animated.interpolate` machinery. Used to gate the `allow-discrete`
 * 50%-flip path (CSS Transitions L2): only fires when the prev/next
 * pair has no smooth interpolation. Conservative on the "smooth" side
 * to avoid regressing named-color transitions (`red → blue`) that go
 * through RN's color path.
 */
function isSmoothlyInterpolable(prev: unknown, next: unknown, isTransform: boolean): boolean {
  if (isTransform) return true;
  if (typeof prev === 'number' && typeof next === 'number') {
    return Number.isFinite(prev) && Number.isFinite(next);
  }
  if (typeof prev !== 'string' || typeof next !== 'string') return false;
  // Numeric-bearing strings (rgba/rgb/hex colors, unit values like '10px',
  // '45deg') interpolate via RN's `mapStringToNumericComponents`. Pure
  // CSS keywords without digits (`block`, `none`, `flex`, `auto`, `hidden`)
  // are discrete. Named CSS colors are also digit-free strings; we keep
  // them in the smooth bucket so that `transition: color 200ms` from
  // 'red' to 'blue' continues to interpolate. The discriminator is
  // therefore: at least one digit on each side, OR the pair sits in a
  // small set of keywords that no animatable RN style prop can take a
  // color name for.
  if (/\d/.test(prev) && /\d/.test(next)) return true;
  if (DISCRETE_KEYWORDS.has(prev) && DISCRETE_KEYWORDS.has(next)) return false;
  // Conservative: any other digit-free string pair (incl. unrecognized
  // values) routes through the existing string-string path. RN's
  // interpolate either accepts both as colors or surfaces a dev warning.
  return true;
}

/**
 * Capture the current visible value of a transitioning prop at the
 * moment of an interruption. An interrupted transition's new round
 * starts from the currently animated value, not the prior end target.
 *
 * Returns `undefined` for value shapes we can't reconstruct (compound
 * transforms mid-flight, color strings beyond simple unit-parsing).
 * The caller falls back to `state.next` (= the prior end target),
 * which is the v6/v7-pre-fix behavior.
 */
function readLinearProgress(state: PropAnim): number | undefined {
  const read = (state.progress as { __getValue?: () => number } | null)?.__getValue;
  let jsVal: number | undefined;
  if (typeof read === 'function') {
    try {
      const v = read.call(state.progress);
      if (Number.isFinite(v)) jsVal = v;
    } catch {
      /* ignore */
    }
  }
  // Native-driver animations do not sync progress back to JS __getValue()
  // mid-flight (it stays at 0 until completion). When wall-clock time has
  // elapsed past the delay while jsVal is still 0, derive the true linear
  // progress from monotonic wall-clock time so interruptions and reversals
  // continue smoothly across all frame rates and device densities.
  if (
    state.active !== null &&
    state.useNative &&
    (jsVal === undefined || jsVal === 0) &&
    state.startedAt !== undefined &&
    state.durationMs !== undefined &&
    state.durationMs > 0
  ) {
    const elapsed = nowMs() - state.startedAt - (state.delayMs ?? 0);
    if (elapsed > 0) {
      return Math.min(1, elapsed / state.durationMs);
    }
  }
  return jsVal;
}

function captureCurrentValue(
  prev: unknown,
  next: unknown,
  progress: unknown,
  easing: EasingDescriptor,
  linearOverride?: number
): number | string | undefined {
  let linear: number;
  if (linearOverride !== undefined) {
    linear = linearOverride;
  } else {
    if (
      progress === null ||
      progress === undefined ||
      typeof (progress as { __getValue?: () => number }).__getValue !== 'function'
    ) {
      return undefined;
    }
    try {
      linear = (progress as { __getValue: () => number }).__getValue();
    } catch {
      return undefined;
    }
  }
  if (!Number.isFinite(linear)) return undefined;
  const eased = evaluateEasing(easing, Math.max(0, Math.min(1, linear)));
  if (typeof prev === 'number' && typeof next === 'number') {
    return prev + (next - prev) * eased;
  }
  if (typeof prev === 'string' && typeof next === 'string') {
    const p = parseUnitString(prev);
    const n = parseUnitString(next);
    if (p && n && p.unit === n.unit) {
      return p.n + (n.n - p.n) * eased + p.unit;
    }
    const c1 = parseAnimColor(prev);
    const c2 = parseAnimColor(next);
    if (c1 !== null && c2 !== null) {
      return rgbaToCss(interpolateColorOklab(c1, c2, eased));
    }
  }
  return undefined;
}

function transformIdentity(kind: string): number | string {
  if (kind === 'translateX' || kind === 'translateY' || kind === 'translateZ') return 0;
  if (kind === 'scale' || kind === 'scaleX' || kind === 'scaleY') return 1;
  if (kind === 'rotate' || kind === 'rotateX' || kind === 'rotateY' || kind === 'rotateZ') {
    return '0deg';
  }
  if (kind === 'skewX' || kind === 'skewY') return '0deg';
  if (kind === 'perspective') return 1000;
  return 0;
}

/**
 * Collect the set of transform-kind names from a transform value.
 * Returns the kinds in source order. Accepts both string and array
 * forms (RN supports either as `transform`).
 */
function collectTransformKinds(value: unknown): string[] {
  const arr =
    typeof value === 'string'
      ? parseTransformString(value)
      : Array.isArray(value)
        ? normalizeTransformArray(value)
        : null;
  if (arr === null) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < arr.length; i++) {
    if (!seen.has(arr[i].kind)) {
      seen.add(arr[i].kind);
      out.push(arr[i].kind);
    }
  }
  return out;
}

/**
 * Add new kinds from `value` to `existing`, preserving order and
 * skipping duplicates. Mutates `existing`. The growing union ensures
 * the emitted transform array shape stays stable across the component's
 * lifetime;RN's `Animated.View` needs a fixed array length + kind
 * order to keep its native graph connected; without that the second
 * render with a different transform shape resets and snaps.
 */
function unionTransformKinds(existing: string[], value: unknown): void {
  const next = collectTransformKinds(value);
  for (let i = 0; i < next.length; i++) {
    if (existing.indexOf(next[i]) === -1) existing.push(next[i]);
  }
}

/**
 * Compute an Animated transform array using a stable, growing union of
 * all kinds the component has ever rendered. Components not present in
 * `prev`/`next` interpolate to/from their identity (visually inert).
 *
 * The returned shape `[{translateX: <Animated>}, {rotate: <Animated>}, …]`
 * is what RN's `Animated.View` consumes natively. The array length and
 * kind order match `kinds` exactly on every render.
 *
 * Per-kind interpolation routes through `buildSegmentedInterpolation`
 * with a single 0→1 segment so the easing curve is baked into the
 * outputRange. The native driver runs `Animated.timing` on a linear
 * timeline, so without sampling here a `cubic-bezier(...)` transition
 * would render linear visually.
 */
function interpolateTransform(
  progress: InterpolatableNode,
  prev: unknown,
  next: unknown,
  kinds: ReadonlyArray<string>,
  easing: EasingDescriptor,
  durationMs: number
): Array<Dict<unknown>> | null {
  const prevArr =
    typeof prev === 'string'
      ? parseTransformString(prev)
      : Array.isArray(prev)
        ? normalizeTransformArray(prev)
        : null;
  const nextArr =
    typeof next === 'string'
      ? parseTransformString(next)
      : Array.isArray(next)
        ? normalizeTransformArray(next)
        : null;
  if (prevArr === null || nextArr === null) return null;

  const prevByKind = new Map<string, number | string>();
  for (let i = 0; i < prevArr.length; i++) prevByKind.set(prevArr[i].kind, prevArr[i].value);
  const nextByKind = new Map<string, number | string>();
  for (let i = 0; i < nextArr.length; i++) nextByKind.set(nextArr[i].kind, nextArr[i].value);

  const out: Array<Dict<unknown>> = [];
  for (let i = 0; i < kinds.length; i++) {
    const kind = kinds[i];
    const prevVal = prevByKind.get(kind) ?? transformIdentity(kind);
    const nextVal = nextByKind.get(kind) ?? transformIdentity(kind);
    out.push({
      [kind]: buildSegmentedInterpolation(
        progress,
        [
          { offset: 0, value: prevVal },
          { offset: 1, value: nextVal },
        ],
        [easing],
        easing,
        durationMs
      ),
    });
  }
  return out;
}

/** Convert RN's `[{translateX: 10}, {rotate: '5deg'}]` array form into our component shape. */
function normalizeTransformArray(arr: ReadonlyArray<unknown>): TransformComponent[] {
  const out: TransformComponent[] = [];
  for (let i = 0; i < arr.length; i++) {
    const entry = arr[i];
    if (!entry || typeof entry !== 'object') continue;
    // RN entries are single-key objects
    for (const [kind, value] of Object.entries(entry)) {
      if (typeof value === 'number' || typeof value === 'string') out.push({ kind, value });
      break;
    }
  }
  return out;
}

function startTiming(
  scratch: AdapterScratch,
  state: PropAnim,
  duration: number,
  delay: number,
  easing: EasingDescriptor,
  prop: string,
  useNative: boolean,
  onTransitionEnd?: (event: NativeTransitionEvent) => void,
  options?: { initialProgress?: number; reportedDurationMs?: number }
): void {
  const Animated = getAnimated();
  if (!Animated) return;
  const initialProgress = options?.initialProgress ?? 0;
  const reportedDurationMs = options?.reportedDurationMs ?? duration;
  state.progress.setValue(initialProgress);
  if (debugEnabled) {
    dbg(
      'timing',
      prop,
      `${state.prev}→${state.next}`,
      `dur=${duration}ms`,
      `native=${useNative}`,
      `easing=${easing.kind}`
    );
  }
  const handle = Animated.timing(state.progress, {
    delay,
    duration,
    easing: LINEAR_EASING,
    toValue: 1,
    useNativeDriver: useNative,
  });
  scratch.running.add(handle);
  state.active = handle;
  state.activeEasing = easing;
  state.startedAt = nowMs();
  state.durationMs = duration;
  state.delayMs = delay;
  state.useNative = useNative;
  handle.start((result?: { finished: boolean }) => {
    scratch.running.delete(handle);
    const wasActive = state.active === handle;
    if (wasActive) {
      state.active = null;
      state.cachedOverride = undefined;
      state.reversingFactor = 1;
    }
    if (debugEnabled) dbg('timing-end', prop, `finished=${result?.finished ?? '?'}`);
    if (onTransitionEnd !== undefined && wasActive && result?.finished === true) {
      onTransitionEnd({ elapsedTime: reportedDurationMs / 1000, propertyName: prop });
    }
  });
}

/**
 * For each transitioning property, find the prev → next delta in
 * `baseValues` (the un-registered compiled style values); if changed,
 * snapshot prev/next, reset progress, and start a new timing.
 *
 * Returns a style array where the last entry is an overrides object
 * containing Animated.Values for transitioning props. Array merging
 * means the override wins over whatever shape `resolved` carries ;
 * works whether `resolved` is an object, a number (StyleSheet id in
 * production), an array, or a function (pseudo-state callback).
 */
function applyTransitions(
  scratch: AdapterScratch,
  transitions: TransitionDescriptor[],
  resolved: unknown,
  baseValues: Dict<unknown> | undefined,
  shouldReduce: boolean,
  firstMount: boolean,
  startingStyle: Dict<unknown> | undefined,
  requestRerender: () => void,
  onTransitionEnd?: (event: NativeTransitionEvent) => void
): unknown {
  const Animated = getAnimated();
  if (!Animated || !baseValues) return resolved;

  // Descriptor properties are already runtime-keyed (camelized +
  // passthrough-renamed) by `compileNative.toRuntimeKey`, so the map
  // keys match `baseValues` keys directly.
  const transitionsByProp = new Map<string, TransitionDescriptor>();
  let hasAll: TransitionDescriptor | null = null;
  for (let i = 0; i < transitions.length; i++) {
    const t = transitions[i];
    if (t.property === 'all') hasAll = t;
    else transitionsByProp.set(t.property, t);
  }

  for (const [k, p] of scratch.props) {
    const matched = transitionsByProp.get(k) ?? hasAll;
    const val = baseValues[k];
    if (!matched || val === null || val === undefined) {
      if (p.active) {
        try {
          p.active.stop();
        } catch {}
        scratch.running.delete(p.active);
        p.active = null;
      }
      if (p.discrete && p.discrete.flipTimeout !== null) {
        clearTimeout(p.discrete.flipTimeout);
        p.discrete.flipTimeout = null;
      }
      scratch.props.delete(k);
    }
  }

  // Driver eligibility is an invariant of the entire emitted `overrides` object:
  // all starting and already-active props must agree on native vs. JS driver.
  let allEligible = true;
  let anyAnimated = false;
  for (const k in baseValues) {
    const t = transitionsByProp.get(k) ?? hasAll;
    if (!t) continue;
    const next = baseValues[k];
    if (next === null || next === undefined) continue;
    const isTransform = k === 'transform';
    if (!isTransform && typeof next !== 'number' && typeof next !== 'string') continue;
    const existing = scratch.props.get(k);
    const willStart =
      existing === undefined
        ? firstMount &&
          startingStyle !== undefined &&
          startingStyle[k] !== undefined &&
          startingStyle[k] !== next
        : existing.next !== next;
    if (willStart) {
      if (shouldReduce || t.durationMs <= 0) continue;
      const prevForCheck = existing === undefined ? startingStyle?.[k] : existing.next;
      if (!isSmoothlyInterpolable(prevForCheck, next, isTransform)) continue;
      anyAnimated = true;
      if (!canUseNativeDriver(k)) {
        allEligible = false;
        break;
      }
    } else if (existing !== undefined && existing.active !== null) {
      anyAnimated = true;
      if (!canUseNativeDriver(k) || existing.useNative === false) {
        allEligible = false;
        break;
      }
    }
  }
  const cycleUseNative = anyAnimated && allEligible;

  if (!cycleUseNative) {
    for (const [k, state] of scratch.props) {
      if (state.active === null || state.useNative !== true) continue;
      const t = transitionsByProp.get(k) ?? hasAll;
      if (!t || baseValues[k] !== state.next) continue;
      const linearNow = readLinearProgress(state) ?? 0;
      const clampedLinear = Math.max(0, Math.min(1, linearNow));
      const activeEasing = state.activeEasing ?? t.timingFunction;
      const totalDur = state.durationMs ?? t.durationMs;
      const remainingDur = Math.max(1, totalDur * (1 - clampedLinear));
      const remainingDelay = Math.max(
        0,
        (state.delayMs ?? 0) - (nowMs() - (state.startedAt ?? nowMs()))
      );
      state.active.stop();
      scratch.running.delete(state.active);
      state.progress.stopAnimation?.();
      state.active = null;
      state.cachedOverride = undefined;
      state.progress = new Animated.Value(clampedLinear);
      startTiming(
        scratch,
        state,
        remainingDur,
        remainingDelay,
        activeEasing,
        k,
        false,
        onTransitionEnd,
        {
          initialProgress: clampedLinear,
          reportedDurationMs: totalDur,
        }
      );
    }
  }

  let overrides: Dict<unknown> | null = null;
  for (const k in baseValues) {
    const t = transitionsByProp.get(k) ?? hasAll;
    if (!t) continue;
    const next = baseValues[k];
    // Skip values we can't interpolate (objects/non-array compounds).
    // `transform` is a string or array;both supported below.
    if (next === null || next === undefined) continue;
    const isTransform = k === 'transform';
    if (!isTransform && typeof next !== 'number' && typeof next !== 'string') continue;

    let state = scratch.props.get(k);
    let changeStarted = false;
    if (state === undefined) {
      const startVal =
        firstMount && startingStyle && startingStyle[k] !== undefined && startingStyle[k] !== next
          ? startingStyle[k]
          : undefined;
      if (startVal !== undefined) {
        state = {
          prev: startVal,
          next,
          progress: new Animated.Value(0),
          active: null,
        };
        if (isTransform) {
          const kinds = collectTransformKinds(next);
          unionTransformKinds(kinds, startVal);
          state.transformKinds = kinds;
        }
        scratch.props.set(k, state);
        const startingInterpolable = isSmoothlyInterpolable(startVal, next, isTransform);
        if (shouldReduce || t.durationMs <= 0 || !startingInterpolable) {
          // Non-interpolable starting-style values would crash RN's
          // Animated.interpolate. Snap to next without animation; the
          // allow-discrete 50% flip path applies only to update-time
          // transitions, not the entry animation.
          state.progress.setValue(1);
        } else {
          startTiming(
            scratch,
            state,
            t.durationMs,
            t.delayMs,
            t.timingFunction,
            k,
            cycleUseNative,
            onTransitionEnd
          );
        }
        changeStarted = true;
        if (debugEnabled) {
          dbg('starting-style', k, `${describeTransform(startVal)} -> ${describeTransform(next)}`);
        }
      } else {
        state = {
          prev: next,
          next,
          progress: new Animated.Value(1),
          active: null,
        };
        const initialKinds = isTransform ? collectTransformKinds(next) : undefined;
        if (initialKinds !== undefined) state.transformKinds = initialKinds;
        scratch.props.set(k, state);
        if (debugEnabled) {
          dbg(
            'init',
            k,
            `value=${describeTransform(next)}`,
            initialKinds !== undefined ? `kinds=${initialKinds.join(',')}` : ''
          );
        }
        continue;
      }
    } else if (state.next !== next) {
      changeStarted = true;
      // Reversing-shortening-factor: true reversal is determined
      // against the ORIGINAL `state.prev` (the previous transition's
      // start value), before the mid-flight capture below overwrites
      // it. Retargeted transitions (different third value) keep
      // factor 1.
      const wasPrev = state.prev;
      let reverseFactor = 1;
      const activeEasing = state.activeEasing;
      const isReversal =
        state.active !== null && activeEasing !== undefined && Object.is(next, wasPrev);
      const linearNow = readLinearProgress(state);
      if (isReversal && linearNow !== undefined) {
        const eased = evaluateEasing(activeEasing, Math.max(0, Math.min(1, linearNow)));
        const oldFactor = state.reversingFactor ?? 1;
        const sum = eased * oldFactor + (1 - oldFactor);
        reverseFactor = Math.max(0, Math.min(1, Math.abs(sum)));
      }
      // An interrupted transition's new round starts from the
      // currently animated value, not from the prior end target. Try
      // to capture the mid-flight value; fall back to the prior end
      // target for shapes the helper can't reconstruct (transforms,
      // unit-mismatched strings).
      const wasNext = state.next;
      let newPrev: unknown = state.next;
      if (!isTransform && !Object.is(state.prev, state.next)) {
        const captured = captureCurrentValue(
          state.prev,
          state.next,
          state.progress,
          activeEasing ?? t.timingFunction,
          linearNow
        );
        if (captured !== undefined) newPrev = captured;
      }
      state.prev = newPrev;
      state.next = next;
      if (isTransform) {
        // Created with the state for every transform prop; the fallback
        // only covers a state that predates its first transform value.
        const kinds = state.transformKinds ?? [];
        unionTransformKinds(kinds, next);
        state.transformKinds = kinds;
        if (debugEnabled) {
          dbg(
            'change',
            k,
            `${describeTransform(wasNext)} → ${describeTransform(next)}`,
            `kinds=${kinds.join(',')}`
          );
        }
      } else if (debugEnabled) {
        dbg('change', k, `${wasNext} → ${next} (prev=${describeTransform(newPrev)})`);
      }
      // Fresh Animated.Value per transition. The previous one stays at
      // its terminal state (1);the previously-rendered interpolation
      // is still subscribed to it via RN's animated graph until the
      // commit unsubscribes it, so we let it sit at its final value
      // (= the just-visible value). If we instead `setValue(0)` on the
      // shared progress, the old interp re-evaluates at 0 → its
      // *prev*, which equals the new round's *next*, and RN paints
      // that as a one-frame flash to the final value. A fresh value
      // for the new interp avoids the cross-talk entirely.
      //
      // Stop any in-flight animation on the orphaned value so it
      // doesn't keep ticking into the void on the JS thread.
      state.progress.stopAnimation?.();
      state.active = null;
      state.cachedOverride = undefined;
      state.progress = new Animated.Value(0);
      state.reversingFactor = reverseFactor;
      // Cancel any pending discrete-flip; the new round restarts the clock.
      if (state.discrete && state.discrete.flipTimeout !== null) {
        clearTimeout(state.discrete.flipTimeout);
        state.discrete.flipTimeout = null;
      }
      const effectiveDuration = t.durationMs * reverseFactor;
      if (shouldReduce || effectiveDuration <= 0) {
        state.progress.setValue(1);
        delete state.discrete;
        if (debugEnabled) dbg('snap', k, 'duration=0 or reduce-motion');
      } else if (!isSmoothlyInterpolable(state.prev, state.next, isTransform)) {
        if (t.behavior === 'allow-discrete') {
          // Discrete-flip path. Override emits `prev` until 50%, then
          // `next` after. setTimeout fires the swap and triggers a
          // re-render via the hook-level state setter.
          const localState = state;
          const flipMs = t.delayMs + t.durationMs / 2;
          const flipTimeout = setTimeout(
            () => {
              if (localState.discrete) {
                localState.discrete.shown = next;
                localState.discrete.flipTimeout = null;
              }
              requestRerender();
            },
            Math.max(0, flipMs)
          );
          state.discrete = { flipTimeout, shown: state.prev };
          if (debugEnabled) dbg('discrete-flip', k, `flipAt=${flipMs}ms`);
        } else {
          // Discrete prop without `allow-discrete`: snap, no transition.
          state.progress.setValue(1);
          delete state.discrete;
          if (debugEnabled) dbg('discrete-snap', k, `${state.prev} → ${next}`);
        }
      } else {
        delete state.discrete;
        startTiming(
          scratch,
          state,
          effectiveDuration,
          t.delayMs,
          t.timingFunction,
          k,
          cycleUseNative,
          onTransitionEnd
        );
      }
    }
    // Skip override emission while at rest. RN Android Fabric's prop-set
    // serializer logs "Unsupported type for radius property" every commit
    // for length-percentage props that resolve to an `AnimatedInterpolation`,
    // even when the value would compute to the static `next`.
    const inDiscreteFlip = state.discrete !== undefined && state.discrete.flipTimeout !== null;
    if (!changeStarted && state.active === null && !inDiscreteFlip) continue;
    if (state.discrete !== undefined) {
      if (overrides === null) overrides = {};
      overrides[k] = state.discrete.shown;
      if (debugEnabled) dbg('emit-discrete', k, `shown=${state.discrete.shown}`);
      continue;
    }
    if (!changeStarted && state.cachedOverride !== undefined) {
      if (overrides === null) overrides = {};
      overrides[k] = state.cachedOverride;
      continue;
    }
    if (isTransform) {
      const emitKinds = state.transformKinds ?? [];
      const animatedTransform = interpolateTransform(
        state.progress,
        state.prev,
        state.next,
        emitKinds,
        t.timingFunction,
        t.durationMs
      );
      if (animatedTransform === null) continue;
      state.cachedOverride = animatedTransform;
      if (overrides === null) overrides = {};
      overrides[k] = animatedTransform;
      if (debugEnabled) {
        dbg(
          'emit-transform',
          `len=${animatedTransform.length}`,
          describeTransform(animatedTransform)
        );
      }
    } else {
      const interp = buildInterpolation(
        state.progress,
        state.prev,
        state.next,
        t.timingFunction,
        t.durationMs
      );
      state.cachedOverride = interp;
      if (overrides === null) overrides = {};
      overrides[k] = interp;
      if (debugEnabled) dbg('emit', k, `${state.prev}→${state.next}`);
    }
  }

  if (overrides === null) {
    if (debugEnabled) dbg('no-overrides');
    return resolved;
  }
  // Strip overridden keys from resolved so RN's Animated.View doesn't
  // briefly paint the static final value during the one-frame window
  // between React commit and the first Animated tick. With keys still
  // present in `resolved`, RN sees both `opacity: 0.25` (new static)
  // and `opacity: <interp>` and applies the static one for a frame
  // before the Animated subscription kicks in;visible as a flash to
  // the final value before the interpolation runs back from `prev`.
  return [stripOverriddenKeys(resolved, overrides), overrides];
}

/**
 * Remove `overrides`' keys from `style` so the only source of those
 * properties in the rendered style is the override (the Animated
 * interpolation). Handles plain objects, style arrays, and pseudo-state
 * functions; numeric StyleSheet ids are passed through unchanged
 * (their internal payload can't be edited and they're an in-prod
 * concern handled separately).
 */
function stripOverriddenKeys(style: unknown, overrides: Dict<unknown>): unknown {
  if (style === null || style === undefined) return style;
  if (typeof style === 'number') return style; // StyleSheet id; opaque
  if (Array.isArray(style)) {
    const out = new Array(style.length);
    for (let i = 0; i < style.length; i++) out[i] = stripOverriddenKeys(style[i], overrides);
    return out;
  }
  if (typeof style === 'function') {
    // Pseudo-state callbacks: wrap so the override keys are stripped
    // from whatever the callback returns at render time.
    return (state: unknown) => stripOverriddenKeys(style(state), overrides);
  }
  if (typeof style !== 'object') return style;
  let cloned: Dict<unknown> | null = null;
  for (const k in overrides) {
    if (k in style) {
      if (cloned === null) cloned = { ...style };
      delete cloned[k];
    }
  }
  return cloned ?? style;
}

function parseStop(stop: string): number {
  if (stop === 'from') return 0;
  if (stop === 'to') return 1;
  return parseFloat(stop) / 100;
}

function resolveKeyframes(
  keyframesDefs: CompiledKeyframes[],
  name: string,
  env: ResolveEnv
): NormalizedFrame[] | null {
  let def: CompiledKeyframes | null = null;
  for (let i = 0; i < keyframesDefs.length; i++) {
    if (keyframesDefs[i].name === name) def = keyframesDefs[i];
  }
  if (!def) return null;

  const out: NormalizedFrame[] = [];
  for (let i = 0; i < def.frames.length; i++) {
    const frame = def.frames[i];
    const decls =
      frame.resolvers && frame.resolvers.length > 0
        ? applyResolvers(frame.decls, frame.resolvers, env)
        : frame.decls;
    for (let s = 0; s < frame.stops.length; s++) {
      const nf: NormalizedFrame = { offset: parseStop(frame.stops[s]), decls };
      if (frame.easing) nf.easing = frame.easing;
      out.push(nf);
    }
  }
  out.sort((a, b) => a.offset - b.offset);
  return out.length > 0 ? out : null;
}

/** Frames match when every stop sits at the same offset with the same declaration values. */
function sameFrames(a: NormalizedFrame[], b: NormalizedFrame[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;

  for (let i = 0; i < a.length; i++) {
    const declsA = a[i].decls;
    const declsB = b[i].decls;
    if (a[i].offset !== b[i].offset) return false;
    if (declsA === declsB) continue;

    for (const key in declsA) {
      if (declsA[key] !== declsB[key]) return false;
    }
    for (const key in declsB) {
      if (!(key in declsA)) return false;
    }
  }

  return true;
}

function parseUnitString(v: string): { n: number; unit: string } | undefined {
  const m = /^(-?(?:\d+(?:\.\d*)?|\.\d+))([a-z]+|%)$/i.exec(v);
  return m ? { n: parseFloat(m[1]), unit: m[2] } : undefined;
}

interface RGBA255 {
  r: number;
  g: number;
  b: number;
  /** Alpha in 0..1 range (matches CSS `rgba()` output). */
  a: number;
}

/**
 * Resolve a named keyword / `hsl()` / `hwb()` string through react-native's
 * public `processColor`, so the library never reaches for a package it does
 * not declare (`@react-native/normalize-colors` is react-native's own
 * dependency and is invisible to third parties under strict installs).
 * `processColor` returns `0xAARRGGBB`: unsigned on iOS, a signed 32-bit int
 * on Android. `undefined` means the string is not a color; an object means a
 * platform color, which has no channels to read.
 */
function processNativeColor(s: string): number | null {
  const { processColor } = getRN();
  if (typeof processColor !== 'function') return null;
  const argb = processColor(s);
  return typeof argb === 'number' ? argb : null;
}

/**
 * Parse any CSS color string accepted by the spec into 8-bit RGB + 0..1
 * alpha. Tries paths in cost order:
 *
 *  1. Inline hex / `rgb()` / `rgba()` regex; covers the overwhelming
 *     majority of CSS-in-JS output without tokenization cost.
 *  2. Modern color functions (`oklch`, `oklab`, `lab`, `lch`, `hsl`,
 *     `hwb`, `color-mix`) via the static color-math polyfill. Falls
 *     through when an operand is a sentinel / `var()` / otherwise dynamic.
 *  3. RN's `processColor` for named keywords. Same table RN's
 *     StyleSheet pipeline consults at apply time.
 *
 * Returns null when none of the paths match; the caller snaps at 50%
 * (discrete interpolation) as the documented fallback for genuinely
 * unparseable colors.
 */
function nibble(c: number): number {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}

function srgbToLinear(v: number): number {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v: number): number {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

function srgbToOklab(
  r: number,
  g: number,
  b: number,
  alpha: number
): { L: number; a: number; b: number; alpha: number } {
  const rLin = srgbToLinear(r);
  const gLin = srgbToLinear(g);
  const bLin = srgbToLinear(b);
  const l = 0.4122214708 * rLin + 0.5363325363 * gLin + 0.0514459929 * bLin;
  const m = 0.2119034982 * rLin + 0.6806995451 * gLin + 0.1073969566 * bLin;
  const s = 0.0883024619 * rLin + 0.2817188376 * gLin + 0.6299787005 * bLin;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  return {
    L: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
    alpha,
  };
}

function oklabToRgb(
  L: number,
  a: number,
  b: number,
  alpha: number
): { a: number; b: number; g: number; r: number } {
  if (L >= 1) return { r: 1, g: 1, b: 1, a: alpha };
  if (L <= 0) return { r: 0, g: 0, b: 0, a: alpha };
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  const lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return {
    r: linearToSrgb(lr),
    g: linearToSrgb(lg),
    b: linearToSrgb(lb),
    a: alpha,
  };
}

function parseHexColor(t: string): RGBA255 | null {
  const len = t.length;
  if (len === 4 || len === 5) {
    const nr = nibble(t.charCodeAt(1));
    const ng = nibble(t.charCodeAt(2));
    const nb = nibble(t.charCodeAt(3));
    const na = len === 5 ? nibble(t.charCodeAt(4)) : 15;
    if (nr < 0 || ng < 0 || nb < 0 || na < 0) return null;
    return { r: nr * 17, g: ng * 17, b: nb * 17, a: len === 5 ? (na * 17) / 255 : 1 };
  }
  if (len === 7 || len === 9) {
    const r1 = nibble(t.charCodeAt(1));
    const r2 = nibble(t.charCodeAt(2));
    const g1 = nibble(t.charCodeAt(3));
    const g2 = nibble(t.charCodeAt(4));
    const b1 = nibble(t.charCodeAt(5));
    const b2 = nibble(t.charCodeAt(6));
    if (r1 < 0 || r2 < 0 || g1 < 0 || g2 < 0 || b1 < 0 || b2 < 0) return null;
    let a = 1;
    if (len === 9) {
      const a1 = nibble(t.charCodeAt(7));
      const a2 = nibble(t.charCodeAt(8));
      if (a1 < 0 || a2 < 0) return null;
      a = ((a1 << 4) | a2) / 255;
    }
    return { r: (r1 << 4) | r2, g: (g1 << 4) | g2, b: (b1 << 4) | b2, a };
  }
  return null;
}

const RGB_COLOR_RE =
  /^rgba?\(\s*(\d+(?:\.\d+)?|\.\d+)(%?)(?:\s*,\s*|\s+)(\d+(?:\.\d+)?|\.\d+)(%?)(?:\s*,\s*|\s+)(\d+(?:\.\d+)?|\.\d+)(%?)(?:\s*[,/]\s*(\d+(?:\.\d+)?|\.\d+)(%?))?\s*\)$/i;

function parseAnimColor(s: string): RGBA255 | null {
  const t = s.trim();

  if (t.charCodeAt(0) === 0x23) {
    return parseHexColor(t);
  }
  const m = RGB_COLOR_RE.exec(t);
  if (m !== null) {
    let alpha = 1;
    if (m[7] !== undefined) {
      const a = parseFloat(m[7]);
      alpha = m[8] === '%' ? a / 100 : a;
    }
    const r = parseFloat(m[1]);
    const g = parseFloat(m[3]);
    const b = parseFloat(m[5]);
    return {
      r: m[2] === '%' ? (r / 100) * 255 : r,
      g: m[4] === '%' ? (g / 100) * 255 : g,
      b: m[6] === '%' ? (b / 100) * 255 : b,
      a: alpha,
    };
  }

  const colorMath = getColorMathPack();
  if (colorMath !== undefined && t.indexOf('(') !== -1) {
    const tokens = tokenize(t);
    if (tokens.length === 1 && tokens[0].kind === TokenKind.Function) {
      const hex = colorMath.staticColorFunctionToHex(tokens[0]);
      if (hex !== null) {
        return parseHexColor(hex);
      }
    }
  }

  // Malformed rgb()/rgba() must not fall through to RN's normalize-colors,
  // whose permissive regex accepts `rgb(255)` as `rgb(2, 5, 5)`.
  if (/^rgba?\(/i.test(t)) return null;

  // Final path: named keywords via RN's `processColor`.
  const argb = processNativeColor(t);
  if (argb === null) return null;
  // `>>>` reads the high byte unsigned, so Android's signed form unpacks too.
  return {
    r: (argb >>> 16) & 0xff,
    g: (argb >>> 8) & 0xff,
    b: argb & 0xff,
    a: (argb >>> 24) / 255,
  };
}

function clampByte(x: number): number {
  if (x <= 0) return 0;
  if (x >= 255) return 255;
  return Math.round(x);
}

function rgbaToCss(c: RGBA255): string {
  return rgbaToCssRaw(c.r, c.g, c.b, c.a);
}

/** Channel-arg form of `rgbaToCss`. The α=1 / α=0 fast paths skip
 *  `toFixed(4)` since most color transitions never touch alpha. */
function rgbaToCssRaw(r: number, g: number, b: number, alpha: number): string {
  const rc = clampByte(r);
  const gc = clampByte(g);
  const bc = clampByte(b);
  if (alpha >= 1) return 'rgba(' + rc + ',' + gc + ',' + bc + ',1)';
  if (alpha <= 0) return 'rgba(' + rc + ',' + gc + ',' + bc + ',0)';
  return 'rgba(' + rc + ',' + gc + ',' + bc + ',' + alpha.toFixed(4) + ')';
}

/**
 * Fused `oklab → display sRGB → rgba()` for the per-sample interpolation
 * inner; the rgba() string is the only allocation per sample.
 *
 * MUST mirror the matrix + transfer in `oklabToRgb`/`finalizeSrgb`/
 * `linearToSrgb` in `colorMath.ts`. Update both together.
 */
function oklabToRgbaCss(L: number, a: number, b: number, alpha: number): string {
  let r: number;
  let g: number;
  let bl: number;
  if (L >= 1) {
    r = 1;
    g = 1;
    bl = 1;
  } else if (L <= 0) {
    r = 0;
    g = 0;
    bl = 0;
  } else {
    const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
    const s_ = L - 0.0894841775 * a - 1.291485548 * b;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    let lr = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    let lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    let lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
    lr = lr < 0 ? 0 : lr > 1 ? 1 : lr;
    lg = lg < 0 ? 0 : lg > 1 ? 1 : lg;
    lb = lb < 0 ? 0 : lb > 1 ? 1 : lb;
    r = lr <= 0.0031308 ? 12.92 * lr : 1.055 * Math.pow(lr, 1 / 2.4) - 0.055;
    g = lg <= 0.0031308 ? 12.92 * lg : 1.055 * Math.pow(lg, 1 / 2.4) - 0.055;
    bl = lb <= 0.0031308 ? 12.92 * lb : 1.055 * Math.pow(lb, 1 / 2.4) - 0.055;
  }
  return rgbaToCssRaw(r * 255, g * 255, bl * 255, alpha);
}

/**
 * Linearly interpolate parsed sRGBA in Oklab (CSS Color default interpolation space for color).
 */
function interpolateColorOklab(from: RGBA255, to: RGBA255, t: number): RGBA255 {
  const fromOk = srgbToOklab(from.r / 255, from.g / 255, from.b / 255, from.a);
  const toOk = srgbToOklab(to.r / 255, to.g / 255, to.b / 255, to.a);
  const L = fromOk.L + (toOk.L - fromOk.L) * t;
  const a = fromOk.a + (toOk.a - fromOk.a) * t;
  const b = fromOk.b + (toOk.b - fromOk.b) * t;
  const alpha = fromOk.alpha + (toOk.alpha - fromOk.alpha) * t;
  const out = oklabToRgb(L, a, b, alpha);
  return { r: out.r * 255, g: out.g * 255, b: out.b * 255, a: out.a };
}

interface FrameValue {
  offset: number;
  value: unknown;
}

function buildSegmentedInterpolation(
  progress: InterpolatableNode,
  values: FrameValue[],
  easings: Array<EasingDescriptor | undefined>,
  topEasing: EasingDescriptor,
  totalDurationMs: number
): unknown {
  if (values.length < 2) return values.length === 1 ? values[0].value : undefined;

  const inputRange: number[] = [];
  const numberRange: number[] = [];
  const stringRange: string[] = [];
  const isNumeric = values.every(v => typeof v.value === 'number');

  let sharedUnit: string | undefined;
  if (!isNumeric) {
    let detectedUnit: string | undefined;
    let allMatch = true;
    for (let i = 0; i < values.length; i++) {
      const val = values[i].value;
      if (val === 0) continue;
      if (typeof val !== 'string') {
        allMatch = false;
        break;
      }
      const parsed = parseUnitString(val);
      if (!parsed) {
        allMatch = false;
        break;
      }
      if (detectedUnit === undefined) {
        detectedUnit = parsed.unit;
      } else if (detectedUnit !== parsed.unit) {
        allMatch = false;
        break;
      }
    }
    if (allMatch && detectedUnit !== undefined) {
      sharedUnit = detectedUnit;
    }
  }

  for (let i = 0; i < values.length - 1; i++) {
    const from = values[i];
    const to = values[i + 1];
    const easing = easings[i] ?? topEasing;
    const segLen = to.offset - from.offset;
    const segDurationMs = segLen * totalDurationMs;
    const samples = easingToInterpolation(easing, samplesForDuration(segDurationMs));
    // Per-segment color parse (hoisted out of the sample loop). Accepts
    // anything `parseAnimColor` recognizes: hex, `rgb()`/`rgba()`,
    // `hsl()`, `hwb()`, modern function forms (`oklch`, `lab`,
    // `color-mix`), and named keywords via RN's `processColor`.
    // Falls through to the snap only when one side genuinely can't be
    // parsed (e.g. `currentColor`, mixed shapes).
    let segFromColor: RGBA255 | null = null;
    let segToColor: RGBA255 | null = null;
    let segFromOklab: ReturnType<typeof srgbToOklab> | null = null;
    let segToOklab: ReturnType<typeof srgbToOklab> | null = null;
    if (
      !isNumeric &&
      !sharedUnit &&
      typeof from.value === 'string' &&
      typeof to.value === 'string'
    ) {
      segFromColor = parseAnimColor(from.value);
      segToColor = parseAnimColor(to.value);
      if (segFromColor !== null && segToColor !== null) {
        // Precompute oklab endpoints once per segment (default color interpolation space).
        segFromOklab = srgbToOklab(
          segFromColor.r / 255,
          segFromColor.g / 255,
          segFromColor.b / 255,
          segFromColor.a
        );
        segToOklab = srgbToOklab(
          segToColor.r / 255,
          segToColor.g / 255,
          segToColor.b / 255,
          segToColor.a
        );
      }
    }
    for (let j = 0; j < samples.input.length; j++) {
      const t = samples.input[j];
      const eased = samples.output[j];
      const inp = from.offset + t * segLen;
      const replaceLast = inputRange.length > 0 && inputRange[inputRange.length - 1] === inp;
      if (!replaceLast) inputRange.push(inp);
      if (isNumeric) {
        const fromN = typeof from.value === 'number' ? from.value : NaN;
        const toN = typeof to.value === 'number' ? to.value : NaN;
        const v = fromN + (toN - fromN) * eased;
        if (replaceLast) numberRange[numberRange.length - 1] = v;
        else numberRange.push(v);
        continue;
      }
      let v: string;
      if (sharedUnit !== undefined) {
        const fromN =
          typeof from.value === 'number' ? from.value : parseFloat(from.value as string);
        const toN = typeof to.value === 'number' ? to.value : parseFloat(to.value as string);
        v = fromN + (toN - fromN) * eased + sharedUnit;
      } else if (segFromOklab !== null && segToOklab !== null) {
        const L = segFromOklab.L + (segToOklab.L - segFromOklab.L) * eased;
        const a = segFromOklab.a + (segToOklab.a - segFromOklab.a) * eased;
        const b = segFromOklab.b + (segToOklab.b - segFromOklab.b) * eased;
        const alpha = segFromOklab.alpha + (segToOklab.alpha - segFromOklab.alpha) * eased;
        v = oklabToRgbaCss(L, a, b, alpha);
      } else {
        // Genuinely discrete pair (e.g. `display: block` → `none`,
        // mixed shapes): discrete interpolation, 50% swap point.
        v = String(eased < 0.5 ? from.value : to.value);
      }
      if (replaceLast) stringRange[stringRange.length - 1] = v;
      else stringRange.push(v);
    }
  }

  // Ensure endpoints exist
  if (isNumeric) {
    padRangeEndpoints(inputRange, numberRange);
    return progress.interpolate({ inputRange, outputRange: numberRange, extrapolate: 'clamp' });
  }
  padRangeEndpoints(inputRange, stringRange);
  return progress.interpolate({ inputRange, outputRange: stringRange, extrapolate: 'clamp' });
}

/** Extend an interpolation range to cover 0 and 1, holding the nearest output. */
function padRangeEndpoints<T>(inputRange: number[], outputRange: T[]): void {
  if (inputRange[0] !== 0) {
    inputRange.unshift(0);
    outputRange.unshift(outputRange[0]);
  }
  if (inputRange[inputRange.length - 1] !== 1) {
    inputRange.push(1);
    outputRange.push(outputRange[outputRange.length - 1]);
  }
}

/** Add two parsed sRGB colors as Oklab component sums; alpha summed and clamped. */
function additiveCombineColor(base: RGBA255, frame: RGBA255): string {
  const baseOk = srgbToOklab(base.r / 255, base.g / 255, base.b / 255, base.a);
  const frameOk = srgbToOklab(frame.r / 255, frame.g / 255, frame.b / 255, frame.a);
  return oklabToRgbaCss(
    baseOk.L + frameOk.L,
    baseOk.a + frameOk.a,
    baseOk.b + frameOk.b,
    baseOk.alpha + frameOk.alpha
  );
}

/**
 * Additive composition (`add`): numeric pairs, matching-unit sums,
 * else oklab color sum when both parse as colors. Falls back to the
 * frame value otherwise (e.g. `currentColor`).
 */
function additiveCombine(base: unknown, frame: unknown): unknown {
  if (typeof base === 'number' && typeof frame === 'number') return base + frame;
  if (typeof base === 'string' && typeof frame === 'string') {
    const b = parseUnitString(base);
    const f = parseUnitString(frame);
    if (b && f && b.unit === f.unit) return `${b.n + f.n}${b.unit}`;
    const baseColor = parseAnimColor(base);
    if (baseColor !== null) {
      const frameColor = parseAnimColor(frame);
      if (frameColor !== null) return additiveCombineColor(baseColor, frameColor);
    }
  }
  return frame;
}

/**
 * Add a base transform to a frame transform per kind. Components on
 * both sides combine numerically (numeric+numeric or matching-unit
 * strings via {@link additiveCombine}). Kinds present only in the
 * base are emitted as-is; kinds present only in the frame are emitted
 * with the base contributing its identity (an absent transform
 * function contributes its identity).
 */
function additiveCombineTransform(base: unknown, frame: unknown): unknown {
  const baseComps =
    typeof base === 'string'
      ? parseTransformString(base)
      : Array.isArray(base)
        ? normalizeTransformArray(base)
        : null;
  const frameComps =
    typeof frame === 'string'
      ? parseTransformString(frame)
      : Array.isArray(frame)
        ? normalizeTransformArray(frame)
        : null;
  if (!baseComps || !frameComps) return frame;
  const baseByKind = new Map<string, number | string>();
  for (let i = 0; i < baseComps.length; i++) baseByKind.set(baseComps[i].kind, baseComps[i].value);
  const seen = new Set<string>();
  const out: Array<Dict<unknown>> = [];
  for (let i = 0; i < frameComps.length; i++) {
    const c = frameComps[i];
    const bv = baseByKind.get(c.kind);
    out.push({ [c.kind]: bv !== undefined ? additiveCombine(bv, c.value) : c.value });
    seen.add(c.kind);
  }
  for (let i = 0; i < baseComps.length; i++) {
    if (!seen.has(baseComps[i].kind)) out.push({ [baseComps[i].kind]: baseComps[i].value });
  }
  return out;
}

/**
 * Collect a single property's explicit keyframe values across `frames`,
 * additively combining with the underlying value where composition
 * requires it, then synthesize base-only offset-0/1 endpoints (if
 * missing and a base value exists) and sort by offset. Shared by both
 * the `transform` and scalar branches of `buildKeyframeInterpolations`,
 * which differ only in their `combine` function.
 */
interface FrameEntry extends FrameValue {
  easing?: EasingDescriptor;
}

function collectFrameEntries(
  frames: NormalizedFrame[],
  prop: string,
  baseVal: unknown,
  isAdditive: boolean,
  combine: (base: unknown, frame: unknown) => unknown
): FrameEntry[] {
  const out: FrameEntry[] = [];
  for (let i = 0; i < frames.length; i++) {
    if (frames[i].decls[prop] !== undefined) {
      const raw = frames[i].decls[prop];
      const value = isAdditive && baseVal !== undefined ? combine(baseVal, raw) : raw;
      const entry: FrameEntry = {
        offset: frames[i].offset,
        value,
      };
      const frameEasing = frames[i].easing;
      if (frameEasing) entry.easing = frameEasing;
      out.push(entry);
    }
  }
  if (baseVal !== undefined) {
    const has0 = out.some(f => f.offset === 0);
    const has1 = out.some(f => f.offset === 1);
    if (!has0) out.push({ offset: 0, value: baseVal });
    if (!has1) out.push({ offset: 1, value: baseVal });
  }
  out.sort((a, b) => a.offset - b.offset);
  return out;
}

interface KeyframeInterpolations {
  overrides: Dict<unknown>;
  transformKinds?: string[];
}

function buildKeyframeInterpolations(
  progress: InterpolatableNode,
  frames: NormalizedFrame[],
  topEasing: EasingDescriptor,
  baseValues: Dict<unknown> | undefined,
  durationMs: number,
  composition: AnimationDescriptor['composition'] = 'replace'
): KeyframeInterpolations {
  const isAdditive = composition === 'add' || composition === 'accumulate';
  const allProps = new Set<string>();
  for (let i = 0; i < frames.length; i++) {
    for (const k in frames[i].decls) allProps.add(k);
  }

  const overrides: Dict<unknown> = {};
  let transformKinds: string[] | undefined;

  for (const prop of allProps) {
    if (prop === 'transform') {
      const base0 = baseValues ? baseValues[prop] : undefined;
      // Additive composition combines base transform with frame
      // transform component-by-component; synthesized offset-0/1
      // entries stay base-only so the underlying value is visible at
      // endpoints with no explicit keyframe.
      const framesByOffset = collectFrameEntries(
        frames,
        prop,
        base0,
        isAdditive,
        additiveCombineTransform
      );

      if (framesByOffset.length < 2) continue;

      // Collect all kinds across all frames
      const allKinds: string[] = [];
      for (let i = 0; i < framesByOffset.length; i++) {
        unionTransformKinds(allKinds, framesByOffset[i].value);
      }
      transformKinds = allKinds;

      // Build per-kind interpolation
      const transformArr: Array<Dict<unknown>> = [];
      for (let ki = 0; ki < allKinds.length; ki++) {
        const kind = allKinds[ki];
        const values: FrameValue[] = [];
        const easings: Array<EasingDescriptor | undefined> = [];

        for (let fi = 0; fi < framesByOffset.length; fi++) {
          const f = framesByOffset[fi];
          const comps =
            typeof f.value === 'string'
              ? parseTransformString(f.value)
              : Array.isArray(f.value)
                ? normalizeTransformArray(f.value)
                : [];
          let found: number | string = transformIdentity(kind);
          for (let ci = 0; ci < comps.length; ci++) {
            if (comps[ci].kind === kind) {
              found = comps[ci].value;
              break;
            }
          }
          values.push({ offset: f.offset, value: found });
          if (fi < framesByOffset.length - 1) {
            easings.push(f.easing);
          }
        }

        const interp = buildSegmentedInterpolation(
          progress,
          values,
          easings,
          topEasing,
          durationMs
        );
        transformArr.push({ [kind]: interp });
      }

      overrides[prop] = transformArr;
    } else {
      const values: FrameValue[] = [];
      const easings: Array<EasingDescriptor | undefined> = [];

      // Additive composition adds explicit keyframe values on top of
      // the underlying value. Synthesized offset-0/1 endpoints remain
      // base-only (base + 0 = base), preserving the documented
      // "underlying value seen at endpoints" semantics.
      const baseVal = baseValues ? baseValues[prop] : undefined;
      const collected = collectFrameEntries(frames, prop, baseVal, isAdditive, additiveCombine);

      if (collected.length < 2) continue;

      for (let i = 0; i < collected.length; i++) {
        values.push({ offset: collected[i].offset, value: collected[i].value });
        if (i < collected.length - 1) {
          easings.push(collected[i].easing);
        }
      }

      const interp = buildSegmentedInterpolation(progress, values, easings, topEasing, durationMs);
      overrides[prop] = interp;
    }
  }

  const result: KeyframeInterpolations = { overrides };
  if (transformKinds) result.transformKinds = transformKinds;
  return result;
}

function startKeyframeAnimation(
  scratch: AdapterScratch,
  animS: AnimScratch,
  desc: AnimationDescriptor,
  useNative: boolean,
  requestRerender: () => void,
  onAnimationEnd?: (event: NativeAnimationEvent) => void
): void {
  const Animated = getAnimated();
  if (!Animated) return;

  let duration = desc.durationMs;
  let delay = desc.delayMs;
  const isReverse = desc.direction === 'reverse' || desc.direction === 'alternate-reverse';
  const isAlternate = desc.direction === 'alternate' || desc.direction === 'alternate-reverse';
  const iterCount = desc.iterationCount;

  // Negative delay: skip ahead
  let initialProgress = isReverse ? 1 : 0;
  if (delay < 0) {
    const skipMs = Math.abs(delay);
    const skipFrac = Math.min(skipMs / duration, 1);
    initialProgress = isReverse ? 1 - skipFrac : skipFrac;
    delay = 0;
  }

  // Resuming from `animation-play-state: paused`. Resume must
  // continue from the captured progress, both within the current
  // iteration AND from the current iteration index. Three resume
  // tracks:
  //
  //  1. Single iteration (iterCount===1, non-alternate): shrink the
  //     timing to the remaining segment and let the main body
  //     construction emit it.
  //  2. Multi-iteration (non-alternate, integer or `Infinity`,
  //     forward or reverse): build a `sequence([partial_current,
  //     loop(remaining)])` so the adapter resumes at the captured
  //     iteration rather than restarting from cycle 0. Reverse
  //     loops route through `loopableIter` which prepends a duration-0
  //     reset-to-1 step before each iteration; `Animated.loop` calls
  //     `resetAnimation()` between iterations, which restores the
  //     AnimatedValue to its construction-time starting value (0) and
  //     would otherwise leave reverse iters animating 0→0.
  //  3. Alternate / alternate-reverse (integer iterCount): build an
  //     explicit `sequence([partial_current, ...remaining_iters])`
  //     where each remaining iter's direction is computed from the
  //     iteration index parity. Each timing in the sequence starts
  //     from the value left by the previous timing, so the reset
  //     issue from track 2 doesn't apply here.
  //
  //  Infinite alternate is the one remaining shape on the restart
  //  fallback; loop-of-pairs with parity-aware first-pair direction
  //  needs another reset wrapper that this round doesn't tackle.
  const resumeAt = animS.pausedAt;
  const pausedIter = animS.pausedIterIndex ?? 0;
  const canResumeMultiIter =
    resumeAt !== undefined &&
    duration > 0 &&
    !isAlternate &&
    (iterCount === Infinity || Number.isInteger(iterCount)) &&
    iterCount > 1 &&
    pausedIter < iterCount;
  const canResumeAlternate =
    resumeAt !== undefined &&
    duration > 0 &&
    isAlternate &&
    (iterCount === Infinity || Number.isInteger(iterCount)) &&
    iterCount > 1 &&
    pausedIter < iterCount;

  // For alternate, iter parity decides direction within an iteration.
  // `alternate`: even iter forward (0→1), odd iter reverse (1→0).
  // `alternate-reverse`: even iter reverse (1→0), odd iter forward.
  const currentIterIsReverseSense = canResumeAlternate
    ? isReverse
      ? pausedIter % 2 === 0
      : pausedIter % 2 === 1
    : false;

  if (resumeAt !== undefined && iterCount === 1 && !isAlternate && duration > 0) {
    if (isReverse) {
      initialProgress = resumeAt;
      duration = Math.max(0, duration * resumeAt);
    } else {
      initialProgress = resumeAt;
      duration = Math.max(0, duration * (1 - resumeAt));
    }
    delay = 0;
  } else if (canResumeMultiIter || canResumeAlternate) {
    initialProgress = resumeAt;
  }
  delete animS.pausedAt;
  delete animS.pausedIterIndex;

  animS.initialProgress = initialProgress;
  animS.progress.setValue(initialProgress);

  const makeForward = (dur: number, dl: number) =>
    Animated.timing(animS.progress, {
      toValue: 1,
      duration: dur,
      delay: dl,
      easing: LINEAR_EASING,
      useNativeDriver: useNative,
    });

  const makeReverse = (dur: number, dl: number) =>
    Animated.timing(animS.progress, {
      toValue: 0,
      duration: dur,
      delay: dl,
      easing: LINEAR_EASING,
      useNativeDriver: useNative,
    });

  /** Zero-duration timing that snaps `animS.progress` straight to `toValue`, optionally after `delay`. */
  const snap = (toValue: number, delay = 0) =>
    Animated.timing(animS.progress, {
      toValue,
      duration: 0,
      delay,
      easing: LINEAR_EASING,
      useNativeDriver: useNative,
    });

  /**
   * Build one iteration body suitable for `Animated.loop`. Forward
   * iterations pass through; reverse iterations are wrapped in a
   * `sequence([snap_to_1, makeReverse])` so each loop iteration starts
   * at progress=1 rather than 0. Required because `Animated.loop` calls
   * `Animated.Value.resetAnimation()` between iterations, which resets
   * the value to the construction-time starting value (0 here). Without
   * the snap, reverse loops animate 0→0 from iteration 2 onward.
   */
  const loopableIter = (dur: number): CompositeAnimation => {
    const timing = isReverse ? makeReverse(dur, 0) : makeForward(dur, 0);
    if (!isReverse) return timing;
    return Animated.sequence([snap(1), timing]);
  };

  /**
   * Build a two-iteration alternate pair suitable for `Animated.loop`.
   * `firstIsReverseSense=false`: `[fwd 0→1, bwd 1→0]`. After pair:
   * progress=0, which matches `Animated.loop`'s reset-to-0 for the
   * next iteration's start.
   * `firstIsReverseSense=true`: `[snap_to_1, fwd 1→0, bwd 0→1]`.
   * `Animated.loop` resets to 0 between iterations, but the snap-to-1
   * step inside the pair restores progress=1 before the reverse leg
   * runs. Without the snap the leg would animate 0→0.
   */
  const alternatePair = (dur: number, firstIsReverseSense: boolean): CompositeAnimation => {
    if (!firstIsReverseSense) {
      return Animated.sequence([makeForward(dur, 0), makeReverse(dur, 0)]);
    }
    return Animated.sequence([snap(1), makeReverse(dur, 0), makeForward(dur, 0)]);
  };

  let body: CompositeAnimation;

  if (canResumeMultiIter) {
    // Multi-iter resume path. Emit one partial timing for the current
    // iteration's remainder, then loop the remaining full iterations.
    // `loopableIter` wraps reverse iterations in a snap-to-1 reset so
    // they survive `Animated.loop`'s between-iteration reset.
    const ra = resumeAt;
    const partialDuration = isReverse
      ? Math.max(0, duration * ra)
      : Math.max(0, duration * (1 - ra));
    const partial = isReverse ? makeReverse(partialDuration, 0) : makeForward(partialDuration, 0);
    const remaining = iterCount === Infinity ? Infinity : iterCount - pausedIter - 1;
    if (remaining <= 0) {
      body = partial;
    } else {
      // Always go through `Animated.loop` for the remainder. Its
      // between-iteration `reset()` snaps value back to 0, which
      // forward iters can start from directly; reverse iters carry
      // their own snap-to-1 inside `loopableIter`. Skipping the loop
      // wrapper for `remaining === 1` would mean the post-partial
      // timing starts from the partial's end value (1 for forward,
      // 0 for reverse) and animate to the same value (no motion).
      const loopBody = Animated.loop(loopableIter(duration), {
        iterations: remaining === Infinity ? -1 : remaining,
      });
      // Native `Animated.loop` calls `_startNativeLoop` (single native
      // timing with `iterations`). Android/iOS `FrameBasedAnimation`
      // samples `fromValue` from the node only on the first loop
      // (`currentLoop == 1`). The resume partial ends at progress=1
      // for forward keyframes, so the next native loop would see
      // `fromValue === toValue === 1` (zero delta) and appear frozen
      // after the partial. JS-driven loops still run `reset()` between
      // iterations; insert a 0-duration snap back to the cycle start
      // only for the native forward case.
      const needsNativeLoopRestartSnap = useNative && !isReverse;
      const snapToLoopStart = snap(0);
      body = needsNativeLoopRestartSnap
        ? Animated.sequence([partial, snapToLoopStart, loopBody])
        : Animated.sequence([partial, loopBody]);
    }
  } else if (canResumeAlternate) {
    // Alternate resume path. The current iteration's direction is
    // decided by parity of `pausedIter` against the overall direction
    // mode. After the partial, subsequent iterations alternate.
    //
    // Finite iterCount: explicit `Animated.sequence` of [partial,
    // ...rest] timings where each timing's direction flips. Sequence
    // semantics let each timing pick up from the previous timing's
    // end value without needing the snap-to-1 trick that
    // `Animated.loop` requires.
    //
    // Infinite iterCount: build `sequence([partial, loop(pair)])`
    // where `pair` leads with the iteration that comes immediately
    // after the partial. `alternatePair` handles the reset-aware
    // construction so the pair survives `Animated.loop`'s between-
    // iteration reset.
    const ra = resumeAt;
    const partial = currentIterIsReverseSense
      ? makeReverse(duration * ra, 0)
      : makeForward(duration * (1 - ra), 0);
    const nextIsReverseSense = !currentIterIsReverseSense;
    if (iterCount === Infinity) {
      const pair = alternatePair(duration, nextIsReverseSense);
      body = Animated.sequence([partial, Animated.loop(pair)]);
    } else {
      const remaining = iterCount - pausedIter - 1;
      const parts: CompositeAnimation[] = [partial];
      let curIsReverse = nextIsReverseSense;
      for (let i = 0; i < remaining; i++) {
        parts.push(curIsReverse ? makeReverse(duration, 0) : makeForward(duration, 0));
        curIsReverse = !curIsReverse;
      }
      body = parts.length === 1 ? parts[0] : Animated.sequence(parts);
    }
  } else if (isAlternate) {
    // Alternate / alternate-reverse fresh start. The first iteration's
    // direction is the "reverse sense" when `alternate-reverse`; we
    // route every multi-iteration loop body through `alternatePair`
    // which prepends a snap-to-1 step when the pair leads with reverse.
    // `Animated.loop` otherwise resets value to 0 between pair iters
    // and would break the reverse leg.
    const pairLeadsReverse = isReverse;
    const pair = alternatePair(duration, pairLeadsReverse);

    if (iterCount === Infinity) {
      const looped = Animated.loop(pair);
      body = delay > 0 ? Animated.sequence([snap(initialProgress, delay), looped]) : looped;
    } else {
      const fullPairs = Math.floor(iterCount / 2);
      const remainder = iterCount - fullPairs * 2;
      const parts: CompositeAnimation[] = [];
      let delayConsumed = false;

      if (fullPairs > 0) {
        if (delay > 0) {
          parts.push(snap(initialProgress, delay));
          delayConsumed = true;
        }
        parts.push(fullPairs === 1 ? pair : Animated.loop(pair, { iterations: fullPairs }));
      }

      if (remainder > 0) {
        const firstDelay = !delayConsumed ? delay : 0;
        if (remainder >= 1) {
          parts.push(
            isReverse ? makeReverse(duration, firstDelay) : makeForward(duration, firstDelay)
          );
          const frac = remainder - 1;
          if (frac > 0) {
            parts.push(
              isReverse ? makeForward(duration * frac, 0) : makeReverse(duration * frac, 0)
            );
          }
        } else {
          parts.push(
            isReverse
              ? makeReverse(duration * remainder, firstDelay)
              : makeForward(duration * remainder, firstDelay)
          );
        }
      }

      body = parts.length === 1 ? parts[0] : Animated.sequence(parts);
    }
  } else {
    // normal or reverse (no alternation)
    if (iterCount === 1) {
      // Single iteration: no loop wrapper needed. The outer
      // `setValue(initialProgress)` holds.
      body = isReverse ? makeReverse(duration, delay) : makeForward(duration, delay);
    } else if (iterCount === Infinity || iterCount % 1 === 0) {
      // Looped iterations. Route through `loopableIter` so reverse
      // direction snaps value back to 1 before each inner timing;
      // `Animated.loop`'s between-iteration reset otherwise leaves
      // reverse loops animating 0→0 after the first iteration.
      const inner = loopableIter(duration);
      const iters = iterCount === Infinity ? Infinity : iterCount;
      // The first loop iteration also gets a reset() call, which can
      // clobber `setValue(initialProgress)`. For reverse the inner
      // sequence's snap-to-1 step restores progress=1, so the loop is
      // self-contained. For forward, value at 0 (from setValue or
      // reset) matches the iter's starting expectation already.
      body =
        delay > 0
          ? Animated.sequence([
              // 0-duration delay-only timing so `Animated.loop` runs
              // after the requested delay. `Animated.loop` doesn't
              // expose its own delay parameter.
              snap(initialProgress, delay),
              Animated.loop(inner, {
                iterations: iters === Infinity ? -1 : iters,
              }),
            ])
          : Animated.loop(inner, { iterations: iters === Infinity ? -1 : iters });
    } else {
      const fullIters = Math.floor(iterCount);
      const remainder = iterCount - fullIters;
      const parts: CompositeAnimation[] = [];
      // Apply delay once at the start of the sequence rather than per
      // iteration. The first concrete timing (full iter or remainder)
      // carries the delay; routing through a synthetic 0-duration
      // delay timing keeps the inner loop's per-iter behavior pure.
      if (fullIters > 0) {
        if (fullIters === 1) {
          parts.push(isReverse ? makeReverse(duration, delay) : makeForward(duration, delay));
        } else {
          if (delay > 0) {
            parts.push(snap(initialProgress, delay));
          }
          parts.push(
            Animated.loop(loopableIter(duration), {
              iterations: fullIters,
            })
          );
        }
      }
      const remDur = duration * remainder;
      // Remainder iter inherits the delay only when there are no
      // preceding full iters to carry it.
      const remDelay = parts.length === 0 ? delay : 0;
      parts.push(isReverse ? makeReverse(remDur, remDelay) : makeForward(remDur, remDelay));
      body = parts.length === 1 ? parts[0] : Animated.sequence(parts);
    }
  }

  const handle: AnimationHandle = {
    stop: () => {
      try {
        body.stop?.();
      } catch {}
    },
  };
  scratch.running.add(handle);
  animS.handle = handle;
  animS.useNative = useNative;

  if (animS.delayTimer !== undefined && animS.delayTimer !== null) {
    clearTimeout(animS.delayTimer);
    animS.delayTimer = null;
  }
  animS.delayDone = delay <= 0;

  const totalElapsedSec = (desc.durationMs * (iterCount === Infinity ? 1 : iterCount)) / 1000;
  animS.startedAt = nowMs();
  animS.delayMs = delay;

  if (delay > 0 && (desc.fillMode === 'none' || desc.fillMode === 'forwards')) {
    animS.delayTimer = setTimeout(() => {
      animS.delayTimer = null;
      if (animS.handle === handle) {
        animS.delayDone = true;
        requestRerender();
      }
    }, delay);
  }

  body.start((result?: { finished: boolean }) => {
    scratch.running.delete(handle);
    const wasActive = animS.handle === handle;
    if (wasActive) {
      animS.handle = null;
      if (animS.delayTimer !== undefined && animS.delayTimer !== null) {
        clearTimeout(animS.delayTimer);
        animS.delayTimer = null;
      }
    }
    if (wasActive && result && result.finished === true) {
      animS.finished = true;
      if (desc.fillMode === 'none' || desc.fillMode === 'backwards') {
        animS.overrides = {};
        requestRerender();
      }
      if (onAnimationEnd !== undefined) {
        onAnimationEnd({ animationName: desc.name, elapsedTime: totalElapsedSec });
      }
    }
    if (debugEnabled) dbg('anim-end', animS.name, `finished=${result?.finished ?? '?'}`);
  });

  if (debugEnabled) {
    dbg(
      'anim-start',
      animS.name,
      `dur=${duration}`,
      `delay=${delay}`,
      `iter=${iterCount}`,
      `dir=${desc.direction}`,
      `fill=${desc.fillMode}`,
      `native=${useNative}`
    );
  }
}

function applyAnimations(
  scratch: AdapterScratch,
  animations: AnimationDescriptor[],
  keyframesDefs: CompiledKeyframes[],
  resolved: unknown,
  baseValues: Dict<unknown> | undefined,
  env: ResolveEnv,
  shouldReduce: boolean,
  scrollTimelines: ScrollTimelineContextValue,
  viewSubject: ViewSubjectLayout | null,
  requestRerender: () => void,
  onAnimationEnd?: (event: NativeAnimationEvent) => void
): unknown {
  const Animated = getAnimated();
  if (!Animated || !baseValues) return resolved;

  if (!scratch.anims) scratch.anims = [];

  const resolvedFrames: Array<NormalizedFrame[] | null> = new Array(animations.length);
  let allAnimationsNative = nativeDriverSupportedOnPlatform();
  for (let idx = 0; idx < animations.length; idx++) {
    const desc = animations[idx];
    const tlKind = desc.timeline !== undefined ? desc.timeline.kind : 'auto';
    if (tlKind === 'none' || desc.name === 'none' || shouldReduce) {
      resolvedFrames[idx] = null;
      continue;
    }
    if (tlKind === 'auto' && desc.durationMs <= 0) {
      resolvedFrames[idx] = null;
      continue;
    }
    const frames = resolveKeyframes(keyframesDefs, desc.name, env);
    resolvedFrames[idx] = frames;
    if (frames !== null && !framesAllowNativeDriver(frames)) {
      allAnimationsNative = false;
    }
  }

  let mergedOverrides: Dict<unknown> | null = null;

  for (let idx = 0; idx < animations.length; idx++) {
    const desc = animations[idx];
    const frames = resolvedFrames[idx];
    const tlKind = desc.timeline !== undefined ? desc.timeline.kind : 'auto';

    if (tlKind !== 'auto') {
      let animS: AnimScratch;
      if (idx < scratch.anims.length) {
        animS = scratch.anims[idx];
      } else {
        animS = createAnimScratch(Animated);
        scratch.anims.push(animS);
      }
      stopAnimScratch(scratch, animS);
      const target = frames !== null ? resolveTimelineEntry(desc, scrollTimelines) : null;
      const node =
        target !== null
          ? buildScrollProgressNode(
              desc,
              target.entry,
              target.axis,
              viewSubject,
              allAnimationsNative
            )
          : null;
      if (target === null || node === null || frames === null) {
        animS.overrides = {};
        animS.name = '';
        delete animS.timelineKey;
        animS.finished = false;
        continue;
      }
      const key = scrollTimelineKey(
        desc,
        target.entry,
        target.axis,
        viewSubject,
        allAnimationsNative
      );
      if (
        animS.name !== desc.name ||
        animS.timelineKey !== key ||
        !sameFrames(animS.frames, frames)
      ) {
        animS.name = desc.name;
        animS.timelineKey = key;
        animS.finished = false;
        delete animS.startedAt;
        delete animS.delayMs;
        const result = buildKeyframeInterpolations(
          node,
          frames,
          desc.timingFunction,
          baseValues,
          desc.durationMs > 0 ? desc.durationMs : 1000,
          desc.composition
        );
        animS.overrides = result.overrides;
        animS.frames = frames;
        if (result.transformKinds) animS.transformKinds = result.transformKinds;
      }
      if (Object.keys(animS.overrides).length > 0) {
        if (mergedOverrides === null) mergedOverrides = {};
        for (const k in animS.overrides) {
          mergedOverrides[k] = animS.overrides[k];
        }
      }
      continue;
    }

    if (desc.name === 'none' || desc.durationMs <= 0 || shouldReduce) {
      if (idx < scratch.anims.length) {
        const old = scratch.anims[idx];
        stopAnimScratch(scratch, old);
        old.overrides = {};
        old.finished = true;
        old.name = '';
      }
      continue;
    }

    if (!frames) continue;

    let animS: AnimScratch;
    if (idx < scratch.anims.length) {
      animS = scratch.anims[idx];
    } else {
      animS = createAnimScratch(Animated);
      scratch.anims.push(animS);
    }

    const driverChanged =
      animS.name === desc.name &&
      animS.timelineKey === undefined &&
      animS.handle !== null &&
      animS.useNative !== undefined &&
      animS.useNative !== allAnimationsNative;

    if (animS.name !== desc.name || animS.timelineKey !== undefined || driverChanged) {
      stopAnimScratch(scratch, animS);
      delete animS.timelineKey;
      animS.progress.stopAnimation?.();
      animS.progress = new Animated.Value(0);
      animS.name = desc.name;
      animS.finished = false;
      animS.prevPlayState = desc.playState;
      animS.priorElapsedMs = desc.delayMs < 0 ? -desc.delayMs : 0;

      const result = buildKeyframeInterpolations(
        animS.progress,
        frames,
        desc.timingFunction,
        baseValues,
        desc.durationMs,
        desc.composition
      );
      animS.overrides = result.overrides;
      animS.frames = frames;
      if (result.transformKinds) animS.transformKinds = result.transformKinds;

      if (desc.playState === 'running') {
        startKeyframeAnimation(
          scratch,
          animS,
          desc,
          allAnimationsNative,
          requestRerender,
          onAnimationEnd
        );
      }
    } else {
      if (!sameFrames(animS.frames, frames)) {
        const result = buildKeyframeInterpolations(
          animS.progress,
          frames,
          desc.timingFunction,
          baseValues,
          desc.durationMs,
          desc.composition
        );
        animS.overrides = result.overrides;
        animS.frames = frames;
        if (result.transformKinds) animS.transformKinds = result.transformKinds;
      }

      if (animS.prevPlayState !== desc.playState) {
        if (desc.playState === 'paused' && animS.handle) {
          let wallProgress: number | undefined;
          if (animS.startedAt !== undefined && desc.durationMs > 0) {
            const runElapsed = Math.max(0, nowMs() - animS.startedAt - (animS.delayMs ?? 0));
            const totalElapsed = (animS.priorElapsedMs ?? 0) + runElapsed;
            animS.priorElapsedMs = totalElapsed;
            const iterIdx = Math.floor(totalElapsed / desc.durationMs);
            animS.pausedIterIndex = iterIdx;
            const frac = (totalElapsed - iterIdx * desc.durationMs) / desc.durationMs;
            const isRev = desc.direction === 'reverse' || desc.direction === 'alternate-reverse';
            const isAlt = desc.direction === 'alternate' || desc.direction === 'alternate-reverse';
            const iterIsRev = isAlt ? (isRev ? iterIdx % 2 === 0 : iterIdx % 2 === 1) : isRev;
            wallProgress = Math.min(1, Math.max(0, iterIsRev ? 1 - frac : frac));
          }
          const wasNative = animS.useNative === true;
          stopAnimScratch(scratch, animS);
          const pv = animS.progress as {
            __getValue?: () => number;
            stopAnimation?: (cb?: (value: number) => void) => void;
          };
          let captured: number | undefined;
          if (typeof pv.stopAnimation === 'function') {
            pv.stopAnimation((value: number) => {
              if (Number.isFinite(value)) captured = Math.min(1, Math.max(0, value));
            });
          } else if (typeof pv.__getValue === 'function') {
            try {
              const v = pv.__getValue();
              if (Number.isFinite(v)) captured = Math.min(1, Math.max(0, v));
            } catch {}
          }
          if (
            wasNative &&
            wallProgress !== undefined &&
            (captured === undefined || captured === animS.initialProgress)
          ) {
            animS.pausedAt = wallProgress;
            animS.progress.setValue(wallProgress);
          } else if (captured !== undefined) {
            animS.pausedAt = captured;
          }
        } else if (desc.playState === 'running' && !animS.handle && !animS.finished) {
          startKeyframeAnimation(
            scratch,
            animS,
            desc,
            allAnimationsNative,
            requestRerender,
            onAnimationEnd
          );
        }
        animS.prevPlayState = desc.playState;
      }
    }

    if (animS.finished && (desc.fillMode === 'none' || desc.fillMode === 'backwards')) continue;
    const inDelay =
      !animS.delayDone &&
      animS.startedAt !== undefined &&
      animS.delayMs !== undefined &&
      animS.delayMs > 0 &&
      !animS.finished &&
      nowMs() - animS.startedAt < animS.delayMs;
    if (inDelay && (desc.fillMode === 'none' || desc.fillMode === 'forwards')) continue;
    if (Object.keys(animS.overrides).length > 0) {
      if (mergedOverrides === null) mergedOverrides = {};
      for (const k in animS.overrides) {
        mergedOverrides[k] = animS.overrides[k];
      }
    }
  }

  if (scratch.anims.length > animations.length) {
    for (const removed of scratch.anims.splice(animations.length)) {
      stopAnimScratch(scratch, removed);
    }
  }

  if (mergedOverrides === null) return resolved;
  return [stripOverriddenKeys(resolved, mergedOverrides), mergedOverrides];
}

const animatedAdapter: AnimationAdapter = {
  id: 'animated',
  useAnimatedStyle(input: AnimatedStyleInput): AnimatedStyleOutput {
    const { compiled, resolved, target, env } = input;

    // No animation work to do;bail without paying for refs/effects.
    // The hook order rule still holds: `useImpl` calls this hook
    // unconditionally on the slow path, but the slow path is fixed at
    // construction.
    const hasTransition = compiled.transitions !== undefined;
    const hasAnimation = compiled.animations !== undefined;
    const hasStarting = compiled.startingStyle !== undefined;

    const scratchRef = React.useRef<AdapterScratch | null>(null);
    if (scratchRef.current === null) scratchRef.current = createScratch();
    const scratch = scratchRef.current;

    // Scroll progress timelines in scope (published by styled scroll
    // containers). Read unconditionally for stable hook order.
    const scrollTimelines = React.useContext(NativeStyleContext).scrollTimeline;

    // Tick counter: bumped from setTimeout callbacks (e.g. allow-discrete
    // 50%-flip) so the hook re-runs and the override picks up the new
    // shown value. The render isn't otherwise driven by React, since
    // RN's Animated.timing path commits via the native animated graph.
    const [, setTick] = React.useState(0);
    const requestRerenderRef = React.useRef<() => void>(() => {});
    requestRerenderRef.current = () => setTick(t => t + 1);

    // scratchRef.current is component-scoped and never reassigned, so
    // the cleanup runs exactly once on unmount with stable deps.
    // biome-ignore lint/plugin/no-effects: carve-out. Unmount-only teardown of the adapter's Animated scratch (listeners and running animations). An adapter returns a style object rather than props, so there is no element to hang a ref callback on, but growing the contract a ref would not retire this: the scratch is armed during render because the style depends on it, so the arm half cannot be gated on the ref the way anchor-name and scroll-snap-align gate theirs. A composed target that dropped the ref would then leak listeners and running animations past unmount, which is worse than the effect. An effect is the only teardown that runs whatever the target does with `ref`.
    React.useEffect(() => () => disposeScratch(scratch), []);

    if (!hasTransition && scratch.props.size > 0) {
      clearPropsScratch(scratch);
    }
    if (
      (!hasAnimation || !compiled.animations || compiled.keyframes.length === 0) &&
      scratch.anims &&
      scratch.anims.length > 0
    ) {
      clearAnimsScratch(scratch);
    }

    if (!hasTransition && !hasAnimation && !hasStarting) {
      return passthroughOutput(input);
    }

    // Resolve sentinel-laden values in baseValues at render time so
    // the adapter diffs against actual values, not raw sentinel
    // templates. Without this, transitions on values that include
    // theme tokens (`${t.colors.x}`, `${t.space.lg}`) never animate
    // because the adapter sees a constant sentinel string across
    // renders even when the resolved value differs.
    const resolvedBaseValues =
      compiled.baseValues !== undefined && compiled.resolvers !== undefined
        ? applyResolvers(compiled.baseValues, compiled.resolvers, env)
        : compiled.baseValues;

    if (debugEnabled) {
      dbg(
        'render',
        compiled.transitions ? `transitions=${compiled.transitions.length}` : '',
        compiled.animations ? `animations=${compiled.animations.length}` : '',
        hasStarting ? 'starting' : '',
        `baseKeys=${resolvedBaseValues ? Object.keys(resolvedBaseValues).join(',') : '∅'}`,
        `reduceMotion=${env.media.reduceMotion}`
      );
    }

    const firstMount = !scratch.mounted;
    if (firstMount) scratch.mounted = true;
    let resolvedStartingStyle: Dict<unknown> | undefined;
    if (firstMount && hasStarting && compiled.startingStyle) {
      resolvedStartingStyle = compiled.startingStyleResolvers
        ? applyResolvers(compiled.startingStyle, compiled.startingStyleResolvers, env)
        : compiled.startingStyle;
    }

    let outStyle = resolved;
    if (hasTransition && compiled.transitions) {
      outStyle = applyTransitions(
        scratch,
        compiled.transitions,
        resolved,
        resolvedBaseValues,
        env.media.reduceMotion,
        firstMount,
        resolvedStartingStyle,
        () => requestRerenderRef.current(),
        input.onTransitionEnd
      );
    }

    if (hasAnimation && compiled.animations && compiled.keyframes.length > 0) {
      outStyle = applyAnimations(
        scratch,
        compiled.animations,
        compiled.keyframes,
        outStyle,
        resolvedBaseValues,
        env,
        env.media.reduceMotion,
        scrollTimelines,
        input.viewSubject ?? null,
        () => requestRerenderRef.current(),
        input.onAnimationEnd
      );
    }

    const isAnimating = hasTransition || hasAnimation;

    let isolate3d = false;
    if (isAnimating && scratch.anims) {
      for (let i = 0; !isolate3d && i < scratch.anims.length; i++) {
        const kinds = scratch.anims[i].transformKinds;
        if (kinds) {
          for (let k = 0; k < kinds.length; k++) {
            if (kinds[k] === 'rotateX' || kinds[k] === 'rotateY' || kinds[k] === 'rotateZ') {
              isolate3d = true;
              break;
            }
          }
        }
      }
    }
    if (isAnimating && !isolate3d) {
      for (const [, p] of scratch.props) {
        const kinds = p.transformKinds;
        if (kinds) {
          for (let k = 0; k < kinds.length; k++) {
            if (kinds[k] === 'rotateX' || kinds[k] === 'rotateY' || kinds[k] === 'rotateZ') {
              isolate3d = true;
              break;
            }
          }
        }
        if (isolate3d) break;
      }
    }

    const out: AnimatedStyleOutput = {
      style: outStyle,
      elementType: isAnimating ? wrapTarget(target) : target,
      isolate3d,
    };
    return out;
  },
};

setAnimationAdapter(animatedAdapter);

/**
 * Toggle animation debug logging, tagged `[sc/anim]` for greppable
 * filtering in Metro / Hermes inspector. `true` logs everything,
 * including each adapter render and timing operation (verbose).
 * `'timeline'` logs only scroll timeline attachment and `position:
 * sticky` outcomes: one line per scroller or sticky element, quiet
 * enough to leave on.
 *
 * ```ts
 * import { setAnimationDebug } from 'styled-components/native';
 * setAnimationDebug('timeline');
 * ```
 */
export function setAnimationDebug(on: boolean | 'timeline'): void {
  debugEnabled = on === true;
  setDebugEnabled(on === true || on === 'timeline');
}

export {
  animatedAdapter,
  /** @internal */
  interpolateTransform as __interpolateTransformForTests,
  /** @internal */
  parseTransformString as __parseTransformStringForTests,
  /** @internal */
  transformIdentity as __transformIdentityForTests,
  /** @internal */
  captureCurrentValue as __captureCurrentValueForTests,
  /** @internal */
  parseAnimColor as __parseAnimColorForTests,
  /** @internal */
  rgbaToCss as __rgbaToCssForTests,
  /** @internal */
  buildSegmentedInterpolation as __buildSegmentedInterpolationForTests,
  /** @internal */
  interpolateColorOklab as __interpolateColorOklabForTests,
  /** @internal */
  additiveCombine as __additiveCombineForTests,
  /** @internal */
  additiveCombineTransform as __additiveCombineTransformForTests,
};
