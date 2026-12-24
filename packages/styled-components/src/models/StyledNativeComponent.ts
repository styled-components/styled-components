import React, { createElement, Ref } from 'react';
import { getRN, matchWhenCondition, MediaQueryEnv, useMediaEnv } from '../native/responsive';
import { matchSupports } from '../native/supports';
import { useKeyboardInsets } from '../native/keyboardInsets';
import type { KeyboardInsets } from '../native/resolverTypes';
import {
  getAnimationAdapter,
  NOOP_ADAPTER,
  type AnimatedStyleInput,
  type AnimatedStyleOutput,
} from '../native/animation/types';
import {
  ContainerContextValue,
  ContainerEntry,
  DEFAULT_CASCADE,
  NativeCascadeValues,
  NativeStyleContext,
  NativeStyleContextValue,
} from '../native/NativeStyleContext';
import {
  DEFAULT_PARENT_CONTEXT,
  PARENT_SLOT_PROP,
  ParentContext,
  ParentContextValue,
} from '../native/ParentContext';
import {
  buildPublishedParentValue,
  createParentPublishCache,
  indexStyledChildren,
  type ParentPublishCache,
  withIndexedChildren,
} from '../native/childIndex';
import {
  getAnchorVersion,
  subscribeAnchors,
  useAnchorNamePublisher,
} from '../native/anchorRegistry';
import {
  ensureFeatureLoaded,
  getElementPolyfillPack,
  getGridPack,
  runElementPolyfill,
} from '../native/features/registry';
import {
  contextValueFor,
  type InteractionState,
  isStateFunction,
  PRESSABLE_TARGET,
  publishCascade,
  REST_STATE,
  type StateStyle,
  withStateCascade,
} from '../native/publishCascade';
import {
  attrMatches,
  combinatorMatches,
  conditionMatches,
  EMPTY_MATCHED,
  hasMatches,
  type MatchedLayers,
  matchConditionals,
  nthChildMatches,
} from '../native/conditionMatching';
import {
  ELEMENT_STATE_BITS,
  EXTENDED_PSEUDO_BITS,
  INTERACTION_BITS,
  PSEUDO_BIT,
} from '../native/pseudoBits';
import {
  elementStates,
  extendedElementStates,
  normalizeDisabledProps,
  pseudoActive,
  pseudoStylesForState,
  STATELESS_PSEUDO_MASKS,
  warnInertPseudoStates,
} from '../native/pseudoState';
import type { Resolver } from '../native/transform/polyfills/resolvers';
import { FixedPortal, useFixedPortalHost } from '../native/fixedPortal';
import type { GridTemplate } from '../native/transform/polyfills/grid';
import { useSnapSettle } from '../native/snapSettle';
import {
  getAnimatedComponentCached,
  isScrollableTargetName,
  registerViewTimeline,
  ScrollTimelineContext,
  type ScrollTimelineEntry,
  unregisterViewTimeline,
  useScrollTimelinePublisher,
  useSnapOffsets,
  useSnappedMask,
  useSnapTargetRegistration,
  useStickyPosition,
  useViewTimelineSubject,
} from '../native/scrollTimeline';
import { useComposedRef } from '../native/composeRef';
import { DEFAULT_NATIVE_STYLE } from '../native/NativeStyleContext';
import { EMPTY_SAFE_AREA_INSETS, type SafeAreaInsets, useSafeAreaInsets } from '../native/safeArea';
import { camelize } from '../native/camelize';
import { applyResolvers, ResolveEnv } from '../native/transform/polyfills/resolvers';
import { concatSourceInputs } from '../parser/source';
import type {
  Attrs,
  BaseObject,
  Dict,
  ExecutionContext,
  ExecutionProps,
  INativeStyleConstructor,
  IStyledComponent,
  IStyledComponentFactory,
  IStyledStatics,
  NativeTarget,
  OmitNever,
  RuleSet,
  StyledOptions,
} from '../types';
import determineTheme from '../utils/determineTheme';
import { EMPTY_ARRAY, EMPTY_OBJECT } from '../utils/empties';
import { applyPostAttrs, hasPostAttrs, isPostAttr } from '../utils/postAttrs';
import escape from '../utils/escape';
import generateComponentId from '../utils/generateComponentId';
import generateDisplayName from '../utils/generateDisplayName';
import hoist from '../utils/hoist';
import isFunction from '../utils/isFunction';
import isStyledComponent from '../utils/isStyledComponent';
import { warnOnce } from '../utils/warnOnce';
import type { ConditionalStyle, NativeStyles, PseudoContentSpec, WhenChain } from './compileNative';
import { applyVarDeferred, hasResponsiveOutput, SPECIAL_CASE_PROPS } from './compileNative';
import { DefaultTheme, ThemeContext } from './ThemeProvider';

let _View: React.ElementType | undefined;
let _Text: React.ElementType | undefined;
function get3dIsolationView(): React.ElementType {
  if (!_View) _View = require('react-native').View as React.ElementType;
  return _View;
}
function getI18nDirection(): 'ltr' | 'rtl' {
  const i18n = getReactNativeExports()?.I18nManager as { isRTL?: boolean } | undefined;
  return i18n?.isRTL === true ? 'rtl' : 'ltr';
}

function getPseudoText(): React.ElementType {
  if (!_Text) _Text = require('react-native').Text as React.ElementType;
  return _Text;
}

const MISSING_STATIC_STYLES =
  'A styled component took the static render path without compiled styles. This is a styled-components bug: please report it at https://github.com/styled-components/styled-components/issues with the component CSS.';

const HOIST_EXCLUDE = {
  attrs: true,
  nativeStyle: true,
  displayName: true,
  shouldForwardProp: true,
  styledComponentId: true,
  target: true,
} as const;

function resolveContext<Props extends object>(
  theme: DefaultTheme = EMPTY_OBJECT,
  props: Props,
  attrs: Attrs<Props>[]
): ExecutionContext & Props {
  const context: ExecutionContext & Props = { ...props, theme };

  for (let i = 0; i < attrs.length; i++) {
    const attr = attrs[i];
    // Arity-2 function attrs run after compile in `applyPostAttrs` so they can
    // pop/peek the compiled style. Skip them in the pre-compile phase.
    if (isPostAttr(attr)) continue;
    const resolvedAttrDef = isFunction(attr)
      ? (attr as unknown as (p: ExecutionContext & Props) => ExecutionProps & Partial<Props>)({
          ...context,
        })
      : attr;

    mergeAttrsResult(context, resolvedAttrDef as Dict<unknown>);
  }

  return context;
}

/** The key the compiled style holds for a declaration (vendor prefix stripped); a theme path stays verbatim. */
function nativeDeclKey(keyOrPath: string): string {
  return keyOrPath.indexOf('.') === -1 ? camelize(keyOrPath) : keyOrPath;
}

/**
 * Stack `over` above `under`, each kept as given (an array stays one nested
 * entry). A function `style` (Pressable) on either side makes the result a
 * function that calls each side with the same state.
 */
function layerStyle(under: unknown, over: unknown): unknown {
  if (under == null) return over;
  if (!isFunction(under) && !isFunction(over)) return [under, over];
  return (state: InteractionState | undefined) => [
    isFunction(under) ? under(state) : under,
    isFunction(over) ? over(state) : over,
  ];
}

/**
 * Merge an attrs result bag into context so attrs always wins (docs/attrs.md).
 * A `style` layers over the one context holds (the caller's, or an inner
 * attrs'), so an empty one leaves it as is, as on web.
 * Any other `undefined` value removes the key when context held a defined
 * value; a context that already holds the caller's explicit `undefined`
 * (echoed back by an identity-spread attrs function) keeps it, and a key never
 * present stays absent.
 */
function mergeAttrsResult(context: object, resolved: Dict<unknown>): void {
  const target = context as Dict<unknown>;

  for (const key in resolved) {
    if (key === 'style') {
      if (resolved.style != null) target.style = layerStyle(target.style, resolved.style);
    } else if (resolved[key] !== undefined) {
      target[key] = resolved[key];
    } else if (target[key] !== undefined) {
      delete target[key];
    }
  }
}

interface StyledComponentImplProps extends ExecutionProps {
  /** Set by a styled parent on its styled children; removed before any user code sees the props. */
  [PARENT_SLOT_PROP]?: ParentContextValue;
  style?: unknown;
}

/** The props without the parent's slot value, so neither user code nor the target receives it. */
function withoutParentSlot<Props extends StyledComponentImplProps>(props: Props): Props {
  const { [PARENT_SLOT_PROP]: _slot, ...rest } = props;

  // The slot is optional in `Props`, so a bag without it is a `Props`; TS cannot prove that for a generic `Omit`.
  return rest as Props;
}

function buildPropsForElement<Source extends object>(
  context: Source,
  elementToBeCreated: NativeTarget,
  shouldForwardProp: ((prop: string, el: NativeTarget) => boolean) | undefined
): Dict<unknown> {
  const out: Dict<unknown> = {};
  for (const key in context) {
    if (key[0] === '$' || key === 'as' || key === 'theme' || key === 'ref') continue;
    else if (key === 'forwardedAs') {
      out.as = context[key];
    } else if (!shouldForwardProp || shouldForwardProp(key, elementToBeCreated)) {
      out[key] = context[key];
    }
  }
  return out;
}

/**
 * The bottom of a `styled(styled(...))` chain;either a host string,
 * a component constructor, or nothing. Special-case dev warnings narrow
 * against this shape rather than `any`.
 */
type LeafTarget = string | { displayName?: string; name?: string } | null | undefined;

/**
 * Walk down through styled-component wrappers to the innermost native (or
 * unknown) leaf. Used to type-check special-case CSS like `line-clamp` ;
 * which only does something on `Text` / `TextInput`;even when the user
 * has wrapped Text once or twice with `styled(Text)\`...\``.
 */
function resolveLeafTarget(target: unknown): LeafTarget {
  let cur: unknown = target;
  while (cur && isStyledComponent(cur)) {
    cur = (cur as unknown as IStyledStatics<'native', BaseObject>).target;
  }
  return cur as LeafTarget;
}

/** `Animated.createAnimatedComponent` (and reanimated's equivalent) name
 *  their wrappers `Animated(Text)` / `AnimatedComponent(Text)`; the inner
 *  name is what validOn checks and scroller detection care about. */
const ANIMATED_WRAPPER_NAME_RE = /^(?:Animated|AnimatedComponent|Reanimated)\((.+)\)$/;

function leafName(leaf: LeafTarget): string | undefined {
  if (typeof leaf === 'string') return leaf;
  if (leaf == null) return undefined;
  // RN core components are functions (typeof === 'function'), user wrappers
  // can be classes (typeof === 'object' or 'function'). Both expose
  // `displayName` / `name` as enumerable on the constructor.
  const name = leaf.displayName || leaf.name;
  if (name !== undefined && name.charCodeAt(name.length - 1) === 41 /* ) */) {
    const m = ANIMATED_WRAPPER_NAME_RE.exec(name);
    if (m !== null) return m[1];
  }
  return name;
}

let reactNativeExports: Dict<unknown> | null | undefined;

/** `null` when `react-native` is absent, so identity then matches nothing. */
function getReactNativeExports(): Dict<unknown> | null {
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

/** `null` records a leaf that is no built-in, so the answer costs one lookup per render. */
const hostNames = new WeakMap<object, string | null>();

/**
 * The React Native built-in a leaf is, for the element-state and function-style rules that
 * belong to one component. A leaf matches only when it is that `react-native` export itself or an
 * `Animated` wrapper named after one, so a component that shares a built-in's name
 * keeps the rules of a custom component. `leafName` stays name-based for `validOn` and scrollers.
 */
function hostName(leaf: LeafTarget): string | undefined {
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
      // Only names the element-state rules know are read: other exports can be lazy getters that throw.
      resolved = getReactNativeExports()?.[name] === leaf ? name : null;
    }
  }
  hostNames.set(leaf, resolved);
  return resolved === null ? undefined : resolved;
}

function targetMatchesValidOn(target: unknown, validOn: ReadonlyArray<string>): boolean {
  const name = leafName(resolveLeafTarget(target));
  if (name === undefined) return false;
  for (let i = 0; i < validOn.length; i++) if (name === validOn[i]) return true;
  return false;
}

const specialCaseWarned = new WeakSet<object>();

/** Inputs of `finalizeElementProps` besides the element; every call site passes both keys. */
interface FinalizeElementPropsOptions {
  forwardedRef: Ref<unknown> | undefined;
  specialCases: Dict<unknown> | undefined;
}

/**
 * Single owner of the trailing prop-finalization sequence shared by
 * useStaticImpl / useDynamicImpl. Takes the forwarded prop bag (the one the
 * element states were read from), attaches the assembled style, lifts compiled
 * special-case keys onto the bag (e.g. `numberOfLines` from `line-clamp`),
 * translates a disabled TextInput's props, and forwards the ref.
 */
function finalizeElementProps(
  elementProps: Dict<unknown>,
  elementToBeCreated: NativeTarget,
  host: string | undefined,
  style: unknown,
  forwardedComponent: object,
  { forwardedRef, specialCases }: FinalizeElementPropsOptions
): Dict<unknown> {
  elementProps.style = style;
  applySpecialCases(elementProps, specialCases, elementToBeCreated, forwardedComponent);
  normalizeDisabledProps(host, elementProps);
  if (forwardedRef) elementProps.ref = forwardedRef;
  return elementProps;
}

/**
 * Spread compiled special-case props (e.g. `numberOfLines` from `line-clamp`)
 * onto element props with USER PROPS WINNING;mirrors how user `style`
 * overrides compiled styles. Emits a one-time dev warning when the rendered
 * element type doesn't read the prop (e.g. `line-clamp` on a `View`).
 */
function applySpecialCases(
  elementProps: Dict<unknown>,
  specialCases: Dict<unknown> | undefined,
  effectiveTarget: unknown,
  warningKey: object
): void {
  if (!specialCases) return;
  for (const k in specialCases) {
    const meta = SPECIAL_CASE_PROPS[k];
    const targetValid = meta === undefined || targetMatchesValidOn(effectiveTarget, meta.validOn);
    if (targetValid) {
      const priority = meta !== undefined && meta.priority !== undefined ? meta.priority : 0;
      if (priority > 0) {
        // Priority keys (e.g. `interactivity: inert`) overwrite the user value so
        // hit-testing, a11y, focus, selection and editability all reflect the inert state.
        elementProps[k] = specialCases[k];
      } else if (!(k in elementProps)) {
        elementProps[k] = specialCases[k];
      }
    } else if (__DEV__ && meta) {
      if (!specialCaseWarned.has(warningKey)) {
        specialCaseWarned.add(warningKey);
        const name = leafName(resolveLeafTarget(effectiveTarget)) ?? 'this component';
        const validList = meta.validOn.map(n => `<${n}>`).join(' or ');
        warnOnce(
          'native-special-case-target',
          `\`${meta.source}\` only works on ${validList} in React Native, but it's being applied to <${name}>. Apply it to ${validList} instead.`,
          meta.source + ':' + name
        );
      }
    }
  }
}

const TEXT_TARGET_NAMES = new Set(['Text', 'TextInput', 'VirtualText']);
const TEXT_ONLY_KEYS: ReadonlyArray<string> = [
  'fontFamily',
  'fontStyle',
  'fontWeight',
  'letterSpacing',
  'textAlign',
  'textTransform',
];

interface ScannedNativeStyle {
  usesAnimations?: boolean;
  usesFixedPosition?: boolean;
  usesFocusWithin?: boolean;
  usesKeyboardInsets?: boolean;
  usesSnapped?: boolean;
}

function findColorResolver(
  resolvers: ReadonlyArray<readonly [string, Resolver]> | undefined
): Resolver | undefined {
  if (resolvers === undefined) return undefined;
  for (let i = resolvers.length - 1; i >= 0; i--) {
    if (resolvers[i][0] === 'color') return resolvers[i][1];
  }
  return undefined;
}

function resolveSnapChildId(props: object, fallbackId: string): string {
  const p = props as { id?: unknown; testID?: unknown };
  if (typeof p.id === 'string' && p.id.length > 0) return p.id;
  if (typeof p.testID === 'string' && p.testID.length > 0) return p.testID;
  return fallbackId;
}

function resolvePseudoContentText(
  spec: PseudoContentSpec,
  props: Record<string, unknown>
): string | null {
  if (spec.content.kind === 'text') return spec.content.value;
  const raw = props[spec.content.name];
  if (raw === undefined || raw === null) return null;
  return String(raw);
}

function createPseudoElementNode(
  key: string,
  spec: PseudoContentSpec,
  props: Record<string, unknown>,
  resolveEnv: ResolveEnv | null
): React.ReactElement | null {
  const text = resolvePseudoContentText(spec, props);
  if (text === null) return null;
  const style =
    spec.resolvers !== undefined && resolveEnv !== null
      ? applyResolvers(spec.styles, spec.resolvers, resolveEnv)
      : spec.styles;
  if (text.length === 0) {
    return createElement(get3dIsolationView(), { key, style });
  }
  return createElement(getPseudoText(), { key, style }, text);
}

function withPseudoElementChildren(
  elementProps: Dict<unknown>,
  compiled: NativeStyles,
  props: Record<string, unknown>,
  host: string | undefined,
  resolveEnv: ResolveEnv | null
): Dict<unknown> {
  if (compiled.before === undefined && compiled.after === undefined) return elementProps;
  if (host !== undefined && SINGLE_CHILD_CLONING_TARGETS.has(host)) {
    if (__DEV__) {
      const which = compiled.before !== undefined ? '::before' : '::after';
      warnOnce(
        'native-pseudo-element-single-child-target',
        `\`${which}\` cannot inject a child into a styled <${host}>, which accepts only a single child. Put \`${which}\` on a <View> inside the <${host}> instead.`,
        `${which}:${host}`
      );
    }
    return elementProps;
  }
  const beforeNode =
    compiled.before !== undefined
      ? createPseudoElementNode('__sc_before', compiled.before, props, resolveEnv)
      : null;
  const afterNode =
    compiled.after !== undefined
      ? createPseudoElementNode('__sc_after', compiled.after, props, resolveEnv)
      : null;
  if (beforeNode === null && afterNode === null) return elementProps;
  const realChildren = elementProps.children as React.ReactNode;
  const nextChildren: React.ReactNode[] = [];
  if (beforeNode !== null) nextChildren.push(beforeNode);
  if (realChildren !== undefined && realChildren !== null) {
    if (Array.isArray(realChildren)) {
      for (let i = 0; i < realChildren.length; i++) nextChildren.push(realChildren[i]);
    } else {
      nextChildren.push(realChildren);
    }
  }
  if (afterNode !== null) nextChildren.push(afterNode);
  return { ...elementProps, children: nextChildren };
}

function wrapDescendantFocusHandlers(
  elementProps: Dict<unknown>,
  callback: ((focused: boolean) => void) | undefined
): Dict<unknown> {
  if (callback === undefined) return elementProps;
  const userOnFocus = elementProps.onFocus;
  const userOnBlur = elementProps.onBlur;
  const onFocus = (e: unknown) => {
    callback(true);
    if (isFunction(userOnFocus)) userOnFocus(e);
  };
  const onBlur = (e: unknown) => {
    callback(false);
    if (isFunction(userOnBlur)) userOnBlur(e);
  };
  return { ...elementProps, onBlur, onFocus };
}

function useViewTimelineRegistration(
  decl: NativeStyles['viewTimeline'],
  elementProps: Dict<unknown>
): Dict<unknown> {
  const timelines = React.useContext(ScrollTimelineContext);
  const nearest = decl !== undefined ? timelines.nearest : null;
  const userRef = elementProps.ref as React.Ref<unknown> | undefined;
  const attachedRef = React.useRef(false);
  const subjectRef = React.useRef<{
    height: number;
    width: number;
    x: number;
    y: number;
  } | null>(null);
  const ref = useComposedRef<unknown>(
    () => {
      attachedRef.current = true;
      if (decl === undefined || nearest === null) {
        return () => {
          attachedRef.current = false;
        };
      }
      registerViewTimeline(nearest, decl.name, {
        axis: decl.axis,
        inset: decl.inset,
        subject: subjectRef.current,
      });
      return () => {
        attachedRef.current = false;
        unregisterViewTimeline(nearest, decl.name);
      };
    },
    userRef,
    [nearest, decl?.name, decl?.axis, decl?.inset]
  );
  if (decl === undefined || nearest === null) return elementProps;
  const userOnLayout = elementProps.onLayout;
  const onLayout = (e: {
    nativeEvent?: { layout?: { height: number; width: number; x: number; y: number } };
  }) => {
    const l = e?.nativeEvent?.layout;
    if (l) {
      if (attachedRef.current) {
        const prev = subjectRef.current;
        if (
          prev === null ||
          prev.x !== l.x ||
          prev.y !== l.y ||
          prev.width !== l.width ||
          prev.height !== l.height
        ) {
          const next = { height: l.height, width: l.width, x: l.x, y: l.y };
          subjectRef.current = next;
          registerViewTimeline(nearest, decl.name, {
            axis: decl.axis,
            inset: decl.inset,
            subject: next,
          });
        }
      } else if (__DEV__) {
        warnOnce(
          'native-view-timeline-ref-dropped',
          `view-timeline-name: ${decl.name} is inactive because the styled component never received a ref. A component that renders its own host without forwarding \`ref\` cannot participate. Forward the ref to the host element, or move view-timeline-name onto one that does.`,
          decl.name
        );
      }
    }
    if (isFunction(userOnLayout)) userOnLayout(e);
  };
  return { ...elementProps, onLayout, ref };
}

function isTextTarget(host: string | undefined, leafTarget: LeafTarget): boolean {
  if (host !== undefined && TEXT_TARGET_NAMES.has(host)) return true;
  const name = leafName(leafTarget);
  return name !== undefined && TEXT_TARGET_NAMES.has(name);
}

function hasInheritedTextKeys(cascade: NativeCascadeValues): boolean {
  return (
    cascade.color !== undefined ||
    cascade.fontFamily !== undefined ||
    cascade.fontStyle !== undefined ||
    cascade.fontWeight !== undefined ||
    cascade.letterSpacing !== undefined ||
    cascade.textAlign !== undefined ||
    cascade.textTransform !== undefined ||
    cascade.fontSize !== DEFAULT_CASCADE.fontSize ||
    cascade.lineHeight !== DEFAULT_CASCADE.lineHeight
  );
}

const inheritedTextLayerCache = new WeakMap<NativeCascadeValues, Dict<unknown> | null>();

function buildInheritedTextLayer(cascade: NativeCascadeValues): Dict<unknown> | null {
  const cached = inheritedTextLayerCache.get(cascade);
  if (cached !== undefined) return cached;
  if (!hasInheritedTextKeys(cascade)) {
    inheritedTextLayerCache.set(cascade, null);
    return null;
  }
  const layer: Dict<unknown> = {};
  if (cascade.color !== undefined) layer.color = cascade.color;
  if (cascade.fontFamily !== undefined) layer.fontFamily = cascade.fontFamily;
  if (cascade.fontSize !== DEFAULT_CASCADE.fontSize) layer.fontSize = cascade.fontSize;
  if (cascade.fontStyle !== undefined) layer.fontStyle = cascade.fontStyle;
  if (cascade.fontWeight !== undefined) layer.fontWeight = cascade.fontWeight;
  if (cascade.letterSpacing !== undefined) layer.letterSpacing = cascade.letterSpacing;
  if (cascade.lineHeight !== DEFAULT_CASCADE.lineHeight) layer.lineHeight = cascade.lineHeight;
  if (cascade.textAlign !== undefined) layer.textAlign = cascade.textAlign;
  if (cascade.textTransform !== undefined) layer.textTransform = cascade.textTransform;
  inheritedTextLayerCache.set(cascade, layer);
  return layer;
}

function hasTextOnlyKey(obj: object): boolean {
  for (let i = 0; i < TEXT_ONLY_KEYS.length; i++) {
    if (TEXT_ONLY_KEYS[i] in obj) return true;
  }
  return false;
}

function stripTextOnlyKeysFromObject(obj: Dict<unknown>): Dict<unknown> {
  const out: Dict<unknown> = {};
  for (const k in obj) {
    if (TEXT_ONLY_KEYS.indexOf(k) === -1) out[k] = obj[k];
  }
  return out;
}

function stripTextOnlyKeys(style: unknown): unknown {
  if (isFunction(style)) {
    return (state: InteractionState | undefined) => stripTextOnlyKeys(style(state));
  }
  if (style === null || typeof style !== 'object') return style;
  if (Array.isArray(style)) {
    let copied: unknown[] | null = null;
    for (let i = 0; i < style.length; i++) {
      const next = stripTextOnlyKeys(style[i]);
      if (next !== style[i]) {
        if (copied === null) copied = style.slice();
        copied[i] = next;
      }
    }
    return copied ?? style;
  }
  const obj = style as Dict<unknown>;
  if (!hasTextOnlyKey(obj)) return style;
  return stripTextOnlyKeysFromObject(obj);
}

function withColorScheme(
  cascade: NativeCascadeValues,
  colorScheme: 'light' | 'dark' | null | undefined
): NativeCascadeValues {
  if (colorScheme === undefined || cascade.colorScheme === colorScheme) return cascade;
  return { ...cascade, colorScheme };
}

function collectConditionalSpecialCases(
  baseCases: Dict<unknown> | undefined,
  nonPseudoEntries: ConditionalStyle[],
  pseudoEntries: NativeStyles['pseudoEntries'],
  states: number,
  env: MediaQueryEnv,
  containerCtx: ContainerContextValue,
  props: Record<string, unknown>,
  resolveEnv: ResolveEnv,
  parentCtx: ParentContextValue,
  extraCases: Dict<unknown> | undefined
): Dict<unknown> | undefined {
  let merged: Dict<unknown> | undefined;
  for (let i = 0; i < nonPseudoEntries.length; i++) {
    const entry = nonPseudoEntries[i];
    if (entry.specialCases === undefined) continue;
    let matched = false;
    if (entry.type === 'attr') {
      matched = attrMatches(entry, props);
    } else if (entry.type === 'combinator') {
      matched = combinatorMatches(entry, parentCtx);
    } else if (entry.type === 'nthChild') {
      if (entry.attrs && !attrMatches(entry, props)) continue;
      const m = nthChildMatches(entry, parentCtx);
      matched = entry.negate ? !m : m;
    } else if (entry.type === 'has') {
      const m = hasMatches(entry, props.children as React.ReactNode);
      matched = entry.negate ? !m : m;
    } else {
      matched =
        conditionMatches(
          entry,
          env,
          containerCtx,
          resolveEnv.parentCustomProperties !== undefined
            ? resolveEnv.parentCustomProperties
            : resolveEnv.customProperties
        ) &&
        (!entry.attrs || attrMatches(entry, props));
    }
    if (matched) {
      if (merged === undefined) merged = { ...(baseCases ?? EMPTY_OBJECT) };
      Object.assign(merged, entry.specialCases);
    }
  }
  for (let i = 0; i < pseudoEntries.length; i++) {
    const entry = pseudoEntries[i];
    if (entry.specialCases === undefined) continue;
    const pseudoKey = entry.type === 'pseudo' ? entry.condition : entry.pseudo;
    const bit = PSEUDO_BIT[pseudoKey as keyof typeof PSEUDO_BIT];
    if (bit === undefined || (bit & INTERACTION_BITS) !== 0) continue;
    const active = pseudoActive(pseudoKey, EMPTY_OBJECT, states);
    const pseudoMatched =
      entry.type === 'pseudo'
        ? entry.negate
          ? !active
          : active
        : active !== (entry.pseudoNegate === true);
    if (!pseudoMatched) continue;
    if (entry.and !== undefined) {
      let andOk = true;
      for (let j = 0; j < entry.and.length; j++) {
        const term = entry.and[j];
        const termBit = PSEUDO_BIT[term.pseudo];
        if ((termBit & INTERACTION_BITS) !== 0) {
          andOk = false;
          break;
        }
        const termActive = pseudoActive(term.pseudo, EMPTY_OBJECT, states);
        if (term.negate ? termActive : !termActive) {
          andOk = false;
          break;
        }
      }
      if (!andOk) continue;
    }
    if (entry.type !== 'pseudo') {
      if (entry.attrs && !attrMatches(entry, props)) continue;
      if (entry.type === 'combinator' && !combinatorMatches(entry, parentCtx)) continue;
      if (entry.type === 'nthChild') {
        const m = nthChildMatches(entry, parentCtx);
        if (entry.negate ? m : !m) continue;
      } else if (entry.type === 'has') {
        const m = hasMatches(entry, props.children as React.ReactNode);
        if (entry.negate ? m : !m) continue;
      } else if (
        entry.type !== 'attr' &&
        !conditionMatches(
          entry,
          env,
          containerCtx,
          resolveEnv.parentCustomProperties !== undefined
            ? resolveEnv.parentCustomProperties
            : resolveEnv.customProperties
        )
      ) {
        continue;
      }
    }
    if (merged === undefined) merged = { ...(baseCases ?? EMPTY_OBJECT) };
    Object.assign(merged, entry.specialCases);
  }
  if (extraCases !== undefined) {
    if (merged === undefined) merged = { ...(baseCases ?? EMPTY_OBJECT) };
    Object.assign(merged, extraCases);
  }
  return merged ?? baseCases;
}

function evalWhenChains(
  chains: WhenChain[],
  env: ResolveEnv
): { importantStyles: object[]; specialCases: Dict<unknown> | undefined; styles: object[] } {
  const importantStyles: object[] = [];
  const styles: object[] = [];
  let specialCases: Dict<unknown> | undefined;
  for (let i = 0; i < chains.length; i++) {
    const chain = chains[i];
    for (let j = 0; j < chain.length; j++) {
      const branch = chain[j];
      const matches =
        branch.condition === null || matchWhenCondition(branch.condition, env.media, matchSupports);
      if (!matches) continue;
      let resolved: Dict<unknown> = branch.resolvers
        ? applyResolvers(branch.styles, branch.resolvers, env)
        : branch.styles;
      let resolvedImportant: Dict<unknown> | null =
        branch.important !== undefined || branch.importantResolvers !== undefined
          ? branch.importantResolvers !== undefined
            ? applyResolvers(branch.important ?? EMPTY_OBJECT, branch.importantResolvers, env)
            : (branch.important ?? EMPTY_OBJECT)
          : null;
      if (branch.varDeferred !== undefined) {
        const varOut = applyVarDeferred(branch.varDeferred, env.customProperties, null, env);
        if (varOut.normal !== null) resolved = { ...resolved, ...varOut.normal };
        if (varOut.important !== null) {
          resolvedImportant =
            resolvedImportant !== null
              ? { ...resolvedImportant, ...varOut.important }
              : varOut.important;
        }
      }
      if (hasOwnKeysLocal(resolved)) styles.push(resolved);
      if (resolvedImportant !== null && hasOwnKeysLocal(resolvedImportant)) {
        importantStyles.push(resolvedImportant);
      }
      if (branch.specialCases !== undefined) {
        specialCases =
          specialCases === undefined
            ? { ...branch.specialCases }
            : Object.assign(specialCases, branch.specialCases);
      }
      break;
    }
  }
  return { importantStyles, specialCases, styles };
}

function hasOwnKeysLocal(obj: object): boolean {
  for (const _k in obj) {
    void _k;
    return true;
  }
  return false;
}

function prependStyle(under: object, over: unknown): unknown {
  if (over === undefined || over === null) return under;
  if (isFunction(over)) {
    return (state: InteractionState | undefined) => {
      const u = over(state);
      return Array.isArray(u) ? [under].concat(u) : [under, u];
    };
  }
  return Array.isArray(over) ? [under].concat(over) : [under, over];
}

function buildResolveEnv(
  env: MediaQueryEnv,
  containerCtx: ContainerContextValue,
  theme: ResolveEnv['theme'],
  cascade: NativeCascadeValues,
  parentCtx: ParentContextValue,
  props: Record<string, unknown>,
  insets: SafeAreaInsets,
  positionAnchor?: string,
  extra?: {
    color?: string | undefined;
    colorScheme?: 'light' | 'dark' | null | undefined;
    keyboardInsets?: KeyboardInsets | undefined;
    parentColor?: string | undefined;
    parentCustomProperties?: ReadonlyMap<string, string> | null | undefined;
  }
): ResolveEnv {
  // Untracked position (parent isn't an indexing styled component)
  // resolves as an only child; see the tree-counting spec block for the
  // documented deviation from the spec's shadow-boundary failure value.
  const tracked = parentCtx.siblingIndex >= 0;
  const out: ResolveEnv = {
    media: env,
    container: containerCtx.nearest,
    theme: theme ?? EMPTY_OBJECT,
    insets,
    rootFontSize: cascade.rootFontSize,
    fontSize: cascade.fontSize,
    lineHeight: cascade.lineHeight,
    direction: cascade.direction,
    customProperties: cascade.customProperties ?? null,
    siblingIndex: tracked ? parentCtx.siblingIndex + 1 : 1,
    siblingCount: tracked ? parentCtx.totalSiblings : 1,
    props,
  };
  const effectiveColor = extra?.color ?? cascade.color;
  if (effectiveColor !== undefined) out.color = effectiveColor;
  const effectiveColorScheme =
    extra?.colorScheme !== undefined ? extra.colorScheme : cascade.colorScheme;
  if (effectiveColorScheme !== undefined) out.colorScheme = effectiveColorScheme;
  if (cascade.fontFamily !== undefined) out.fontFamily = cascade.fontFamily;
  if (cascade.fontStyle !== undefined) out.fontStyle = cascade.fontStyle;
  if (cascade.fontWeight !== undefined) out.fontWeight = cascade.fontWeight;
  if (cascade.letterSpacing !== undefined) out.letterSpacing = cascade.letterSpacing;
  if (cascade.textAlign !== undefined) out.textAlign = cascade.textAlign;
  if (cascade.textTransform !== undefined) out.textTransform = cascade.textTransform;
  if (extra?.parentColor !== undefined) out.parentColor = extra.parentColor;
  if (extra?.parentCustomProperties !== undefined) {
    out.parentCustomProperties = extra.parentCustomProperties;
  }
  if (extra?.keyboardInsets !== undefined) out.keyboardInsets = extra.keyboardInsets;
  if (positionAnchor !== undefined) out.positionAnchor = positionAnchor;
  return out;
}

type MergedCascadeCache = {
  inherited: NativeCascadeValues;
  own: ReadonlyMap<string, string> | undefined;
  merged: NativeCascadeValues;
} | null;

// Single-slot cache for the built ResolveEnv, keyed on the references it is
// derived from. buildResolveEnv allocates a fresh object every call, so without
// this the adapter's env-keyed resolver caches (applyResolvers stash, reanimated
// useMemos) miss on every render that reaches the component body, including the
// animation ticks where every input below is reference-stable. `anchorVersion`
// is not a field of the env, but anchor() resolvers read the registry through
// those same caches, so a moved anchor has to invalidate them.
type ResolveEnvCache = {
  anchorVersion: number;
  containerCtx: ContainerContextValue;
  env: MediaQueryEnv;
  keyboardInsets: KeyboardInsets | undefined;
  ownColor: string | undefined;
  parentCustomProperties: ReadonlyMap<string, string> | null;
  parentCtx: ParentContextValue;
  positionAnchor: NativeStyles['positionAnchor'];
  props: object;
  renderCascade: NativeCascadeValues;
  resolveEnv: ResolveEnv;
  safeAreaInsets: SafeAreaInsets;
  theme: DefaultTheme | undefined;
} | null;

/**
 * Merge own custom property declarations into the inherited cascade map.
 * Returns the inherited reference unchanged when there is nothing to add,
 * otherwise a fresh `NativeCascadeValues` with a merged `customProperties`
 * Map (own keys win over inherited keys to match CSS cascade order).
 */
function mergeCustomPropertiesIntoCascade(
  inherited: NativeCascadeValues,
  own: ReadonlyMap<string, string> | undefined
): NativeCascadeValues {
  if (own === undefined || own.size === 0) return inherited;
  const inheritedMap = inherited.customProperties;
  const merged = new Map<string, string>();
  if (inheritedMap !== undefined) {
    inheritedMap.forEach((v, k) => merged.set(k, v));
  }
  own.forEach((v, k) => merged.set(k, v));
  const next: NativeCascadeValues = {
    fontSize: inherited.fontSize,
    lineHeight: inherited.lineHeight,
    rootFontSize: inherited.rootFontSize,
    direction: inherited.direction,
    customProperties: merged,
  };
  if (inherited.color !== undefined) next.color = inherited.color;
  if (inherited.colorScheme !== undefined) next.colorScheme = inherited.colorScheme;
  if (inherited.fontFamily !== undefined) next.fontFamily = inherited.fontFamily;
  if (inherited.fontStyle !== undefined) next.fontStyle = inherited.fontStyle;
  if (inherited.fontWeight !== undefined) next.fontWeight = inherited.fontWeight;
  if (inherited.letterSpacing !== undefined) next.letterSpacing = inherited.letterSpacing;
  if (inherited.textAlign !== undefined) next.textAlign = inherited.textAlign;
  if (inherited.textTransform !== undefined) next.textTransform = inherited.textTransform;
  if (inherited.grid !== undefined) next.grid = inherited.grid;
  return next;
}

/**
 * RN components that clone their single child to attach handlers, style and a
 * ref, so they cannot hold the extra children `background-blend-mode` layers add.
 */
const SINGLE_CHILD_CLONING_TARGETS = new Set([
  'TouchableHighlight',
  'TouchableNativeFeedback',
  'TouchableWithoutFeedback',
]);

/** True when the built-in drops a function style. */
function dropsFunctionStyle(host: string | undefined): host is string {
  return host !== undefined && STATELESS_PSEUDO_MASKS.has(host);
}

/**
 * The style whose layers a component publishes a cascade from, or null when it
 * publishes its parent's. A `Pressable` publishes from its state wrap, so a
 * function style gives null here; a host that drops a function style gives null
 * because it never renders one; a custom component's function style is read at
 * rest.
 */
function cascadeWalkStyle(
  gate: boolean,
  composedStyle: unknown,
  host: string | undefined
): unknown {
  if (!gate) return null;
  if (!isStateFunction(composedStyle)) return composedStyle;
  if (host === PRESSABLE_TARGET || dropsFunctionStyle(host)) return null;
  return composedStyle(REST_STATE);
}

/** The function style a `Pressable` evaluates per press state when it can publish from one; null otherwise. */
function pressableStateStyle(gate: boolean, composedStyle: unknown): StateStyle | null {
  return gate && isStateFunction(composedStyle) ? composedStyle : null;
}

/**
 * Compose a static `base` style with the user-supplied `props.style`. RN's
 * `Pressable`/`TextInput` accept a function for `style` (state callback);
 * pass-through that shape by wrapping the function call.
 *
 * INTENTIONALLY DUPLICATED with `appendStyle` below: a generic
 * `composeStyles(existing, layer, normalizeLayer)` regressed the static
 * path by 50-65% (extra polymorphic branch + a shared concat helper that
 * pays for Array.isArray on both operands when the caller knows one
 * side's shape statically). Keep these specialized.
 */
export function composeBase(base: object, userStyle: unknown): object {
  if (userStyle === undefined || userStyle === null) return base;
  if (isFunction(userStyle)) {
    return (state: InteractionState | undefined) => {
      const u = userStyle(state);
      return Array.isArray(u) ? [base].concat(u) : [base, u];
    };
  }
  return Array.isArray(userStyle) ? [base as object].concat(userStyle) : [base, userStyle];
}

/**
 * Resolve the runtime container name for a component. Returns the
 * explicit `container-name` CSS value if the user wrote one, otherwise
 * the component's `styledComponentId` so anonymous-from-CSS containers
 * still have a stable identity for the runtime publisher and for
 * `${Component}` interpolation in `@container <name>` queries.
 *
 * Returns `undefined` when the component doesn't declare any
 * containment (`container-type` absent or set to `normal`); the
 * render path uses that to short-circuit `ContainerPublisher`.
 */
function resolveContainerName(
  info: NativeStyles['containerInfo'] | undefined,
  styledComponentId: string
): string | undefined {
  if (!info) return undefined;
  return info.explicitName ?? styledComponentId;
}

/** Append an `extra` style object onto a composed style, preserving its function-or-array shape. */
function appendStyle(composed: unknown, extra: object): object {
  if (composed === undefined || composed === null) return extra;
  if (isFunction(composed)) {
    return (state: InteractionState | undefined) => {
      const u = composed(state);
      return Array.isArray(u) ? [...u, extra] : [u, extra];
    };
  }
  return Array.isArray(composed) ? [...composed, extra] : [composed, extra];
}

// Eligibility is frozen at construction (INativeStyle.staticEligible) so hook
// ordering stays stable. Reads ParentContext so descendants of this
// element see it as an ancestor under Tier 2 combinator selectors
// (`${Foo} &`, `${Foo} > &`). Without this read, every static-eligible
// styled component would be invisible to the chain, which would mean
// `${Foo} &` only matches when Foo happens to have responsive CSS.
function useStaticImpl<Props extends StyledComponentImplProps>(
  forwardedComponent: IStyledComponent<'native', Props>,
  ownProps: Props,
  forwardedRef: Ref<unknown> | undefined
): React.ReactElement {
  const slotValue = ownProps[PARENT_SLOT_PROP];
  const props = slotValue === undefined ? ownProps : withoutParentSlot(ownProps);
  const { nativeStyle, target, styledComponentId } = forwardedComponent;
  const compiled = nativeStyle.staticCompiled as NativeStyles | null;
  if (compiled === null) throw new Error(MISSING_STATIC_STYLES);
  const elementToBeCreated: NativeTarget = (props.as as NativeTarget) || target;
  const containerName = resolveContainerName(compiled.containerInfo, styledComponentId);
  const leafTarget = resolveLeafTarget(elementToBeCreated);
  const host = hostName(leafTarget);
  // A static-eligible component can still be a grid item: an empty or
  // purely-static child placed inside a `display: grid` container. The
  // parent decides this at runtime, so the static path reads the cascade
  // and applies the computed width when this component is a direct child
  // of the grid that published the entry.
  const nativeStyleCtx = React.useContext(NativeStyleContext);
  const contextParent = React.useContext(ParentContext);
  const parentCtx = slotValue ?? contextParent;
  let composedStyle = composeBase(compiled.base, props.style);
  const grid = nativeStyleCtx.cascade.grid;
  if (grid !== undefined && parentCtx.parentId === grid.ownerId) {
    // A `grid-column: span N` item is never static-eligible (the
    // eligibility gate excludes `gridSpan`), so a static grid item always
    // spans one column.
    const itemIndex = parentCtx.siblingIndex >= 0 ? parentCtx.siblingIndex : 0;
    composedStyle = appendStyle(composedStyle, { width: computeGridItemWidth(grid, 1, itemIndex) });
  }
  const publishGate = compiled.publishesCascade || props.style != null;
  const isTextHost = isTextTarget(host, leafTarget);
  const inheritedTextLayer = isTextHost ? buildInheritedTextLayer(nativeStyleCtx.cascade) : null;
  const hostStyle = isTextHost
    ? inheritedTextLayer !== null
      ? prependStyle(inheritedTextLayer, composedStyle)
      : composedStyle
    : publishGate
      ? stripTextOnlyKeys(composedStyle)
      : composedStyle;
  const elementProps = finalizeElementProps(
    buildPropsForElement(props, elementToBeCreated, undefined),
    elementToBeCreated,
    host,
    hostStyle,
    forwardedComponent,
    { forwardedRef, specialCases: compiled.specialCases }
  );
  const publishCacheRef = React.useRef<ParentPublishCache | null>(null);
  if (publishCacheRef.current === null) publishCacheRef.current = createParentPublishCache();
  // Index sibling positions BEFORE running the polyfills and wrapping the host,
  // so each position lands on user JSX.
  const focusParentCallback = contextParent.onDescendantFocusChange;
  const publishedValueBase = buildPublishedParentValue(
    publishCacheRef.current,
    parentCtx,
    styledComponentId,
    elementToBeCreated
  );
  const publishedValue =
    focusParentCallback !== undefined
      ? { ...publishedValueBase, onDescendantFocusChange: focusParentCallback }
      : publishedValueBase;
  let effectiveProps = withIndexedChildren(
    elementProps,
    indexStyledChildren(
      publishCacheRef.current,
      elementProps.children as React.ReactNode,
      publishedValue
    )
  );
  effectiveProps = withPseudoElementChildren(
    effectiveProps,
    compiled,
    props as Record<string, unknown>,
    host,
    null
  );
  effectiveProps = wrapDescendantFocusHandlers(effectiveProps, focusParentCallback);
  // Static-eligible scroll containers still publish their timeline so
  // descendants' `animation-timeline: scroll()` resolves, and lift
  // sticky children onto stickyHeaderIndices.
  const isScroller = isScrollableTargetName(leafName(leafTarget));
  const [scrollProps, wrapScrollTimeline, timelineEntry] = useScrollTimelinePublisher(
    isScroller || compiled.scrollTimeline !== undefined,
    compiled.scrollTimeline,
    effectiveProps
  );
  const fallbackSnapId = React.useId();
  effectiveProps = useScrollerSnapProps(
    isScroller,
    compiled,
    compiled.snapTarget,
    timelineEntry,
    scrollProps,
    resolveSnapChildId(props, fallbackSnapId)
  );
  const publishCache = publishCacheRef.current;
  const walkStyle = cascadeWalkStyle(publishGate, composedStyle, host);
  const publishedBase =
    walkStyle === null
      ? nativeStyleCtx.cascade
      : publishCascade(publishCache, nativeStyleCtx.cascade, walkStyle);
  const published = withColorScheme(publishedBase, compiled.colorScheme);
  const layeredProps = applyPolyfillsWithLayerSlot(publishCache, compiled, effectiveProps, host);
  const polyfilledProps =
    host === PRESSABLE_TARGET
      ? withStateCascade(
          layeredProps,
          publishCache,
          pressableStateStyle(publishGate, composedStyle)
        )
      : layeredProps;
  const hostElement =
    containerName === undefined
      ? createElement(
          NativeStyleContext.Provider,
          { value: contextValueFor(publishCache, nativeStyleCtx, published) },
          createElement(elementToBeCreated, polyfilledProps)
        )
      : createElement(ContainerPublisher, {
          cascade: published,
          elementProps: polyfilledProps,
          elementType: elementToBeCreated,
          name: containerName,
          parent: nativeStyleCtx,
        });

  return createElement(
    ParentContext.Provider,
    { value: publishedValue },
    wrapScrollTimeline(hostElement)
  );
}

/**
 * {@link applyStylePolyfills} for a component that keeps its children behind a
 * layer slot once it has rendered, or could render, blend layers. A blend mode
 * only the caller's style supplies (known at first render only by its
 * presence) latches the slot when the layers first appear: one remount of the
 * children, then none. A target that clones its single child gets no layers and
 * no slot: its child stays the one element it expects.
 */
function hasPaintPolyfillTrigger(style: unknown): boolean {
  if (style === null || style === undefined || typeof style === 'function') {
    return false;
  }
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) {
      if (hasPaintPolyfillTrigger(style[i])) return true;
    }
    return false;
  }
  if (typeof style !== 'object') return false;
  const s = style as Record<string, unknown>;
  if (s.backgroundBlendMode !== undefined) return true;
  const bg =
    typeof s.experimental_backgroundImage === 'string'
      ? s.experimental_backgroundImage
      : typeof s.backgroundImage === 'string'
        ? s.backgroundImage
        : null;
  if (bg !== null) {
    const lower = bg.toLowerCase();
    if (lower.includes('url(') || lower.includes('image-set(')) return true;
  }
  return false;
}

function applyPolyfillsWithLayerSlot(
  cache: ParentPublishCache,
  compiled: NativeStyles,
  elementProps: Dict<unknown>,
  host: string | undefined
): Dict<unknown> {
  if (host !== undefined && SINGLE_CHILD_CLONING_TARGETS.has(host)) {
    if (!hasPaintPolyfillTrigger(elementProps.style)) {
      return elementProps;
    }
    const pack = getElementPolyfillPack();
    if (pack === undefined || !pack.hasBackgroundBlendMode(elementProps.style)) {
      return elementProps;
    }
    if (__DEV__) {
      warnOnce(
        'native-background-blend-mode-single-child-target',
        `\`background-blend-mode\` cannot be applied to a styled <${host}>, which passes its props to its single child. Put \`background-blend-mode\` on a <View> inside the <${host}> instead.`,
        host
      );
    }
    return pack.withoutBackgroundBlendMode(elementProps);
  }
  const layerSlot = cache.blendLayerSlot || compiled.blendLayerSlot === true;
  if (!layerSlot && !hasPaintPolyfillTrigger(elementProps.style)) {
    return elementProps;
  }
  const out = runElementPolyfill(elementProps, layerSlot);
  cache.blendLayerSlot = layerSlot || out !== elementProps;
  return out;
}

/**
 * Render path for any component that needs runtime work: `attrs`,
 * `shouldForwardProp`, function interpolations, responsive features
 * (`@media`, `@container`, `@supports`, pseudo states, attribute
 * selectors, theme tokens, viewport units), animations, transitions,
 * `@starting-style`, or container publishing.
 *
 * Attrs, interpolations, and assembly run on every render that reaches this
 * body; the content-addressed compile cache keeps a repeat of the same output
 * reference-stable, and the bailout on equal props is the wrapping React.memo.
 *
 * Components with provably-static CSS (no responsive features, no
 * animations) bypass this path entirely and use `useStaticImpl`, which
 * reads `ParentContext` and a memoization ref but skips theme / env /
 * container subscription and the full assembly pipeline. A static
 * component's own font-size, line-height and direction still publish
 * through `useStaticImpl`.
 */
function useDynamicImpl<Props extends StyledComponentImplProps>(
  forwardedComponent: IStyledComponent<'native', Props>,
  ownProps: Props,
  forwardedRef: Ref<unknown> | undefined,
  chainHasPostAttrs: boolean
) {
  const slotValue = ownProps[PARENT_SLOT_PROP];
  const props = slotValue === undefined ? ownProps : withoutParentSlot(ownProps);
  const { attrs: componentAttrs, nativeStyle, shouldForwardProp, target } = forwardedComponent;

  const contextTheme = React.useContext(ThemeContext);
  const theme = determineTheme(props, contextTheme) || EMPTY_OBJECT;

  const env = useMediaEnv();
  // Consolidated native render state: container + cascade live behind a
  // single provider so a parent's font-size / line-height / direction
  // changes reach consumers through one context reference. Tier 2 selectors
  // (`>`, `+`, `~`, `:nth-child`, `:has`) read sibling / ancestor info from
  // ParentContext.
  const nativeStyleCtx = React.useContext(NativeStyleContext);
  const containerCtx = nativeStyleCtx.container;
  const contextParent = React.useContext(ParentContext);
  const parentCtx = slotValue ?? contextParent;
  // Anchor-rect reactivity: components whose CSS uses anchor() / anchor-size()
  // subscribe so any anchor's rect change re-renders them; the always-run
  // compile and assembly below then re-resolve against the current rects. The
  // version keys the ResolveEnv reuse below, whose env-keyed resolver caches
  // would otherwise replay the old rects.
  //
  // This anchor gate and the safe-area gate below are the two conditional
  // hooks here. `nativeStyle` is fixed when the styled component is
  // constructed, so `usesAnchorFunctions` (like `usesSafeAreaInsets`) cannot
  // change across renders of a given component and the hook branch is stable
  // for its whole lifetime. Anything that made either depend on props or state
  // would be a genuine rules-of-hooks violation, and the `biome-ignore` would
  // hide it, so keep both derived from `nativeStyle`.
  // biome-ignore-start lint/correctness/useHookAtTopLevel: `usesAnchorFunctions` and `usesSafeAreaInsets` are fixed at construction, so each branch is stable for the component's lifetime
  const anchorVersion = nativeStyle.usesAnchorFunctions
    ? React.useSyncExternalStore(subscribeAnchors, getAnchorVersion)
    : 0;
  // Safe-area reactivity for env(safe-area-inset-*). `usesSafeAreaInsets`
  // is fixed at construction (same lifetime-constant rule as the anchor
  // gate above), so this hook branch is stable for the component.
  // Pass the static-usage flag so the hook warns (once, in dev, when no inset
  // source is present) only for components that literally wrote
  // env(safe-area-inset-*), not the conservative function-interpolation opt-in.
  const safeAreaInsets = nativeStyle.usesSafeAreaInsets
    ? useSafeAreaInsets(nativeStyle.usesSafeAreaInsetsStatically)
    : EMPTY_SAFE_AREA_INSETS;
  const scanned = nativeStyle as ScannedNativeStyle;
  const keyboardInsets = scanned.usesKeyboardInsets ? useKeyboardInsets() : undefined;
  const tracksFocusWithin = scanned.usesFocusWithin === true;
  const [focusWithinCount, setFocusWithinCount] = tracksFocusWithin
    ? React.useState(0)
    : ([0, undefined] as const);
  const tracksSnapped = scanned.usesSnapped === true;
  const instanceId = React.useId();
  const snapChildId = tracksSnapped ? resolveSnapChildId(props, instanceId) : '';
  const snapMask = tracksSnapped ? useSnappedMask(snapChildId) : 0;
  const snappedBoth = snapMask !== 0;
  const snappedX = (snapMask & 1) !== 0;
  const snappedY = (snapMask & 2) !== 0;
  const mayBeFixed = scanned.usesFixedPosition === true;
  const fixedPortalHost = mayBeFixed ? useFixedPortalHost() : null;
  // biome-ignore-end lint/correctness/useHookAtTopLevel: end of the construction-fixed hook gates

  const focusParentCallback = contextParent.onDescendantFocusChange;
  const notifyFocusWithin = React.useCallback(
    (focused: boolean) => {
      if (setFocusWithinCount !== undefined) {
        setFocusWithinCount(c => (focused ? c + 1 : c > 0 ? c - 1 : 0));
      }
      if (focusParentCallback !== undefined) {
        focusParentCallback(focused);
      }
    },
    [setFocusWithinCount, focusParentCallback]
  );

  const publishCacheRef = React.useRef<ParentPublishCache | null>(null);
  let publishCache = publishCacheRef.current;
  if (publishCache === null) {
    publishCache = createParentPublishCache();
    publishCacheRef.current = publishCache;
  }
  // Single-slot identity cache for the merged custom-property cascade.
  // The same merged Map drives buildResolveEnv (own var() resolution +
  // conditional bucket resolvers) AND descendant publishing, so cache
  // it once per render and reuse when both inputs reference-match.
  // Stable-input renders thus avoid a Map allocation + descendant
  // re-renders triggered by a spurious cascade identity change.
  const mergedCascadeCacheRef = React.useRef<MergedCascadeCache>(null);
  const resolveEnvCacheRef = React.useRef<ResolveEnvCache>(null);

  // Interpolations and attrs are the component's own render-body user code: they
  // run every render so a hook called inside one keeps a stable hook count, and
  // a value read inside one (a context, ref, or module state outside props and
  // theme) always reflects its current state (#5788). `compile`'s
  // content-addressed cache returns a stable reference when the evaluated output
  // is unchanged, so a repeat render yielding the same styles stays cheap;
  // cross-render bailout on equal props is the wrapping React.memo's job.
  const context =
    componentAttrs.length > 0
      ? resolveContext<Props>(theme, props, componentAttrs)
      : props.theme === theme
        ? (props as ExecutionContext & Props)
        : ({ ...props, theme } as ExecutionContext & Props);
  const compiled = nativeStyle.compile(context) as NativeStyles;
  // resolveContext spreads props before applying attrs, so context.as already
  // covers props.as; no separate fallback needed.
  const elementToBeCreated: NativeTarget = (context.as as NativeTarget | undefined) || target;
  const leafTarget = resolveLeafTarget(elementToBeCreated);
  const host = hostName(leafTarget);

  // Post-compile attrs phase: clone `compiled.base` (canonical, must stay
  // intact for reuse by later renders sharing this compiled output) and run
  // arity-2 attrs in order via the `ast` accessor. Skipped entirely when no
  // arity-2 attrs are present.
  let effectiveBase: Dict<unknown>;
  if (chainHasPostAttrs) {
    const base = { ...compiled.base };
    effectiveBase = base;
    // Deletes wait until every callback ran so a read in any spelling still sees a popped value.
    const popped: string[] = [];
    applyPostAttrs(
      context,
      componentAttrs,
      key => base[nativeDeclKey(key)],
      mergeAttrsResult,
      key => {
        popped.push(nativeDeclKey(key));
      }
    );
    for (let i = 0; i < popped.length; i++) delete base[popped[i]];
  } else {
    effectiveBase = compiled.base;
  }

  // The props the element receives, built once after every attrs phase has run: the element
  // states match against them and the finalized props are them, so a state and the prop
  // translation agree by construction.
  const forwardedProps = buildPropsForElement(context, elementToBeCreated, shouldForwardProp);
  const coreStates =
    (compiled.pseudoReads & ELEMENT_STATE_BITS) !== 0 ? elementStates(host, forwardedProps) : 0;
  const extendedStates =
    (compiled.pseudoReads & EXTENDED_PSEUDO_BITS) !== 0
      ? extendedElementStates(host, forwardedProps, compiled.pseudoReads, {
          direction:
            nativeStyleCtx === DEFAULT_NATIVE_STYLE
              ? getI18nDirection()
              : nativeStyleCtx.cascade.direction,
          focusWithin: focusWithinCount > 0,
          isRoot: parentCtx.parentId === null,
          snapped: snappedBoth,
          snappedX,
          snappedY,
        })
      : 0;
  const states = coreStates | extendedStates;

  // Merged custom-property cascade: the same merged Map drives buildResolveEnv
  // (own var() resolution + conditional bucket resolvers) AND descendant
  // publishing. Memoized on its two sound inputs (inherited cascade + own
  // custom properties, the latter carried on the content-addressed compiled
  // output), so a stable-input render avoids a Map allocation and a spurious
  // cascade-identity change that would re-render descendants.
  const ownCustomProps = compiled.customProperties;
  let renderCascade: NativeCascadeValues;
  const cachedCascade = mergedCascadeCacheRef.current;
  if (
    cachedCascade !== null &&
    cachedCascade.inherited === nativeStyleCtx.cascade &&
    cachedCascade.own === ownCustomProps
  ) {
    renderCascade = cachedCascade.merged;
  } else {
    renderCascade = mergeCustomPropertiesIntoCascade(nativeStyleCtx.cascade, ownCustomProps);
    mergedCascadeCacheRef.current = {
      inherited: nativeStyleCtx.cascade,
      own: ownCustomProps,
      merged: renderCascade,
    };
  }

  // Reuse the prior ResolveEnv when every input it is built from is
  // reference-stable, so the adapter's env-keyed resolver caches keep hitting on
  // renders that reach the component body with unchanged inputs (an animation
  // tick, for example). Keyed on the real inputs, never on props as a proxy.
  const parentCustomProps = nativeStyleCtx.cascade.customProperties ?? null;
  const importantColorResolver = findColorResolver(compiled.importantResolvers);
  const importantStaticColor =
    typeof compiled.important?.color === 'string' ? compiled.important.color : undefined;
  const ownStaticColor =
    importantStaticColor !== undefined
      ? importantStaticColor
      : typeof effectiveBase.color === 'string'
        ? effectiveBase.color
        : undefined;
  const ownColorResolver =
    importantColorResolver !== undefined
      ? importantColorResolver
      : importantStaticColor !== undefined
        ? undefined
        : findColorResolver(compiled.resolvers);
  const ownColorScheme = compiled.colorScheme;
  const resolveCascade = withColorScheme(renderCascade, ownColorScheme);
  const positionAnchor = compiled.positionAnchor;
  // The theme attrs left in context: the one compile read, so text and object values agree.
  const resolveTheme = context.theme;
  let resolveEnv: ResolveEnv;
  const cachedResolveEnv = resolveEnvCacheRef.current;
  if (
    cachedResolveEnv !== null &&
    cachedResolveEnv.env === env &&
    cachedResolveEnv.containerCtx === containerCtx &&
    cachedResolveEnv.theme === resolveTheme &&
    cachedResolveEnv.renderCascade === resolveCascade &&
    cachedResolveEnv.parentCtx === parentCtx &&
    cachedResolveEnv.props === ownProps &&
    cachedResolveEnv.positionAnchor === positionAnchor &&
    cachedResolveEnv.safeAreaInsets === safeAreaInsets &&
    cachedResolveEnv.keyboardInsets === keyboardInsets &&
    cachedResolveEnv.parentCustomProperties === parentCustomProps &&
    cachedResolveEnv.anchorVersion === anchorVersion &&
    cachedResolveEnv.ownColor === ownStaticColor &&
    ownColorResolver === undefined
  ) {
    resolveEnv = cachedResolveEnv.resolveEnv;
  } else {
    resolveEnv = buildResolveEnv(
      env,
      containerCtx,
      resolveTheme,
      resolveCascade,
      parentCtx,
      props as Record<string, unknown>,
      safeAreaInsets,
      positionAnchor,
      {
        color: ownStaticColor,
        colorScheme: ownColorScheme,
        keyboardInsets,
        parentColor: nativeStyleCtx.cascade.color,
        parentCustomProperties: parentCustomProps,
      }
    );
    if (ownColorResolver !== undefined) {
      const resolvedOwnColor = ownColorResolver(resolveEnv);
      if (typeof resolvedOwnColor === 'string' && resolvedOwnColor !== resolveEnv.color) {
        resolveEnv = { ...resolveEnv, color: resolvedOwnColor };
      }
    }
    resolveEnvCacheRef.current = {
      anchorVersion,
      containerCtx,
      env,
      keyboardInsets,
      ownColor: ownStaticColor,
      parentCtx,
      parentCustomProperties: parentCustomProps,
      positionAnchor,
      props: ownProps,
      renderCascade: resolveCascade,
      resolveEnv,
      safeAreaInsets,
      theme: resolveTheme,
    };
  }
  let varImportant: Dict<unknown> | undefined;
  if (compiled.varDeferred !== undefined) {
    const varOut = applyVarDeferred(
      compiled.varDeferred,
      resolveCascade.customProperties ?? null,
      compiled.customProperties ?? null,
      resolveEnv
    );
    if (varOut.normal !== null) {
      if (effectiveBase === compiled.base) {
        effectiveBase = { ...compiled.base, ...varOut.normal };
      } else {
        Object.assign(effectiveBase, varOut.normal);
      }
      if (typeof varOut.normal.color === 'string') {
        resolveEnv = { ...resolveEnv, color: varOut.normal.color };
      }
    }
    if (varOut.important !== null) varImportant = varOut.important;
  }
  const baseOverride = effectiveBase !== compiled.base ? effectiveBase : undefined;
  const whenOut =
    compiled.whenChains !== undefined ? evalWhenChains(compiled.whenChains, resolveEnv) : null;
  const mergedSpecialCases =
    compiled.nonPseudoEntries.length > 0 ||
    compiled.pseudoEntries.length > 0 ||
    (whenOut !== null && whenOut.specialCases !== undefined)
      ? collectConditionalSpecialCases(
          compiled.specialCases,
          compiled.nonPseudoEntries,
          compiled.pseudoEntries,
          states,
          env,
          containerCtx,
          props as Record<string, unknown>,
          resolveEnv,
          parentCtx,
          whenOut !== null ? whenOut.specialCases : undefined
        )
      : compiled.specialCases;
  // A var() with `!important` is known only after substitution, so the compile-time
  // gate cannot see it; the overlay is built by assembleFinalStyle alone.
  const composedStyleBase =
    varImportant !== undefined || hasResponsiveOutput(compiled)
      ? assembleFinalStyle(
          compiled,
          env,
          containerCtx,
          resolveTheme,
          context.style,
          // Generic Props can't structurally satisfy `Record<string, unknown>`
          // (TS lacks unsealed-object covariance); normalize at the boundary.
          props as Record<string, unknown>,
          {
            baseOverride,
            cascade: resolveCascade,
            color: resolveEnv.color,
            inertStateTarget: compiled.hasPseudo && dropsFunctionStyle(host) ? host : undefined,
            insets: safeAreaInsets,
            keyboardInsets,
            parentColor: nativeStyleCtx.cascade.color,
            parentCtx,
            parentCustomProperties: parentCustomProps,
            resolveEnv,
            states,
            varImportant,
            whenImportant: whenOut !== null ? whenOut.importantStyles : undefined,
            whenStyles: whenOut !== null ? whenOut.styles : undefined,
          }
        )
      : composeBase(effectiveBase, context.style);
  let composedStyle = composedStyleBase;
  // Grid item sizing: a direct child of a `display: grid` container reads the
  // published grid entry and applies a computed width. The owner check
  // (`parentId === grid.ownerId`) enforces the spec's direct-children rule;
  // grandchildren do not become grid items. contentWidth changes flow through
  // `nativeStyleCtx` identity, so the width recomputes on re-layout.
  const grid = renderCascade.grid;
  if (grid !== undefined && parentCtx.parentId === grid.ownerId) {
    const itemIndex =
      compiled.gridColumnStart !== undefined
        ? compiled.gridColumnStart - 1
        : parentCtx.siblingIndex >= 0
          ? parentCtx.siblingIndex
          : 0;
    const span =
      compiled.gridSpan !== undefined
        ? compiled.gridSpan
        : compiled.gridColumnStart !== undefined &&
            compiled.gridColumnEnd !== undefined &&
            compiled.gridColumnEnd > compiled.gridColumnStart
          ? compiled.gridColumnEnd - compiled.gridColumnStart
          : 1;
    composedStyle = appendStyle(composedStyle, {
      width: computeGridItemWidth(grid, span, itemIndex),
    });
  }

  const userProps = props as Props & {
    onAnimationEnd?: AnimatedStyleInput['onAnimationEnd'];
    onTransitionEnd?: AnimatedStyleInput['onTransitionEnd'];
  };
  // View progress subjects capture their layout before the adapter runs
  // so the timeline can place them within the scroller; the composed
  // onLayout lands on the element props below. Hook order is
  // unconditional inside.
  const isViewSubject = animationsUseViewTimeline(compiled.animations);
  const [viewSubjectLayout, withViewSubjectLayout] = useViewTimelineSubject(isViewSubject);
  const sticky = useStickyPosition(compiled.sticky === true, compiled.stickyTop);
  let animOut: AnimatedStyleOutput;
  if (scanned.usesAnimations === true) {
    if (getAnimationAdapter() === undefined) ensureFeatureLoaded('animations');
    const animationAdapter = getAnimationAdapter() ?? NOOP_ADAPTER;
    const animInput: AnimatedStyleInput = {
      compiled,
      resolved: composedStyle,
      target: elementToBeCreated,
      env: resolveEnv,
    };
    if (isViewSubject) animInput.viewSubject = viewSubjectLayout;
    if (userProps.onAnimationEnd !== undefined) animInput.onAnimationEnd = userProps.onAnimationEnd;
    if (userProps.onTransitionEnd !== undefined)
      animInput.onTransitionEnd = userProps.onTransitionEnd;
    // biome-ignore lint/correctness/useHookAtTopLevel: scanned.usesAnimations is fixed at component construction from static rule text
    animOut = animationAdapter.useAnimatedStyle(animInput);
  } else {
    if (
      __DEV__ &&
      (compiled.animations !== undefined ||
        compiled.transitions !== undefined ||
        compiled.startingStyle !== undefined)
    ) {
      warnOnce(
        'native-dynamic-animation-declaration',
        'an `animation`, `transition`, or `@starting-style` declaration was produced dynamically on a component whose static template did not declare one. Declare the animation or transition property statically in the styled template so React hook order stays stable across renders.',
        forwardedComponent.displayName ?? 'StyledNativeComponent'
      );
    }
    animOut = {
      elementType: elementToBeCreated,
      style: composedStyle,
    };
  }

  // Sticky elements append the crossover fade-out and need an
  // Animated-capable host to consume the UI-thread opacity node. The
  // pre-fade style is what the overlay twin replicates.
  let renderStyle = animOut.style;
  let renderType = animOut.elementType;
  const stickyTwinStyle = animOut.style;
  if (sticky.layer !== null) {
    renderStyle = appendStyle(renderStyle, sticky.layer);
    renderType = getAnimatedComponentCached(renderType) ?? renderType;
  }

  // Publish this component's identity to descendants so Tier 2
  // combinator selectors (`${Foo} &`, `${Foo} > &`) can match. Index
  // child sibling position BEFORE the polyfills (which add blend layers
  // among the children) and before layering any cascade / container /
  // isolate-3d Provider wrap, otherwise the positions would count the
  // layers or land on the wrapper rather than the host's user JSX.
  const publishedValueBase = buildPublishedParentValue(
    publishCache,
    parentCtx,
    forwardedComponent.styledComponentId,
    animOut.elementType
  );
  const activeFocusCallback =
    (compiled.pseudoReads & PSEUDO_BIT.focusWithin) !== 0 ? notifyFocusWithin : focusParentCallback;
  const publishedValue =
    activeFocusCallback !== undefined
      ? { ...publishedValueBase, onDescendantFocusChange: activeFocusCallback }
      : publishedValueBase;
  // Skip the walk when the compile-time scan found no cascade key and no
  // `style` (the caller's or attrs') could supply one.
  const publishGate = compiled.publishesCascade || context.style != null;
  const isTextHost = isTextTarget(host, leafTarget);
  const inheritedTextLayer = isTextHost ? buildInheritedTextLayer(resolveCascade) : null;
  const hostStyle = isTextHost
    ? inheritedTextLayer !== null
      ? prependStyle(inheritedTextLayer, renderStyle)
      : renderStyle
    : publishGate
      ? stripTextOnlyKeys(renderStyle)
      : renderStyle;
  const finalizedProps = finalizeElementProps(
    forwardedProps,
    renderType,
    host,
    hostStyle,
    forwardedComponent,
    { forwardedRef, specialCases: mergedSpecialCases }
  );
  const indexedProps = withIndexedChildren(
    finalizedProps,
    indexStyledChildren(publishCache, finalizedProps.children as React.ReactNode, publishedValue)
  );
  const withPseudos = withPseudoElementChildren(
    indexedProps,
    compiled,
    props as Record<string, unknown>,
    host,
    resolveEnv
  );
  const elementProps = applyPolyfillsWithLayerSlot(
    publishCache,
    compiled,
    wrapDescendantFocusHandlers(withPseudos, activeFocusCallback),
    host
  );

  // `field-sizing: content` dev guard. The polyfill lifts `multiline:
  // true` via SPECIAL_CASE_PROPS, and RN's Yoga measure callback for a
  // multiline TextInput grows the view to its text size on its own. If
  // the user passed `multiline={false}`, the lift is voided and the
  // input renders single-line; warn so the missing autosize is
  // visible.
  if (__DEV__ && compiled.fieldSizing === 'content' && elementProps.multiline === false) {
    warnOnce(
      'native-field-sizing-needs-multiline',
      '`field-sizing: content` requires `multiline={true}` so React Native renders the input as a multiline TextInput that can grow with its content. The component received `multiline={false}` and will render at a fixed single-line height instead. Drop the explicit `multiline` prop or remove the `field-sizing: content` declaration.'
    );
  }

  const containerName = resolveContainerName(
    compiled.containerInfo,
    forwardedComponent.styledComponentId
  );
  const walkStyle = cascadeWalkStyle(publishGate, composedStyle, host);
  const publishedBase =
    walkStyle === null ? resolveCascade : publishCascade(publishCache, resolveCascade, walkStyle);
  const published = withColorScheme(publishedBase, ownColorScheme);
  const ownValue = contextValueFor(publishCache, nativeStyleCtx, published);

  let effectiveProps = elementProps;

  // Scroll progress timelines: styled scroll containers publish their
  // offset/extent so descendants' `animation-timeline: scroll()` /
  // named references resolve. Hook order is unconditional inside.
  const isScroller = isScrollableTargetName(leafName(leafTarget));
  const [scrollProps, wrapScrollTimeline, timelineEntry] = useScrollTimelinePublisher(
    isScroller || compiled.scrollTimeline !== undefined,
    compiled.scrollTimeline,
    effectiveProps
  );
  effectiveProps = useScrollerSnapProps(
    isScroller,
    compiled,
    compiled.snapTarget,
    timelineEntry,
    scrollProps,
    resolveSnapChildId(props, instanceId)
  );
  effectiveProps = useViewTimelineRegistration(compiled.viewTimeline, effectiveProps);
  // anchor-name publishers report their parent-relative rect for
  // anchor() / anchor-size() consumers.
  effectiveProps = useAnchorNamePublisher(compiled.anchorName, effectiveProps);
  effectiveProps = withViewSubjectLayout(effectiveProps);
  effectiveProps = sticky.compose(effectiveProps);
  // After every props-composing hook, so none sees the wrapped children.
  if (host === PRESSABLE_TARGET) {
    effectiveProps = withStateCascade(
      effectiveProps,
      publishCache,
      pressableStateStyle(publishGate, composedStyle)
    );
  }
  sticky.register(renderType, effectiveProps, stickyTwinStyle, ownValue);

  let inner: React.ReactElement;
  if (compiled.gridInfo !== undefined) {
    // `display: grid` container: measure the content-box width and
    // publish a grid entry so direct children size themselves. The
    // gutters come from the resolved base (`gap` shorthand or split
    // `rowGap` / `columnGap`).
    const gutters = readGridGutters(composedStyle);
    inner = createElement(GridPublisher, {
      cascade: published,
      columnGap: gutters.columnGap,
      columns: compiled.gridInfo.columns,
      containerName,
      elementProps: effectiveProps,
      elementType: renderType,
      ownerId: forwardedComponent.styledComponentId,
      parent: nativeStyleCtx,
      rowGap: gutters.rowGap,
      rows: compiled.gridInfo.rows,
      template: compiled.gridInfo.template,
    });
  } else if (containerName !== undefined) {
    inner = createElement(ContainerPublisher, {
      cascade: published,
      elementProps: effectiveProps,
      elementType: renderType,
      name: containerName,
      parent: nativeStyleCtx,
    });
  } else {
    inner = createElement(renderType, effectiveProps);
    if (animOut.isolate3d) {
      inner = createElement(get3dIsolationView(), { collapsable: false }, inner);
    }
    // An idle Provider passes the parent's own value, so consumers never re-render for it
    // and the tree keeps its shape when a published value appears or leaves.
    inner = createElement(NativeStyleContext.Provider, { value: ownValue }, inner);
  }

  inner = wrapScrollTimeline(inner);
  inner = createElement(ParentContext.Provider, { value: publishedValue }, inner);

  if (compiled.fixed === true) {
    if (fixedPortalHost !== null) {
      inner = createElement(FixedPortal, null, inner);
    } else if (__DEV__) {
      warnOnce(
        'native-position-fixed-no-portal-host',
        '`position: fixed` requires a mounted `<FixedPortalHost>` ancestor on React Native so the element can render in an overlay above the scrolling tree. Wrap your app root in `<FixedPortalHost>`.',
        forwardedComponent.styledComponentId
      );
    }
  }

  return inner;
}

/** Prepended below the composed style: anything in props.style beats
 *  ScrollView's base `flexGrow: 1` regardless of position, and sitting
 *  first keeps a runtime `style={{ flexGrow: 1 }}` (and any authored
 *  declaration) above this library default. Authored flex factors also
 *  suppress the pin at compile time (see `scrollerFlexPin`). */
const SCROLLER_FLEX_PIN = Object.freeze({ flexGrow: 0 });

/**
 * Web-parity defaults for styled scrollers. User-supplied props and
 * authored flex declarations always win.
 *
 * - `nestedScrollEnabled: true`: browsers nest scrolling natively, while
 *   Android's ScrollView requires the opt-in before an inner scroller may
 *   claim a gesture from a scrollable ancestor. Inert on iOS.
 * - `pinGrow` (compiled `scrollerFlexPin`): an authored width/height
 *   holds instead of stretching with RN ScrollView's `flexGrow: 1` base.
 *   The companion `flexShrink: 0` lives in the styled scroller baseline
 *   in `native/index.ts` instead: as authored CSS it participates in the
 *   cascade, so `flex-shrink` declarations override it anywhere
 *   (including inside @media buckets the compile-time pin scan can't
 *   see).
 */
function withScrollerDefaults(
  isScroller: boolean,
  pinGrow: boolean,
  elementProps: Dict<unknown>
): Dict<unknown> {
  if (!isScroller) return elementProps;
  const needsNested = elementProps.nestedScrollEnabled === undefined;
  if (!needsNested && !pinGrow) return elementProps;
  const out = { ...elementProps };
  if (needsNested) out.nestedScrollEnabled = true;
  if (pinGrow) out.style = [SCROLLER_FLEX_PIN, elementProps.style];
  return out;
}

/**
 * Scroller ergonomics + CSS scroll snap wiring, shared by both render
 * paths. Hook order is unconditional; the gates only shape the props.
 * The settle corrector activates only for the `scroll-snap-type: *
 * mandatory` lift (`pagingEnabled` enters `specialCases` from that lift
 * alone): proximity and bare user-supplied snap props carry no CSS
 * must-rest contract, so correcting them would be an overreach.
 */
function useScrollerSnapProps(
  isScroller: boolean,
  compiled: NativeStyles,
  snapTarget: { align: string; stop: boolean } | undefined,
  timelineEntry: ScrollTimelineEntry | null,
  elementProps: Dict<unknown>,
  childId?: string
): Dict<unknown> {
  let out = withScrollerDefaults(isScroller, compiled.scrollerFlexPin === true, elementProps);
  // A scroller only snaps if it declared `scroll-snap-type` itself.
  // The initial `scroll-snap-type: none` makes the element a
  // non-snapping container, and `scroll-snap-align` on a descendant
  // has no effect there. Both strictnesses lift a prop the polyfill
  // emits only for this property, so their presence is the declaration:
  // `mandatory` gives pagingEnabled, `proximity` gives snapToAlignment.
  // Gating on `isScroller` alone made any styled ScrollView snap as soon
  // as some child declared scroll-snap-align, which is wrong whenever
  // two scrollers share a card component and only one opts in.
  const snapTypeDeclared =
    compiled.specialCases !== undefined &&
    (compiled.specialCases.pagingEnabled === true ||
      compiled.specialCases.snapToAlignment !== undefined);
  const fullSnapTarget =
    snapTarget !== undefined
      ? {
          align: snapTarget.align,
          ...(childId !== undefined ? { childId } : undefined),
          ...(compiled.scrollMargin !== undefined ? { margin: compiled.scrollMargin } : undefined),
          stop: snapTarget.stop,
        }
      : undefined;
  out = useSnapTargetRegistration(fullSnapTarget, out);
  out = useSnapOffsets(isScroller && snapTypeDeclared, timelineEntry, out, compiled.scrollPadding);
  return useSnapSettle(
    isScroller &&
      compiled.specialCases !== undefined &&
      compiled.specialCases.pagingEnabled === true,
    timelineEntry,
    out
  );
}

/** The slice of React Native's `onLayout` event these publishers read. */
type LayoutEvent = { nativeEvent: { layout: { width: number; height: number } } };

interface ContainerPublisherProps {
  /** The cascade this component publishes: `parent.cascade` when it sets no
   *  font-size / line-height / direction of its own. Identity-stable across
   *  renders with equal values, so the published value is too. */
  cascade: NativeCascadeValues;
  elementProps: Dict<unknown>;
  elementType: NativeTarget;
  name: string;
  /** Inherited NativeStyle from the nearest ancestor publisher; only
   *  `container.named` / `container.nearest` get rewritten with this
   *  publisher's entry. */
  parent: NativeStyleContextValue;
}

/**
 * Sum the explicit horizontal and vertical insets (padding + border) on
 * a styled-components-emitted RN style. Walks arrays of style objects
 * and respects RN's longhand-overrides-shorthand rule (`paddingLeft`
 * beats `paddingHorizontal` beats `padding`; logical `paddingStart` /
 * `paddingEnd` map to left / right since Yoga's only writing mode is
 * horizontal-tb LTR-equivalent).
 *
 * Used by `ContainerPublisher` to convert RN's border-box `onLayout`
 * width into the content-box width that CSS `%` and `cq*` units
 * resolve against.
 */
function getContentBoxInsets(
  style: unknown,
  snapRatio = 0
): { horizontal: number; vertical: number } {
  const m: Dict<unknown> = {};
  mergeStyle(style, m);
  const pa = m.padding;
  const ph = m.paddingHorizontal;
  const pv = m.paddingVertical;
  const pl = m.paddingLeft ?? m.paddingStart ?? ph ?? pa;
  const pr = m.paddingRight ?? m.paddingEnd ?? ph ?? pa;
  const pt = m.paddingTop ?? pv ?? pa;
  const pb = m.paddingBottom ?? pv ?? pa;
  const ba = m.borderWidth;
  const bl = m.borderLeftWidth ?? m.borderStartWidth ?? ba;
  const br = m.borderRightWidth ?? m.borderEndWidth ?? ba;
  const bt = m.borderTopWidth ?? ba;
  const bb = m.borderBottomWidth ?? ba;
  const edge = (v: unknown): number => {
    const n = numOrZero(v);
    return n > 0 && snapRatio > 0 ? Math.ceil(n * snapRatio) / snapRatio : n;
  };
  return {
    horizontal: edge(pl) + edge(pr) + edge(bl) + edge(br),
    vertical: edge(pt) + edge(pb) + edge(bt) + edge(bb),
  };
}

function mergeStyle(style: unknown, out: Dict<unknown>): void {
  if (style == null) return;
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) mergeStyle(style[i], out);
    return;
  }
  if (typeof style !== 'object') return;
  const source = style as Dict<unknown>;
  for (const k in source) out[k] = source[k];
}

/**
 * Compute the width of a grid item from the published grid entry.
 *
 * Each `1fr` column's share of the container's content-box is the
 * leftover space (content width minus the gutters between columns)
 * divided by the column count (each track's share is
 * `<flex> * leftover / sum-of-flex-factors`, here `1 * leftover / N`). A
 * span of S items is S column widths plus the (S-1) interior gutters it
 * bridges.
 *
 * Before the container's first layout (`contentWidth === 0`), fall back
 * to a percentage so the item still occupies its share of the row; the
 * pixel form takes over once the measured width arrives.
 */
type RuntimeGridEntry = NonNullable<NativeCascadeValues['grid']> & {
  rows?: number[];
  template?: GridTemplate;
};

function computeGridItemWidth(
  grid: RuntimeGridEntry,
  span: number,
  itemIndex = 0
): number | string {
  const ratio = getRN().PixelRatio?.get?.() ?? 1;
  const effectiveGap = ratio > 0 ? Math.ceil(grid.columnGap * ratio) / ratio : grid.columnGap;
  const columns = grid.columns;
  if (grid.template !== undefined && grid.contentWidth > 0) {
    const gridPack = getGridPack();
    if (gridPack !== undefined) {
      const raw = gridPack.computeGridItemWidth(
        grid.template,
        grid.contentWidth,
        effectiveGap,
        itemIndex,
        span
      );
      return ratio > 0 ? Math.floor(raw * ratio) / ratio : raw;
    }
  }
  const s = columns > 0 && span > columns ? columns : span;
  if (grid.contentWidth > 0 && columns > 0) {
    const single = (grid.contentWidth - (columns - 1) * effectiveGap) / columns;
    const width = single * s + (s - 1) * effectiveGap;
    return ratio > 0 ? Math.floor(width * ratio) / ratio : Math.floor(width * 100) / 100;
  }
  return columns > 0 ? `${(100 * s) / columns}%` : '100%';
}

/**
 * True when any compiled animation descriptor binds to a view progress
 * timeline. Gates the subject-layout hook's work; the descriptor list is
 * compile-time data, so the answer is stable per compiled style.
 */
function animationsUseViewTimeline(animations: NativeStyles['animations'] | undefined): boolean {
  if (animations === undefined) return false;
  for (let i = 0; i < animations.length; i++) {
    const tl = animations[i].timeline;
    if (tl !== undefined && (tl.kind === 'view' || tl.kind === 'named')) return true;
  }
  return false;
}

function numOrZero(v: unknown): number {
  return typeof v === 'number' ? v : 0;
}

/**
 * Mounted only for styled components that publish themselves as a
 * container (CSS `container-type` declaration present). Owns the
 * layout-tracking state and provides the updated `ContainerContext`
 * value to descendants. Pulled out of the main render path so the four
 * extra hook slots only fire when the feature is actually used.
 */
function ContainerPublisher({
  cascade,
  elementProps,
  elementType,
  name,
  parent,
}: ContainerPublisherProps): React.ReactElement {
  const [entry, setEntry] = React.useState<ContainerEntry | null>(null);
  const lastRef = React.useRef<ContainerEntry | null>(null);

  // The published width/height drives both `cq*` units and the calc(%)
  // polyfill for descendants. Per spec, child %s and cq-units resolve
  // against the container's CONTENT-box, but RN's `onLayout.width` is
  // the border-box (includes padding + border). Stash the latest style
  // in a ref so the layout handler can subtract horizontal/vertical
  // insets without re-creating the handler each render.
  const styleRef = React.useRef<unknown>(elementProps.style);
  styleRef.current = elementProps.style;

  const onLayout = React.useMemo(
    () => (e: LayoutEvent) => {
      const { width, height } = e.nativeEvent.layout;
      const insets = getContentBoxInsets(styleRef.current);
      // Floor to the device pixel grid Yoga snaps to internally.
      // Without this, fractional dp widths (Android densities like
      // 2.625) make descendant `%` resolve to a width Yoga's snapped
      // slot can't fit, which trips flex-wrap even though the spec
      // math is exact.
      const ratio = getRN().PixelRatio?.get?.() ?? 1;
      const snap = (v: number) => (ratio > 1 ? Math.floor(v * ratio) / ratio : v);
      const w = width > insets.horizontal ? snap(width - insets.horizontal) : 0;
      const h = height > insets.vertical ? snap(height - insets.vertical) : 0;
      const last = lastRef.current;
      if (last && last.width === w && last.height === h && last.name === name) return;
      const next: ContainerEntry = { name, width: w, height: h };
      lastRef.current = next;
      setEntry(next);
    },
    [name]
  );

  const value = React.useMemo<NativeStyleContextValue>(() => {
    // Pre-measurement we publish a width=0 "pending" entry so the
    // calc(%) resolver can distinguish "no container ancestor"
    // (top-level; fall back to viewport) from "ancestor pending
    // measurement" (defer one frame). Inheriting `parent` here
    // over-sized descendants and Android Yoga didn't always reflow
    // on the second render.
    const parentContainer = parent.container;
    let container: ContainerContextValue;
    if (!entry) {
      const pending: ContainerEntry = { name, width: 0, height: 0 };
      const named = name
        ? Object.freeze({ ...parentContainer.named, [name]: pending })
        : parentContainer.named;
      container = { nearest: pending, named };
    } else {
      const named = Object.freeze({ ...parentContainer.named, [name]: entry });
      container = { nearest: entry, named };
    }
    return { container, cascade };
  }, [entry, name, parent, cascade]);

  const existingOnLayout = elementProps.onLayout;
  const composedOnLayout = React.useMemo(
    () =>
      isFunction(existingOnLayout)
        ? (e: LayoutEvent) => {
            onLayout(e);
            existingOnLayout(e);
          }
        : onLayout,
    [onLayout, existingOnLayout]
  );
  // Spread into a fresh object rather than mutating `elementProps`: keep the
  // composed handler off the source bag so it is never read back as
  // `existingOnLayout` and wrapped a second time.
  const finalProps = { ...elementProps, onLayout: composedOnLayout };

  return createElement(
    NativeStyleContext.Provider,
    { value },
    createElement(elementType, finalProps)
  );
}

interface GridPublisherProps {
  /** The cascade this component publishes (`parent.cascade` when it sets no
   *  font-size / line-height / direction of its own), with this publisher's
   *  grid entry added. Identity-stable across renders with equal values. */
  cascade: NativeCascadeValues;
  columnGap: number;
  columns: number;
  /** Set when the grid container also declares `container-type`: the
   *  element is a query container regardless of display type, so the
   *  grid role must publish the container box too instead of eating it. */
  containerName: string | undefined;
  elementProps: Dict<unknown>;
  elementType: NativeTarget;
  ownerId: string;
  /** Inherited NativeStyle; the container state passes through. */
  parent: NativeStyleContextValue;
  rowGap: number;
  rows?: number[] | undefined;
  template?: GridTemplate | undefined;
}

/**
 * Read the column / row gutters off a resolved grid-container style. The
 * `gap` shorthand stays as a single `gap` key for equal gutters; the
 * two-value form is split into `rowGap` / `columnGap` by the gap handler.
 * Longhand `column-gap` / `row-gap` win over the shorthand.
 */
function readGridGutters(style: unknown): { columnGap: number; rowGap: number } {
  const m: Dict<unknown> = {};
  mergeStyle(style, m);
  const gap = numOrZero(m.gap);
  return {
    columnGap: numOrZero(m.columnGap ?? gap),
    rowGap: numOrZero(m.rowGap ?? gap),
  };
}

const EMPTY_BOX = { width: 0, height: 0 };

/**
 * Mounted only for `display: grid` containers. Mirrors
 * `ContainerPublisher`: measures the content-box width via a composed
 * onLayout and publishes the grid entry through `NativeStyleContext` so
 * direct children compute their widths. The container query state and
 * the rest of the cascade pass through unchanged.
 */
function GridPublisher({
  cascade: publishedCascade,
  columnGap,
  columns,
  containerName,
  elementProps,
  elementType,
  ownerId,
  parent,
  rowGap,
  rows,
  template,
}: GridPublisherProps): React.ReactElement {
  const [contentBox, setContentBox] = React.useState<{ width: number; height: number }>(EMPTY_BOX);
  const lastRef = React.useRef(EMPTY_BOX);

  const styleRef = React.useRef<unknown>(elementProps.style);
  styleRef.current = elementProps.style;

  const onLayout = React.useMemo(
    () => (e: LayoutEvent) => {
      const { width, height } = e.nativeEvent.layout;
      // Floor to the device pixel grid Yoga snaps to internally so child
      // widths summed back up never exceed the snapped container slot
      // (which would trip an extra flex-wrap line).
      const ratio = getRN().PixelRatio?.get?.() ?? 1;
      const insets = getContentBoxInsets(styleRef.current, ratio);
      const snap = (v: number) => (ratio > 0 ? Math.floor(v * ratio) / ratio : v);
      const w = width > insets.horizontal ? snap(width - insets.horizontal) : 0;
      const h = height > insets.vertical ? snap(height - insets.vertical) : 0;
      const last = lastRef.current;
      if (last.width === w && last.height === h) return;
      const next = { width: w, height: h };
      lastRef.current = next;
      setContentBox(next);
    },
    []
  );

  const value = React.useMemo<NativeStyleContextValue>(() => {
    const gridEntry: RuntimeGridEntry = {
      columnGap,
      columns,
      contentWidth: contentBox.width,
      ownerId,
      rowGap,
    };
    if (rows !== undefined) gridEntry.rows = rows;
    if (template !== undefined) gridEntry.template = template;
    const cascade: NativeCascadeValues = {
      ...publishedCascade,
      grid: gridEntry,
    };
    // A `container-type` declaration on the grid container makes it a
    // query container too; publish its box the same way ContainerPublisher
    // does (width-0 "pending" entry pre-measurement, see that component
    // for the rationale).
    let container = parent.container;
    if (containerName !== undefined) {
      const entry: ContainerEntry = {
        name: containerName,
        width: contentBox.width,
        height: contentBox.height,
      };
      const named = Object.freeze({ ...parent.container.named, [containerName]: entry });
      container = { nearest: entry, named };
    }
    return { container, cascade };
  }, [
    parent,
    publishedCascade,
    ownerId,
    columns,
    columnGap,
    rowGap,
    rows,
    template,
    contentBox,
    containerName,
  ]);

  const existingOnLayout = elementProps.onLayout;
  const composedOnLayout = React.useMemo(
    () =>
      isFunction(existingOnLayout)
        ? (e: LayoutEvent) => {
            onLayout(e);
            existingOnLayout(e);
          }
        : onLayout,
    [onLayout, existingOnLayout]
  );
  const finalProps = { ...elementProps, onLayout: composedOnLayout };

  return createElement(
    NativeStyleContext.Provider,
    { value },
    createElement(elementType, finalProps)
  );
}

/** Optional inputs of `assembleFinalStyle`; an omitted key takes the default of its destructure. */
interface AssembleFinalStyleOptions {
  /** Post-attrs base (clone with pops applied); the compiled base when absent. */
  baseOverride?: Dict<unknown> | undefined;
  cascade?: NativeCascadeValues | undefined;
  color?: string | undefined;
  /** Host name that drops function styles; absent keeps the function form. */
  inertStateTarget?: string | undefined;
  insets?: SafeAreaInsets | undefined;
  keyboardInsets?: KeyboardInsets | undefined;
  parentColor?: string | undefined;
  parentCtx?: ParentContextValue | undefined;
  parentCustomProperties?: ReadonlyMap<string, string> | null | undefined;
  /** Prebuilt env for the render; built from the other inputs when omitted. */
  resolveEnv?: ResolveEnv | undefined;
  /** The element-state `PSEUDO_BIT` bits the target's props put it in; 0 when no rule reads one. */
  states?: number | undefined;
  varImportant?: Dict<unknown> | undefined;
  whenImportant?: object[] | undefined;
  whenStyles?: object[] | undefined;
}

const NO_ASSEMBLE_OPTIONS: AssembleFinalStyleOptions = {};

/**
 * Assemble the final `style` value passed to the underlying RN element.
 * A pure function of its inputs, so the render path can call it on every
 * render (it runs whenever the component body reaches it) and rely on the
 * content-addressed compile cache and value-keyed resolvers to keep repeat
 * work cheap, rather than gating the call behind a render cache.
 */
export function assembleFinalStyle(
  compiled: NativeStyles,
  env: MediaQueryEnv,
  containerCtx: ContainerContextValue,
  theme: ResolveEnv['theme'],
  userStyle: unknown,
  props: Record<string, unknown>,
  {
    baseOverride,
    cascade = DEFAULT_CASCADE,
    color,
    inertStateTarget,
    insets = EMPTY_SAFE_AREA_INSETS,
    keyboardInsets,
    parentColor,
    parentCtx = DEFAULT_PARENT_CONTEXT,
    parentCustomProperties,
    resolveEnv: resolveEnvOpt,
    states = 0,
    varImportant,
    whenImportant,
    whenStyles,
  }: AssembleFinalStyleOptions = NO_ASSEMBLE_OPTIONS
): object {
  const nonPseudoEntries = compiled.nonPseudoEntries;
  const pseudoEntries = compiled.pseudoEntries;
  const hasConditional = nonPseudoEntries.length > 0;
  const hasPseudoState = compiled.hasPseudo;
  const resolveEnv =
    resolveEnvOpt !== undefined
      ? resolveEnvOpt
      : buildResolveEnv(
          env,
          containerCtx,
          theme,
          cascade,
          parentCtx,
          props,
          insets,
          compiled.positionAnchor,
          {
            color,
            colorScheme: compiled.colorScheme,
            keyboardInsets,
            parentColor,
            parentCustomProperties,
          }
        );

  const activeMatched: MatchedLayers = hasConditional
    ? matchConditionals(nonPseudoEntries, env, containerCtx, props, resolveEnv, parentCtx)
    : EMPTY_MATCHED;
  const activeConditional =
    whenStyles !== undefined && whenStyles.length > 0
      ? activeMatched.normal.length > 0
        ? activeMatched.normal.concat(whenStyles)
        : whenStyles
      : activeMatched.normal;

  // Use post-attrs `effectiveBase` (clone with pops applied) when supplied;
  // otherwise the canonical compiled base.
  const sourceBase = baseOverride !== undefined ? baseOverride : compiled.base;
  const base = compiled.resolvers
    ? applyResolvers(sourceBase, compiled.resolvers, resolveEnv)
    : sourceBase;

  // Build the unconditional important overlay once (base + resolvers +
  // var-deferred important). Matched bucket importants are appended per
  // state callback firing so they reflect the current state's hits.
  // Skip the call entirely for components that ship no important at
  // all — the function would just allocate a frame and return null.
  const baseImportantLayer =
    compiled.important !== undefined ||
    compiled.importantResolvers !== undefined ||
    varImportant !== undefined
      ? buildBaseImportantLayer(compiled, resolveEnv, varImportant)
      : null;

  if (hasPseudoState) {
    const preStateStyles: object[] =
      activeConditional.length > 0 ? [base as object].concat(activeConditional) : [base as object];
    const stateStyle = (state: InteractionState | undefined) => {
      const styles: unknown[] = preStateStyles.slice();
      const matched = pseudoStylesForState(
        pseudoEntries,
        state || EMPTY_OBJECT,
        states,
        env,
        containerCtx,
        props,
        resolveEnv,
        parentCtx
      );
      for (let i = 0; i < matched.normal.length; i++) styles.push(matched.normal[i]);
      if (isFunction(userStyle)) {
        const userResolved = userStyle(state);
        Array.isArray(userResolved)
          ? styles.push.apply(styles, userResolved)
          : styles.push(userResolved);
      } else if (userStyle) {
        Array.isArray(userStyle) ? styles.push.apply(styles, userStyle) : styles.push(userStyle);
      }
      // Important overlay (after user style; beats it). Source order
      // wins among importants: base, then non-pseudo bucket importants,
      // then pseudo-bucket importants (effectively latest layer).
      if (baseImportantLayer !== null) styles.push(baseImportantLayer);
      if (activeMatched.important !== null) {
        for (let i = 0; i < activeMatched.important.length; i++) {
          styles.push(activeMatched.important[i]);
        }
      }
      if (matched.important !== null) {
        for (let i = 0; i < matched.important.length; i++) styles.push(matched.important[i]);
      }
      if (whenImportant !== undefined) {
        for (let i = 0; i < whenImportant.length; i++) styles.push(whenImportant[i]);
      }
      return styles;
    };
    // Only Pressable invokes a function `style` with interaction state;
    // every other RN host treats a function style as invalid and drops
    // the WHOLE style. For those targets, evaluate once with empty state
    // so the base + matched conditional layers still apply and the
    // pseudo buckets are simply inert.
    if (__DEV__ && inertStateTarget !== undefined) {
      warnInertPseudoStates(pseudoEntries, env, containerCtx, inertStateTarget);
    }
    // Rules that read only element states resolve from the props, so a custom wrapper that spreads
    // `style` onto a View keeps every style. A caller's function style needs the press state.
    const resolvesWithoutPressState =
      (compiled.pseudoReads & INTERACTION_BITS) === 0 && !isFunction(userStyle);
    if (inertStateTarget !== undefined || resolvesWithoutPressState) {
      return stateStyle(EMPTY_OBJECT);
    }
    return stateStyle;
  }

  if (isFunction(userStyle)) {
    const preStateStyles: object[] =
      activeConditional.length > 0 ? [base as object].concat(activeConditional) : [base as object];
    return (state: InteractionState | undefined) => {
      const out: unknown[] = preStateStyles.concat(userStyle(state));
      if (baseImportantLayer !== null) out.push(baseImportantLayer);
      if (activeMatched.important !== null) {
        for (let i = 0; i < activeMatched.important.length; i++) {
          out.push(activeMatched.important[i]);
        }
      }
      if (whenImportant !== undefined) {
        for (let i = 0; i < whenImportant.length; i++) out.push(whenImportant[i]);
      }
      return out;
    };
  }
  const hasWhenImportant = whenImportant !== undefined && whenImportant.length > 0;
  let importantTail: ReadonlyArray<object> =
    baseImportantLayer !== null
      ? activeMatched.important !== null
        ? [baseImportantLayer, ...activeMatched.important]
        : [baseImportantLayer]
      : activeMatched.important !== null
        ? activeMatched.important
        : EMPTY_ARRAY;
  if (hasWhenImportant) {
    importantTail = importantTail.length > 0 ? importantTail.concat(whenImportant) : whenImportant;
  }
  if (userStyle) {
    if (importantTail.length > 0) {
      return activeConditional.length > 0
        ? [base as object].concat(activeConditional, [userStyle], importantTail)
        : [base as object, userStyle].concat(importantTail);
    }
    return activeConditional.length > 0
      ? [base as object].concat(activeConditional, userStyle)
      : [base as object, userStyle];
  }
  if (importantTail.length > 0) {
    return activeConditional.length > 0
      ? [base as object].concat(activeConditional, importantTail)
      : [base as object].concat(importantTail);
  }
  if (activeConditional.length > 0) {
    return [base as object].concat(activeConditional);
  }
  return base;
}

/**
 * Build the base-level important overlay layer that beats every normal
 * declaration (including the user `style` prop). Returns `null` when
 * the compiled output has no base important values, no important
 * resolvers, and no var-deferred important partial.
 */
function buildBaseImportantLayer(
  compiled: NativeStyles,
  resolveEnv: ResolveEnv,
  varImportant: Dict<unknown> | undefined
): object | null {
  const baseImp = compiled.important;
  const impRes = compiled.importantResolvers;
  if (baseImp === undefined && impRes === undefined && varImportant === undefined) {
    return null;
  }
  const seed = baseImp ?? EMPTY_OBJECT;
  const resolved = impRes !== undefined ? applyResolvers(seed, impRes, resolveEnv) : seed;
  // Spread when var-deferred important values exist; never mutate
  // compiled.important (shared across renders) or applyResolvers'
  // identity-cached output.
  return varImportant !== undefined ? { ...resolved, ...varImportant } : resolved;
}

// biome-ignore lint/suspicious/noExplicitAny: the constructor is called with `RuleSet<OuterProps>` for each component's own props, and any concrete `Props` rejects that: `INativeStyleConstructor<object>` fails with "Type 'StyleFunction<OuterProps>' is not assignable to type 'StyleFunction<object>'. Type 'object' is not assignable to type 'OuterProps'" (function parameters are contravariant), and `<never>` rejects the `INativeStyleConstructor<object>` that native/index.ts passes
export default (NativeStyle: INativeStyleConstructor<any>) => {
  const createStyledNativeComponent = <
    Target extends NativeTarget,
    OuterProps extends ExecutionProps,
    Statics extends object = BaseObject,
  >(
    target: Target,
    options: StyledOptions<'native', OuterProps>,
    rules: RuleSet<OuterProps>
  ): ReturnType<IStyledComponentFactory<'native', Target, OuterProps, Statics>> => {
    const isTargetStyledComp = isStyledComponent(target);
    const styledComponentTarget = target as IStyledComponent<'native', OuterProps>;

    const { displayName = generateDisplayName(target), attrs = EMPTY_ARRAY } = options;
    const componentId =
      options.componentId || generateComponentId(displayName + (options.parentComponentId || ''));
    const styledComponentId = options.displayName
      ? escape(options.displayName) + '-' + componentId
      : componentId;

    const finalAttrs =
      isTargetStyledComp && styledComponentTarget.attrs
        ? styledComponentTarget.attrs.concat(attrs).filter(Boolean)
        : (attrs as Attrs<OuterProps>[]);

    let shouldForwardProp = options.shouldForwardProp;

    if (isTargetStyledComp && styledComponentTarget.shouldForwardProp) {
      const shouldForwardPropFn = styledComponentTarget.shouldForwardProp;

      if (options.shouldForwardProp) {
        const passedShouldForwardPropFn = options.shouldForwardProp;

        shouldForwardProp = (prop, elementToBeCreated) =>
          shouldForwardPropFn(prop, elementToBeCreated) &&
          passedShouldForwardPropFn(prop, elementToBeCreated);
      } else {
        shouldForwardProp = shouldForwardPropFn;
      }
    }

    const finalRules = isTargetStyledComp
      ? concatSourceInputs(
          styledComponentTarget.nativeStyle.rules.concat(rules),
          styledComponentTarget.nativeStyle.rules,
          rules
        )
      : rules;
    const nativeStyleInstance = new NativeStyle(finalRules) as InstanceType<
      INativeStyleConstructor<OuterProps>
    >;

    // Pick the render impl once, frozen at construction. Hook ordering stays stable
    // per component for the lifetime of the WrappedStyledComponent. The static path
    // requires empty attrs + no shouldForwardProp + provably-static CSS with no
    // runtime work (no responsive features, no animations); everything else uses the
    // dynamic path.
    // staticEligible is set only when staticCompiled is non-null, so the latter check
    // is implicit.
    const canUseStatic =
      finalAttrs.length === 0 &&
      shouldForwardProp === undefined &&
      nativeStyleInstance.staticEligible;
    const chainHasPostAttrs = hasPostAttrs(finalAttrs);

    // React 19 ref-as-prop; no forwardRef wrapper. Wrapping in `React.memo`
    // means the parent's re-render skips this component entirely when its props
    // are shallow-equal to the previous render, eliminating the hook calls and
    // React's reconciliation work for the child subtree. That is the sound place
    // to bail out: only the caller knows the full input set the interpolations
    // depend on. When memo does re-run, `NativeStyle`'s content-addressed
    // compile cache keeps the per-render work cheap.
    const RenderInner: {
      (props: ExecutionProps & OuterProps & { ref?: React.Ref<unknown> }): React.JSX.Element;
      displayName?: string;
    } = canUseStatic
      ? props => useStaticImpl<OuterProps>(WrappedStyledComponent, props, props.ref)
      : props =>
          useDynamicImpl<OuterProps>(WrappedStyledComponent, props, props.ref, chainHasPostAttrs);
    RenderInner.displayName = displayName;
    const MemoizedRenderInner = React.memo(RenderInner);
    // displayName must live on the memo wrapper, not the inner: React DevTools
    // and Hermes inspector read it off the wrapper.
    (MemoizedRenderInner as { displayName?: string }).displayName = displayName;

    // In dev, wrap the memoized inner with an injector that adds the current
    // `nativeStyle` reference into props as a `$$`-prefixed sentinel.
    // React.memo's default shallow comparator then naturally invalidates when
    // the reference changes (which it does on HMR, since module re-eval
    // produces a fresh `NativeStyle` instance). The leading `$` keeps
    // `buildPropsForElement` from forwarding it onto the underlying element
    // (transient prop convention). The `else` branch tree-shakes out of the
    // production bundle so prod has zero residue.
    let RenderStyledComponent: typeof RenderInner;
    if (__DEV__) {
      const RenderInjector: typeof RenderInner = props => {
        // `$$nativeStyle` is a sentinel transient prop, not part of the public
        // RenderInner props; binding it to a variable first skips the
        // excess-property check at the createElement boundary.
        const injectedProps = { ...props, $$nativeStyle: WrappedStyledComponent.nativeStyle };
        return React.createElement(MemoizedRenderInner, injectedProps);
      };
      RenderInjector.displayName = displayName;
      RenderStyledComponent = RenderInjector;
    } else {
      RenderStyledComponent = MemoizedRenderInner as unknown as typeof RenderInner;
    }
    RenderStyledComponent.displayName = displayName;

    let WrappedStyledComponent = RenderStyledComponent as unknown as IStyledComponent<
      'native',
      OuterProps
    > &
      Statics;

    WrappedStyledComponent.attrs = finalAttrs;
    WrappedStyledComponent.nativeStyle = nativeStyleInstance;
    WrappedStyledComponent.displayName = displayName;
    WrappedStyledComponent.shouldForwardProp = shouldForwardProp;

    WrappedStyledComponent.styledComponentId = styledComponentId;

    WrappedStyledComponent.target = isTargetStyledComp ? styledComponentTarget.target : target;

    hoist<typeof WrappedStyledComponent, typeof target>(
      WrappedStyledComponent,
      target,
      HOIST_EXCLUDE as { [key in keyof OmitNever<IStyledStatics<'native', Target>>]: true }
    );

    return WrappedStyledComponent;
  };

  return createStyledNativeComponent;
};
