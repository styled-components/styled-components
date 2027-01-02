import type { Dict } from '../../types';
import { register } from '../transform/shorthands';
import { resolveStaticMathFunction } from '../transform/polyfills/mathFns';
import { decodeName, tokenizeFunctionArgs } from '../transform/tokenize';
import type { TimeToken, Token } from '../transform/tokens';
import { TokenKind } from '../transform/tokens';
import type {
  EasingDescriptor,
  AnimationDescriptor,
  AnimationTimeline,
  RangeBoundary,
  TimelineAxis,
  TransitionDescriptor,
} from './types';
import { AUTO_TIMELINE } from './types';
import { DEFAULT_EASING, parseEasing } from './css-keywords';
import { parseRangeBoundary } from './range';

const DIRECTION_KEYWORDS = new Set(['normal', 'reverse', 'alternate', 'alternate-reverse']);
const FILL_MODE_KEYWORDS = new Set(['none', 'forwards', 'backwards', 'both']);
const PLAY_STATE_KEYWORDS = new Set(['running', 'paused']);
const COMPOSITION_KEYWORDS = new Set(['replace', 'add', 'accumulate']);
const TIMING_KEYWORDS = new Set([
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
]);
const TRANSITION_BEHAVIOR_KEYWORDS = new Set(['normal', 'allow-discrete']);

function isCommaToken(t: Token): boolean {
  return t.kind === TokenKind.Comma;
}

/** Split tokens at top-level commas. Returns null on empty input or empty comma segments. */
function splitTopLevelCommas(tokens: Token[]): Token[][] | null {
  if (tokens.length === 0) return null;
  const out: Token[][] = [];
  let cur: Token[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isCommaToken(t)) {
      if (cur.length === 0) return null;
      out.push(cur);
      cur = [];
    } else {
      cur.push(t);
    }
  }
  if (cur.length === 0) return null;
  out.push(cur);
  return out;
}

function isTimeToken(t: Token): t is TimeToken {
  return t.kind === TokenKind.Time;
}

function timeTokenToMs(t: TimeToken): number {
  return t.unit === 's' ? t.value * 1000 : t.value;
}

function isEasingToken(t: Token): boolean {
  if (t.kind === TokenKind.Function) {
    const name = t.name;
    return name === 'cubic-bezier' || name === 'steps' || name === 'linear';
  }
  if (t.kind === TokenKind.Ident) {
    return TIMING_KEYWORDS.has(t.name);
  }
  return false;
}

function tokenToEasing(t: Token): EasingDescriptor | null {
  if (t.kind === TokenKind.Ident) return parseEasing(t.name);
  if (t.kind === TokenKind.Function) return parseEasing(t.raw);
  return null;
}

function tokenToMs(t: Token): number | null {
  if (t.kind === TokenKind.Time) return timeTokenToMs(t);
  return null;
}

function tokenToNonNegativeMs(t: Token): number | null {
  const ms = tokenToMs(t);
  return ms !== null && ms >= 0 ? ms : null;
}

/**
 * Parse a single `<single-animation>` token sequence into a partial
 * AnimationDescriptor. First `<time>` is duration, second is delay; keywords
 * valid for non-name longhands take precedence over name. Caller fills defaults.
 */
function parseSingleAnimation(tokens: Token[]): Partial<AnimationDescriptor> | null {
  const out: Partial<AnimationDescriptor> = {};
  let timeIndex = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isTimeToken(t)) {
      const ms = timeTokenToMs(t);
      if (timeIndex === 0) {
        if (ms < 0) return null;
        out.durationMs = ms;
        timeIndex = 1;
      } else if (timeIndex === 1) {
        out.delayMs = ms;
        timeIndex = 2;
      } else {
        return null;
      }
      continue;
    }
    if (isEasingToken(t)) {
      if (out.timingFunction !== undefined) return null;
      const easing = tokenToEasing(t);
      if (easing === null) return null;
      out.timingFunction = easing;
      continue;
    }
    if (t.kind === TokenKind.Number) {
      if (out.iterationCount !== undefined || t.value < 0) return null;
      out.iterationCount = t.value;
      continue;
    }
    if (t.kind === TokenKind.Function && (t.name === 'scroll' || t.name === 'view')) {
      if (out.timeline !== undefined) return null;
      const timeline = parseTimelineFunction(t);
      if (timeline === null) return null;
      out.timeline = timeline;
      continue;
    }
    if (t.kind === TokenKind.Function && t.name === 'calc') {
      if (out.iterationCount !== undefined) return null;
      const iter = calcToIterationCount(t);
      if (iter === null) return null;
      out.iterationCount = iter;
      continue;
    }
    if (t.kind === TokenKind.String) {
      if (out.name === undefined && t.text !== '') {
        out.name = t.text === 'none' ? '\0none' : t.text;
        continue;
      }
      return null;
    }
    if (t.kind === TokenKind.Ident) {
      const name = t.name;
      if (name === 'infinite') {
        if (out.iterationCount !== undefined) return null;
        out.iterationCount = Infinity;
        continue;
      }
      if (DIRECTION_KEYWORDS.has(name)) {
        if (out.direction !== undefined) return null;
        out.direction = name as AnimationDescriptor['direction'];
        continue;
      }
      if (FILL_MODE_KEYWORDS.has(name)) {
        if (out.fillMode !== undefined) return null;
        out.fillMode = name as AnimationDescriptor['fillMode'];
        continue;
      }
      if (PLAY_STATE_KEYWORDS.has(name)) {
        if (out.playState !== undefined) return null;
        out.playState = name as AnimationDescriptor['playState'];
        continue;
      }
      if (out.name === undefined) {
        out.name = name === 'none' ? 'none' : decodeName(t.raw);
        continue;
      }
      return null;
    }
    return null;
  }
  return out;
}

const DEFAULT_ANIMATION: AnimationDescriptor = {
  name: 'none',
  durationMs: 0,
  timingFunction: DEFAULT_EASING,
  delayMs: 0,
  iterationCount: 1,
  direction: 'normal',
  fillMode: 'none',
  playState: 'running',
  composition: 'replace',
  rangeStart: 'normal',
  rangeEnd: 'normal',
  timeline: AUTO_TIMELINE,
};

/**
 * `animation` shorthand handler. Parses one or more `<single-animation>`
 * comma-separated entries. Output keys:
 *   - `animationName`: string | string[]
 *   - `animationDuration`: number | number[]   (ms)
 *   - `animationTimingFunction`: EasingDescriptor | EasingDescriptor[]
 *   - `animationDelay`: number | number[]      (ms; can be negative)
 *   - `animationIterationCount`: number | number[]  (Infinity for `infinite`)
 *   - `animationDirection`: string | string[]
 *   - `animationFillMode`: string | string[]
 *   - `animationPlayState`: string | string[]
 *
 * Single-animation form emits primitives; multi-animation form emits
 * arrays. The render path branches on `Array.isArray()`.
 */
export function animationShorthand(tokens: Token[]): Dict<unknown> | null {
  return shorthand(tokens, parseSingleAnimation, ANIMATION_LONGHAND_MAPPING, DEFAULT_ANIMATION);
}

/**
 * Per-longhand mapping: `[outputKey, descriptorField]`. Drives the
 * generic `shorthand` materializer below; the descriptor's defaults
 * fill any missing fields.
 */
const ANIMATION_LONGHAND_MAPPING: ReadonlyArray<[string, keyof AnimationDescriptor]> = [
  ['animationName', 'name'],
  ['animationDuration', 'durationMs'],
  ['animationTimingFunction', 'timingFunction'],
  ['animationDelay', 'delayMs'],
  ['animationIterationCount', 'iterationCount'],
  ['animationDirection', 'direction'],
  ['animationFillMode', 'fillMode'],
  ['animationPlayState', 'playState'],
  ['animationComposition', 'composition'],
  ['animationRangeStart', 'rangeStart'],
  ['animationRangeEnd', 'rangeEnd'],
  // Settable via the scroll()/view() function forms; otherwise resets
  // to auto like the range properties.
  ['animationTimeline', 'timeline'],
];

/**
 * Generic shorthand materializer: parses each comma group into a
 * partial descriptor, then fans the parsed values out into the longhand
 * keys. Single-group input emits scalar values; multi-group emits
 * arrays. Returns `null` on any unparseable group, or when `validate`
 * (run once over every parsed group) returns `false`.
 */
function shorthand<T>(
  tokens: Token[],
  parseOne: (g: Token[]) => Partial<T> | null,
  mapping: ReadonlyArray<[string, keyof T]>,
  defaults: T,
  validate?: (parsed: Partial<T>[]) => boolean
): Dict<unknown> | null {
  const groups = splitTopLevelCommas(tokens);
  if (groups === null) return null;
  const parsed: Partial<T>[] = [];
  for (let i = 0; i < groups.length; i++) {
    const single = parseOne(groups[i]);
    if (single === null) return null;
    parsed.push(single);
  }
  if (validate && !validate(parsed)) return null;
  const out: Dict<unknown> = {};
  const single = parsed.length === 1;
  for (let i = 0; i < mapping.length; i++) {
    const [key, field] = mapping[i];
    if (single) {
      out[key] = parsed[0][field] ?? defaults[field];
    } else {
      const arr = new Array(parsed.length);
      for (let j = 0; j < parsed.length; j++) arr[j] = parsed[j][field] ?? defaults[field];
      out[key] = arr;
    }
  }
  return out;
}

const DEFAULT_TRANSITION: TransitionDescriptor = {
  property: 'all',
  durationMs: 0,
  timingFunction: DEFAULT_EASING,
  delayMs: 0,
  behavior: 'normal',
};

function parseSingleTransition(tokens: Token[]): Partial<TransitionDescriptor> | null {
  const out: Partial<TransitionDescriptor> = {};
  let timeIndex = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (isTimeToken(t)) {
      const ms = timeTokenToMs(t);
      if (timeIndex === 0) {
        if (ms < 0) return null;
        out.durationMs = ms;
        timeIndex = 1;
      } else if (timeIndex === 1) {
        out.delayMs = ms;
        timeIndex = 2;
      } else {
        return null;
      }
      continue;
    }
    if (isEasingToken(t)) {
      if (out.timingFunction !== undefined) return null;
      const easing = tokenToEasing(t);
      if (easing === null) return null;
      out.timingFunction = easing;
      continue;
    }
    if (t.kind === TokenKind.Ident) {
      const name = t.name;
      if (TRANSITION_BEHAVIOR_KEYWORDS.has(name)) {
        if (out.behavior !== undefined) return null;
        out.behavior = name as TransitionDescriptor['behavior'];
        continue;
      }
      if (out.property === undefined) {
        out.property = t.raw;
        continue;
      }
      return null;
    }
    return null;
  }
  return out;
}

/**
 * `transition` shorthand handler. Parses one or more
 * `<single-transition>` comma-separated entries.
 *
 * Output keys: `transitionProperty | transitionDuration |
 * transitionTimingFunction | transitionDelay | transitionBehavior`.
 */
export function transitionShorthand(tokens: Token[]): Dict<unknown> | null {
  return shorthand(
    tokens,
    parseSingleTransition,
    TRANSITION_LONGHAND_MAPPING,
    DEFAULT_TRANSITION,
    // `none` as transition-property in a comma list invalidates the whole shorthand.
    parsed =>
      !(
        parsed.length > 1 &&
        parsed.some(p => typeof p.property === 'string' && p.property.toLowerCase() === 'none')
      )
  );
}

const TRANSITION_LONGHAND_MAPPING: ReadonlyArray<[string, keyof TransitionDescriptor]> = [
  ['transitionProperty', 'property'],
  ['transitionDuration', 'durationMs'],
  ['transitionTimingFunction', 'timingFunction'],
  ['transitionDelay', 'delayMs'],
  ['transitionBehavior', 'behavior'],
];

// Longhand handlers;for users who write the longhand directly
// (e.g. `animation-name: pulse`). Each delegates to the generic
// `listLonghand` with a per-token validator/extractor.

export function animationNameLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationName', t => {
    if (t.kind === TokenKind.Ident) return t.name === 'none' ? 'none' : decodeName(t.raw);
    if (t.kind === TokenKind.String)
      return t.text === '' ? null : t.text === 'none' ? '\0none' : t.text;
    return null;
  });
}

export function animationDurationLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationDuration', tokenToNonNegativeMs);
}

export function animationDelayLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationDelay', tokenToMs);
}

export function animationTimingFunctionLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationTimingFunction', tokenToEasing);
}

function calcToIterationCount(t: Token): number | null {
  const r = resolveStaticMathFunction(t, true);
  if (r === null || r.unit !== '' || Number.isNaN(r.value) || r.value < 0) return null;
  return r.value;
}

export function animationIterationCountLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationIterationCount', t => {
    if (t.kind === TokenKind.Number) return t.value >= 0 ? t.value : null;
    if (t.kind === TokenKind.Ident && t.name === 'infinite') {
      return Infinity;
    }
    if (t.kind === TokenKind.Function && t.name === 'calc') {
      return calcToIterationCount(t);
    }
    return null;
  });
}

export function animationDirectionLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationDirection', validateDirection);
}

export function animationFillModeLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationFillMode', validateFillMode);
}

export function animationPlayStateLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationPlayState', validatePlayState);
}

export function animationCompositionLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationComposition', validateComposition);
}

const TIMELINE_AXES = new Set(['block', 'inline', 'x', 'y']);
const TIMELINE_SCROLLERS = new Set(['nearest', 'root', 'self']);

/** Custom-property-shaped ident check; dashed idents are case-sensitive. */
function isDashedIdent(t: Token): boolean {
  return t.kind === TokenKind.Ident && t.raw.length > 2 && t.raw.startsWith('--');
}

/**
 * Parse `scroll( [ <scroller> || <axis> ]? )` / `view( [ <axis> ||
 * <view-timeline-inset> ]? )` into an AnimationTimeline. `||` grammar:
 * each component at most once, any order.
 */
function parseTimelineFunction(t: Token): AnimationTimeline | null {
  const args = tokenizeFunctionArgs(t);
  if (t.name === 'scroll') {
    let scroller: 'nearest' | 'root' | 'self' | null = null;
    let axis: TimelineAxis | null = null;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a.kind !== TokenKind.Ident) return null;
      const name = a.name;
      if (TIMELINE_SCROLLERS.has(name)) {
        if (scroller !== null) return null;
        scroller = name as 'nearest' | 'root' | 'self';
      } else if (TIMELINE_AXES.has(name)) {
        if (axis !== null) return null;
        axis = name as TimelineAxis;
      } else {
        return null;
      }
    }
    return { kind: 'scroll', scroller: scroller ?? 'nearest', axis: axis ?? 'block' };
  }
  // view(): parse the axis; remaining tokens form the inset (carried raw
  // for the view-timeline engine).
  let axis: TimelineAxis | null = null;
  const insetParts: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.kind === TokenKind.Ident && TIMELINE_AXES.has(a.name)) {
      if (axis !== null) return null;
      axis = a.name as TimelineAxis;
    } else {
      insetParts.push(a.raw);
    }
  }
  return {
    kind: 'view',
    axis: axis ?? 'block',
    inset: insetParts.length > 0 ? insetParts.join(' ') : null,
  };
}

function parseSingleTimelineValue(t: Token): AnimationTimeline | null {
  if (t.kind === TokenKind.Ident) {
    if (t.name === 'auto') return AUTO_TIMELINE;
    if (t.name === 'none') return { kind: 'none' };
    if (isDashedIdent(t)) return { kind: 'named', name: t.raw };
    return null;
  }
  if (t.kind === TokenKind.Function && (t.name === 'scroll' || t.name === 'view')) {
    return parseTimelineFunction(t);
  }
  return null;
}

export function animationTimelineLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'animationTimeline', parseSingleTimelineValue);
}

function parseTimelineName(t: Token): string | null {
  if (t.kind !== TokenKind.Ident) return null;
  if (t.name === 'none') return 'none';
  return isDashedIdent(t) ? t.raw : null;
}

function parseTimelineAxis(t: Token): string | null {
  return t.kind === TokenKind.Ident && TIMELINE_AXES.has(t.name) ? t.name : null;
}

/**
 * `scroll-timeline-name: [ none | <dashed-ident> ]#`. Emits the raw
 * (case-sensitive) ident, or the string `'none'`.
 */
export function scrollTimelineNameLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'scrollTimelineName', parseTimelineName);
}

export function scrollTimelineAxisLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'scrollTimelineAxis', parseTimelineAxis);
}

/** `scroll-timeline: [ <'scroll-timeline-name'> <'scroll-timeline-axis'>? ]#` */
export function scrollTimelineShorthand(tokens: Token[]): Dict<unknown> | null {
  const groups = splitTopLevelCommas(tokens);
  if (groups === null) return null;
  const names: string[] = [];
  const axes: string[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.length < 1 || g.length > 2) return null;
    const nameTok = g[0];
    if (nameTok.kind !== TokenKind.Ident) return null;
    if (nameTok.name === 'none') names.push('none');
    else if (isDashedIdent(nameTok)) names.push(nameTok.raw);
    else return null;
    if (g.length === 2) {
      const axisTok = g[1];
      if (axisTok.kind !== TokenKind.Ident || !TIMELINE_AXES.has(axisTok.name)) return null;
      axes.push(axisTok.name);
    } else {
      axes.push('block');
    }
  }
  const single = names.length === 1;
  return {
    scrollTimelineName: single ? names[0] : names,
    scrollTimelineAxis: single ? axes[0] : axes,
  };
}

function isViewInsetToken(t: Token): boolean {
  if (t.kind === TokenKind.Ident) return t.name === 'auto';
  if (t.kind === TokenKind.Length || t.kind === TokenKind.Percent) return true;
  if (t.kind === TokenKind.Number) return t.value === 0;
  return false;
}

/**
 * `view-timeline-name: [ none | <dashed-ident> ]#`. Emits the raw
 * (case-sensitive) ident, or the string `'none'`.
 */
export function viewTimelineNameLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'viewTimelineName', parseTimelineName);
}

export function viewTimelineAxisLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'viewTimelineAxis', parseTimelineAxis);
}

/** `view-timeline-inset: [ [ auto | <length-percentage> ]{1,2} ]#` */
export function viewTimelineInsetLonghand(tokens: Token[]): Dict<unknown> | null {
  const groups = splitTopLevelCommas(tokens);
  if (groups === null) return null;
  const out: string[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.length < 1 || g.length > 2) return null;
    if (!isViewInsetToken(g[0])) return null;
    if (g.length === 2 && !isViewInsetToken(g[1])) return null;
    out.push(g.length === 2 ? `${g[0].raw} ${g[1].raw}` : g[0].raw);
  }
  return { viewTimelineInset: out.length === 1 ? out[0] : out };
}

/** `view-timeline: [ <'view-timeline-name'> [ <'view-timeline-axis'> || <'view-timeline-inset'> ]? ]#` */
export function viewTimelineShorthand(tokens: Token[]): Dict<unknown> | null {
  const groups = splitTopLevelCommas(tokens);
  if (groups === null) return null;
  const names: string[] = [];
  const axes: string[] = [];
  const insets: string[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.length < 1 || g.length > 4) return null;
    const nameTok = g[0];
    if (nameTok.kind !== TokenKind.Ident) return null;
    if (nameTok.name === 'none') names.push('none');
    else if (isDashedIdent(nameTok)) names.push(nameTok.raw);
    else return null;

    let axis: string | null = null;
    const insetParts: string[] = [];
    for (let j = 1; j < g.length; j++) {
      const tok = g[j];
      if (tok.kind === TokenKind.Ident && TIMELINE_AXES.has(tok.name)) {
        if (axis !== null) return null;
        axis = tok.name;
      } else if (isViewInsetToken(tok)) {
        if (insetParts.length >= 2) return null;
        insetParts.push(tok.raw);
      } else {
        return null;
      }
    }
    axes.push(axis ?? 'block');
    insets.push(insetParts.length > 0 ? insetParts.join(' ') : 'auto');
  }
  const single = names.length === 1;
  return {
    viewTimelineAxis: single ? axes[0] : axes,
    viewTimelineInset: single ? insets[0] : insets,
    viewTimelineName: single ? names[0] : names,
  };
}

/**
 * Parse a comma list of range boundaries for the `animation-range-start`
 * / `-end` longhands. Each comma group must be exactly one boundary
 * (1-2 tokens); any unparseable group invalidates the declaration.
 */
function rangeBoundaryLonghand(
  tokens: Token[],
  key: string,
  isStart: boolean
): Dict<unknown> | null {
  const groups = splitTopLevelCommas(tokens);
  if (groups === null) return null;
  const out: RangeBoundary[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const parsed = parseRangeBoundary(g, 0, isStart);
    if (parsed === null || parsed[1] !== g.length) return null;
    out.push(parsed[0]);
  }
  return { [key]: out.length === 1 ? out[0] : out };
}

export function animationRangeStartLonghand(tokens: Token[]): Dict<unknown> | null {
  return rangeBoundaryLonghand(tokens, 'animationRangeStart', true);
}

export function animationRangeEndLonghand(tokens: Token[]): Dict<unknown> | null {
  return rangeBoundaryLonghand(tokens, 'animationRangeEnd', false);
}

/**
 * `animation-range` shorthand: `[ <'animation-range-start'>
 * <'animation-range-end'>? ]#`. When the end boundary is omitted, a
 * named start copies its range name with 100%; an unnamed start leaves
 * the end at its initial `normal`.
 */
export function animationRangeShorthand(tokens: Token[]): Dict<unknown> | null {
  const groups = splitTopLevelCommas(tokens);
  if (groups === null) return null;
  const starts: RangeBoundary[] = [];
  const ends: RangeBoundary[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const start = parseRangeBoundary(g, 0, true);
    if (start === null) return null;
    let end: RangeBoundary;
    if (start[1] < g.length) {
      const parsedEnd = parseRangeBoundary(g, start[1], false);
      if (parsedEnd === null || parsedEnd[1] !== g.length) return null;
      end = parsedEnd[0];
    } else if (typeof start[0] === 'object' && start[0].rangeName !== null) {
      end = { rangeName: start[0].rangeName, value: 100, unit: '%', calcRaw: null };
    } else {
      end = 'normal';
    }
    starts.push(start[0]);
    ends.push(end);
  }
  const single = starts.length === 1;
  return {
    animationRangeStart: single ? starts[0] : starts,
    animationRangeEnd: single ? ends[0] : ends,
  };
}

export function transitionPropertyLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'transitionProperty', t =>
    t.kind === TokenKind.Ident ? t.raw : null
  );
}

export function transitionDurationLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'transitionDuration', tokenToNonNegativeMs);
}

export function transitionDelayLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'transitionDelay', tokenToMs);
}

export function transitionTimingFunctionLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'transitionTimingFunction', tokenToEasing);
}

export function transitionBehaviorLonghand(tokens: Token[]): Dict<unknown> | null {
  return listLonghand(tokens, 'transitionBehavior', validateTransitionBehavior);
}

/**
 * Generic comma-separated longhand parser. Splits at top-level commas,
 * runs `parseOne` on each group's single token, and emits `{[key]:
 * scalar | array}` (scalar when the list has one entry). Any group
 * that's not exactly one token, or whose token doesn't validate,
 * fails the whole declaration.
 */
function listLonghand<T>(
  tokens: Token[],
  key: string,
  parseOne: (t: Token) => T | null
): Dict<unknown> | null {
  const groups = splitTopLevelCommas(tokens);
  if (groups === null) return null;
  const out: T[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    if (g.length !== 1) return null;
    const v = parseOne(g[0]);
    if (v === null) return null;
    out.push(v);
  }
  return { [key]: out.length === 1 ? out[0] : out };
}

function enumValidator(valid: Set<string>): (t: Token) => string | null {
  return t => {
    if (t.kind !== TokenKind.Ident) return null;
    return valid.has(t.name) ? t.name : null;
  };
}

// Hoisted so each longhand handler reuses one validator closure instead of
// allocating a fresh one per call.
const validateDirection = enumValidator(DIRECTION_KEYWORDS);
const validateFillMode = enumValidator(FILL_MODE_KEYWORDS);
const validatePlayState = enumValidator(PLAY_STATE_KEYWORDS);
const validateComposition = enumValidator(COMPOSITION_KEYWORDS);
const validateTransitionBehavior = enumValidator(TRANSITION_BEHAVIOR_KEYWORDS);

export { ANIMATION_LONGHAND_KEYS, TRANSITION_LONGHAND_KEYS } from './types';

const ANIMATION_SHORTHAND_ENTRIES = [
  ['animation', animationShorthand],
  ['animationComposition', animationCompositionLonghand],
  ['animationDelay', animationDelayLonghand],
  ['animationDirection', animationDirectionLonghand],
  ['animationDuration', animationDurationLonghand],
  ['animationFillMode', animationFillModeLonghand],
  ['animationIterationCount', animationIterationCountLonghand],
  ['animationName', animationNameLonghand],
  ['animationPlayState', animationPlayStateLonghand],
  ['animationRange', animationRangeShorthand],
  ['animationRangeEnd', animationRangeEndLonghand],
  ['animationRangeStart', animationRangeStartLonghand],
  ['animationTimeline', animationTimelineLonghand],
  ['animationTimingFunction', animationTimingFunctionLonghand],
  ['scrollTimeline', scrollTimelineShorthand],
  ['scrollTimelineAxis', scrollTimelineAxisLonghand],
  ['scrollTimelineName', scrollTimelineNameLonghand],
  ['transition', transitionShorthand],
  ['transitionBehavior', transitionBehaviorLonghand],
  ['transitionDelay', transitionDelayLonghand],
  ['transitionDuration', transitionDurationLonghand],
  ['transitionProperty', transitionPropertyLonghand],
  ['transitionTimingFunction', transitionTimingFunctionLonghand],
] as const;

/**
 * Register animation, scroll-timeline, and transition shorthand handlers
 * without pulling in the default Hermes `Animated` adapter.
 */
export function registerAnimationShorthands(): void {
  for (let i = 0; i < ANIMATION_SHORTHAND_ENTRIES.length; i++) {
    const [prop, handler] = ANIMATION_SHORTHAND_ENTRIES[i];
    register(prop, handler);
  }
}
