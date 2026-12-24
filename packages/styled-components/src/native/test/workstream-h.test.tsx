import React from 'react';
import TestRenderer from 'react-test-renderer';
import { getShorthand, register, registerLazy } from '../transform/shorthands';
import {
  clearFeatureLoaders,
  ensureFeatureLoaded,
  getAnchorPack,
  getColorMathPack,
  getElementPolyfill,
  getGridPack,
  hasPendingFeatureLoader,
  registerAnchorPack,
  registerColorMathPack,
  registerElementPolyfill,
  registerFeatureLoader,
  registerGridPack,
  runElementPolyfill,
} from '../features/registry';
import { registerAllFeatures } from '../features';
import { registerAnimations } from '../features/animations';
import { registerColorMath } from '../features/color-math';
import { registerGrid } from '../features/grid';
import { registerAnchor } from '../features/anchor';
import { registerScroll } from '../features/scroll';
import { registerPaint } from '../features/paint';
import { __parseAnimColorForTests } from '../animation';
import {
  getAnimationAdapter,
  resetAnimationAdapter,
  setAnimationAdapter,
} from '../animation/types';
import {
  getAnchorRect,
  getAnchorVersion,
  publishAnchorRect,
  resetAnchorsForTest,
  setAnchorRect,
} from '../anchorRegistry';
import coreStyled, {
  css as coreCss,
  createTheme as coreCreateTheme,
  ThemeProvider as CoreThemeProvider,
  useTheme as coreUseTheme,
  SafeAreaInsetsProvider as CoreSafeAreaInsetsProvider,
  FixedPortalHost as CoreFixedPortalHost,
  FixedPortal as CoreFixedPortal,
  useFixedPortalHost as coreUseFixedPortalHost,
  toStyleSheet as coreToStyleSheet,
  isStyledComponent as coreIsStyledComponent,
  version as coreVersion,
} from '../core';

describe('Workstream H: shorthand registry', () => {
  it('stores and returns registered handlers via register() and getShorthand()', () => {
    const prop = '__testEagerProp';
    const handler = jest.fn(() => ({ opacity: 0.5 }));

    register(prop, handler);
    expect(getShorthand(prop)).toBe(handler);
  });

  it('allows register() to overwrite an existing handler', () => {
    const prop = '__testOverwriteProp';
    const firstHandler = jest.fn(() => ({ opacity: 0 }));
    const secondHandler = jest.fn(() => ({ opacity: 1 }));

    register(prop, firstHandler);
    register(prop, secondHandler);

    expect(getShorthand(prop)).toBe(secondHandler);
  });

  it('returns undefined for unregistered shorthands', () => {
    expect(getShorthand('__definitelyNotRegisteredShorthand')).toBeUndefined();
  });

  it('invokes a registerLazy loader once on first getShorthand() miss', () => {
    const prop = '__testLazyProp';
    const handler = jest.fn(() => ({ opacity: 0.25 }));
    const loader = jest.fn(() => {
      register(prop, handler);
    });

    registerLazy(prop, loader);
    expect(loader).not.toHaveBeenCalled();

    expect(getShorthand(prop)).toBe(handler);
    expect(loader).toHaveBeenCalledTimes(1);

    expect(getShorthand(prop)).toBe(handler);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it('cancels a pending lazy loader when register() populates the shorthand eagerly', () => {
    const prop = '__testLazyCancelledProp';
    const eagerHandler = jest.fn(() => ({ opacity: 0.75 }));
    const loader = jest.fn();

    registerLazy(prop, loader);
    register(prop, eagerHandler);

    expect(getShorthand(prop)).toBe(eagerHandler);
    expect(loader).not.toHaveBeenCalled();
  });
});

describe('Workstream H: feature registry hooks', () => {
  beforeEach(() => {
    registerElementPolyfill(undefined);
    registerColorMathPack(undefined);
    registerAnchorPack(undefined);
  });

  afterEach(() => {
    registerElementPolyfill(undefined);
    registerColorMathPack(undefined);
    registerAnchorPack(undefined);
  });

  it('runs element polyfill as a no-op before registration and delegates after', () => {
    const input = { style: { backgroundColor: 'red' } };
    expect(getElementPolyfill()).toBeUndefined();
    expect(runElementPolyfill(input)).toBe(input);

    const transformed = { style: { backgroundColor: 'blue' } };
    const polyfill = jest.fn(() => transformed);
    registerElementPolyfill(polyfill);

    expect(getElementPolyfill()).toBe(polyfill);
    expect(runElementPolyfill(input, true)).toBe(transformed);
    expect(polyfill).toHaveBeenCalledWith(input, true);
  });

  it('stores and clears color math and anchor packs', () => {
    expect(getColorMathPack()).toBeUndefined();
    expect(getAnchorPack()).toBeUndefined();

    const colorPack = {
      isStaticColorToken: jest.fn(() => false),
      staticColorFunctionToHex: jest.fn(() => null),
    };
    const anchorPack = {
      buildAnchorResolver: jest.fn(() => null),
    };

    registerColorMathPack(colorPack);
    registerAnchorPack(anchorPack);

    expect(getColorMathPack()).toBe(colorPack);
    expect(getAnchorPack()).toBe(anchorPack);
  });

  it('invokes a registered feature loader once on first pack lookup', () => {
    clearFeatureLoaders();
    registerGridPack(undefined);

    const gridPack = { computeGridItemWidth: jest.fn(() => 100) };
    const loader = jest.fn(() => {
      registerGridPack(gridPack);
    });

    registerFeatureLoader('grid', loader);
    expect(hasPendingFeatureLoader('grid')).toBe(true);
    expect(loader).not.toHaveBeenCalled();

    expect(getGridPack()).toBe(gridPack);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(hasPendingFeatureLoader('grid')).toBe(false);

    ensureFeatureLoaded('grid');
    expect(loader).toHaveBeenCalledTimes(1);

    registerGridPack(undefined);
    clearFeatureLoaders();
  });
});

describe('Workstream H: self-registering feature packs', () => {
  beforeEach(() => {
    resetAnimationAdapter();
    registerElementPolyfill(undefined);
    registerColorMathPack(undefined);
    registerAnchorPack(undefined);
  });

  it('animations pack registers adapter and animation/transition shorthands idempotently', () => {
    registerAnimations();
    const adapter = getAnimationAdapter();
    expect(adapter).toBeDefined();
    expect(adapter?.id).toBe('animated');
    expect(getShorthand('animation')).toBeDefined();
    expect(getShorthand('transition')).toBeDefined();
    expect(getShorthand('scrollTimeline')).toBeDefined();

    registerAnimations();
    expect(getAnimationAdapter()).toBe(adapter);
  });

  it('animations pack preserves an already-registered custom or reanimated adapter', () => {
    const customAdapter = {
      id: 'reanimated',
      useAnimatedStyle: (input: { resolved: unknown; target: unknown }) => ({
        elementType: input.target,
        style: input.resolved,
      }),
    };
    setAnimationAdapter(customAdapter as never);

    registerAnimations();
    expect(getAnimationAdapter()).toBe(customAdapter);
  });

  it('color-math pack registers colorMath hooks idempotently', () => {
    registerColorMath();
    const pack = getColorMathPack();
    expect(pack).toBeDefined();
    expect(typeof pack?.staticColorFunctionToHex).toBe('function');

    registerColorMath();
    expect(getColorMathPack()).toBeDefined();
  });

  it('grid pack registers display grid shorthand handlers idempotently', () => {
    registerGrid();
    expect(getShorthand('gridTemplateColumns')).toBeDefined();
    expect(getShorthand('gridTemplateRows')).toBeDefined();
    expect(getShorthand('gridColumn')).toBeDefined();
    expect(getShorthand('gridAutoFlow')).toBeDefined();

    registerGrid();
    expect(getShorthand('gridTemplateColumns')).toBeDefined();
  });

  it('anchor pack registers anchor resolver and positionArea shorthand idempotently', () => {
    registerAnchor();
    expect(getAnchorPack()).toBeDefined();
    expect(getShorthand('positionArea')).toBeDefined();

    registerAnchor();
    expect(getAnchorPack()).toBeDefined();
  });

  it('scroll pack registers scroll-snap, padding, margin, overscroll, scrollbar, and viewTimeline shorthands idempotently', () => {
    registerScroll();
    expect(getShorthand('scrollSnapType')).toBeDefined();
    expect(getShorthand('scrollPadding')).toBeDefined();
    expect(getShorthand('scrollMargin')).toBeDefined();
    expect(getShorthand('overscrollBehavior')).toBeDefined();
    expect(getShorthand('scrollbarWidth')).toBeDefined();
    expect(getShorthand('viewTimeline')).toBeDefined();

    registerScroll();
    expect(getShorthand('scrollSnapType')).toBeDefined();
  });

  it('paint pack registers element polyfill, cornerShape, and visibility idempotently', () => {
    registerPaint();
    expect(getElementPolyfill()).toBeDefined();
    expect(getShorthand('cornerShape')).toBeDefined();
    expect(getShorthand('visibility')).toBeDefined();

    registerPaint();
    expect(getElementPolyfill()).toBeDefined();
  });

  it('registerAllFeatures registers every pack cleanly', () => {
    registerAllFeatures();
    expect(getAnimationAdapter()?.id).toBe('animated');
    expect(getColorMathPack()).toBeDefined();
    expect(getAnchorPack()).toBeDefined();
    expect(getElementPolyfill()).toBeDefined();
    expect(getShorthand('gridTemplateColumns')).toBeDefined();
    expect(getShorthand('animation')).toBeDefined();
    expect(getShorthand('positionArea')).toBeDefined();
    expect(getShorthand('scrollSnapType')).toBeDefined();
    expect(getShorthand('cornerShape')).toBeDefined();
    expect(getShorthand('visibility')).toBeDefined();
  });

  it('animation parseAnimColor resolves modern colors only when color-math pack is registered', () => {
    registerColorMathPack(undefined);
    expect(__parseAnimColorForTests('oklch(0.628 0.258 29.23)')).toBeNull();
    expect(__parseAnimColorForTests('#ff0000')).toEqual({ a: 1, b: 0, g: 0, r: 255 });

    registerColorMath();
    const parsed = __parseAnimColorForTests('oklch(0.628 0.258 29.23)');
    expect(parsed).not.toBeNull();
    expect(parsed?.r).toBeGreaterThan(200);
  });
});

describe('Workstream H: core entry', () => {
  it('exports the core API surface', () => {
    expect(typeof coreStyled).toBe('function');
    expect(typeof coreCss).toBe('function');
    expect(typeof coreCreateTheme).toBe('function');
    expect(typeof CoreThemeProvider).toBe('function');
    expect(typeof coreUseTheme).toBe('function');
    expect(typeof CoreSafeAreaInsetsProvider).toBe('function');
    expect(typeof CoreFixedPortalHost).toBe('function');
    expect(typeof CoreFixedPortal).toBe('function');
    expect(typeof coreUseFixedPortalHost).toBe('function');
    expect(typeof coreToStyleSheet).toBe('function');
    expect(typeof coreIsStyledComponent).toBe('function');
    expect(typeof coreVersion).toBe('string');
  });

  it('renders a basic styled component cleanly without optional feature packs', () => {
    const Box = coreStyled.View`
      padding: 12px;
      background-color: #112233;
    `;
    const renderer = TestRenderer.create(<Box testID="core-box" />);
    const json = renderer.toJSON();
    expect(json).not.toBeNull();
    expect(Array.isArray(json)).toBe(false);
    if (json && !Array.isArray(json)) {
      expect(json.props.testID).toBe('core-box');
    }
    renderer.unmount();
  });
});

describe('Workstream H: cross-bundle globalThis singletons', () => {
  afterEach(() => {
    resetAnimationAdapter();
    resetAnchorsForTest();
  });

  it('stores activeAdapter on globalThis so separate bundles share one adapter slot', () => {
    const adapter = {
      id: 'test-cross-bundle',
      useAnimatedStyle: (input: { resolved: unknown; target: unknown }) => ({
        elementType: input.target as never,
        style: input.resolved,
      }),
    };

    setAnimationAdapter(adapter);
    expect(getAnimationAdapter()).toBe(adapter);

    let isolatedAdapter: unknown;
    jest.isolateModules(() => {
      const types = require('../animation/types') as typeof import('../animation/types');
      isolatedAdapter = types.getAnimationAdapter();
    });
    expect(isolatedAdapter).toBe(adapter);

    const slot = (globalThis as Record<symbol, unknown>)[
      Symbol.for('styled-components.native.adapter')
    ];
    expect(slot).toBeDefined();
  });

  it('stores anchorRegistry state on globalThis so separate bundles share one anchor store', () => {
    resetAnchorsForTest();
    expect(publishAnchorRect).toBe(setAnchorRect);

    setAnchorRect('--hero', { height: 40, width: 120, x: 10, y: 20 });
    const versionAfterSet = getAnchorVersion();

    let isolatedRect: unknown;
    let isolatedVersion = -1;
    jest.isolateModules(() => {
      const reg = require('../anchorRegistry') as typeof import('../anchorRegistry');
      isolatedRect = reg.getAnchorRect('--hero');
      isolatedVersion = reg.getAnchorVersion();
    });

    expect(isolatedRect).toEqual(getAnchorRect('--hero'));
    expect(isolatedVersion).toBe(versionAfterSet);

    const slot = (globalThis as Record<symbol, unknown>)[
      Symbol.for('styled-components.native.anchors')
    ];
    expect(slot).toBeDefined();
  });
});

describe('Workstream H: feature import isolation', () => {
  afterEach(() => {
    resetAnimationAdapter();
    registerAnchorPack(undefined);
  });

  it('does not eagerly run feature registrars or shorthand wiring when importing features/index', () => {
    const FEATURES_SYM = Symbol.for('styled-components.native.features');
    const SHORTHANDS_SYM = Symbol.for('styled-components.native.shorthands');
    const g = globalThis as Record<symbol, unknown>;
    delete g[FEATURES_SYM];
    delete g[SHORTHANDS_SYM];

    jest.isolateModules(() => {
      const features = require('../features') as typeof import('../features');
      expect(typeof features.registerAllFeatures).toBe('function');

      const featuresState = g[FEATURES_SYM] as
        | {
            anchorPack?: unknown;
            colorMathPack?: unknown;
            elementPolyfillFn?: unknown;
            gridPack?: unknown;
          }
        | undefined;
      expect(featuresState?.anchorPack).toBeUndefined();
      expect(featuresState?.colorMathPack).toBeUndefined();
      expect(featuresState?.elementPolyfillFn).toBeUndefined();
      expect(featuresState?.gridPack).toBeUndefined();

      const shorthandsState = g[SHORTHANDS_SYM] as
        | { registry?: Record<string, unknown> }
        | undefined;
      expect(shorthandsState?.registry?.animation).toBeUndefined();
      expect(shorthandsState?.registry?.positionArea).toBeUndefined();
    });
  });

  it('memoizes styled.<Alias> factories on core.ts', () => {
    expect(coreStyled.View).toBe(coreStyled.View);
    expect(coreStyled.ScrollView).toBe(coreStyled.ScrollView);
  });
});
