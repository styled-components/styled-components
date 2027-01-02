import React from 'react';
import type { ConditionalAttr, ConditionalStyle, NthSpec } from '../models/compileNative';
import { applyVarDeferred } from '../models/compileNative';
import type { AncestorHop, HasInner, HasStep, NthOfBranch, PseudoTerm } from '../parser/ast';
import type { BaseObject, Dict, IStyledStatics } from '../types';
import { EMPTY_ARRAY, EMPTY_OBJECT } from '../utils/empties';
import isStyledComponent from '../utils/isStyledComponent';
import type { ContainerContextValue } from './NativeStyleContext';
import type { ParentContextValue, SiblingInfo } from './ParentContext';
import { PSEUDO_BIT } from './pseudoBits';
import { PRESSABLE_TARGET } from './publishCascade';
import { getRN, type ExtendedMediaQueryEnv, matchMedia, type MediaQueryEnv } from './responsive';
import { matchSupports } from './supports';
import { applyResolvers, type ResolveEnv } from './transform/polyfills/resolvers';

const CONTAINER_ENV: ExtendedMediaQueryEnv = {
  colorScheme: undefined,
  customProperties: null,
  fontScale: 1,
  hasContainerSize: true,
  height: 0,
  isContainerQuery: true,
  pixelRatio: 1,
  reduceMotion: false,
  width: 0,
};

/** Whether a media, supports or container entry's environmental condition holds right now. */
export function conditionMatches(
  entry: ConditionalStyle,
  env: MediaQueryEnv,
  containerCtx: Pick<ContainerContextValue, 'named' | 'nearest'>,
  customProperties?: ReadonlyMap<string, string> | null
): boolean {
  if (entry.type === 'media') {
    return matchMedia(entry.condition, env);
  }
  if (entry.type === 'supports') {
    return matchSupports(entry.condition);
  }
  if (entry.type === 'container') {
    const name = entry.containerName;
    const container = name ? containerCtx.named[name] : containerCtx.nearest;
    if (name && !container) return false;
    if (!container && entry.condition.toLowerCase().indexOf('style(') === -1) return false;
    CONTAINER_ENV.width = container ? container.width : 0;
    CONTAINER_ENV.height = container ? container.height : 0;
    CONTAINER_ENV.hasContainerSize = container !== null && container !== undefined;
    CONTAINER_ENV.customProperties = customProperties ?? null;
    const matched = matchMedia(entry.condition, CONTAINER_ENV);
    CONTAINER_ENV.customProperties = null;
    return matched;
  }
  return false;
}

/** The layers the matched buckets contribute. */
export interface MatchedLayers {
  normal: object[];
  /** Important overlay produced by matched buckets that carry an
   *  `!important` declaration. Lazily allocated on first push so the
   *  common case (no bucket has importance) costs no extra array. */
  important: object[] | null;
}

/** The result for an entry list with nothing to match. */
export const EMPTY_MATCHED: MatchedLayers = {
  normal: EMPTY_ARRAY as unknown as object[],
  important: null,
};

/** Resolve a matched bucket and append it (and its important overlay) to `out`. */
export function pushMatched(out: MatchedLayers, entry: ConditionalStyle, env: ResolveEnv): void {
  // varDeferred resolves at match time against the cascade map and may
  // contribute to either the normal or important layer depending on
  // each entry's importance flag.
  let varOut: { normal: Dict<unknown> | null; important: Dict<unknown> | null } | null = null;
  if (entry.varDeferred !== undefined) {
    varOut = applyVarDeferred(entry.varDeferred, env.customProperties, null, env);
  }
  out.normal.push(resolveBucket(entry, env, varOut !== null ? varOut.normal : null));
  if (
    entry.important !== undefined ||
    entry.importantResolvers !== undefined ||
    (varOut !== null && varOut.important !== null)
  ) {
    if (out.important === null) out.important = [];
    out.important.push(
      resolveImportantBucket(entry, env, varOut !== null ? varOut.important : null)
    );
  }
}

function resolveImportantBucket(
  entry: ConditionalStyle,
  env: ResolveEnv,
  varImportant: Dict<unknown> | null
): object {
  const imp = entry.important ?? EMPTY_OBJECT;
  const resolved = entry.importantResolvers
    ? applyResolvers(imp, entry.importantResolvers, env)
    : imp;
  return varImportant !== null ? { ...resolved, ...varImportant } : resolved;
}

/**
 * The layers of every non-pseudo entry whose condition, attributes or tree position match. Pseudo-gated
 * buckets are owned by the state callback, so this is fed the precomputed `nonPseudoEntries` subset
 * from compileNative and the per-render loop never iterates pseudo entries.
 */
export function matchConditionals(
  entries: ConditionalStyle[],
  env: MediaQueryEnv,
  containerCtx: Pick<ContainerContextValue, 'named' | 'nearest'>,
  props: Record<string, unknown>,
  resolveEnv: ResolveEnv,
  parentCtx: ParentContextValue
): MatchedLayers {
  const out: MatchedLayers = { normal: [], important: null };
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.type === 'attr') {
      if (attrMatches(entry, props)) pushMatched(out, entry, resolveEnv);
      continue;
    }
    if (entry.type === 'combinator') {
      if (!combinatorMatches(entry, parentCtx)) continue;
      pushMatched(out, entry, resolveEnv);
      continue;
    }
    if (entry.type === 'nthChild') {
      if (entry.attrs && !attrMatches(entry, props)) continue;
      const matches = nthChildMatches(entry, parentCtx);
      if (entry.negate ? !matches : matches) pushMatched(out, entry, resolveEnv);
      continue;
    }
    if (entry.type === 'has') {
      const matches = hasMatches(entry, props.children as React.ReactNode);
      if (entry.negate ? !matches : matches) pushMatched(out, entry, resolveEnv);
      continue;
    }
    // media / container / supports;optionally gated on attrs too
    // when the at-rule body contained a nested attribute selector.
    const containerProps =
      resolveEnv.parentCustomProperties !== undefined
        ? resolveEnv.parentCustomProperties
        : resolveEnv.customProperties;
    if (!conditionMatches(entry, env, containerCtx, containerProps)) continue;
    if (entry.attrs && !attrMatches(entry, props)) continue;
    pushMatched(out, entry, resolveEnv);
  }
  return out;
}

function ancestorIdAt(
  ancestors: ReadonlyArray<string>,
  parentId: string | null,
  pos: number
): string {
  if (parentId !== null && pos === ancestors.length) return parentId;
  return ancestors[pos];
}

function matchAncestorChain(
  ancestors: ReadonlyArray<string>,
  parentId: string | null,
  chain: ReadonlyArray<AncestorHop>,
  stepIdx: number,
  maxPos: number
): boolean {
  const step = chain[stepIdx];
  const totalLen = parentId === null ? ancestors.length : ancestors.length + 1;
  const isLast = stepIdx === chain.length - 1;
  const nextCombinator = step.combinator;

  if (nextCombinator === 'child') {
    const pos = isLast ? totalLen - 1 : maxPos;
    if (pos < 0 || pos >= totalLen) return false;
    if (ancestorIdAt(ancestors, parentId, pos) !== step.id) return false;
    if (stepIdx === 0) return true;
    return matchAncestorChain(ancestors, parentId, chain, stepIdx - 1, pos - 1);
  }

  const start = isLast ? totalLen - 1 : maxPos;
  for (let pos = start; pos >= 0; pos--) {
    if (ancestorIdAt(ancestors, parentId, pos) !== step.id) continue;
    if (stepIdx === 0) return true;
    if (matchAncestorChain(ancestors, parentId, chain, stepIdx - 1, pos - 1)) return true;
  }
  return false;
}

/**
 * Combinator selector match against ParentContext. Non-styled intermediaries are
 * transparent to both the descendant and the child combinator, since only styled
 * components publish ParentContext: the nearest styled ancestor is the "parent".
 */
export function combinatorMatches(entry: ConditionalStyle, parentCtx: ParentContextValue): boolean {
  const chain = entry.ancestorChain;
  if (chain !== undefined && chain.length > 0) {
    return matchAncestorChain(
      parentCtx.ancestors,
      parentCtx.parentId,
      chain,
      chain.length - 1,
      parentCtx.ancestors.length
    );
  }
  const ancestorId = entry.condition;
  if (entry.combinator === 'child') return parentCtx.parentId === ancestorId;
  if (entry.combinator === 'adjacent-sibling') return parentCtx.prevSiblingId === ancestorId;
  if (entry.combinator === 'general-sibling') {
    const prev = parentCtx.prevSiblings;
    const cap = parentCtx.prevSiblingsCount;
    for (let i = 0; i < cap; i++) {
      if (prev[i] === ancestorId) return true;
    }
    return false;
  }
  // descendant; match the immediate parent OR any further ancestor.
  if (parentCtx.parentId === ancestorId) return true;
  const ancestors = parentCtx.ancestors;
  for (let i = 0; i < ancestors.length; i++) {
    if (ancestors[i] === ancestorId) return true;
  }
  return false;
}

/** True when `children` has no valid React elements and no non-empty text/number nodes. */
export function isChildrenEmpty(children: React.ReactNode): boolean {
  if (children === null || children === undefined || typeof children === 'boolean') return true;
  if (typeof children === 'string') return children.length === 0;
  if (typeof children === 'number') return false;
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      if (!isChildrenEmpty(children[i])) return false;
    }
    return true;
  }
  if (React.isValidElement(children)) {
    if (children.type === React.Fragment) {
      return isChildrenEmpty((children.props as { children?: React.ReactNode }).children);
    }
    return false;
  }
  return false;
}

function getAccessibilityChecked(props: Dict<unknown>): unknown {
  const accessibility = props.accessibilityState;
  return typeof accessibility === 'object' && accessibility !== null && 'checked' in accessibility
    ? (accessibility as { checked?: unknown }).checked
    : undefined;
}

/** Compute `:checked`, `:unchecked`, and `:indeterminate` bits for `host` and `props`. */
export function checkableStateBits(host: string | undefined, props: Dict<unknown>): number {
  const ariaChecked = props['aria-checked'];
  const a11yChecked = getAccessibilityChecked(props);
  if (ariaChecked === 'mixed' || a11yChecked === 'mixed') {
    return PSEUDO_BIT.indeterminate;
  }
  if (ariaChecked === true || a11yChecked === true || (host === 'Switch' && props.value === true)) {
    return PSEUDO_BIT.checked;
  }
  if (host === 'Switch' || ariaChecked === false || a11yChecked === false) {
    return PSEUDO_BIT.unchecked;
  }
  return 0;
}

const UNIVERSAL_EXTENDED =
  PSEUDO_BIT.empty |
  PSEUDO_BIT.dirLtr |
  PSEUDO_BIT.dirRtl |
  PSEUDO_BIT.checked |
  PSEUDO_BIT.unchecked |
  PSEUDO_BIT.indeterminate |
  PSEUDO_BIT.focusWithin |
  PSEUDO_BIT.root |
  PSEUDO_BIT.snapped |
  PSEUDO_BIT.snappedX |
  PSEUDO_BIT.snappedY;

const ENABLED_READ_ONLY = PSEUDO_BIT.enabled | PSEUDO_BIT.readOnly | UNIVERSAL_EXTENDED;
const DISABLEABLE = ENABLED_READ_ONLY | PSEUDO_BIT.disabled;

/**
 * Per RN host component whose `style` prop rejects the function (state callback) form, the
 * element-state pseudo-classes it can match (a mask of `PSEUDO_BIT`). Pressable is the one host that
 * invokes a function style with interaction state; every other host silently drops a function style,
 * taking the component's ENTIRE rule with it. Mirrors the alias list in native/index.ts; custom
 * component targets are intentionally absent so wrappers that forward style to a Pressable keep the
 * function form.
 */
const STATELESS_PSEUDOS = {
  ActivityIndicator: ENABLED_READ_ONLY,
  // Button renders its own View and Text, so the `style` it is given never reaches a host.
  Button: 0,
  FlatList: ENABLED_READ_ONLY,
  Image: ENABLED_READ_ONLY,
  ImageBackground: ENABLED_READ_ONLY,
  InputAccessoryView: ENABLED_READ_ONLY,
  KeyboardAvoidingView: ENABLED_READ_ONLY,
  Modal: ENABLED_READ_ONLY,
  RefreshControl: ENABLED_READ_ONLY,
  SafeAreaView: ENABLED_READ_ONLY,
  ScrollView: ENABLED_READ_ONLY,
  SectionList: ENABLED_READ_ONLY,
  StatusBar: ENABLED_READ_ONLY,
  Switch: DISABLEABLE,
  Text: DISABLEABLE,
  TextInput: DISABLEABLE | PSEUDO_BIT.readWrite | PSEUDO_BIT.placeholderShown | PSEUDO_BIT.focus,
  TouchableHighlight: DISABLEABLE,
  // These two clone their one child and apply no `style`, so no state rule on them reaches a host.
  TouchableNativeFeedback: 0,
  TouchableOpacity: DISABLEABLE,
  TouchableWithoutFeedback: 0,
  View: ENABLED_READ_ONLY,
  VirtualizedList: ENABLED_READ_ONLY,
} as const satisfies Record<string, number>;

/** `STATELESS_PSEUDOS` by host name; a name present here drops a function style. */
export const STATELESS_PSEUDO_MASKS: ReadonlyMap<string, number> = new Map(
  Object.entries(STATELESS_PSEUDOS)
);

/** `accessibilityState.disabled` of a props bag, or undefined. */
function accessibilityStateDisabled(props: Dict<unknown>): unknown {
  const accessibility = props.accessibilityState;
  return typeof accessibility === 'object' && accessibility !== null && 'disabled' in accessibility
    ? accessibility.disabled
    : undefined;
}

export function textInputDisabled(props: Dict<unknown>): boolean {
  return props.disabled === true || props['aria-disabled'] === true;
}

/**
 * The element-state pseudo-classes the target matches from the props it receives
 * (`PSEUDO_BIT` bits). `forwarded` is the forwarded-props bag, so what matches is what the
 * element is given, and each built-in applies its own rule for "disabled".
 */
export function elementStates(host: string | undefined, forwarded: Dict<unknown>): number {
  switch (host) {
    case PRESSABLE_TARGET:
      return forwarded.disabled === true ? PSEUDO_BIT.disabled : 0;
    case 'Text':
    case 'TouchableOpacity':
      return (forwarded.disabled ??
        forwarded['aria-disabled'] ??
        accessibilityStateDisabled(forwarded)) === true
        ? PSEUDO_BIT.disabled
        : 0;
    case 'TouchableHighlight':
      return (forwarded.disabled ?? accessibilityStateDisabled(forwarded)) === true
        ? PSEUDO_BIT.disabled
        : 0;
    case 'Switch': {
      // RN reads the accessibility state on Android only.
      const disabled =
        getRN().Platform?.OS === 'android'
          ? (forwarded.disabled ?? accessibilityStateDisabled(forwarded))
          : forwarded.disabled;
      return disabled === true ? PSEUDO_BIT.disabled : 0;
    }
    case 'TextInput': {
      if (textInputDisabled(forwarded)) return PSEUDO_BIT.disabled;
      const readWrite =
        forwarded['aria-readonly'] !== true &&
        (forwarded.readOnly !== undefined ? !forwarded.readOnly : forwarded.editable !== false);
      return readWrite ? PSEUDO_BIT.readWrite : 0;
    }
  }
  if (host !== undefined && STATELESS_PSEUDO_MASKS.has(host)) return 0;
  // A custom component is read-write only when its props say so; `readOnly` beats `editable`, as on TextInput.
  if (forwarded.disabled === true) return PSEUDO_BIT.disabled;
  const readWrite =
    forwarded.readOnly !== undefined ? forwarded.readOnly === false : forwarded.editable === true;
  return readWrite ? PSEUDO_BIT.readWrite : 0;
}

/** The bottom of a `styled(styled(...))` chain: a host string, component constructor, or nothing. */
export type LeafTarget = string | { displayName?: string; name?: string } | null | undefined;

/** Walk down through styled-component wrappers to the innermost native leaf. */
export function resolveLeafTarget(target: unknown): LeafTarget {
  let cur: unknown = target;
  while (cur && isStyledComponent(cur)) {
    cur = (cur as unknown as IStyledStatics<'native', BaseObject>).target;
  }
  return cur as LeafTarget;
}

const ANIMATED_WRAPPER_NAME_RE = /^(?:Animated|AnimatedComponent|Reanimated)\((.+)\)$/;

/** Resolved leaf display name, unwrapping Animated / Reanimated wrapper names. */
export function leafName(leaf: LeafTarget): string | undefined {
  if (typeof leaf === 'string') return leaf;
  if (leaf == null) return undefined;
  const name = leaf.displayName || leaf.name;
  if (name !== undefined && name.charCodeAt(name.length - 1) === 41) {
    const m = ANIMATED_WRAPPER_NAME_RE.exec(name);
    if (m !== null) return m[1];
  }
  return name;
}

let reactNativeExports: Dict<unknown> | null | undefined;

/** Cached `react-native` module exports, or `null` when unavailable. */
export function getReactNativeExports(): Dict<unknown> | null {
  if (reactNativeExports !== undefined) return reactNativeExports;
  let loaded: Dict<unknown> | null;
  try {
    loaded = require('react-native');
  } catch {
    loaded = null;
  }
  reactNativeExports = loaded;
  return loaded;
}

const hostNames = new WeakMap<object, string | null>();

/**
 * The React Native built-in a leaf is, for element-state and function-style rules.
 * Matches only the `react-native` export itself or an Animated/Reanimated wrapper named after one.
 */
export function hostName(leaf: LeafTarget): string | undefined {
  if (typeof leaf === 'string') return leaf;
  if (leaf == null) return undefined;

  const cached = hostNames.get(leaf);
  if (cached !== undefined) return cached === null ? undefined : cached;

  const name = leaf.displayName || leaf.name;
  let resolved: string | null = null;
  if (name !== undefined) {
    const wrapped = ANIMATED_WRAPPER_NAME_RE.exec(name);
    if (wrapped !== null) {
      resolved = wrapped[1];
    } else if (name === PRESSABLE_TARGET || STATELESS_PSEUDO_MASKS.has(name)) {
      resolved = getReactNativeExports()?.[name] === leaf ? name : null;
    }
  }
  hostNames.set(leaf, resolved);
  return resolved === null ? undefined : resolved;
}

/** True when a TextInput has a non-empty placeholder and no value or defaultValue. */
export function isPlaceholderShown(host: string | undefined, props: Dict<unknown>): boolean {
  if (host !== 'TextInput') return false;
  const placeholder = props.placeholder;
  if (typeof placeholder !== 'string' || placeholder.length === 0) return false;
  const value = props.value;
  if (value !== undefined && value !== null) {
    return value === '';
  }
  const defaultValue = props.defaultValue;
  if (typeof defaultValue === 'string' && defaultValue.length > 0) return false;
  return true;
}

function matchPseudoTermOnElement(el: React.ReactElement, term: PseudoTerm): boolean {
  const props = el.props as Dict<unknown>;
  const host = hostName(resolveLeafTarget(el.type));
  let matched = false;
  switch (term.pseudo) {
    case 'checked':
      matched = (checkableStateBits(host, props) & PSEUDO_BIT.checked) !== 0;
      break;
    case 'unchecked':
      matched = (checkableStateBits(host, props) & PSEUDO_BIT.unchecked) !== 0;
      break;
    case 'indeterminate':
      matched = (checkableStateBits(host, props) & PSEUDO_BIT.indeterminate) !== 0;
      break;
    case 'disabled':
      matched = (elementStates(host, props) & PSEUDO_BIT.disabled) !== 0;
      break;
    case 'enabled':
      matched = (elementStates(host, props) & PSEUDO_BIT.disabled) === 0;
      break;
    case 'empty':
      matched = isChildrenEmpty(props.children as React.ReactNode);
      break;
    case 'placeholderShown':
      matched = isPlaceholderShown(host, props);
      break;
    case 'readOnly':
      matched = (elementStates(host, props) & PSEUDO_BIT.readWrite) === 0;
      break;
    case 'readWrite':
      matched = (elementStates(host, props) & PSEUDO_BIT.readWrite) !== 0;
      break;
    default:
      matched = false;
      break;
  }
  return term.negate ? !matched : matched;
}

function matchesHasStep(el: React.ReactElement, step: HasStep): boolean {
  if (step.id !== undefined) {
    const type = el.type as { styledComponentId?: string } | string;
    if (typeof type === 'string' || type.styledComponentId !== step.id) return false;
  }
  const props = el.props as Dict<unknown>;
  if (step.attrs !== undefined) {
    for (let i = 0; i < step.attrs.length; i++) {
      const attr = step.attrs[i];
      if (attrValueMatches(attr, props[attr.name]) === (attr.negate === true)) return false;
    }
  }
  if (step.pseudos !== undefined) {
    for (let i = 0; i < step.pseudos.length; i++) {
      if (!matchPseudoTermOnElement(el, step.pseudos[i])) return false;
    }
  }
  return true;
}

function walkHasChain(
  children: React.ReactNode,
  steps: ReadonlyArray<HasStep>,
  stepIdx: number
): boolean {
  const step = steps[stepIdx];
  const directOnly = step.combinator === 'child';
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      if (walkHasChain(children[i], steps, stepIdx)) return true;
    }
    return false;
  }
  if (!React.isValidElement(children)) return false;
  if (children.type === React.Fragment) {
    return walkHasChain(
      (children.props as { children?: React.ReactNode }).children,
      steps,
      stepIdx
    );
  }
  const grand = (children.props as { children?: React.ReactNode }).children;
  if (matchesHasStep(children, step)) {
    if (stepIdx === steps.length - 1) return true;
    if (grand !== undefined && grand !== null && walkHasChain(grand, steps, stepIdx + 1)) {
      return true;
    }
  }
  if (directOnly) return false;
  return grand !== undefined && grand !== null && walkHasChain(grand, steps, stepIdx);
}

/**
 * `&:has(<selector>)` match against `props.children`. Only React-element descendants
 * are inspected; descendants emitted inside a child's render body are invisible
 * because the walk reads pre-render children.
 */
export function hasMatches(entry: ConditionalStyle, children: React.ReactNode): boolean {
  const inner = entry.hasInner;
  if (!inner) return false;
  if (inner.kind === 'chain') return walkHasChain(children, inner.steps, 0);
  return walkForHas(children, inner);
}

/**
 * Arrays and elements only: an iterable such as a generator is never iterated,
 * since reading it here would consume it before React renders it.
 */
function walkForHas(
  children: React.ReactNode,
  inner: Extract<HasInner, { kind: 'component' | 'attr' }>
): boolean {
  if (Array.isArray(children)) {
    for (let i = 0; i < children.length; i++) {
      if (walkForHas(children[i], inner)) return true;
    }
    return false;
  }
  if (!React.isValidElement(children)) return false;
  if (children.type === React.Fragment) {
    return walkForHas((children.props as { children?: React.ReactNode }).children, inner);
  }
  if (matchesHasInner(children, inner)) return true;
  const grand = (children.props as { children?: React.ReactNode }).children;
  return grand !== undefined && grand !== null && walkForHas(grand, inner);
}

function matchesHasInner(
  el: React.ReactElement,
  inner: Extract<HasInner, { kind: 'component' | 'attr' }>
): boolean {
  if (inner.kind === 'component') {
    const type = el.type as { styledComponentId?: string } | string;
    return typeof type !== 'string' && type.styledComponentId === inner.id;
  }
  return attrValueMatches(inner.attr, (el.props as Record<string, unknown>)[inner.attr.name]);
}

/** Whether the 1-based position `pos` is one of the `an+b` positions of `spec`. */
function nthPositionMatches(spec: NthSpec, pos: number): boolean {
  if (pos < 1) return false;
  if (spec.a === 0) return pos === spec.b;
  const k = (pos - spec.b) / spec.a;
  return k >= 0 && Math.floor(k) === k;
}

/** Whether the entry's `:nth-child` family selector matches this element's sibling position. */
export function nthChildMatches(entry: ConditionalStyle, parentCtx: ParentContextValue): boolean {
  const spec = entry.nthSpec;
  if (spec === undefined) return false;
  if (spec.of !== undefined) return nthChildOfSelectorMatches(entry, spec, spec.of, parentCtx);
  const idx = spec.ofType ? parentCtx.siblingIndexOfType : parentCtx.siblingIndex;
  if (idx < 0) return false;
  const tot = spec.ofType ? parentCtx.totalSiblingsOfType : parentCtx.totalSiblings;
  if (spec.onlyChild && tot !== 1) return false;
  // 1-based position from start or end.
  return nthPositionMatches(spec, spec.fromEnd ? tot - idx : idx + 1);
}

/**
 * `:nth-child(an+b of S)` and `:nth-last-child(an+b of S)`. Filters
 * `parentCtx.siblings` against the inner simple selector, finds self's
 * 1-based position in the filter via `parentCtx.siblingIndex`, applies
 * the formula. Result is cached on the entry keyed by the siblings array
 * reference so each subsequent sibling evaluating the same rule reuses
 * the precomputed filter (O(N) per parent render, not O(N²)).
 */
function nthChildOfSelectorMatches(
  entry: ConditionalStyle,
  spec: NthSpec,
  of: NthOfBranch,
  parentCtx: ParentContextValue
): boolean {
  const entries = parentCtx.siblings.entries;
  const selfIdx = parentCtx.siblingIndex;
  if (entries.length === 0 || selfIdx < 0) return false;

  // Persistent single-slot cache on the entry. The `Int32Array` is
  // indexed directly by a sibling's full-list position, so lookup is
  // O(1) (typed-array indexing, no Map hashing). The buffer is grown
  // by doubling when a parent's child count exceeds capacity and
  // reused across renders; only the touched range gets zeroed on
  // cache miss. Microbench across N=10..1000: -32% to -64% vs the
  // prior `Map<number, number>` plan at all densities.
  let plan = entry.__ofCache;
  if (plan === undefined) {
    plan = {
      entriesRef: null,
      maxIndex: 0,
      posByIndex: new Int32Array(NTH_OF_INITIAL_CAP),
      total: 0,
    };
    entry.__ofCache = plan;
  }
  if (plan.entriesRef !== entries) {
    let max = 0;
    for (let i = 0; i < entries.length; i++) {
      const idx = entries[i].index;
      if (idx > max) max = idx;
    }
    const need = max + 1;
    if (plan.posByIndex.length < need) {
      let cap = plan.posByIndex.length;
      while (cap < need) cap *= 2;
      plan.posByIndex = new Int32Array(cap);
    } else {
      // Reuse buffer; clear only the range previously touched OR the
      // new active range, whichever is larger (positions outside the
      // active range never get read so leaving stale data there is OK,
      // but we cover the union to keep the invariant simple).
      const oldMax = plan.maxIndex;
      const limit = oldMax >= max ? oldMax + 1 : need;
      plan.posByIndex.fill(0, 0, limit);
    }
    plan.maxIndex = max;
    let total = 0;
    for (let i = 0; i < entries.length; i++) {
      if (matchNthOfInner(entries[i], of)) {
        total++;
        plan.posByIndex[entries[i].index] = total;
      }
    }
    plan.total = total;
    plan.entriesRef = entries;
  }
  if (plan.total === 0) return false;
  if (spec.onlyChild && plan.total !== 1) return false;
  if (selfIdx > plan.maxIndex) return false;
  const filterPos = plan.posByIndex[selfIdx];
  if (filterPos === 0) return false;
  // 1-based position from start (filterPos) or end.
  return nthPositionMatches(spec, spec.fromEnd ? plan.total - filterPos + 1 : filterPos);
}

/** Initial capacity for the per-entry posByIndex pool. Doubles as needed.
 *  16 covers the typical small-list case without re-alloc. */
const NTH_OF_INITIAL_CAP = 16;

/**
 * Evaluate the inner branch of `:nth-child(of S)` against a sibling.
 * Mirrors `matchesHasInner` semantics: component-ref matches the
 * sibling's `styledComponentId`; attr selectors evaluate against the
 * sibling's props bag with the existing operator + case-flag rules.
 */
function matchNthOfInner(sibling: SiblingInfo, of: NthOfBranch): boolean {
  if (of.kind === 'component') return sibling.id === of.id;
  return attrValueMatches(of.attr, sibling.props[of.attr.name]);
}

function resolveBucket(
  entry: ConditionalStyle,
  env: ResolveEnv,
  varNormal: Dict<unknown> | null = null
): object {
  const resolved = entry.resolvers
    ? applyResolvers(entry.styles, entry.resolvers, env)
    : entry.styles;
  return varNormal !== null ? { ...resolved, ...varNormal } : resolved;
}

/**
 * AND-evaluate every (name, value?) pair in the bucket's chain. Boolean coercion
 * lets `aria-pressed={true}` and `aria-pressed="true"` both satisfy `value: 'true'`.
 */
export function attrMatches(entry: ConditionalStyle, props: Record<string, unknown>): boolean {
  const attrs = entry.attrs;
  if (!attrs || attrs.length === 0) return false;
  for (let i = 0; i < attrs.length; i++) {
    const attr = attrs[i];
    if (attrValueMatches(attr, props[attr.name]) === (attr.negate === true)) return false;
  }
  return true;
}

/**
 * Whether one attribute selector holds for the raw prop value: present, and when the selector names a
 * value, matching it. Boolean coercion lets `true` satisfy `'true'`.
 */
function attrValueMatches(attr: ConditionalAttr, raw: unknown): boolean {
  if (raw === undefined) return false;
  if (attr.value === undefined) return true;
  const stringified = typeof raw === 'boolean' ? (raw ? 'true' : 'false') : String(raw);
  const actual = attr.caseFlag === 'i' ? stringified.toLowerCase() : stringified;
  const expected = attr.caseFlag === 'i' ? attr.value.toLowerCase() : attr.value;
  return evaluateAttrOperator(attr.operator, actual, expected);
}

/**
 * Evaluate an attribute selector operator against the actual prop value. Default is
 * `=`. The caller pre-lowercases both operands when the `i` flag is present.
 */
function evaluateAttrOperator(
  operator: '=' | '~=' | '|=' | '^=' | '$=' | '*=' | undefined,
  actual: string,
  expected: string
): boolean {
  switch (operator) {
    case undefined:
    case '=':
      return actual === expected;
    case '~=': {
      // Whitespace-separated list contains `expected` as a complete word.
      if (expected.length === 0) return false;
      // Reject expected values with whitespace (per spec: matches nothing).
      for (let i = 0; i < expected.length; i++) {
        const c = expected.charCodeAt(i);
        if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) return false;
      }
      const tokens = actual.split(/\s+/);
      return tokens.indexOf(expected) !== -1;
    }
    case '|=':
      // Equals `expected` exactly OR begins with `expected-`.
      return actual === expected || actual.startsWith(expected + '-');
    case '^=':
      return expected.length > 0 && actual.startsWith(expected);
    case '$=':
      return expected.length > 0 && actual.endsWith(expected);
    case '*=':
      return expected.length > 0 && actual.indexOf(expected) !== -1;
  }
}
