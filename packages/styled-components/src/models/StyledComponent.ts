import React, { createElement, Ref } from 'react';
import isPropValid from '../utils/isPropValid';

/** React.memo's `$$typeof` symbol; constructed in-place to skip the
 *  `React.memo()` call's allocation + the per-static property transition
 *  that mutating its result would force. Pre-shaping the wrapper as a
 *  single object literal keeps every styled component on a single hidden
 *  class. */
const REACT_MEMO_TYPE = Symbol.for('react.memo');
import { ScStyle } from 'styled-components/server-styles';
import { SC_VERSION } from '../constants';
import { IS_RSC } from '../utils/isRsc';
import type StyleSheet from '../sheet';
import { getRegisterVersion, registerLabel } from '../sheet/GroupIDAllocator';
import { hasUnadoptedServerTags } from '../sheet/Rehydration';
import type {
  AnyComponent,
  Attrs,
  BaseObject,
  Dict,
  ExecutionContext,
  ExecutionProps,
  IStyledComponent,
  IStyledComponentFactory,
  IStyledStatics,
  OmitNever,
  RuleSet,
  StyledOptions,
  WebTarget,
} from '../types';
import { evaluateForFastPath } from '../parser/compile';
import { forEachTopDecl, hasSlotSentinel, spliceSentinels } from '../parser/scan';
import { getSource, Source } from '../parser/source';
import { CAN_HOLD_REFERENCE, hasReferenceMarker } from '../utils/serverReference';
import { applyPostAttrs, buildPostAttrsPlans, camelizeProp, isPostAttr } from '../utils/postAttrs';
import { checkDynamicCreation } from '../utils/checkDynamicCreation';
import createWarnTooManyClasses from '../utils/createWarnTooManyClasses';
import determineTheme from '../utils/determineTheme';
import { EMPTY_ARRAY, EMPTY_OBJECT } from '../utils/empties';
import escape from '../utils/escape';
import generateComponentId from '../utils/generateComponentId';
import getComponentName from '../utils/getComponentName';
import hoist from '../utils/hoist';
import hyphenateStyleName from '../utils/hyphenateStyleName';
import isFunction from '../utils/isFunction';
import isStyledComponent from '../utils/isStyledComponent';
import isTag from '../utils/isTag';
import { joinStrings } from '../utils/joinStrings';
import { registeredIdsIn } from '../utils/registeredIds';
import { getRscRequestState } from '../utils/rscCache';
import { warnOnce } from '../utils/warnOnce';
import { rscChain, rscFlush, rscKeyframes } from './rscStyle';
import WebStyle, { GeneratedStyle } from './WebStyle';
import { useStyleSheetContext } from './StyleSheetManager';
import { ThemeContext } from './ThemeProvider';

declare const __SERVER__: boolean;

const identifiers: { [key: string]: number } = {};

const noop = (): void => {};
const subscribeNoop = (): (() => void) => noop;
const getFalse = (): boolean => false;
const getTrue = (): boolean => true;
const NO_PENDING_DEPS = [0];
let pendingSeq = 0;

/** Teaches `sheet` that each of `outers` wraps the component `id`. */
function learnOuters(sheet: StyleSheet, outers: readonly string[], id: string): void {
  for (let i = 0; i < outers.length; i++) sheet.learn(outers[i], id);
}

/**
 * The registered ids in `className` outside the component's own chain: the styled components up
 * the tree that passed their classes down.
 */
function outersIn(className: string, webStyle: WebStyle): readonly string[] {
  const hits = registeredIdsIn(className);
  if (!hits.length) return hits;
  const own = ' ' + webStyle.ids + ' ';
  return hits.filter(hit => !own.includes(' ' + hit + ' '));
}

/**
 * An instance's last scan: the `className` it scanned, the outers found, and the register version
 * it ran against.
 */
type RememberedScan = [className: string, outers: readonly string[], version: number];

/**
 * Shared `toString` for styled components: returns `.styledComponentId` so
 * `${StyledFoo}` interpolation resolves to the class selector.
 */
function styledToString(this: { styledComponentId: string }): string {
  return '.' + this.styledComponentId;
}

/**
 * SC-specific statics are copied explicitly into the wrapper, so the
 * hoist pass must skip them or it would stomp the wrapper's own values.
 */
const HOIST_EXCLUDE = {
  $$typeof: true,
  attrs: true,
  compare: true,
  displayName: true,
  foldedComponentIds: true,
  shouldForwardProp: true,
  styledComponentId: true,
  target: true,
  toString: true,
  type: true,
  webStyle: true,
} as const;

/** Test-only: clear the per-displayName counter so component IDs stay stable
 *  across tests. Not for production use. */
export const resetIdentifiers = (): void => {
  for (const k in identifiers) delete identifiers[k];
};

let seenUnknownProps: Set<string> | undefined;

/**
 * Merge an attrs-resolved dict into the execution context: `className` joins,
 * `style` shallow-merges, and every other key overwrites, so attrs always wins
 * (docs/attrs.md). An `undefined` value deletes the key when context held a
 * defined value; context already holding the caller's explicit `undefined`
 * (an identity-spread attrs function echoes it back) keeps it, so a component
 * target still receives it. A key context never held stays absent. Only a
 * render where attrs clears a key pays the `delete` slow-object cost.
 */
function mergeAttrDict<Props extends BaseObject>(
  context: React.HTMLAttributes<Element> & ExecutionContext & Props,
  resolved: Dict<unknown>
): void {
  const target = context as unknown as Dict<unknown>;

  for (const key in resolved) {
    const val = resolved[key];
    if (key === 'className') {
      context.className = joinStrings(context.className, val as string);
    } else if (key === 'style') {
      context.style = {
        ...context.style,
        ...(val as React.CSSProperties),
      };
    } else if (val !== undefined) {
      target[key] = val;
    } else if (target[key] !== undefined) {
      delete target[key];
    }
  }
}

/** Evaluated interpolations of one chain level, or `null` when unavailable. */
type FilledOf = (style: WebStyle, source: Source) => ReadonlyArray<string> | null;

/**
 * Resolve a declaration key across the extension chain, innermost template
 * first: each level emits its own class after its base's, so the innermost
 * match is the cascade winner. A camelCase key reads its kebab-case
 * declaration, so omniplatform code written against the native spelling
 * resolves on web too. Returns {@link findBaseDecl}'s tri-state.
 */
function findChainDecl(
  style: WebStyle | null | undefined,
  prop: string,
  filledOf?: FilledOf
): string | undefined | null {
  const key = prop.indexOf('-') === -1 ? hyphenateStyleName(prop) : prop;
  const camelTarget = camelizeProp(key);
  for (let w = style; w; w = w.baseStyle) {
    const source = getSource(w.rules);
    if (!source) continue;
    const slotCount = source.interpolations.length;
    let found: string | undefined | null;
    forEachTopDecl(source._css, slotCount, (rawProp, rawVal) => {
      if (slotCount && hasSlotSentinel(rawProp, slotCount)) return;
      if (rawProp !== key) {
        if (camelizeProp(rawProp) === camelTarget) found = null;
        return;
      }
      let text: string | null = rawVal;
      if (slotCount && hasSlotSentinel(rawVal, slotCount)) {
        const filled = filledOf?.(w, source);
        text = filled ? (spliceSentinels(rawVal, filled, slotCount) ?? rawVal) : null;
      }
      if (!(CAN_HOLD_REFERENCE && text && hasReferenceMarker(text))) found = text;
    });
    if (found !== undefined) return found;
  }
}

/**
 * The `ScStyle` element for one server instance, shared per request with every instance of the
 * same component, class names and outers so the payload writes its props once. Null when the
 * instance has no rules and no keyframes.
 */
function rscStyleElement(
  webStyle: WebStyle,
  generated: GeneratedStyle,
  outerIds: readonly string[]
): React.ReactElement | null {
  if (generated.levels.length === 0 && generated.keyframes.length === 0) return null;

  const state = getRscRequestState ? getRscRequestState() : null;
  const sharedKey =
    webStyle.componentId +
    '\n' +
    generated.className +
    (outerIds.length > 0 ? '\n' + outerIds.join(',') : '');
  const shared = state !== null ? state.styleElements.get(sharedKey) : undefined;
  if (shared !== undefined) return shared;

  const chain = rscChain({ generated, webStyle });
  const keyframes = rscKeyframes(generated.keyframes);
  if (chain.length === 0 && keyframes.length === 0) return null;

  const styleElement = createElement(ScStyle, {
    chain,
    key: 'sc-' + webStyle.componentId,
    keyframes,
    // A fresh empty array: Flight sends a shared one as a reference longer than `[]`.
    outers: outerIds.length > 0 ? outerIds : [],
  });
  if (state !== null) state.styleElements.set(sharedKey, styleElement);

  return styleElement;
}

function createStyledComponent<
  Target extends WebTarget,
  OuterProps extends BaseObject,
  Statics extends BaseObject = BaseObject,
>(
  target: Target,
  options: StyledOptions<'web', OuterProps>,
  rules: RuleSet<OuterProps>
): ReturnType<IStyledComponentFactory<'web', Target, OuterProps, Statics>> {
  const base = isStyledComponent(target)
    ? (target as IStyledComponent<'web', OuterProps>)
    : undefined;
  const targetIsTag = isTag(target);

  const {
    attrs = EMPTY_ARRAY,
    componentId: optId,
    displayName: optDisplayName,
    parentComponentId,
    shouldForwardProp: optSfp,
  } = options;
  const displayName =
    optDisplayName ??
    (targetIsTag
      ? `styled.${target as string}`
      : `Styled(${getComponentName(target as AnyComponent)})`);

  let styledComponentId: string;
  if (optDisplayName && optId) {
    styledComponentId = escape(optDisplayName) + '-' + optId;
  } else if (optId) {
    styledComponentId = optId;
  } else {
    const name = typeof optDisplayName !== 'string' ? 'sc' : escape(optDisplayName);
    identifiers[name] = (identifiers[name] || 0) + 1;
    styledComponentId =
      (parentComponentId ? parentComponentId + '-' : '') +
      name +
      '-' +
      generateComponentId((IS_RSC ? SC_VERSION + 'rsc' : SC_VERSION) + name + identifiers[name]);
  }

  const finalAttrs = base?.attrs
    ? base.attrs.concat(attrs as unknown as Attrs<OuterProps>[]).filter(Boolean)
    : (attrs as Attrs<OuterProps>[]);

  const parentSfp = base?.shouldForwardProp;
  const shouldForwardProp =
    parentSfp && optSfp
      ? (prop: string, el: WebTarget) => parentSfp(prop, el) && optSfp(prop, el)
      : optSfp || parentSfp;

  const webStyle = new WebStyle(rules, styledComponentId, base?.webStyle);

  const hasAttrs = finalAttrs.length > 0;
  const postAttrsPlans = hasAttrs
    ? buildPostAttrsPlans(finalAttrs, prop => findChainDecl(webStyle, prop))
    : undefined;

  const foldedComponentIds = base
    ? joinStrings(base.foldedComponentIds, base.styledComponentId)
    : '';
  const baseClassName = joinStrings(foldedComponentIds, styledComponentId);
  const resolvedTarget: WebTarget = base ? base.target : target;
  const resolvedIsDOM = isTag(resolvedTarget);
  const resolvedClassProp =
    resolvedIsDOM && (resolvedTarget as string).includes('-') ? 'class' : 'className';

  const RenderInner: {
    (props: ExecutionProps & OuterProps & { ref?: Ref<Element> }): React.JSX.Element;
    displayName?: string;
  } = props => {
    // biome-ignore lint/correctness/useHookAtTopLevel: IS_RSC is a load-time constant, so this branch is fixed for the whole bundle rather than varying per render
    const contextTheme = !IS_RSC ? React.useContext(ThemeContext) : undefined;
    const ssc = useStyleSheetContext();
    const { compiler, styleSheet } = ssc;
    const sfp = shouldForwardProp || ssc.shouldForwardProp;

    // Skipped in server components, where it does nothing and Flight can render with no hook dispatcher (items of an async iterable).
    if (__DEV__ && !IS_RSC) {
      // biome-ignore lint/correctness/useHookAtTopLevel: __DEV__ and IS_RSC are build and load-time constants, and useDebugValue allocates no hook slot in any case
      React.useDebugValue(styledComponentId);
    }

    const theme = determineTheme(props, contextTheme) || (IS_RSC ? undefined : EMPTY_OBJECT);

    let generatedClassName: string;
    let generatedStyle: GeneratedStyle | undefined;
    let popOverrides: Dict<string> | undefined;
    /** The CSSOM write to schedule in the insertion effect (buffered path only). */
    let pendingInject: GeneratedStyle | null = null;
    /** The outers the sheet has yet to learn, for the insertion effect (buffered path only). */
    let pendingOuters: string[] | null = null;

    // Interpolations and arity-2 attrs are the component's own render-body user
    // code: they run every render so a hook called inside one keeps a stable hook
    // count, and a value read inside one (a context, ref, or module state outside
    // props and theme) always reflects its current state (#5788). Cross-render
    // bailout on equal props is the wrapping React.memo's job, not this path's;
    // `webStyle`'s content-addressed caches keep a repeat render that yields the
    // same CSS cheap.
    let propsSource: ExecutionProps & OuterProps = props;
    if (hasAttrs) {
      const ctx = {
        ...props,
        // unset, add `props.className` back at the end so props always "wins"
        className: undefined,
        theme,
      } as React.HTMLAttributes<Element> & ExecutionContext & OuterProps;
      const needsCopy = finalAttrs.length > 1;
      for (let i = 0; i < finalAttrs.length; i++) {
        const attrDef = finalAttrs[i];
        if (!isPostAttr(attrDef)) {
          mergeAttrDict(
            ctx,
            (isFunction(attrDef)
              ? (attrDef as unknown as (p: typeof ctx) => ExecutionProps & Partial<OuterProps>)(
                  needsCopy ? { ...ctx } : ctx
                )
              : attrDef) as Dict<unknown>
          );
        }
      }
      const rawClass = (props as { className?: unknown }).className;
      if (typeof rawClass === 'string') ctx.className = joinStrings(ctx.className, rawClass);
      propsSource = ctx;
    }

    const rawClassName = (propsSource as { className?: unknown }).className;
    const incomingClassName = typeof rawClassName === 'string' ? rawClassName : undefined;
    const executionContext = (
      hasAttrs ||
      webStyle.staticResult ||
      (props.theme === theme && rawClassName === incomingClassName)
        ? propsSource
        : { ...props, className: incomingClassName, theme }
    ) as ExecutionContext;

    if (postAttrsPlans) {
      const ctx = propsSource as React.HTMLAttributes<Element> & ExecutionContext & OuterProps;
      let filledByLevel: Map<WebStyle, ReadonlyArray<string> | null> | undefined;
      const filledOf: FilledOf = (style, source) => {
        const map = filledByLevel || (filledByLevel = new Map());
        let filled = map.get(style);
        if (filled === undefined) {
          map.set(style, (filled = evaluateForFastPath(source, ctx, undefined, undefined, [])));
        }
        return filled;
      };
      const overrides: Dict<string> = {};
      applyPostAttrs(
        ctx,
        finalAttrs,
        postAttrsPlans,
        key => findChainDecl(webStyle, key, filledOf) ?? undefined,
        mergeAttrDict,
        key => {
          overrides[camelizeProp(key)] = 'unset';
        }
      );
      for (const _ in overrides) {
        popOverrides = overrides;
        break;
      }
    }

    // A styled component up the tree passes its classes down in `className`; its id in them makes it
    // an outer of this component (docs/react.md "Server component styles").
    let outers: readonly string[];
    if (__SERVER__ || IS_RSC) {
      outers = incomingClassName ? outersIn(incomingClassName, webStyle) : EMPTY_ARRAY;
    } else {
      // biome-ignore lint/correctness/useHookAtTopLevel: __SERVER__ and IS_RSC are build and load-time constants, so this branch is fixed for the whole bundle
      const scanMemo = React.useRef<RememberedScan | null>(null);
      if (incomingClassName) {
        const version = getRegisterVersion();
        const last = scanMemo.current;
        outers =
          last && last[2] === version && last[0] === incomingClassName
            ? last[1]
            : (scanMemo.current = [
                incomingClassName,
                outersIn(incomingClassName, webStyle),
                version,
              ])[1];
      } else {
        outers = EMPTY_ARRAY;
      }
    }

    if (IS_RSC) {
      generatedStyle = rscFlush(webStyle, executionContext, styleSheet, compiler);
      generatedClassName = generatedStyle.className;
    } else if (__SERVER__ || styleSheet.server) {
      // ServerStyleSheet SSR (in either a server or a browser build) never runs
      // insertion effects, so the CSSOM write must stay synchronous.
      generatedClassName = webStyle.flush(executionContext, styleSheet, compiler);
      if (outers.length) learnOuters(styleSheet, outers, styledComponentId);
    } else {
      // Browser path: generate during render and inject in useInsertionEffect below.
      const generated = webStyle.generate(executionContext, styleSheet, compiler);
      generatedClassName = generated.className;
      for (let i = 0; i < generated.keyframes.length; i++) {
        if (!styleSheet.hasNameForId(generated.keyframes[i].id, generated.keyframes[i].name)) {
          pendingInject = generated;
          break;
        }
      }
      for (let i = 0; !pendingInject && i < generated.levels.length; i++) {
        const level = generated.levels[i];
        if (level.rules.length && !styleSheet.hasNameForId(level.componentId, level.name)) {
          pendingInject = generated;
        }
      }
      for (let i = 0; i < outers.length; i++) {
        const outer = outers[i];
        if (!styleSheet.isSettled(outer, styledComponentId)) {
          (pendingOuters || (pendingOuters = [])).push(outer);
        }
      }
    }

    if (__DEV__ && !IS_RSC) {
      // biome-ignore lint/correctness/useHookAtTopLevel: __DEV__ and IS_RSC are build and load-time constants, and useDebugValue allocates no hook slot in any case
      React.useDebugValue(generatedClassName);
    }

    if (!__SERVER__ && !IS_RSC && __DEV__) {
      // getServerSnapshot runs under renderToString and while hydrating; getSnapshot under
      // createRoot. A sheet that adopted no server tags and finds none waiting marks the
      // jsdom-without-ServerStyleSheet footgun (buffered path, insertion effects never fire), which a
      // hydration of server-rendered styles is not.
      // biome-ignore lint/correctness/useHookAtTopLevel: __DEV__, __SERVER__, and IS_RSC are build and load-time constants, so a given bundle always runs this hook or never does
      const isServerRender = React.useSyncExternalStore(subscribeNoop, getFalse, getTrue);
      if (
        isServerRender &&
        !styleSheet.server &&
        (pendingInject !== null || pendingOuters !== null) &&
        styleSheet.names.size === 0 &&
        !hasUnadoptedServerTags(styleSheet)
      ) {
        warnOnce(
          'buffered-ssr-without-sheet',
          'this tree is rendered with renderToString / renderToStaticMarkup without ServerStyleSheet, so its styles are missing from the output. Wrap the tree in ServerStyleSheet#collectStyles.'
        );
      }
    }

    if (!__SERVER__ && !IS_RSC) {
      const hasPending = pendingInject || pendingOuters;
      // biome-ignore lint/correctness/useHookAtTopLevel: __SERVER__ and IS_RSC are build and load-time constants, so a given bundle always runs this hook or never does
      React.useInsertionEffect(
        hasPending
          ? () => {
              if (pendingInject) webStyle.inject(styleSheet, pendingInject);
              if (pendingOuters) learnOuters(styleSheet, pendingOuters, styledComponentId);
            }
          : noop,
        hasPending ? [++pendingSeq] : NO_PENDING_DEPS
      );
    }

    if (__DEV__ && WrappedStyledComponent.warnTooManyClasses) {
      WrappedStyledComponent.warnTooManyClasses(generatedClassName);
    }

    const asProp = propsSource.as;
    const elementToBeCreated: WebTarget = asProp || resolvedTarget;
    const isDOMTarget = asProp ? isTag(asProp) : resolvedIsDOM;

    const elementProps: Dict<unknown> = {};
    for (const key in propsSource) {
      // Attrs delete the keys they clear, so an `undefined` left here is the caller's
      // explicit one: it takes the normal filters to a component target so that
      // component can fall back to its own default, and never reaches a DOM tag.
      // `className` is assigned after the loop, so an unset or non-string one
      // must not claim key order here.
      if (key[0] === '$' || key === 'as' || key === 'ref') continue;
      const value: unknown = (propsSource as Dict<unknown>)[key];
      if (
        (value === undefined && (isDOMTarget || key === 'forwardedAs')) ||
        (key === 'className' && typeof value !== 'string') ||
        (key === 'theme' && (!hasAttrs || value === theme))
      ) {
        continue;
      }
      if (key === 'forwardedAs') {
        elementProps.as = value;
      } else if (!sfp || sfp(key, elementToBeCreated)) {
        elementProps[key] = value;

        if (
          __DEV__ &&
          !sfp &&
          !isPropValid(key) &&
          !(seenUnknownProps || (seenUnknownProps = new Set())).has(key) &&
          typeof elementToBeCreated === 'string' &&
          !elementToBeCreated.includes('-')
        ) {
          seenUnknownProps.add(key);
          warnOnce(
            'unknown-prop',
            `unknown prop "${key}" is being sent to the DOM, which will likely trigger a React console error. Use transient props (\`$\` prefix) to keep the prop in the component, or set a \`<StyleSheetManager shouldForwardProp={...}>\` filter.`,
            key
          );
        }
      }
    }

    // Apply popped declarations as inline-style overrides; user-passed
    // `style` keys win so explicit overrides aren't clobbered by the reset.
    if (popOverrides) {
      elementProps.style = { ...popOverrides, ...(elementProps.style as object | undefined) };
    }

    let classString = baseClassName;
    if (generatedClassName) classString += ' ' + generatedClassName;
    if (incomingClassName) classString += ' ' + incomingClassName;

    elementProps[
      asProp
        ? isDOMTarget && (asProp as string).includes('-')
          ? 'class'
          : 'className'
        : resolvedClassProp
    ] = classString;

    if (props.ref) elementProps.ref = props.ref;

    const element = createElement(elementToBeCreated, elementProps);

    // RSC: `ScStyle` carries the instance's rules into the registry sheet; see docs/react.md "Server component styles".
    if (IS_RSC && generatedStyle !== undefined) {
      const styleElement = rscStyleElement(webStyle, generatedStyle, outers);
      if (styleElement !== null) return createElement(React.Fragment, null, styleElement, element);
    }

    return element;
  };
  RenderInner.displayName = displayName;

  const WrappedStyledComponent = {
    $$typeof: REACT_MEMO_TYPE,
    type: RenderInner,
    compare: null,
    // styled-component statics laid out in a fixed order. Same shape for
    // every component -> one hidden class for the whole population.
    attrs: finalAttrs,
    webStyle,
    displayName,
    shouldForwardProp,
    foldedComponentIds,
    target: resolvedTarget,
    styledComponentId,
    // Shared toString: reads `this.styledComponentId` so a single function
    // serves every styled component instead of allocating a per-component
    // closure. ${StyledFoo} interpolation calls toString() with the styled
    // component as `this`, so the lookup binds correctly.
    toString: styledToString,
  } as unknown as IStyledComponent<'web', OuterProps> & Statics;

  if (__DEV__) {
    if (options.displayName) registerLabel(styledComponentId, options.displayName);

    checkDynamicCreation(displayName, styledComponentId);

    WrappedStyledComponent.warnTooManyClasses = createWarnTooManyClasses(
      displayName,
      styledComponentId
    );
  }

  if (!targetIsTag) {
    const compositeComponentTarget = target as AnyComponent;

    hoist<typeof WrappedStyledComponent, typeof compositeComponentTarget>(
      WrappedStyledComponent,
      compositeComponentTarget,
      HOIST_EXCLUDE as { [key in keyof OmitNever<IStyledStatics<'web', OuterProps>>]: true }
    );
  }

  return WrappedStyledComponent;
}

export default createStyledComponent;
