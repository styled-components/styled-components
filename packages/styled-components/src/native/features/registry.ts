import type { Resolver } from '../resolverTypes';
import type { ShorthandHandler } from '../transform/shorthands';
import type { Token } from '../transform/tokens';

/**
 * Runtime element-props polyfill hook (for example `background-blend-mode`
 * and standalone `url()` / `image-set()`).
 */
export interface ElementPolyfillPack {
  applyStylePolyfills: (
    elementProps: Record<string, unknown>,
    layerSlot?: boolean
  ) => Record<string, unknown>;
  hasBackgroundBlendMode: (style: unknown) => boolean;
  withoutBackgroundBlendMode: (elementProps: Record<string, unknown>) => Record<string, unknown>;
}

/**
 * Function-form element polyfill accepted by {@link registerElementPolyfill}.
 */
export type ElementPolyfillFn = (
  elementProps: Record<string, unknown>,
  layerSlot?: boolean
) => Record<string, unknown>;

/**
 * Optional modern color math hook (`oklch`, `oklab`, `lab`, `lch`, `color()`,
 * `color-mix()`, relative colors, and `contrast-color()`).
 */
export interface ColorMathPack {
  hasRelativeFromPrefix: (value: string, parenIdx: number) => boolean;
  isStaticColorToken: (tok: Token) => boolean;
  staticColorFunctionToHex: (tok: Token) => string | null;
}

/**
 * Optional anchor positioning hook (`anchor()`, `anchor-size()`, `position-area`).
 */
export interface AnchorPack {
  buildAnchorResolver: (value: string, prop: string, isSize: boolean) => Resolver | null;
  positionAreaHandler: ShorthandHandler;
}

/**
 * Optional CSS Grid width computation hook used by `StyledNativeComponent`.
 */
export interface GridPack {
  computeGridItemWidth: (
    template: unknown,
    containerWidth: number,
    colGap: number,
    itemIndex: number,
    span?: number
  ) => number;
}

export type SupportsMatcher = (condition: string) => boolean;

interface NativeFeatureRegistryState {
  anchorPack: AnchorPack | undefined;
  colorMathPack: ColorMathPack | undefined;
  elementPolyfillFn: ElementPolyfillFn | undefined;
  elementPolyfillPack: ElementPolyfillPack | undefined;
  gridPack: GridPack | undefined;
  supportsMatcher: SupportsMatcher | undefined;
}

const REGISTRY_SYMBOL = Symbol.for('styled-components.native.features');

function getRegistryState(): NativeFeatureRegistryState {
  const g = globalThis as Record<symbol, NativeFeatureRegistryState | undefined>;
  let state = g[REGISTRY_SYMBOL];
  if (state === undefined) {
    state = {
      anchorPack: undefined,
      colorMathPack: undefined,
      elementPolyfillFn: undefined,
      elementPolyfillPack: undefined,
      gridPack: undefined,
      supportsMatcher: undefined,
    };
    g[REGISTRY_SYMBOL] = state;
  }
  return state;
}

/**
 * Register an element-level polyfill function or full polyfill pack.
 * Pass `undefined` to clear the registration.
 */
export function registerElementPolyfill(
  polyfill: ElementPolyfillFn | ElementPolyfillPack | undefined
): void {
  const state = getRegistryState();
  if (polyfill === undefined) {
    state.elementPolyfillFn = undefined;
    state.elementPolyfillPack = undefined;
    return;
  }
  if (typeof polyfill === 'function') {
    state.elementPolyfillFn = polyfill;
    state.elementPolyfillPack = undefined;
    return;
  }
  state.elementPolyfillFn = polyfill.applyStylePolyfills;
  state.elementPolyfillPack = polyfill;
}

/** Return the currently registered element-level polyfill function, if any. */
export function getElementPolyfill(): ElementPolyfillFn | undefined {
  return getRegistryState().elementPolyfillFn;
}

/** Return the currently registered full element polyfill pack, if any. */
export function getElementPolyfillPack(): ElementPolyfillPack | undefined {
  return getRegistryState().elementPolyfillPack;
}

/**
 * Run the registered element-level polyfill, or return `elementProps`
 * unchanged when no paint feature pack is registered.
 */
export function runElementPolyfill(
  elementProps: Record<string, unknown>,
  layerSlot = false
): Record<string, unknown> {
  const fn = getRegistryState().elementPolyfillFn;
  if (fn === undefined) return elementProps;
  return fn(elementProps, layerSlot);
}

/** Register the optional color-math feature pack. Pass `undefined` to clear. */
export function registerColorMathPack(pack: ColorMathPack | undefined): void {
  getRegistryState().colorMathPack = pack;
}

/** Return the currently registered color-math pack, if any. */
export function getColorMathPack(): ColorMathPack | undefined {
  return getRegistryState().colorMathPack;
}

/** Register the optional anchor-positioning feature pack. Pass `undefined` to clear. */
export function registerAnchorPack(pack: AnchorPack | undefined): void {
  getRegistryState().anchorPack = pack;
}

/** Return the currently registered anchor-positioning pack, if any. */
export function getAnchorPack(): AnchorPack | undefined {
  return getRegistryState().anchorPack;
}

/** Register the optional grid layout feature pack. Pass `undefined` to clear. */
export function registerGridPack(pack: GridPack | undefined): void {
  getRegistryState().gridPack = pack;
}

/** Return the currently registered grid layout pack, if any. */
export function getGridPack(): GridPack | undefined {
  return getRegistryState().gridPack;
}

/** Register the `@supports` matcher so resolvers do not pull `compileNative` into sub-bundles. */
export function registerSupportsMatcher(matcher: SupportsMatcher | undefined): void {
  getRegistryState().supportsMatcher = matcher;
}

/** Return the currently registered `@supports` matcher, if any. */
export function getSupportsMatcher(): SupportsMatcher | undefined {
  return getRegistryState().supportsMatcher;
}
