import { ComponentType } from 'react';
import { AccentColorBoard } from './AccentColorBoard';
import { AnchoredTooltip } from './AnchoredTooltip';
import { AspectRatioGallery } from './AspectRatioGallery';
import { AttrDrivenSizing } from './AttrDrivenSizing';
import { AttributeVariants } from './AttributeVariants';
import { BackgroundBlendStudio } from './BackgroundBlendStudio';
import { BackgroundShorthandBoard } from './BackgroundShorthandBoard';
import { BlendModeBoard } from './BlendModeBoard';
import { BoxSizingHyphensBoard } from './BoxSizingHyphensBoard';
import { CaretColorBoard } from './CaretColorBoard';
import { CascadeInheritanceWidget } from './CascadeInheritanceWidget';
import { ColorFunctionsLab } from './ColorFunctionsLab';
import { CompositeRules } from './CompositeRules';
import { CornerShapeBoard } from './CornerShapeBoard';
import { ContainerQueryCard } from './ContainerQueryCard';
import { ContainerUnitsKnob } from './ContainerUnitsKnob';
import { CssVariablesBoard } from './CssVariablesBoard';
import { DirectionBoard } from './DirectionBoard';
import { EmLhCascadeBoard } from './EmLhCascadeBoard';
import { FieldSizingBoard } from './FieldSizingBoard';
import { FilterStack } from './FilterStack';
import { GradientPalette } from './GradientPalette';
import { GridTiles } from './GridTiles';
import { InteractivityBoard } from './InteractivityBoard';
import { KeyframeOrchestra } from './KeyframeOrchestra';
import { LayoutPaintScrollWidget } from './LayoutPaintScrollWidget';
import { LightDarkSwatch } from './LightDarkSwatch';
import { LogicalSpacingDial } from './LogicalSpacingDial';
import { MathFunctionsLab } from './MathFunctionsLab';
import { MediaRangeBars } from './MediaRangeBars';
import { ObjectFitBoard } from './ObjectFitBoard';
import { PlaceShelf } from './PlaceShelf';
import { PressInteractive } from './PressInteractive';
import { PropertyRegistration } from './PropertyRegistration';
import { QueriesExtendedWidget } from './QueriesExtendedWidget';
import { RelativeUnitsScale } from './RelativeUnitsScale';
import { ScrollStory } from './ScrollStory';
import { ScrollSurfacesBoard } from './ScrollSurfacesBoard';
import { SelectorComboBoard } from './SelectorComboBoard';
import { SelectorsPseudoElementsWidget } from './SelectorsPseudoElementsWidget';
import { SiblingNthBoard } from './SiblingNthBoard';
import { SnapCarousel } from './SnapCarousel';
import { HasSelectorBoard } from './HasSelectorBoard';
import { ImportantBoard } from './ImportantBoard';
import { ReducedMotionBeacon } from './ReducedMotionBeacon';
import { SafeAreaInsetsBadge } from './SafeAreaInsetsBadge';
import { ShadowComposer } from './ShadowComposer';
import { ShorthandsUnitsWidget } from './ShorthandsUnitsWidget';
import { StandaloneTransforms } from './StandaloneTransforms';
import { SystemColorsBoard } from './SystemColorsBoard';
import { TextDecorationAlignment } from './TextDecorationAlignment';
import { TextInputAlignment } from './TextInputAlignment';
import { TextInputStates } from './TextInputStates';
import { TextOverflowBoard } from './TextOverflowBoard';
import { TextWrapShelf } from './TextWrapShelf';
import { ThemeOverrides } from './ThemeOverrides';
import { TransformPlayground } from './TransformPlayground';
import { TransitionGallery } from './TransitionGallery';
import { TreeCountingStaircase } from './TreeCountingStaircase';
import { TypeFeaturesShelf } from './TypeFeaturesShelf';
import { Values5FunctionsWidget } from './Values5FunctionsWidget';
import { ViewportUnitsRibbon } from './ViewportUnitsRibbon';

export type FidgetCategory =
  | 'Color'
  | 'Visual effects'
  | 'Animation'
  | 'Layout'
  | 'Typography'
  | 'Math & units'
  | 'Responsive environment'
  | 'Selectors & state'
  | 'Theming';

export interface FidgetEntry {
  slug: string;
  title: string;
  summary: string;
  feature: string;
  category: FidgetCategory;
  Widget: ComponentType;
}

export const fidgets: ReadonlyArray<FidgetEntry> = [
  {
    slug: 'light-dark-swatch',
    title: 'Light-dark swatch',
    summary: 'Two swatches: one uses `light-dark()`, one uses `prefers-color-scheme` media query.',
    feature: 'light-dark()',
    category: 'Color',
    Widget: LightDarkSwatch,
  },
  {
    slug: 'color-functions-lab',
    title: 'Modern color functions',
    summary:
      '`oklch`, `oklab`, `lab`, `lch`, and `color-mix` - literal arguments fold to hex at transform time on RN; rn-web hands them to the browser engine directly.',
    feature: 'oklch / color-mix',
    category: 'Color',
    Widget: ColorFunctionsLab,
  },
  {
    slug: 'accent-color-board',
    title: 'Accent color',
    summary:
      "`accent-color` tints the on-state track of a `styled.Switch` on iOS and Android. `accent-color: auto` resolves to the platform's `AccentColor` system color. The same color forms work here as anywhere else: HTML names, hex, `oklch` / `color-mix`, system keywords. An attrs recipe routes the resolved value onto any third-party tint prop.",
    feature: 'accent-color',
    category: 'Color',
    Widget: AccentColorBoard,
  },
  {
    slug: 'system-colors-board',
    title: 'CSS system colors',
    summary:
      'UA / platform keywords (`Canvas`, `CanvasText`, `Field`, `Highlight`, `LinkText`, …) resolve through native platform colors on iOS / Android, while rn-web lets the browser handle them directly.',
    feature: 'CSS Color 4 §6.2',
    category: 'Color',
    Widget: SystemColorsBoard,
  },
  {
    slug: 'object-fit-board',
    title: 'Object fit',
    summary:
      '`object-fit: fill | contain | cover | none | scale-down` on `styled.Image`. Each value is cropped to a wide and a tall box so the difference between `cover` and `contain` is glanceable without measuring.',
    feature: 'object-fit',
    category: 'Visual effects',
    Widget: ObjectFitBoard,
  },
  {
    slug: 'gradient-palette',
    title: 'Gradients',
    summary: 'Linear, radial, layered. Theme tokens resolve into gradient stops at render time.',
    feature: 'linear/radial-gradient',
    category: 'Visual effects',
    Widget: GradientPalette,
  },
  {
    slug: 'filter-stack',
    title: 'Filters',
    summary:
      '`blur`, `saturate`, `hue-rotate`, `drop-shadow`. Pass-through to the RN 0.83+ string parser.',
    feature: 'filter',
    category: 'Visual effects',
    Widget: FilterStack,
  },
  {
    slug: 'shadow-composer',
    title: 'Box shadows',
    summary:
      'Soft, layered, `inset`, spread, theme-colored `box-shadow` shorthand plus independent `box-shadow-offset`, `box-shadow-blur`, `box-shadow-spread`, and `box-shadow-color` longhands.',
    feature: 'box-shadow / box-shadow-*',
    category: 'Visual effects',
    Widget: ShadowComposer,
  },
  {
    slug: 'transform-playground',
    title: 'Transforms',
    summary:
      '`translate`, `rotate` + `scale`, `skew`. Theme tokens resolve into the transform value at render time.',
    feature: 'transform',
    category: 'Visual effects',
    Widget: TransformPlayground,
  },
  {
    slug: 'standalone-transforms',
    title: 'Standalone transform properties',
    summary:
      '`translate`, `rotate`, and `scale` as independent properties, spec-order composition alongside `transform`, and 16-element `matrix3d()`.',
    feature: 'translate / rotate / scale / matrix3d',
    category: 'Visual effects',
    Widget: StandaloneTransforms,
  },
  {
    slug: 'corner-shape-board',
    title: 'Corner shapes',
    summary:
      '`corner-shape: squircle` maps to the Apple smooth corner (iOS `borderCurve: continuous`), `round` to circular. The tiles look nearly identical and that is the honest ceiling of the mapping: iOS does apply `continuous`, but it smooths curvature rather than squaring the corner, moving the outline about an eighth as far as a true `superellipse(2)` would. Android drops the prop entirely, since `borderCurve` is missing from its view config. The stacked box amplifies what is left - on iOS, a hairline at each corner shoulder. `superellipse(2)` is the spec definition of `squircle`, so matching it exactly is correct; `scoop` has no native contour, warns, and is drawn as an outline (Chrome 139+ scoops it for real). The last row is the one exactly-rendered value: `square` zeroes the radius on the corners it names, so it draws a true rectangle on every platform including Android, and mixes with a curve (`square round`) because it resolves per corner.',
    feature: 'corner-shape',
    category: 'Visual effects',
    Widget: CornerShapeBoard,
  },
  {
    slug: 'transition-gallery',
    title: 'Transitions · property matrix',
    summary:
      'Tap each row to toggle between two values. One row per transitioning property type - `opacity`, colors, `border-radius`, `transform` variants, layout dimensions, multi-prop, `transition: all`, plus `steps()` and `linear()` easings.',
    feature: 'transition · all property types',
    category: 'Animation',
    Widget: TransitionGallery,
  },
  {
    slug: 'keyframe-orchestra',
    title: 'Keyframe animations',
    summary:
      'CSS `@keyframes` with inline definitions - spin, breathe, jelly squash-and-stretch, 3D card flip, color wave, and staggered entrance. All native-thread. Play/pause via `animation-play-state`.',
    feature: '@keyframes · animation',
    category: 'Animation',
    Widget: KeyframeOrchestra,
  },
  {
    slug: 'property-registration',
    title: '@property registration',
    summary:
      'Registered custom properties: the first bar paints and sizes purely from `@property` initial values (no declarations exist anywhere), and an `inherits: false` registration ignores a loud parent override while its inheriting neighbor stretches to it.',
    feature: '@property',
    category: 'Theming',
    Widget: PropertyRegistration,
  },
  {
    slug: 'anchored-tooltip',
    title: 'Anchor positioning',
    summary:
      'Satellites with zero measurement JS: `--save` drives `anchor()` on `top`/`left` and `bottom`/`right`, `anchor-size()` width matching, and `position-anchor` + `position-area` placement. Tap to move the anchor and watch every satellite track through CSS.',
    feature: 'anchor() / position-area',
    category: 'Layout',
    Widget: AnchoredTooltip,
  },
  {
    slug: 'snap-carousel',
    title: 'Scroll snap',
    summary:
      '`scroll-snap-type: x mandatory` with `scroll-snap-align: start` cards, contrasted against a free-drifting strip and a `scroll-padding` + `scroll-margin` peek strip that parks each snapped slide 28px inward.',
    feature: 'scroll-snap / scroll-padding',
    category: 'Layout',
    Widget: SnapCarousel,
  },
  {
    slug: 'scroll-story',
    title: 'Scroll-driven animations',
    summary:
      'Animations driven by scroll offset: `scroll()` gauges, `animation-range` slices, anonymous `view()` entry cards, and a named `view-timeline` with `view-timeline-inset: 40px` driving a descendant progress bar. Release mid-scroll and the scene freezes.',
    feature: 'scroll() / view() / view-timeline',
    category: 'Animation',
    Widget: ScrollStory,
  },
  {
    slug: 'blend-mode-board',
    title: 'Blend modes',
    summary: '`mix-blend-mode` + `isolation` create a composited stacking context. RN 0.85+.',
    feature: 'mix-blend-mode',
    category: 'Visual effects',
    Widget: BlendModeBoard,
  },
  {
    slug: 'background-shorthand',
    title: 'Background shorthand',
    summary:
      'Single `background:` declarations expanding to eight longhands (comma-layered, position/size slash syntax, final-layer color) plus independent `background-position-x` and `background-position-y` longhands.',
    feature: 'background / background-position-x·y',
    category: 'Visual effects',
    Widget: BackgroundShorthandBoard,
  },
  {
    slug: 'background-blend-studio',
    title: 'Background blend modes',
    summary:
      '`background-blend-mode` keyword grid plus a stacked-layer pair. Polyfilled on RN by injecting absolutely-positioned blend layers + `isolation: isolate`; rn-web parses natively.',
    feature: 'background-blend-mode',
    category: 'Visual effects',
    Widget: BackgroundBlendStudio,
  },
  {
    slug: 'grid-tiles',
    title: 'Grid tiles',
    summary:
      'Real `display: grid` tracks: `repeat(3, 1fr)` with `grid-column: span 2`, responsive `repeat(auto-fill, minmax(100px, 1fr))`, and proportional `1fr 2fr` columns.',
    feature: 'display: grid / auto-fill / fr',
    category: 'Layout',
    Widget: GridTiles,
  },
  {
    slug: 'logical-spacing-dial',
    title: 'Logical spacing',
    summary: '`margin-inline` / `margin-block` / `padding-inline` / `inset-inline` shorthands.',
    feature: 'margin-inline',
    category: 'Layout',
    Widget: LogicalSpacingDial,
  },
  {
    slug: 'direction-board',
    title: 'Direction',
    summary:
      '`direction: ltr | rtl` drives logical inline edges, `text-align: start | end`, and `:dir(ltr)` / `:dir(rtl)` pseudo-classes. `display: contents` and `position: static` ride along as passthrough locks.',
    feature: 'direction / :dir()',
    category: 'Layout',
    Widget: DirectionBoard,
  },
  {
    slug: 'place-shelf',
    title: 'Place items / self',
    summary:
      '`place-items` and `place-self` shorthands expand to the spec longhand pair. On native only the cross-axis half lands; rn-web honors both.',
    feature: 'place-items / place-self',
    category: 'Layout',
    Widget: PlaceShelf,
  },
  {
    slug: 'box-sizing-hyphens-board',
    title: 'Box sizing + hyphens',
    summary:
      '`box-sizing: border-box | content-box` flows through unchanged on every platform; same width + padding + border, very different rendered box. `hyphens: auto | manual | none` controls automatic word breaking - Android drives the system hyphenation frequency, iOS falls back to U+00AD soft hyphens, rn-web hands the keyword to the browser.',
    feature: 'box-sizing / hyphens',
    category: 'Layout',
    Widget: BoxSizingHyphensBoard,
  },
  {
    slug: 'scroll-surfaces-board',
    title: 'Scroll surfaces',
    summary:
      '`overscroll-behavior: auto | contain | none` and `scrollbar-width: auto | none` on `styled.ScrollView`, plus `overflow-x` / `overflow-y` axis clipping.',
    feature: 'overscroll-behavior / scrollbar-width / overflow-x·y',
    category: 'Layout',
    Widget: ScrollSurfacesBoard,
  },
  {
    slug: 'aspect-ratio-gallery',
    title: 'Aspect-ratio gallery',
    summary: 'Tile grid switches between portrait, square, landscape as the window ratio changes.',
    feature: '@media (aspect-ratio)',
    category: 'Layout',
    Widget: AspectRatioGallery,
  },
  {
    slug: 'container-query-card',
    title: 'Container query card',
    summary: 'Layout reflows when the card crosses 320px wide. `:hover` (web) raises elevation.',
    feature: '@container',
    category: 'Layout',
    Widget: ContainerQueryCard,
  },
  {
    slug: 'container-units-knob',
    title: 'Container-units knob',
    summary: 'Drag the handle. Type size scales with the container, not the viewport.',
    feature: 'cqw / cqh',
    category: 'Math & units',
    Widget: ContainerUnitsKnob,
  },
  {
    slug: 'viewport-units-ribbon',
    title: 'Viewport units',
    summary:
      '`vh`, `vw`, `dvh`, `svh`, `lvh`, `vmin`, `vmax`. On rn-web they flex with the visual viewport; on iOS / Android the four height variants collapse to one value.',
    feature: 'vh / dvh / svh / lvh',
    category: 'Math & units',
    Widget: ViewportUnitsRibbon,
  },
  {
    slug: 'relative-units-scale',
    title: 'rem ladder',
    summary:
      '`rem` resolves against `ResolveEnv.rootFontSize` (default 16) on native; rn-web hands it to the browser. Each dark bar should match its muted px reference exactly.',
    feature: 'rem',
    category: 'Math & units',
    Widget: RelativeUnitsScale,
  },
  {
    slug: 'em-lh-cascade-board',
    title: 'em / lh cascade',
    summary:
      'A single `font-size` at the top of a card drives every relative measurement inside it. `em` resolves against the current font-size, `lh` against the current line-height, and `rlh` against the root line-height. Direction-aware `text-align: start` flips to the right edge under `direction: rtl`.',
    feature: 'em / lh / rlh',
    category: 'Math & units',
    Widget: EmLhCascadeBoard,
  },
  {
    slug: 'math-functions-lab',
    title: 'Math functions',
    summary:
      '`calc()`, `min()`, `max()`, `clamp()`. Static arms fold at compile; viewport arms resolve per render.',
    feature: 'calc / min / max / clamp',
    category: 'Math & units',
    Widget: MathFunctionsLab,
  },
  {
    slug: 'tree-counting-staircase',
    title: 'Tree counting',
    summary:
      'One ruleset, position-driven output: `sibling-index()` builds a width staircase and an `oklch()` hue ramp, `sibling-count()` divides a bar evenly and redistributes live as segments mount.',
    feature: 'sibling-index() / sibling-count()',
    category: 'Math & units',
    Widget: TreeCountingStaircase,
  },
  {
    slug: 'attr-driven-sizing',
    title: 'attr() typed props',
    summary:
      'CSS reads component props directly: `attr(data-size px, 48px)` sizes bars from a prop with a declared fallback, `type(<color>)` validates tints, and `attr()` composes inside `calc()`.',
    feature: 'attr()',
    category: 'Math & units',
    Widget: AttrDrivenSizing,
  },
  {
    slug: 'type-features-shelf',
    title: 'Typography features',
    summary:
      '`font-variant` and `font-variant-numeric: tabular-nums`, `line-clamp` and `-webkit-line-clamp` (static and `&[data-compact]` selector-conditional), `letter-spacing`, themed `text-decoration`, font-size keywords, and generic font families.',
    feature: 'font-variant-numeric / line-clamp',
    category: 'Typography',
    Widget: TypeFeaturesShelf,
  },
  {
    slug: 'text-wrap-shelf',
    title: 'Text wrap',
    summary:
      '`text-wrap` (`wrap`, `nowrap`, `balance`, `pretty`, `stable`), `text-wrap-mode` / `text-wrap-style` longhands, and `white-space: nowrap` single-line clipping.',
    feature: 'text-wrap / white-space: nowrap',
    category: 'Typography',
    Widget: TextWrapShelf,
  },
  {
    slug: 'caret-color-board',
    title: 'Caret color',
    summary:
      'Tint the text-insertion caret of a `styled.TextInput` with any color form: literal, `oklch`, `light-dark`, or theme. On Android the caret tints alone; the selection range keeps the platform default. iOS keeps its default caret in this release; rn-web hands the declaration to the browser.',
    feature: 'caret-color',
    category: 'Typography',
    Widget: CaretColorBoard,
  },
  {
    slug: 'text-overflow-board',
    title: 'Text overflow',
    summary:
      '`text-overflow: ellipsis | clip` paired with `text-wrap: nowrap` (single line) or `line-clamp` (multi-line). The ellipsis lands on the inline-start edge under `direction: rtl`.',
    feature: 'text-overflow',
    category: 'Typography',
    Widget: TextOverflowBoard,
  },
  {
    slug: 'text-decoration-alignment',
    title: 'Decoration vs vertical alignment',
    summary:
      'Tall `<Text>` boxes with `textAlignVertical` `top` / `center` / `bottom`. The magenta underline must track the glyphs vertically - drift on Android exposes a missing gravity offset in the decoration draw.',
    feature: 'textDecoration + textAlignVertical',
    category: 'Typography',
    Widget: TextDecorationAlignment,
  },
  {
    slug: 'field-sizing-board',
    title: 'Field sizing · autosize',
    summary:
      "`field-sizing: content` makes a `TextInput` grow with its content per CSS Forms 1 §7.1. The polyfill lifts `multiline={true}` so React Native's own measure callback handles autosize; explicit `multiline={false}` keeps the fixed height with a dev warning. rn-web hands the declaration to the browser.",
    feature: 'field-sizing: content',
    category: 'Typography',
    Widget: FieldSizingBoard,
  },
  {
    slug: 'text-input-alignment',
    title: 'TextInput vertical alignment',
    summary:
      'Tall multiline `TextInput` fields with `vertical-align` `top` / `middle` / `bottom`. On Android and rn-web the caret and placeholder should sit at the requested position before any text is typed, and follow the content once the user starts typing. iOS has no `textAlignVertical` API for TextInput in RN 0.85 and the declaration has no effect.',
    feature: 'TextInput + textAlignVertical',
    category: 'Typography',
    Widget: TextInputAlignment,
  },
  {
    slug: 'safe-area-insets-badge',
    title: 'Safe-area insets badge',
    summary:
      'Pinned via `env(safe-area-inset-*)`. Inset readout is measured from the laid-out padding on the card so it matches what that rule applied.',
    feature: 'env()',
    category: 'Responsive environment',
    Widget: SafeAreaInsetsBadge,
  },
  {
    slug: 'media-range-bars',
    title: 'Media range bars',
    summary: 'L4 range syntax: `(width >= 400px)`, `(400px <= width <= 800px)`. Resize to see.',
    feature: '@media (range)',
    category: 'Responsive environment',
    Widget: MediaRangeBars,
  },
  {
    slug: 'reduced-motion-beacon',
    title: 'Reduced motion',
    summary:
      'Pulse runs only when `prefers-reduced-motion` is off. Honors the OS accessibility setting.',
    feature: 'prefers-reduced-motion',
    category: 'Responsive environment',
    Widget: ReducedMotionBeacon,
  },
  {
    slug: 'interactivity-board',
    title: 'Interactivity',
    summary:
      '`interactivity: inert` lifts pointer, accessibility, and focus props per CSS UI 4 §5.7. Tap-blocking + screen-reader skip + D-pad focus all gated by a single declaration.',
    feature: 'interactivity',
    category: 'Selectors & state',
    Widget: InteractivityBoard,
  },
  {
    slug: 'press-interactive',
    title: 'Press states',
    summary: '`:hover`, `:focus`, `:active`, `:disabled` - wired through one selector chain.',
    feature: ':hover / :active / :disabled',
    category: 'Selectors & state',
    Widget: PressInteractive,
  },
  {
    slug: 'text-input-states',
    title: 'TextInput states',
    summary:
      '`:read-write`, `:read-only`, `:disabled` on one TextInput. `disabled` makes it non-editable and unfocusable; `readOnly` only blocks typing.',
    feature: ':disabled / :read-only / :read-write',
    category: 'Selectors & state',
    Widget: TextInputStates,
  },
  {
    slug: 'attribute-variants',
    title: 'Attribute variants',
    summary: 'Styles drive entirely off `[aria-pressed]` and `[data-variant]`. No JS branching.',
    feature: '[attr]',
    category: 'Selectors & state',
    Widget: AttributeVariants,
  },
  {
    slug: 'composite-rules',
    title: 'Composite rules',
    summary:
      'Pseudo-state nested inside `@media` - gate is breakpoint AND `:active` together. Compound `&[attr]:active` works inside `@media` too.',
    feature: '@media + :state',
    category: 'Selectors & state',
    Widget: CompositeRules,
  },
  {
    slug: 'selector-combo-board',
    title: 'Combinator selectors',
    summary:
      '`${Card} &` (descendant) and `${Card} > &` (child) - independent probes light up in their own color when their rule fires. A styled wrapper between Card and probe intercepts the child rule.',
    feature: '${Component} & / >',
    category: 'Selectors & state',
    Widget: SelectorComboBoard,
  },
  {
    slug: 'sibling-nth-board',
    title: 'Sibling + :nth-child selectors',
    summary:
      'Adjacent and general sibling combinators (`${Marker} + &`, `${Marker} ~ &`) plus the full `:nth-child` family (`:first`, `:last`, `:nth-child(odd)`, `:nth-of-type(N)`). Matched probes fill the accent color and grow tall.',
    feature: '+ / ~ / :nth-child',
    category: 'Selectors & state',
    Widget: SiblingNthBoard,
  },
  {
    slug: 'has-selector-board',
    title: ':has() selector',
    summary:
      'Card reads its own descendant subtree at render time. `&:has(${Icon})` matches when an Icon is anywhere inside; `&:has([data-state="active"])` matches on prop. Recursive walk finds deep descendants.',
    feature: ':has(simple)',
    category: 'Selectors & state',
    Widget: HasSelectorBoard,
  },
  {
    slug: 'theme-overrides',
    title: 'Scoped theme overrides',
    summary:
      'Same `Swatch` component, three `ThemeProvider` contexts. The CSS reads `${theme.colors.accent}`; each subtree resolves it differently because the override deep-merges into the parent theme.',
    feature: 'createTheme + ThemeProvider',
    category: 'Theming',
    Widget: ThemeOverrides,
  },
  {
    slug: 'css-variables-board',
    title: 'CSS custom properties',
    summary:
      'Declare `--name: value;` on any styled component, read it back through `var(--name, fallback?)` from any descendant. Honors the full CSS Variables L1 contract: cascade (nearer ancestor wins), fallback chains, nested `var()` in the fallback, and shorthand expansion of the substituted text.',
    feature: '--* / var()',
    category: 'Theming',
    Widget: CssVariablesBoard,
  },
  {
    slug: 'important-board',
    title: '!important',
    summary:
      'Within a single styled component, `!important` beats normal declarations from any matched bucket regardless of source order: base, `@media`, attribute, pseudo state, `:has()`, combinators. Shorthand `!important` propagates to every longhand. Web-aligned: a styled `!important` beats the runtime `style={{}}` prop.',
    feature: '!important',
    category: 'Selectors & state',
    Widget: ImportantBoard,
  },
  {
    slug: 'shorthands-units-parity',
    title: 'Borders, logical sizing & absolute units',
    summary:
      'Physical per-side borders, logical sizing (`inline-size` / `block-size`), 2-corner radii, `input-security`, and absolute length units (`pt` / `cm` / `in`).',
    feature: 'inline-size / input-security / pt·in·cm',
    category: 'Layout',
    Widget: ShorthandsUnitsWidget,
  },
  {
    slug: 'cascade-inheritance',
    title: 'Cascade & inheritance',
    summary:
      'Scoped `color-scheme`, `currentColor` cascade into `border-color` and `color-mix()`, `View` to `Text` typography inheritance, `font-weight: bolder | lighter`, CSS-wide keywords (`initial`, `inherit`, `unset`, `all: initial`), and `@layer` ordering.',
    feature: 'color-scheme / @layer / cascade',
    category: 'Theming',
    Widget: CascadeInheritanceWidget,
  },
  {
    slug: 'values-5-functions',
    title: 'Values 5 & color functions',
    summary:
      '`contrast-color()`, dynamic CSS Values 4 math (`abs()`, `round()`, `hypot()`), `progress()`, `if()`, `inherit(--prop)`, `first-valid()`, `random()` / `random-item()`, and `env(preferred-text-scale)` / `env(keyboard-inset-height)`.',
    feature: 'contrast-color / if / env',
    category: 'Math & units',
    Widget: Values5FunctionsWidget,
  },
  {
    slug: 'queries-extended',
    title: 'Extended queries',
    summary:
      'MQ4 `not`/`or`, `resolution`, `prefers-contrast`, `prefers-reduced-transparency`, `inverted-colors`, `hover`/`pointer`, `@container` `inline-size` + `style()`, `@supports selector()`, `@custom-media`, and `@when`/`@else`.',
    feature: '@media / @container / @when',
    category: 'Responsive environment',
    Widget: QueriesExtendedWidget,
  },
  {
    slug: 'selectors-pseudo-elements',
    title: 'Selectors & pseudo-elements',
    summary:
      '`:empty`, `:checked` / `:unchecked` / `:indeterminate`, `:placeholder-shown`, `::placeholder`, `::selection`, `:focus-within`, `:root`, compound `:has()`, multi-hop combinators, and `::before` / `::after`.',
    feature: ':empty / :has / ::before',
    category: 'Selectors & state',
    Widget: SelectorsPseudoElementsWidget,
  },
  {
    slug: 'layout-paint-scroll',
    title: 'Visibility, sticky & fixed positioning',
    summary:
      'Standalone `background-image: url()` / `image-set()`, `visibility: hidden`, `position: sticky` with top inset and push-off, and `FixedPortalHost` with `position: fixed`.',
    feature: 'url() / visibility / sticky / fixed',
    category: 'Layout',
    Widget: LayoutPaintScrollWidget,
  },
];

export function getFidget(slug: string): FidgetEntry | undefined {
  return fidgets.find(f => f.slug === slug);
}

const CATEGORY_ORDER: FidgetCategory[] = [
  'Color',
  'Visual effects',
  'Animation',
  'Layout',
  'Math & units',
  'Typography',
  'Responsive environment',
  'Selectors & state',
  'Theming',
];

export function fidgetsByCategory(): Array<{ category: FidgetCategory; entries: FidgetEntry[] }> {
  const groups = new Map<FidgetCategory, FidgetEntry[]>();
  for (const f of fidgets) {
    const list = groups.get(f.category);
    if (list) list.push(f);
    else groups.set(f.category, [f]);
  }
  const ordered: Array<{ category: FidgetCategory; entries: FidgetEntry[] }> = [];
  for (const category of CATEGORY_ORDER) {
    const entries = groups.get(category);
    if (entries) ordered.push({ category, entries });
  }
  return ordered;
}
