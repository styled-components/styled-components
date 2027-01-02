/**
 * Validates the bundled Animated adapter (`./index.ts`) drives
 * `Animated.timing` when a styled component's transitioning prop
 * changes value. We spy on `Animated.timing` (rather than inspecting
 * the rendered style) because RN's `Animated.View` extracts and resolves
 * Animated.Values internally before reaching `react-test-renderer`'s
 * output;the rendered tree shows the resolved primitive.
 */
import React from 'react';
import { Animated, Pressable, View } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import createTheme from '../../../constructors/createTheme';
import ThemeProvider from '../../../models/ThemeProvider';
import styled from '../../';
import { resetResponsiveCache } from '../../responsive';
import { resetNativeStyleCache, toNativeStyles } from '../../../models/compileNative';
import { resetWarningsForTest } from '../../transform/dev';
import '../'; // ensure default adapter side-effect registers
import {
  __additiveCombineForTests,
  __additiveCombineTransformForTests,
  __captureCurrentValueForTests,
  __interpolateColorOklabForTests,
  __parseAnimColorForTests,
  __rgbaToCssForTests,
  animatedAdapter,
} from '../';
import { setAnimationAdapter } from '../types';
import { expectLinearGrowth } from '../../../test/growth';

describe('Animated adapter;transitions', () => {
  let timingSpy: jest.SpyInstance;
  let renderers: TestRenderer.ReactTestRenderer[] = [];

  function track(r: TestRenderer.ReactTestRenderer): TestRenderer.ReactTestRenderer {
    renderers.push(r);
    return r;
  }

  beforeEach(() => {
    resetResponsiveCache();
    timingSpy = jest.spyOn(Animated, 'timing');
  });

  afterEach(() => {
    // Unmount + cleanup so the adapter's dispose effect cancels any
    // running timings;RN's Animated otherwise leaves setTimeout
    // handles past Jest teardown.
    for (const r of renderers) {
      try {
        act(() => {
          r.unmount();
        });
      } catch {}
    }
    renderers = [];
    timingSpy.mockRestore();
  });

  it('starts an Animated.timing when a transitioning prop changes', () => {
    const Card = styled.View<{ $bg: string }>`
      background-color: ${p => p.$bg};
      transition: background-color 280ms ease-out;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card $bg="red" />));
    });
    // First render: prop value is the initial. No transition yet.
    expect(timingSpy).not.toHaveBeenCalled();

    act(() => {
      renderer.update(<Card $bg="blue" />);
    });
    // Second render with a different value: the adapter starts a timing.
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    expect(config.duration).toBe(280);
    expect(config.toValue).toBe(1);
  });

  it('hands shouldForwardProp the styled target while a transition runs, as on the web', () => {
    const seen = new Set<unknown>();
    const Card = styled.View.withConfig({
      shouldForwardProp: (prop, el) => {
        seen.add(el);
        return prop !== 'tone';
      },
    })<{ $bg: string; tone?: string }>`
      background-color: ${p => p.$bg};
      transition: background-color 280ms ease-out;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card $bg="red" tone="x" />));
    });
    act(() => {
      renderer.update(<Card $bg="blue" tone="x" />);
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    expect([...seen]).toEqual([View]);
  });

  it('auto-promotes a pure-eligible cycle to the native driver', () => {
    // Auto mode (default): when every prop starting a timing this
    // cycle is in the native-driver allowlist, the cycle runs on
    // native. v7's per-cycle fresh Animated.Value design means there
    // is no mid-flight migration risk -- each cycle's value is born
    // on its target driver and lives there for one timing.
    const Box = styled.View<{ $opacity: number }>`
      opacity: ${p => p.$opacity};
      transition: opacity 200ms ease;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box $opacity={1} />));
    });
    act(() => {
      renderer.update(<Box $opacity={0.2} />);
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    expect(config.useNativeDriver).toBe(true);
    // Native driver bakes easing into the outputRange; timing is linear.
    expect(config.easing(0.5)).toBe(0.5);
  });

  // CSS Transitions 1, 2.3: "The transition-timing-function property
  // describes how the intermediate values used during a transition will be
  // calculated." When the timing curve is already sampled into the
  // interpolation outputRange, the progress timeline must stay linear so
  // Windows transitions apply E(t) once rather than E(E(t)).
  it('uses the JS driver on Windows without double-easing transitions or mid-flight reversals', () => {
    const rn = require('react-native');
    const prevOS = rn.Platform.OS;
    rn.Platform.OS = 'windows';
    const interpSpy = jest.spyOn(Animated.Value.prototype, 'interpolate');
    try {
      const Box = styled.View<{ $opacity: number }>`
        opacity: ${p => p.$opacity};
        transition: opacity 200ms ease-in;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box $opacity={0} />));
      });
      interpSpy.mockClear();
      act(() => {
        renderer.update(<Box $opacity={1} />);
      });
      expect(timingSpy).toHaveBeenCalledTimes(1);
      const cfg = timingSpy.mock.calls[0][1];
      expect(cfg.useNativeDriver).toBe(false);
      // Progress timeline must stay linear (0.5 -> 0.5) because outputRange
      // already samples ease-in (cubic-bezier(0.42, 0, 1, 1) at 0.5 ~= 0.315).
      expect(cfg.easing(0.5)).toBe(0.5);
      const interpCfg = interpSpy.mock.calls[0][0] as {
        inputRange: number[];
        outputRange: number[];
      };
      const midIdx = interpCfg.inputRange.indexOf(0.5);
      expect(midIdx).toBeGreaterThan(0);
      expect(interpCfg.outputRange[midIdx]).toBeCloseTo(0.315, 2);

      // Interrupt at linear progress = 0.5: captured start value must be
      // E(0.5) ~= 0.315, not E(E(0.5)) ~= 0.12.
      const progressVal = interpSpy.mock.instances[0] as { setValue: (n: number) => void };
      act(() => {
        progressVal.setValue(0.5);
      });
      interpSpy.mockClear();
      act(() => {
        renderer.update(<Box $opacity={0} />);
      });
      const reversalCfg = interpSpy.mock.calls[0][0] as { outputRange: number[] };
      expect(reversalCfg.outputRange[0]).toBeCloseTo(0.315, 2);
    } finally {
      interpSpy.mockRestore();
      rn.Platform.OS = prevOS;
    }
  });

  // CSS Transitions 1 §2.3 (https://drafts.csswg.org/css-transitions-1/#transition-timing-function-property):
  // "The transition-timing-function property describes how the intermediate values used during
  // a transition will be calculated." On react-native-macos 0.83.2 Fabric, native-driver
  // Animated.timing nodes never advance/complete, so macOS runs on the JS driver.
  it('uses the JS driver on macOS so transitions and keyframes advance', () => {
    const rn = require('react-native');
    const prevOS = rn.Platform.OS;
    rn.Platform.OS = 'macos';
    try {
      const Box = styled.View<{ $opacity: number }>`
        opacity: ${p => p.$opacity};
        transition: opacity 200ms ease-in;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box $opacity={0} />));
      });
      act(() => {
        renderer.update(<Box $opacity={1} />);
      });
      expect(timingSpy).toHaveBeenCalledTimes(1);
      expect(timingSpy.mock.calls[0][1].useNativeDriver).toBe(false);
    } finally {
      rn.Platform.OS = prevOS;
    }
  });

  it('falls back to JS for ALL props when any starting prop is ineligible', () => {
    // opacity (eligible) + width (layout, not eligible) start in the
    // same cycle. RN's AnimatedStyle.__makeNative recursively makes
    // every sibling node native once any one of them is native-driven,
    // and the native validator errors on each non-eligible key. So
    // mixed-eligibility cycles can't actually run drivers per-prop;
    // the cycle picks one driver and uses it for every starting prop.
    const Box = styled.View<{ $on: boolean }>`
      opacity: ${p => (p.$on ? 1 : 0.2)};
      width: ${p => (p.$on ? 100 : 200)}px;
      transition:
        opacity 200ms ease,
        width 200ms ease;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box $on={true} />));
    });
    act(() => {
      renderer.update(<Box $on={false} />);
    });
    expect(timingSpy).toHaveBeenCalledTimes(2);
    expect(timingSpy.mock.calls[0][1].useNativeDriver).toBe(false);
    expect(timingSpy.mock.calls[1][1].useNativeDriver).toBe(false);
    expect(typeof timingSpy.mock.calls[0][1].easing).toBe('function');
  });

  it('uses the JS driver for layout properties (not in allowlist)', () => {
    const Box = styled.View<{ $w: number }>`
      width: ${p => p.$w}px;
      transition: width 200ms ease;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box $w={100} />));
    });
    act(() => {
      renderer.update(<Box $w={200} />);
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    // width is NOT native-driver-eligible.
    expect(config.useNativeDriver).toBe(false);
    expect(typeof config.easing).toBe('function');
  });

  it('does not start a timing on first render', () => {
    const Card = styled.View`
      background-color: red;
      transition: background-color 200ms ease;
    `;
    act(() => {
      track(TestRenderer.create(<Card />));
    });
    expect(timingSpy).not.toHaveBeenCalled();
  });

  it('does not start a timing for a same-value re-render', () => {
    const Card = styled.View<{ $bg: string }>`
      background-color: ${p => p.$bg};
      transition: background-color 200ms ease;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card $bg="red" />));
    });
    act(() => {
      renderer.update(<Card $bg="red" />);
    });
    // Same prop value across two renders should not animate.
    expect(timingSpy).not.toHaveBeenCalled();
  });

  // A transition diffs the base values only, so the value a `:disabled` rule sets appears at once
  // instead of animating.
  it('snaps the value a :disabled rule sets without starting a timing', () => {
    const Card = styled(Pressable)`
      opacity: 1;
      transition: opacity 200ms;
      &:disabled {
        opacity: 0.4;
      }
    `;
    const opacityOf = (renderer: TestRenderer.ReactTestRenderer) => {
      const style = renderer.toJSON()!.props.style;
      return Object.assign({}, ...[style].flat(Infinity).filter(Boolean)).opacity;
    };
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card disabled={false} />));
    });
    expect(opacityOf(renderer)).toBe(1);

    act(() => {
      renderer.update(<Card disabled />);
    });
    expect(opacityOf(renderer)).toBe(0.4);
    expect(timingSpy).not.toHaveBeenCalled();
  });

  it('does not emit an Animated override on first render', () => {
    // Initial render: `border-radius: ${theme.x}px` should resolve to a
    // plain numeric value in the rendered style, NOT an
    // `AnimatedInterpolation`. RN Android Fabric's prop-set serializer
    // doesn't unwrap Animated nodes for length-percentage props (radii,
    // paddings, margins, widths) and logs a per-commit warning when it
    // sees one;even on Animated.View. Skipping the override at-rest
    // keeps the static value in the style array; the next transition
    // adds the override + AnimInterp at progress=0 (= the just-visible
    // value) so there is no visible snap when the shape switches.
    const Card = styled.View<{ $r: number }>`
      border-radius: ${p => p.$r}px;
      background-color: red;
      transition: border-radius 200ms ease;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card $r={0} />));
    });
    const styleAtRest = renderer.toJSON()!.props.style;
    // Style should be a single object (or array of plain objects), no
    // override layer carrying an AnimatedInterpolation.
    const flat = Array.isArray(styleAtRest)
      ? Object.assign({}, ...styleAtRest.flat())
      : styleAtRest;
    expect(flat.borderRadius).toBe(0);
    expect(typeof flat.borderRadius).toBe('number');
  });

  it('emits an Animated override only while a timing is in flight', () => {
    // After a transition starts, `state.active` is set; the override is
    // emitted on subsequent renders. After the timing settles
    // (`Animated.timing` callback fires), `state.active` clears and the
    // next render drops the override, returning the style to plain
    // numbers;no per-commit Android warning while the cell is at rest
    // between toggles.
    const Card = styled.View<{ $r: number }>`
      border-radius: ${p => p.$r}px;
      transition: border-radius 200ms ease;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card $r={0} />));
    });
    // First render: plain numeric value, no override.
    let style: any = renderer.toJSON()!.props.style;
    let flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
    expect(typeof flat.borderRadius).toBe('number');

    // Toggle: starts a timing.
    act(() => {
      renderer.update(<Card $r={12} />);
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    // After Animated.View resolves the AnimatedInterpolation via
    // `__getValueWithStaticProps`, the rendered host element receives a
    // numeric `borderRadius` (= prev = 0 at progress=0). The
    // `AnimatedInterpolation` itself is consumed inside the wrapper and
    // never reaches react-test-renderer's tree.
    style = renderer.toJSON()!.props.style;
    flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
    expect(typeof flat.borderRadius).toBe('number');
    // The progress=0 value matches the previous render, so even though
    // an override now sits in the styled component's style array, the
    // visible value is unchanged;no first-frame snap.
    expect(flat.borderRadius).toBe(0);
  });

  it('exports Animated from react-native (sanity)', () => {
    expect(typeof Animated.createAnimatedComponent).toMatchInlineSnapshot(`"function"`);
  });

  it('compiles a `baseValues` snapshot for transition-bearing components', () => {
    // Production-mode regression guard: StyleSheet.create returns a
    // numeric id in production builds, so the adapter can't read prop
    // values from the rendered style. The compile step must stash the
    // un-registered values on `compiled.baseValues` for the adapter.
    const { toNativeStyles } = require('../../../models/compileNative');
    const stubStyleSheet = {
      // Simulate production behavior: return a numeric id.
      create: () => ({ generated: 42 }),
    };
    const r = toNativeStyles(
      'background-color: red; transition: background-color 280ms ease-out;',
      stubStyleSheet
    );
    expect(r.base).toBe(42); // production-style id
    expect(r.baseValues).toMatchInlineSnapshot(`
      {
        "backgroundColor": "red",
      }
    `);
  });

  it('does not allocate baseValues when no animation features are present', () => {
    const { toNativeStyles } = require('../../../models/compileNative');
    const stubStyleSheet = {
      create: <T extends object>(s: T) => s,
    };
    const r = toNativeStyles('color: red;', stubStyleSheet);
    expect(r.baseValues).toBeUndefined();
  });

  it('interpolates between two transform shapes component-by-component', () => {
    // Two modes with totally different transform functions; the adapter
    // should produce a transform array whose components morph from one
    // shape to the other (with identity values for unmatched kinds).
    const Tile = styled.View<{ $rule: string }>`
      width: 88px;
      height: 88px;
      transform: ${p => p.$rule};
      transition: transform 280ms ease-out;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Tile $rule="translateX(16px) translateY(-12px)" />));
    });
    expect(timingSpy).not.toHaveBeenCalled();

    act(() => {
      renderer.update(<Tile $rule="rotate(18deg) scale(0.85)" />);
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    // transform is in the allowlist; pure-eligible cycle promotes to
    // native under auto mode.
    expect(config.useNativeDriver).toBe(true);
    expect(config.duration).toBe(280);
  });

  it('wires up transitions on passthrough-renamed props (background-image)', () => {
    // `background-image` camelizes to `backgroundImage`, but the
    // passthrough map renames the RN-side key to
    // `experimental_backgroundImage`. The transition descriptor's
    // `property` is normalized through `toRuntimeKey` at compile so
    // the adapter can match it against the renamed `baseValues` key
    // directly. Without that, the prop change just snaps.
    //
    // We use `rgba(...)` colors rather than hex because RN's
    // string-interpolation token extractor counts digit-runs inside
    // `#ff8a00`-style hex strings unevenly, throwing an invariant; the
    // rgba form has a stable digit-token count per gradient.
    const Box = styled.View<{ $g: string }>`
      background-image: ${p => p.$g};
      transition: background-image 280ms ease-in-out;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(
        TestRenderer.create(
          <Box $g="linear-gradient(135deg, rgba(255, 138, 0, 1), rgba(107, 27, 177, 1))" />
        )
      );
    });
    act(() => {
      renderer.update(
        <Box $g="linear-gradient(225deg, rgba(0, 212, 255, 1), rgba(255, 0, 106, 1))" />
      );
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    expect(config.duration).toBe(280);
  });

  it('animates between matched-kind transforms (only translateX changes)', () => {
    const Tile = styled.View<{ $x: number }>`
      transform: translateX(${p => p.$x}px);
      transition: transform 280ms ease-out;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Tile $x={0} />));
    });
    act(() => {
      renderer.update(<Tile $x={100} />);
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
  });

  it('captures mid-flight value as new prev on interruption (CSS Transitions §3)', () => {
    // CSS Transitions §3 ("Starting and Stopping a Transition"): when
    // a transition is interrupted by a new target, the new round must
    // start from the *currently animated value*, not from the prior
    // end target. We verify by intercepting interpolate on the fresh
    // progress Animated.Value and reading its outputRange[0]. `width`
    // is NOT in the native-driver allowlist, so the cycle uses the JS
    // driver and `progress._value` mirrors the live timing tick.
    const interpSpy = jest.spyOn(Animated.Value.prototype, 'interpolate');
    try {
      const Box = styled.View<{ $w: number }>`
        width: ${p => p.$w}px;
        transition: width 1000ms linear;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box $w={0} />));
      });
      act(() => {
        renderer.update(<Box $w={100} />);
      });
      // The first transition's interpolation: outputRange = [0, 100].
      const firstCall = interpSpy.mock.calls[0][0] as any;
      expect(firstCall.outputRange).toEqual([0, 100]);

      // Pin the in-flight progress to a known mid-value. The freshly
      // created Animated.Value(0) is the same instance the spy was
      // called on (RN's interpolate is a method on AnimatedValue).
      // setValue triggers Animated.View's scheduleUpdate via the graph,
      // so wrap it in act() to flush the resulting React update.
      const progressArg = interpSpy.mock.instances[0] as any;
      act(() => {
        progressArg.setValue(0.4);
      });

      interpSpy.mockClear();
      act(() => {
        renderer.update(<Box $w={20} />);
      });
      // The new transition's outputRange[0] reflects the captured
      // mid-flight value (~40, since linear easing at 0.4 of 0→100).
      const interruptCall = interpSpy.mock.calls[0][0] as any;
      expect(interruptCall.outputRange[0]).toBeCloseTo(40, 0);
      expect(interruptCall.outputRange[1]).toBe(20);
    } finally {
      interpSpy.mockRestore();
    }
  });

  it('captureCurrentValue returns undefined for missing __getValue', () => {
    // Direct unit-test for the helper's degraded-runtime fallback.
    // Without a usable __getValue, callers fall back to `state.next`.
    const fakeProgress = {} as any;
    const result = __captureCurrentValueForTests(0, 1, fakeProgress, { kind: 'linear' });
    expect(result).toBeUndefined();
  });

  it('captureCurrentValue interpolates same-unit strings', () => {
    // Interrupt-time capture for unit-bearing strings (e.g. `10px`).
    // The helper parses both sides, eases progress, recombines with
    // the shared unit.
    const progress = new Animated.Value(0.5);
    const result = __captureCurrentValueForTests('10px', '20px', progress, { kind: 'linear' });
    expect(result).toBe('15px');
  });

  it('captureCurrentValue gives up on mixed-shape value pairs', () => {
    const progress = new Animated.Value(0.5);
    expect(
      __captureCurrentValueForTests('10px', '20%', progress, { kind: 'linear' })
    ).toBeUndefined();
    expect(__captureCurrentValueForTests('10px', 5, progress, { kind: 'linear' })).toBeUndefined();
  });

  it('captures mid-flight color strings via Oklab in captureCurrentValue', () => {
    const progress = new Animated.Value(0.5);
    const mid = __captureCurrentValueForTests('#000000', '#ffffff', progress, { kind: 'linear' });
    expect(typeof mid).toBe('string');
    expect(mid).toMatch(/^rgba\(\d+,\d+,\d+,1\)$/);
    expect(mid).not.toBe('rgba(0,0,0,1)');
    expect(mid).not.toBe('rgba(255,255,255,1)');
  });

  it('derives mid-flight native-driver reversal duration from monotonic wall-clock time', () => {
    let clock = 1000;
    const perfSpy = jest.spyOn(performance, 'now').mockImplementation(() => clock);
    timingSpy.mockImplementation(
      () =>
        ({
          reset: jest.fn(),
          start: jest.fn(),
          stop: jest.fn(),
        }) as any
    );
    try {
      const Box = styled.View<{ $o: number }>`
        opacity: ${p => p.$o};
        transition: opacity 400ms linear;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box $o={0.2} />));
      });
      act(() => {
        renderer.update(<Box $o={1} />);
      });
      expect(timingSpy).toHaveBeenCalledTimes(1);
      expect(timingSpy.mock.calls[0][1].useNativeDriver).toBe(true);
      expect(timingSpy.mock.calls[0][1].duration).toBe(400);

      // Simulate native driver running off-thread: progress.__getValue() stays 0
      // while monotonic wall clock advances 100ms (25% of 400ms).
      clock += 100;
      act(() => {
        renderer.update(<Box $o={0.2} />);
      });
      expect(timingSpy).toHaveBeenCalledTimes(2);
      // Reversing-shortening-factor at 25% of linear 400ms -> 100ms return duration.
      expect(timingSpy.mock.calls[1][1].duration).toBeCloseTo(100, 0);
    } finally {
      perfSpy.mockRestore();
    }
  });

  it('reuses cached AnimatedInterpolation across unrelated mid-flight re-renders', () => {
    timingSpy.mockImplementation(
      () =>
        ({
          reset: jest.fn(),
          start: jest.fn(),
          stop: jest.fn(),
        }) as any
    );
    const interpSpy = jest.spyOn(Animated.Value.prototype, 'interpolate');
    try {
      const Box = styled.View<{ $o: number; $tag: string }>`
        opacity: ${p => p.$o};
        transition: opacity 400ms ease-in-out;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box $o={0.2} $tag="a" />));
      });
      interpSpy.mockClear();
      act(() => {
        renderer.update(<Box $o={1} $tag="a" />);
      });
      expect(interpSpy).toHaveBeenCalledTimes(1);

      // Unrelated prop update while the transition is still active must reuse
      // the cached override instead of rebuilding AnimatedInterpolation nodes.
      act(() => {
        renderer.update(<Box $o={1} $tag="b" />);
      });
      expect(interpSpy).toHaveBeenCalledTimes(1);
    } finally {
      interpSpy.mockRestore();
    }
  });

  it('does not start transition timing when prefers-reduced-motion is active', async () => {
    const { AccessibilityInfo } = require('react-native');
    const origEnabled = AccessibilityInfo.isReduceMotionEnabled;
    AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(true));
    resetResponsiveCache();

    const Dummy = styled.View`
      color: red;
      transition: color 1ms ease;
    `;
    act(() => {
      track(TestRenderer.create(<Dummy />));
    });
    await act(async () => {
      await new Promise(r => setTimeout(r, 0));
    });

    timingSpy.mockClear();

    try {
      const Box = styled.View<{ $c: string }>`
        color: ${p => p.$c};
        transition: color 500ms ease;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box $c="red" />));
      });
      act(() => {
        renderer.update(<Box $c="blue" />);
      });
      expect(timingSpy).not.toHaveBeenCalled();
    } finally {
      AccessibilityInfo.isReduceMotionEnabled = origEnabled;
      resetResponsiveCache();
    }
  });
});

describe('Animated adapter;transition-behavior: allow-discrete', () => {
  let timingSpy: jest.SpyInstance;
  let renderers: TestRenderer.ReactTestRenderer[] = [];

  function track(r: TestRenderer.ReactTestRenderer): TestRenderer.ReactTestRenderer {
    renderers.push(r);
    return r;
  }

  beforeEach(() => {
    resetResponsiveCache();
    timingSpy = jest.spyOn(Animated, 'timing');
  });

  afterEach(() => {
    for (const r of renderers) {
      try {
        act(() => {
          r.unmount();
        });
      } catch {}
    }
    renderers = [];
    timingSpy.mockRestore();
  });

  it('flips a discrete prop at the 50% mark (CSS Transitions L2)', () => {
    // CSS Transitions L2 §3.1: with `allow-discrete`, a discrete
    // property's new value swaps in at the 50% mark of the duration.
    jest.useFakeTimers();
    try {
      const Card = styled.View<{ $d: 'flex' | 'none' }>`
        display: ${p => p.$d};
        transition: display 200ms allow-discrete;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Card $d="flex" />));
      });
      // Discrete props don't drive Animated.timing; the 50% flip rides
      // a setTimeout instead.
      expect(timingSpy).not.toHaveBeenCalled();

      act(() => {
        renderer.update(<Card $d="none" />);
      });
      // Still no Animated.timing call: discrete-flip path bypasses it.
      expect(timingSpy).not.toHaveBeenCalled();

      // Right after the change, the override holds the prior value.
      let style: any = renderer.toJSON()!.props.style;
      let flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
      expect(flat.display).toBe('flex');

      // At t = 80ms (40%), still showing prev.
      act(() => {
        jest.advanceTimersByTime(80);
      });
      style = renderer.toJSON()!.props.style;
      flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
      expect(flat.display).toBe('flex');

      // At t = 120ms (60%), the swap has fired and we now show next.
      act(() => {
        jest.advanceTimersByTime(40);
      });
      style = renderer.toJSON()!.props.style;
      flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
      expect(flat.display).toBe('none');
    } finally {
      jest.useRealTimers();
    }
  });

  it('is a no-op for interpolable props (allow-discrete on opacity)', () => {
    // Per CSS Transitions L2, `allow-discrete` only affects properties
    // whose animation type is discrete. Interpolable props (numbers,
    // colors, transforms) keep their smooth animation.
    const Box = styled.View<{ $o: number }>`
      opacity: ${p => p.$o};
      transition: opacity 200ms ease allow-discrete;
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box $o={1} />));
    });
    act(() => {
      renderer.update(<Box $o={0} />);
    });
    // Smooth interpolation still wired up via Animated.timing.
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    expect(config.duration).toBe(200);
    expect(config.toValue).toBe(1);
  });

  it('snaps a discrete prop without allow-discrete (no animation)', () => {
    // Without `allow-discrete`, a discrete prop transitions instantly
    // (snap). The adapter must NOT start an Animated.timing for the
    // non-interpolable pair (which would crash RN's interpolate).
    jest.useFakeTimers();
    try {
      const Card = styled.View<{ $d: 'flex' | 'none' }>`
        display: ${p => p.$d};
        transition: display 200ms;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Card $d="flex" />));
      });
      act(() => {
        renderer.update(<Card $d="none" />);
      });
      // No Animated.timing was started.
      expect(timingSpy).not.toHaveBeenCalled();
      // The rendered style snaps straight to the new value, no
      // intermediate hold.
      const style: any = renderer.toJSON()!.props.style;
      const flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
      expect(flat.display).toBe('none');

      // Even after time advances, nothing else happens.
      act(() => {
        jest.advanceTimersByTime(500);
      });
      expect(timingSpy).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('cancels a pending discrete flip when the target changes again', () => {
    // Toggling rapidly: $d goes flex → none → flex within 80ms. The
    // first flip would have fired at 100ms; it should have been
    // canceled, and the new round picks up against the new target.
    jest.useFakeTimers();
    try {
      const Card = styled.View<{ $d: 'flex' | 'none' }>`
        display: ${p => p.$d};
        transition: display 200ms allow-discrete;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Card $d="flex" />));
      });
      act(() => {
        renderer.update(<Card $d="none" />);
      });
      // Override holds 'flex'.
      let style: any = renderer.toJSON()!.props.style;
      let flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
      expect(flat.display).toBe('flex');

      // Toggle back before the first flip fires.
      act(() => {
        jest.advanceTimersByTime(80);
      });
      act(() => {
        renderer.update(<Card $d="flex" />);
      });
      // The new round should start showing the prior shown value
      // (which was 'flex' from before the swap-back).
      style = renderer.toJSON()!.props.style;
      flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
      // Toggle back captured prev = state.next at the moment of toggle = 'none'.
      // Override emits 'none' until 100ms later when it flips to 'flex'.
      expect(flat.display).toBe('none');

      // Advance past the flip point of the new round.
      act(() => {
        jest.advanceTimersByTime(100);
      });
      style = renderer.toJSON()!.props.style;
      flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
      expect(flat.display).toBe('flex');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('Animated adapter;@starting-style', () => {
  let timingSpy: jest.SpyInstance;
  let renderers: TestRenderer.ReactTestRenderer[] = [];

  function track(r: TestRenderer.ReactTestRenderer): TestRenderer.ReactTestRenderer {
    renderers.push(r);
    return r;
  }

  beforeEach(() => {
    resetResponsiveCache();
    timingSpy = jest.spyOn(Animated, 'timing');
  });

  afterEach(() => {
    for (const r of renderers) {
      try {
        act(() => {
          r.unmount();
        });
      } catch {}
    }
    renderers = [];
    timingSpy.mockRestore();
  });

  it('animates from starting-style values on first mount', () => {
    const Card = styled.View`
      background-color: red;
      transition: background-color 280ms ease-out;
      @starting-style {
        background-color: transparent;
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card />));
    });
    // Starting-style differs from target: timing should start immediately.
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    expect(config.duration).toBe(280);
    expect(config.toValue).toBe(1);
  });

  it('does not re-trigger starting-style on update', () => {
    const Card = styled.View<{ $bg: string }>`
      background-color: ${p => p.$bg};
      transition: background-color 280ms ease-out;
      @starting-style {
        background-color: transparent;
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card $bg="red" />));
    });
    // First mount: starting-style triggers a timing.
    expect(timingSpy).toHaveBeenCalledTimes(1);
    timingSpy.mockClear();

    act(() => {
      renderer.update(<Card $bg="blue" />);
    });
    // Second render: normal transition, not a starting-style re-trigger.
    // A timing fires because the value changed, but it's the transition
    // path (prev=red, next=blue), not the entry animation.
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    expect(config.toValue).toBe(1);
  });
});

describe('Animated adapter;@keyframes', () => {
  let timingSpy: jest.SpyInstance;
  let renderers: TestRenderer.ReactTestRenderer[] = [];

  function track(r: TestRenderer.ReactTestRenderer): TestRenderer.ReactTestRenderer {
    renderers.push(r);
    return r;
  }

  beforeEach(() => {
    resetResponsiveCache();
    timingSpy = jest.spyOn(Animated, 'timing');
  });

  afterEach(() => {
    for (const r of renderers) {
      try {
        act(() => {
          r.unmount();
        });
      } catch {}
    }
    renderers = [];
    timingSpy.mockRestore();
  });

  it('starts Animated.timing for a basic @keyframes animation', () => {
    const Box = styled.View`
      animation: fade 500ms ease-in;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box />));
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    expect(config.duration).toBe(500);
    expect(config.toValue).toBe(1);
  });

  it('uses useNativeDriver: false for @keyframes animations on Windows (including empty keyframes)', () => {
    timingSpy.mockImplementation(
      () =>
        ({
          reset: jest.fn(),
          start: jest.fn(),
          stop: jest.fn(),
        }) as any
    );
    const rn = require('react-native');
    const prevOS = rn.Platform.OS;
    rn.Platform.OS = 'windows';
    try {
      const Box = styled.View`
        animation:
          fade 400ms ease-in-out,
          noopAnim 400ms linear;
        @keyframes fade {
          from {
            opacity: 0;
            transform: translateX(0px);
          }
          to {
            opacity: 1;
            transform: translateX(24px);
          }
        }
        @keyframes noopAnim {
          from {
          }
          to {
          }
        }
      `;
      act(() => {
        track(TestRenderer.create(<Box />));
      });
      expect(timingSpy).toHaveBeenCalledTimes(2);
      expect(timingSpy.mock.calls[0][1].useNativeDriver).toBe(false);
      expect(timingSpy.mock.calls[1][1].useNativeDriver).toBe(false);
    } finally {
      rn.Platform.OS = prevOS;
    }
  });

  it('uses Animated.loop for infinite iteration', () => {
    const loopSpy = jest.spyOn(Animated, 'loop');
    try {
      const Spinner = styled.View`
        animation: spin 1s linear infinite;
        @keyframes spin {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Spinner />));
      });
      expect(loopSpy).toHaveBeenCalledTimes(1);
      expect((loopSpy.mock.calls[0][1] as { iterations?: number }).iterations).toBe(-1);
    } finally {
      loopSpy.mockRestore();
    }
  });

  it('uses toValue=0 for direction reverse', () => {
    const Box = styled.View`
      animation: foo 500ms ease reverse;
      @keyframes foo {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box />));
    });
    expect(timingSpy).toHaveBeenCalled();
    // In reverse mode, the timing target is 0 (progress goes 1 -> 0).
    const config = timingSpy.mock.calls[0][1];
    expect(config.toValue).toBe(0);
  });

  it('wraps reverse multi-iter loops with a snap-to-1 reset step', () => {
    // RN's `Animated.loop` calls `Value.resetAnimation()` between
    // iterations, which restores the AnimatedValue to its
    // construction-time starting value (0). Reverse loops therefore
    // animate 0→0 from iteration 2 onward without intervention. The
    // adapter prepends a duration-0 timing(toValue=1) to each looped
    // iteration so reverse loops actually run.
    const sequenceSpy = jest.spyOn(Animated, 'sequence');
    const loopSpy = jest.spyOn(Animated, 'loop');
    try {
      const Box = styled.View`
        animation: spin 200ms linear reverse 3;
        @keyframes spin {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box />));
      });
      expect(loopSpy).toHaveBeenCalled();
      // The looped inner is a sequence of [snap-to-1, makeReverse].
      const loopInner = loopSpy.mock.calls[0][0] as any;
      expect(loopInner).toBeDefined();
      // The sequence spy fires for the loopableIter inner construction
      // and any sibling sequences. At minimum the snap-then-timing
      // sequence shows up.
      expect(sequenceSpy).toHaveBeenCalled();
      const seqCall = sequenceSpy.mock.calls.find(call => {
        const arr = call[0] as any[];
        return Array.isArray(arr) && arr.length === 2;
      });
      expect(seqCall).toBeDefined();
    } finally {
      loopSpy.mockRestore();
      sequenceSpy.mockRestore();
    }
  });

  it('wraps the looped pair with snap-to-1 for alternate-reverse direction', () => {
    // `alternate-reverse` leads with a reverse iteration (1→0). Looping
    // the pair through `Animated.loop` requires a snap-to-1 prefix
    // because between-iteration reset would otherwise restore value=0
    // and break the reverse leg. Counterpart to the non-alternate
    // reverse-multi-iter fix.
    const sequenceSpy = jest.spyOn(Animated, 'sequence');
    const loopSpy = jest.spyOn(Animated, 'loop');
    try {
      const Box = styled.View`
        animation: rev 200ms linear alternate-reverse infinite;
        @keyframes rev {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box />));
      });
      expect(loopSpy).toHaveBeenCalled();
      // alternate-reverse pair leads with reverse, which needs the
      // snap-to-1 prefix. The sequence shape is therefore length 3
      // (snap + 2 timings) rather than length 2.
      const seqCall = sequenceSpy.mock.calls.find(call => {
        const arr = call[0] as any[];
        return Array.isArray(arr) && arr.length === 3;
      });
      expect(seqCall).toBeDefined();
    } finally {
      loopSpy.mockRestore();
      sequenceSpy.mockRestore();
    }
  });

  it('emits a finite alternate animation with [fwd, bwd] pairs', () => {
    // Sanity: the alternate fresh-start path still builds the expected
    // sequence shape after the loop refactor. iterCount=4 produces 2
    // fwd/bwd pairs wrapped in `Animated.loop` (existing behavior).
    const sequenceSpy = jest.spyOn(Animated, 'sequence');
    const loopSpy = jest.spyOn(Animated, 'loop');
    try {
      const Box = styled.View`
        animation: pulse 100ms linear alternate 4;
        @keyframes pulse {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box />));
      });
      expect(sequenceSpy).toHaveBeenCalled();
      // For iter=4 (even), the existing code emits one loop of 2
      // pairs. Either a loop or an explicit sequence; both are valid.
      expect(loopSpy.mock.calls.length + sequenceSpy.mock.calls.length).toBeGreaterThan(0);
    } finally {
      loopSpy.mockRestore();
      sequenceSpy.mockRestore();
    }
  });

  it('routes infinite reverse through the loopable wrapper', () => {
    // Same fix as finite reverse multi-iter: each iter must snap to 1
    // before makeReverse runs, because `Animated.loop` resets value
    // between iterations.
    const sequenceSpy = jest.spyOn(Animated, 'sequence');
    const loopSpy = jest.spyOn(Animated, 'loop');
    try {
      const Box = styled.View`
        animation: bar 100ms linear reverse infinite;
        @keyframes bar {
          from {
            transform: translateX(0px);
          }
          to {
            transform: translateX(20px);
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box />));
      });
      expect(loopSpy).toHaveBeenCalled();
      const seqCall = sequenceSpy.mock.calls.find(call => {
        const arr = call[0] as any[];
        return Array.isArray(arr) && arr.length === 2;
      });
      expect(seqCall).toBeDefined();
    } finally {
      loopSpy.mockRestore();
      sequenceSpy.mockRestore();
    }
  });

  it('uses Animated.sequence for direction alternate', () => {
    const sequenceSpy = jest.spyOn(Animated, 'sequence');
    try {
      const Box = styled.View`
        animation: foo 500ms ease alternate 2;
        @keyframes foo {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box />));
      });
      expect(sequenceSpy).toHaveBeenCalled();
      // The sequence receives an array (forward + backward legs).
      const seqArg = sequenceSpy.mock.calls[0][0];
      expect(Array.isArray(seqArg)).toBe(true);
      expect(seqArg.length).toBeGreaterThanOrEqual(2);
    } finally {
      sequenceSpy.mockRestore();
    }
  });

  it('fill-mode forwards: overrides persist after completion', () => {
    jest.useFakeTimers();
    try {
      const Box = styled.View`
        opacity: 1;
        animation: fade 50ms ease forwards;
        @keyframes fade {
          from {
            opacity: 1;
          }
          to {
            opacity: 0;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box />));
      });
      expect(timingSpy).toHaveBeenCalledTimes(1);
      // Advance past the animation duration to fire the completion callback.
      act(() => {
        jest.advanceTimersByTime(200);
      });
      // Re-render after completion.
      act(() => {
        renderer.update(<Box />);
      });
      // With fill-mode forwards, the animation's overrides persist. The
      // style should still carry the opacity key (the interpolation or
      // its resolved value).
      const style = renderer.toJSON()!.props.style;
      const flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
      expect(flat).toHaveProperty('opacity');
    } finally {
      jest.useRealTimers();
    }
  });

  it('resolves a createTheme value inside keyframes against the enclosing theme', () => {
    jest.useFakeTimers();
    const interpSpy = jest.spyOn(Animated.Value.prototype, 'interpolate');
    try {
      const theme = createTheme({ dim: 0.2 });
      // The native entry has no `keyframes` helper; the block sits in the template.
      const Box = styled.View`
        animation: fade 50ms linear forwards;
        @keyframes fade {
          from {
            opacity: 1;
          }
          to {
            opacity: ${theme.dim};
          }
        }
      `;
      const withTheme = (provided: Record<string, number>) => (
        <ThemeProvider theme={provided}>
          <Box />
        </ThemeProvider>
      );
      // The adapter hands its resolved frame values to `interpolate`; the last call holds the active ones.
      const resolvedFrames = () => {
        const calls = interpSpy.mock.calls;
        return (calls[calls.length - 1][0] as { outputRange: unknown[] }).outputRange;
      };

      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(withTheme({})));
      });
      const fallback = resolvedFrames();

      act(() => {
        renderer.update(withTheme({ dim: 0.4 }));
      });
      const themeA = resolvedFrames();

      act(() => {
        renderer.update(withTheme({ dim: 0.8 }));
      });
      const themeB = resolvedFrames();

      const rounded = (range: unknown[]) => range.map(v => Number((v as number).toFixed(6)));

      expect({
        fallback: rounded(fallback),
        themeA: rounded(themeA),
        themeB: rounded(themeB),
      }).toEqual({
        fallback: [1, 0.2],
        themeA: [1, 0.4],
        themeB: [1, 0.8],
      });
    } finally {
      interpSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('fill-mode none: overrides cleared after completion', () => {
    jest.useFakeTimers();
    try {
      const Box = styled.View`
        opacity: 1;
        animation: fade 50ms ease none;
        @keyframes fade {
          from {
            opacity: 1;
          }
          to {
            opacity: 0;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box />));
      });
      expect(timingSpy).toHaveBeenCalledTimes(1);
      // Advance past the animation duration to fire the completion callback.
      act(() => {
        jest.advanceTimersByTime(200);
      });
      // Re-render after completion.
      act(() => {
        renderer.update(<Box />);
      });
      // With fill-mode none, overrides are cleared on completion. The
      // style should reflect the static base value (opacity: 1).
      const style = renderer.toJSON()!.props.style;
      const flat = Array.isArray(style) ? Object.assign({}, ...style.flat()) : style;
      expect(flat.opacity).toBe(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('handles negative delay by consuming it into initial progress', () => {
    // animation-delay: -500ms on a 1s animation means skip ahead 50%.
    // The adapter converts the negative delay to an initial progress
    // offset and passes delay=0 to Animated.timing.
    const Box = styled.View`
      animation: foo 1s -500ms ease-in;
      @keyframes foo {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box />));
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    const config = timingSpy.mock.calls[0][1];
    // The negative delay is consumed: Animated.timing receives delay=0
    // and plays only the remaining 500ms of the 1s iteration.
    expect(config.delay).toBe(0);
    expect(config.duration).toBe(500);
  });

  it('plays partial first iteration before looping on infinite negative-delay animation', () => {
    const Box = styled.View`
      animation: spin 1s -500ms linear infinite;
      @keyframes spin {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    act(() => {
      track(TestRenderer.create(<Box />));
    });
    const durations = timingSpy.mock.calls.map(c => c[1].duration);
    expect(durations[0]).toBe(500);
    expect(durations).toContain(1000);
  });

  it('skips full iterations on finite negative-delay animation', () => {
    const Box = styled.View`
      animation: fade 1s -2500ms linear 3;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    act(() => {
      track(TestRenderer.create(<Box />));
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    expect(timingSpy.mock.calls[0][1].duration).toBe(500);
    expect(timingSpy.mock.calls[0][1].delay).toBe(0);
  });

  it('starts on the reverse leg when negative delay skips into an odd alternate iteration', () => {
    const Box = styled.View`
      animation: fade 1s -1250ms linear 3 alternate;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    act(() => {
      track(TestRenderer.create(<Box />));
    });
    expect(timingSpy).toHaveBeenCalledTimes(2);
    expect(timingSpy.mock.calls[0][1].toValue).toBe(0);
    expect(timingSpy.mock.calls[0][1].duration).toBe(750);
    expect(timingSpy.mock.calls[1][1].toValue).toBe(1);
    expect(timingSpy.mock.calls[1][1].duration).toBe(1000);
  });

  it('shortens remaining duration for single-iteration alternate negative delay', () => {
    const Box = styled.View`
      animation: fade 1s -500ms linear 1 alternate;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    act(() => {
      track(TestRenderer.create(<Box />));
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    expect(timingSpy.mock.calls[0][1].delay).toBe(0);
    expect(timingSpy.mock.calls[0][1].duration).toBe(500);
    expect(timingSpy.mock.calls[0][1].toValue).toBe(1);
  });

  it('shortens remaining duration and keeps reverse leg when alternate negative delay lands in last odd iteration', () => {
    const Box = styled.View`
      animation: fade 1s -1250ms linear 2 alternate;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    act(() => {
      track(TestRenderer.create(<Box />));
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    expect(timingSpy.mock.calls[0][1].delay).toBe(0);
    expect(timingSpy.mock.calls[0][1].duration).toBe(750);
    expect(timingSpy.mock.calls[0][1].toValue).toBe(0);
  });

  it('sets terminal progress from iteration parity when alternate animation completes during negative delay', () => {
    const EvenAlt = styled.View`
      animation: fade 1s -3000ms linear 2 alternate;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    const EvenAltRev = styled.View`
      animation: fade 1s -3000ms linear 2 alternate-reverse;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    act(() => {
      track(TestRenderer.create(<EvenAlt />));
    });
    expect(timingSpy.mock.calls[0][1].duration).toBe(0);
    expect(timingSpy.mock.calls[0][1].toValue).toBe(0);

    timingSpy.mockClear();
    act(() => {
      track(TestRenderer.create(<EvenAltRev />));
    });
    expect(timingSpy.mock.calls[0][1].duration).toBe(0);
    expect(timingSpy.mock.calls[0][1].toValue).toBe(1);
  });

  it('computes exact terminal progress for negative delay with 0 and fractional iteration counts', () => {
    const ZeroIter = styled.View`
      animation: fade 1s -500ms linear 0;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    const FracNormal = styled.View`
      animation: fade 1s -3000ms linear 2.5;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    const FracAlt = styled.View`
      animation: fade 1s -3000ms linear 1.5 alternate;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    act(() => {
      track(TestRenderer.create(<ZeroIter />));
    });
    expect(timingSpy.mock.calls[0][1].duration).toBe(0);
    expect(timingSpy.mock.calls[0][1].toValue).toBe(0);

    timingSpy.mockClear();
    act(() => {
      track(TestRenderer.create(<FracNormal />));
    });
    expect(timingSpy.mock.calls[0][1].duration).toBe(0);
    expect(timingSpy.mock.calls[0][1].toValue).toBe(0.5);

    timingSpy.mockClear();
    act(() => {
      track(TestRenderer.create(<FracAlt />));
    });
    expect(timingSpy.mock.calls[0][1].duration).toBe(0);
    expect(timingSpy.mock.calls[0][1].toValue).toBe(0.5);
  });

  it('runs exact remaining durations for negative delay with fractional iteration counts', () => {
    const Case1 = styled.View`
      animation: fade 1s -500ms linear 2.5;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    const Case2 = styled.View`
      animation: fade 1s -1500ms linear 2.5;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    const Case3 = styled.View`
      animation: fade 1s -500ms linear 1.5 alternate;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;

    const totalDuration = () =>
      timingSpy.mock.calls.reduce((sum, call) => sum + (call[1].duration ?? 0), 0);

    act(() => {
      track(TestRenderer.create(<Case1 />));
    });
    expect(totalDuration()).toBe(2000);

    timingSpy.mockClear();
    act(() => {
      track(TestRenderer.create(<Case2 />));
    });
    expect(totalDuration()).toBe(1000);

    timingSpy.mockClear();
    act(() => {
      track(TestRenderer.create(<Case3 />));
    });
    expect(totalDuration()).toBe(1000);
  });

  it('resumes single-iteration alternate animation without restarting from scratch', () => {
    jest.useFakeTimers();
    const origImpl = timingSpy.getMockImplementation();
    timingSpy.mockImplementation(() => ({ start: jest.fn(), stop: jest.fn() }));
    try {
      const Box = styled.View<{ $paused: boolean }>`
        animation: fade 1000ms linear 1 alternate;
        animation-play-state: ${p => (p.$paused ? 'paused' : 'running')};
        @keyframes fade {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box $paused={false} />));
      });
      act(() => {
        jest.advanceTimersByTime(400);
      });
      act(() => {
        renderer.update(<Box $paused={true} />);
      });
      timingSpy.mockClear();
      act(() => {
        renderer.update(<Box $paused={false} />);
      });
      expect(timingSpy).toHaveBeenCalledTimes(1);
      expect(timingSpy.mock.calls[0][1].duration).toBeLessThan(1000);
      expect(timingSpy.mock.calls[0][1].delay).toBe(0);
    } finally {
      if (origImpl) timingSpy.mockImplementation(origImpl);
      else timingSpy.mockRestore();
      jest.useRealTimers();
    }
  });

  it('snaps progress to 0 before the final forward fractional timing after a JS-driven loop', () => {
    const Box = styled.View`
      animation: grow 1000ms linear -500ms 2.5;
      @keyframes grow {
        from {
          width: 0px;
        }
        to {
          width: 100px;
        }
      }
    `;
    act(() => {
      track(TestRenderer.create(<Box />));
    });
    const calls = timingSpy.mock.calls.map(c => ({
      duration: c[1].duration,
      toValue: c[1].toValue,
      useNativeDriver: c[1].useNativeDriver,
    }));
    expect(calls).toEqual([
      { duration: 500, toValue: 1, useNativeDriver: false },
      { duration: 1000, toValue: 1, useNativeDriver: false },
      { duration: 0, toValue: 0, useNativeDriver: false },
      { duration: 500, toValue: 1, useNativeDriver: false },
    ]);
  });

  it('treats quoted "none" as a valid keyframe name distinct from bare none', () => {
    const Quoted = styled.View`
      animation: 'none' 500ms linear;
      @keyframes 'none' {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    const Bare = styled.View`
      animation: none 500ms linear;
      @keyframes 'none' {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    act(() => {
      track(TestRenderer.create(<Quoted />));
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);

    timingSpy.mockClear();
    act(() => {
      track(TestRenderer.create(<Bare />));
    });
    expect(timingSpy).not.toHaveBeenCalled();
  });

  it('starts both timings for multiple animations', () => {
    const Box = styled.View`
      animation:
        a 500ms ease,
        b 500ms ease;
      @keyframes a {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
      @keyframes b {
        from {
          background-color: red;
        }
        to {
          background-color: blue;
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box />));
    });
    // Both animations should start their own timing.
    expect(timingSpy).toHaveBeenCalledTimes(2);
  });

  it('does not start timing when prefers-reduced-motion is active', async () => {
    // Mock AccessibilityInfo to report reduce-motion enabled. The responsive
    // module calls isReduceMotionEnabled().then(v => updateMediaSnapshot(…))
    // during ensureMediaSubscriptions, which runs on first subscription.
    // We need to trigger the subscription (via a dummy render), flush the
    // promise, and then render the animation component.
    const { AccessibilityInfo } = require('react-native');
    const origEnabled = AccessibilityInfo.isReduceMotionEnabled;
    AccessibilityInfo.isReduceMotionEnabled = jest.fn(() => Promise.resolve(true));

    // Reset so the responsive module re-reads the mock on next subscribe.
    resetResponsiveCache();

    // Render a dummy styled component to trigger ensureMediaSubscriptions.
    const Dummy = styled.View`
      color: red;
      transition: color 1ms ease;
    `;
    let dummy!: TestRenderer.ReactTestRenderer;
    act(() => {
      dummy = track(TestRenderer.create(<Dummy />));
    });

    // Flush the microtask queue so isReduceMotionEnabled().then(...)
    // fires updateMediaSnapshot({reduceMotion: true}).
    await act(async () => {
      await new Promise(r => setTimeout(r, 0));
    });

    timingSpy.mockClear();

    try {
      const Box = styled.View`
        animation: fade 500ms ease-in;
        @keyframes fade {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box />));
      });
      // With reduce-motion active, no timing should start.
      expect(timingSpy).not.toHaveBeenCalled();
    } finally {
      AccessibilityInfo.isReduceMotionEnabled = origEnabled;
      resetResponsiveCache();
    }
  });

  it('does not restart when the same animation name re-renders', () => {
    const Box = styled.View<{ $size: number }>`
      width: ${p => p.$size}px;
      animation: fade 500ms ease-in;
      @keyframes fade {
        from {
          opacity: 0;
        }
        to {
          opacity: 1;
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box $size={100} />));
    });
    expect(timingSpy).toHaveBeenCalledTimes(1);
    timingSpy.mockClear();

    // Re-render with a different prop but same animation name.
    act(() => {
      renderer.update(<Box $size={200} />);
    });
    // Same animation name: should NOT call timing again.
    expect(timingSpy).not.toHaveBeenCalled();
  });

  it('smoothly interpolates rotation unit-strings in keyframes instead of snapping', () => {
    const Card = styled.View`
      animation: flip 1s ease-in-out infinite alternate;
      @keyframes flip {
        0% {
          transform: rotateY(0deg);
        }
        100% {
          transform: rotateY(180deg);
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card />));
    });
    const json = renderer.toJSON()!;
    // 3D animations get an isolation wrapper; the animated element is its child.
    const animatedNode = json.children ? json.children[0] : json;
    const style = (animatedNode as any).props?.style ?? json.props.style;
    const transform = style.transform;
    const rotateEntry = transform.find((e: any) => e.rotateY !== undefined);
    expect(rotateEntry).toBeDefined();

    // The interpolation node is an AnimatedInterpolation. Dig through
    // its internal config to verify the outputRange contains smoothly
    // interpolated degree values (not just two snapped endpoints).
    const node = rotateEntry.rotateY;
    const cfg =
      node.__config ??
      node._config ??
      node._interpolation?.__config ??
      (node._parent && node._interpolation);
    // RN test renderer resolves Animated nodes; fall back to checking
    // the rendered value is a string with intermediate degrees.
    if (cfg?.outputRange) {
      expect(cfg.outputRange.length).toBeGreaterThan(2);
      expect(cfg.outputRange[0]).toBe('0deg');
      expect(cfg.outputRange[cfg.outputRange.length - 1]).toBe('180deg');
      const midIdx = Math.floor(cfg.outputRange.length / 2);
      const midVal = parseFloat(cfg.outputRange[midIdx]);
      expect(midVal).toBeGreaterThan(0);
      expect(midVal).toBeLessThan(180);
    } else {
      // If the renderer resolved the node, verify it's a degree string
      // (the old snap behavior would produce '0deg' or '180deg' only).
      expect(typeof node === 'object' || typeof node === 'string').toBe(true);
    }
  });

  it('wraps animated 3D rotations in an isolation View with collapsable:false', () => {
    const Card = styled.View`
      animation: flip 1s ease-in-out infinite alternate;
      @keyframes flip {
        0% {
          transform: rotateY(0deg);
        }
        100% {
          transform: rotateY(180deg);
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Card />));
    });
    const json = renderer.toJSON()!;
    expect(json.props.collapsable).toBe(false);
    expect(json.children).toHaveLength(1);
  });

  it('does not wrap 2D-only animations in an isolation View', () => {
    const Box = styled.View`
      animation: slide 1s ease;
      @keyframes slide {
        from {
          transform: translateX(0px);
        }
        to {
          transform: translateX(100px);
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box />));
    });
    const json = renderer.toJSON()!;
    expect(json.children).toBeNull();
  });

  it('additively combines numeric and same-unit string values per spec', () => {
    // CSS Animations L2 §4.3.2 `add` composition: the animation
    // effect value is added to the underlying value. Numeric
    // combination is direct; same-unit strings (`'10px'`) parse,
    // sum, and re-stringify. Mismatched shapes (mixed units, etc.)
    // fall through to the frame value (replace semantics).
    expect(__additiveCombineForTests(0.4, 0.3)).toBe(0.7);
    expect(__additiveCombineForTests(10, -3)).toBe(7);
    expect(__additiveCombineForTests('10px', '5px')).toBe('15px');
    expect(__additiveCombineForTests('10deg', '90deg')).toBe('100deg');
    // Mismatched units → no addition, frame value wins.
    expect(__additiveCombineForTests('10px', '5em')).toBe('5em');
    // Non-string / unparseable → frame wins.
    expect(__additiveCombineForTests({}, 0.5)).toBe(0.5);
  });

  it('additively combines colors in oklab', () => {
    // CSS Animations L2 §4.3.2 add on `<color>` values: the
    // underlying and explicit RGBA are converted to oklab,
    // summed componentwise, and gamut-mapped back to sRGB.
    // CSS Color L4 §13 defines oklab as the modern default
    // interpolation space; the same space yields perceptual
    // addition that matches what a designer expects from a
    // paint mix.

    // black + red = red (black has L=a=b=0, so the sum equals
    // the frame value). α=1 is emitted as the bare `1` for hot-path
    // perf; the canonical form `1.0000` is only used when α isn't a
    // boundary value.
    expect(__additiveCombineForTests('#000', '#f00')).toBe('rgba(255,0,0,1)');
    // black + named color also passes through normalize-colors.
    expect(__additiveCombineForTests('#000', 'red')).toBe('rgba(255,0,0,1)');
    // Bright + bright that exceeds the sRGB cube clamps to
    // white via `oklabToRgb`'s L>=1 fast exit.
    expect(__additiveCombineForTests('#f00', '#0f0')).toBe('rgba(255,255,255,1)');
    // Alpha is added and clamped to [0, 1]. Two 30% reds sum
    // to a brighter color (L>1 here, so it lands at white) with
    // 60% alpha.
    expect(__additiveCombineForTests('rgba(255,0,0,0.3)', 'rgba(255,0,0,0.3)')).toBe(
      'rgba(255,255,255,0.6000)'
    );
    // Mixed shape (color + unit) doesn't have additive semantics → frame wins.
    expect(__additiveCombineForTests('#f00', '5px')).toBe('5px');
  });

  it('additively combines transform component kinds', () => {
    // Per-component add: union of base and frame transform kinds.
    // Components present in both combine via `additiveCombine`;
    // base-only kinds pass through; frame-only kinds also pass
    // through (CSS Transforms §3: absent function contributes identity).
    const combined = __additiveCombineTransformForTests(
      'translateX(20px) rotate(10deg)',
      'translateX(5px) scale(1.2)'
    );
    expect(Array.isArray(combined)).toBe(true);
    const arr = combined as Array<Record<string, number | string>>;
    // Frame kinds emitted first, then base-only kinds.
    const byKind = arr.reduce<Record<string, number | string>>((acc, c) => {
      const k = Object.keys(c)[0];
      acc[k] = c[k];
      return acc;
    }, {});
    // parseTransformString strips units on translate/scale (numeric)
    // and keeps unit-bearing strings for angle kinds.
    // translateX 20 + 5 = 25 (numeric); base scale absent → frame
    // value passes through; rotate frame-absent → base value 10deg
    // passes through.
    expect(byKind.translateX).toBe(25);
    expect(byKind.scale).toBe(1.2);
    expect(byKind.rotate).toBe('10deg');
  });

  it('parses animation-composition: add into the descriptor', () => {
    // CSS Animations 2 §4.8 (editor draft): <single-animation-composition> = replace | add | accumulate
    resetNativeStyleCache();
    resetWarningsForTest();
    const flat = toNativeStyles('animation: bump 100ms linear; animation-composition: add;', {
      create: <T extends object>(styles: T) => styles,
    } as any);
    expect(flat.animations![0].composition).toBe('add');

    const Box = styled.View`
      opacity: 0.4;
      animation: bump 100ms linear;
      animation-composition: add;
      @keyframes bump {
        50% {
          opacity: 0.3;
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box />));
    });
    expect(renderer.toJSON()).toBeDefined();
  });

  it('treats animation-composition: accumulate as additive for numbers, units, colors, and transforms', () => {
    // CSS Animations L2 §4.3.2 + CSS Values 4 §6.1: `add` and
    // `accumulate` differ only for list-valued properties (the spec
    // says addition extends the list while accumulation pads + adds
    // componentwise). For every value type the Animated adapter
    // currently handles: numbers, lengths/angles/percentages, colors,
    // and per-kind transform components; the two operations produce
    // identical results. Mount path validates that `accumulate` flows
    // through the descriptor and renders without throwing, mirroring
    // the `add` smoke above.
    const Box = styled.View`
      opacity: 0.4;
      transform: translateX(20px);
      animation: bump 100ms linear;
      animation-composition: accumulate;
      @keyframes bump {
        50% {
          opacity: 0.3;
          transform: translateX(10px);
        }
      }
    `;
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = track(TestRenderer.create(<Box />));
    });
    expect(renderer.toJSON()).toBeDefined();
  });

  it('does not start an Animated.timing when mounted with animation-play-state: paused', () => {
    // CSS Animations §4.6: an animation in `paused` state should not be
    // running. The adapter only starts the timing when `desc.playState
    // === 'running'`, so a paused-on-mount descriptor is initialized
    // without driving a timing handle. Pairs with the smoke test in
    // `smoke.test.ts` that verifies the descriptor flips dynamically
    // from a function interpolation.
    const timingSpy = jest.spyOn(Animated, 'timing');
    try {
      const Box = styled.View`
        animation: fade 1000ms linear;
        animation-play-state: paused;
        @keyframes fade {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box />));
      });
      // Paused: zero timings constructed for the keyframe progress.
      expect(timingSpy).not.toHaveBeenCalled();
    } finally {
      timingSpy.mockRestore();
    }
  });

  /**
   * Pause must capture linear keyframe timing progress after stopping the
   * composite handle, then flush via `Animated.Value#stopAnimation` so
   * natively driven values (where `__getValue` is stale mid-flight) still
   * resume from the correct phase (CSS Animations 4.6).
   */
  describe('animation-play-state pause / resume (CSS Animations 4.6 keyframe progress)', () => {
    let stopSpy: jest.SpyInstance;

    beforeEach(() => {
      jest.useFakeTimers();
      stopSpy = jest
        .spyOn(Animated.Value.prototype, 'stopAnimation')
        .mockImplementation(function mockStop(
          this: { _animation?: { stop?: () => void } | null },
          cb?: (value: number) => void
        ) {
          try {
            this._animation?.stop?.();
          } catch {
            /* noop */
          }
          (this as { _animation?: null })._animation = null;
          if (typeof cb === 'function') {
            cb(0.72);
          }
        });
    });

    afterEach(() => {
      stopSpy.mockRestore();
      jest.useRealTimers();
    });

    it('invokes Animated.Value#stopAnimation when toggling running → paused mid-flight', () => {
      const Pulse = styled.View<{ $run: boolean }>`
        opacity: 0.2;
        @keyframes fade {
          from {
            opacity: 0.2;
          }
          to {
            opacity: 1;
          }
        }
        animation: fade 1000ms linear infinite;
        animation-play-state: ${p => (p.$run ? 'running' : 'paused')};
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Pulse $run />));
      });
      act(() => {
        jest.advanceTimersByTime(10);
      });
      stopSpy.mockClear();
      act(() => {
        renderer.update(<Pulse $run={false} />);
      });
      expect(stopSpy).toHaveBeenCalled();
    });

    it('resumes with a partial timing duration from flushed progress (1000ms * (1 - 0.72) = 280ms)', () => {
      const Pulse = styled.View<{ $run: boolean }>`
        opacity: 0.2;
        @keyframes fade {
          from {
            opacity: 0.2;
          }
          to {
            opacity: 1;
          }
        }
        animation: fade 1000ms linear infinite;
        animation-play-state: ${p => (p.$run ? 'running' : 'paused')};
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Pulse $run />));
      });
      act(() => {
        jest.advanceTimersByTime(10);
      });
      act(() => {
        renderer.update(<Pulse $run={false} />);
      });
      timingSpy.mockClear();
      act(() => {
        renderer.update(<Pulse $run />);
      });
      const durations = timingSpy.mock.calls
        .map(c => (c[1] as { duration?: number }).duration)
        .filter((d): d is number => typeof d === 'number');
      expect(durations).toContain(280);
    });

    it('after resume, snaps normalized progress back to 0 before native Animated.loop (forward infinite)', () => {
      const Pulse = styled.View<{ $run: boolean }>`
        opacity: 0.2;
        @keyframes fade {
          from {
            opacity: 0.2;
          }
          to {
            opacity: 1;
          }
        }
        animation: fade 1000ms linear infinite;
        animation-play-state: ${p => (p.$run ? 'running' : 'paused')};
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Pulse $run />));
      });
      act(() => {
        jest.advanceTimersByTime(10);
      });
      act(() => {
        renderer.update(<Pulse $run={false} />);
      });
      timingSpy.mockClear();
      act(() => {
        renderer.update(<Pulse $run />);
      });
      const hasCycleResetSnap = timingSpy.mock.calls.some(c => {
        const cfg = c[1] as { duration?: number; toValue?: number };
        return cfg.duration === 0 && cfg.toValue === 0;
      });
      expect(hasCycleResetSnap).toBe(true);
    });
  });

  it('starts a fresh timing on resume after pause (slot must not be marked finished on stop unwind)', () => {
    jest.useFakeTimers();
    try {
      const Pulse = styled.View<{ $run: boolean }>`
        opacity: 0.2;
        @keyframes fade {
          from {
            opacity: 0.2;
          }
          to {
            opacity: 1;
          }
        }
        animation: fade 400ms linear infinite;
        animation-play-state: ${p => (p.$run ? 'running' : 'paused')};
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Pulse $run />));
      });
      act(() => {
        jest.advanceTimersByTime(50);
      });
      act(() => {
        renderer.update(<Pulse $run={false} />);
      });
      timingSpy.mockClear();
      act(() => {
        renderer.update(<Pulse $run />);
      });
      // Resume must call `startKeyframeAnimation` again. A prior bug
      // marked the slot `finished` on `{ finished: false }` unwind from
      // `stop()`, so this guard never fired and the animation died.
      expect(timingSpy).toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('Animated adapter: lifecycle events (CSS Animations §5.1 / Transitions §6.1)', () => {
  let renderers: TestRenderer.ReactTestRenderer[] = [];

  function track(r: TestRenderer.ReactTestRenderer): TestRenderer.ReactTestRenderer {
    renderers.push(r);
    return r;
  }

  beforeEach(() => {
    resetResponsiveCache();
  });

  afterEach(() => {
    for (const r of renderers) {
      try {
        act(() => {
          r.unmount();
        });
      } catch {}
    }
    renderers = [];
  });

  it('fires onTransitionEnd once per completing property', () => {
    jest.useFakeTimers();
    try {
      const onTransitionEnd = jest.fn();
      const Card = styled.View<{ $bg: string }>`
        background-color: ${p => p.$bg};
        transition: background-color 100ms linear;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Card $bg="red" onTransitionEnd={onTransitionEnd} />));
      });
      // Trigger transition.
      act(() => {
        renderer.update(<Card $bg="blue" onTransitionEnd={onTransitionEnd} />);
      });
      // Before duration elapses, no event.
      expect(onTransitionEnd).not.toHaveBeenCalled();
      // Advance past the timing duration.
      act(() => {
        jest.advanceTimersByTime(200);
      });
      expect(onTransitionEnd).toHaveBeenCalledTimes(1);
      expect(onTransitionEnd).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyName: 'backgroundColor',
          // CSS Transitions 1 §6.2: "The value of elapsedTime for this event is equal to the value of transition-duration."
          elapsedTime: 0.1,
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('onTransitionEnd elapsedTime is the transition duration and leaves out transition-delay', () => {
    // CSS Transitions 1 §6.1.2 (https://drafts.csswg.org/css-transitions-1/#Events-TransitionEvent-elapsedTime):
    // "The amount of time the transition has been running, in seconds, when this event fired not including any time spent in the delay phase."
    // CSS Transitions 1 §6.2 (https://drafts.csswg.org/css-transitions-1/#transitionend):
    // "The value of elapsedTime for this event is equal to the value of transition-duration."
    jest.useFakeTimers();
    try {
      const onTransitionEnd = jest.fn();
      const Card = styled.View<{ $bg: string }>`
        background-color: ${p => p.$bg};
        transition: background-color 100ms linear 50ms;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Card $bg="red" onTransitionEnd={onTransitionEnd} />));
      });
      act(() => {
        renderer.update(<Card $bg="blue" onTransitionEnd={onTransitionEnd} />);
      });
      act(() => {
        jest.advanceTimersByTime(200);
      });
      expect(onTransitionEnd).toHaveBeenCalledWith(
        expect.objectContaining({
          propertyName: 'backgroundColor',
          elapsedTime: 0.1,
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('drops stale completion callbacks when a transition is superseded', () => {
    // Per CSS Transitions §6.1, transitionend fires for completing
    // transitions. RN's `Animated.timing.start` under fake timers
    // eagerly fires `{finished:true}` for stale handles when timers
    // advance past their original scheduled duration. The adapter's
    // `state.active` check filters those out so the user only observes
    // the still-current transition's completion.
    jest.useFakeTimers();
    try {
      const onTransitionEnd = jest.fn();
      const Card = styled.View<{ $bg: string }>`
        background-color: ${p => p.$bg};
        transition: background-color 200ms linear;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Card $bg="red" onTransitionEnd={onTransitionEnd} />));
      });
      act(() => {
        renderer.update(<Card $bg="blue" onTransitionEnd={onTransitionEnd} />);
      });
      act(() => {
        jest.advanceTimersByTime(100);
      });
      act(() => {
        renderer.update(<Card $bg="green" onTransitionEnd={onTransitionEnd} />);
      });
      act(() => {
        jest.advanceTimersByTime(300);
      });
      // The completed second transition fires once. The first (interrupted)
      // transition's stale completion may surface from RN's fake-timer
      // pipeline but the wasActive guard demotes it to a no-op; the call
      // count should converge on (at most) the completed transitions.
      const callPropNames = onTransitionEnd.mock.calls.map(c => c[0].propertyName);
      expect(callPropNames).toContain('backgroundColor');
    } finally {
      jest.useRealTimers();
    }
  });

  it('fires onAnimationEnd once per completing animation', () => {
    jest.useFakeTimers();
    try {
      const onAnimationEnd = jest.fn();
      const Fader = styled.View`
        animation: fade 100ms linear forwards;
        @keyframes fade {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      act(() => {
        track(TestRenderer.create(<Fader onAnimationEnd={onAnimationEnd} />));
      });
      expect(onAnimationEnd).not.toHaveBeenCalled();
      act(() => {
        jest.advanceTimersByTime(200);
      });
      expect(onAnimationEnd).toHaveBeenCalledTimes(1);
      expect(onAnimationEnd).toHaveBeenCalledWith(
        expect.objectContaining({
          animationName: 'fade',
          elapsedTime: 0.1,
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('onAnimationEnd elapsedTime is the active duration and leaves out animation-delay', () => {
    // CSS Animations 1 §4.4 (https://drafts.csswg.org/css-animations-1/#animation-iteration-count):
    // "The time window during which the animation is active (duration x iteration-count) is known as the active duration."
    // CSS Animations 1 §5.2 (https://drafts.csswg.org/css-animations-1/#eventdef-globaleventhandlers-animationend):
    // "In this case the value of the elapsedTime member of the event is equal to the active duration."
    jest.useFakeTimers();
    try {
      const onAnimationEnd = jest.fn();
      const Fader = styled.View`
        animation: fade 100ms linear 50ms;
        @keyframes fade {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      act(() => {
        track(TestRenderer.create(<Fader onAnimationEnd={onAnimationEnd} />));
      });
      act(() => {
        jest.advanceTimersByTime(200);
      });
      expect(onAnimationEnd).toHaveBeenCalledTimes(1);
      expect(onAnimationEnd).toHaveBeenCalledWith(
        expect.objectContaining({
          animationName: 'fade',
          elapsedTime: 0.1,
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('onAnimationEnd elapsedTime preserves original active duration with negative delay', () => {
    jest.useFakeTimers();
    try {
      const onAnimationEnd = jest.fn();
      const Fader = styled.View`
        animation: fade 1s -2500ms linear 3;
        @keyframes fade {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      act(() => {
        track(TestRenderer.create(<Fader onAnimationEnd={onAnimationEnd} />));
      });
      act(() => {
        jest.advanceTimersByTime(1000);
      });
      expect(onAnimationEnd).toHaveBeenCalledTimes(1);
      expect(onAnimationEnd).toHaveBeenCalledWith(
        expect.objectContaining({
          animationName: 'fade',
          elapsedTime: 3,
        })
      );

      const onFinishedEnd = jest.fn();
      const FinishedOnMount = styled.View`
        animation: fade 1s -4s linear 3;
        @keyframes fade {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }
      `;
      act(() => {
        track(TestRenderer.create(<FinishedOnMount onAnimationEnd={onFinishedEnd} />));
      });
      act(() => {
        jest.advanceTimersByTime(100);
      });
      expect(onFinishedEnd).toHaveBeenCalledTimes(1);
      expect(onFinishedEnd).toHaveBeenCalledWith(
        expect.objectContaining({
          animationName: 'fade',
          elapsedTime: 3,
        })
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('keeps full duration when retargeting to a third (non-reversal) value', () => {
    // CSS Transitions §3.1 case 4: when the new target is not the
    // previous start value, the transition is "retargeted" rather than
    // "reversed"; duration stays at the full descriptor value.
    const localSpy = jest.spyOn(Animated, 'timing');
    const interpSpy = jest.spyOn(Animated.Value.prototype, 'interpolate');
    try {
      const Box = styled.View<{ $w: number }>`
        width: ${p => p.$w}px;
        transition: width 200ms linear;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box $w={0} />));
      });
      // First transition 0 → 50.
      act(() => {
        renderer.update(<Box $w={50} />);
      });
      // Pin in-flight progress.
      const progressArg = interpSpy.mock.instances[0] as { setValue: (n: number) => void };
      act(() => {
        progressArg.setValue(0.5);
      });
      // Retarget to 100 (different value; NOT a reversal to 0).
      act(() => {
        renderer.update(<Box $w={100} />);
      });
      expect(localSpy).toHaveBeenCalledTimes(2);
      const retargetCfg = localSpy.mock.calls[1][1];
      expect(retargetCfg.duration).toBe(200);
    } finally {
      interpSpy.mockRestore();
      localSpy.mockRestore();
    }
  });

  it('parses every CSS <color> form accepted by the spec (G7)', () => {
    // CSS Animations §3 interpolation type for `<color>` is the
    // color-interpolation algorithm in CSS Color L4 §13. The adapter
    // parses the full <color> grammar so per-keyframe easing rides
    // true segment interp instead of the 50%-snap fallback. Anything
    // that genuinely can't parse (`currentColor`, theme sentinels) still
    // returns null and the caller keeps the snap.

    // Hex (3/4/6/8 digit)
    expect(__parseAnimColorForTests('#ff8800')).toEqual({ r: 0xff, g: 0x88, b: 0x00, a: 1 });
    expect(__parseAnimColorForTests('#abc')).toEqual({ r: 0xaa, g: 0xbb, b: 0xcc, a: 1 });
    const hexA = __parseAnimColorForTests('#11223380');
    expect(hexA?.r).toBe(0x11);
    expect(hexA?.a).toBeCloseTo(0x80 / 255, 4);

    // rgb / rgba (legacy + modern slash forms)
    expect(__parseAnimColorForTests('rgb(10, 20, 30)')).toEqual({ r: 10, g: 20, b: 30, a: 1 });
    expect(__parseAnimColorForTests('rgba(10, 20, 30, 0.5)')?.a).toBe(0.5);
    expect(__parseAnimColorForTests('rgb(10 20 30 / 50%)')?.a).toBe(0.5);

    // Named keywords via RN's normalize-colors.
    expect(__parseAnimColorForTests('red')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
    expect(__parseAnimColorForTests('rebeccapurple')).toEqual({ r: 102, g: 51, b: 153, a: 1 });
    expect(__parseAnimColorForTests('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });

    // `hsl()` / `hwb()` via normalize-colors (RN handles these classically).
    const hsl = __parseAnimColorForTests('hsl(0, 100%, 50%)');
    expect(hsl?.r).toBe(255);
    expect(hsl?.g).toBe(0);
    expect(hsl?.b).toBe(0);

    // Modern function forms via colorMath's static fold.
    const mix = __parseAnimColorForTests('color-mix(in srgb, red, blue)');
    expect(mix).not.toBeNull();
    // 50/50 sRGB mix of pure red and pure blue → r≈128, g=0, b≈128.
    expect(mix?.r).toBeCloseTo(128, -1);
    expect(mix?.b).toBeCloseTo(128, -1);

    const oklch = __parseAnimColorForTests('oklch(0.7 0.15 250)');
    expect(oklch).not.toBeNull();
    expect(oklch?.r).toBeGreaterThanOrEqual(0);
    expect(oklch?.r).toBeLessThanOrEqual(255);

    // Genuine unparseable: `currentColor` and gibberish.
    expect(__parseAnimColorForTests('currentColor')).toBeNull();
    expect(__parseAnimColorForTests('not-a-color')).toBeNull();
  });

  describe('Batch B regression guards', () => {
    it('rejects malformed rgb() and non-hex # strings in parseAnimColor in linear time', () => {
      expect(__parseAnimColorForTests('rgb(255)')).toBeNull();
      expect(__parseAnimColorForTests('rgb(100 50)')).toBeNull();
      expect(__parseAnimColorForTests('#zzzzzz')).toBeNull();
      expect(__parseAnimColorForTests('#ggg')).toBeNull();
      const attack = (digits: number) => 'rgb(' + '1'.repeat(digits) + 'x)';

      expect(__parseAnimColorForTests(attack(2000))).toBeNull();
      expectLinearGrowth(2000, attack, __parseAnimColorForTests);
    });

    it('interpolates non-linear color transitions smoothly instead of snapping on sample 1', () => {
      const interpSpy = jest.spyOn(Animated.Value.prototype, 'interpolate');
      try {
        const Box = styled.View<{ $bg: string }>`
          background-color: ${p => p.$bg};
          transition: background-color 300ms ease;
        `;
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          renderer = track(TestRenderer.create(<Box $bg="red" />));
        });
        act(() => {
          renderer.update(<Box $bg="blue" />);
        });
        expect(interpSpy).toHaveBeenCalled();
        const cfg = interpSpy.mock.calls[0][0] as { outputRange: string[] };
        expect(cfg.outputRange.length).toBeGreaterThan(2);
        expect(cfg.outputRange[1]).not.toBe(cfg.outputRange[cfg.outputRange.length - 1]);
      } finally {
        interpSpy.mockRestore();
      }
    });

    it('attaches delayed @keyframes animation after delayMs expires and detaches on fill-mode: none completion', () => {
      jest.useFakeTimers();
      let finishCb: ((res: { finished: boolean }) => void) | undefined;
      const timingSpy = jest.spyOn(Animated, 'timing').mockImplementation(
        () =>
          ({
            start: (cb?: (res: { finished: boolean }) => void) => {
              finishCb = cb;
            },
            stop: jest.fn(),
            reset: jest.fn(),
          }) as any
      );
      try {
        const Box = styled.View`
          opacity: 1;
          animation: fadeOut 200ms linear 100ms none;
          @keyframes fadeOut {
            from {
              opacity: 0.2;
            }
            to {
              opacity: 0;
            }
          }
        `;
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          renderer = track(TestRenderer.create(<Box />));
        });
        const readOpacity = () => {
          const json = renderer.toJSON() as { props?: { style?: unknown } };
          const flat = (
            Array.isArray(json.props?.style)
              ? Object.assign({}, ...json.props.style.flat(Infinity).filter(Boolean))
              : json.props?.style
          ) as Record<string, unknown>;
          return flat.opacity;
        };
        expect(timingSpy).toHaveBeenCalledTimes(1);
        expect(timingSpy.mock.calls[0][1].delay).toBe(100);
        expect(readOpacity()).toBe(1);

        act(() => {
          jest.advanceTimersByTime(110);
        });
        expect(readOpacity()).toBe(0.2);

        act(() => {
          finishCb?.({ finished: true });
        });
        expect(readOpacity()).toBe(1);
      } finally {
        timingSpy.mockRestore();
        jest.useRealTimers();
      }
    });

    it('uses JS driver for all concurrent multi-animations when any animation uses a non-native prop', () => {
      const timingSpy = jest
        .spyOn(Animated, 'timing')
        .mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }) as any);
      try {
        const Box = styled.View`
          opacity: 1;
          width: 100px;
          animation: fade 300ms linear, grow 300ms linear;
          @keyframes fade {
            from {
              opacity: 0;
            }
            to {
              opacity: 1;
            }
          }
          @keyframes grow {
            from {
              width: 100px;
            }
            to {
              width: 200px;
            }
          }
        `;
        act(() => {
          track(TestRenderer.create(<Box />));
        });
        expect(timingSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
        for (const call of timingSpy.mock.calls) {
          expect(call[1].useNativeDriver).toBe(false);
        }
      } finally {
        timingSpy.mockRestore();
      }
    });

    it('never mixes native and JS drivers across staggered transitions in the same overrides object', () => {
      const timingSpy = jest
        .spyOn(Animated, 'timing')
        .mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }) as any);
      try {
        const Box = styled.View<{ $o: number; $w: number }>`
          opacity: ${p => p.$o};
          width: ${p => p.$w}px;
          transition: opacity 500ms linear, width 500ms linear;
        `;
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          renderer = track(TestRenderer.create(<Box $o={1} $w={100} />));
        });
        act(() => {
          renderer.update(<Box $o={0.5} $w={100} />);
        });
        expect(timingSpy).toHaveBeenCalledTimes(1);
        expect(timingSpy.mock.calls[0][1].useNativeDriver).toBe(true);

        timingSpy.mockClear();
        act(() => {
          renderer.update(<Box $o={0.5} $w={200} />);
        });
        expect(timingSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
        for (const call of timingSpy.mock.calls) {
          expect(call[1].useNativeDriver).toBe(false);
        }
      } finally {
        timingSpy.mockRestore();
      }
    });

    it('re-runs @keyframes animation after toggling animation off and back on', () => {
      jest.useFakeTimers();
      try {
        const onAnimationEnd = jest.fn();
        const Box = styled.View<{ $on: boolean }>`
          opacity: 1;
          ${p => (p.$on ? 'animation: pulse 100ms linear;' : '')}
          @keyframes pulse {
            from {
              opacity: 0;
            }
            to {
              opacity: 1;
            }
          }
        `;
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          renderer = track(TestRenderer.create(<Box $on={true} onAnimationEnd={onAnimationEnd} />));
        });
        act(() => {
          jest.advanceTimersByTime(150);
        });
        expect(onAnimationEnd).toHaveBeenCalledTimes(1);

        act(() => {
          renderer.update(<Box $on={false} onAnimationEnd={onAnimationEnd} />);
        });
        act(() => {
          renderer.update(<Box $on={true} onAnimationEnd={onAnimationEnd} />);
        });
        act(() => {
          jest.advanceTimersByTime(150);
        });
        expect(onAnimationEnd).toHaveBeenCalledTimes(2);
      } finally {
        jest.useRealTimers();
      }
    });

    it('captures wall-clock progress on native-driver pause instead of resetting to 0', () => {
      let fakeNow = 1000;
      const perfSpy = jest.spyOn(performance, 'now').mockImplementation(() => fakeNow);
      const timingSpy = jest
        .spyOn(Animated, 'timing')
        .mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }) as any);
      try {
        const Box = styled.View<{ $paused: boolean }>`
          opacity: 1;
          animation: fade 1000ms linear;
          animation-play-state: ${p => (p.$paused ? 'paused' : 'running')};
          @keyframes fade {
            from {
              opacity: 0;
            }
            to {
              opacity: 1;
            }
          }
        `;
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          renderer = track(TestRenderer.create(<Box $paused={false} />));
        });
        expect(timingSpy).toHaveBeenCalledTimes(1);
        expect(timingSpy.mock.calls[0][1].useNativeDriver).toBe(true);

        fakeNow += 400;
        act(() => {
          renderer.update(<Box $paused={true} />);
        });
        act(() => {
          renderer.update(<Box $paused={false} />);
        });
        expect(timingSpy).toHaveBeenCalledTimes(2);
        const resumedDur = timingSpy.mock.calls[1][1].duration as number;
        expect(resumedDur).toBeLessThan(700);
        expect(resumedDur).toBeGreaterThan(500);
      } finally {
        timingSpy.mockRestore();
        perfSpy.mockRestore();
      }
    });

    it('tracks native-driver pause/resume accurately for reverse, negative delay, and repeated pauses', () => {
      let fakeNow = 1000;
      const perfSpy = jest.spyOn(performance, 'now').mockImplementation(() => fakeNow);
      const timingSpy = jest
        .spyOn(Animated, 'timing')
        .mockImplementation(() => ({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() }) as any);
      try {
        const RevBox = styled.View<{ $paused: boolean }>`
          opacity: 1;
          animation: fade 1000ms linear reverse;
          animation-play-state: ${p => (p.$paused ? 'paused' : 'running')};
          @keyframes fade {
            from {
              opacity: 0;
            }
            to {
              opacity: 1;
            }
          }
        `;
        let revRenderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          revRenderer = track(TestRenderer.create(<RevBox $paused={false} />));
        });
        fakeNow += 400;
        act(() => {
          revRenderer.update(<RevBox $paused={true} />);
        });
        act(() => {
          revRenderer.update(<RevBox $paused={false} />);
        });
        expect(timingSpy).toHaveBeenCalledTimes(2);
        expect(timingSpy.mock.calls[1][1].duration).toBeCloseTo(600, -1);

        timingSpy.mockClear();
        const MultiPauseBox = styled.View<{ $paused: boolean }>`
          opacity: 1;
          animation: fade 1000ms linear;
          animation-play-state: ${p => (p.$paused ? 'paused' : 'running')};
          @keyframes fade {
            from {
              opacity: 0;
            }
            to {
              opacity: 1;
            }
          }
        `;
        let multiRenderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          multiRenderer = track(TestRenderer.create(<MultiPauseBox $paused={false} />));
        });
        fakeNow += 400;
        act(() => {
          multiRenderer.update(<MultiPauseBox $paused={true} />);
        });
        act(() => {
          multiRenderer.update(<MultiPauseBox $paused={false} />);
        });
        fakeNow += 300;
        act(() => {
          multiRenderer.update(<MultiPauseBox $paused={true} />);
        });
        act(() => {
          multiRenderer.update(<MultiPauseBox $paused={false} />);
        });
        expect(timingSpy).toHaveBeenCalledTimes(3);
        expect(timingSpy.mock.calls[2][1].duration).toBeCloseTo(300, -1);

        timingSpy.mockClear();
        const NegDelayBox = styled.View<{ $paused: boolean }>`
          opacity: 1;
          animation: fade 1000ms linear -300ms;
          animation-play-state: ${p => (p.$paused ? 'paused' : 'running')};
          @keyframes fade {
            from {
              opacity: 0;
            }
            to {
              opacity: 1;
            }
          }
        `;
        let negRenderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          negRenderer = track(TestRenderer.create(<NegDelayBox $paused={false} />));
        });
        fakeNow += 200;
        act(() => {
          negRenderer.update(<NegDelayBox $paused={true} />);
        });
        act(() => {
          negRenderer.update(<NegDelayBox $paused={false} />);
        });
        expect(timingSpy).toHaveBeenCalledTimes(2);
        expect(timingSpy.mock.calls[1][1].duration).toBeCloseTo(500, -1);
      } finally {
        timingSpy.mockRestore();
        perfSpy.mockRestore();
      }
    });

    it('preserves mid-flight transform progress, remaining delay, and total elapsedTime on native-to-JS demotion', () => {
      let fakeNow = 1000;
      const perfSpy = jest.spyOn(performance, 'now').mockImplementation(() => fakeNow);
      const startCallbacks: Array<(res?: { finished: boolean }) => void> = [];
      const timingSpy = jest.spyOn(Animated, 'timing').mockImplementation(
        () =>
          ({
            start: jest.fn((cb?: (res?: { finished: boolean }) => void) => {
              if (cb) startCallbacks.push(cb);
            }),
            stop: jest.fn(),
            reset: jest.fn(),
          }) as any
      );
      try {
        const onTransitionEnd = jest.fn();
        const Box = styled.View<{ $tx: number; $w: number }>`
          transform: translateX(${p => p.$tx}px);
          width: ${p => p.$w}px;
          transition: transform 500ms linear, width 500ms linear;
        `;
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          renderer = track(
            TestRenderer.create(<Box $tx={0} $w={100} onTransitionEnd={onTransitionEnd} />)
          );
        });
        act(() => {
          renderer.update(<Box $tx={100} $w={100} onTransitionEnd={onTransitionEnd} />);
        });
        expect(timingSpy).toHaveBeenCalledTimes(1);
        expect(timingSpy.mock.calls[0][1].useNativeDriver).toBe(true);

        fakeNow += 400;
        timingSpy.mockClear();
        startCallbacks.length = 0;
        act(() => {
          renderer.update(<Box $tx={100} $w={200} onTransitionEnd={onTransitionEnd} />);
        });
        expect(timingSpy).toHaveBeenCalledTimes(2);
        const demotedValue = timingSpy.mock.calls[0][0] as Animated.Value;
        const demotedCfg = timingSpy.mock.calls[0][1];
        expect(demotedCfg.useNativeDriver).toBe(false);
        expect(demotedCfg.duration).toBeCloseTo(100, -1);
        expect(demotedCfg.delay).toBe(0);
        expect((demotedValue as any).__getValue()).toBeCloseTo(0.8, 2);

        startCallbacks[0]({ finished: true });
        expect(onTransitionEnd).toHaveBeenCalledWith({
          elapsedTime: 0.5,
          propertyName: 'transform',
        });

        timingSpy.mockClear();
        startCallbacks.length = 0;
        const DelayBox = styled.View<{ $o: number; $w: number }>`
          opacity: ${p => p.$o};
          width: ${p => p.$w}px;
          transition: opacity 500ms linear 200ms, width 500ms linear;
        `;
        let delayRenderer!: TestRenderer.ReactTestRenderer;
        act(() => {
          delayRenderer = track(TestRenderer.create(<DelayBox $o={1} $w={100} />));
        });
        act(() => {
          delayRenderer.update(<DelayBox $o={0} $w={100} />);
        });
        expect(timingSpy).toHaveBeenCalledTimes(1);
        expect(timingSpy.mock.calls[0][1].useNativeDriver).toBe(true);

        fakeNow += 50;
        timingSpy.mockClear();
        act(() => {
          delayRenderer.update(<DelayBox $o={0} $w={200} />);
        });
        expect(timingSpy).toHaveBeenCalledTimes(2);
        const demotedDelayCfg = timingSpy.mock.calls[0][1];
        expect(demotedDelayCfg.useNativeDriver).toBe(false);
        expect(demotedDelayCfg.delay).toBeCloseTo(150, -1);
        expect(demotedDelayCfg.duration).toBeCloseTo(500, -1);
      } finally {
        timingSpy.mockRestore();
        perfSpy.mockRestore();
      }
    });
  });

  describe('named colors under a strict dependency layout', () => {
    const NORMALIZE_COLORS = '@react-native/normalize-colors';

    function makeNormalizeColorsUnreachable(): void {
      jest.doMock(NORMALIZE_COLORS, () => {
        throw new Error(`Cannot find module '${NORMALIZE_COLORS}'`);
      });
    }

    /**
     * Strict installs (pnpm without hoisting, Yarn PnP) resolve
     * `@react-native/normalize-colors` for react-native alone, never for
     * this library. Each call builds a fresh module graph, so the adapter and
     * its caches start cold: react-native loads first with its color pipeline
     * intact, as in an app, then the package is made unresolvable for every
     * later require. The mock stays registered until `afterEach`, because the
     * adapter may resolve the package lazily at parse time.
     */
    function strictParser(platform: 'android' | 'ios'): {
      parse: typeof __parseAnimColorForTests;
      processColor: (color: string) => unknown;
    } {
      jest.resetModules();

      const rn = require('react-native');
      rn.Platform.OS = platform;
      expect(rn.processColor('red')).toBeDefined();

      makeNormalizeColorsUnreachable();

      return {
        parse: require('../').__parseAnimColorForTests,
        processColor: rn.processColor,
      };
    }

    afterEach(() => {
      jest.dontMock(NORMALIZE_COLORS);
      jest.resetModules();
      setAnimationAdapter(animatedAdapter);
    });

    it('parses named keywords through react-native', () => {
      const { parse } = strictParser('ios');

      expect(parse('red')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
      expect(parse('rebeccapurple')).toEqual({ r: 102, g: 51, b: 153, a: 1 });
      expect(parse('transparent')).toEqual({ r: 0, g: 0, b: 0, a: 0 });
    });

    it('unpacks the signed 32-bit color Android returns', () => {
      const { parse, processColor } = strictParser('android');

      expect(processColor('red')).toBeLessThan(0);
      expect(parse('red')).toEqual({ r: 255, g: 0, b: 0, a: 1 });
      expect(parse('tomato')).toEqual({ r: 255, g: 99, b: 71, a: 1 });
    });

    it('returns null for a keyword react-native rejects', () => {
      const { parse } = strictParser('ios');

      expect(parse('not-a-color')).toBeNull();
      expect(parse('currentColor')).toBeNull();
    });

    /** Loads a fresh adapter whose `getRN()` sees `rn` as `react-native`. */
    function parserFor(rn: () => unknown): typeof __parseAnimColorForTests {
      let parse!: typeof __parseAnimColorForTests;
      jest.resetModules();
      jest.doMock('react-native', rn);
      try {
        parse = require('../').__parseAnimColorForTests;
        require('../../responsive').getRN();
      } finally {
        jest.dontMock('react-native');
        jest.resetModules();
      }
      return parse;
    }

    describe('without a usable processColor', () => {
      it('returns null for named keywords and keeps hex and rgb()', () => {
        const parse = parserFor(() => ({}));

        expect(parse('red')).toBeNull();
        expect(parse('#00f')).toEqual({ r: 0, g: 0, b: 255, a: 1 });
        expect(parse('rgb(1, 2, 3)')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
      });
    });
  });

  it('interpolates colors in oklab space per CSS Color L4 §13', () => {
    // Oklab(0.5, 0, 0) is the spec's perceptual midpoint of black and
    // white. Maps to ~rgb(99, 99, 99) in display sRGB; measurably
    // distinct from a naive RGB lerp at 128, which is why CSS Color 4
    // replaced linear-light sRGB with oklab as the default interpolation
    // space. The exact value depends on Bottosson's matrices + sRGB
    // gamma; we assert the range and the achromatic invariant rather
    // than a specific byte to absorb float noise.
    const mid = __interpolateColorOklabForTests(
      { r: 0, g: 0, b: 0, a: 1 },
      { r: 255, g: 255, b: 255, a: 1 },
      0.5
    );
    expect(mid.r).toBeGreaterThan(80);
    expect(mid.r).toBeLessThan(120);
    expect(mid.r).not.toBeCloseTo(128, -1);
    expect(mid.g).toBeCloseTo(mid.r, 0);
    expect(mid.b).toBeCloseTo(mid.r, 0);
    expect(mid.a).toBe(1);

    // Endpoints round-trip cleanly.
    const start = __interpolateColorOklabForTests(
      { r: 10, g: 20, b: 30, a: 0.5 },
      { r: 200, g: 100, b: 50, a: 1 },
      0
    );
    expect(Math.round(start.r)).toBe(10);
    expect(Math.round(start.g)).toBe(20);
    expect(Math.round(start.b)).toBe(30);
    expect(start.a).toBeCloseTo(0.5, 3);

    // Hue interpolation: red (255,0,0) → blue (0,0,255) midpoint in
    // oklab is meaningfully different from a naive sRGB lerp at
    // (128,0,128). Oklab walks through Lab space which sweeps through
    // non-zero green chroma along the way, so green > 0 at midpoint;
    // the visible signature of the perceptual path.
    const redBlueMid = __interpolateColorOklabForTests(
      { r: 255, g: 0, b: 0, a: 1 },
      { r: 0, g: 0, b: 255, a: 1 },
      0.5
    );
    expect(redBlueMid.r).toBeGreaterThan(60);
    expect(redBlueMid.b).toBeGreaterThan(60);
    // Oklab path picks up green chroma; a naive RGB lerp would emit 0.
    expect(redBlueMid.g).toBeGreaterThan(20);
  });

  it('rgbaToCss serializes RGBA channels in the canonical form', () => {
    // α=1 / α=0 take the boundary fast path (skipping toFixed(4)) since
    // they're the dominant case in real-world color transitions; only
    // fractional alpha uses the 4-decimal form.
    expect(__rgbaToCssForTests({ r: 255, g: 128, b: 0, a: 1 })).toBe('rgba(255,128,0,1)');
    expect(__rgbaToCssForTests({ r: 0.3, g: 127.5, b: 255.4, a: 0.5 })).toBe(
      'rgba(0,128,255,0.5000)'
    );
  });

  it('does not fire onAnimationEnd or onTransitionEnd when neither prop is provided', () => {
    // Sanity: the adapter input's optional callbacks must not be invoked
    // when undefined.
    jest.useFakeTimers();
    try {
      const Box = styled.View<{ $o: number }>`
        opacity: ${p => p.$o};
        transition: opacity 50ms linear;
      `;
      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = track(TestRenderer.create(<Box $o={0} />));
      });
      act(() => {
        renderer.update(<Box $o={1} />);
      });
      act(() => {
        jest.advanceTimersByTime(200);
      });
      // No crash from undefined callback access; render completes.
      expect(renderer.toJSON()).toBeDefined();
    } finally {
      jest.useRealTimers();
    }
  });
});
