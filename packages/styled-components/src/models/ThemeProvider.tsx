import React from 'react';
import { IS_RSC } from '../utils/isRsc';
import styledError from '../utils/error';
import isFunction from '../utils/isFunction';

// biome-ignore lint/suspicious/noExplicitAny: public base of `DefaultTheme`, which consumers augment by declaration merging; the value type does not change the resolved shape (`keyof object` is `never`), but any other argument changes the emitted .d.ts
type DefaultThemeAsObject<T = object> = Record<keyof T, any>;

/**
 * Override DefaultTheme to get accurate typings for your project.
 *
 * ```
 * // create styled-components.d.ts in your project source
 * // if it isn't being picked up, check tsconfig compilerOptions.types
 * import type { CSSProp } from "styled-components";
 * import Theme from './theme';
 *
 * type ThemeType = typeof Theme;
 *
 * declare module "styled-components" {
 *  export interface DefaultTheme extends ThemeType {}
 * }
 *
 * declare module "react" {
 *  interface DOMAttributes<T> {
 *    css?: CSSProp;
 *  }
 * }
 * ```
 */
export interface DefaultTheme extends DefaultThemeAsObject {}

type ThemeFn = (outerTheme?: DefaultTheme | undefined) => DefaultTheme;
type ThemeArgument = DefaultTheme | ThemeFn;

type Props = {
  children?: React.ReactNode;
  theme: ThemeArgument;
};

export const ThemeContext = !IS_RSC
  ? React.createContext<DefaultTheme | undefined>(undefined)
  : ({
      Provider: ({ children }: { children: React.ReactNode; value?: DefaultTheme }) => children,
      Consumer: ({ children }: { children: (theme?: DefaultTheme) => React.ReactNode }) =>
        children(undefined),
    } as React.Context<DefaultTheme | undefined>);

export const ThemeConsumer = ThemeContext.Consumer;

/**
 * Recursive deep merge; used on native to compose nested `<ThemeProvider>`
 * overrides with the default theme. On web the CSS `var()` cascade handles
 * per-variable inheritance naturally, so a shallow spread suffices. On
 * native there's no cascade: the full resolved theme object must carry
 * every leaf from every ancestor.
 *
 * Only PLAIN objects (prototype `Object.prototype` or `null`) recurse.
 * Class instances, `Date`, `RegExp`, `Map`, `Set`, etc. are taken whole from
 * the inner theme so their prototype methods stay intact.
 */
function isPlainObject(o: unknown): o is Record<string, unknown> {
  if (o === null || typeof o !== 'object') return false;
  if ('$$typeof' in o && o.$$typeof) return false;
  const proto = Object.getPrototypeOf(o);
  return proto === null || proto === Object.prototype;
}

function deepMergeTheme(
  outer: DefaultTheme | undefined,
  inner: DefaultTheme,
  seen: WeakSet<object> = new WeakSet()
): DefaultTheme {
  if (outer == null) return inner;
  if (seen.has(inner)) return inner;
  seen.add(inner);
  const innerRec = inner as Record<string, unknown>;
  const outerRec = outer as Record<string, unknown>;
  const out: Record<string, unknown> = { ...outerRec };
  for (const k in innerRec) {
    if (!Object.prototype.hasOwnProperty.call(innerRec, k)) continue;
    const v = innerRec[k];
    const o = outerRec[k];
    if (isPlainObject(v) && isPlainObject(o)) {
      out[k] = deepMergeTheme(o, v, seen);
    } else {
      out[k] = v;
    }
  }
  seen.delete(inner);
  return out;
}

function mergeTheme(theme: ThemeArgument, outerTheme?: DefaultTheme | undefined): DefaultTheme {
  if (!theme) {
    throw styledError(14);
  }

  if (isFunction(theme)) {
    const mergedTheme = (theme as ThemeFn)(outerTheme);

    if (
      __DEV__ &&
      (!mergedTheme || Array.isArray(mergedTheme) || typeof mergedTheme !== 'object')
    ) {
      throw styledError(7);
    }

    return mergedTheme;
  }

  if (Array.isArray(theme) || typeof theme !== 'object') {
    throw styledError(8);
  }

  // Native uses deep-merge so createTheme() sentinel values from the
  // outer theme propagate through unless specifically overridden. The
  // web path keeps its original shallow-spread because the CSS cascade
  // handles per-variable inheritance.
  return outerTheme
    ? __NATIVE__
      ? deepMergeTheme(outerTheme, theme)
      : { ...outerTheme, ...theme }
    : theme;
}

/** Returns the current theme; throws if no `ThemeProvider` ancestor. */
export function useTheme(): DefaultTheme {
  // Skip useContext if we're in an RSC environment without context support
  // biome-ignore lint/correctness/useHookAtTopLevel: IS_RSC is a load-time constant, so this branch is fixed for the whole bundle rather than varying per render
  const theme = !IS_RSC ? React.useContext(ThemeContext) : undefined;

  if (!theme) {
    throw styledError(18);
  }

  return theme;
}

export default function ThemeProvider(props: Props): React.JSX.Element | null {
  // In RSC environments without context support, ThemeProvider becomes a no-op
  if (IS_RSC) {
    return props.children as React.JSX.Element | null;
  }

  // biome-ignore-start lint/correctness/useHookAtTopLevel: the early return above is gated on IS_RSC, a load-time constant, so every render in a given bundle either reaches all of these hooks or none of them
  const outerTheme = React.useContext(ThemeContext);
  const themeContext = React.useMemo(
    () => mergeTheme(props.theme, outerTheme),
    [props.theme, outerTheme]
  );
  // biome-ignore-end lint/correctness/useHookAtTopLevel: end of the IS_RSC-gated region

  return props.children ? (
    <ThemeContext.Provider value={themeContext}>{props.children}</ThemeContext.Provider>
  ) : null;
}
