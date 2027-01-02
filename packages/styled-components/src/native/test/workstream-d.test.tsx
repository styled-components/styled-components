// Spec-compliance tests for Workstream D (Queries & Conditional At-Rules):
// - Media Queries Level 4 §3.1 (boolean logic), §5.1 (resolution), §7.1-7.2 (pointer/hover)
// - Media Queries Level 5 §6.6 (inverted-colors), §10 (@custom-media), §12.2-12.3 (reduced-transparency, contrast)
// - CSS Conditional Rules Module Level 4 §2 (@supports selector())
// - CSS Conditional Rules Module Level 5 §3-4 (@when/@else), §5.4-6.2 (@container logical size & style())
// Editor's drafts fetched to /tmp/{mediaqueries-4,mediaqueries-5,css-conditional-4,css-conditional-5}.html.

import React from 'react';
import { AccessibilityInfo, StyleSheet, View } from 'react-native';
import TestRenderer from 'react-test-renderer';
import type { ConditionalStyle } from '../../models/compileNative';
import { classifyAtRuleNow } from '../../parser/nativePlan';
import { conditionMatches, matchConditionals } from '../conditionMatching';
import styled from '../index';
import type { ContainerContextValue } from '../NativeStyleContext';
import { DEFAULT_PARENT_CONTEXT } from '../ParentContext';
import {
  type ExtendedMediaQueryEnv,
  matchMedia,
  matchWhenCondition,
  registerCustomMedia,
  resetCustomMediaForTest,
  resetResponsiveCache,
  useContainerQuery,
  useMediaEnv,
} from '../responsive';
import { NativeStyleContext, type NativeStyleContextValue } from '../NativeStyleContext';
import {
  getCssPropertyRegistration,
  registerCssProperty,
  resetCssPropertiesForTest,
} from '../propertyRegistry';
import { matchSupports, resetSupportsCacheForTest } from '../supports';
import { applyStylePolyfills } from '../polyfills';
import type { ResolveEnv } from '../transform/polyfills/resolvers';

const makeEnv = (overrides: Partial<ExtendedMediaQueryEnv> = {}): ExtendedMediaQueryEnv => ({
  colorScheme: 'light',
  fontScale: 1,
  height: 667,
  pixelRatio: 2,
  reduceMotion: false,
  width: 375,
  ...overrides,
});

const EMPTY_CONTAINER_CTX: Pick<ContainerContextValue, 'named' | 'nearest'> = {
  named: {},
  nearest: null,
};

function makeResolveEnv(
  media: ExtendedMediaQueryEnv,
  customProperties: ReadonlyMap<string, string> | null = null
): ResolveEnv {
  return {
    container: null,
    customProperties,
    direction: 'ltr',
    fontSize: 16,
    insets: { bottom: 0, left: 0, right: 0, top: 0 },
    lineHeight: 20,
    media,
    rootFontSize: 16,
    theme: {},
  };
}

function styleOf(El: React.ComponentType<any>, props: object = {}): any {
  const tree = TestRenderer.create(React.createElement(El, props));
  return StyleSheet.flatten(tree.root.findByType(View).props.style);
}

describe('MQ4 boolean logic spec compliance (Media Queries 4 §3.1)', () => {
  beforeEach(() => {
    resetResponsiveCache();
    resetCustomMediaForTest();
  });

  // "<media-not>: The result is the negation of the <media-in-parens> term.
  // The negation of unknown is unknown."
  it('evaluates `not (<feature>)` by negating a known feature', () => {
    expect(matchMedia('not (min-width: 600px)', makeEnv({ width: 375 }))).toBe(true);
    expect(matchMedia('not (min-width: 600px)', makeEnv({ width: 800 }))).toBe(false);
  });

  it('keeps `not (<unknown>)` as unknown (false at top level)', () => {
    expect(matchMedia('not (unknown-feature: foo)', makeEnv())).toBe(false);
  });

  // "<media-in-parens> <media-or>*: The result is true if at least one of the
  // <media-in-parens> terms is true."
  it('evaluates `or` between features', () => {
    const q = '(min-width: 600px) or (orientation: landscape)';
    expect(matchMedia(q, makeEnv({ height: 667, width: 375 }))).toBe(false);
    expect(matchMedia(q, makeEnv({ height: 800, width: 650 }))).toBe(true);
    expect(matchMedia(q, makeEnv({ height: 300, width: 500 }))).toBe(true);
  });

  it('evaluates `true or unknown` as true', () => {
    expect(
      matchMedia('(min-width: 300px) or (unknown-feature: foo)', makeEnv({ width: 375 }))
    ).toBe(true);
    expect(
      matchMedia('(min-width: 600px) or (unknown-feature: foo)', makeEnv({ width: 375 }))
    ).toBe(false);
  });

  it('evaluates nested parenthesized conditions with mixed and/or/not', () => {
    const q = '((min-width: 600px) and (orientation: portrait)) or (prefers-color-scheme: dark)';
    expect(matchMedia(q, makeEnv({ colorScheme: 'light', height: 667, width: 375 }))).toBe(false);
    expect(matchMedia(q, makeEnv({ colorScheme: 'dark', height: 667, width: 375 }))).toBe(true);
    expect(matchMedia(q, makeEnv({ colorScheme: 'light', height: 900, width: 700 }))).toBe(true);
    expect(matchMedia(q, makeEnv({ colorScheme: 'light', height: 500, width: 700 }))).toBe(false);
  });

  it('evaluates negated parenthesized compound conditions', () => {
    const q = 'not ((min-width: 600px) or (orientation: landscape))';
    expect(matchMedia(q, makeEnv({ height: 667, width: 375 }))).toBe(true);
    expect(matchMedia(q, makeEnv({ height: 300, width: 500 }))).toBe(false);
    expect(matchMedia(q, makeEnv({ height: 900, width: 700 }))).toBe(false);
  });

  it('evaluates `and (not (...))` nested negation', () => {
    const q = '(min-width: 300px) and (not (orientation: landscape))';
    expect(matchMedia(q, makeEnv({ height: 667, width: 375 }))).toBe(true);
    expect(matchMedia(q, makeEnv({ height: 300, width: 500 }))).toBe(false);
  });

  it('rejects unparenthesized mixing of `and` and `or`', () => {
    expect(
      matchMedia(
        '(min-width: 300px) and (max-width: 800px) or (orientation: landscape)',
        makeEnv({ height: 667, width: 375 })
      )
    ).toBe(false);
  });
});

describe('RN 0.85 @media features spec compliance (MQ4 §5.1, §7.1-7.2 & MQ5 §6.6, §12.2-12.3)', () => {
  beforeEach(() => {
    resetResponsiveCache();
  });

  afterEach(() => {
    resetResponsiveCache();
  });

  describe('prefers-reduced-transparency (MQ5 §12.2)', () => {
    // "Name: prefers-reduced-transparency, Value: no-preference | reduce"
    it('matches reduce and no-preference against env.reduceTransparency', () => {
      expect(
        matchMedia('(prefers-reduced-transparency: reduce)', makeEnv({ reduceTransparency: true }))
      ).toBe(true);
      expect(
        matchMedia(
          '(prefers-reduced-transparency: no-preference)',
          makeEnv({ reduceTransparency: true })
        )
      ).toBe(false);
      expect(
        matchMedia(
          '(prefers-reduced-transparency: no-preference)',
          makeEnv({ reduceTransparency: false })
        )
      ).toBe(true);
      expect(
        matchMedia('(prefers-reduced-transparency: reduce)', makeEnv({ reduceTransparency: false }))
      ).toBe(false);
    });

    it('subscribes to AccessibilityInfo reduceTransparencyChanged', async () => {
      const isSpy = jest
        .spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled')
        .mockResolvedValue(true);
      const addSpy = jest.spyOn(AccessibilityInfo, 'addEventListener');
      try {
        let seen: ExtendedMediaQueryEnv | undefined;
        function Probe() {
          seen = useMediaEnv() as ExtendedMediaQueryEnv;
          return null;
        }
        await TestRenderer.act(async () => {
          TestRenderer.create(React.createElement(Probe));
          await Promise.resolve();
        });
        expect(seen?.reduceTransparency).toBe(true);
        const call = addSpy.mock.calls.find(c => c[0] === 'reduceTransparencyChanged');
        expect(call).toBeDefined();
        TestRenderer.act(() => {
          (call?.[1] as (v: boolean) => void)(false);
        });
        expect(seen?.reduceTransparency).toBe(false);
      } finally {
        isSpy.mockRestore();
        addSpy.mockRestore();
      }
    });
  });

  describe('inverted-colors (MQ5 §6.6)', () => {
    // "Name: inverted-colors, Value: none | inverted"
    it('matches inverted and none against env.invertColors', () => {
      expect(matchMedia('(inverted-colors: inverted)', makeEnv({ invertColors: true }))).toBe(true);
      expect(matchMedia('(inverted-colors: none)', makeEnv({ invertColors: true }))).toBe(false);
      expect(matchMedia('(inverted-colors: none)', makeEnv({ invertColors: false }))).toBe(true);
      expect(matchMedia('(inverted-colors: inverted)', makeEnv({ invertColors: false }))).toBe(
        false
      );
    });

    it('subscribes to AccessibilityInfo invertColorsChanged', async () => {
      const isSpy = jest.spyOn(AccessibilityInfo, 'isInvertColorsEnabled').mockResolvedValue(true);
      const addSpy = jest.spyOn(AccessibilityInfo, 'addEventListener');
      try {
        let seen: ExtendedMediaQueryEnv | undefined;
        function Probe() {
          seen = useMediaEnv() as ExtendedMediaQueryEnv;
          return null;
        }
        await TestRenderer.act(async () => {
          TestRenderer.create(React.createElement(Probe));
          await Promise.resolve();
        });
        expect(seen?.invertColors).toBe(true);
        const call = addSpy.mock.calls.find(c => c[0] === 'invertColorsChanged');
        expect(call).toBeDefined();
        TestRenderer.act(() => {
          (call?.[1] as (v: boolean) => void)(false);
        });
        expect(seen?.invertColors).toBe(false);
      } finally {
        isSpy.mockRestore();
        addSpy.mockRestore();
      }
    });
  });

  describe('prefers-contrast (MQ5 §12.3)', () => {
    // "Name: prefers-contrast, Value: no-preference | less | more | custom"
    it('matches more and no-preference against env.prefersContrast', () => {
      expect(matchMedia('(prefers-contrast: more)', makeEnv({ prefersContrast: 'more' }))).toBe(
        true
      );
      expect(
        matchMedia('(prefers-contrast: no-preference)', makeEnv({ prefersContrast: 'more' }))
      ).toBe(false);
      expect(
        matchMedia(
          '(prefers-contrast: no-preference)',
          makeEnv({ prefersContrast: 'no-preference' })
        )
      ).toBe(true);
      expect(matchMedia('(prefers-contrast: less)', makeEnv({ prefersContrast: 'more' }))).toBe(
        false
      );
    });

    it('subscribes to AccessibilityInfo darkerSystemColorsChanged', async () => {
      const darkerSpy = jest
        .spyOn(AccessibilityInfo, 'isDarkerSystemColorsEnabled')
        .mockResolvedValue(true);
      const addSpy = jest.spyOn(AccessibilityInfo, 'addEventListener');
      try {
        let seen: ExtendedMediaQueryEnv | undefined;
        function Probe() {
          seen = useMediaEnv() as ExtendedMediaQueryEnv;
          return null;
        }
        await TestRenderer.act(async () => {
          TestRenderer.create(React.createElement(Probe));
          await Promise.resolve();
        });
        expect(seen?.prefersContrast).toBe('more');
        const call = addSpy.mock.calls.find(c => c[0] === 'darkerSystemColorsChanged');
        expect(call).toBeDefined();
        TestRenderer.act(() => {
          (call?.[1] as (v: boolean) => void)(false);
        });
        expect(seen?.prefersContrast).toBe('no-preference');
      } finally {
        darkerSpy.mockRestore();
        addSpy.mockRestore();
      }
    });

    it('ignores rejected AccessibilityInfo promises on platforms without the iOS native manager', async () => {
      const rejections: unknown[] = [];
      const onRejection = (reason: unknown) => {
        rejections.push(reason);
      };
      process.on('unhandledRejection', onRejection);
      const darkerSpy = jest
        .spyOn(AccessibilityInfo, 'isDarkerSystemColorsEnabled')
        .mockRejectedValue(
          new Error(
            'NativeAccessibilityManagerIOS.getCurrentDarkerSystemColorsState is not available'
          )
        );
      try {
        function Probe() {
          useMediaEnv();
          return null;
        }
        await TestRenderer.act(async () => {
          TestRenderer.create(React.createElement(Probe));
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(darkerSpy).toHaveBeenCalledTimes(1);
        expect(rejections).toEqual([]);
      } finally {
        darkerSpy.mockRestore();
        process.off('unhandledRejection', onRejection);
      }
    });

    // Media Queries 5, 12.3: "more: Indicates that user has notified the
    // system that they prefer an interface that has a higher level of
    // contrast." On Windows (RNW 0.85), AppTheme.isHighContrast and
    // highContrastChanged report active Windows contrast themes.
    it('reads Windows AppTheme.isHighContrast and subscribes to highContrastChanged', async () => {
      const rn = require('react-native') as {
        AppTheme?: {
          addListener: jest.Mock;
          isHighContrast: boolean;
        };
      };
      const prevAppTheme = rn.AppTheme;
      let listener: ((event?: { isHighContrast?: boolean }) => void) | undefined;
      const remove = jest.fn();
      const mockAppTheme = {
        isHighContrast: true,
        addListener: jest.fn(
          (event: string, cb: (payload?: { isHighContrast?: boolean }) => void) => {
            if (event === 'highContrastChanged') listener = cb;
            return { remove };
          }
        ),
      };
      rn.AppTheme = mockAppTheme;
      resetResponsiveCache();
      try {
        let seen: ExtendedMediaQueryEnv | undefined;
        function Probe() {
          seen = useMediaEnv() as ExtendedMediaQueryEnv;
          return null;
        }
        await TestRenderer.act(async () => {
          TestRenderer.create(React.createElement(Probe));
          await Promise.resolve();
        });
        expect(seen?.prefersContrast).toBe('more');
        expect(mockAppTheme.addListener).toHaveBeenCalledWith(
          'highContrastChanged',
          expect.any(Function)
        );
        TestRenderer.act(() => {
          mockAppTheme.isHighContrast = false;
          listener?.({ isHighContrast: false });
        });
        expect(seen?.prefersContrast).toBe('no-preference');
        TestRenderer.act(() => {
          mockAppTheme.isHighContrast = true;
          listener?.({ isHighContrast: true });
        });
        expect(seen?.prefersContrast).toBe('more');
        resetResponsiveCache();
        expect(remove).toHaveBeenCalledTimes(1);
      } finally {
        if (prevAppTheme === undefined) delete rn.AppTheme;
        else rn.AppTheme = prevAppTheme;
        resetResponsiveCache();
      }
    });
  });

  describe('resolution (MQ4 §5.1)', () => {
    // "Name: resolution, Value: <resolution> | infinite, Type: range.
    // The resolution media feature is false in the negative range."
    it('matches exact, min, and max resolution in dppx, x, dpi, and dpcm', () => {
      expect(matchMedia('(resolution: 2dppx)', makeEnv({ pixelRatio: 2 }))).toBe(true);
      expect(matchMedia('(resolution: 2x)', makeEnv({ pixelRatio: 2 }))).toBe(true);
      expect(matchMedia('(resolution: 192dpi)', makeEnv({ pixelRatio: 2 }))).toBe(true);
      expect(matchMedia('(min-resolution: 192dpi)', makeEnv({ pixelRatio: 2 }))).toBe(true);
      expect(matchMedia('(min-resolution: 3dppx)', makeEnv({ pixelRatio: 2 }))).toBe(false);
      expect(matchMedia('(max-resolution: 2.5x)', makeEnv({ pixelRatio: 2 }))).toBe(true);
      // 96 / 2.54 ≈ 37.79527559 dpcm per dppx → 2 dppx ≈ 75.59 dpcm
      expect(matchMedia('(min-resolution: 75dpcm)', makeEnv({ pixelRatio: 2 }))).toBe(true);
      expect(matchMedia('(max-resolution: 75dpcm)', makeEnv({ pixelRatio: 2 }))).toBe(false);
    });

    it('supports MQ4 range syntax for resolution', () => {
      expect(matchMedia('(resolution >= 2dppx)', makeEnv({ pixelRatio: 2 }))).toBe(true);
      expect(matchMedia('(resolution > 2dppx)', makeEnv({ pixelRatio: 2 }))).toBe(false);
      expect(matchMedia('(1dppx <= resolution <= 3dppx)', makeEnv({ pixelRatio: 2 }))).toBe(true);
      expect(matchMedia('(resolution < 192dpi)', makeEnv({ pixelRatio: 1.5 }))).toBe(true);
    });

    it('rejects negative and unitless resolution values', () => {
      expect(matchMedia('(min-resolution: -1dppx)', makeEnv({ pixelRatio: 2 }))).toBe(false);
      expect(matchMedia('(resolution: 2)', makeEnv({ pixelRatio: 2 }))).toBe(false);
    });
  });

  describe('hover / any-hover / pointer / any-pointer (MQ4 §7.1-7.2)', () => {
    // "hover: none | hover", "pointer: none | coarse | fine"
    it('defaults to touch mobile capabilities (hover: none, pointer: coarse)', () => {
      expect(matchMedia('(hover: none)', makeEnv())).toBe(true);
      expect(matchMedia('(hover: hover)', makeEnv())).toBe(false);
      expect(matchMedia('(any-hover: none)', makeEnv())).toBe(true);
      expect(matchMedia('(any-hover: hover)', makeEnv())).toBe(false);
      expect(matchMedia('(pointer: coarse)', makeEnv())).toBe(true);
      expect(matchMedia('(pointer: fine)', makeEnv())).toBe(false);
      expect(matchMedia('(pointer: none)', makeEnv())).toBe(false);
      expect(matchMedia('(any-pointer: coarse)', makeEnv())).toBe(true);
      expect(matchMedia('(any-pointer: fine)', makeEnv())).toBe(false);
    });

    it('honors explicit env overrides for hover and pointer', () => {
      const desktop = makeEnv({
        anyHover: 'hover',
        anyPointer: 'fine',
        hover: 'hover',
        pointer: 'fine',
      });
      expect(matchMedia('(hover: hover)', desktop)).toBe(true);
      expect(matchMedia('(any-hover: hover)', desktop)).toBe(true);
      expect(matchMedia('(pointer: fine)', desktop)).toBe(true);
      expect(matchMedia('(any-pointer: fine)', desktop)).toBe(true);
    });
  });
});

describe('@container logical size & style() queries (CSS Conditional 5 §6.1-6.2)', () => {
  beforeEach(() => {
    resetResponsiveCache();
  });

  // "6.1.3. Inline-size: queries the size of the query container's content box
  // in the query container's inline axis. 6.1.4. Block-size: ... block axis."
  it('supports inline-size and block-size features and range syntax', () => {
    expect(matchMedia('(min-inline-size: 400px)', makeEnv({ width: 500 }))).toBe(true);
    expect(matchMedia('(max-inline-size: 400px)', makeEnv({ width: 500 }))).toBe(false);
    expect(matchMedia('(inline-size >= 400px)', makeEnv({ width: 400 }))).toBe(true);
    expect(matchMedia('(300px <= inline-size <= 600px)', makeEnv({ width: 450 }))).toBe(true);
    expect(matchMedia('(min-block-size: 600px)', makeEnv({ height: 667 }))).toBe(true);
    expect(matchMedia('(max-block-size: 600px)', makeEnv({ height: 667 }))).toBe(false);
    expect(matchMedia('(block-size < 700px)', makeEnv({ height: 667 }))).toBe(true);
  });

  it('classifies `@container style(...)` and `@container not (...)` without misparsing containerName', () => {
    expect(classifyAtRuleNow('container', 'style(--variant: primary)')).toEqual({
      condition: 'style(--variant: primary)',
      containerName: undefined,
      kind: 'container',
    });
    expect(classifyAtRuleNow('container', 'not (min-width: 400px)')).toEqual({
      condition: 'not (min-width: 400px)',
      containerName: undefined,
      kind: 'container',
    });
    expect(classifyAtRuleNow('container', 'card style(--variant: primary)')).toEqual({
      condition: 'style(--variant: primary)',
      containerName: 'card',
      kind: 'container',
    });
  });

  // "6.2. Style Container Features: A container style query allows querying
  // the computed values of the query container."
  it('evaluates `@container style(--prop: value)` and `style(--prop)` in conditionMatching', () => {
    const customProps = new Map<string, string>([
      ['--theme', 'dark'],
      ['--accent', 'blue'],
      ['--empty', ''],
      ['--reset', 'initial'],
    ]);
    const entryEq: ConditionalStyle = {
      condition: 'style(--theme: dark)',
      styles: { backgroundColor: 'black' },
      type: 'container',
    };
    const entryNeq: ConditionalStyle = {
      condition: 'style(--theme: light)',
      styles: { backgroundColor: 'white' },
      type: 'container',
    };
    const entryPresent: ConditionalStyle = {
      condition: 'style(--accent)',
      styles: { color: 'blue' },
      type: 'container',
    };
    const entryEmpty: ConditionalStyle = {
      condition: 'style(--empty)',
      styles: { opacity: 0.5 },
      type: 'container',
    };
    const entryInitial: ConditionalStyle = {
      condition: 'style(--reset)',
      styles: { opacity: 0.2 },
      type: 'container',
    };
    const entryNot: ConditionalStyle = {
      condition: 'not style(--theme: light)',
      styles: { padding: 8 },
      type: 'container',
    };
    const entryAndOr: ConditionalStyle = {
      condition: 'style(--theme: dark) and (style(--accent: blue) or style(--missing))',
      styles: { margin: 4 },
      type: 'container',
    };

    const env = makeEnv();
    const resolveEnv = makeResolveEnv(env, customProps);
    const matched = matchConditionals(
      [entryEq, entryNeq, entryPresent, entryEmpty, entryInitial, entryNot, entryAndOr],
      env,
      EMPTY_CONTAINER_CTX,
      {},
      resolveEnv,
      DEFAULT_PARENT_CONTEXT
    );

    expect(matched.normal).toEqual([
      { backgroundColor: 'black' },
      { color: 'blue' },
      { padding: 8 },
      { margin: 4 },
    ]);
  });

  it('combines size and style queries in a single `@container` rule', () => {
    const customProps = new Map<string, string>([['--mode', 'compact']]);
    const entry: ConditionalStyle = {
      condition: '(inline-size >= 300px) and style(--mode: compact)',
      styles: { padding: 4 },
      type: 'container',
    };
    const env = makeEnv();
    const containerCtx = { named: {}, nearest: { height: 200, width: 350 } };
    expect(conditionMatches(entry, env, containerCtx, customProps)).toBe(true);
    expect(
      conditionMatches(entry, env, { named: {}, nearest: { height: 200, width: 250 } }, customProps)
    ).toBe(false);
  });
});

describe('@supports selector(...) spec compliance (CSS Conditional 4 §2)', () => {
  beforeEach(() => {
    resetSupportsCacheForTest();
  });

  // "<supports-selector-fn> = selector( <complex-selector> )
  // The result is true if the UA supports the selector provided as an argument."
  it('returns true for selectors supported by nativePlan', () => {
    expect(matchSupports('selector(:has([a]))')).toBe(true);
    expect(matchSupports('selector(&:is(:hover))')).toBe(true);
    expect(matchSupports('selector(:hover)')).toBe(true);
    expect(matchSupports('selector([data-active="true"])')).toBe(true);
    expect(matchSupports('selector(:nth-child(2n+1))')).toBe(true);
  });

  it('returns false for selectors unsupported by nativePlan', () => {
    expect(matchSupports('selector(a:hover)')).toBe(false);
    expect(matchSupports('selector(::first-line)')).toBe(false);
    expect(matchSupports('selector(:has(div + span))')).toBe(false);
    expect(matchSupports('selector()')).toBe(false);
  });

  it('combines selector() with boolean algebra and render-level @supports', () => {
    expect(matchSupports('selector(:has([a])) and (display: flex)')).toBe(true);
    expect(matchSupports('not selector(a:hover)')).toBe(true);
    const El = styled.View`
      background-color: blue;
      @supports selector(:has([a])) {
        background-color: green;
      }
    `;
    expect(styleOf(El).backgroundColor).toBe('green');
  });
});

describe('@custom-media & @when/@else (MQ5 §10 & CSS Conditional 5 §3-4)', () => {
  beforeEach(() => {
    resetResponsiveCache();
    resetCustomMediaForTest();
    resetSupportsCacheForTest();
  });

  // "@custom-media = @custom-media <extension-name> [ <media-query-list> | true | false ] ;"
  it('expands registered @custom-media aliases inside parseMediaQuery / matchMedia', () => {
    registerCustomMedia('--narrow', '(max-width: 600px)');
    registerCustomMedia('--always', 'true');
    registerCustomMedia('--never', 'false');

    expect(matchMedia('(--narrow)', makeEnv({ width: 375 }))).toBe(true);
    expect(matchMedia('(--narrow)', makeEnv({ width: 800 }))).toBe(false);
    expect(matchMedia('not (--narrow)', makeEnv({ width: 800 }))).toBe(true);
    expect(matchMedia('(--always)', makeEnv())).toBe(true);
    expect(matchMedia('(--never)', makeEnv())).toBe(false);
    expect(matchMedia('(--unregistered)', makeEnv())).toBe(false);
  });

  it('guards against circular @custom-media definitions without crashing', () => {
    registerCustomMedia('--a', '(--b)');
    registerCustomMedia('--b', '(--a)');
    expect(matchMedia('(--a)', makeEnv())).toBe(false);
  });

  // "@when <boolean-condition> { <rule-list> } ... with media() and supports() functions as leaves."
  it('evaluates @when conditions with media() and supports() leaves', () => {
    const env = makeEnv({ width: 700 });
    expect(matchWhenCondition('media((min-width: 600px))', env, matchSupports)).toBe(true);
    expect(matchWhenCondition('supports((display: flex))', env, matchSupports)).toBe(true);
    expect(
      matchWhenCondition(
        'media((min-width: 600px)) and supports((display: flex))',
        env,
        matchSupports
      )
    ).toBe(true);
    expect(
      matchWhenCondition(
        'media((min-width: 900px)) or supports(selector(:has([a])))',
        env,
        matchSupports
      )
    ).toBe(true);
    expect(matchWhenCondition('not media((min-width: 900px))', env, matchSupports)).toBe(true);
    expect(
      matchWhenCondition(
        'media((min-width: 600px)) and supports((backdrop-filter: blur(4px)))',
        env,
        matchSupports
      )
    ).toBe(false);
  });

  it('classifies custom-media, when, and else in nativePlan', () => {
    expect(classifyAtRuleNow('custom-media', '--narrow (max-width: 600px)')).toEqual({
      kind: 'custom-media',
      name: '--narrow',
      query: '(max-width: 600px)',
    });
    expect(classifyAtRuleNow('when', 'media((min-width: 600px))')).toEqual({
      condition: 'media((min-width: 600px))',
      kind: 'when',
    });
    expect(classifyAtRuleNow('else', '')).toEqual({
      condition: null,
      kind: 'else',
    });
    expect(classifyAtRuleNow('else', 'supports((display: grid))')).toEqual({
      condition: 'supports((display: grid))',
      kind: 'else',
    });
  });
});

describe('Wave 3/4 query, supports, and container regression tests', () => {
  beforeEach(() => {
    resetResponsiveCache();
    resetSupportsCacheForTest();
  });

  // MQ4 §3.1: boolean context evaluation and unknown media features.
  it('evaluates colon-less media features in boolean context and treats unknown ones as falsy', () => {
    expect(matchMedia('(unknown-feature)', makeEnv())).toBe(false);
    expect(matchMedia('not (unknown-feature)', makeEnv())).toBe(false);
    expect(matchMedia('(color)', makeEnv())).toBe(true);
    expect(matchMedia('(width)', makeEnv({ width: 375 }))).toBe(true);
    expect(matchMedia('(width)', makeEnv({ width: 0 }))).toBe(false);
    expect(matchMedia('(height)', makeEnv({ height: 667 }))).toBe(true);
    expect(matchMedia('(height)', makeEnv({ height: 0 }))).toBe(false);
    expect(matchMedia('(aspect-ratio)', makeEnv({ height: 667, width: 375 }))).toBe(true);
    expect(matchMedia('(aspect-ratio)', makeEnv({ height: 0, width: 375 }))).toBe(false);
    expect(matchMedia('(resolution)', makeEnv({ pixelRatio: 2 }))).toBe(true);
    expect(matchMedia('(resolution)', makeEnv({ pixelRatio: 0 }))).toBe(false);
    expect(matchMedia('(prefers-reduced-motion)', makeEnv({ reduceMotion: true }))).toBe(true);
    expect(matchMedia('(prefers-reduced-motion)', makeEnv({ reduceMotion: false }))).toBe(false);
    expect(matchMedia('(hover)', makeEnv({ hover: 'hover' }))).toBe(true);
    expect(matchMedia('(hover)', makeEnv({ hover: 'none' }))).toBe(false);
    expect(matchMedia('(pointer)', makeEnv({ pointer: 'coarse' }))).toBe(true);
    expect(matchMedia('(pointer)', makeEnv({ pointer: 'none' }))).toBe(false);
    expect(
      matchMedia('(prefers-reduced-transparency)', makeEnv({ reduceTransparency: true }))
    ).toBe(true);
    expect(
      matchMedia('(prefers-reduced-transparency)', makeEnv({ reduceTransparency: false }))
    ).toBe(false);
    expect(matchMedia('(inverted-colors)', makeEnv({ invertColors: true }))).toBe(true);
    expect(matchMedia('(inverted-colors)', makeEnv({ invertColors: false }))).toBe(false);
    expect(matchMedia('(prefers-contrast)', makeEnv({ prefersContrast: 'more' }))).toBe(true);
    expect(matchMedia('(prefers-contrast)', makeEnv({ prefersContrast: 'no-preference' }))).toBe(
      false
    );
  });

  // MQ4 §3.2: range syntax equality operator `=`.
  it('supports `=` operator in MQ4 range syntax', () => {
    expect(matchMedia('(width = 500px)', makeEnv({ width: 500 }))).toBe(true);
    expect(matchMedia('(width = 500px)', makeEnv({ width: 499 }))).toBe(false);
    expect(matchMedia('(500px = width)', makeEnv({ width: 500 }))).toBe(true);
    expect(matchMedia('(resolution = 2dppx)', makeEnv({ pixelRatio: 2 }))).toBe(true);
  });

  // MQ4 §3.1: unparenthesized `not style(...)` cannot mix with `and`; parenthesize to negate one term.
  it('rejects unparenthesized `not style(...)` across `and`', () => {
    const env = makeEnv({
      customProperties: new Map([
        ['--a', '1'],
        ['--b', '2'],
      ]),
    });
    expect(matchMedia('not style(--a: 1) and style(--b: 2)', env)).toBe(false);
    expect(
      matchMedia(
        'not style(--a: 1) and style(--b: 2)',
        makeEnv({ customProperties: new Map([['--b', '2']]) })
      )
    ).toBe(false);
    expect(
      matchMedia(
        '(not style(--a: 1)) and style(--b: 2)',
        makeEnv({ customProperties: new Map([['--b', '2']]) })
      )
    ).toBe(true);
  });

  // MQ4 §2.2 / §5.2: strict length and ratio parsing.
  it('rejects malformed lengths and ratios as unknown', () => {
    expect(matchMedia('(min-width: 100abc)', makeEnv({ width: 500 }))).toBe(false);
    expect(matchMedia('not (min-width: 100abc)', makeEnv({ width: 500 }))).toBe(false);
    expect(matchMedia('(aspect-ratio: 5 / 8 / 2)', makeEnv({ height: 8, width: 5 }))).toBe(false);
    expect(matchMedia('(min-aspect-ratio: 5 / 8 / 2)', makeEnv({ height: 8, width: 5 }))).toBe(
      false
    );
  });

  // @supports recognizes dual-emitted background-* and engine-lifted keys.
  it('reports engine-handled and dual-emitted properties as supported in @supports', () => {
    expect(matchSupports('(background-image: linear-gradient(red, blue))')).toBe(true);
    expect(matchSupports('(background-size: cover)')).toBe(true);
    expect(matchSupports('(background-position: center)')).toBe(true);
    expect(matchSupports('(background-repeat: no-repeat)')).toBe(true);
    expect(matchSupports('(background-blend-mode: multiply)')).toBe(true);
    expect(matchSupports('(container-type: inline-size)')).toBe(true);
    expect(matchSupports('(container-name: card)')).toBe(true);
    expect(matchSupports('(anchor-name: --a)')).toBe(true);
    expect(matchSupports('(position-anchor: --a)')).toBe(true);
    expect(matchSupports('(color-scheme: dark)')).toBe(true);
    expect(matchSupports('(field-sizing: content)')).toBe(true);
    expect(matchSupports('(animation-name: spin)')).toBe(true);
    expect(matchSupports('(transition: opacity 0.2s)')).toBe(true);
    expect(matchSupports('(scroll-timeline-name: --s)')).toBe(true);
    expect(matchSupports('(view-timeline-name: --v)')).toBe(true);
  });

  // Named @container style() query must not match a nonexistent container.
  it('returns false for named `@container <name> style(...)` when that container is absent', () => {
    const customProps = new Map<string, string>([['--mode', 'dark']]);
    const entry: ConditionalStyle = {
      condition: 'style(--mode: dark)',
      containerName: 'missing',
      styles: { opacity: 0.5 },
      type: 'container',
    };
    expect(conditionMatches(entry, makeEnv(), EMPTY_CONTAINER_CTX, customProps)).toBe(false);
    expect(
      conditionMatches(
        entry,
        makeEnv(),
        { named: { missing: { height: 200, width: 300 } }, nearest: null },
        customProps
      )
    ).toBe(true);
  });

  // extractContainerName trims leading whitespace before checking `(`.
  it('extracts container name cleanly when prelude has leading whitespace', () => {
    expect(classifyAtRuleNow('container', '  (min-width: 300px)')).toEqual({
      condition: '(min-width: 300px)',
      containerName: undefined,
      kind: 'container',
    });
    expect(classifyAtRuleNow('container', '  card (min-width: 300px)')).toEqual({
      condition: '(min-width: 300px)',
      containerName: 'card',
      kind: 'container',
    });
  });

  it('does not let darkerSystemColors=false overwrite highTextContrast=true', async () => {
    let resolveHigh!: (v: boolean) => void;
    let resolveDarker!: (v: boolean) => void;
    const highSpy = jest.spyOn(AccessibilityInfo, 'isHighTextContrastEnabled').mockReturnValue(
      new Promise<boolean>(r => {
        resolveHigh = r;
      })
    );
    const darkerSpy = jest.spyOn(AccessibilityInfo, 'isDarkerSystemColorsEnabled').mockReturnValue(
      new Promise<boolean>(r => {
        resolveDarker = r;
      })
    );
    try {
      let seen: ExtendedMediaQueryEnv | undefined;
      function Probe() {
        seen = useMediaEnv() as ExtendedMediaQueryEnv;
        return null;
      }
      await TestRenderer.act(async () => {
        TestRenderer.create(React.createElement(Probe));
      });
      await TestRenderer.act(async () => {
        resolveHigh(true);
        await Promise.resolve();
      });
      expect(seen?.prefersContrast).toBe('more');
      await TestRenderer.act(async () => {
        resolveDarker(false);
        await Promise.resolve();
      });
      expect(seen?.prefersContrast).toBe('more');
    } finally {
      highSpy.mockRestore();
      darkerSpy.mockRestore();
    }
  });

  it('allows container-less style() queries in useContainerQuery', () => {
    const ctxValue: NativeStyleContextValue = {
      cascade: {
        customProperties: new Map([['--variant', 'primary']]),
        direction: 'ltr',
        fontSize: 16,
        lineHeight: 20,
      },
      container: {
        named: {},
        nearest: null,
        register: () => {},
        unregister: () => {},
      },
      parent: DEFAULT_PARENT_CONTEXT,
      scroll: {
        get: () => 0,
        register: () => {},
        subscribe: () => () => {},
      },
    };
    let styleMatch = false;
    let sizeMatch = true;
    let namedStyleMatch = true;
    function Probe() {
      styleMatch = useContainerQuery('style(--variant: primary)');
      sizeMatch = useContainerQuery('(min-width: 100px)');
      namedStyleMatch = useContainerQuery('style(--variant: primary)', 'missing');
      return null;
    }
    TestRenderer.create(
      React.createElement(
        NativeStyleContext.Provider,
        { value: ctxValue },
        React.createElement(Probe)
      )
    );
    expect(styleMatch).toBe(true);
    expect(sizeMatch).toBe(false);
    expect(namedStyleMatch).toBe(false);
  });

  it('backs customMedia and propertyRegistry maps with globalThis symbols', () => {
    resetCustomMediaForTest();
    resetCssPropertiesForTest();
    registerCustomMedia('--shared', '(min-width: 480px)');
    const cmMap = (globalThis as Record<symbol, unknown>)[
      Symbol.for('styled-components.native.customMedia')
    ] as Map<string, string>;
    expect(cmMap.get('--shared')).toBe('(min-width: 480px)');

    registerCssProperty('--len', { inherits: false, initialValue: '0px', syntax: '<length>' });
    const propMap = (globalThis as Record<symbol, unknown>)[
      Symbol.for('styled-components.native.propertyRegistry')
    ] as Map<string, unknown>;
    expect(propMap.get('--len')).toEqual(getCssPropertyRegistration('--len'));
  });

  it('rejects media-only features inside @container queries', () => {
    const containerCtx = { named: {}, nearest: { height: 200, width: 300 } };
    const env = makeEnv();
    expect(
      conditionMatches(
        { condition: '(hover: none)', styles: {}, type: 'container' },
        env,
        containerCtx
      )
    ).toBe(false);
    expect(
      conditionMatches(
        { condition: '(prefers-reduced-motion: no-preference)', styles: {}, type: 'container' },
        env,
        containerCtx
      )
    ).toBe(false);
    expect(
      conditionMatches(
        { condition: '(pointer: coarse)', styles: {}, type: 'container' },
        env,
        containerCtx
      )
    ).toBe(false);
  });

  it('evaluates @container style() against parent container custom properties, not own overrides', () => {
    const Outer = styled.View`
      --tone: cool;
    `;
    const Inner = styled.View`
      --tone: warm;
      background-color: #111111;
      @container style(--tone: warm) {
        background-color: #ff0000;
      }
      @container style(--tone: cool) {
        background-color: #0000ff;
      }
    `;
    const tree = TestRenderer.create(
      <Outer>
        <Inner />
      </Outer>
    );
    const views = tree.root.findAllByType(View);
    const innerStyle = StyleSheet.flatten(views[1].props.style);
    expect(innerStyle.backgroundColor).toBe('#0000ff');
  });

  it('recognizes animation, timeline, and accent-color properties in @supports', () => {
    expect(matchSupports('(animation: fade 1s)')).toBe(true);
    expect(matchSupports('(animation-duration: 1s)')).toBe(true);
    expect(matchSupports('(animation-timeline: scroll())')).toBe(true);
    expect(matchSupports('(scroll-timeline-axis: inline)')).toBe(true);
    expect(matchSupports('(view-timeline-axis: block)')).toBe(true);
    expect(matchSupports('(view-timeline-inset: 10px)')).toBe(true);
    expect(matchSupports('(accent-color: red)')).toBe(true);
  });

  it('evaluates Kleene 3-valued logic and <general-enclosed> parenthesized forms in @supports', () => {
    expect(matchSupports('(color: red) or ((a: 1) and (b: 2) or (c: 3))')).toBe(true);
    expect(matchSupports('not ((a: 1) and (b: 2) or (c: 3))')).toBe(true);
    expect(matchSupports('(display: flex) or (width: 1px;)')).toBe(true);
  });

  it('rejects bogus keywords on RN enum properties in @supports', () => {
    expect(matchSupports('(display: grid-lanes)')).toBe(false);
    expect(matchSupports('(display: flex)')).toBe(true);
    expect(matchSupports('(display: none)')).toBe(true);
    expect(matchSupports('(display: contents)')).toBe(true);
    expect(matchSupports('(position: bogus)')).toBe(false);
    expect(matchSupports('(flex-direction: diagonal)')).toBe(false);
    expect(matchSupports('(flex-wrap: nope)')).toBe(false);
    expect(matchSupports('(align-items: bogus)')).toBe(false);
    expect(matchSupports('(align-self: bogus)')).toBe(false);
    expect(matchSupports('(align-content: bogus)')).toBe(false);
    expect(matchSupports('(justify-content: bogus)')).toBe(false);
    expect(matchSupports('(overflow: bogus)')).toBe(false);
    expect(matchSupports('(pointer-events: bogus)')).toBe(false);
    expect(matchSupports('(user-select: bogus)')).toBe(false);
    expect(matchSupports('(box-sizing: bogus)')).toBe(false);
  });

  it('parses escaped quotes and nested parens in image-set() candidates', () => {
    const escaped = applyStylePolyfills({
      children: null,
      style: {
        backgroundImage: 'image-set("https://example.com/a\\"b.png" 1x)',
      },
    });
    const escapedLayers = (escaped.children as [React.ReactElement[], React.ReactNode])[0];
    expect(escapedLayers).toHaveLength(1);
    expect((escapedLayers[0].props as { source: { uri: string } }).source.uri).toBe(
      'https://example.com/a\\"b.png'
    );

    const nested = applyStylePolyfills({
      children: null,
      style: {
        backgroundImage: 'image-set(url(https://example.com/a(1).png) 1x)',
      },
    });
    const nestedLayers = (nested.children as [React.ReactElement[], React.ReactNode])[0];
    expect(nestedLayers).toHaveLength(1);
    expect((nestedLayers[0].props as { source: { uri: string } }).source.uri).toBe(
      'https://example.com/a(1).png'
    );
  });
});
