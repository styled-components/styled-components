import React from 'react';
import { SC_VERSION } from '../constants';
import constructWithOptions, { Styled } from '../constructors/constructWithOptions';
import createTheme from '../constructors/createTheme.native';
import css from '../constructors/css';
import withTheme from '../hoc/withTheme';
import { astToNativeStyles, toNativeStyles } from '../models/compileNative';
import _NativeStyle, { substituteThemeSlots } from '../models/NativeStyle';
import _StyledNativeComponent from '../models/StyledNativeComponent';
import ThemeProvider, { ThemeConsumer, ThemeContext, useTheme } from '../models/ThemeProvider';
import { evaluateForFastPath, FastPathFragment, fillAst } from '../parser/compile';
import { ensureAst } from '../parser/parser';
import { getSource, synthesizeSourceForRuleSet } from '../parser/source';
import { NativeTarget, RuleSet, TargetProps } from '../types';
import isStyledComponent from '../utils/isStyledComponent';
import type { NativeTargetProps, StyledTextInputProps } from './textInputTypes';

// Side-effect: registers the default Animated-based animation adapter.
// Replace by importing `styled-components/native/reanimated` from the
// consumer's app entry.
import './animation';
export { setAnimationDebug } from './animation';

const reactNative = require('react-native') as Awaited<typeof import('react-native')>;

const NativeStyle = _NativeStyle(reactNative.StyleSheet);
const StyledNativeComponent = _StyledNativeComponent(NativeStyle);

/**
 * Create a styled component for React Native.
 *
 * ```tsx
 * const Card = styled.View`padding: 16px; background-color: white;`;
 * const Label = styled(Text)`font-size: 14px;`;
 * ```
 */
const baseStyled = <Target extends NativeTarget>(tag: Target) =>
  constructWithOptions<'native', Target, NativeTargetProps<Target>>(StyledNativeComponent, tag);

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

type KnownComponents = (typeof aliases)[number];

/** Isolates RN-provided components since they don't expose a helper type for this. */
type RNComponents = {
  // biome-ignore lint/suspicious/noExplicitAny: public type of `styled.View` and kin. With `unknown`, `ComponentType<ViewProps>` no longer extends the check, every entry resolves to `never`, and `tsc -p tsconfig.test-types.json` fails with TS2769 in src/test/types.native.tsx ("Type '{ flex: number; backgroundColor: string; }' is not assignable to type 'never'").
  [K in keyof typeof reactNative]: (typeof reactNative)[K] extends React.ComponentType<any>
    ? (typeof reactNative)[K]
    : never;
};

const styled = baseStyled as typeof baseStyled & {
  // `TargetProps<'native', …>` keeps the web-only `style` widening off this entry, since a native
  // `style` takes a native style object and accepts neither web CSS nor custom properties.
  [E in KnownComponents]: Styled<
    'native',
    RNComponents[E],
    E extends 'TextInput'
      ? TargetProps<'native', RNComponents[E]> & StyledTextInputProps
      : TargetProps<'native', RNComponents[E]>
  >;
};

// Scroller baseline. RN's ScrollView-family base style ships
// `flex-shrink: 1` (vs View's `0`); pin to `0` so explicit `width:` /
// `height:` declarations aren't silently overridden in flex parents.
// The companion `flexGrow: 0` pin is conditional on an authored
// dimension and applied at render (see `scrollerFlexPin`).
const SCROLLER_ALIASES = new Set(['FlatList', 'ScrollView', 'SectionList', 'VirtualizedList']);
const cachedScrollerBases = new Map<string, NativeTarget>();
function getScrollerBase(alias: string): NativeTarget {
  let base = cachedScrollerBases.get(alias);
  if (base === undefined) {
    base = styled(reactNative[alias as keyof typeof reactNative] as NativeTarget)`
      flex-shrink: 0;
    `;
    cachedScrollerBases.set(alias, base);
  }
  return base;
}

aliases.forEach(alias =>
  Object.defineProperty(styled, alias, {
    enumerable: true,
    configurable: false,
    get() {
      if (alias in reactNative && reactNative[alias]) {
        if (SCROLLER_ALIASES.has(alias)) return styled(getScrollerBase(alias));
        return styled(reactNative[alias] as NativeTarget);
      }

      throw new Error(
        `${alias} is not available in the currently-installed version of react-native`
      );
    },
  })
);

/**
 * Convert a `css` tagged template to a React Native StyleSheet object.
 *
 * ```tsx
 * const styles = toStyleSheet(css`background-color: red; padding: 10px;`);
 * // { backgroundColor: 'red', paddingTop: 10, ... }
 * ```
 */
const toStyleSheet = (rules: RuleSet<object>) => {
  synthesizeSourceForRuleSet(rules);
  const source = getSource(rules);
  if (source !== undefined) {
    const fragments: (FastPathFragment | null)[] = [];
    const filled = evaluateForFastPath(source, {}, undefined, undefined, fragments);
    if (filled !== null) {
      // No provider outside a render: theme values read as their defaults.
      substituteThemeSlots(filled, source.kinds, fragments, undefined);
      return astToNativeStyles(
        fillAst(ensureAst(source), filled, fragments),
        reactNative.StyleSheet
      ).base;
    }
  }
  return toNativeStyles('', reactNative.StyleSheet).base;
};

export {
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
} from '../types';
export type { Styled };
export {
  matchMedia,
  useBreakpoint,
  useContainer,
  useContainerQuery,
  useMediaEnv,
  useMediaQuery,
} from './responsive';
export type { ContainerEntry, MediaQueryEnv } from './responsive';
export { NativeStyleContext, useNativeStyleContext } from './NativeStyleContext';
export type {
  ContainerContextValue,
  NativeCascadeValues,
  NativeStyleContextValue,
} from './NativeStyleContext';
export { SafeAreaInsetsProvider } from './safeArea';
export type { SafeAreaInsets, SafeAreaInsetsProviderProps } from './safeArea';
export {
  createTheme,
  css,
  styled as default,
  isStyledComponent,
  styled,
  ThemeConsumer,
  ThemeContext,
  ThemeProvider,
  toStyleSheet,
  useTheme,
  SC_VERSION as version,
  withTheme,
};
