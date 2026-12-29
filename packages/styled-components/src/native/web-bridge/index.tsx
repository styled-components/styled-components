/**
 * rn-web bridge. Routes `styled-components/native` consumers
 * running under react-native-web through the web pipeline (CSSOM
 * insertRule, hashed className output); no RN style object is built for
 * react-native-web to re-tokenize into atomic CSS.
 *
 * The mechanism is styleq's `$$css` escape hatch. Each rn-web primitive
 * is wrapped in a shim that converts the className
 * the web `styled` factory hands it into a `{ $$css: true, sc: cls }`
 * style entry; rn-web composes that into its DOM className alongside
 * its own atomic classes.
 *
 * The bridged surface mirrors `styled-components/native`'s alias list,
 * lifted to whichever components rn-web actually exports at runtime.
 * Web-native HTML elements (`styled.a`, `styled.select`, `styled.div`,
 * etc.) and arbitrary `styled(Component)` calls work for free because
 * the underlying factory is the web `styled` — only the rn-web
 * primitives need the `$$css` shim.
 *
 * @see ../../test/rn-web-contract.test.tsx — locks the $$css contract
 */

import * as React from 'react';

// react-native ships its own types; react-native-web is the runtime
// substrate when the host bundler maps `react-native` → `react-native-web`.
// rn-web mirrors RN's component API so the types apply cleanly.
import type {
  ActivityIndicator as RNActivityIndicator,
  Button as RNButton,
  FlatList as RNFlatList,
  Image as RNImage,
  ImageBackground as RNImageBackground,
  InputAccessoryView as RNInputAccessoryView,
  KeyboardAvoidingView as RNKeyboardAvoidingView,
  Modal as RNModal,
  Pressable as RNPressable,
  RefreshControl as RNRefreshControl,
  SafeAreaView as RNSafeAreaView,
  ScrollView as RNScrollView,
  SectionList as RNSectionList,
  StatusBar as RNStatusBar,
  Switch as RNSwitch,
  Text as RNText,
  TextInput as RNTextInput,
  TouchableHighlight as RNTouchableHighlight,
  TouchableNativeFeedback as RNTouchableNativeFeedback,
  TouchableOpacity as RNTouchableOpacity,
  TouchableWithoutFeedback as RNTouchableWithoutFeedback,
  View as RNView,
  VirtualizedList as RNVirtualizedList,
} from 'react-native';
const reactNativeWeb = require('react-native-web') as Record<string, unknown>;

import type { StyledTextInputProps } from '../textInputTypes';
import styledWeb from '../../constructors/styled';
import rawCreateTheme from '../../constructors/createTheme';
import RawThemeProvider, {
  ThemeConsumer,
  ThemeContext,
  useTheme,
} from '../../models/ThemeProvider';
import css from '../../constructors/css';
import keyframes from '../../constructors/keyframes';
import createGlobalStyle from '../../constructors/createGlobalStyle';
import withTheme from '../../hoc/withTheme';
import isStyledComponent from '../../utils/isStyledComponent';
import { warnOnce } from '../../utils/warnOnce';
import { GLOBAL_ID_PREFIX, IS_BROWSER, SC_VERSION } from '../../constants';
import { mainSheet, StyleSheetManager } from '../../models/StyleSheetManager';
import ServerStyleSheet from '../../models/ServerStyleSheet';
import {
  forEachTopDecl,
  hasSlotSentinel,
  normalize,
  spliceSentinels,
  staysOneField,
} from '../../parser/scan';
import { useEndEventRef } from './endEvents';
import type { Styled } from '../../constructors/constructWithOptions';
import type { DefaultTheme, RuleSet, WebTarget } from '../../types';
import type { SafeAreaInsetsProviderProps } from '../safeArea';

const COLOR_SCHEME_ID = GLOBAL_ID_PREFIX + 'rnw-color-scheme';
// Opt the document into both color schemes with zero specificity so
// `light-dark()` and `useColorScheme()` follow the OS without mutating
// `<html>` inline style or overriding author `:root` declarations.
if (
  IS_BROWSER &&
  typeof document !== 'undefined' &&
  document.head &&
  !mainSheet.hasNameForId(COLOR_SCHEME_ID, 'base')
) {
  mainSheet.insertRules(COLOR_SCHEME_ID, 'base', [':where(:root){color-scheme:light dark;}']);
}

type BridgedProps = {
  className?: string;
  style?: unknown;
  [key: string]: unknown;
};

/**
 * rn-web's `preprocess.js` emits `matrix(${vals.join(',')})` for
 * `transform: [{matrix: [...]}]` regardless of element count. With a
 * 16-element matrix the result is `matrix(a, b, c, ..., p)` which
 * isn't valid CSS — `matrix()` takes 6 args, `matrix3d()` takes 16.
 * The browser drops the entire `transform` declaration as invalid,
 * collapsing 3D transforms (every face stacks at origin).
 *
 * Rewrite 16-element matrix entries to `matrix3d` before rn-web's
 * preprocess sees them so the right CSS function name is emitted.
 */
function rewrite3dMatrices(style: unknown): unknown {
  if (style == null || typeof style !== 'object') return style;
  if (Array.isArray(style)) {
    let out: unknown[] | undefined;
    for (let i = 0; i < style.length; i++) {
      const before = style[i];
      const after = rewrite3dMatrices(before);
      if (after !== before) {
        if (out === undefined) out = style.slice(0, i);
        out.push(after);
      } else if (out !== undefined) {
        out.push(before);
      }
    }
    return out ?? style;
  }
  const obj = style as Record<string, unknown>;
  const t = obj.transform;
  if (!Array.isArray(t)) return style;
  let rewritten: unknown[] | undefined;
  for (let i = 0; i < t.length; i++) {
    const entry = t[i];
    if (
      entry != null &&
      typeof entry === 'object' &&
      Array.isArray((entry as { matrix?: unknown[] }).matrix) &&
      (entry as { matrix: unknown[] }).matrix.length === 16
    ) {
      if (rewritten === undefined) rewritten = t.slice(0, i);
      rewritten.push({ matrix3d: (entry as { matrix: unknown[] }).matrix });
    } else if (rewritten !== undefined) {
      rewritten.push(entry);
    }
  }
  return rewritten !== undefined ? { ...obj, transform: rewritten } : style;
}

/** Per-alias prop fix `bridgePrimitive` applies after the props are built; one value per alias. */
const PrimitiveFix = {
  DisabledOnRoot: 1,
  None: 0,
  ReadOnlyFalseOmitted: 2,
} as const;

type PrimitiveFixKind = (typeof PrimitiveFix)[keyof typeof PrimitiveFix];

const primitiveFixes: Partial<Record<KnownAlias, PrimitiveFixKind>> = {
  Switch: PrimitiveFix.DisabledOnRoot,
  Text: PrimitiveFix.DisabledOnRoot,
  TextInput: PrimitiveFix.ReadOnlyFalseOmitted,
};

/**
 * Wrap a rn-web primitive so the web pipeline's `className` prop becomes a
 * styleq `$$css` entry in `style`. rn-web's createDOMProps reads `style`
 * exclusively for className generation, so we must deliver our class
 * through `style` to land on the DOM.
 */
function bridgePrimitive(
  Component: React.ComponentType<BridgedProps>,
  displayName: string,
  fix: PrimitiveFixKind
): React.FunctionComponent<BridgedProps & React.RefAttributes<unknown>> {
  // React 19 ref-as-prop; no `React.forwardRef` wrapper, matching
  // StyledComponent and StyledNativeComponent. The ref arrives in props
  // and is handed straight back to the primitive below.
  const Bridged = (props: BridgedProps & React.RefAttributes<unknown>) => {
    // `pointerEvents` is destructured off (not deleted) because rn-web
    // deprecates the prop in favor of `style.pointerEvents`. Values
    // `auto | none | box-none | box-only` pass through identically to
    // rn-web's own `pointerEventsStyles` map.
    const { className, style, pointerEvents, ref } = props;
    // Completion props never reach the DOM through rn-web's allowlist.
    // The hook listens on the host node instead. See endEvents.ts.
    const hostRef = useEndEventRef(props.onAnimationEnd, props.onTransitionEnd, ref);
    // Copy props in a single pass without object-rest destructuring (avoids
    // importing tslib's `__rest`, which is not a declared dep) or `delete`
    // (keeps the object in fast mode). Raw `data-*` props are camelCased into
    // rn-web's `dataSet` API so attribute selectors match on the DOM, and
    // `__proto__` is defined as an own data property to prevent prototype
    // reassignment.
    const finalProps: Record<string, unknown> = {};
    let dataSet: Record<string, unknown> | undefined;
    const omitReadOnly = fix === PrimitiveFix.ReadOnlyFalseOmitted;
    for (const key in props) {
      if (
        key === 'className' ||
        key === 'style' ||
        key === 'pointerEvents' ||
        key === 'ref' ||
        key === 'onAnimationEnd' ||
        key === 'onTransitionEnd' ||
        !Object.prototype.hasOwnProperty.call(props, key)
      ) {
        continue;
      }
      if (key.charCodeAt(0) === 100 /* 'd' */ && key.startsWith('data-')) {
        if (dataSet === undefined) dataSet = {};
        dataSet[key.slice(5).replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())] = props[key];
        continue;
      }
      // rn-web makes an input read-only for any non-null `aria-readonly`, `false` included.
      if (omitReadOnly && key === 'aria-readonly' && props[key] === false) {
        continue;
      }
      if (key === '__proto__') {
        Object.defineProperty(finalProps, key, {
          configurable: true,
          enumerable: true,
          value: props[key],
          writable: true,
        });
        continue;
      }
      finalProps[key] = props[key];
    }
    const fixedStyle = rewrite3dMatrices(style);
    const classLayer = className ? { $$css: true, sc: className } : null;
    const pointerLayer = pointerEvents != null ? { pointerEvents } : null;
    let finalStyle: unknown = fixedStyle;
    if (classLayer || pointerLayer) {
      const layers: unknown[] = [];
      if (classLayer) layers.push(classLayer);
      if (Array.isArray(fixedStyle)) layers.push(...fixedStyle);
      else if (fixedStyle != null) layers.push(fixedStyle);
      if (pointerLayer) layers.push(pointerLayer);
      finalStyle = layers;
    }
    if (dataSet !== undefined) {
      if (props.dataSet && typeof props.dataSet === 'object') {
        Object.assign(dataSet, props.dataSet);
      }
      finalProps.dataSet = dataSet;
    }
    // rn-web gives a Switch's `disabled` to its inner checkbox and writes nothing from a Text's,
    // so the element that carries the class would otherwise never match `:disabled`.
    if (fix === PrimitiveFix.DisabledOnRoot && props.disabled === true) {
      finalProps['aria-disabled'] = true;
    }
    finalProps.ref = hostRef;
    finalProps.style = finalStyle;
    return React.createElement(Component, finalProps);
  };
  Bridged.displayName = displayName;
  return Bridged;
}

/**
 * Full rn-web alias surface that the native entry exposes. The bridge
 * mirrors it so consumers swapping `styled-components/native` for the
 * bridge subpath see the same primitives. Each alias is constructed
 * lazily on first access (matches the native entry's `Object.defineProperty`
 * pattern) so unused primitives stay tree-shake-friendly.
 *
 * Aliases not present in the installed rn-web build throw on access
 * with a developer-readable message, matching native-entry behavior.
 */
const aliases = [
  'ActivityIndicator',
  'Button',
  'FlatList',
  'Image',
  'ImageBackground',
  'InputAccessoryView',
  'KeyboardAvoidingView',
  'Modal',
  'Pressable',
  'RefreshControl',
  'SafeAreaView',
  'ScrollView',
  'SectionList',
  'StatusBar',
  'Switch',
  'Text',
  'TextInput',
  'TouchableHighlight',
  'TouchableNativeFeedback',
  'TouchableOpacity',
  'TouchableWithoutFeedback',
  'View',
  'VirtualizedList',
] as const;

type KnownAlias = (typeof aliases)[number];

type BridgedNamespace = {
  ActivityIndicator: Styled<
    'web',
    typeof RNActivityIndicator,
    React.ComponentPropsWithRef<typeof RNActivityIndicator>
  >;
  Button: Styled<'web', typeof RNButton, React.ComponentPropsWithRef<typeof RNButton>>;
  FlatList: Styled<'web', typeof RNFlatList, React.ComponentPropsWithRef<typeof RNFlatList>>;
  Image: Styled<'web', typeof RNImage, React.ComponentPropsWithRef<typeof RNImage>>;
  ImageBackground: Styled<
    'web',
    typeof RNImageBackground,
    React.ComponentPropsWithRef<typeof RNImageBackground>
  >;
  InputAccessoryView: Styled<
    'web',
    typeof RNInputAccessoryView,
    React.ComponentPropsWithRef<typeof RNInputAccessoryView>
  >;
  KeyboardAvoidingView: Styled<
    'web',
    typeof RNKeyboardAvoidingView,
    React.ComponentPropsWithRef<typeof RNKeyboardAvoidingView>
  >;
  Modal: Styled<'web', typeof RNModal, React.ComponentPropsWithRef<typeof RNModal>>;
  Pressable: Styled<'web', typeof RNPressable, React.ComponentPropsWithRef<typeof RNPressable>>;
  RefreshControl: Styled<
    'web',
    typeof RNRefreshControl,
    React.ComponentPropsWithRef<typeof RNRefreshControl>
  >;
  SafeAreaView: Styled<
    'web',
    typeof RNSafeAreaView,
    React.ComponentPropsWithRef<typeof RNSafeAreaView>
  >;
  ScrollView: Styled<'web', typeof RNScrollView, React.ComponentPropsWithRef<typeof RNScrollView>>;
  SectionList: Styled<
    'web',
    typeof RNSectionList,
    React.ComponentPropsWithRef<typeof RNSectionList>
  >;
  StatusBar: Styled<'web', typeof RNStatusBar, React.ComponentPropsWithRef<typeof RNStatusBar>>;
  Switch: Styled<'web', typeof RNSwitch, React.ComponentPropsWithRef<typeof RNSwitch>>;
  Text: Styled<'web', typeof RNText, React.ComponentPropsWithRef<typeof RNText>>;
  TextInput: Styled<
    'web',
    typeof RNTextInput,
    React.ComponentPropsWithRef<typeof RNTextInput> & StyledTextInputProps
  >;
  TouchableHighlight: Styled<
    'web',
    typeof RNTouchableHighlight,
    React.ComponentPropsWithRef<typeof RNTouchableHighlight>
  >;
  TouchableNativeFeedback: Styled<
    'web',
    typeof RNTouchableNativeFeedback,
    React.ComponentPropsWithRef<typeof RNTouchableNativeFeedback>
  >;
  TouchableOpacity: Styled<
    'web',
    typeof RNTouchableOpacity,
    React.ComponentPropsWithRef<typeof RNTouchableOpacity>
  >;
  TouchableWithoutFeedback: Styled<
    'web',
    typeof RNTouchableWithoutFeedback,
    React.ComponentPropsWithRef<typeof RNTouchableWithoutFeedback>
  >;
  View: Styled<'web', typeof RNView, React.ComponentPropsWithRef<typeof RNView>>;
  VirtualizedList: Styled<
    'web',
    typeof RNVirtualizedList,
    React.ComponentPropsWithRef<typeof RNVirtualizedList>
  >;
};

/**
 * Per-alias baseline styles. Pressable renders as `<div>` (or
 * `<button>` when a role is set) on rn-web and inherits the default
 * text cursor; users can't tell at a glance which elements are
 * interactive. The baseline restores web affordance. Authored CSS in
 * downstream components overrides as usual.
 */
const baselineCss: Partial<Record<KnownAlias, string>> = {
  Pressable: 'cursor: pointer;',
};

/**
 * CSS-to-prop lifts for primitives whose rn-web rendering doesn't
 * pick up the spec CSS surface. rn-web abstracts the HTML element
 * away (Image renders as `<div>` with background-image, Switch as a
 * custom div/span tree), so declarations like `object-fit` or
 * `accent-color` reach the CSSOM but have no visual effect on the
 * rendered output. The lift pulls the value out of the authored CSS and
 * hands it to rn-web as the component prop that the component actually
 * consumes.
 *
 * Limitations:
 * - Static values only. Dynamic interpolations (e.g.
 *   `object-fit: ${p => p.$fit}`) aren't lifted; consumers needing
 *   dynamic values should pass `resizeMode={...}` / `trackColor={...}`
 *   directly as props on the rendered element.
 */
type CssLiftEntry = { prop: string; transform?: (v: string) => unknown };
type CssLiftMap = Record<string, CssLiftEntry>;

const imageLifts: CssLiftMap = {
  // `fill` maps to `stretch` (no aspect preservation); `none` to `center`;
  // `scale-down` collapses to `contain` (nearest rn-web analog).
  'object-fit': {
    prop: 'resizeMode',
    transform: v => {
      const lower = v.toLowerCase();
      if (lower === 'fill') return 'stretch';
      if (lower === 'none') return 'center';
      if (lower === 'scale-down') return 'contain';
      return lower;
    },
  },
};

/**
 * Canonicalize any browser-recognized color value to the
 * `rgba(r, g, b, a)` form that rn-web's
 * `@react-native/normalize-colors` accepts. Paint the value onto a
 * 1×1 canvas and read back the resulting pixel — modern color
 * functions (`oklch()`, `color-mix()`, `lab()`, `oklab()`, `lch()`,
 * `hwb()`) flow through the actual paint pipeline so the result is
 * always rgba.
 *
 * Caveats:
 * - `AccentColor` system color and `accent-color: auto` both depend
 *   on the form-control context to resolve their actual value;
 *   canvas has no such context and falls back to black. We special-
 *   case those to a sensible cross-platform default (Chrome's
 *   internal blue) instead of letting them paint as black.
 * - `getComputedStyle().accentColor` would seem like an alternative,
 *   but Chrome preserves modern color function syntax in computed
 *   style and keeps `auto` as a keyword — both still rejected by
 *   rn-web's normalizer.
 *
 * Resolved once at construction time; the resolved value is captured
 * into the styled-component's attrs.
 */
let __bridgeColorCanvas: CanvasRenderingContext2D | null | undefined;
// Chrome's default form-control accent (close to the spec's
// recommended UA default). Used when the input is `auto` or
// `AccentColor` and the browser has no system accent to substitute.
const BRIDGE_ACCENT_AUTO_FALLBACK = 'rgba(0, 95, 184, 1)';
function canonicalizeColor(input: string): string {
  if (typeof document === 'undefined') return input;
  if (input === 'auto' || input === 'AccentColor') return BRIDGE_ACCENT_AUTO_FALLBACK;
  if (__bridgeColorCanvas === undefined) {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      // `willReadFrequently` opts into a software-backed canvas so
      // repeated `getImageData()` reads don't pay the GPU-readback
      // cost (Canvas2D spec note). Browsers also stop warning about
      // hot getImageData loops once the flag is set.
      __bridgeColorCanvas = canvas.getContext('2d', { willReadFrequently: true });
    } catch {
      __bridgeColorCanvas = null;
    }
  }
  if (__bridgeColorCanvas === null) return input;
  try {
    __bridgeColorCanvas.clearRect(0, 0, 1, 1);
    __bridgeColorCanvas.fillStyle = '#000';
    __bridgeColorCanvas.fillStyle = input;
    __bridgeColorCanvas.fillRect(0, 0, 1, 1);
  } catch {
    return input;
  }
  const data = __bridgeColorCanvas.getImageData(0, 0, 1, 1).data;
  const r = data[0];
  const g = data[1];
  const b = data[2];
  const a = data[3] / 255;
  return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + a + ')';
}

const lineClampLift: CssLiftEntry = {
  prop: 'numberOfLines',
  transform: v => {
    const n = parseInt(v, 10);
    return Number.isFinite(n) && n > 0 ? n : 1;
  },
};

const textLifts: CssLiftMap = {
  '-webkit-line-clamp': lineClampLift,
  'line-clamp': lineClampLift,
  'text-wrap': {
    prop: 'numberOfLines',
    transform: v => (v.toLowerCase() === 'nowrap' ? 1 : undefined),
  },
};

const textInputLifts: CssLiftMap = {
  'field-sizing': {
    prop: 'multiline',
    transform: v => (v.toLowerCase() === 'content' ? true : undefined),
  },
  'input-security': {
    prop: 'secureTextEntry',
    transform: v => {
      const lower = v.toLowerCase();
      if (lower === 'auto') return true;
      if (lower === 'none') return false;
      return undefined;
    },
  },
};

const switchLifts: CssLiftMap = {
  // rn-web Switch consumes color via `trackColor.true|false` only;
  // authored `accent-color` never reaches the custom-rendered control.
  // Canonicalize through canvas2d so oklch / lab / color-mix / system
  // colors fold to the rgba subset rn-web's normalizeColor accepts.
  'accent-color': {
    prop: 'trackColor',
    transform: v => {
      const canonical = canonicalizeColor(v);
      return { false: canonical, true: canonical };
    },
  },
};

const liftsByAlias: Partial<Record<KnownAlias, CssLiftMap>> = {
  Image: imageLifts,
  ImageBackground: imageLifts,
  Switch: switchLifts,
  Text: textLifts,
  TextInput: textInputLifts,
};

/**
 * Union of every per-primitive lift. Applied to every `styled(Component)`
 * call (including extensions like `styled(MyText)` that wrap a bridged
 * primitive) so the lift survives even when the consumer doesn't reach
 * for the alias getter directly. Each lift's prop is consumed only by
 * the underlying rn-web primitive that expects it; rn-web silently
 * ignores unknown props on other primitives, so cross-application is
 * harmless.
 */
const allLifts: CssLiftMap = {
  ...imageLifts,
  ...switchLifts,
  ...textLifts,
  ...textInputLifts,
};

/**
 * `styled(TextInput)` (importing from 'react-native') needs to land on
 * the bridge shim so the web className reaches the DOM via styleq's
 * `$$css` escape hatch. The WeakMap maps each raw rn-web primitive to
 * the matching `bridgePrimitive`-wrapped variant; the alias-getter
 * seeding loop below fills every entry at module load.
 */
const rawToBridged = new WeakMap<object, React.ComponentType<BridgedProps>>();

function bridgeStyledCall(target: WebTarget): unknown {
  let effectiveTarget = target;
  if (target !== null && (typeof target === 'function' || typeof target === 'object')) {
    const bridged = rawToBridged.get(target);
    if (bridged !== undefined) effectiveTarget = bridged;
  }
  // `Factoryish` is the loose shape the lift wrapper needs from the web factory; the
  // factory's own generic template signature does not unify with it (TS2345 on the
  // `...args: unknown[]` parameter).
  const result = styledWeb(effectiveTarget) as unknown as Factoryish;
  return wrapBridgeFactory(result, allLifts);
}
const bridgedShorthands = new Map<string, Factoryish>();

/**
 * HTML and SVG shorthands (`styled.a`, `styled.div`) come from the web factory
 * wrapped in the bridge's lifts. Whether a name is a tag shorthand at all is the
 * web factory's decision, so this asks it rather than repeating the test; the
 * alias getters installed below own every name they define.
 */
const styled = new Proxy(bridgeStyledCall, {
  get(target, prop) {
    if (typeof prop === 'string') {
      const cached = bridgedShorthands.get(prop);
      if (cached !== undefined) return cached;

      if (!(prop in target)) {
        const webFactory: unknown = Reflect.get(styledWeb, prop);
        if (typeof webFactory === 'function') {
          const bridged = wrapBridgeFactory(webFactory as Factoryish, allLifts);
          bridgedShorthands.set(prop, bridged);
          return bridged;
        }
      }
    }

    return Reflect.get(target, prop);
  },

  /** Match the web factory so `'div' in styled` agrees with `styled.div`. */
  has(target, prop) {
    return prop in target || Reflect.has(styledWeb, prop);
  },
}) as typeof styledWeb & BridgedNamespace;

type Factoryish = ((
  strings: TemplateStringsArray,
  ...args: unknown[]
) => React.ComponentType<unknown>) & {
  attrs: (a: unknown) => Factoryish;
  withConfig: (c: unknown) => Factoryish;
};

const BRIDGE_LIFTED_KEY = '$__scBridgeLifted';

function wrapUserAttrs(a: unknown): unknown {
  if (typeof a === 'function') {
    if (a.length >= 2) return a;
    return (p: Record<string, unknown>) => {
      const res = (a as (props: Record<string, unknown>) => Record<string, unknown>)(p);
      const prev = p[BRIDGE_LIFTED_KEY] as Set<string> | undefined;
      if (prev !== undefined && res !== null && typeof res === 'object') {
        let next: Set<string> | undefined;
        for (const k in res) {
          if (prev.has(k)) {
            if (next === undefined) next = new Set(prev);
            next.delete(k);
          }
        }
        if (next !== undefined) return { ...res, [BRIDGE_LIFTED_KEY]: next };
      }
      return res;
    };
  }
  if (a !== null && typeof a === 'object') {
    const keys = Object.keys(a);
    if (keys.length === 0) return a;
    return (p: Record<string, unknown>) => {
      const prev = p[BRIDGE_LIFTED_KEY] as Set<string> | undefined;
      if (prev !== undefined) {
        let next: Set<string> | undefined;
        for (let i = 0; i < keys.length; i++) {
          if (prev.has(keys[i])) {
            if (next === undefined) next = new Set(prev);
            next.delete(keys[i]);
          }
        }
        if (next !== undefined) {
          return { ...(a as Record<string, unknown>), [BRIDGE_LIFTED_KEY]: next };
        }
      }
      return a;
    };
  }
  return a;
}

/**
 * Re-wraps `.attrs()` / `.withConfig()` so the lift extraction survives
 * the `.withConfig({componentId, displayName})` chain that
 * `babel-plugin-styled-components` synthesizes on every declaration.
 */
function wrapBridgeFactory(target: Factoryish, lifts?: CssLiftMap): Factoryish {
  if (lifts === undefined) return target;
  const wrapped = ((strings: TemplateStringsArray, ...args: unknown[]) => {
    const liftedAttrs = extractCssLifts(strings, lifts);
    const withLifts =
      Object.keys(liftedAttrs).length > 0
        ? target.attrs((p: Record<string, unknown>) => {
            const prev = p[BRIDGE_LIFTED_KEY] as Set<string> | undefined;
            let out: Record<string, unknown> | undefined;
            let next: Set<string> | undefined;
            for (const k in liftedAttrs) {
              if (!(k in p) || prev?.has(k)) {
                if (out === undefined) out = {};
                out[k] = liftedAttrs[k];
                if (next === undefined) next = prev !== undefined ? new Set(prev) : new Set();
                next.add(k);
              }
            }
            if (out === undefined) return {};
            if (next !== undefined) out[BRIDGE_LIFTED_KEY] = next;
            return out;
          })
        : target;
    return withLifts(strings, ...args);
  }) as Factoryish;
  wrapped.attrs = (a: unknown) => wrapBridgeFactory(target.attrs(wrapUserAttrs(a)), lifts);
  wrapped.withConfig = (c: unknown) => wrapBridgeFactory(target.withConfig(c), lifts);
  return wrapped;
}

const IMPORTANT_RE = /![ \t\n\r\f]*important$/i;

/**
 * Parse the static structure of a tagged template and extract top-level,
 * non-commented, last-declaration-wins CSS declarations matching `lifts`.
 * Dynamic interpolation slots use parser sentinels so a slot cannot corrupt
 * adjacent static declarations; a dynamic declaration clears any earlier
 * static value for the same property.
 */
function extractCssLifts(
  strings: TemplateStringsArray,
  lifts: CssLiftMap
): Record<string, unknown> {
  if (!Array.isArray(strings)) return {};
  let candidate = false;
  for (let i = 0; i < strings.length; i++) {
    const chunk = strings[i];
    if (typeof chunk !== 'string') continue;
    const lower = chunk.toLowerCase();
    for (const cssProp in lifts) {
      if (lower.includes(cssProp)) {
        candidate = true;
        break;
      }
    }
    if (candidate) break;
  }
  if (!candidate) return {};

  const slotCount = strings.length > 1 ? strings.length - 1 : 0;
  let css = typeof strings[0] === 'string' ? strings[0] : '';
  for (let i = 0; i < slotCount; i++) {
    const next = strings[i + 1];
    css += '\0' + i + '\0' + (typeof next === 'string' ? next : '');
  }

  let emptyFilled: string[] | undefined;
  let lastByTarget:
    | Map<string, { cssProp: string; important: boolean; lifted: unknown }>
    | undefined;
  forEachTopDecl(normalize(css), slotCount, (rawProp, rawValue) => {
    if (slotCount > 0 && hasSlotSentinel(rawProp, slotCount)) return;
    const cssProp = rawProp.toLowerCase();
    if (!Object.prototype.hasOwnProperty.call(lifts, cssProp)) return;
    const entry = lifts[cssProp];
    let important: boolean;
    let lifted: unknown;
    if (slotCount === 0 || !hasSlotSentinel(rawValue, slotCount)) {
      const trimmed = rawValue.trim();
      important = IMPORTANT_RE.test(trimmed);
      const value = important ? trimmed.replace(IMPORTANT_RE, '').trim() : trimmed;
      lifted = entry.transform ? entry.transform(value) : value;
    } else {
      if (emptyFilled === undefined) emptyFilled = new Array<string>(slotCount).fill('');
      const stripped = (spliceSentinels(rawValue, emptyFilled, slotCount) ?? rawValue).trim();
      important = stripped !== '' && staysOneField(stripped) && IMPORTANT_RE.test(stripped);
      lifted = undefined;
    }
    const prev = lastByTarget?.get(entry.prop);
    if (prev !== undefined) {
      if (prev.important && !important) return;
      if (lifted === undefined && prev.cssProp !== cssProp) return;
    }
    if (lastByTarget === undefined) lastByTarget = new Map();
    lastByTarget.set(entry.prop, { cssProp, important, lifted });
  });
  if (lastByTarget === undefined) return {};

  const out: Record<string, unknown> = {};
  for (const [targetProp, winner] of lastByTarget) {
    if (winner.lifted !== undefined) out[targetProp] = winner.lifted;
  }
  return out;
}

const bridgedCache = new Map<KnownAlias, unknown>();
// Eagerly seed `rawToBridged` for every alias so a consumer's
// `styled(rawPrimitive)` (with the import from 'react-native')
// always resolves to the bridged shim — even if they never reach
// for `styled.X` first. Lazy seeding caused a bug where mixing the
// two forms across widgets depended on render order.
aliases.forEach(alias => {
  const primitive = reactNativeWeb[alias];
  if (primitive) {
    rawToBridged.set(
      primitive as object,
      bridgePrimitive(
        primitive as React.ComponentType<BridgedProps>,
        'Bridged' + alias,
        primitiveFixes[alias] ?? PrimitiveFix.None
      )
    );
  }
});

aliases.forEach(alias => {
  Object.defineProperty(styled, alias, {
    enumerable: true,
    configurable: false,
    get(): unknown {
      const cached = bridgedCache.get(alias);
      if (cached) return cached;
      const primitive = reactNativeWeb[alias];
      // `rawToBridged` was seeded for every present alias at module load so
      // `styled(rawPrimitive)` resolves to the same bridged shim
      // even when the consumer never touches the alias getter first.
      const bridged = primitive ? rawToBridged.get(primitive as object) : undefined;
      if (!bridged) {
        throw new Error(
          `${alias} is not available in the currently-installed version of react-native-web`
        );
      }
      const baseline = baselineCss[alias];
      const base = baseline
        ? styledWeb(bridged)`
            ${baseline}
          `
        : bridged;
      const styledBridged = styledWeb(base as React.ComponentType);
      const lifts = liftsByAlias[alias];
      const exposed = wrapBridgeFactory(styledBridged as Factoryish, lifts);
      bridgedCache.set(alias, exposed);
      return exposed;
    },
  });
});

const themePrefixes = new Set<string>(['sc']);

const createTheme: typeof rawCreateTheme = (defaultTheme, options) => {
  if (options?.prefix) themePrefixes.add(options.prefix);
  return rawCreateTheme(defaultTheme, options);
};

/**
 * Walk an override theme object and emit `{ '<varPrefix><path>': value }`
 * entries for every leaf. `walkTheme` from `createTheme.shared` builds a
 * nested mirror; this flattens to keys suitable for an inline `style`.
 */
const MAX_THEME_VAR_NODES = 10_000;

function flattenThemeToVars(
  theme: unknown,
  out: Record<string, string>,
  varPrefix: string,
  path?: string,
  visited: WeakSet<object> = new WeakSet(),
  state: { count: number } = { count: 0 }
): void {
  if (theme == null || typeof theme !== 'object') return;
  if ('$$typeof' in theme && theme.$$typeof) return;
  if (visited.has(theme)) return;
  if (++state.count > MAX_THEME_VAR_NODES) return;
  visited.add(theme);
  for (const key in theme as Record<string, unknown>) {
    if (state.count > MAX_THEME_VAR_NODES) break;
    const val = (theme as Record<string, unknown>)[key];
    const fullPath = path ? path + '-' + key : key;
    if (val != null && typeof val === 'object') {
      if ('$$typeof' in val && val.$$typeof) continue;
      flattenThemeToVars(val, out, varPrefix, fullPath, visited, state);
    } else if (val !== undefined && typeof val !== 'function') {
      out[varPrefix + fullPath] = String(val);
    }
  }
  visited.delete(theme);
}

type ThemeFn = (outerTheme?: DefaultTheme | undefined) => DefaultTheme;
type ThemeArgument = DefaultTheme | ThemeFn;

/**
 * Bridge ThemeProvider: provides the JS theme context like the upstream
 * `ThemeProvider`, and additionally publishes the override as CSS custom
 * properties on a `display: contents` wrapper. createTheme's sentinels
 * (`var(--<prefix>-<path>, fallback)`) then resolve from the closest ancestor,
 * giving native-style scoped overrides on rn-web without consumers
 * mounting `theme.GlobalStyle` per subtree.
 */
function BridgeThemeProvider(props: {
  children?: React.ReactNode;
  theme: ThemeArgument;
}): React.JSX.Element | null {
  const outerTheme = React.useContext(ThemeContext);
  const prefixCount = themePrefixes.size;
  const { contextTheme, wrapperStyle } = React.useMemo(() => {
    let resolved: unknown = props.theme;
    let threw = false;
    const isFn = typeof resolved === 'function';
    if (isFn) {
      try {
        resolved = (resolved as ThemeFn)(outerTheme);
      } catch {
        threw = true;
      }
    }
    if (threw || typeof resolved !== 'object' || resolved === null || Array.isArray(resolved)) {
      return { contextTheme: props.theme, wrapperStyle: null };
    }
    const cssVars: Record<string, string> = {};
    for (const prefix of themePrefixes) {
      flattenThemeToVars(resolved, cssVars, '--' + prefix + '-');
    }
    const resolvedObj = resolved as DefaultTheme;
    return {
      contextTheme: isFn ? () => resolvedObj : resolvedObj,
      wrapperStyle:
        Object.keys(cssVars).length === 0 ? null : { display: 'contents' as const, ...cssVars },
    };
  }, [props.theme, outerTheme, prefixCount]);
  if (props.children == null) return null;
  const inner = React.createElement(RawThemeProvider, { theme: contextTheme }, props.children);
  if (wrapperStyle === null) return inner;
  return React.createElement('div', { style: wrapperStyle }, inner);
}

/**
 * `toStyleSheet` mirrors the native entry's helper for evaluating a `css`
 * tagged template into a flat RN-style object. On the bridge there is
 * no RN StyleSheet to map onto; consumers wanting the equivalent
 * web-side primitive should use `css` directly. We export a stub so
 * the named symbol exists, matching the native module surface for
 * drop-in replacement.
 */
function toStyleSheet(_rules?: RuleSet<object>): Record<string, unknown> {
  if (__DEV__) {
    warnOnce(
      'web-bridge-to-stylesheet',
      '`toStyleSheet` is a no-op on the rn-web bridge and returns an empty object. Use the `css` helper to build web styles.'
    );
  }
  return {};
}

/**
 * `setAnimationDebug` mirrors the native entry's debug toggle so
 * omniplatform code can call it at module scope without crashing on web.
 * The browser runs animations, scroll timelines, and `position: sticky`
 * natively on the bridge, so there is no adapter activity to trace; the
 * call is accepted and ignored.
 */
function setAnimationDebug(_on: boolean | 'timeline'): void {}

/** On the web, browsers handle `position: fixed` natively, so the portal host renders children unchanged. */
function FixedPortalHost({ children }: { children?: React.ReactNode }): React.ReactElement {
  return React.createElement(React.Fragment, null, children);
}

/** On the web, browsers handle `position: fixed` natively, so the portal renders children inline. */
function FixedPortal({ children }: { children?: React.ReactNode }): React.ReactElement {
  return React.createElement(React.Fragment, null, children);
}

/** On the web, no JS portal host is needed for `position: fixed`. */
function useFixedPortalHost(): null {
  return null;
}

export default styled;
export {
  styled,
  createTheme,
  css,
  keyframes,
  createGlobalStyle,
  withTheme,
  isStyledComponent,
  BridgeThemeProvider as ThemeProvider,
  ThemeConsumer,
  ThemeContext,
  FixedPortal,
  FixedPortalHost,
  setAnimationDebug,
  toStyleSheet,
  useFixedPortalHost,
  useTheme,
  SC_VERSION as version,
  StyleSheetManager,
  ServerStyleSheet,
};

// Mirror the responsive + native-context surface so consumers calling
// these from `styled-components/native` on rn-web keep getting the
// same module-level identifiers. `useContainer` family returns null /
// false on the bridge because container queries are handled natively
// by the browser via `@container` CSS — there's no need for a JS
// hook to mirror them.
export {
  matchMedia,
  useBreakpoint,
  useContainer,
  useContainerQuery,
  useMediaEnv,
  useMediaQuery,
} from '../responsive';
export type { ContainerEntry, MediaQueryEnv } from '../responsive';
export { NativeStyleContext, useNativeStyleContext } from '../NativeStyleContext';
export type {
  ContainerContextValue,
  NativeCascadeValues,
  NativeStyleContextValue,
} from '../NativeStyleContext';

export type {
  Attrs,
  CompiledAst,
  CSSKeyframes,
  CSSObject,
  CSSProperties,
  CSSPseudos,
  DataAttributes,
  DefaultTheme,
  ExecutionContext,
  ExecutionProps,
  FastOmit,
  Interpolation,
  IStyledComponent,
  IStyledComponentFactory,
  IStyledStatics,
  NativeStyledComponent as StyledComponent,
  NativeTarget,
  PolymorphicComponent,
  PolymorphicComponentProps,
  RuleSet,
  Runtime,
  ShouldForwardProp,
  StyledObject,
  StyledOptions,
  StyleFunction,
} from '../../types';
export type { Styled };

/**
 * Accepts the native entry's props and renders its children unchanged:
 * on web `env(safe-area-inset-*)` is the browser's own value, so there is
 * no inset context to feed.
 */
export function SafeAreaInsetsProvider({
  children,
}: SafeAreaInsetsProviderProps): React.ReactElement {
  return React.createElement(React.Fragment, null, children);
}
export type { SafeAreaInsets, SafeAreaInsetsProviderProps } from '../safeArea';
