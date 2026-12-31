import {
  AncestorHop,
  AttrSelector,
  ConditionalAttr,
  HasInner,
  NativeAtClass,
  NativeRuleClass,
  NativeSelectorClass,
  NodeKind,
  NthSpec,
  PseudoState,
  PseudoTerm,
  StaticAtRuleNode,
  StaticDeclNode,
  StaticNode,
  StaticRoot,
  StaticRuleNode,
} from '../parser/ast';
import { classifyAtRuleNow, classifyRuleNow } from '../parser/nativePlan';
import { registerCustomMedia } from '../native/responsive';
import { camelize } from '../native/camelize';
import type { SiblingInfo } from '../native/ParentContext';
import { PSEUDO_BIT } from '../native/pseudoBits';
import { transformDecl } from '../native/transform';
import { warnIfNativeCssVar, warnOnce } from '../native/transform/dev';
import {
  getPrimaryPassthroughKey,
  normalizeBackgroundPositionValue,
} from '../native/transform/passthrough';
import {
  buildResolver,
  CUSTOM_PROP_INITIAL,
  ResolveEnv,
  Resolver,
  substituteVars,
} from '../native/transform/polyfills/resolvers';
import {
  BG_POS_X_SENTINEL,
  BG_POS_Y_SENTINEL,
  BG_REPEAT_X_SENTINEL,
  BG_REPEAT_Y_SENTINEL,
} from '../native/transform/handlers/background';
import {
  BOX_SHADOW_BLUR_SENTINEL,
  BOX_SHADOW_COLOR_SENTINEL,
  BOX_SHADOW_OFFSET_SENTINEL,
  BOX_SHADOW_POSITION_SENTINEL,
  BOX_SHADOW_SPREAD_SENTINEL,
} from '../native/transform/handlers/border';
import { BORDER_RADIUS_KEYS } from '../native/transform/handlers/spacing';
import { CORNER_SQUARE_SENTINEL_KEY } from '../native/transform/shorthands';
import type { GridTemplate } from '../native/transform/polyfills/grid';
import type { ScrollEdges } from '../native/scrollTimeline';
import {
  OVERFLOW_X_SENTINEL_KEY,
  OVERFLOW_Y_SENTINEL_KEY,
} from '../native/transform/polyfills/overflowAxis';
import {
  PERSPECTIVE_SENTINEL_KEY,
  ROTATE_SENTINEL_KEY,
  SCALE_SENTINEL_KEY,
  TRANSLATE_SENTINEL_KEY,
} from '../native/transform/polyfills/standaloneTransform';
import { registerCssProperty } from '../native/propertyRegistry';
import { decodeName, tokenize } from '../native/transform/tokenize';
import { TokenKind } from '../native/transform/tokens';
import {
  ANIMATION_LONGHAND_KEYS,
  type AnimationDescriptor,
  type EasingDescriptor,
  type TimelineAxis,
  TRANSITION_LONGHAND_KEYS,
  type TransitionDescriptor,
} from '../native/animation/types';
import { AUTO_TIMELINE } from '../native/animation/types';
import { parse } from '../parser/parser';
import { Dict, StyleSheet } from '../types';
import { normalize } from '../parser/scan';
import { fifoSet } from '../utils/fifoMap';
import { isWS, UPPER_TO_LOWER } from '../utils/charCodes';

export { CUSTOM_PROP_INITIAL };

export const RN_UNSUPPORTED_VALUES = ['fit-content', 'min-content', 'max-content'];

export type ConditionType =
  | 'media'
  | 'container'
  | 'supports'
  | 'pseudo'
  | 'attr'
  /** Combinator against a referenced styled component (`${Foo} &`,
   *  `${Foo} > &`, `${Foo} + &`, `${Foo} ~ &`). `condition` holds the
   *  referenced id; `combinator` distinguishes the four forms. */
  | 'combinator'
  /** Tree-structural pseudo-classes that match by the element's
   *  position among its parent's children (`:first-child`,
   *  `:last-child`, `:only-child`, `:nth-child(an+b)`,
   *  `:nth-last-child(an+b)`, `:nth-of-type(an+b)`,
   *  `:nth-last-of-type(an+b)`). `nthSpec` carries the structured
   *  `(a, b, fromEnd, ofType)` representation. */
  | 'nthChild'
  /** `&:has(<simple>)`. Match runs a recursive walk over the element's
   *  `props.children` looking for a descendant that satisfies the inner
   *  simple selector (`${Component}` or `[attr]` / `[attr=value]`). */
  | 'has';

export type { PseudoState, ConditionalAttr, NthSpec };

/**
 * The `:nth-child(an+b of S)` filter over one parent's children, cached on its entry and rebuilt when
 * the siblings array changes.
 * @internal
 */
interface NthOfPlan {
  entriesRef: ReadonlyArray<SiblingInfo> | null;
  /** Highest `index` value seen in the most recent build (lookup bound). */
  maxIndex: number;
  /** `posByIndex[fullListIndex]` = 1-based filter position, 0 if not in the filter. */
  posByIndex: Int32Array;
  /** Total siblings matching the inner selector. */
  total: number;
}

interface ConditionalStyleFields {
  /**
   * For an `:nth-child(an+b of S)` entry: the filter cache the matcher fills on first use.
   * @internal
   */
  __ofCache?: NthOfPlan;
  /** The remaining terms of a pseudo-class compound (`&:hover:not(:disabled)`); each must also hold. */
  and?: PseudoTerm[];
  containerName?: string;
  /**
   * For type 'attr': one or more (name, value?) pairs that ALL must
   * match for the bucket to apply. Single-attr selectors produce a
   * one-element array; compound selectors (`&[a][b]`) produce an
   * AND-list. Comma-grouped selectors fan out into one bucket per
   * group, each with its own attrs list.
   */
  attrs?: ConditionalAttr[];
  /**
   * Inversion flag for `&:not(:hover)` and the structural / `:has()` selectors: the matcher inverts
   * the predicate so the bucket fires when it does NOT match. A negated attribute carries its own
   * flag on the {@link ConditionalAttr}. On an entry that also carries `pseudo`, it inverts the
   * structural gate; {@link pseudoNegate} inverts the pseudo-class.
   */
  negate?: boolean;
  /** On an entry with another gate (`@media &:not(:active)`, `&[x]:not(:active)`): the `pseudo` term is negated. */
  pseudoNegate?: boolean;
  /** For type 'combinator': `descendant` matches anywhere on the
   *  ancestor chain; `child` matches only the immediate parent;
   *  `adjacent-sibling` matches when the previous sibling is the
   *  referenced component; `general-sibling` matches when any prior
   *  sibling is the referenced component. */
  combinator?: 'descendant' | 'child' | 'adjacent-sibling' | 'general-sibling';
  /** Ordered hops for multi-hop ancestor combinators (`${A} ${B} &`, `${A} > ${B} > &`). */
  ancestorChain?: AncestorHop[];
  /** For type 'nthChild': the (a, b, fromEnd, ofType) representation
   *  parsed from `:nth-child(an+b)` / `:nth-last-of-type(an+b)` etc. */
  nthSpec?: NthSpec;
  /** For type 'has': inner selector that must match at least
   *  one descendant of the element at render time. */
  hasInner?: HasInner;
  /**
   * Element-level special-case props lifted from this conditional bucket's
   * declarations so the render path applies them when the bucket matches.
   */
  specialCases?: Dict<unknown>;
  // biome-ignore lint/suspicious/noExplicitAny: public through the animation adapter contract (`AnimatedStyleInput`); `unknown` changes the emitted .d.ts
  styles: Dict<any>;
  /**
   * Resolvers extracted from the bucket's styles (theme sentinels, viewport
   * units, env(), light-dark(), etc.). Applied at render time when the
   * bucket's condition matches.
   */
  resolvers?: Array<[string, Resolver]>;
  /**
   * Declarations marked `!important` are tracked separately so they can
   * be layered AFTER all normal declarations (including any later
   * bucket's normal values) at render time. Only set when the bucket
   * carries at least one `!important` decl.
   */
  // biome-ignore lint/suspicious/noExplicitAny: public through the animation adapter contract (`AnimatedStyleInput`); `unknown` changes the emitted .d.ts
  important?: Dict<any>;
  /** Render-time resolvers attached to `important` declarations. */
  importantResolvers?: Array<[string, Resolver]>;
  /**
   * Decl values that contain a `var(--name)` reference, deferred from
   * the bucket-build pass. Resolved at bucket-match time against the
   * active cascade map; output merges into the bucket's normal layer
   * (or the important layer per the tuple's importance flag).
   */
  varDeferred?: ReadonlyArray<readonly [string, string, boolean]>;
}

/**
 * `&:hover` and friends: the bucket applies while the pseudo-state named by
 * `condition` ({@link PseudoState}) holds.
 */
export interface PseudoConditionalStyle extends ConditionalStyleFields {
  condition: PseudoState;
  pseudo?: undefined;
  type: 'pseudo';
}

/**
 * A non-pseudo bucket that is ALSO gated on a pseudo-state (from `&:hover`
 * nested inside a `@media`/`@container`/`@supports` rule, or compounded with
 * an attribute or structural selector). The render path merges the bucket
 * only when BOTH its own condition AND `pseudo` hold.
 */
export interface GatedConditionalStyle extends ConditionalStyleFields {
  /**
   * For media/container/supports: the raw prelude (e.g. `(min-width: 400px)`).
   * For attr: the attribute name list. For combinator: the referenced id.
   * For nthChild/has: the structural key. When type is `container`,
   * {@link containerName} holds the optional named-container.
   */
  condition: string;
  pseudo: PseudoState;
  type: Exclude<ConditionType, 'pseudo'>;
}

/** Partition slice for {@link NativeStyles.nonPseudoEntries}: no pseudo-state gate. */
export interface NonPseudoConditionalStyle extends ConditionalStyleFields {
  condition: string;
  pseudo?: undefined;
  type: Exclude<ConditionType, 'pseudo'>;
}

/** Partition slice for {@link NativeStyles.pseudoEntries}: every entry reads a pseudo-state. */
export type PseudoBearingConditionalStyle = PseudoConditionalStyle | GatedConditionalStyle;

export type ConditionalStyle = PseudoBearingConditionalStyle | NonPseudoConditionalStyle;

function isNonPseudoConditionalStyle(entry: ConditionalStyle): entry is NonPseudoConditionalStyle {
  return entry.type !== 'pseudo' && !entry.pseudo;
}

export interface CompiledKeyframes {
  name: string;
  frames: Array<{
    stops: string[];
    /** Static (post-transformDecl) declarations; key is the camelCase RN prop. */
    // biome-ignore lint/suspicious/noExplicitAny: public through the `Keyframes` class `keyframes` returns; `unknown` changes the emitted .d.ts
    decls: Dict<any>;
    /**
     * Render-time resolvers extracted from this frame's declarations
     * (theme sentinels, viewport / container units, env(), light-dark()).
     * The animation adapter applies these against the active ResolveEnv
     * before interpolating between frames.
     */
    resolvers?: Array<[string, Resolver]>;
    /** Per-frame easing from `animation-timing-function` inside the keyframe block. */
    easing?: EasingDescriptor;
  }>;
}

/** One branch of a `@when` / `@else` conditional chain. */
export interface WhenBranch {
  /** Boolean condition string, or `null` for an unconditional `@else` fallback. */
  condition: string | null;
  important?: Dict<unknown>;
  importantResolvers?: Array<[string, Resolver]>;
  resolvers?: Array<[string, Resolver]>;
  specialCases?: Dict<unknown>;
  styles: Dict<unknown>;
  varDeferred?: ReadonlyArray<readonly [string, string, boolean]>;
}

export type WhenChain = ReadonlyArray<WhenBranch>;

/** Compiled `&::before` or `&::after` pseudo-element definition. */
export interface PseudoContentSpec {
  content: { kind: 'attr'; name: string } | { kind: 'text'; value: string };
  resolvers?: Array<[string, Resolver]>;
  styles: Dict<unknown>;
}

/** Named view timeline declared via `view-timeline*`. */
export interface ViewTimelineDecl {
  axis: TimelineAxis;
  inset: string | null;
  name: string;
}

export interface NativeStyles {
  /** Unconditional declarations applied every render. */
  // biome-ignore lint/suspicious/noExplicitAny: public through the animation adapter contract (`AnimatedStyleInput`); `unknown` changes the emitted .d.ts
  base: Dict<any>;
  /** Conditional buckets; render-time matches decide which merge onto base. */
  conditional: ConditionalStyle[];
  /**
   * Subset of `conditional` containing only entries the per-render
   * `matchConditionals` walks (i.e. buckets without a pseudo-state
   * gate). Precomputed at compile time so the render path doesn't
   * re-skip pseudo entries on every render.
   */
  nonPseudoEntries: NonPseudoConditionalStyle[];
  /**
   * Subset of `conditional` containing only pseudo-bearing buckets
   * (`:hover` / `:focus` / `:active` / `:disabled` / `:enabled` / `:read-only` /
   * `:read-write`, including compound
   * `&[attr]:hover` and `&:nth-child(...):hover` forms). The state
   * callback iterates this slice instead of re-scanning all conditional
   * entries on every state transition.
   */
  pseudoEntries: PseudoBearingConditionalStyle[];
  /**
   * `true` when {@link pseudoEntries} is non-empty; convenience alias so
   * the render path can check a single boolean to decide whether to
   * emit the state-callback branch.
   */
  hasPseudo: boolean;
  /**
   * OR of the {@link PSEUDO_BIT} of every pseudo-class any entry reads, negated ones included.
   * Always set; the render path computes only the states whose bits are present.
   * @internal
   */
  pseudoReads: number;
  /** Keyframes collected for animation-adapter handoff. */
  keyframes: CompiledKeyframes[];
  /**
   * Element-level "special case" props lifted out of the style object.
   * Some RN components (Text, TextInput) read certain values as top-level
   * props rather than style keys (e.g. `numberOfLines` from `line-clamp`).
   * The render path spreads these onto the rendered element with user props
   * winning.
   */
  // biome-ignore lint/suspicious/noExplicitAny: public through the animation adapter contract (`AnimatedStyleInput`); `unknown` changes the emitted .d.ts
  specialCases?: Dict<any>;
  /**
   * `@starting-style { … }` bodies collected for the animation adapter.
   * Represent the initial state a component animates FROM when it first
   * mounts (web: discrete-property transitions + `allow-discrete`;
   * native: first-render animation source). Captured here; the
   * animation adapter is the consumer.
   */
  // biome-ignore lint/suspicious/noExplicitAny: public through the animation adapter contract (`AnimatedStyleInput`); `unknown` changes the emitted .d.ts
  startingStyle?: Dict<any>;
  /**
   * Render-time resolvers attached to `startingStyle` declarations. Same
   * shape as `resolvers`; the animation adapter applies these onto
   * `startingStyle` before handing it to the first-render layer.
   */
  startingStyleResolvers?: Array<[string, Resolver]>;
  /**
   * Render-time resolvers for values that can't be resolved statically
   * (viewport units, container units, `light-dark()`, `env()`, theme
   * tokens). Each entry is `[styleKey, resolverFn]`. On render, apply
   * in order against the current `ResolveEnv` and overlay onto `base`.
   */
  resolvers?: Array<[string, Resolver]>;
  /**
   * Resolved CSS `animation` declarations, lifted from `base` so the
   * render path can hand them to the registered animation adapter
   * without dragging through every per-render style merge. One
   * descriptor per name in `animation-name` (or per single-animation
   * comma group). Set only when the source CSS uses `animation` or any
   * `animation-*` longhand.
   */
  animations?: AnimationDescriptor[];
  /**
   * Resolved CSS `transition` declarations, lifted from `base`. One
   * descriptor per name in `transition-property`. Set only when the
   * source CSS uses `transition` or any `transition-*` longhand.
   */
  transitions?: TransitionDescriptor[];
  /**
   * Snapshot of the un-registered base style values, captured before
   * `StyleSheet.create`. Set only when animations / transitions /
   * `@starting-style` are present;the adapter compares prop values
   * here to detect transitioning prop changes. Production RN turns
   * `base` into a numeric StyleSheet id, so the rendered style no
   * longer carries the values; this field is the source of truth.
   */
  // biome-ignore lint/suspicious/noExplicitAny: public through the animation adapter contract (`AnimatedStyleInput`); `unknown` changes the emitted .d.ts
  baseValues?: Dict<any>;
  /**
   * Container-query metadata extracted from the source CSS at compile
   * time. Set when the static base declares `container-type` with a
   * non-`normal` value. The render path reads this to decide whether
   * to wrap the component in a `ContainerPublisher` (so descendants'
   * `cq*` units resolve against this element) and how to name it.
   *
   * `explicitName` is the value of `container-name` if the user wrote
   * one; otherwise undefined and the render path auto-names with the
   * styled-component's `styledComponentId`.
   */
  containerInfo?: { type: string; explicitName?: string };
  /**
   * Named scroll progress timeline declared on this component
   * (`scroll-timeline-name` / `-axis`). The render path publishes the
   * scroller's offset/extent under this name for descendants'
   * `animation-timeline: --name` references.
   */
  scrollTimeline?: { name: string; axis: TimelineAxis };
  /**
   * Set when the source declared `position: sticky`. The parent styled
   * ScrollView lifts the child's index onto `stickyHeaderIndices`.
   */
  sticky?: true;
  /** Numeric `top` inset lifted alongside `position: sticky`. */
  stickyTop?: number;
  /** Set when the source declared `position: fixed`. */
  fixed?: true;
  /** Compiled `&::before` pseudo-element content and style. */
  before?: PseudoContentSpec;
  /** Compiled `&::after` pseudo-element content and style. */
  after?: PseudoContentSpec;
  /** Scrollport `scroll-padding` edges lifted from `__scScrollPadding`. */
  scrollPadding?: ScrollEdges;
  /** Snap target `scroll-margin` edges lifted from `__scScrollMargin`. */
  scrollMargin?: ScrollEdges;
  /** Named view timeline lifted from `view-timeline*`. */
  viewTimeline?: ViewTimelineDecl;
  /**
   * Set when the source declared `scroll-snap-align` (and optionally
   * `scroll-snap-stop: always`). The render path registers the child's
   * measured layout with the nearest styled scroll container, which
   * derives `snapToOffsets` from its aligned children. `align` is the
   * raw 1-2 keyword value ([block, inline] axes per css-scroll-snap-1);
   * the scroller picks the keyword for its scroll axis.
   */
  snapTarget?: { align: string; stop: boolean };
  /** `anchor-name` declared by this component; published at render. */
  anchorName?: string;
  /** `position-anchor`: implicit target for anchor() / anchor-size(). */
  positionAnchor?: string;
  /**
   * Set when the source declared `display: grid` with a supported
   * track list. `columns` is the column count. The render path
   * publishes a grid entry to descendants so direct children can size themselves.
   */
  gridInfo?: { columns: number; rows?: number[]; template?: GridTemplate };
  /**
   * Set when the source declared `grid-column: span N` (or `<start> / <end>`) on a grid item.
   */
  gridSpan?: number;
  /** Explicit 1-based start column line (`grid-column-start`). */
  gridColumnStart?: number;
  /** Explicit 1-based end column line (`grid-column-end`). */
  gridColumnEnd?: number;
  /**
   * `field-sizing`. Set when the source CSS declared
   * `field-sizing: content` on a styled component targeting
   * `TextInput`. The polyfill itself lifts `multiline: true`
   * via SPECIAL_CASE_PROPS and lets RN's shadow-view measure callback
   * grow the view to its natural text size; no JS-side autosize
   * wiring. This flag exists so the render path can dev-warn when the
   * user passes `multiline={false}` explicitly (voiding the lift).
   */
  fieldSizing?: 'content';
  /**
   * Set when the source declared an explicit `width` / `height` (or a
   * logical equivalent, post-transform) without declaring any flex
   * factor. When the component renders on a scrollable target, the
   * render path appends `flexGrow: 0` so the declared size holds: RN's
   * ScrollView base style ships `flexGrow: 1`, which stretches declared
   * dimensions with the flex parent, while CSS elements default
   * `flex-grow: 0`. Computed from the base, `!important` layer, render-time
   * resolver keys and `var()` deferrals (declarations inside @media buckets
   * do not set it).
   */
  scrollerFlexPin?: true;
  /**
   * Set when `background-blend-mode` appears in the base, a resolver, or any
   * conditional bucket (a color-scheme `@media` included). The render path
   * then keeps the component's children behind a layer slot from the first
   * render, so the blend layers appearing later never moves them.
   */
  blendLayerSlot?: true;
  /**
   * `true` when font-size, line-height or direction is declared in the
   * base, a bucket, an `!important` layer or a `var()`; keyframes,
   * transitions and `@starting-style` do not count. Lets the render path
   * skip the cascade walk when this flag is false AND no style was supplied
   * (the only other source of cascade keys is a `style` prop or `attrs`).
   */
  publishesCascade: boolean;
  /**
   * CSS custom property declarations (`--name: value;`) collected from
   * the base styles. Published to descendants via NativeStyleContext so
   * a child's `var(--name)` references resolve through the cascade. Set
   * only when at least one `--xxx` decl appears.
   */
  customProperties?: ReadonlyMap<string, string>;
  /**
   * Declarations marked `!important` tracked separately so they can be
   * overlayed AFTER all normal merging (including matched conditional
   * buckets) at render time. `important` is the resolver-stripped
   * static partial; `importantResolvers` holds the per-key render-time
   * resolvers for important declarations. Within-component only;
   * cross-component cascade of importance is not modeled.
   */
  // biome-ignore lint/suspicious/noExplicitAny: public through the animation adapter contract (`AnimatedStyleInput`); `unknown` changes the emitted .d.ts
  important?: Dict<any>;
  importantResolvers?: Array<[string, Resolver]>;
  /**
   * Scoped `color-scheme` override extracted from `base`. `'light'` or `'dark'`
   * forces that scheme for the element and its subtree; `null` resets to the OS
   * scheme (`normal` / `light dark`). `undefined` inherits the parent's value.
   */
  colorScheme?: 'light' | 'dark' | null;
  /** `@when` / `@else` conditional chains evaluated at render time. */
  whenChains?: WhenChain[];
  /**
   * Declarations whose raw value contains a `var(--name)` reference,
   * deferred from `transformDecl` so the runtime can substitute against
   * the inherited custom-property map and then re-tokenize the result
   * (preserving shorthand expansion of the substituted text). Each
   * entry is `[prop, rawValue]` exactly as authored.
   */
  varDeferred?: ReadonlyArray<readonly [string, string, boolean]>;
}

/**
 * Special-case metadata;keys that look like styles but are read as
 * top-level props by specific React Native component types. The render
 * path uses `validOn` (component `displayName`/`name`) for a dev-only
 * warning when the surrounding styled component renders into an element
 * that won't read the prop. `source` is the CSS property the user wrote.
 */
export interface SpecialCaseMeta {
  validOn: ReadonlyArray<string>;
  source: string;
  /**
   * Default `0`: user prop wins (the lift fills in only when the prop
   * is absent). Positive values let the compiled value take priority
   * over an author-supplied prop of the same name; higher wins.
   * Required for `inert`: hit-testing, text-selection, and editable
   * suppression act as if their underlying props were the inert values
   * regardless of actual value.
   */
  priority?: number;
}

const VIEW_LIKE_TARGETS: ReadonlyArray<string> = [
  'View',
  'Text',
  'Pressable',
  'TouchableOpacity',
  'TouchableHighlight',
  'TouchableWithoutFeedback',
  'TouchableNativeFeedback',
  'ScrollView',
  'FlatList',
  'SectionList',
  'VirtualizedList',
];

const SCROLL_TARGETS: ReadonlyArray<string> = [
  'ScrollView',
  'FlatList',
  'SectionList',
  'VirtualizedList',
];
const TEXT_TARGETS: ReadonlyArray<string> = ['Text', 'TextInput', 'VirtualText'];
const TEXT_ONLY_TARGETS: ReadonlyArray<string> = ['Text', 'VirtualText'];
const TEXT_INPUT_TARGETS: ReadonlyArray<string> = ['TextInput'];

export const SPECIAL_CASE_PROPS: Record<string, SpecialCaseMeta> = {
  accessibilityElementsHidden: {
    priority: 1,
    source: __DEV__ ? 'interactivity' : '',
    validOn: VIEW_LIKE_TARGETS,
  },
  android_hyphenationFrequency: {
    source: __DEV__ ? 'hyphens' : '',
    validOn: TEXT_ONLY_TARGETS,
  },
  bounces: {
    source: __DEV__ ? 'overscroll-behavior' : '',
    validOn: SCROLL_TARGETS,
  },
  cursorColor: {
    source: __DEV__ ? 'caret-color' : '',
    validOn: TEXT_INPUT_TARGETS,
  },
  decelerationRate: {
    source: __DEV__ ? 'scroll-snap-type' : '',
    validOn: SCROLL_TARGETS,
  },
  editable: {
    priority: 1,
    source: __DEV__ ? 'interactivity' : '',
    validOn: TEXT_INPUT_TARGETS,
  },
  ellipsizeMode: {
    source: __DEV__ ? 'text-overflow / text-wrap: nowrap' : '',
    validOn: TEXT_TARGETS,
  },
  focusable: {
    priority: 1,
    source: __DEV__ ? 'interactivity' : '',
    validOn: VIEW_LIKE_TARGETS,
  },
  importantForAccessibility: {
    priority: 1,
    source: __DEV__ ? 'interactivity' : '',
    validOn: VIEW_LIKE_TARGETS,
  },
  multiline: {
    source: __DEV__ ? 'field-sizing' : '',
    validOn: TEXT_INPUT_TARGETS,
  },
  numberOfLines: {
    source: __DEV__ ? 'line-clamp / text-wrap: nowrap' : '',
    validOn: TEXT_TARGETS,
  },
  overScrollMode: {
    source: __DEV__ ? 'overscroll-behavior' : '',
    validOn: SCROLL_TARGETS,
  },
  pagingEnabled: {
    source: __DEV__ ? 'scroll-snap-type' : '',
    validOn: SCROLL_TARGETS,
  },
  placeholderTextColor: {
    source: __DEV__ ? '::placeholder' : '',
    validOn: TEXT_INPUT_TARGETS,
  },
  pointerEvents: {
    priority: 1,
    source: __DEV__ ? 'interactivity' : '',
    validOn: VIEW_LIKE_TARGETS,
  },
  renderToHardwareTextureAndroid: {
    source: __DEV__ ? 'isolation' : '',
    validOn: VIEW_LIKE_TARGETS,
  },
  resizeMode: {
    source: __DEV__ ? 'object-fit' : '',
    validOn: ['Image'],
  },
  secureTextEntry: {
    source: __DEV__ ? 'input-security' : '',
    validOn: TEXT_INPUT_TARGETS,
  },
  selectable: {
    priority: 1,
    source: __DEV__ ? 'interactivity' : '',
    validOn: TEXT_TARGETS,
  },
  selectionColor: {
    source: __DEV__ ? 'caret-color / ::selection' : '',
    validOn: ['TextInput', 'Text'],
  },
  shouldRasterizeIOS: {
    source: __DEV__ ? 'isolation' : '',
    validOn: VIEW_LIKE_TARGETS,
  },
  showsHorizontalScrollIndicator: {
    source: __DEV__ ? 'scrollbar-width' : '',
    validOn: SCROLL_TARGETS,
  },
  showsVerticalScrollIndicator: {
    source: __DEV__ ? 'scrollbar-width' : '',
    validOn: SCROLL_TARGETS,
  },
  snapToAlignment: {
    source: __DEV__ ? 'scroll-snap-type' : '',
    validOn: SCROLL_TARGETS,
  },
  textBreakStrategy: {
    source: __DEV__ ? 'text-wrap' : '',
    validOn: TEXT_ONLY_TARGETS,
  },
  trackColor: {
    source: __DEV__ ? 'accent-color' : '',
    validOn: ['Switch'],
  },
};

/**
 * Whether a compile output requires the dynamic responsive matching pass
 * at render time (`@media`/`@container`/`@supports`/pseudo states/
 * attribute selectors via `conditional`, or theme tokens / viewport units
 * / `env()` / `light-dark()` via `resolvers`).
 */
export function hasResponsiveOutput(compiled: NativeStyles): boolean {
  return (
    compiled.conditional.length > 0 ||
    compiled.resolvers !== undefined ||
    compiled.important !== undefined ||
    compiled.importantResolvers !== undefined ||
    compiled.fieldSizing === 'content' ||
    compiled.fixed === true ||
    compiled.whenChains !== undefined ||
    compiled.before?.resolvers !== undefined ||
    compiled.after?.resolvers !== undefined
  );
}

// Keyed by raw CSS string; V8 caches a string's hash on first access so
// warm hits skip the djb2/base-52 work. FIFO at the ceiling matches the
// per-instance caches on `WebStyle` and `NativeStyle`.
let compileCache = new Map<string, NativeStyles>();
const CACHE_LIMIT = 200;

export function resetNativeStyleCache(): void {
  compileCache = new Map();
  pairCache = new Map();
  pairCacheSize = 0;
}

/**
 * Translate a CSS string into the React Native runtime style structure
 * (`{ base, conditional, keyframes, startingStyle?, resolvers? }`). Output
 * is neither a CSS string nor an AST;it's the third representation the
 * engine speaks: RN-runtime data shaped for the render impl to apply.
 *
 * The translation does three things in one pass: parse the CSS, route
 * each node into the bucket the runtime evaluates it from (base style,
 * conditional gate, keyframe set, resolver function), and run each
 * declaration through the per-pair transform layer (camelCase, numeric
 * coercion, color-math polyfills, shorthand expansion).
 *
 * Cache key is the RAW input string; preprocessing is the second-most
 * expensive step (after parse), so caching against raw input lets warm
 * cache hits skip both preprocess and parse. The same raw input always
 * produces the same preprocessed output, so this is collision-safe.
 */
export function toNativeStyles(rawCSS: string, styleSheet: StyleSheet): NativeStyles {
  const cached = compileCache.get(rawCSS);
  if (cached !== undefined) return cached;

  const preprocessed = normalize(rawCSS);
  const ast = parse(preprocessed);
  const compiled = astToNativeStyles(ast, styleSheet);

  fifoSet(compileCache, rawCSS, compiled, CACHE_LIMIT);
  return compiled;
}

/**
 * Translate a pre-parsed AST into the RN runtime style structure. Used by
 * `NativeStyle.compile` and `toStyleSheet` to skip the `string -> AST`
 * round-trip when the AST is already in hand from `parseSource()` time.
 */
export function astToNativeStyles(ast: StaticRoot, styleSheet: StyleSheet): NativeStyles {
  // Flat array of DeclNode references. One slot per decl (half of the
  // legacy [prop, value, prop, value, …] form) AND lets the static-decl
  // precompile reach the node's `dyn` flag + WeakMap-cached partial.
  const baseDecls: StaticDeclNode[] = [];
  const conditional: ConditionalStyle[] = [];
  const keyframes: CompiledKeyframes[] = [];
  const startingDecls: StaticDeclNode[] = [];
  const whenChains: WhenBranch[][] = [];
  const layerState: LayerState = {
    after: null,
    baseEntries: [],
    before: null,
    condEntries: [],
    current: -1,
    hasLayers: false,
    lastWhenChain: null,
    names: [],
    order: [],
    prefix: '',
    pseudoSpecialCases: null,
    seq: 0,
  };

  walkRoot(ast, baseDecls, conditional, keyframes, startingDecls, whenChains, layerState);

  if (layerState.hasLayers) {
    const rank = buildLayerRank(layerState);
    layerState.baseEntries.sort((a, b) => compareLayered(a, b, rank));
    baseDecls.length = 0;
    for (let i = 0; i < layerState.baseEntries.length; i++) {
      baseDecls.push(layerState.baseEntries[i].item);
    }
    layerState.condEntries.sort((a, b) => compareLayered(a, b, rank));
    conditional.length = 0;
    for (let i = 0; i < layerState.condEntries.length; i++) {
      conditional.push(layerState.condEntries[i].item);
    }
  }

  const {
    raw: baseRaw,
    base: resolvedBase,
    resolvers,
    important,
    importantResolvers,
    customProperties,
    varDeferred,
  } = baseDecls.length > 0
    ? processDecls(baseDecls)
    : {
        raw: {},
        base: {},
        resolvers: [],
        important: null as Dict<unknown> | null,
        importantResolvers: null as Array<[string, Resolver]> | null,
        customProperties: null as Map<string, string> | null,
        varDeferred: null as Array<[string, string, boolean]> | null,
      };
  const specialCasesBase = extractSpecialCases(resolvedBase);
  const specialCases =
    layerState.pseudoSpecialCases !== null
      ? { ...(specialCasesBase ?? {}), ...layerState.pseudoSpecialCases }
      : specialCasesBase;
  const colorScheme = extractColorScheme(resolvedBase);
  const animations = extractAnimations(resolvedBase);
  const transitions = extractTransitions(resolvedBase);
  const containerInfo = extractContainerInfo(resolvedBase);
  const scrollTimeline = extractScrollTimeline(resolvedBase);
  const viewTimeline = extractViewTimeline(resolvedBase);
  const scrollPadding = extractScrollEdges(resolvedBase, '__scScrollPadding');
  const scrollMargin = extractScrollEdges(resolvedBase, '__scScrollMargin');
  const grid = extractGrid(resolvedBase);
  const stickyInfo = extractSticky(resolvedBase);
  const fixed = extractFixed(resolvedBase, important);
  const snapTarget = extractSnapTarget(resolvedBase);
  const anchorDecls = extractAnchorDecls(resolvedBase);
  const fieldSizing = extractFieldSizing(resolvedBase);
  // Snapshot the FULL base (including sentinel-laden values that became
  // resolvers) for the animation adapter to diff across renders.
  // Capturing only `resolvedBase` would miss values that contain
  // createTheme sentinels (`${t.colors.x}`, `${t.space.lg}`);those
  // land in `resolvers` and vanish from the snapshot, so the adapter
  // never sees the prop change.
  //
  // The adapter applies `compiled.resolvers` against `baseValues` at
  // render time to recover the actual values it should diff. Animation
  // and transition longhand keys that we already lifted into
  // `animations` / `transitions` are stripped here so the snapshot only
  // contains real style props.
  //
  // Only stash when an adapter would actually read it (animations /
  // transitions / starting-style present), so the common case stays
  // allocation-free.
  let baseValues: Dict<unknown> | undefined;
  if (animations !== null || transitions !== null || startingDecls.length > 0) {
    baseValues = {};
    for (const k in baseRaw) {
      if (ANIMATION_LONGHAND_KEYS.has(k) || TRANSITION_LONGHAND_KEYS.has(k)) continue;
      baseValues[k] = baseRaw[k];
    }
  }
  // Pass the resolved (static) portion through StyleSheet.create for
  // RN's shared-stylesheet registration. Dynamic values skip the sheet
  // (they're applied per-render and don't benefit from registration).
  const hasBaseStyleDecls = hasOwnKeys(resolvedBase);
  const base = hasBaseStyleDecls ? styleSheet.create({ generated: resolvedBase }).generated : {};
  // Single pass: partition conditional into pseudo-bearing and non-pseudo
  // subsets, so neither matchConditionals nor pseudoStylesForState
  // re-scans the other class on every render.
  const pseudoEntries: PseudoBearingConditionalStyle[] = [];
  const nonPseudoEntries: NonPseudoConditionalStyle[] = [];
  let pseudoReads = 0;
  for (let i = 0; i < conditional.length; i++) {
    const e = conditional[i];
    if (isNonPseudoConditionalStyle(e)) {
      nonPseudoEntries.push(e);
    } else {
      pseudoEntries.push(e);
      pseudoReads |= PSEUDO_BIT[e.type === 'pseudo' ? e.condition : e.pseudo];
      if (e.and !== undefined) {
        for (let j = 0; j < e.and.length; j++) pseudoReads |= PSEUDO_BIT[e.and[j].pseudo];
      }
    }
  }
  const hasPseudo = pseudoEntries.length > 0;
  const out: NativeStyles = {
    base,
    conditional,
    nonPseudoEntries,
    pseudoEntries,
    pseudoReads,
    keyframes,
    hasPseudo,
    // Filled below, once the scan can read the resolvers, `!important` layers and `var()` deferrals.
    publishesCascade: false,
  };
  if (specialCases !== null) out.specialCases = specialCases;
  if (colorScheme !== undefined) out.colorScheme = colorScheme;
  if (whenChains.length > 0) out.whenChains = whenChains;
  if (animations !== null) out.animations = animations;
  if (transitions !== null) out.transitions = transitions;
  if (baseValues !== undefined) out.baseValues = baseValues;
  if (startingDecls.length > 0) {
    // @starting-style decls are applied on the first render by the
    // animation adapter. Run resolvers here so theme sentinels / env() /
    // viewport units inside `@starting-style { … }` are render-time
    // resolvable just like base + conditional buckets.
    const { base: resolvedStarting, resolvers: startingResolvers } = processDecls(startingDecls);
    out.startingStyle = resolvedStarting;
    if (startingResolvers.length > 0) out.startingStyleResolvers = startingResolvers;
  }
  if (resolvers.length > 0) {
    out.resolvers = resolvers;
  }
  if (important !== null) out.important = important;
  if (importantResolvers !== null && importantResolvers.length > 0) {
    out.importantResolvers = importantResolvers;
  }
  if (customProperties !== null) out.customProperties = customProperties;
  if (varDeferred !== null && varDeferred.length > 0) out.varDeferred = varDeferred;
  if (containerInfo !== null) out.containerInfo = containerInfo;
  if (scrollTimeline !== null) out.scrollTimeline = scrollTimeline;
  if (viewTimeline !== null) out.viewTimeline = viewTimeline;
  if (scrollPadding !== null) out.scrollPadding = scrollPadding;
  if (scrollMargin !== null) out.scrollMargin = scrollMargin;
  if (grid.gridInfo !== null) out.gridInfo = grid.gridInfo;
  if (grid.gridSpan !== null) out.gridSpan = grid.gridSpan;
  if (grid.gridColumnStart !== null) out.gridColumnStart = grid.gridColumnStart;
  if (grid.gridColumnEnd !== null) out.gridColumnEnd = grid.gridColumnEnd;
  if (stickyInfo.sticky !== null) out.sticky = stickyInfo.sticky;
  if (stickyInfo.stickyTop !== undefined) out.stickyTop = stickyInfo.stickyTop;
  if (fixed) out.fixed = true;
  if (layerState.before !== null) out.before = layerState.before;
  if (layerState.after !== null) out.after = layerState.after;
  if (snapTarget !== null) out.snapTarget = snapTarget;
  if (anchorDecls.anchorName !== null) out.anchorName = anchorDecls.anchorName;
  if (anchorDecls.positionAnchor !== null) out.positionAnchor = anchorDecls.positionAnchor;
  if (fieldSizing !== null) out.fieldSizing = fieldSizing;
  const declared = scanDeclaredKeys(out, resolvedBase);
  out.publishesCascade = (declared & KeyClass.Cascade) !== 0 || out.colorScheme !== undefined;
  if (declared & KeyClass.Blend) out.blendLayerSlot = true;
  if (declared & KeyClass.Dimension && !(declared & KeyClass.Flex)) out.scrollerFlexPin = true;
  return out;
}

/** Bit flags: which render-time behavior a declared style key switches on. */
const KeyClass = {
  Blend: 2,
  Cascade: 1,
  Dimension: 4,
  Flex: 8,
} as const;

/**
 * Declared React Native style keys the render path reacts to. `font` is only
 * ever a `var()` deferral name, since the shorthand expands into the other keys
 * everywhere else.
 */
const KEY_CLASSES = new Map<string, number>([
  ['backgroundBlendMode', KeyClass.Blend],
  ['blockSize', KeyClass.Dimension],
  ['color', KeyClass.Cascade],
  ['colorScheme', KeyClass.Cascade],
  ['direction', KeyClass.Cascade],
  ['flex', KeyClass.Flex],
  ['flexGrow', KeyClass.Flex],
  ['font', KeyClass.Cascade],
  ['fontFamily', KeyClass.Cascade],
  ['fontSize', KeyClass.Cascade],
  ['fontStyle', KeyClass.Cascade],
  ['fontWeight', KeyClass.Cascade],
  ['height', KeyClass.Dimension],
  ['inlineSize', KeyClass.Dimension],
  ['letterSpacing', KeyClass.Cascade],
  ['lineHeight', KeyClass.Cascade],
  ['textAlign', KeyClass.Cascade],
  ['textTransform', KeyClass.Cascade],
  ['width', KeyClass.Dimension],
]);

/** The classes of the keys a style object declares (`in`, so an explicit `undefined` counts). */
function hasBackgroundImageUrl(value: unknown): boolean {
  if (typeof value !== 'string' || value.indexOf('(') === -1) return false;
  const lower = value.toLowerCase();
  return lower.includes('url(') || lower.includes('image-set(');
}

function objectKeyClasses(style: Dict<unknown> | undefined): number {
  let classes = 0;
  if (style === undefined) return classes;
  for (const key in style) {
    classes |= KEY_CLASSES.get(key) ?? 0;
    if (
      (key === 'backgroundImage' || key === 'experimental_backgroundImage') &&
      hasBackgroundImageUrl(style[key])
    ) {
      classes |= KeyClass.Blend;
    }
  }
  return classes;
}

/**
 * The classes of the keys an entry list names. `resolvers` and
 * `importantResolvers` entries are named by React Native key (`flexGrow`);
 * `varDeferred` entries keep the authored CSS name (`flex-grow`) for the
 * render-time `transformDecl`, so `deferred` compares them as `camelize` spells them.
 */
function listKeyClasses(
  list: ReadonlyArray<readonly [string, ...unknown[]]> | undefined,
  deferred: boolean
): number {
  let classes = 0;
  if (list === undefined) return classes;
  for (let i = 0; i < list.length; i++) {
    const key = deferred ? camelize(list[i][0]) : list[i][0];
    classes |= KEY_CLASSES.get(key) ?? 0;
    if (deferred && (key === 'backgroundImage' || key === 'background')) {
      classes |= KeyClass.Blend;
    }
  }
  return classes;
}

/**
 * OR of the {@link KeyClass} bits for every key a compiled output declares
 * in its base, `!important` layer, resolvers and `var()` deferrals, and (for
 * `Cascade` and `Blend` only; the scroller pin never reads a bucket) in each
 * conditional bucket's equivalents. Keyframes, transitions and `@starting-style`
 * never win the cascade, so they are not read. `resolvedBase` is the
 * pre-registration object, since `out.base` may be a registered StyleSheet id.
 */
function scanDeclaredKeys(out: NativeStyles, resolvedBase: Dict<unknown>): number {
  let classes =
    objectKeyClasses(resolvedBase) |
    objectKeyClasses(out.important) |
    listKeyClasses(out.resolvers, false) |
    listKeyClasses(out.importantResolvers, false) |
    listKeyClasses(out.varDeferred, true);
  let bucketClasses = 0;
  for (let i = 0; i < out.conditional.length; i++) {
    const bucket = out.conditional[i];
    bucketClasses |=
      objectKeyClasses(bucket.styles) |
      objectKeyClasses(bucket.important) |
      listKeyClasses(bucket.resolvers, false) |
      listKeyClasses(bucket.importantResolvers, false) |
      listKeyClasses(bucket.varDeferred, true);
  }
  if (out.whenChains !== undefined) {
    for (let i = 0; i < out.whenChains.length; i++) {
      const chain = out.whenChains[i];
      for (let j = 0; j < chain.length; j++) {
        const branch = chain[j];
        bucketClasses |=
          objectKeyClasses(branch.styles) |
          objectKeyClasses(branch.important) |
          listKeyClasses(branch.resolvers, false) |
          listKeyClasses(branch.importantResolvers, false) |
          listKeyClasses(branch.varDeferred, true);
      }
    }
  }
  classes |= bucketClasses & (KeyClass.Cascade | KeyClass.Blend);
  return classes;
}

function extractColorScheme(base: Dict<unknown>): 'light' | 'dark' | null | undefined {
  if (!('colorScheme' in base)) return undefined;
  const val = base.colorScheme;
  delete base.colorScheme;
  if (val === 'light' || val === 'dark' || val === null) return val;
  return undefined;
}

/**
 * Pull special-case keys out of the resolved base style object. Mutates
 * `base` to remove the lifted keys; returns the lifted bag (or `null` if
 * none). Called on `processDecls.base` (resolver-stripped) so values are
 * static (only the polyfills that emit primitives can produce these keys).
 */
function extractSpecialCases(base: Dict<unknown>): Dict<unknown> | null {
  let lifted: Dict<unknown> | null = null;
  for (const k in base) {
    if (SPECIAL_CASE_PROPS[k] !== undefined) {
      if (lifted === null) lifted = {};
      lifted[k] = base[k];
      delete base[k];
    }
  }
  return lifted;
}

/**
 * Detect the CSS `container-type` / `container-name` declarations in
 * the resolved base and lift them into structured metadata. A non-
 * `normal` `container-type` makes the element a container-query
 * containing block; the render path reads this to wrap the component
 * in `ContainerPublisher` and feed the resolved name into the
 * `ContainerContext` for descendants.
 *
 * Both declarations stay in `base`; RN's view-prop filter silently
 * drops unknown style keys, so they're harmless on iOS / Android. Auto-naming with the
 * component's `styledComponentId` happens at render time (the id
 * isn't known here at compile).
 */
function extractContainerInfo(base: Dict<unknown>): { type: string; explicitName?: string } | null {
  const type = base.containerType;
  if (typeof type !== 'string' || type === 'normal') return null;
  const explicitName = typeof base.containerName === 'string' ? base.containerName : undefined;
  return explicitName !== undefined ? { type, explicitName } : { type };
}

/**
 * Lift `anchor-name` / `position-anchor` declarations off the style
 * object (RN's validator doesn't know them). `anchor-name` drives the
 * render-time anchor rect publisher; `position-anchor` becomes the
 * implicit target for anchor functions. Mutates `base`.
 */
function extractAnchorDecls(base: Dict<unknown>): {
  anchorName: string | null;
  positionAnchor: string | null;
} {
  let anchorName: string | null = null;
  let positionAnchor: string | null = null;
  const an = base.anchorName;
  if (an !== undefined) {
    delete base.anchorName;
    if (typeof an === 'string' && an.startsWith('--')) anchorName = an;
  }
  const pa = base.positionAnchor;
  if (pa !== undefined) {
    delete base.positionAnchor;
    if (typeof pa === 'string' && pa.startsWith('--')) positionAnchor = pa;
  }
  return { anchorName, positionAnchor };
}

/**
 * Lift `position: sticky` into `NativeStyles.sticky`. React Native's
 * layout engine has no sticky position; the behavior is implemented by
 * the parent styled ScrollView via `stickyHeaderIndices`, so the
 * declaration must not reach RN's style validator. The element behaves
 * as relative when not stuck (RN's default), matching the spec's
 * "identical to relative, except..." framing. Mutates `base`.
 */
function extractSticky(base: Dict<unknown>): {
  sticky: true | null;
  stickyTop: number | undefined;
} {
  if (base.position !== 'sticky') return { sticky: null, stickyTop: undefined };
  delete base.position;
  const stickyTop =
    typeof base.top === 'number' && Number.isFinite(base.top) ? base.top : undefined;
  if (stickyTop !== undefined) delete base.top;
  return { sticky: true, stickyTop };
}

function extractFixed(base: Dict<unknown>, important: Dict<unknown> | null): boolean {
  let fixed = false;
  if (base.position === 'fixed') {
    base.position = 'absolute';
    fixed = true;
  }
  if (important !== null && important.position === 'fixed') {
    important.position = 'absolute';
    fixed = true;
  }
  return fixed;
}

function sanitizeConditionalFixed(layer: Dict<unknown> | null | undefined): void {
  if (layer == null || layer.position !== 'fixed') return;
  delete layer.position;
  if (__DEV__) {
    warnOnce(
      'native-position-fixed-conditional',
      '`position: fixed` inside a conditional rule is not supported on React Native and was ignored. Move `position: fixed` to the component base style or render a separate fixed component conditionally.'
    );
  }
}

function extractScrollEdges(
  base: Dict<unknown>,
  key: '__scScrollPadding' | '__scScrollMargin'
): ScrollEdges | null {
  const val = base[key];
  if (val === undefined) return null;
  delete base[key];
  if (val === null || typeof val !== 'object') return null;
  const o = val as Record<string, unknown>;
  return {
    bottom: typeof o.bottom === 'number' ? o.bottom : 0,
    left: typeof o.left === 'number' ? o.left : 0,
    right: typeof o.right === 'number' ? o.right : 0,
    top: typeof o.top === 'number' ? o.top : 0,
  };
}

function extractViewTimeline(base: Dict<unknown>): ViewTimelineDecl | null {
  const name = base.viewTimelineName;
  const axis = base.viewTimelineAxis;
  const inset = base.viewTimelineInset;
  if (name === undefined && axis === undefined && inset === undefined) return null;
  delete base.viewTimelineName;
  delete base.viewTimelineAxis;
  delete base.viewTimelineInset;
  const firstName = Array.isArray(name) ? name[0] : name;
  const firstAxis = Array.isArray(axis) ? axis[0] : axis;
  const firstInset = Array.isArray(inset) ? inset[0] : inset;
  if (typeof firstName !== 'string' || firstName === 'none') return null;
  return {
    axis: typeof firstAxis === 'string' ? (firstAxis as TimelineAxis) : 'block',
    inset: typeof firstInset === 'string' ? firstInset : null,
    name: firstName,
  };
}

/**
 * Lift the `scroll-snap-align` / `scroll-snap-stop` sentinels emitted by
 * the scroll polyfills into `NativeStyles.snapTarget`. At render the
 * child registers its measured layout with the nearest styled scroll
 * container, which derives `snapToOffsets` from its aligned children.
 * Mutates `base` to remove the sentinel keys.
 */
function extractSnapTarget(base: Dict<unknown>): { align: string; stop: boolean } | null {
  const align = base.__scSnapAlign;
  const stop = base.__scSnapStop;
  if (align === undefined && stop === undefined) return null;
  delete base.__scSnapAlign;
  delete base.__scSnapStop;
  // `scroll-snap-stop: always` without an alignment defines no snap
  // position of its own (align initial is `none`), so there is nothing
  // to register; the stop only matters on actual snap targets.
  if (typeof align !== 'string') return null;
  return { align, stop: stop === true };
}

/**
 * Lift `scroll-timeline-name` / `-axis` declarations into
 * `NativeStyles.scrollTimeline`. One named timeline per scroller is
 * supported; declarations of multiple names keep the first (dev warn).
 * Mutates `base` to remove the keys.
 */
function extractScrollTimeline(base: Dict<unknown>): { name: string; axis: TimelineAxis } | null {
  const name = base.scrollTimelineName;
  const axis = base.scrollTimelineAxis;
  if (name === undefined && axis === undefined) return null;
  delete base.scrollTimelineName;
  delete base.scrollTimelineAxis;
  const firstName = Array.isArray(name) ? name[0] : name;
  const firstAxis = Array.isArray(axis) ? axis[0] : axis;
  if (__DEV__ && Array.isArray(name) && name.length > 1) {
    warnOnce(
      'native-scroll-timeline-multiple',
      'Multiple `scroll-timeline-name` values were declared on one component, and only the first is used. Split the scrollable areas into separate components to declare more timelines.',
      String(firstName)
    );
  }
  if (typeof firstName !== 'string' || firstName === 'none') return null;
  return {
    name: firstName,
    axis: typeof firstAxis === 'string' ? (firstAxis as TimelineAxis) : 'block',
  };
}

/**
 * Lift the native-only grid sentinels (`__scGridContainer` /
 * `__scGridColumns` / `__scGridSpan`) out of the resolved base.
 *
 * A grid container needs both `__scGridContainer` (from `display: grid`)
 * and `__scGridColumns` (from a supported `grid-template-columns` track
 * list) to size its children. A container with no template still renders
 * (it lays out as a wrapping flex row), but it can't compute per-child
 * widths, so it warns and produces no `gridInfo`. The sentinels are
 * always removed so RN's style validator never sees them.
 */
function extractGrid(base: Dict<unknown>): {
  gridColumnEnd: number | null;
  gridColumnStart: number | null;
  gridInfo: { columns: number; rows?: number[]; template?: GridTemplate } | null;
  gridSpan: number | null;
} {
  const isContainer = base.__scGridContainer === true;
  const columns = base.__scGridColumns;
  const template = base.__scGridTemplate as GridTemplate | undefined;
  const rows = base.__scGridRows;
  const colStart = base.__scGridColumnStart;
  const colEnd = base.__scGridColumnEnd;
  const span = base.__scGridSpan;
  delete base.__scGridContainer;
  delete base.__scGridColumns;
  delete base.__scGridTemplate;
  delete base.__scGridRows;
  delete base.__scGridColumnStart;
  delete base.__scGridColumnEnd;
  delete base.__scGridSpan;
  let gridInfo: { columns: number; rows?: number[]; template?: GridTemplate } | null = null;
  if (isContainer) {
    const validCols = typeof columns === 'number' && columns >= 1 ? columns : null;
    if (validCols !== null || template !== undefined) {
      const derivedCols =
        validCols !== null
          ? validCols
          : template !== undefined && template.kind === 'tracks'
            ? template.tracks.length
            : 0;
      gridInfo = { columns: derivedCols };
      if (template !== undefined) gridInfo.template = template;
      if (Array.isArray(rows) && rows.every(r => typeof r === 'number')) {
        gridInfo.rows = rows;
      }
    } else if (__DEV__) {
      warnOnce(
        'native-grid-missing-template',
        'a `display: grid` container has no supported `grid-template-columns` track list, so React Native cannot size its children. The container renders as a wrapping flex row. Add `grid-template-columns: repeat(N, 1fr)` (or an equal `1fr` track list) to lay out columns.'
      );
    }
  }
  const gridSpan = typeof span === 'number' && span >= 1 ? span : null;
  const gridColumnStart = typeof colStart === 'number' && colStart >= 1 ? colStart : null;
  const gridColumnEnd = typeof colEnd === 'number' && colEnd >= 1 ? colEnd : null;
  return { gridColumnEnd, gridColumnStart, gridInfo, gridSpan };
}

/**
 * Pull `fieldSizing` out of the resolved base into a top-level
 * `NativeStyles.fieldSizing` flag. Only `content` triggers runtime work;
 * `fixed` is the platform default and is a no-op.
 *
 * Mutates `base` to remove the key so RN's style validator doesn't
 * warn about an unknown property.
 */
function extractFieldSizing(base: Dict<unknown>): 'content' | null {
  const fs = base.fieldSizing;
  if (fs === undefined) return null;
  delete base.fieldSizing;
  return fs === 'content' ? 'content' : null;
}

const DEFAULT_EASING: EasingDescriptor = {
  kind: 'cubic-bezier',
  p: [0.25, 0.1, 0.25, 1],
};

/**
 * Per-descriptor extraction recipe: longhand → descriptor field mapping
 * with the spec-default for each field. The driving longhand (the one
 * whose list length determines the descriptor count under coordinating-
 * list semantics) is the FIRST entry; absence of that longhand means
 * "no descriptors."
 */
const ANIMATION_RECIPE: ExtractRecipe<AnimationDescriptor> = [
  ['animationName', 'name', undefined], // required driver
  ['animationDuration', 'durationMs', 0],
  ['animationTimingFunction', 'timingFunction', DEFAULT_EASING],
  ['animationDelay', 'delayMs', 0],
  ['animationIterationCount', 'iterationCount', 1],
  ['animationDirection', 'direction', 'normal'],
  ['animationFillMode', 'fillMode', 'none'],
  ['animationPlayState', 'playState', 'running'],
  ['animationComposition', 'composition', 'replace'],
  ['animationRangeStart', 'rangeStart', 'normal'],
  ['animationRangeEnd', 'rangeEnd', 'normal'],
  ['animationTimeline', 'timeline', AUTO_TIMELINE],
];

const TRANSITION_RECIPE: ExtractRecipe<TransitionDescriptor> = [
  // `transition-property` defaults to 'all' when omitted (per spec).
  ['transitionProperty', 'property', 'all'],
  ['transitionDuration', 'durationMs', 0],
  ['transitionTimingFunction', 'timingFunction', DEFAULT_EASING],
  ['transitionDelay', 'delayMs', 0],
  ['transitionBehavior', 'behavior', 'normal'],
];

type ExtractRecipe<T> = ReadonlyArray<[string, keyof T, unknown]>;

function extractAnimations(base: Dict<unknown>): AnimationDescriptor[] | null {
  return extractDescriptors(base, ANIMATION_RECIPE);
}

function extractTransitions(base: Dict<unknown>): TransitionDescriptor[] | null {
  const out = extractDescriptors(base, TRANSITION_RECIPE);
  if (out === null) return null;
  // Normalise transition properties to the runtime key (camelCase +
  // passthrough rename) so the adapter's `transitionsByProp` lookup
  // matches against `baseValues` keys directly.
  for (let i = 0; i < out.length; i++) {
    out[i].property = toRuntimeKey(out[i].property) as TransitionDescriptor['property'];
  }
  return out;
}

/**
 * Lift CSS longhand keys out of `base` and assemble them into one or
 * more descriptors per the recipe. The first entry in the recipe is
 * the "driver" longhand whose list length determines the descriptor
 * count; the rest cycle to match (coordinating-list semantics).
 *
 * `base` is mutated in place (keys are deleted as they're consumed).
 * Returns `null` when no recipe longhand is present.
 */
function extractDescriptors<T extends object>(
  base: Dict<unknown>,
  recipe: ExtractRecipe<T>
): T[] | null {
  let any = false;
  for (let i = 0; i < recipe.length; i++) {
    if (recipe[i][0] in base) {
      any = true;
      break;
    }
  }
  if (!any) return null;

  const lists: (unknown[] | null)[] = new Array(recipe.length);
  for (let i = 0; i < recipe.length; i++) {
    lists[i] = arrayify(base[recipe[i][0]]);
    delete base[recipe[i][0]];
  }

  // The driver list (recipe[0]) determines the descriptor count. When
  // its longhand was absent, we fall back to the recipe's default
  // wrapped in a single-entry list so callers like `transition` (which
  // can elide `transition-property` and default to `'all'`) still
  // produce one descriptor.
  const driver = lists[0] ?? [recipe[0][2]];
  if (driver.length === 0) return null;

  const out: T[] = [];
  for (let i = 0; i < driver.length; i++) {
    const desc = {} as T;
    for (let j = 0; j < recipe.length; j++) {
      const list = j === 0 ? driver : lists[j];
      desc[recipe[j][1]] = pickCycled(list, i, recipe[j][2]) as T[keyof T];
    }
    out.push(desc);
  }
  return out;
}

/**
 * Convert a CSS-side property name (kebab-case, e.g. `background-image`)
 * into the runtime key the host platform uses on the style object
 * (camelCase + passthrough rename, e.g. `experimental_backgroundImage`).
 * Centralised here so the animation adapter can match descriptor
 * properties against compiled `baseValues` keys directly, without
 * per-lookup case translation.
 *
 * Dual-emit passthrough props return the primary (native) key.
 *
 * `'all'` and `'none'` pass through; the adapter treats them as
 * sentinels rather than real prop names.
 */
function toRuntimeKey(prop: string): string {
  if (prop === 'all' || prop === 'none') return prop;
  const camel = camelize(prop);
  return getPrimaryPassthroughKey(camel) ?? camel;
}

function arrayify(v: unknown): unknown[] | null {
  if (v === undefined) return null;
  return Array.isArray(v) ? v : [v];
}

function pickCycled(list: unknown[] | null, i: number, fallback: unknown): unknown {
  if (list === null || list.length === 0) return fallback;
  return list[i % list.length];
}

/** Returns true if the object has at least one enumerable key. */
export function hasOwnKeys(o: object): boolean {
  for (const _k in o) {
    void _k;
    return true;
  }
  return false;
}

function removeResolverByKey(list: Array<[string, Resolver]> | null, key: string): void {
  if (list === null) return;
  for (let i = list.length - 1; i >= 0; i--) {
    if (list[i][0] === key) list.splice(i, 1);
  }
}

/**
 * Single-pass: transform every Decl, split resolver-bearing values from
 * static ones, keep the full pre-split form for the animation adapter's
 * `baseValues` diff snapshot. Replaces the v7-early `pairsToObject` +
 * `extractResolvers` two-walk pipeline.
 *
 * Per-decl dispatch:
 * - Static Decls (no `dyn`): the precomputed `transformDecl` partial lives
 *   in `staticDeclCache` (WeakMap keyed on the AST node), populated lazily
 *   on first touch. Subsequent renders splat the cached object directly,
 *   skipping the camelize / shorthand / polyfill work.
 * - Dynamic Decls (substituted values change per render after `fillAst`):
 *   route through the string-keyed `pairCache` (whole-Map flush at
 *   `PAIR_CACHE_LIMIT`, working set bounded to dynamic decls only).
 *
 * Outputs:
 * - `raw` is the complete RN-side form (sentinel values intact). Used only
 *   for `baseValues` snapshotting on top-level base. Callers that don't
 *   need it (conditional buckets, keyframes, starting-style) get it as a
 *   no-op extra reference and let GC reclaim it.
 * - `base` is the resolver-stripped form: ready to pass through
 *   `StyleSheet.create` since every value is statically renderable.
 * - `resolvers` is the per-key resolver list; the render path applies
 *   each against the active `ResolveEnv` and overlays onto `base`.
 */
// `important` lowercase char codes for the case-insensitive tail compare.
const IMPORTANT_LOWER = [0x69, 0x6d, 0x70, 0x6f, 0x72, 0x74, 0x61, 0x6e, 0x74];

/**
 * Locate the `!` delimiter of a trailing `!important` annotation. The
 * `!` and the `important` ident are separate tokens with optional
 * whitespace between them. Returns the index of `!`, or `-1` when
 * absent. Case-insensitive on the ident, no allocation.
 */
function findImportantStart(value: string): number {
  // Fast bail: most decl values don't contain `!`. One string indexOf
  // skips the whitespace trim + case-folded compare for the common case.
  if (value.indexOf('!') === -1) return -1;
  let end = value.length;
  while (end > 0 && isWS(value.charCodeAt(end - 1))) end--;
  if (end < 9) return -1;
  for (let k = 0; k < 9; k++) {
    let c = value.charCodeAt(end - 9 + k);
    if (c >= 0x41 && c <= 0x5a) c += UPPER_TO_LOWER;
    if (c !== IMPORTANT_LOWER[k]) return -1;
  }
  // Skip any whitespace between `!` and `important`.
  let bangPos = end - 10;
  while (bangPos >= 0 && isWS(value.charCodeAt(bangPos))) bangPos--;
  if (bangPos < 0 || value.charCodeAt(bangPos) !== 0x21) return -1;
  return bangPos;
}

/** Strip a trailing `!important` and trim whitespace. Returns the
 *  original `value` reference when no change is needed. */
function stripImportant(value: string): string {
  const bangPos = findImportantStart(value);
  let end;
  if (bangPos !== -1) {
    end = bangPos;
    while (end > 0 && isWS(value.charCodeAt(end - 1))) end--;
  } else {
    end = value.length;
    while (end > 0 && isWS(value.charCodeAt(end - 1))) end--;
  }
  let start = 0;
  while (start < end && isWS(value.charCodeAt(start))) start++;
  return start === 0 && end === value.length ? value : value.substring(start, end);
}

/** Attach optional resolvers + important + importantResolvers +
 *  varDeferred from a processDecls output to a freshly-built bucket
 *  entry. */
function attachBucketExtras(
  entry: ConditionalStyle,
  resolvers: Array<[string, Resolver]>,
  important: Dict<unknown> | null,
  importantResolvers: Array<[string, Resolver]> | null,
  varDeferred: Array<[string, string, boolean]> | null
): void {
  if (resolvers.length > 0) entry.resolvers = resolvers;
  if (important !== null) entry.important = important;
  if (importantResolvers !== null && importantResolvers.length > 0) {
    entry.importantResolvers = importantResolvers;
  }
  if (varDeferred !== null && varDeferred.length > 0) entry.varDeferred = varDeferred;
}

const FOLDABLE_SENTINEL_KEYS: ReadonlySet<string> = new Set([
  'transform',
  PERSPECTIVE_SENTINEL_KEY,
  TRANSLATE_SENTINEL_KEY,
  ROTATE_SENTINEL_KEY,
  SCALE_SENTINEL_KEY,
  BOX_SHADOW_OFFSET_SENTINEL,
  BOX_SHADOW_BLUR_SENTINEL,
  BOX_SHADOW_SPREAD_SENTINEL,
  BOX_SHADOW_COLOR_SENTINEL,
  BOX_SHADOW_POSITION_SENTINEL,
  BG_POS_X_SENTINEL,
  BG_POS_Y_SENTINEL,
  BG_REPEAT_X_SENTINEL,
  BG_REPEAT_Y_SENTINEL,
  OVERFLOW_X_SENTINEL_KEY,
  OVERFLOW_Y_SENTINEL_KEY,
  CORNER_SQUARE_SENTINEL_KEY,
]);

const FOLDED_OUTPUT_KEYS = [
  'transform',
  'boxShadow',
  'experimental_backgroundPosition',
  'backgroundPosition',
  'experimental_backgroundRepeat',
  'backgroundRepeat',
  'overflow',
] as const;

function finalizeLayerSentinels(raw: Dict<unknown>, layer: Dict<unknown>): void {
  foldTransformSentinels(raw, layer);
  foldBoxShadowLonghands(raw, layer);
  foldBackgroundAxisLonghands(raw, layer);
  foldOverflowAxes(raw, layer);
  foldCornerShapeSquare(raw, layer);
}

function isCssIdentChar(c: number): boolean {
  return (
    (c >= 0x41 && c <= 0x5a) ||
    (c >= 0x61 && c <= 0x7a) ||
    (c >= 0x30 && c <= 0x39) ||
    c === 0x5f ||
    c === 0x2d ||
    c >= 0x80
  );
}

function skipUrlSpan(value: string, openParenIdx: number): number {
  const len = value.length;
  let depth = 1;
  let i = openParenIdx + 1;
  while (i < len && depth > 0) {
    const c = value.charCodeAt(i);
    if (c === 0x5c) {
      i += 2;
      continue;
    }
    if (c === 0x22 || c === 0x27) {
      const quote = c;
      i++;
      while (i < len) {
        const d = value.charCodeAt(i);
        if (d === 0x5c) {
          i += 2;
          continue;
        }
        if (d === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (c === 0x28) depth++;
    else if (c === 0x29) depth--;
    i++;
  }
  return i;
}

function normalizeUnquotedVarCase(value: string): string | null {
  if (value.indexOf('(') === -1) return null;
  const len = value.length;
  let found = false;
  let out = '';
  let last = 0;
  let i = 0;
  while (i < len) {
    const c = value.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      const quote = c;
      i++;
      while (i < len) {
        const d = value.charCodeAt(i);
        if (d === 0x5c) {
          i += 2;
          continue;
        }
        if (d === quote) {
          i++;
          break;
        }
        i++;
      }
      continue;
    }
    if (
      i + 3 < len &&
      (c | 0x20) === 0x75 /* u */ &&
      (value.charCodeAt(i + 1) | 0x20) === 0x72 /* r */ &&
      (value.charCodeAt(i + 2) | 0x20) === 0x6c /* l */ &&
      value.charCodeAt(i + 3) === 0x28 /* ( */ &&
      (i === 0 || !isCssIdentChar(value.charCodeAt(i - 1)))
    ) {
      i = skipUrlSpan(value, i + 3);
      continue;
    }
    if (
      i + 3 < len &&
      (c | 0x20) === 0x76 /* v */ &&
      (value.charCodeAt(i + 1) | 0x20) === 0x61 /* a */ &&
      (value.charCodeAt(i + 2) | 0x20) === 0x72 /* r */ &&
      value.charCodeAt(i + 3) === 0x28 /* ( */ &&
      (i === 0 || !isCssIdentChar(value.charCodeAt(i - 1)))
    ) {
      found = true;
      if (c !== 0x76 || value.charCodeAt(i + 1) !== 0x61 || value.charCodeAt(i + 2) !== 0x72) {
        out += value.slice(last, i) + 'var';
        last = i + 3;
      }
      i += 4;
      continue;
    }
    i++;
  }
  if (!found) return null;
  return last === 0 ? value : out + value.slice(last);
}

const FOLDABLE_GROUP_BY_PROP: Readonly<Record<string, number>> = {
  'background-position-x': 3,
  'background-position-y': 3,
  'background-repeat-x': 4,
  'background-repeat-y': 4,
  'box-shadow-blur': 2,
  'box-shadow-color': 2,
  'box-shadow-offset': 2,
  'box-shadow-position': 2,
  'box-shadow-spread': 2,
  'overflow-x': 5,
  'overflow-y': 5,
  perspective: 1,
  rotate: 1,
  scale: 1,
  transform: 1,
  translate: 1,
};

const FOLDABLE_GROUP_KEYS: Readonly<Record<number, readonly string[]>> = {
  1: [
    PERSPECTIVE_SENTINEL_KEY,
    TRANSLATE_SENTINEL_KEY,
    ROTATE_SENTINEL_KEY,
    SCALE_SENTINEL_KEY,
    'transform',
  ],
  2: [
    BOX_SHADOW_OFFSET_SENTINEL,
    BOX_SHADOW_BLUR_SENTINEL,
    BOX_SHADOW_SPREAD_SENTINEL,
    BOX_SHADOW_COLOR_SENTINEL,
    BOX_SHADOW_POSITION_SENTINEL,
  ],
  3: [BG_POS_X_SENTINEL, BG_POS_Y_SENTINEL],
  4: [BG_REPEAT_X_SENTINEL, BG_REPEAT_Y_SENTINEL],
  5: [OVERFLOW_X_SENTINEL_KEY, OVERFLOW_Y_SENTINEL_KEY],
};

function clearFoldableGroup(
  group: number,
  raw: Dict<unknown>,
  base: Dict<unknown>,
  important: Dict<unknown> | null,
  resolvers: Array<[string, Resolver]>,
  importantResolvers: Array<[string, Resolver]> | null
): void {
  const keys = FOLDABLE_GROUP_KEYS[group];
  if (keys === undefined) return;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    delete raw[k];
    delete base[k];
    if (important !== null) delete important[k];
  }
  if (group === 1) {
    for (let i = resolvers.length - 1; i >= 0; i--) {
      if (resolvers[i][0] === 'transform') resolvers.splice(i, 1);
    }
    if (importantResolvers !== null) {
      for (let i = importantResolvers.length - 1; i >= 0; i--) {
        if (importantResolvers[i][0] === 'transform') importantResolvers.splice(i, 1);
      }
    }
  }
}

function processDecls(decls: StaticDeclNode[]): {
  raw: Dict<unknown>;
  base: Dict<unknown>;
  resolvers: Array<[string, Resolver]>;
  important: Dict<unknown> | null;
  importantResolvers: Array<[string, Resolver]> | null;
  customProperties: Map<string, string> | null;
  varDeferred: Array<[string, string, boolean]> | null;
} {
  const raw: Dict<unknown> = {};
  const base: Dict<unknown> = {};
  const resolvers: Array<[string, Resolver]> = [];
  let important: Dict<unknown> | null = null;
  let importantResolvers: Array<[string, Resolver]> | null = null;
  let customProperties: Map<string, string> | null = null;
  let importantCustomProps: Set<string> | null = null;
  let varDeferred: Array<[string, string, boolean]> | null = null;
  let hasFoldableKey = false;
  let varFoldableMask = 0;
  for (let i = 0; i < decls.length; i++) {
    const decl = decls[i];
    let partial: Dict<unknown>;
    const { prop } = decl;
    let { value } = decl;
    if (prop.charCodeAt(0) === 0x2d && prop.charCodeAt(1) === 0x2d) {
      if (prop.length === 2) continue;
      const isCustomImportant = findImportantStart(value) !== -1;
      if (!isCustomImportant && importantCustomProps !== null && importantCustomProps.has(prop)) {
        continue;
      }
      if (isCustomImportant) {
        if (importantCustomProps === null) importantCustomProps = new Set();
        importantCustomProps.add(prop);
      }
      const cleaned = stripImportant(value);
      if (customProperties === null) customProperties = new Map();
      customProperties.set(
        prop,
        cleaned.toLowerCase() === 'initial' ? CUSTOM_PROP_INITIAL : cleaned
      );
      continue;
    }
    const bangPos = findImportantStart(value);
    const isImportant = bangPos !== -1;
    if (isImportant) {
      value = stripImportant(value);
    }
    const normalizedVar = normalizeUnquotedVarCase(value);
    if (normalizedVar !== null) {
      const group = FOLDABLE_GROUP_BY_PROP[prop.toLowerCase()];
      if (group !== undefined) varFoldableMask |= 1 << group;
      if (varDeferred === null) varDeferred = [];
      varDeferred.push([prop, normalizedVar, isImportant]);
      continue;
    }
    if (decl.dyn === true) {
      let inner = pairCache.get(prop);
      const hit = inner !== undefined ? inner.get(value) : undefined;
      if (hit !== undefined) {
        partial = hit;
      } else {
        partial = transformDecl(prop, value);
        if (pairCacheSize >= PAIR_CACHE_LIMIT) {
          pairCache = new Map();
          pairCacheSize = 0;
          inner = undefined;
        }
        if (inner === undefined) {
          inner = new Map();
          pairCache.set(prop, inner);
        }
        inner.set(value, partial);
        pairCacheSize++;
      }
    } else {
      const cached = staticDeclCache.get(decl);
      if (cached !== undefined) {
        partial = cached;
      } else {
        partial = transformDecl(prop, value);
        staticDeclCache.set(decl, partial);
      }
    }
    for (const k in partial) {
      let v = partial[k];
      if (FOLDABLE_SENTINEL_KEYS.has(k)) {
        hasFoldableKey = true;
        raw[k] = v;
        if (isImportant) {
          if (important === null) important = {};
          important[k] = v;
        } else {
          base[k] = v;
        }
        continue;
      }
      if (
        (k === '__scScrollPadding' || k === '__scScrollMargin') &&
        v !== null &&
        typeof v === 'object'
      ) {
        const prevLayer = isImportant ? important : base;
        const prev = prevLayer !== null ? prevLayer[k] : undefined;
        if (prev !== null && typeof prev === 'object') {
          v = { ...(prev as Dict<unknown>), ...(v as Dict<unknown>) };
        }
      }
      raw[k] = v;
      const r = buildResolver(v, k);
      if (isImportant) {
        if (important === null) important = {};
        if (r !== null) {
          delete important[k];
          if (importantResolvers === null) importantResolvers = [];
          else removeResolverByKey(importantResolvers, k);
          importantResolvers.push([k, r]);
        } else {
          removeResolverByKey(importantResolvers, k);
          important[k] = v;
        }
        continue;
      }
      if (r !== null) {
        delete base[k];
        removeResolverByKey(resolvers, k);
        resolvers.push([k, r]);
      } else {
        removeResolverByKey(resolvers, k);
        base[k] = v;
      }
    }
  }
  if (varFoldableMask !== 0) {
    for (let g = 1; g <= 5; g++) {
      if ((varFoldableMask & (1 << g)) !== 0) {
        clearFoldableGroup(g, raw, base, important, resolvers, importantResolvers);
      }
    }
    const orderedDeferred: Array<[string, string, boolean]> = [];
    for (let i = 0; i < decls.length; i++) {
      const { prop } = decls[i];
      if (prop.charCodeAt(0) === 0x2d && prop.charCodeAt(1) === 0x2d) continue;
      let { value } = decls[i];
      const isImportant = findImportantStart(value) !== -1;
      if (isImportant) value = stripImportant(value);
      const normalizedVar = normalizeUnquotedVarCase(value);
      if (normalizedVar !== null) {
        orderedDeferred.push([prop, normalizedVar, isImportant]);
        continue;
      }
      const group = FOLDABLE_GROUP_BY_PROP[prop.toLowerCase()];
      if (group !== undefined && (varFoldableMask & (1 << group)) !== 0) {
        orderedDeferred.push([prop, value, isImportant]);
      }
    }
    varDeferred = orderedDeferred;
  }
  if (hasFoldableKey) {
    finalizeLayerSentinels(raw, base);
    for (let i = 0; i < FOLDED_OUTPUT_KEYS.length; i++) {
      const k = FOLDED_OUTPUT_KEYS[i];
      if (k in base) {
        const r = buildResolver(base[k], k);
        if (r !== null) {
          resolvers.push([k, r]);
          delete base[k];
        }
      }
    }
    if (important !== null) {
      finalizeLayerSentinels(raw, important);
      for (let i = 0; i < FOLDED_OUTPUT_KEYS.length; i++) {
        const k = FOLDED_OUTPUT_KEYS[i];
        if (k in important) {
          const r = buildResolver(important[k], k);
          if (r !== null) {
            if (importantResolvers === null) importantResolvers = [];
            importantResolvers.push([k, r]);
            delete important[k];
          }
        }
      }
    }
  }
  return { raw, base, resolvers, important, importantResolvers, customProperties, varDeferred };
}

/**
 * Render-time companion to {@link buildResolver}. Walks every
 * `[prop, rawValue]` pair in `compiled.varDeferred`, substitutes
 * `var()` references against the cascade-published custom-property map,
 * and re-runs `transformDecl` on the substituted text so shorthands
 * expand exactly as if the substituted value had been authored
 * literally. Returns the merged partial dict; the caller layers it on
 * top of the static base before composing user style.
 */
export function applyVarDeferred(
  varDeferred: ReadonlyArray<readonly [string, string, boolean?]>,
  customProperties: ReadonlyMap<string, string> | null,
  own?: ReadonlyMap<string, string> | null,
  env?: ResolveEnv
): { normal: Dict<unknown> | null; important: Dict<unknown> | null } {
  let normal: Dict<unknown> | null = null;
  let important: Dict<unknown> | null = null;
  let hasFoldableKey = false;
  for (let i = 0; i < varDeferred.length; i++) {
    const entry = varDeferred[i];
    const prop = entry[0];
    const rawValue = entry[1];
    const isImportant = entry[2] === true;
    const normalized = normalizeUnquotedVarCase(rawValue) ?? rawValue;
    const substituted = substituteVars(normalized, customProperties, undefined, own);
    if (substituted === null) {
      if (__DEV__) warnIfNativeCssVar(prop, rawValue);
      continue;
    }
    if (substituted === '' || substituted.trim() === '') continue;
    const partial = transformDecl(prop, substituted);
    const out = isImportant ? (important ??= {}) : (normal ??= {});
    for (const k in partial) {
      if (!hasFoldableKey && FOLDABLE_SENTINEL_KEYS.has(k)) hasFoldableKey = true;
      out[k] = partial[k];
    }
  }
  if (hasFoldableKey) {
    if (normal !== null) finalizeLayerSentinels(normal, normal);
    if (important !== null) finalizeLayerSentinels(important, important);
  }
  if (env !== undefined) {
    if (normal !== null) {
      for (const k in normal) {
        const r = buildResolver(normal[k], k);
        if (r !== null) {
          const resolved = r(env);
          if (resolved !== null) normal[k] = resolved;
          else delete normal[k];
        }
      }
    }
    if (important !== null) {
      for (const k in important) {
        const r = buildResolver(important[k], k);
        if (r !== null) {
          const resolved = r(env);
          if (resolved !== null) important[k] = resolved;
          else delete important[k];
        }
      }
    }
  }
  return { normal, important };
}

function parseMatrix3d(value: string): number[] | null {
  const trimmed = value.trim();
  if (trimmed.length < 11) return null;
  const c0 = trimmed.charCodeAt(0) | 0x20;
  if (c0 !== 0x6d /* m */) return null;
  const tokens = tokenize(trimmed);
  if (tokens.length !== 1) return null;
  const fn = tokens[0];
  if (fn.kind !== TokenKind.Function || fn.name !== 'matrix3d') return null;
  const argTokens = tokenize(fn.args);
  const nums: number[] = [];
  let expectNumber = true;
  for (let i = 0; i < argTokens.length; i++) {
    const t = argTokens[i];
    if (expectNumber) {
      if (t.kind !== TokenKind.Number || !Number.isFinite(t.value)) return null;
      nums.push(t.value);
      expectNumber = false;
    } else {
      if (t.kind !== TokenKind.Comma) return null;
      expectNumber = true;
    }
  }
  return !expectNumber && nums.length === 16 ? nums : null;
}

function foldTransformSentinels(raw: Dict<unknown>, layer: Dict<unknown>): void {
  const persp = layer[PERSPECTIVE_SENTINEL_KEY];
  const translate = layer[TRANSLATE_SENTINEL_KEY];
  const rotate = layer[ROTATE_SENTINEL_KEY];
  const scale = layer[SCALE_SENTINEL_KEY];
  const hasSentinel =
    persp !== undefined || translate !== undefined || rotate !== undefined || scale !== undefined;

  if (hasSentinel) {
    delete layer[PERSPECTIVE_SENTINEL_KEY];
    delete raw[PERSPECTIVE_SENTINEL_KEY];
    delete layer[TRANSLATE_SENTINEL_KEY];
    delete raw[TRANSLATE_SENTINEL_KEY];
    delete layer[ROTATE_SENTINEL_KEY];
    delete raw[ROTATE_SENTINEL_KEY];
    delete layer[SCALE_SENTINEL_KEY];
    delete raw[SCALE_SENTINEL_KEY];
  }

  const existing = layer.transform;
  if (!hasSentinel) {
    if (typeof existing === 'string') {
      const matrix = parseMatrix3d(existing);
      if (matrix !== null) {
        const arrayForm = [{ matrix }];
        layer.transform = arrayForm;
        raw.transform = arrayForm;
      }
    }
    return;
  }

  const parts: string[] = [];
  if (typeof persp === 'string' && persp !== 'none') parts.push(persp);
  if (typeof translate === 'string' && translate !== 'none') parts.push(translate);
  if (typeof rotate === 'string' && rotate !== 'none') parts.push(rotate);
  if (typeof scale === 'string' && scale !== 'none') parts.push(scale);
  if (typeof existing === 'string' && existing !== 'none') parts.push(existing);

  if (parts.length > 0) {
    const composed = parts.join(' ');
    layer.transform = composed;
    raw.transform = composed;
  } else if (existing === undefined) {
    layer.transform = 'none';
    raw.transform = 'none';
  }
}

function asStringArray(v: unknown): string[] | null {
  return Array.isArray(v) ? (v as string[]) : null;
}

function foldBoxShadowLonghands(raw: Dict<unknown>, layer: Dict<unknown>): void {
  const offsets = asStringArray(layer[BOX_SHADOW_OFFSET_SENTINEL]);
  const blurs = asStringArray(layer[BOX_SHADOW_BLUR_SENTINEL]);
  const spreads = asStringArray(layer[BOX_SHADOW_SPREAD_SENTINEL]);
  const colors = asStringArray(layer[BOX_SHADOW_COLOR_SENTINEL]);
  const positions = asStringArray(layer[BOX_SHADOW_POSITION_SENTINEL]);
  if (
    offsets === null &&
    blurs === null &&
    spreads === null &&
    colors === null &&
    positions === null
  ) {
    return;
  }
  delete layer[BOX_SHADOW_OFFSET_SENTINEL];
  delete raw[BOX_SHADOW_OFFSET_SENTINEL];
  delete layer[BOX_SHADOW_BLUR_SENTINEL];
  delete raw[BOX_SHADOW_BLUR_SENTINEL];
  delete layer[BOX_SHADOW_SPREAD_SENTINEL];
  delete raw[BOX_SHADOW_SPREAD_SENTINEL];
  delete layer[BOX_SHADOW_COLOR_SENTINEL];
  delete raw[BOX_SHADOW_COLOR_SENTINEL];
  delete layer[BOX_SHADOW_POSITION_SENTINEL];
  delete raw[BOX_SHADOW_POSITION_SENTINEL];

  if (offsets === null || offsets.length === 0) return;

  const layers: string[] = [];
  for (let i = 0; i < offsets.length; i++) {
    const offset = offsets[i];
    if (offset === 'none') continue;
    const blur = blurs !== null && blurs.length > 0 ? blurs[i % blurs.length] : '0';
    const spread = spreads !== null && spreads.length > 0 ? spreads[i % spreads.length] : '0';
    const color = colors !== null && colors.length > 0 ? colors[i % colors.length] : null;
    const position =
      positions !== null && positions.length > 0 ? positions[i % positions.length] : 'outset';
    const parts: string[] = [];
    if (position === 'inset') parts.push('inset');
    parts.push(offset, blur, spread);
    if (color !== null) parts.push(color);
    layers.push(parts.join(' '));
  }

  const value = layers.length > 0 ? layers.join(', ') : 'none';
  layer.boxShadow = value;
  raw.boxShadow = value;
}

function foldBackgroundAxisLonghands(raw: Dict<unknown>, layer: Dict<unknown>): void {
  const posX = asStringArray(layer[BG_POS_X_SENTINEL]);
  const posY = asStringArray(layer[BG_POS_Y_SENTINEL]);
  if (posX !== null || posY !== null) {
    delete layer[BG_POS_X_SENTINEL];
    delete raw[BG_POS_X_SENTINEL];
    delete layer[BG_POS_Y_SENTINEL];
    delete raw[BG_POS_Y_SENTINEL];
    const xs = posX !== null && posX.length > 0 ? posX : ['0%'];
    const ys = posY !== null && posY.length > 0 ? posY : ['0%'];
    const count = Math.max(xs.length, ys.length);
    const combined: string[] = [];
    for (let i = 0; i < count; i++) {
      combined.push(xs[i % xs.length] + ' ' + ys[i % ys.length]);
    }
    const normalized = normalizeBackgroundPositionValue(combined.join(', '));
    layer.experimental_backgroundPosition = normalized;
    layer.backgroundPosition = normalized;
    raw.experimental_backgroundPosition = normalized;
    raw.backgroundPosition = normalized;
  }

  const repX = asStringArray(layer[BG_REPEAT_X_SENTINEL]);
  const repY = asStringArray(layer[BG_REPEAT_Y_SENTINEL]);
  if (repX !== null || repY !== null) {
    delete layer[BG_REPEAT_X_SENTINEL];
    delete raw[BG_REPEAT_X_SENTINEL];
    delete layer[BG_REPEAT_Y_SENTINEL];
    delete raw[BG_REPEAT_Y_SENTINEL];
    const xs = repX !== null && repX.length > 0 ? repX : ['repeat'];
    const ys = repY !== null && repY.length > 0 ? repY : ['repeat'];
    const count = Math.max(xs.length, ys.length);
    const combined: string[] = [];
    for (let i = 0; i < count; i++) {
      const x = xs[i % xs.length];
      const y = ys[i % ys.length];
      combined.push(x === y ? x : x + ' ' + y);
    }
    const value = combined.join(', ');
    layer.experimental_backgroundRepeat = value;
    layer.backgroundRepeat = value;
    raw.experimental_backgroundRepeat = value;
    raw.backgroundRepeat = value;
  }
}

function foldOverflowAxes(raw: Dict<unknown>, layer: Dict<unknown>): void {
  const ox = layer[OVERFLOW_X_SENTINEL_KEY];
  const oy = layer[OVERFLOW_Y_SENTINEL_KEY];
  if (ox === undefined && oy === undefined) return;
  delete layer[OVERFLOW_X_SENTINEL_KEY];
  delete raw[OVERFLOW_X_SENTINEL_KEY];
  delete layer[OVERFLOW_Y_SENTINEL_KEY];
  delete raw[OVERFLOW_Y_SENTINEL_KEY];

  let resolved: unknown;
  if (ox !== undefined && oy !== undefined) {
    if (ox !== oy && __DEV__) {
      warnOnce(
        'native-overflow-conflicting-axes',
        '`overflow-x: ' +
          String(ox) +
          '` and `overflow-y: ' +
          String(oy) +
          '` conflict on React Native because View supports only one `overflow` value for both axes. Use a single `overflow` value or wrap content in a `ScrollView`.',
        String(ox) + ':' + String(oy)
      );
    }
    resolved = oy !== 'visible' ? oy : ox;
  } else {
    resolved = ox !== undefined ? ox : oy;
  }
  layer.overflow = resolved;
  raw.overflow = resolved;
}

/**
 * Apply `corner-shape: square` as a zero radius on the corners it names.
 *
 * The spec defines `square` as a 90deg convex corner, which is exactly what
 * `border-radius: 0` draws, so this is the one `corner-shape` value React
 * Native renders faithfully rather than approximating (and the only one
 * Android renders at all).
 *
 * Runs after the whole block has merged because `corner-shape` and
 * `border-radius` are independent properties: in CSS a later
 * `border-radius` resizes the corner area without un-squaring it, so the
 * zero has to be written last rather than in declaration order.
 */
function foldCornerShapeSquare(raw: Dict<unknown>, layer: Dict<unknown>): void {
  const mask = layer[CORNER_SQUARE_SENTINEL_KEY];
  if (mask === undefined) return;
  delete layer[CORNER_SQUARE_SENTINEL_KEY];
  delete raw[CORNER_SQUARE_SENTINEL_KEY];
  const squaredCorners = typeof mask === 'number' ? mask : 0;
  for (let i = 0; i < BORDER_RADIUS_KEYS.length; i++) {
    if ((squaredCorners & (1 << i)) === 0) continue;
    // The per-corner longhand beats the `borderRadius` shorthand in RN's
    // own cascade regardless of key order, so the author's radius stays
    // where it is and only the squared corners flatten.
    layer[BORDER_RADIUS_KEYS[i]] = 0;
    raw[BORDER_RADIUS_KEYS[i]] = 0;
  }
}

/**
 * A timing function specified on the `to` or `100%` keyframe is
 * ignored. A frame whose every stop is only `to` or `100%` is treated
 * as that end keyframe. Mixed stops such as `0%, 100%` are not
 * end-only.
 */
function isEndOnlyKeyframeStops(stops: string[]): boolean {
  if (stops.length === 0) return false;
  for (let i = 0; i < stops.length; i++) {
    const s = stops[i].trim().toLowerCase();
    if (s === 'to' || s === '100%') continue;
    return false;
  }
  return true;
}

interface LayeredItem<T> {
  important?: boolean;
  item: T;
  layer: number;
  seq: number;
}

interface LayerState {
  after: PseudoContentSpec | null;
  baseEntries: Array<LayeredItem<StaticDeclNode>>;
  before: PseudoContentSpec | null;
  condEntries: Array<LayeredItem<ConditionalStyle>>;
  current: number;
  hasLayers: boolean;
  lastWhenChain: WhenBranch[] | null;
  names: string[];
  order: number[];
  prefix: string;
  pseudoSpecialCases: Dict<unknown> | null;
  seq: number;
}

function buildLayerRank(layerState: LayerState): number[] {
  const rank: number[] = new Array(layerState.names.length);
  for (let i = 0; i < layerState.order.length; i++) {
    rank[layerState.order[i]] = i;
  }
  return rank;
}

function compareLayered<T>(a: LayeredItem<T>, b: LayeredItem<T>, rank: number[]): number {
  const aImp = a.important === true;
  const bImp = b.important === true;
  if (aImp !== bImp) return aImp ? 1 : -1;
  const la = a.layer === -1 ? Infinity : rank[a.layer];
  const lb = b.layer === -1 ? Infinity : rank[b.layer];
  if (la !== lb) return aImp ? lb - la : la - lb;
  return a.seq - b.seq;
}

function registerLayer(layerState: LayerState, rawName: string): number {
  const name = rawName.trim();
  const fullName =
    name.length === 0 ? '' : layerState.prefix.length > 0 ? layerState.prefix + '.' + name : name;
  layerState.hasLayers = true;
  if (fullName.length > 0) {
    const existing = layerState.names.indexOf(fullName);
    if (existing !== -1) return existing;
  }
  const id = layerState.names.length;
  layerState.names.push(fullName);
  if (layerState.prefix.length > 0) {
    const parentId = layerState.names.indexOf(layerState.prefix);
    const parentPos = parentId !== -1 ? layerState.order.indexOf(parentId) : -1;
    if (parentPos !== -1) {
      layerState.order.splice(parentPos, 0, id);
      return id;
    }
  }
  layerState.order.push(id);
  return id;
}

function walkRoot(
  nodes: StaticNode[],
  baseDecls: StaticDeclNode[],
  conditional: ConditionalStyle[],
  keyframes: CompiledKeyframes[],
  startingDecls: StaticDeclNode[],
  whenChains: WhenBranch[][],
  layerState: LayerState
): void {
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const kind = node.kind;

    if (kind === NodeKind.Decl) {
      layerState.lastWhenChain = null;
      const before = baseDecls.length;
      pushDecl(baseDecls, node);
      if (baseDecls.length > before) {
        layerState.baseEntries.push({
          important: findImportantStart(node.value) !== -1,
          item: node,
          layer: layerState.current,
          seq: layerState.seq++,
        });
      }
    } else if (kind === NodeKind.Rule) {
      layerState.lastWhenChain = null;
      const before = conditional.length;
      handleRootRule(node, conditional, layerState);
      for (let j = before; j < conditional.length; j++) {
        layerState.condEntries.push({
          item: conditional[j],
          layer: layerState.current,
          seq: layerState.seq++,
        });
      }
    } else if (kind === NodeKind.AtRule) {
      const lowerName = node.name.toLowerCase();
      if (lowerName !== 'else') layerState.lastWhenChain = null;
      const beforeCond = conditional.length;
      handleAtRule(node, baseDecls, conditional, keyframes, startingDecls, whenChains, layerState);
      if (lowerName !== 'layer') {
        for (let j = beforeCond; j < conditional.length; j++) {
          layerState.condEntries.push({
            item: conditional[j],
            layer: layerState.current,
            seq: layerState.seq++,
          });
        }
      }
    }
  }
}

/**
 * Compile a `@keyframes` body: each rule child is a frame, its selectors the stops and its
 * declarations the frame body. Anything else the block parser admits has no meaning there.
 */
function compileKeyframes(node: StaticAtRuleNode, children: StaticNode[]): CompiledKeyframes {
  const frames: CompiledKeyframes['frames'] = [];
  for (let i = 0; i < children.length; i++) {
    const frame = children[i];
    if (frame.kind !== NodeKind.Rule) continue;

    // Mirror the base/conditional pipeline: decls → transformDecl
    // → split static base / resolvers in one pass. Lets
    // `${t.colors.x}` and `env()` inside a keyframe's declarations
    // resolve at render time when the animation adapter applies
    // them.
    const decls = collectDecls(frame.children);
    // `!important` inside a keyframe body is invalid; processDecls
    // strips the marker and routes to `important`, which we then
    // discard so the frame ignores the marker entirely.
    const { base, resolvers } =
      decls.length > 0 ? processDecls(decls) : { base: {}, resolvers: [] };
    const out: CompiledKeyframes['frames'][number] = { stops: frame.selectors, decls: base };
    if (resolvers.length > 0) out.resolvers = resolvers;
    if ('animationTimingFunction' in base) {
      const atf = base.animationTimingFunction;
      delete base.animationTimingFunction;
      if (!isEndOnlyKeyframeStops(frame.selectors)) {
        out.easing = Array.isArray(atf) ? atf[0] : atf;
      }
    }
    frames.push(out);
  }
  const prelude = node.prelude.trim();
  const first = prelude.charCodeAt(0);
  let name = decodeName(prelude);
  if (first === 0x22 || first === 0x27) {
    const tokens = tokenize(prelude);
    if (tokens.length === 1 && tokens[0].kind === TokenKind.String) {
      name = tokens[0].text;
    }
  }
  return { name, frames };
}

/** Enclosing at-rule gate (`@media` / `@container` / `@supports`) threaded
 *  through the bucket-construction helpers below. */
type OuterGate = {
  type: 'media' | 'container' | 'supports';
  condition: string;
  containerName: string | undefined;
};

function parsePseudoContent(raw: string): PseudoContentSpec['content'] | null {
  const s = raw.trim();
  if (s === 'none' || s === 'normal') return null;
  if (s.length >= 2) {
    const first = s.charCodeAt(0);
    const last = s.charCodeAt(s.length - 1);
    if ((first === 0x22 && last === 0x22) || (first === 0x27 && last === 0x27)) {
      return { kind: 'text', value: s.substring(1, s.length - 1) };
    }
  }
  if (s.startsWith('attr(') && s.charCodeAt(s.length - 1) === 0x29) {
    const name = s.substring(5, s.length - 1).trim();
    if (name.length > 0) return { kind: 'attr', name };
  }
  return null;
}

function handlePseudoElementRule(
  pseudoElement: 'before' | 'after' | 'placeholder' | 'selection',
  node: StaticRuleNode,
  layerState: LayerState
): void {
  const decls = collectDecls(node.children);
  if (decls.length === 0) return;
  if (pseudoElement === 'placeholder') {
    const { base } = processDecls(decls);
    if (base.color !== undefined) {
      if (layerState.pseudoSpecialCases === null) layerState.pseudoSpecialCases = {};
      layerState.pseudoSpecialCases.placeholderTextColor = base.color;
    }
    return;
  }
  if (pseudoElement === 'selection') {
    const { base } = processDecls(decls);
    const color = base.backgroundColor !== undefined ? base.backgroundColor : base.color;
    if (color !== undefined) {
      if (layerState.pseudoSpecialCases === null) layerState.pseudoSpecialCases = {};
      layerState.pseudoSpecialCases.selectionColor = color;
    }
    return;
  }
  let contentRaw: string | null = null;
  const styleDecls: StaticDeclNode[] = [];
  for (let i = 0; i < decls.length; i++) {
    if (decls[i].prop === 'content') {
      contentRaw = decls[i].value;
    } else {
      styleDecls.push(decls[i]);
    }
  }
  if (contentRaw === null) return;
  const content = parsePseudoContent(contentRaw);
  if (content === null) return;
  const { base, resolvers } =
    styleDecls.length > 0 ? processDecls(styleDecls) : { base: {}, resolvers: [] };
  const spec: PseudoContentSpec = { content, styles: base };
  if (resolvers.length > 0) spec.resolvers = resolvers;
  if (pseudoElement === 'before') layerState.before = spec;
  else layerState.after = spec;
}

function handleRootRule(
  node: StaticRuleNode,
  conditional: ConditionalStyle[],
  layerState: LayerState
): void {
  const cls = readRuleClass(node);
  if (cls.kind === 'pseudoElement') {
    handlePseudoElementRule(cls.pseudoElement, node, layerState);
    return;
  }
  if (cls.kind === 'list') {
    let anyNonPE = false;
    for (let i = 0; i < cls.members.length; i++) {
      const m = cls.members[i];
      if (m.kind === 'pseudoElement') {
        handlePseudoElementRule(m.pseudoElement, node, layerState);
      } else {
        anyNonPE = true;
      }
    }
    if (!anyNonPE) return;
  }
  applyRuleClass(node, cls, conditional, undefined);
}

function warnComplexSelector(selector: string): void {
  warnOnce(
    'native-complex-selector',
    `Unsupported selector: complex selectors are not supported on native (received: ${selector}). Only pseudo-states (\`&:hover\`, \`&:focus\`, \`&:focus-visible\`, \`&:focus-within\`, \`&:active\`, \`&:disabled\`, \`&:enabled\`, \`&:checked\`, \`&:read-only\`, \`&:read-write\`, \`&:empty\`, \`&:snapped\`), attribute selectors (\`&[attr]\`, \`&[attr='value']\`), structural selectors (\`&:first-child\`, \`&:nth-child(...)\`, \`&:has(...)\`), component combinators (\`${'${Parent} &'}\`), pseudo-elements (\`::before\`, \`::after\`, \`::placeholder\`, \`::selection\`), and \`&:is(...)\` / \`&:where(...)\` / \`&:not(...)\` compounds are supported on native. Each member of a selector list is judged on its own. The selector was ignored.`,
    selector
  );
}

/** Warns once per unsupported member: the whole selector of a single-selector rule, else each list member alone. */
function warnUnsupportedSelectors(node: StaticRuleNode, cls: NativeRuleClass): void {
  if (cls.kind === 'unsupported') {
    warnComplexSelector(node.selectors.join(', '));
  } else if (cls.kind === 'list') {
    for (let i = 0; i < cls.members.length; i++) {
      if (cls.members[i].kind === 'unsupported') warnComplexSelector(node.selectors[i]);
    }
  }
}

/** Whether a rule has a selector to apply: a list is applicable when any member is supported. */
function hasSupportedSelector(cls: NativeRuleClass): boolean {
  if (cls.kind !== 'list') return cls.kind !== 'unsupported';
  for (let i = 0; i < cls.members.length; i++) {
    if (cls.members[i].kind !== 'unsupported') return true;
  }
  return false;
}

/**
 * Apply a classified rule's children into a conditional bucket. When
 * `outerType` is set, the bucket is gated on an enclosing at-rule
 * (`outerType` + `outerCondition` + optional `outerContainerName`); the
 * pseudo / attr classification then layers as a second gate. When
 * `outerType` is undefined the bucket is a top-level conditional
 * (pseudo or attr only). A selector list applies each supported member
 * as if written alone.
 */
function applyRuleClass(
  node: StaticRuleNode,
  cls: NativeRuleClass,
  conditional: ConditionalStyle[],
  outer: OuterGate | undefined
): void {
  if (__DEV__ && outer === undefined) warnUnsupportedSelectors(node, cls);
  if (!hasSupportedSelector(cls)) return;
  const decls = collectDecls(node.children);
  if (decls.length === 0) return;
  const payload = processDecls(decls);
  sanitizeConditionalFixed(payload.base);
  sanitizeConditionalFixed(payload.important);
  const specialCases = extractSpecialCases(payload.base);

  if (cls.kind !== 'list') {
    pushSelectorBuckets(conditional, payload, cls, outer, specialCases);
    return;
  }
  for (let i = 0; i < cls.members.length; i++) {
    pushSelectorBuckets(conditional, payload, cls.members[i], outer, specialCases);
  }
}

/** Materialize the buckets of one supported selector from a rule's processed declarations. */
function pushSelectorBuckets(
  conditional: ConditionalStyle[],
  payload: ReturnType<typeof processDecls>,
  cls: NativeSelectorClass,
  outer: OuterGate | undefined,
  specialCases: Dict<unknown> | null
): void {
  if (cls.kind === 'unsupported' || cls.kind === 'pseudoElement') return;
  const { base, resolvers, important, importantResolvers, varDeferred } = payload;

  if (cls.kind === 'pseudo') {
    pushBucket(conditional, base, resolvers, important, importantResolvers, varDeferred, {
      and: cls.and,
      negate: cls.negate,
      outer,
      pseudo: cls.pseudo,
      specialCases,
    });
  } else if (cls.kind === 'pseudoFanOut') {
    for (let i = 0; i < cls.pseudos.length; i++) {
      pushBucket(conditional, base, resolvers, important, importantResolvers, varDeferred, {
        outer,
        pseudo: cls.pseudos[i],
        specialCases,
      });
    }
  } else if (cls.kind === 'combinator') {
    pushCombinatorBucket(
      conditional,
      base,
      resolvers,
      important,
      importantResolvers,
      varDeferred,
      outer,
      cls,
      specialCases
    );
  } else if (cls.kind === 'nthChild') {
    pushNthChildBucket(
      conditional,
      base,
      resolvers,
      important,
      importantResolvers,
      varDeferred,
      outer,
      cls,
      specialCases
    );
  } else if (cls.kind === 'has') {
    pushHasBucket(
      conditional,
      base,
      resolvers,
      important,
      importantResolvers,
      varDeferred,
      outer,
      cls,
      specialCases
    );
  } else {
    // attr
    for (let i = 0; i < cls.selectors.length; i++) {
      const attrSel = cls.selectors[i];
      pushBucket(conditional, base, resolvers, important, importantResolvers, varDeferred, {
        and: attrSel.and,
        attrSel,
        outer,
        pseudo: attrSel.pseudo,
        pseudoNegate: attrSel.pseudoNegate,
        specialCases,
      });
    }
  }
}

/**
 * `:nth-child` family bucket. The match runs against the sibling-position
 * fields the parent hands each styled child in its parent slot prop.
 * Top-level only (the outer-at-rule + nthChild compound is rejected by
 * the same direct-children scoping as combinators).
 */
function pushNthChildBucket(
  conditional: ConditionalStyle[],
  base: Dict<unknown>,
  resolvers: Array<[string, Resolver]>,
  important: Dict<unknown> | null,
  importantResolvers: Array<[string, Resolver]> | null,
  varDeferred: Array<[string, string, boolean]> | null,
  outer: OuterGate | undefined,
  cls: {
    and?: PseudoTerm[];
    attrs?: ConditionalAttr[];
    negate?: boolean;
    pseudo?: PseudoState;
    pseudoNegate?: boolean;
    spec: NthSpec;
  },
  specialCases: Dict<unknown> | null
): void {
  if (outer !== undefined) return;
  const entry: ConditionalStyle = {
    type: 'nthChild',
    condition: nthSpecKey(cls.spec),
    nthSpec: cls.spec,
    styles: base,
    ...(cls.pseudo ? { pseudo: cls.pseudo } : undefined),
  };
  if (cls.negate === true) entry.negate = true;
  if (cls.pseudoNegate === true) entry.pseudoNegate = true;
  if (cls.and !== undefined) entry.and = cls.and;
  if (cls.attrs !== undefined) entry.attrs = cls.attrs;
  if (specialCases !== null) entry.specialCases = specialCases;
  attachBucketExtras(entry, resolvers, important, importantResolvers, varDeferred);
  conditional.push(entry);
}

/** Stable key string for an NthSpec, stored as the entry's `condition`. */
function nthSpecKey(spec: NthSpec): string {
  const dir = spec.fromEnd ? 'L' : 'F';
  const ot = spec.ofType ? 't' : 'c';
  const oc = spec.onlyChild ? '!' : '';
  let key = `nth:${dir}${ot}${oc}:${spec.a}n+${spec.b}`;
  if (spec.of !== undefined) {
    const of = spec.of;
    if (of.kind === 'component') key += `|ofc:${of.id}`;
    else
      key +=
        `|ofa:${of.attr.name}` +
        (of.attr.operator !== undefined ? `${of.attr.operator}` : '=') +
        (of.attr.value !== undefined ? of.attr.value : '') +
        (of.attr.caseFlag !== undefined ? `/${of.attr.caseFlag}` : '');
  }
  return key;
}

/** `:has(<simple>)` bucket. The match walks props.children at render
 *  time looking for a descendant satisfying the inner predicate. */
function pushHasBucket(
  conditional: ConditionalStyle[],
  base: Dict<unknown>,
  resolvers: Array<[string, Resolver]>,
  important: Dict<unknown> | null,
  importantResolvers: Array<[string, Resolver]> | null,
  varDeferred: Array<[string, string, boolean]> | null,
  outer: OuterGate | undefined,
  cls: {
    inner: HasInner;
    pseudo?: PseudoState;
    negate?: boolean;
  },
  specialCases: Dict<unknown> | null
): void {
  if (outer !== undefined) return;
  const inner = cls.inner;
  const condition =
    inner.kind === 'component'
      ? `has:.${inner.id}`
      : inner.kind === 'attr'
        ? `has:[${inner.attr.name}${inner.attr.value !== undefined ? '=' + inner.attr.value : ''}]`
        : `has:chain:${inner.steps.length}`;
  const entry: ConditionalStyle = {
    type: 'has',
    condition,
    hasInner: inner,
    styles: base,
    ...(cls.pseudo ? { pseudo: cls.pseudo } : undefined),
  };
  if (cls.negate === true) entry.negate = true;
  if (specialCases !== null) entry.specialCases = specialCases;
  attachBucketExtras(entry, resolvers, important, importantResolvers, varDeferred);
  conditional.push(entry);
}

/**
 * Combinator bucket: a styled component matched as a descendant or
 * direct child of another styled component reference. The matcher
 * reads ParentContext at render time.
 *
 * Only top-level combinator selectors are supported. A combinator
 * nested inside `@media` / `@container` / `@supports` skips the
 * bucket and falls through to the unsupported warn (the outer-gate
 * bucket shape has no slot for the ancestorId).
 */
function pushCombinatorBucket(
  conditional: ConditionalStyle[],
  base: Dict<unknown>,
  resolvers: Array<[string, Resolver]>,
  important: Dict<unknown> | null,
  importantResolvers: Array<[string, Resolver]> | null,
  varDeferred: Array<[string, string, boolean]> | null,
  outer: OuterGate | undefined,
  cls: {
    combinator: 'descendant' | 'child' | 'adjacent-sibling' | 'general-sibling';
    ancestorId: string;
    chain?: AncestorHop[];
    pseudo?: PseudoState;
  },
  specialCases: Dict<unknown> | null
): void {
  if (outer !== undefined) return; // not yet supported; see header note
  const entry: ConditionalStyle = {
    type: 'combinator',
    condition: cls.ancestorId,
    combinator: cls.combinator,
    styles: base,
    ...(cls.pseudo ? { pseudo: cls.pseudo } : undefined),
  };
  if (cls.chain !== undefined) entry.ancestorChain = cls.chain;
  if (specialCases !== null) entry.specialCases = specialCases;
  attachBucketExtras(entry, resolvers, important, importantResolvers, varDeferred);
  conditional.push(entry);
}

/** The gates of a {@link pushBucket} bucket: any combination of outer at-rule, pseudo-class and attribute selector. */
interface BucketGates {
  /** The remaining terms of a pseudo-class compound. */
  and?: PseudoTerm[] | undefined;
  attrSel?: AttrSelector | undefined;
  /** Inverts the leading pseudo-class. */
  negate?: boolean | undefined;
  outer?: OuterGate | undefined;
  pseudo?: PseudoState | undefined;
  /** Inverts `pseudo` on an entry that has an attribute selector. */
  pseudoNegate?: boolean | undefined;
  /** Special-case props lifted once from the rule's base object. */
  specialCases?: Dict<unknown> | null | undefined;
}

/**
 * Materialize a single conditional bucket from a (base, resolvers)
 * payload plus any combination of outer at-rule / pseudo / attr gates.
 * Centralizes the bucket-shape construction that the legacy bespoke
 * code paths each open-coded.
 */
function pushBucket(
  conditional: ConditionalStyle[],
  base: Dict<unknown>,
  resolvers: Array<[string, Resolver]>,
  important: Dict<unknown> | null,
  importantResolvers: Array<[string, Resolver]> | null,
  varDeferred: Array<[string, string, boolean]> | null,
  { and, attrSel, negate, outer, pseudo, pseudoNegate, specialCases }: BucketGates
): void {
  let entry: ConditionalStyle;
  if (outer) {
    entry = pseudo
      ? {
          type: outer.type,
          condition: outer.condition,
          pseudo,
          styles: base,
        }
      : {
          type: outer.type,
          condition: outer.condition,
          styles: base,
        };
    if (outer.containerName) entry.containerName = outer.containerName;
    if (attrSel) entry.attrs = attrSel.attrs;
    if (negate === true || pseudoNegate === true) entry.pseudoNegate = true;
  } else if (attrSel) {
    const cond = attrSel.attrs
      .map(
        a =>
          (a.negate === true ? '!' : '') + (a.value !== undefined ? `${a.name}=${a.value}` : a.name)
      )
      .join('+');
    entry = pseudo
      ? {
          type: 'attr',
          condition: cond,
          attrs: attrSel.attrs,
          pseudo,
          styles: base,
        }
      : {
          type: 'attr',
          condition: cond,
          attrs: attrSel.attrs,
          styles: base,
        };
    if (negate === true) entry.negate = true;
    if (pseudoNegate === true) entry.pseudoNegate = true;
  } else if (pseudo) {
    entry = { type: 'pseudo', condition: pseudo, styles: base };
    if (negate === true) entry.negate = true;
    if (pseudoNegate === true) entry.pseudoNegate = true;
  } else {
    return;
  }
  if (and !== undefined) entry.and = and;
  if (specialCases != null) entry.specialCases = specialCases;
  attachBucketExtras(entry, resolvers, important, importantResolvers, varDeferred);
  conditional.push(entry);
}

/** The rule's classification: cached for a static node, computed from the filled selectors otherwise. */
function readRuleClass(node: StaticRuleNode): NativeRuleClass {
  let cls = ruleClassCache.get(node);
  if (cls === undefined) {
    cls = classifyRuleNow(node.selectors);
    // A dynamic node is rebuilt every render, so a cached entry would never be read again.
    if (node.dyn !== true) ruleClassCache.set(node, cls);
  }
  return cls;
}

/**
 * Native classifications of static rule and at-rule nodes, computed on first use. WeakMap-keyed
 * like `staticDeclCache`, so the AST stays unmutated and an entry is freed with its node.
 */
const ruleClassCache = new WeakMap<StaticRuleNode, NativeRuleClass>();
const atClassCache = new WeakMap<StaticAtRuleNode, NativeAtClass>();

/**
 * `@property <custom-property-name> { ... }`: register a typed custom
 * property. Required descriptors and initial-value rules follow the
 * Properties and Values API; invalid rules warn and are ignored. The
 * registration is app-global (the rule is document-global in CSS). On
 * the web bundle the registration forwards to the browser's
 * CSS.registerProperty() since var() stays browser-resolved there.
 */
function handlePropertyAtRule(node: StaticAtRuleNode): void {
  const name = node.prelude.trim();
  const invalid = (reason: string): void => {
    if (__DEV__) {
      warnOnce(
        'native-property-invalid',
        `The \`@property ${name}\` rule was ignored: ${reason}`,
        name + ':' + reason
      );
    }
  };
  if (!name.startsWith('--') || name.length < 3) {
    invalid('the rule name must be a custom property name like `--brand`.');
    return;
  }
  let syntax: string | null = null;
  let inherits: boolean | null = null;
  let initialValue: string | null = null;
  if (node.children) {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      if (child.kind !== NodeKind.Decl) continue;
      const prop = child.prop.toLowerCase();
      const value = String(child.value).trim();
      if (prop === 'syntax') {
        // The descriptor value is a <string>; strip the quotes.
        const m = /^['"](.*)['"]$/.exec(value);
        syntax = m !== null ? m[1].trim() : null;
      } else if (prop === 'inherits') {
        const lowerVal = value.toLowerCase();
        if (lowerVal === 'true') inherits = true;
        else if (lowerVal === 'false') inherits = false;
      } else if (prop === 'initial-value' || prop === 'initialvalue') {
        initialValue = value;
      }
      // Unknown descriptors are ignored without invalidating the rule.
    }
  }
  if (syntax === null) {
    invalid("a `syntax` descriptor (a quoted string such as '<length>') is required.");
    return;
  }
  if (inherits === null) {
    invalid('an `inherits: true | false` descriptor is required.');
    return;
  }
  if (syntax !== '*') {
    if (initialValue === null) {
      invalid("an `initial-value` is required unless the syntax is '*'.");
      return;
    }
    if (!validatePropertyInitialValue(syntax, initialValue)) {
      invalid(
        `the initial-value \`${initialValue}\` does not match the syntax \`${syntax}\` (or the syntax is not supported on React Native; supported: *, <length>, <number>, <percentage>, <integer>, <angle>, <time>, <color>).`
      );
      return;
    }
  }
  registerCssProperty(name, { syntax, inherits, initialValue });
}

/**
 * Validate an initial-value against the supported syntax components.
 * Colors are validated structurally (hash / color function / ident).
 */
function validatePropertyInitialValue(syntax: string, value: string): boolean {
  const toks = tokenize(value);
  if (syntax === '<color>') {
    if (toks.length !== 1) return false;
    const t = toks[0];
    return t.kind === TokenKind.Hash || t.kind === TokenKind.Ident || t.kind === TokenKind.Function;
  }
  if (toks.length !== 1) return false;
  const t = toks[0];
  switch (syntax) {
    case '<length>':
      return t.kind === TokenKind.Length || (t.kind === TokenKind.Number && t.value === 0);
    case '<number>':
      return t.kind === TokenKind.Number;
    case '<integer>':
      return t.kind === TokenKind.Number && Number.isInteger(t.value);
    case '<percentage>':
      return t.kind === TokenKind.Percent;
    case '<angle>':
      return t.kind === TokenKind.Angle;
    case '<time>':
      return t.kind === TokenKind.Time;
    default:
      return false;
  }
}

function buildWhenBranch(condition: string | null, children: StaticNode[]): WhenBranch {
  const decls = collectDecls(children);
  const { base, resolvers, important, importantResolvers, varDeferred } =
    decls.length > 0
      ? processDecls(decls)
      : {
          base: {},
          important: null,
          importantResolvers: null,
          resolvers: [] as Array<[string, Resolver]>,
          varDeferred: null,
        };
  const specialCases = extractSpecialCases(base);
  const branch: WhenBranch = { condition, styles: base };
  if (resolvers.length > 0) branch.resolvers = resolvers;
  if (important !== null) branch.important = important;
  if (importantResolvers !== null && importantResolvers.length > 0) {
    branch.importantResolvers = importantResolvers;
  }
  if (varDeferred !== null && varDeferred.length > 0) branch.varDeferred = varDeferred;
  if (specialCases !== null) branch.specialCases = specialCases;
  return branch;
}

function handleAtRule(
  node: StaticAtRuleNode,
  baseDecls: StaticDeclNode[],
  conditional: ConditionalStyle[],
  keyframes: CompiledKeyframes[],
  startingDecls: StaticDeclNode[],
  whenChains: WhenBranch[][],
  layerState: LayerState
): void {
  const name = node.name.toLowerCase();

  if (name === 'layer') {
    if (node.children === null) {
      const names = node.prelude.split(',');
      for (let i = 0; i < names.length; i++) {
        const trimmed = names[i].trim();
        if (trimmed.length > 0) registerLayer(layerState, trimmed);
      }
      return;
    }
    const prevLayer = layerState.current;
    const prevPrefix = layerState.prefix;
    const layerId = registerLayer(layerState, node.prelude);
    layerState.current = layerId;
    const fullName = layerState.names[layerId];
    if (fullName.length > 0) layerState.prefix = fullName;
    walkRoot(
      node.children,
      baseDecls,
      conditional,
      keyframes,
      startingDecls,
      whenChains,
      layerState
    );
    layerState.current = prevLayer;
    layerState.prefix = prevPrefix;
    return;
  }

  let cls = atClassCache.get(node);
  if (cls === undefined) {
    cls = classifyAtRuleNow(name, node.prelude);
    // A dynamic node is rebuilt every render, so a cached entry would never be read again.
    if (node.dyn !== true) atClassCache.set(node, cls);
  }

  if (cls.kind === 'custom-media') {
    registerCustomMedia(cls.name, cls.query);
    return;
  }
  if (cls.kind === 'when') {
    if (!node.children) return;
    const chain: WhenBranch[] = [buildWhenBranch(cls.condition, node.children)];
    whenChains.push(chain);
    layerState.lastWhenChain = chain;
    return;
  }
  if (cls.kind === 'else') {
    if (!node.children || layerState.lastWhenChain === null) return;
    layerState.lastWhenChain.push(buildWhenBranch(cls.condition, node.children));
    return;
  }

  if (cls.kind === 'keyframes') {
    // A bodiless `@keyframes foo;` names no frames.
    if (node.children !== null) keyframes.push(compileKeyframes(node, node.children));
    return;
  }

  if (cls.kind === 'starting-style') {
    if (node.children) {
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.kind === NodeKind.Decl) pushDecl(startingDecls, child);
      }
    }
    return;
  }

  if (cls.kind === 'property') {
    handlePropertyAtRule(node);
    return;
  }

  if (cls.kind !== 'unsupported') {
    if (!node.children) return;
    const outer = {
      type: cls.kind,
      condition: cls.condition,
      containerName: cls.containerName,
    };

    // Direct declarations inside the at-rule body apply to the component itself.
    const decls = collectDecls(node.children);
    if (decls.length > 0) {
      const { base, resolvers, important, importantResolvers, varDeferred } = processDecls(decls);
      sanitizeConditionalFixed(base);
      sanitizeConditionalFixed(important);
      const specialCases = extractSpecialCases(base);
      pushBucket(conditional, base, resolvers, important, importantResolvers, varDeferred, {
        outer,
        specialCases,
      });
    }

    // Nested rules inside the at-rule body. Emit one bucket per
    // selector, gated on BOTH the outer at-rule condition AND the
    // selector's gates (pseudo state, attribute chain, or both).
    // Unsupported selector shapes are silently dropped here; the
    // top-level "complex selector" warning only fires for top-level
    // rules.
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      if (child.kind !== NodeKind.Rule) continue;
      const childCls = readRuleClass(child);
      if (childCls.kind === 'unsupported') continue;
      applyRuleClass(child, childCls, conditional, outer);
    }
    return;
  }

  const warnKind = cls.warn;
  if (__DEV__) {
    if (warnKind === 'web-only') {
      warnOnce(
        'native-at-rule-web-only',
        `@${name} is a web-only at-rule and has no React Native equivalent. The rule was ignored. Remove it from styles that render on React Native.`,
        name
      );
    } else {
      warnOnce(
        'native-at-rule-unknown',
        `@${name} is not supported on native. The rule was ignored. Remove it or check the spelling.`,
        name
      );
    }
  }
  if (warnKind === 'web-only') return;

  // Fallback: still hoist direct declarations into base so simple bare at-rules don't silently lose
  // user-authored properties (e.g., at-rules that only affect the web).
  if (node.children) {
    for (let i = 0; i < node.children.length; i++) {
      const child = node.children[i];
      if (child.kind === NodeKind.Decl) pushDecl(baseDecls, child);
    }
  }
}

function collectDecls(nodes: StaticNode[]): StaticDeclNode[] {
  const out: StaticDeclNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (node.kind === NodeKind.Decl) pushDecl(out, node);
  }
  return out;
}

function pushDecl(out: StaticDeclNode[], node: StaticDeclNode): void {
  if (node.prop.charCodeAt(0) === 0x2d && node.prop.charCodeAt(1) === 0x2d) {
    out.push(node);
    return;
  }
  const v = stripImportant(node.value).toLowerCase();
  if (v === 'fit-content' || v === 'min-content' || v === 'max-content') {
    if (__DEV__) {
      warnOnce(
        'native-unsupported-value',
        `the value "${v}" for "${node.prop}" is not supported in React Native and will be ignored. Use a supported value or remove the declaration.`,
        node.prop + ':' + v
      );
    }
    return;
  }
  out.push(node);
}

// Two-level Map<prop, Map<value, result>>; whole-Map flush at the ceiling.
// The two levels avoid the per-call `prop + '\x1f' + value` string alloc
// that was 8-15% of cold-compile profile. Whole-flush beat per-entry FIFO
// by 3-4x in measurement; don't change without re-measuring.
//
// Working set is bounded to dynamic decls only; static Decls bypass this
// cache via `staticDeclCache` below. Capacity reduced from 1000 (legacy
// when both static and dynamic shared this Map) to 200 since dynamic
// values cycle through a much smaller set of distinct prop+value tuples.
const PAIR_CACHE_LIMIT = 200;
let pairCache = new Map<string, Map<string, Dict<unknown>>>();
let pairCacheSize = 0;

/**
 * Static-Decl precompiled partials. Population is lazy (first time the
 * Decl is processed); subsequent renders splat the cached object directly,
 * skipping the camelize / shorthand / polyfill work in `transformDecl`.
 *
 * WeakMap-keyed by node identity. The Source's AST is per-RuleSet
 * WeakMap-rooted, so cached partials get freed alongside their components.
 * A WeakMap keeps the AST shape unmutated, which dodges hidden-class
 * transitions and keeps native concerns out of the shared parser data
 * structures.
 */
const staticDeclCache = new WeakMap<StaticDeclNode, Dict<unknown>>();

/**
 * Extract raw `[prop, value]` pairs for top-level declarations.
 * Exported for tests; consumers should use `toNativeStyles` instead. Preprocessing + parser semantics apply:
 * comments stripped, malformed blocks skipped, RN_UNSUPPORTED_VALUES warn+drop.
 */
export function extractBaseDeclPairs(rawCSS: string): Array<[string, string]> {
  const preprocessed = normalize(rawCSS);
  const ast = parse(preprocessed);
  const pairs: Array<[string, string]> = [];
  for (let i = 0; i < ast.length; i++) {
    const node = ast[i];
    if (node.kind === NodeKind.Decl) pairs.push([node.prop, node.value]);
  }
  return pairs;
}
