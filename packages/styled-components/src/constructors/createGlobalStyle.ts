import React from 'react';
import { ScGlobalStyle } from 'styled-components/server-styles';
import { GLOBAL_ID_PREFIX, STATIC_EXECUTION_CONTEXT } from '../constants';
import { IS_RSC } from '../utils/isRsc';
import { rscKeyframes } from '../models/rscStyle';
import {
  computeGlobalRules,
  getInstance,
  isStaticGlobal,
  removeInstance,
  writeInstance,
} from '../models/WebGlobalStyle';
import { useStyleSheetContext } from '../models/StyleSheetManager';
import { ThemeContext } from '../models/ThemeProvider';
import StyleSheet from '../sheet';
import { isCSSStyleSheet } from '../sheet/dom';
import { groupForId } from '../sheet/GroupIDAllocator';
import { ExecutionContext, ExecutionProps, Interpolation, Styles } from '../types';
import determineTheme from '../utils/determineTheme';
import generateComponentId from '../utils/generateComponentId';
import { joinKeyframes, joinRules } from '../utils/joinStrings';
import { getRscRequestState } from '../utils/rscCache';
import { warnOnce } from '../utils/warnOnce';
import { checkDynamicCreation } from '../utils/checkDynamicCreation';
import css from './css';

declare const __SERVER__: boolean;

let nextAdoptedGlobalId = 0;

/**
 * Create a component that injects global CSS when mounted. Supports theming and dynamic props.
 *
 * ```tsx
 * const GlobalStyle = createGlobalStyle`
 *   body { margin: 0; font-family: system-ui; }
 * `;
 * // Render <GlobalStyle /> at the root of your app
 * ```
 */
export default function createGlobalStyle<Props extends object>(
  strings: Styles<Props>,
  ...interpolations: Array<Interpolation<Props>>
) {
  const rules = css<Props>(strings, ...interpolations);
  const styledComponentId = `${GLOBAL_ID_PREFIX}${generateComponentId(
    JSON.stringify(rules, (_k, v) => (typeof v === 'bigint' ? v + '' : v))
  )}`;
  const isStatic = isStaticGlobal(rules);
  StyleSheet.registerId(styledComponentId);

  const hasImport =
    __DEV__ && rules.some(rule => typeof rule === 'string' && rule.indexOf('@import') !== -1);

  if (__DEV__) {
    checkDynamicCreation(styledComponentId);
  }

  const GlobalStyleComponent: React.ComponentType<ExecutionProps & Props> = props => {
    const { compiler, styleSheet } = useStyleSheetContext();
    // biome-ignore-start lint/correctness/useHookAtTopLevel: IS_RSC and __SERVER__ are load/build-time constants, so these branches are fixed for the whole bundle rather than varying per render
    const theme = !IS_RSC ? React.useContext(ThemeContext) : undefined;
    const reactId = !IS_RSC ? React.useId() : '';
    let instance = reactId;
    if (!__SERVER__ && !IS_RSC) {
      const adoptedIdRef = React.useRef('');
      if (isCSSStyleSheet(styleSheet.options.target)) {
        instance = adoptedIdRef.current || (adoptedIdRef.current = 'a' + ++nextAdoptedGlobalId);
      }
    }
    // biome-ignore-end lint/correctness/useHookAtTopLevel: end of the load/build-constant-gated region

    if (__DEV__ && React.Children.count((props as { children?: React.ReactNode }).children)) {
      warnOnce(
        'gs-children',
        `the global style component ${styledComponentId} was given child JSX. createGlobalStyle does not render children. Remove the children.`,
        styledComponentId
      );
    }

    if (hasImport) {
      warnOnce(
        'gs-import',
        `@import CSS syntax is not supported in createGlobalStyle. Load the stylesheet with a <link> tag instead, injected with a library such as react-helmet or added to your index.html <head>.`,
        styledComponentId
      );
    }

    const writesInRender = !IS_RSC && styleSheet.server;
    if (__SERVER__ && !IS_RSC && !writesInRender) return null;

    const entry =
      (!IS_RSC && isStatic && getInstance(styleSheet, styledComponentId, instance)) ||
      computeGlobalRules(
        rules,
        styledComponentId,
        isStatic,
        instance,
        (isStatic
          ? STATIC_EXECUTION_CONTEXT
          : { ...props, theme: determineTheme(props, theme) }) as ExecutionContext & Props,
        compiler
      );

    if (writesInRender) {
      writeInstance(styleSheet, styledComponentId, instance, entry);
    }

    if (!__SERVER__ && !IS_RSC) {
      // biome-ignore-start lint/correctness/useHookAtTopLevel: this whole block sits under `if (!__SERVER__ && !IS_RSC)`, both build or load-time constants, so a given bundle always runs all of these hooks or none of them
      React.useInsertionEffect(() => {
        if (!styleSheet.server) writeInstance(styleSheet, styledComponentId, instance, entry);
      }, [instance, entry, styleSheet, styledComponentId]);

      React.useInsertionEffect(
        () => () => {
          if (!styleSheet.server) removeInstance(styleSheet, styledComponentId, instance);
        },
        [instance, styleSheet, styledComponentId]
      );
      // biome-ignore-end lint/correctness/useHookAtTopLevel: end of the build-constant-gated region
    }

    // RSC: `ScGlobalStyle` carries the rules into the registry sheet; see docs/react.md "Server component styles".
    if (IS_RSC && (entry.rules.length > 0 || entry.keyframes.length > 0)) {
      const requestState = getRscRequestState ? getRscRequestState() : null;

      // Repeats of identical CSS share one element object so the
      // server-component payload writes the props once and refers back to
      // them; the key carries the global's ID, so two globals with the same
      // rules, or one under different StyleSheetManager settings
      // (different CSS), never share.
      const sharedElements = requestState !== null ? requestState.styleElements : null;
      const sharedKey =
        styledComponentId + '\n' + joinRules(entry.rules) + joinKeyframes(entry.keyframes);
      let scElement = sharedElements ? sharedElements.get(sharedKey) : undefined;
      if (scElement === undefined) {
        scElement = React.createElement(ScGlobalStyle, {
          id: styledComponentId,
          key: styledComponentId,
          keyframes: rscKeyframes(entry.keyframes),
          rules: entry.rules,
          seq: groupForId(styledComponentId),
        });
        if (sharedElements) sharedElements.set(sharedKey, scElement);
      }

      // Array-wrapped: React's server-component serializer writes a repeat
      // of a bare element as a reference to its props only, repeating the
      // element's type and key, but references a whole element inside an
      // array.
      return [scElement];
    }

    return null;
  };

  const memoized = React.memo(GlobalStyleComponent) as React.NamedExoticComponent<
    ExecutionProps & Props
  > & { styledComponentId: string };
  memoized.styledComponentId = styledComponentId;
  return memoized;
}
