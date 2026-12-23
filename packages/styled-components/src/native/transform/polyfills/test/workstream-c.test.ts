import React from 'react';
import { Keyboard } from 'react-native';
import { getColorMathPack, registerColorMathPack } from '../../../features/registry';
import {
  getKeyboardInsetsSnapshot,
  resetKeyboardInsetsForTest,
  useKeyboardInsets,
} from '../../../keyboardInsets';
import { transformDecl } from '../../index';
import { tokenize } from '../../tokenize';
import { staticColorFunctionToHex } from '../colorMath';
import { resolveStaticMathFunction } from '../mathFns';
import { buildResolver, type ResolveEnv } from '../resolvers';

const baseEnv: ResolveEnv = {
  container: { height: 100, width: 200 },
  customProperties: null,
  direction: 'ltr',
  fontSize: 16,
  insets: { bottom: 34, left: 0, right: 0, top: 44 },
  lineHeight: 24,
  media: {
    colorScheme: 'light',
    fontScale: 1,
    height: 800,
    pixelRatio: 1,
    reduceMotion: false,
    width: 400,
  },
  rootFontSize: 16,
  theme: {},
};

// ============================================================================
// 1. contrast-color() (CSS Color Module Level 5 §8)
// ============================================================================
describe('contrast-color() spec compliance (CSS Color Module Level 5 §8)', () => {
  // Spec source: https://drafts.csswg.org/css-color-5/#contrast-color
  // "contrast-color() = contrast-color( <color> )"
  // "contrast-color() resolves to either white or black, whichever produces
  // maximum color contrast for text when the input color is used as a solid
  // background. If both white and black produce the same contrast, it resolves
  // to white."

  it('statically resolves dark backgrounds to #ffffff', () => {
    expect(transformDecl('color', 'contrast-color(#000000)')).toEqual({ color: '#ffffff' });
    expect(transformDecl('color', 'contrast-color(black)')).toEqual({ color: '#ffffff' });
    expect(transformDecl('color', 'contrast-color(navy)')).toEqual({ color: '#ffffff' });
    expect(transformDecl('color', 'contrast-color(blue)')).toEqual({ color: '#ffffff' });
    expect(transformDecl('color', 'contrast-color(#757575)')).toEqual({ color: '#ffffff' });
  });

  it('statically resolves light backgrounds to #000000', () => {
    expect(transformDecl('color', 'contrast-color(#ffffff)')).toEqual({ color: '#000000' });
    expect(transformDecl('color', 'contrast-color(white)')).toEqual({ color: '#000000' });
    expect(transformDecl('color', 'contrast-color(yellow)')).toEqual({ color: '#000000' });
    expect(transformDecl('color', 'contrast-color(lime)')).toEqual({ color: '#000000' });
    expect(transformDecl('color', 'contrast-color(#767676)')).toEqual({ color: '#000000' });
  });

  it('folds nested color functions inside contrast-color()', () => {
    expect(transformDecl('color', 'contrast-color(rgb(0 0 0))')).toEqual({ color: '#ffffff' });
    expect(transformDecl('color', 'contrast-color(rgb(255 255 255))')).toEqual({
      color: '#000000',
    });
    expect(transformDecl('color', 'contrast-color(oklch(0.95 0.02 90))')).toEqual({
      color: '#000000',
    });
    expect(transformDecl('color', 'contrast-color(oklch(0.2 0.05 250))')).toEqual({
      color: '#ffffff',
    });
    expect(transformDecl('color', 'contrast-color(color-mix(in srgb, black 80%, white))')).toEqual({
      color: '#ffffff',
    });
  });

  it('handles ASCII case-insensitive function name in transformDecl', () => {
    expect(transformDecl('color', 'CONTRAST-COLOR(white)')).toEqual({ color: '#000000' });
  });

  it('rejects invalid argument counts and non-colors', () => {
    expect(staticColorFunctionToHex(tokenize('contrast-color()')[0])).toBeNull();
    expect(staticColorFunctionToHex(tokenize('contrast-color(red blue)')[0])).toBeNull();
    expect(staticColorFunctionToHex(tokenize('contrast-color(notacolor)')[0])).toBeNull();
  });

  it('resolves contrast-color(light-dark(...)) dynamically at render time', () => {
    const r = buildResolver('contrast-color(light-dark(white, black))', 'color');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe('#000000');
    const darkEnv: ResolveEnv = {
      ...baseEnv,
      media: { ...baseEnv.media, colorScheme: 'dark' },
    };
    expect(r!(darkEnv)).toBe('#ffffff');
  });

  it('resolves contrast-color(var(...)) dynamically against env.customProperties', () => {
    const r = buildResolver('contrast-color(var(--surface, #ffffff))', 'color');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe('#000000');
    const darkSurfaceEnv: ResolveEnv = {
      ...baseEnv,
      customProperties: new Map([['--surface', '#111111']]),
    };
    expect(r!(darkSurfaceEnv)).toBe('#ffffff');
  });
});

// ============================================================================
// 2. Dynamic CSS Values 4 Math Functions
// ============================================================================
describe('Dynamic CSS Values 4 math functions (CSS Values and Units Level 4 §10)', () => {
  // Spec source: https://drafts.csswg.org/css-values-4/#math
  // Math functions evaluate their calculation arguments at used-value time
  // when they depend on dynamic units (viewport, font, container, env, tree-counting).

  it('evaluates dynamic abs() and sign()', () => {
    const absR = buildResolver('abs(50vw - 300px)', 'width');
    expect(absR).not.toBeNull();
    expect(absR!(baseEnv)).toBe(100);

    const signNegR = buildResolver('sign(50vw - 300px)', 'zIndex');
    expect(signNegR).not.toBeNull();
    expect(signNegR!(baseEnv)).toBe(-1);

    const signPosR = buildResolver('sign(100vw - 300px)', 'zIndex');
    expect(signPosR).not.toBeNull();
    expect(signPosR!(baseEnv)).toBe(1);

    // Property range clamping via mathRangeOf: opacity clamps negative to [0, 1].
    const clampedSign = buildResolver('sign(50vw - 300px)', 'opacity');
    expect(clampedSign).not.toBeNull();
    expect(clampedSign!(baseEnv)).toBe(0);
  });

  it('evaluates dynamic round(), mod(), and rem()', () => {
    const roundUp = buildResolver('round(up, 50vw, 16px)', 'width');
    expect(roundUp).not.toBeNull();
    expect(roundUp!(baseEnv)).toBe(208);

    const roundDown = buildResolver('round(down, 10rem, 30px)', 'width');
    expect(roundDown).not.toBeNull();
    expect(roundDown!(baseEnv)).toBe(150);

    const modR = buildResolver('mod(50vw, 30px)', 'width');
    expect(modR).not.toBeNull();
    expect(modR!(baseEnv)).toBe(20);

    const remR = buildResolver('rem(-50vw, 30px)');
    expect(remR).not.toBeNull();
    expect(remR!(baseEnv)).toBe(-20);
  });

  it('evaluates dynamic pow(), sqrt(), hypot(), log(), exp()', () => {
    const powR = buildResolver('pow(sibling-index(), 2)');
    expect(powR).not.toBeNull();
    expect(powR!({ ...baseEnv, siblingIndex: 3 })).toBe(9);

    const sqrtR = buildResolver('sqrt(sibling-index())');
    expect(sqrtR).not.toBeNull();
    expect(sqrtR!({ ...baseEnv, siblingIndex: 9 })).toBe(3);

    const hypotR = buildResolver('hypot(3rem, 4rem)', 'width');
    expect(hypotR).not.toBeNull();
    expect(hypotR!({ ...baseEnv, rootFontSize: 10 })).toBe(50);

    const logR = buildResolver('log(sibling-index(), 2)');
    expect(logR).not.toBeNull();
    expect(logR!({ ...baseEnv, siblingIndex: 8 })).toBeCloseTo(3, 6);

    const expR = buildResolver('exp(sibling-index() - 1)');
    expect(expR).not.toBeNull();
    expect(expR!({ ...baseEnv, siblingIndex: 1 })).toBeCloseTo(1, 6);
  });

  it('evaluates dynamic trig functions sin(), cos(), tan(), asin(), acos(), atan(), atan2()', () => {
    const sinR = buildResolver('sin(calc(30deg * sibling-index()))');
    expect(sinR).not.toBeNull();
    expect(sinR!({ ...baseEnv, siblingIndex: 1 })).toBeCloseTo(0.5, 6);
    expect(sinR!({ ...baseEnv, siblingIndex: 3 })).toBeCloseTo(1, 6);

    const cosR = buildResolver('cos(calc(60deg * sibling-index()))');
    expect(cosR).not.toBeNull();
    expect(cosR!({ ...baseEnv, siblingIndex: 1 })).toBeCloseTo(0.5, 6);

    const tanR = buildResolver('tan(calc(45deg * sibling-index()))');
    expect(tanR).not.toBeNull();
    expect(tanR!({ ...baseEnv, siblingIndex: 1 })).toBeCloseTo(1, 6);

    const asinR = buildResolver('asin(calc(sibling-index() / 2))');
    expect(asinR).not.toBeNull();
    const asinOut = asinR!({ ...baseEnv, siblingIndex: 1 }) as string;
    expect(asinOut.endsWith('deg')).toBe(true);
    expect(parseFloat(asinOut)).toBeCloseTo(30, 6);

    const acosR = buildResolver('acos(calc(sibling-index() / 2))');
    expect(acosR).not.toBeNull();
    const acosOut = acosR!({ ...baseEnv, siblingIndex: 1 }) as string;
    expect(acosOut.endsWith('deg')).toBe(true);
    expect(parseFloat(acosOut)).toBeCloseTo(60, 6);

    const atanR = buildResolver('atan(sibling-index())');
    expect(atanR).not.toBeNull();
    const atanOut = atanR!({ ...baseEnv, siblingIndex: 1 }) as string;
    expect(atanOut.endsWith('deg')).toBe(true);
    expect(parseFloat(atanOut)).toBeCloseTo(45, 6);

    const atan2R = buildResolver('atan2(50cqw, 100cqh)');
    expect(atan2R).not.toBeNull();
    const atan2Out = atan2R!(baseEnv) as string;
    expect(atan2Out.endsWith('deg')).toBe(true);
    expect(parseFloat(atan2Out)).toBeCloseTo(45, 6);
  });

  it('evaluates dynamic math functions with env() operands', () => {
    const absEnv = buildResolver('abs(env(safe-area-inset-top) - 60px)', 'paddingTop');
    expect(absEnv).not.toBeNull();
    expect(absEnv!(baseEnv)).toBe(16);
  });
});

// ============================================================================
// 3. CSS Values 5 Functions: progress(), if(), inherit(), first-valid(), random(), random-item()
// ============================================================================
describe('progress() spec compliance (CSS Values and Units Level 5 §5)', () => {
  // Spec source: https://drafts.csswg.org/css-values-5/#progress
  // "The progress() functional notation represents the proportional distance
  // of a given value (the progress value) from one value (the progress start
  // value) to another value (the progress end value), each represented as a
  // calculation."
  // "The result of progress() is a <number> made consistent with the
  // consistent type of its arguments, resolved by calculating:
  // (progress value - progress start value) / (progress end value - progress start value),
  // clamped to the [0,1] range if no-clamp is not specified."

  it('statically folds progress() with from/to keywords and without keywords', () => {
    expect(transformDecl('opacity', 'progress(50px, from 0px, to 100px)')).toEqual({
      opacity: 0.5,
    });
    expect(transformDecl('opacity', 'progress(50px, 0px, 100px)')).toEqual({ opacity: 0.5 });
    expect(transformDecl('opacity', 'progress(75, from 50, to 100)')).toEqual({ opacity: 0.5 });
  });

  it('clamps to [0, 1] by default and allows unclamped with no-clamp', () => {
    expect(resolveStaticMathFunction(tokenize('progress(150px, 0px, 100px)')[0])).toEqual({
      unit: '',
      value: 1,
    });
    expect(resolveStaticMathFunction(tokenize('progress(-50px, 0px, 100px)')[0])).toEqual({
      unit: '',
      value: 0,
    });
    expect(resolveStaticMathFunction(tokenize('progress(no-clamp 150px, 0px, 100px)')[0])).toEqual({
      unit: '',
      value: 1.5,
    });
  });

  it('returns 0 when start equals end (default clamped)', () => {
    expect(resolveStaticMathFunction(tokenize('progress(50px, 50px, 50px)')[0])).toEqual({
      unit: '',
      value: 0,
    });
  });

  it('rejects mismatched units across progress() arguments', () => {
    expect(resolveStaticMathFunction(tokenize('progress(50px, 0, 100px)')[0])).toBeNull();
  });

  it('evaluates dynamic progress() at render time', () => {
    const r = buildResolver('progress(100vw, from 200px, to 600px)', 'opacity');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe(0.5);
    expect(r!({ ...baseEnv, media: { ...baseEnv.media, width: 600 } })).toBe(1);
    expect(r!({ ...baseEnv, media: { ...baseEnv.media, width: 200 } })).toBe(0);
  });
});

describe('if() spec compliance (CSS Values and Units Level 5 §8.3)', () => {
  // Spec source: https://drafts.csswg.org/css-values-5/#if-notation
  // "An if() function represents the value corresponding to the first
  // condition in its argument list to be true; if no condition matches, then
  // the if() function represents an empty token stream."
  // "The else keyword represents a condition that is always true."

  it('evaluates media() branches left-to-right with else fallback', () => {
    const r = buildResolver(
      'if(media(width >= 600px): 24px; media(width >= 350px): 16px; else: 12px)',
      'padding'
    );
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe(16);
    expect(r!({ ...baseEnv, media: { ...baseEnv.media, width: 800 } })).toBe(24);
    expect(r!({ ...baseEnv, media: { ...baseEnv.media, width: 300 } })).toBe(12);
  });

  it('evaluates style() branches against env.customProperties', () => {
    const r = buildResolver(
      'if(style(--variant: danger): #ff0000; style(--variant: ok): #00ff00; else: #cccccc)',
      'backgroundColor'
    );
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe('#cccccc');
    expect(r!({ ...baseEnv, customProperties: new Map([['--variant', 'danger']]) })).toBe(
      '#ff0000'
    );
    expect(r!({ ...baseEnv, customProperties: new Map([['--variant', 'ok']]) })).toBe('#00ff00');
  });

  it('evaluates supports() branches using matchSupports', () => {
    const r = buildResolver('if(supports(display: flex): 10px; else: 20px)', 'marginTop');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe(10);

    const rUnsupported = buildResolver(
      'if(supports(unknown-css-prop: foo): 10px; else: 20px)',
      'marginTop'
    );
    expect(rUnsupported).not.toBeNull();
    expect(rUnsupported!(baseEnv)).toBe(20);
  });

  it('returns null when no branch matches', () => {
    const r = buildResolver('if(media(width >= 1000px): 24px)', 'padding');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBeNull();
  });

  it('re-enters buildResolver for dynamic branch values', () => {
    const r = buildResolver('if(media(prefers-color-scheme: dark): 50vw; else: 2rem)', 'width');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe(32);
    expect(r!({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(200);
  });
});

describe('inherit() spec compliance (CSS Values and Units Level 5 §8.6)', () => {
  // Spec source: https://drafts.csswg.org/css-values-5/#inherit-notation
  // "Like the inherit keyword, the inherit() functional notation resolves to
  // the computed value of a property on the parent."
  // "<inherit()> = inherit( <custom-property-name> , <declaration-value>? )"

  it('resolves --prop from env.parentCustomProperties', () => {
    const r = buildResolver('inherit(--accent, #000000)', 'color');
    expect(r).not.toBeNull();
    const env: ResolveEnv = {
      ...baseEnv,
      customProperties: new Map([['--accent', '#ff0000']]),
      parentCustomProperties: new Map([['--accent', '#0000ff']]),
    };
    expect(r!(env)).toBe('#0000ff');
  });

  it('falls back to env.customProperties when parentCustomProperties is unset', () => {
    const r = buildResolver('inherit(--spacing, 8px)', 'padding');
    expect(r).not.toBeNull();
    const env: ResolveEnv = {
      ...baseEnv,
      customProperties: new Map([['--spacing', '24px']]),
    };
    expect(r!(env)).toBe(24);
  });

  it('falls back to fallback argument when --prop is absent, and null when no fallback', () => {
    const withFb = buildResolver('inherit(--missing, 12px)', 'padding');
    expect(withFb).not.toBeNull();
    expect(withFb!(baseEnv)).toBe(12);

    const noFb = buildResolver('inherit(--missing)', 'padding');
    expect(noFb).not.toBeNull();
    expect(noFb!(baseEnv)).toBeNull();
  });
});

describe('first-valid() spec compliance (CSS Values and Units Level 5 §8.2)', () => {
  // Spec source: https://drafts.csswg.org/css-values-5/#first-valid
  // "The first-valid() functional notation inlines the fallback behavior
  // intrinsic to parsing declarations. Unlike most notations, it can accept
  // any valid or invalid syntax in its arguments, and represents the first
  // value among its arguments that is supported (parsed as valid) by the UA
  // as the whole value of the property it's used in."

  it('selects the first syntactically valid candidate for the property', () => {
    const r = buildResolver('first-valid(bogus-fn(1); 16px; 24px)', 'padding');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe(16);

    const colorR = buildResolver('first-valid(oklch(invalid); not-a-color; #336699)', 'color');
    expect(colorR).not.toBeNull();
    expect(colorR!(baseEnv)).toBe('#336699');
  });

  it('resolves dynamic candidates and returns null if none are valid', () => {
    const r = buildResolver('first-valid(calc(1px + 2); 50vw; 10px)', 'width');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe(200);

    const allBad = buildResolver('first-valid(bogus-fn(1); calc(1px + 2))', 'width');
    expect(allBad).not.toBeNull();
    expect(allBad!(baseEnv)).toBeNull();
  });
});

describe('random() and random-item() spec compliance (CSS Values and Units Level 5 §9)', () => {
  // Spec source: https://drafts.csswg.org/css-values-5/#random
  // "<random()> = random( <random-key>?, <calc-sum>, <calc-sum>, <calc-sum>? )"
  // "Given a random function with a random base value R, the value of the
  // function is: for a random() function with min and max, but no step:
  // Return min + R * (max - min)."
  // "If the maximum value is less than the minimum value, it behaves as if
  // it's equal to the minimum value."

  it('honors fixed <number> sharing deterministically', () => {
    const r = buildResolver('random(fixed 0.5, 100px, 200px)', 'width');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe(150);

    const rZero = buildResolver('random(fixed 0, 10px, 50px)', 'width');
    expect(rZero!(baseEnv)).toBe(10);

    const rOne = buildResolver('random(fixed 1, 10px, 50px)', 'width');
    expect(rOne!(baseEnv)).toBe(50);
  });

  it('snaps to <step> intervals and clamps max < min to min', () => {
    const stepped = buildResolver('random(fixed 0.5, 100px, 300px, 50px)', 'width');
    expect(stepped).not.toBeNull();
    // Possible values: 100, 150, 200, 250, 300 (N = 4, N+1 = 5). floor(0.5 * 5) = 2 -> 200.
    expect(stepped!(baseEnv)).toBe(200);

    const reversed = buildResolver('random(fixed 0.75, 200px, 100px)', 'width');
    expect(reversed).not.toBeNull();
    expect(reversed!(baseEnv)).toBe(200);
  });

  it('produces stable seeded values per resolver and shares named --keys', () => {
    const r1 = buildResolver('random(--shared, 0px, 100px)', 'width')!;
    const r2 = buildResolver('random(--shared, 0px, 100px)', 'height')!;
    const v1 = r1(baseEnv) as number;
    const v2 = r2(baseEnv) as number;
    expect(v1).toBeGreaterThanOrEqual(0);
    expect(v1).toBeLessThanOrEqual(100);
    expect(v1).toBe(v2);
    // Repeated evaluation with the same env is deterministic.
    expect(r1(baseEnv)).toBe(v1);
  });

  it('picks items deterministically with random-item()', () => {
    const r0 = buildResolver('random-item(fixed 0, red; green; blue)', 'color')!;
    const r1 = buildResolver('random-item(fixed 0.5, red; green; blue)', 'color')!;
    const r2 = buildResolver('random-item(fixed 0.99, red; green; blue)', 'color')!;
    expect(r0(baseEnv)).toBe('red');
    expect(r1(baseEnv)).toBe('green');
    expect(r2(baseEnv)).toBe('blue');

    const namedA = buildResolver('random-item(--pick, 10px; 20px; 30px)', 'padding')!;
    const namedB = buildResolver('random-item(--pick, 10px; 20px; 30px)', 'margin')!;
    expect(namedA(baseEnv)).toBe(namedB(baseEnv));
  });
});

// ============================================================================
// 4. env(keyboard-inset-*) and env(preferred-text-scale)
// ============================================================================
describe('env(keyboard-inset-*) and env(preferred-text-scale)', () => {
  // Spec source: https://w3c.github.io/virtual-keyboard/#keyboard-inset-variables
  // "The keyboard insets are six environment variables that define a rectangle
  // by its top, right, bottom, and left insets from the edge of the viewport.
  // Default value of the keyboard insets are '0px' if a fallback value is not
  // provided else it gets updated when boundingRect value changes."
  // Spec source: https://drafts.csswg.org/css-env-1/#preferred-text-scale
  // "The preferred-text-scale environment variable represents the user's
  // preferred text scale factor; aka, the adjustment they make to the
  // 'default' font size of the OS and/or user agent."

  afterEach(() => {
    resetKeyboardInsetsForTest();
  });

  it('resolves env(keyboard-inset-*) from env.keyboardInsets', () => {
    const envWithKb: ResolveEnv = {
      ...baseEnv,
      keyboardInsets: { bottom: 800, height: 300, left: 0, right: 400, top: 500, width: 400 },
    };
    expect(buildResolver('env(keyboard-inset-top)')!(envWithKb)).toBe(500);
    expect(buildResolver('env(keyboard-inset-right)')!(envWithKb)).toBe(400);
    expect(buildResolver('env(keyboard-inset-bottom)')!(envWithKb)).toBe(800);
    expect(buildResolver('env(keyboard-inset-left)')!(envWithKb)).toBe(0);
    expect(buildResolver('env(keyboard-inset-width)')!(envWithKb)).toBe(400);
    expect(buildResolver('env(keyboard-inset-height)')!(envWithKb)).toBe(300);
  });

  it('falls back to getKeyboardInsetsSnapshot() when env.keyboardInsets is unset', () => {
    expect(buildResolver('env(keyboard-inset-height)')!(baseEnv)).toBe(0);
    expect(getKeyboardInsetsSnapshot()).toEqual({
      bottom: 0,
      height: 0,
      left: 0,
      right: 0,
      top: 0,
      width: 0,
    });
  });

  it('updates keyboardInsets store on Keyboard show/hide events', () => {
    const listeners = new Map<string, (e: unknown) => void>();
    const addSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation(((
      eventName: string,
      cb: (e: unknown) => void
    ) => {
      listeners.set(eventName, cb);
      return { remove: () => listeners.delete(eventName) };
    }) as typeof Keyboard.addListener);

    try {
      // Trigger lazy subscription via React hook or snapshot subscription.
      let observed = getKeyboardInsetsSnapshot();
      function Probe() {
        observed = useKeyboardInsets();
        return null;
      }
      // Exercise the store subscription through a lightweight render.
      const TestRenderer = require('react-test-renderer');
      let root: { unmount: () => void } | null = null;
      TestRenderer.act(() => {
        root = TestRenderer.create(React.createElement(Probe));
      });

      expect(listeners.has('keyboardDidShow')).toBe(true);
      expect(listeners.has('keyboardDidHide')).toBe(true);

      TestRenderer.act(() => {
        listeners.get('keyboardDidShow')?.({
          endCoordinates: { height: 320, screenX: 0, screenY: 480, width: 400 },
        });
      });

      expect(getKeyboardInsetsSnapshot()).toEqual({
        bottom: 800,
        height: 320,
        left: 0,
        right: 400,
        top: 480,
        width: 400,
      });
      expect(observed.height).toBe(320);
      expect(buildResolver('env(keyboard-inset-height)')!(baseEnv)).toBe(320);

      TestRenderer.act(() => {
        listeners.get('keyboardDidHide')?.({});
      });

      expect(getKeyboardInsetsSnapshot().height).toBe(0);
      expect(observed.height).toBe(0);
      TestRenderer.act(() => {
        root?.unmount();
      });
    } finally {
      addSpy.mockRestore();
    }
  });

  it('resolves env(preferred-text-scale) from env.media.fontScale as a unitless number', () => {
    const r = buildResolver('env(preferred-text-scale)');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe(1);
    expect(r!({ ...baseEnv, media: { ...baseEnv.media, fontScale: 1.5 } })).toBe(1.5);

    // Works as a unitless <number> inside calc() with a length.
    const scaled = buildResolver('calc(16px * env(preferred-text-scale))', 'fontSize');
    expect(scaled).not.toBeNull();
    expect(scaled!({ ...baseEnv, media: { ...baseEnv.media, fontScale: 1.25 } })).toBe(20);
  });
});

// ============================================================================
// Wave 2/4 regression tests
// ============================================================================
describe('wave 2/4 math, resolver, and keyboard store regressions', () => {
  it('evaluates bare grouping parens inside static math functions', () => {
    expect(transformDecl('width', 'calc((10px + 5px) * 2)')).toEqual({ width: 30 });
    expect(transformDecl('width', 'calc(2 * (10px + 5px))')).toEqual({ width: 30 });
    expect(transformDecl('width', 'min((10px + 5px) * 2, 100px)')).toEqual({ width: 30 });
    expect(transformDecl('width', 'calc(10px - (2px + 3px))')).toEqual({ width: 5 });
  });

  it('uses abs(B) for round() when step B is negative', () => {
    expect(resolveStaticMathFunction(tokenize('round(up, 5px, -2px)')[0])).toEqual({
      unit: 'px',
      value: 6,
    });
    expect(resolveStaticMathFunction(tokenize('round(down, 5px, -2px)')[0])).toEqual({
      unit: 'px',
      value: 4,
    });
    expect(resolveStaticMathFunction(tokenize('round(nearest, 5px, -2px)')[0])).toEqual({
      unit: 'px',
      value: 6,
    });
  });

  it('preserves length type for zero-valued non-px lengths in static math', () => {
    expect(resolveStaticMathFunction(tokenize('calc(0em + 10px)')[0])).toEqual({
      unit: 'px',
      value: 10,
    });
    expect(resolveStaticMathFunction(tokenize('calc(0vw + 10px)')[0])).toEqual({
      unit: 'px',
      value: 10,
    });
    expect(resolveStaticMathFunction(tokenize('calc(0em + 5)')[0])).toBeNull();
  });

  it('rejects trailing commas in math functions', () => {
    expect(resolveStaticMathFunction(tokenize('min(10px, 20px,)')[0])).toBeNull();
    expect(resolveStaticMathFunction(tokenize('max(10px, 20px,)')[0])).toBeNull();
    expect(resolveStaticMathFunction(tokenize('clamp(10px, 20px, 30px,)')[0])).toBeNull();
    expect(resolveStaticMathFunction(tokenize('progress(50, 0, 100,)')[0])).toBeNull();
  });

  it('accepts contrast-color() as a typed color attribute in attr()', () => {
    const r = buildResolver('attr(data-bg type(<color>), #00ff00)', 'color');
    expect(r).not.toBeNull();
    expect(r!({ ...baseEnv, props: { 'data-bg': 'contrast-color(#000000)' } })).toBe(
      'contrast-color(#000000)'
    );
  });

  it('does not fall back to own customProperties when inherit() runs at root', () => {
    const r = buildResolver('inherit(--gap, 8px)', 'gap');
    expect(r).not.toBeNull();
    const rootEnv: ResolveEnv = {
      ...baseEnv,
      customProperties: new Map([['--gap', '24px']]),
      parentCustomProperties: null,
    };
    expect(r!(rootEnv)).toBe(8);
  });

  it('validates basic colors in first-valid() without the color-math pack', () => {
    const saved = getColorMathPack();
    registerColorMathPack(undefined);
    try {
      const hexR = buildResolver('first-valid(notacolor; #ff0000)', 'color');
      expect(hexR!(baseEnv)).toBe('#ff0000');
      const namedR = buildResolver('first-valid(notacolor; red)', 'color');
      expect(namedR!(baseEnv)).toBe('red');
      const rgbR = buildResolver('first-valid(notacolor; rgb(255, 0, 0))', 'color');
      expect(rgbR!(baseEnv)).toBe('rgb(255, 0, 0)');
    } finally {
      registerColorMathPack(saved);
    }
  });

  it('routes light-dark() with trailing tokens to the embedded resolver', () => {
    const r = buildResolver('light-dark(red, blue) solid', 'borderColor');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe('red solid');
    expect(r!({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('blue solid');
  });

  it('matches buildResolver leading function prefixes ASCII case-insensitively', () => {
    const ld = buildResolver('LIGHT-DARK(red, blue)', 'color');
    expect(ld).not.toBeNull();
    expect(ld!(baseEnv)).toBe('red');
    expect(ld!({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('blue');

    const calc = buildResolver('CALC(10px + 50%)', 'width');
    expect(calc).not.toBeNull();
    expect(calc!(baseEnv)).toBe(110);
  });

  it('tears down keyboard listeners when the last subscriber unmounts and re-subscribes on remount', () => {
    resetKeyboardInsetsForTest();
    const removeSpy = jest.fn();
    const addSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation(() => ({
      remove: removeSpy,
    }));
    const TestRenderer = require('react-test-renderer') as typeof import('react-test-renderer');
    function Consumer() {
      useKeyboardInsets();
      return null;
    }
    try {
      let root: ReturnType<typeof TestRenderer.create> | undefined;
      TestRenderer.act(() => {
        root = TestRenderer.create(React.createElement(Consumer));
      });
      expect(addSpy).toHaveBeenCalledTimes(4);
      TestRenderer.act(() => {
        root?.unmount();
      });
      expect(removeSpy).toHaveBeenCalledTimes(4);

      TestRenderer.act(() => {
        root = TestRenderer.create(React.createElement(Consumer));
      });
      expect(addSpy).toHaveBeenCalledTimes(8);
      TestRenderer.act(() => {
        root?.unmount();
      });
    } finally {
      addSpy.mockRestore();
      resetKeyboardInsetsForTest();
    }
  });

  it('handles style() negation, mixed and/or, initial, quotes, and multiline if()', () => {
    const notConj = buildResolver('if(style(not --a: 99 and --b: 99): 10px; else: 20px)', 'width')!;
    expect(
      notConj({
        ...baseEnv,
        customProperties: new Map([
          ['--a', '1'],
          ['--b', '2'],
        ]),
      })
    ).toBe(20);
    expect(
      notConj({
        ...baseEnv,
        customProperties: new Map([
          ['--a', '1'],
          ['--b', '99'],
        ]),
      })
    ).toBe(10);

    const mixed = buildResolver(
      'if(style(--a: 1 and --b: 2 or --c: 3): 10px; else: 20px)',
      'width'
    )!;
    expect(mixed({ ...baseEnv, customProperties: new Map([['--c', '3']]) })).toBe(20);

    const boolInitial = buildResolver('if(style(--x): 10px; else: 20px)', 'width')!;
    expect(boolInitial({ ...baseEnv, customProperties: new Map([['--x', 'initial']]) })).toBe(20);
    expect(boolInitial({ ...baseEnv, customProperties: new Map([['--x', 'INITIAL']]) })).toBe(20);
    expect(boolInitial({ ...baseEnv, customProperties: new Map([['--x', 'ok']]) })).toBe(10);

    const quoted = buildResolver('if(style(--msg: "a and b"): 10px; else: 20px)', 'width')!;
    expect(quoted({ ...baseEnv, customProperties: new Map([['--msg', '"a and b"']]) })).toBe(10);

    const multiline = buildResolver(
      'if(media(width >= 350px)\n\tand\r\nstyle(--variant: ok): 10px; else: 20px)',
      'width'
    )!;
    expect(multiline({ ...baseEnv, customProperties: new Map([['--variant', 'ok']]) })).toBe(10);

    const badGroup = buildResolver(
      'if(media(width >= 1px) junk (width >= 1px): 10px; else: 20px)',
      'width'
    )!;
    expect(badGroup(baseEnv)).toBe(20);
  });

  it('resolves dynamic math functions containing percentage tokens', () => {
    const roundPct = buildResolver('round(50%, 10px)', 'width')!;
    expect(roundPct(baseEnv)).toBe(100);

    const absPct = buildResolver('abs(50% - 120px)', 'width')!;
    expect(absPct(baseEnv)).toBe(20);

    const progressPct = buildResolver('progress(50%, 0px, 200px)', 'opacity')!;
    expect(progressPct(baseEnv)).toBe(0.5);
  });

  it('resolves uppercase font-weight: BOLDER and LIGHTER', () => {
    const bolder = buildResolver('BOLDER', 'fontWeight')!;
    expect(bolder({ ...baseEnv, fontWeight: '400' })).toBe('700');

    const lighter = buildResolver('LIGHTER', 'fontWeight')!;
    expect(lighter({ ...baseEnv, fontWeight: '700' })).toBe('400');
  });

  it('accepts color-scheme trailing only keyword', () => {
    expect(transformDecl('color-scheme', 'only light')).toEqual({ colorScheme: 'light' });
    expect(transformDecl('color-scheme', 'light only')).toEqual({ colorScheme: 'light' });
    expect(transformDecl('color-scheme', 'dark only')).toEqual({ colorScheme: 'dark' });
    expect(transformDecl('color-scheme', 'light dark only')).toEqual({});
  });
});
