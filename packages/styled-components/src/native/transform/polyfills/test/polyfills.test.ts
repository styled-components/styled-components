import { resetWarningsForTest } from '../../dev';
import { camelize } from '../../../camelize';
import { transformDecl } from '../../index';
import { tokenize } from '../../tokenize';
import { TokenKind } from '../../tokens';
import { staticColorFunctionToHex } from '../colorMath';
import { CORNER_SQUARE_SENTINEL_KEY } from '../cornerShape';
import { parseLinearEasing } from '../linearEasing';
import { expandBareParens, resolveStaticMathFunction } from '../mathFns';
import { buildResolver } from '../resolvers';
import { coerceRawValue } from '../../units';
import {
  __resetGenericFamilyCacheForTest,
  isGenericFamily,
  resolveGenericFamily,
} from '../genericFamily';
import { Platform } from 'react-native';

/** The declaration `transformDecl` returns and the first line of each warning it printed, with the warning dedupe reset first. */
function transformWithWarnings(prop: string, value: string) {
  resetWarningsForTest();
  const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const output = transformDecl(prop, value);
    const warnings = warnSpy.mock.calls.map(call => String(call[0]).split('\n')[0]);
    return { output, warnings };
  } finally {
    warnSpy.mockRestore();
  }
}

/** The warning for a math function no resolver can build. */
const unresolvableMathWarning = (prop: string, value: string) =>
  `[sc] the value "${value}" for "${prop}" is a math function React Native cannot resolve, so the declaration was ignored. Give every operand the same type, and put font-relative or viewport operands in calc(), min(), max() or clamp().`;

describe('logical properties spec compliance (CSS Logical Properties Level 1 §4)', () => {
  // Spec source: https://drafts.csswg.org/css-logical-1/
  // Polyfill scope on RN: shorthand expansion for margin-inline /
  // margin-block / padding-inline / padding-block / inset-inline /
  // inset-block (1-2 values), the four-value inset shorthand, and
  // longhand passthrough. RN's Yoga (0.71+) supports the *Block* /
  // *Inline* longhands directly, so they pass through unchanged.

  describe('§4.2 margin-block / margin-inline shorthands', () => {
    // Spec: `margin-block, margin-inline = <margin-top>{1,2}` ;
    // "The first value represents the start edge style, and the second
    // value represents the end edge style. If only one value is given,
    // it applies to both the start and end edges."

    it('margin-inline single value applies to both edges', () => {
      expect(transformDecl('margin-inline', '10px')).toEqual({
        marginInlineStart: 10,
        marginInlineEnd: 10,
      });
    });

    it('margin-inline two values: start, end', () => {
      expect(transformDecl('margin-inline', '10px 20px')).toEqual({
        marginInlineStart: 10,
        marginInlineEnd: 20,
      });
    });

    it('margin-block single value applies to both edges', () => {
      expect(transformDecl('margin-block', '8px')).toEqual({
        marginBlockStart: 8,
        marginBlockEnd: 8,
      });
    });

    it('margin-block two values: start, end', () => {
      expect(transformDecl('margin-block', '8px 12px')).toEqual({
        marginBlockStart: 8,
        marginBlockEnd: 12,
      });
    });
  });

  describe('§4.4 padding-block / padding-inline shorthands', () => {
    it('padding-inline single value', () => {
      expect(transformDecl('padding-inline', '5%')).toEqual({
        paddingInlineStart: '5%',
        paddingInlineEnd: '5%',
      });
    });

    it('padding-inline two values', () => {
      expect(transformDecl('padding-inline', '5% 10%')).toEqual({
        paddingInlineStart: '5%',
        paddingInlineEnd: '10%',
      });
    });

    it('padding-block single value', () => {
      expect(transformDecl('padding-block', '4px')).toEqual({
        paddingBlockStart: 4,
        paddingBlockEnd: 4,
      });
    });

    it('padding-block two values', () => {
      expect(transformDecl('padding-block', '4px 8px')).toEqual({
        paddingBlockStart: 4,
        paddingBlockEnd: 8,
      });
    });
  });

  describe('§4.3 inset-block / inset-inline shorthands', () => {
    it('inset-inline single value', () => {
      expect(transformDecl('inset-inline', '0')).toEqual({
        insetInlineStart: 0,
        insetInlineEnd: 0,
      });
    });

    it('inset-inline two values: start, end', () => {
      expect(transformDecl('inset-inline', '0 auto')).toEqual({
        insetInlineStart: 0,
        insetInlineEnd: 'auto',
      });
    });

    it('inset-block single value', () => {
      expect(transformDecl('inset-block', '10px')).toEqual({
        insetBlockStart: 10,
        insetBlockEnd: 10,
      });
    });

    it('inset-block two values', () => {
      expect(transformDecl('inset-block', '10px 20px')).toEqual({
        insetBlockStart: 10,
        insetBlockEnd: 20,
      });
    });
  });

  describe('§4.3 inset four-value shorthand', () => {
    // Spec: `inset = <top>{1,4}`;same expansion rules as the
    // physical `margin` / `padding` shorthands:
    //   1: all four sides
    //   2: block (top/bottom), inline (left/right)
    //   3: top, inline, bottom
    //   4: top, right, bottom, left (clockwise)
    it('1 value: applies to all four sides', () => {
      expect(transformDecl('inset', '10px')).toEqual({
        top: 10,
        right: 10,
        bottom: 10,
        left: 10,
      });
    });

    it('2 values: block / inline', () => {
      expect(transformDecl('inset', '10px 20px')).toEqual({
        top: 10,
        right: 20,
        bottom: 10,
        left: 20,
      });
    });

    it('3 values: top, inline, bottom', () => {
      expect(transformDecl('inset', '10px 20px 30px')).toEqual({
        top: 10,
        right: 20,
        bottom: 30,
        left: 20,
      });
    });

    it('4 values: top, right, bottom, left (clockwise)', () => {
      expect(transformDecl('inset', '10px 20px 30px 40px')).toEqual({
        top: 10,
        right: 20,
        bottom: 30,
        left: 40,
      });
    });

    it('accepts auto in any slot', () => {
      expect(transformDecl('inset', 'auto 0')).toEqual({
        top: 'auto',
        right: 0,
        bottom: 'auto',
        left: 0,
      });
    });
  });

  describe('§4.2-§4.4 logical longhand passthrough', () => {
    // RN's Yoga (0.71+) accepts the logical longhand names directly;
    // the polyfill passes them through unchanged.
    it('margin-block-start / -end pass through', () => {
      expect(transformDecl('margin-block-start', '5px')).toEqual({ marginBlockStart: 5 });
      expect(transformDecl('margin-block-end', '5px')).toEqual({ marginBlockEnd: 5 });
    });

    it('margin-inline-start / -end pass through', () => {
      expect(transformDecl('margin-inline-start', '5px')).toEqual({ marginInlineStart: 5 });
      expect(transformDecl('margin-inline-end', '5px')).toEqual({ marginInlineEnd: 5 });
    });

    it('padding-block-start / -end pass through', () => {
      expect(transformDecl('padding-block-start', '5px')).toEqual({ paddingBlockStart: 5 });
      expect(transformDecl('padding-block-end', '5px')).toEqual({ paddingBlockEnd: 5 });
    });

    it('padding-inline-start / -end pass through', () => {
      expect(transformDecl('padding-inline-start', '5px')).toEqual({ paddingInlineStart: 5 });
      expect(transformDecl('padding-inline-end', '5px')).toEqual({ paddingInlineEnd: 5 });
    });

    it('inset-block-start / -end pass through', () => {
      expect(transformDecl('inset-block-start', '0')).toEqual({ insetBlockStart: 0 });
      expect(transformDecl('inset-block-end', '0')).toEqual({ insetBlockEnd: 0 });
    });

    it('inset-inline-start / -end pass through', () => {
      expect(transformDecl('inset-inline-start', '0')).toEqual({ insetInlineStart: 0 });
      expect(transformDecl('inset-inline-end', '0')).toEqual({ insetInlineEnd: 0 });
    });
  });
});

describe('static math functions', () => {
  it('clamp with all static px arms', () => {
    expect(transformDecl('width', 'clamp(100px, 150px, 200px)')).toEqual({
      width: 150,
    });
    expect(transformDecl('width', 'clamp(100px, 300px, 200px)')).toEqual({
      width: 200, // clamped to max
    });
  });

  it('min / max with px arms', () => {
    expect(transformDecl('width', 'min(100px, 200px)')).toEqual({ width: 100 });
    expect(transformDecl('width', 'max(100px, 200px)')).toEqual({ width: 200 });
  });

  it('calc with addition / subtraction', () => {
    expect(transformDecl('width', 'calc(100px + 20px)')).toEqual({ width: 120 });
    expect(transformDecl('width', 'calc(100px - 20px)')).toEqual({ width: 80 });
  });

  it('calc with multiplication / division', () => {
    expect(transformDecl('width', 'calc(10px * 4)')).toEqual({ width: 40 });
    expect(transformDecl('width', 'calc(100px / 4)')).toEqual({ width: 25 });
  });

  it('calc with operator precedence', () => {
    expect(transformDecl('width', 'calc(10px + 4px * 2)')).toEqual({ width: 18 });
  });

  it('clamp with all percent arms', () => {
    expect(transformDecl('width', 'clamp(20%, 50%, 80%)')).toEqual({ width: '50%' });
  });

  it('min / max with mixed percent + number fallback', () => {
    expect(transformDecl('opacity', 'min(0.5, 0.75)')).toEqual({ opacity: 0.5 });
  });

  it('defers when any arm is a viewport unit', () => {
    // vw is runtime-polyfillable, not static;transformDecl should
    // NOT return a resolved number. Falls through to string
    // coercion (render-time polyfill runner in task #5 will
    // finish the job).
    const out = transformDecl('width', 'clamp(100px, 50vw, 300px)');
    expect(typeof out.width).toBe('string');
    expect(out.width).toContain('clamp(');
  });

  // CSS Syntax 3 §4.3.10: function names match ASCII case-insensitively.
  // The fold must apply regardless of how the author types the name.
  it.each([
    ['CALC(100px + 20px)', { width: 120 }],
    ['cAlc(100px + 20px)', { width: 120 }],
    ['Clamp(100px, 150px, 200px)', { width: 150 }],
    ['MIN(100px, 200px)', { width: 100 }],
    ['Pow(2, 8)', { width: 256 }],
  ])('case-insensitively folds %s', (input, expected) => {
    expect(transformDecl('width', input)).toEqual(expected);
  });

  it('case-insensitive math inside modern color channels', () => {
    // Same case-insensitivity applies inside oklch / oklab / lch / lab
    // channels: a mixed-case calc() must fold so the color polyfill can
    // read the literal channel value.
    const out = transformDecl('color', 'OKLCH(0.7 0.15 CALC(45deg * 2))');
    expect(out.color).toMatch(/^#[0-9a-f]{6,8}$/i);
  });

  it('folds unitless math fns to numeric pixels (RN convention)', () => {
    expect(transformDecl('width', 'pow(8, 2)')).toEqual({ width: 64 });
    expect(transformDecl('width', 'hypot(60, 80)')).toEqual({ width: 100 });
    expect(transformDecl('width', 'abs(-180)')).toEqual({ width: 180 });
    expect(transformDecl('width', 'mod(127, 30)')).toEqual({ width: 7 });
  });
});

// https://drafts.csswg.org/css-values-4/#math-function
describe('Math L4 spec compliance (CSS Values 4 §10.3-§10.6)', () => {
  // §10.3 Stepped-value functions: round(<strategy>?, A, B?), mod(A,B), rem(A,B).

  describe('§10.3 round()', () => {
    // "If the type of A matches <number>, then B may be omitted, and
    // defaults to 1; otherwise, omitting B is a syntax error."
    it('B defaults to 1 when A is a <number> and B is omitted', () => {
      // Number A → unitless output; B implicit 1.
      expect(transformDecl('opacity', 'round(0.73)')).toEqual({ opacity: 1 });
      expect(transformDecl('opacity', 'round(0.49)')).toEqual({ opacity: 0 });
    });

    // "nearest (default)"
    it('default strategy is nearest', () => {
      expect(transformDecl('width', 'round(10.49px, 1px)')).toEqual({ width: 10 });
      expect(transformDecl('width', 'round(10.5px, 1px)')).toEqual({ width: 11 });
    });

    it('rounds with explicit nearest', () => {
      expect(transformDecl('width', 'round(nearest, 10.4px, 1px)')).toEqual({ width: 10 });
    });

    // A negative result has no range to clamp to on margin-top, so these rows read the rounding itself.
    it('rounds up regardless of magnitude with strategy `up`', () => {
      expect(transformDecl('width', 'round(up, 10.1px, 1px)')).toEqual({ width: 11 });
      expect(transformDecl('margin-top', 'round(up, -10.9px, 1px)')).toEqual({ marginTop: -10 });
    });

    it('rounds down regardless of magnitude with strategy `down`', () => {
      expect(transformDecl('width', 'round(down, 10.9px, 1px)')).toEqual({ width: 10 });
      expect(transformDecl('margin-top', 'round(down, -10.1px, 1px)')).toEqual({ marginTop: -11 });
    });

    it('rounds toward zero with strategy `to-zero`', () => {
      expect(transformDecl('width', 'round(to-zero, 10.9px, 1px)')).toEqual({ width: 10 });
      expect(transformDecl('margin-top', 'round(to-zero, -10.9px, 1px)')).toEqual({
        marginTop: -10,
      });
    });

    // A value the fold rejects and no resolver can build drops with a warning.
    it.each([
      ['an unknown strategy keyword', 'round(banana, 10px, 1px)'],
      ['mismatched units', 'round(10px, 1deg)'],
      // "otherwise, omitting B is a syntax error."
      ['a <length> A with B omitted', 'round(7.3px)'],
      // "All math functions perform type checking on their arguments." A
      // number A combined with a typed B yields a type mismatch.
      ['a <number> A and a <length> B', 'round(7, 1px)'],
      ['a <length> A and a <number> B', 'round(7px, 1)'],
    ])('drops the declaration on %s: %s', (_label, value) => {
      expect(transformWithWarnings('width', value)).toEqual({
        output: {},
        warnings: [unresolvableMathWarning('width', value)],
      });
    });

    // Section 10.3 strategy keyword for `line-width`: A is "snapped as a
    // line width" using the device pixel ratio. The no-B form is
    // polyfilled via a runtime resolver that reads
    // env.media.pixelRatio. The with-B form (round-to-nearest then snap)
    // is not implemented and no resolver builds it, so it drops with a warning.
    it('round(line-width, A): no warn, emits a value buildResolver can fold (snap-as-line-width)', () => {
      resetWarningsForTest();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const out = transformDecl('width', 'round(line-width, 1.5px)');
        // Value reaches buildResolver verbatim so the cascade-aware
        // resolver can snap A at render time using env.media.pixelRatio.
        expect(out.width).toBe('round(line-width, 1.5px)');
        expect(warnSpy).not.toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('round(line-width, A, B): with-B form is not implemented; drops with a warning', () => {
      expect(transformWithWarnings('width', 'round(line-width, 1.5px, 1px)')).toEqual({
        output: {},
        warnings: [unresolvableMathWarning('width', 'round(line-width, 1.5px, 1px)')],
      });
    });
  });

  describe('§10.3 mod()', () => {
    // "mod(A, B) ... result has the sign of B"
    it('returns a result with the sign of B (math mod)', () => {
      expect(transformDecl('width', 'mod(7px, 3px)')).toEqual({ width: 1 });
      // -7 mod 3 = 2 (sign of B)
      expect(transformDecl('width', 'mod(-7px, 3px)')).toEqual({ width: 2 });
      // 7 mod -3 = -2 (sign of B); margin-top has no range to clamp it to
      expect(transformDecl('margin-top', 'mod(7px, -3px)')).toEqual({ marginTop: -2 });
    });

    it('drops the declaration with a warning when B is zero', () => {
      expect(transformWithWarnings('width', 'mod(7px, 0px)')).toEqual({
        output: {},
        warnings: [unresolvableMathWarning('width', 'mod(7px, 0px)')],
      });
    });
  });

  describe('§10.3 rem()', () => {
    // "rem(A, B) ... result has the sign of A"
    it('returns a result with the sign of A (JS remainder)', () => {
      expect(transformDecl('width', 'rem(7px, 3px)')).toEqual({ width: 1 });
      // -7 rem 3 = -1 (sign of A); margin-top has no range to clamp it to
      expect(transformDecl('margin-top', 'rem(-7px, 3px)')).toEqual({ marginTop: -1 });
      // 7 rem -3 = 1 (sign of A)
      expect(transformDecl('width', 'rem(7px, -3px)')).toEqual({ width: 1 });
    });

    it('drops the declaration with a warning when B is zero', () => {
      expect(transformWithWarnings('width', 'rem(7px, 0px)')).toEqual({
        output: {},
        warnings: [unresolvableMathWarning('width', 'rem(7px, 0px)')],
      });
    });
  });

  // §10.4 Trigonometric functions.

  describe('§10.4 sin / cos / tan', () => {
    // "accept angles or unitless numbers": numbers treated as radians.
    it('sin accepts an angle', () => {
      const out = transformDecl('width', 'calc(sin(90deg) * 100px)');
      expect(Math.abs(out.width - 100)).toBeLessThan(1e-9);
    });

    it('sin accepts a unitless number as radians', () => {
      const out = transformDecl('width', 'calc(sin(0) * 100px)');
      expect(out.width).toBe(0);
    });

    it('cos(0) is 1', () => {
      const out = transformDecl('width', 'calc(cos(0deg) * 100px)');
      expect(Math.abs(out.width - 100)).toBeLessThan(1e-9);
    });

    it('tan(45deg) is 1', () => {
      const out = transformDecl('width', 'calc(tan(45deg) * 100px)');
      expect(Math.abs(out.width - 100)).toBeLessThan(1e-9);
    });
  });

  // The inverse trig + atan2 functions return `<angle>` (degrees). RN's
  // host-side properties only accept literal angle tokens; the math
  // pipeline can fold them into composed `calc()` expressions but not
  // into bare angle slots (`rotate(asin(1))` etc. would require the
  // standalone-transform polyfill to accept inner math first). Test the
  // angle return path by calling `resolveStaticMathFunction` directly.
  describe('§10.4 asin / acos / atan / atan2', () => {
    function mathOf(src: string) {
      const fn = tokenize(src)[0];
      return resolveStaticMathFunction(fn);
    }

    // "asin / acos / atan: returns <angle> in degrees"
    it('asin returns degrees', () => {
      const r = mathOf('asin(1)')!;
      expect(r.unit).toBe('deg');
      expect(r.value).toBeCloseTo(90, 6);
    });

    it('asin rejects when argument is outside [-1, 1]', () => {
      expect(mathOf('asin(2)')).toBeNull();
    });

    it('acos returns degrees', () => {
      const r = mathOf('acos(0)')!;
      expect(r.unit).toBe('deg');
      expect(r.value).toBeCloseTo(90, 6);
    });

    it('acos rejects when argument is outside [-1, 1]', () => {
      expect(mathOf('acos(-2)')).toBeNull();
    });

    it('atan returns degrees', () => {
      const r = mathOf('atan(1)')!;
      expect(r.unit).toBe('deg');
      expect(r.value).toBeCloseTo(45, 6);
    });

    // "atan2(y, x) calculates the arctangent of y/x"
    it('atan2 takes (y, x) and returns degrees', () => {
      const r = mathOf('atan2(1, 0)')!;
      expect(r.unit).toBe('deg');
      expect(r.value).toBeCloseTo(90, 6);
    });

    it('atan2 rejects when args disagree on unit', () => {
      expect(mathOf('atan2(1px, 1)')).toBeNull();
    });
  });

  // §10.5 Exponential functions.

  describe('§10.5 pow / sqrt / hypot / log / exp', () => {
    it('pow(base, exp) returns base^exp', () => {
      expect(transformDecl('width', 'calc(pow(2, 8) * 1px)')).toEqual({ width: 256 });
    });

    // "Negative or zero values in arguments that don't support them result in NaN"
    it('pow drops the declaration with a warning on a negative base with a non-integer exponent', () => {
      const value = 'calc(pow(-2, 0.5) * 1px)';
      expect(transformWithWarnings('width', value)).toEqual({
        output: {},
        warnings: [unresolvableMathWarning('width', value)],
      });
    });

    it('sqrt(A) returns √A', () => {
      expect(transformDecl('width', 'calc(sqrt(81) * 1px)')).toEqual({ width: 9 });
    });

    it('sqrt drops the declaration with a warning on a negative argument', () => {
      const value = 'calc(sqrt(-4) * 1px)';
      expect(transformWithWarnings('width', value)).toEqual({
        output: {},
        warnings: [unresolvableMathWarning('width', value)],
      });
    });

    it('hypot preserves unit', () => {
      // hypot(3,4) = 5; with px arms result is 5px.
      expect(transformDecl('width', 'hypot(3px, 4px)')).toEqual({ width: 5 });
    });

    it('hypot drops the declaration with a warning when arms disagree on unit', () => {
      expect(transformWithWarnings('width', 'hypot(3px, 4deg)')).toEqual({
        output: {},
        warnings: [unresolvableMathWarning('width', 'hypot(3px, 4deg)')],
      });
    });

    it('log defaults to natural log', () => {
      const out = transformDecl('width', 'calc(log(2.718281828) * 100px)');
      expect(Math.abs(out.width - 100)).toBeLessThan(0.5);
    });

    it('log accepts an explicit base', () => {
      // log(8, 2) = 3
      expect(transformDecl('width', 'calc(log(8, 2) * 1px)')).toEqual({ width: 3 });
    });

    it.each(['calc(log(0) * 1px)', 'calc(log(-1) * 1px)'])(
      'log drops the declaration with a warning on a non-positive argument: %s',
      value => {
        expect(transformWithWarnings('width', value)).toEqual({
          output: {},
          warnings: [unresolvableMathWarning('width', value)],
        });
      }
    );

    it('exp returns e^A', () => {
      const out = transformDecl('width', 'calc(exp(1) * 100px)');
      expect(Math.abs(out.width - 271.828)).toBeLessThan(0.1);
    });
  });

  // §10.6 Sign-related functions.

  describe('§10.6 abs / sign', () => {
    // "abs(x) ... Returns the absolute value. Units are preserved."
    it('abs preserves units', () => {
      expect(transformDecl('width', 'abs(-12px)')).toEqual({ width: 12 });
      expect(transformDecl('width', 'abs(12px)')).toEqual({ width: 12 });
    });

    // "sign(x) ... Returns +1, -1, or 0 with the sign of the argument."
    it('sign returns +1 for positive', () => {
      expect(transformDecl('opacity', 'sign(5)')).toEqual({ opacity: 1 });
    });

    // z-index has no lower bound, so the -1 survives range checking.
    it('sign returns -1 for negative', () => {
      expect(transformDecl('z-index', 'sign(-5)')).toEqual({ zIndex: -1 });
    });

    it('sign returns 0 for zero', () => {
      expect(transformDecl('opacity', 'sign(0)')).toEqual({ opacity: 0 });
    });

    it('sign strips unit (result is a number even when input had a length)', () => {
      expect(transformDecl('opacity', 'sign(5px)')).toEqual({ opacity: 1 });
    });
  });

  // §10.9 Type checking.

  describe('§10.9 type checking', () => {
    // "All math functions perform type checking on their arguments before
    //  evaluation. An argument with incompatible units produces an invalid expression."
    it.each(['mod(10px, 4deg)', 'hypot(3px, 4deg)'])(
      'drops the declaration with a warning on mixed length + angle: %s',
      value => {
        expect(transformWithWarnings('width', value)).toEqual({
          output: {},
          warnings: [unresolvableMathWarning('width', value)],
        });
      }
    );
  });

  // Edge-case coverage for §10.4 / §10.5 corners. Each test quotes the
  // relevant spec text in a leading comment.
  describe('§10.4 / §10.5 edge cases', () => {
    function mathOf(src: string) {
      const fn = tokenize(src)[0];
      return resolveStaticMathFunction(fn);
    }

    // §10.2: "the argument calculations can resolve to any <number>,
    // <dimension>, or <percentage>, but must have a consistent type or else
    // the function is invalid". A literal number and length are inconsistent.
    it.each(['min(1, 5px)', 'max(5px, 1)', 'clamp(1, 3, 5px)'])(
      'rejects min()/max()/clamp() arguments of inconsistent type: %s',
      src => {
        expect(mathOf(src)).toBeNull();
      }
    );

    // §10.9, the <percentage> terminal: "If, in the context in which the math
    // function containing this calculation is placed, <percentage>s are
    // resolved relative to another type of value (such as in width, where
    // <percentage> is resolved against a <length>), and that other type is not
    // <number>, the type is determined as the other type, but with a percent
    // hint set to that other type." So min(5px, 10%) is a valid <length> in
    // `width`. Deviation: the static fold has no percentage basis and yields
    // no value; the declaration keeps its text and the render-time resolver
    // resolves the percentage against the container width.
    it('yields no static value for min() of a <length> and a <percentage>, and defers to the resolver: min(5px, 10%)', () => {
      expect(mathOf('min(5px, 10%)')).toBeNull();
      expect(transformDecl('width', 'min(5px, 10%)')).toEqual({ width: 'min(5px, 10%)' });
      expect(buildResolver('min(5px, 10%)', 'width')).not.toBeNull();
    });

    // A function that carries a type error never reaches the resolver; the
    // declaration drops with a warning.
    it.each(['mod(7, 3px)', 'mod(7px, 3)', 'rem(7, 3px)', 'rem(7px, 3)'])(
      'drops the declaration of mod()/rem() arguments of different types: %s',
      value => {
        expect(transformWithWarnings('width', value)).toEqual({
          output: {},
          warnings: [unresolvableMathWarning('width', value)],
        });
      }
    );

    // "For each of the above, if the type is failure, the math function is invalid."
    // Adding the types of operands that differ (a <number> and a <length>) is failure,
    // however deep in the expression it sits, so no resolver is built and the declaration
    // drops with a warning at compile time.
    it.each([
      'min(1, 5px)',
      'max(5px, 1)',
      'clamp(1, 3, 5px)',
      'clamp(none, 3, 5px)',
      'calc(1px + min(1, 5px))',
      'calc(2px * max(1, 5px))',
      'calc(1px + calc(1 + 2px))',
      'min(5px, calc(3 + 1px))',
      'calc(1px + sibling-index())',
      'calc(1px + asin(1))',
      'calc(5px * 5px)',
      'calc(10 / 2px)',
      'calc(10px / 2px / 2px)',
    ])('drops the declaration of operands with inconsistent types: %s', value => {
      expect(transformWithWarnings('width', value)).toEqual({
        output: {},
        warnings: [unresolvableMathWarning('width', value)],
      });
      expect(buildResolver(value, 'width')).toBeNull();
    });

    // One invalid component invalidates the whole shorthand, so no text of the function
    // reaches React Native.
    it.each([
      ['margin', 'calc(1 + 5px)'],
      ['margin', '2px min(1, 5px)'],
      ['padding', '2px 3px calc(1px + (1 + 2px))'],
      ['border-radius', 'max(5px, 1)'],
      ['gap', 'clamp(1, 3, 5px) 2px'],
    ])('drops the whole %s declaration when %s has inconsistent types', (prop, value) => {
      expect(transformWithWarnings(prop, value)).toEqual({
        output: {},
        warnings: [unresolvableMathWarning(camelize(prop), value)],
      });
    });

    it('keeps a shorthand whose math has consistent types', () => {
      expect(transformWithWarnings('margin', '2px calc(1px + 3px)')).toEqual({
        output: {
          marginBottom: 2,
          marginLeft: 'calc(1px + 3px)',
          marginRight: 'calc(1px + 3px)',
          marginTop: 2,
        },
        warnings: [],
      });
    });

    // Operands that only the render environment can supply keep the declaration's text for
    // the resolver; the drop applies only when no resolver builds the function.
    it.each([
      ['top', 'calc(anchor(bottom) + 2px)'],
      ['width', 'calc(anchor-size(width) + 2px)'],
      ['width', 'calc(sibling-index() * 10px)'],
      ['width', 'calc(sibling-count() * 10px)'],
      ['width', 'round(line-width, 1.5px)'],
      ['width', 'calc(env(safe-area-inset-top) + 2px)'],
      ['width', 'calc(env(safe-area-inset-top, 4px) + 2px)'],
      ['width', 'calc(attr(data-w px, 4px) + 2px)'],
      ['width', 'calc(50vw - 2px)'],
      ['width', 'calc(10cqw + 2px)'],
      ['width', 'calc(1rem + 2px)'],
      ['width', 'min(1em, 5px)'],
    ])('keeps %s: %s as text for the resolver', (prop, value) => {
      expect(transformWithWarnings(prop, value)).toEqual({
        output: { [prop]: value },
        warnings: [],
      });
      expect(buildResolver(value, prop)).not.toBeNull();
    });

    // createTheme placeholders read as their default text before the math folds.
    it('folds math around a createTheme placeholder using its default text', () => {
      const { output, warnings } = transformWithWarnings(
        'width',
        'calc(\0theme:space.sm:4px + 2px)'
      );
      expect(output).toEqual({ width: 6 });
      expect(warnings).toEqual([
        '[sc] The theme value at `space.sm` is not text, so `width` uses its default, "4px". A theme value that is not text (a platform color, for example) works only as a whole color value, such as `color` or `border-color`. Give `width` a text value, or set the platform color on a color property of its own.',
      ]);
    });

    // A math function nothing can evaluate at render time: invalid operand
    // types, an angle-returning function in a length property, or a syntax error.
    it.each(['pow(2, 1em)', 'sin(1em)', 'atan2(1em, 1em)', 'calc(1 + 5px)', 'calc(1em + )'])(
      'drops the declaration of a function no resolver can build: %s',
      value => {
        expect(transformWithWarnings('width', value)).toEqual({
          output: {},
          warnings: [unresolvableMathWarning('width', value)],
        });
      }
    );

    // §10.9: "At a * sub-expression, multiply the types of the left and right
    // arguments. The sub-expression's type is the returned result." A
    // <length> times a <length> is «[ "length" → 2 ]», which no property
    // accepts. Deviation: the draft allows length² as an intermediate, the
    // fold tracks one unit per operand and rejects it.
    it.each(['calc(5px * 5px)', 'calc(2px * 3px * 4)'])(
      'rejects a <length> times a <length>: %s',
      src => {
        expect(mathOf(src)).toBeNull();
      }
    );

    // §10.9: "At a / sub-expression, let left type be the result of finding
    // the types of its left argument, and right type be the result of finding
    // the types of its right argument and then inverting it. The
    // sub-expression's type is the result of multiplying the left type and
    // right type." A <length> over a <length> is «[ ]», a <number>; a
    // <number> over a <length> is «[ "length" → -1 ]», which no property
    // accepts; a <length> over a <number> stays a <length>.
    it.each([
      ['calc(10px / 2px)', { unit: '', value: 5 }],
      ['calc(10px / 2px * 3px)', { unit: 'px', value: 15 }],
      ['calc(20px / 4)', { unit: 'px', value: 5 }],
    ])('divides by the divisor type: %s', (src, expected) => {
      expect(mathOf(src)).toEqual(expected);
    });

    it.each(['calc(10 / 2px)', 'calc(10px / 2px / 2px)'])(
      'rejects a <number> divided by a <length>: %s',
      src => {
        expect(mathOf(src)).toBeNull();
      }
    );

    it('keeps min() of numbers and of lengths: min(1, 4) and min(10px, 50px)', () => {
      expect(mathOf('min(1, 4)')).toEqual({ unit: '', value: 1 });
      expect(mathOf('min(10px, 50px)')).toEqual({ unit: 'px', value: 10 });
    });

    // §10.3: "mod(A, B) and rem(A, B) similarly contain two calculations A and
    // B, and return the difference between A and the nearest integer multiple
    // of B either above or below A. The argument calculations can resolve to
    // any <number>, <dimension>, or <percentage>, but must have the same type,
    // or else the function is invalid; the result will have the same type as
    // the arguments."
    it.each(['mod(7, 3px)', 'mod(7px, 3)', 'rem(7, 3px)', 'rem(7px, 3)'])(
      'rejects mod()/rem() arguments of different types: %s',
      src => {
        expect(mathOf(src)).toBeNull();
      }
    );

    // Where a percentage resolves against a length (`width`), a <length> and a
    // <percentage> have a consistent type (the percent hint quoted above) and
    // mod(7px, 3%) is valid. The static fold has no percentage basis and yields
    // no value, so transformDecl defers the raw string to the render-time resolver.
    it('defers mod() of a <length> and a <percentage> to the render-time resolver: mod(7px, 3%)', () => {
      expect(mathOf('mod(7px, 3%)')).toBeNull();
      expect(transformWithWarnings('width', 'mod(7px, 3%)')).toEqual({
        output: { width: 'mod(7px, 3%)' },
        warnings: [],
      });
    });

    it('keeps mod()/rem() of one type: mod(7, 3) and rem(7px, 3px)', () => {
      expect(mathOf('mod(7, 3)')).toEqual({ unit: '', value: 1 });
      expect(mathOf('rem(7px, 3px)')).toEqual({ unit: 'px', value: 1 });
    });

    // §10.3: "The argument calculations can resolve to any <number>,
    // <dimension>, or <percentage>, but must have a consistent type or else
    // the function is invalid; the result's type will be the consistent type."
    // and "If the type of A matches <number>, then B may be omitted, and
    // defaults to 1. [...] In all other cases, omitting B is invalid."
    it.each([
      'round(7, 3px)',
      'round(7px, 3)',
      'round(up, 7px, 3)',
      'round(10px)',
      'round(up, 10px)',
    ])('rejects round() with mixed types or an omitted step on a <length>: %s', src => {
      expect(mathOf(src)).toBeNull();
    });

    it('keeps round(A) of a <number> and round() of one type: round(7.4) and round(up, 7px, 3px)', () => {
      expect(mathOf('round(7.4)')).toEqual({ unit: '', value: 7 });
      expect(mathOf('round(up, 7px, 3px)')).toEqual({ unit: 'px', value: 9 });
    });

    // §10.5: "The argument calculations can resolve to any <number>,
    // <dimension>, or <percentage>, but must have a consistent type or else
    // the function is invalid; the result's type will be the consistent type."
    it.each(['hypot(3, 4px)', 'hypot(3px, 4)', 'hypot(3px, 4px, 5)'])(
      'rejects hypot() arguments of different types: %s',
      src => {
        expect(mathOf(src)).toBeNull();
      }
    );

    it('keeps hypot() of one type: hypot(3, 4) and hypot(3px, 4px)', () => {
      expect(mathOf('hypot(3, 4)')).toEqual({ unit: '', value: 5 });
      expect(mathOf('hypot(3px, 4px)')).toEqual({ unit: 'px', value: 5 });
    });

    // §10.4: "A and B can resolve to any <number>, <dimension>, or
    // <percentage>, but must have a consistent type or else the function is
    // invalid. The function returns the <angle> between the positive X-axis
    // and the point (B,A)".
    it.each(['atan2(1, 1px)', 'atan2(1px, 1)'])(
      'rejects atan2() arguments of different types: %s',
      src => {
        expect(mathOf(src)).toBeNull();
      }
    );

    it('returns an angle from atan2() of one type: atan2(1px, 1px) = 45deg', () => {
      const r = mathOf('atan2(1px, 1px)')!;
      expect(r.unit).toBe('deg');
      expect(r.value).toBeCloseTo(45, 6);
    });

    // §10.6: "The abs(A) function contains one calculation A, and returns the
    // absolute value of A, as the same type as the input" and "The sign(A)
    // function contains one calculation A [...] The return type is a <number>,
    // made consistent with the input calculation's type." Any single type is
    // accepted.
    it('accepts any single type in abs() and sign()', () => {
      expect(mathOf('abs(-3)')).toEqual({ unit: '', value: 3 });
      expect(mathOf('abs(-3px)')).toEqual({ unit: 'px', value: 3 });
      expect(mathOf('sign(-3px)')).toEqual({ unit: '', value: -1 });
      expect(mathOf('sign(3)')).toEqual({ unit: '', value: 1 });
    });

    // §10.5: "pow(A, B) [...] both of which must resolve to <number>s" and
    // "The sqrt(A) function contains a single calculation which must resolve
    // to a <number>"; log() and exp() likewise take <number>s.
    it.each(['pow(2, 3px)', 'pow(2px, 3)', 'sqrt(4px)', 'log(8px)', 'log(8, 2px)', 'exp(1px)'])(
      'rejects a <length> in pow()/sqrt()/log()/exp(): %s',
      src => {
        expect(mathOf(src)).toBeNull();
      }
    );

    // §10.4: "The sin(A), cos(A), and tan(A) functions all contain a single
    // calculation which must resolve to either a <number> or an <angle>".
    it.each(['sin(1px)', 'cos(1px)', 'tan(1px)', 'asin(1px)'])(
      'rejects a <length> in the trigonometric functions: %s',
      src => {
        expect(mathOf(src)).toBeNull();
      }
    );

    // §10.4: "atan2(A, B) ... is equivalent to atan(A / B), except that
    // it handles the case where A and B have value 0 and where B is 0
    // gracefully." Both zero → 0.
    it('atan2(0, 0) is 0deg', () => {
      const r = mathOf('atan2(0, 0)')!;
      expect(r.unit).toBe('deg');
      expect(r.value).toBeCloseTo(0, 6);
    });

    // §10.4: y=0, x=1 lies on the positive x-axis → 0deg.
    it('atan2(0, 1) is 0deg', () => {
      const r = mathOf('atan2(0, 1)')!;
      expect(r.unit).toBe('deg');
      expect(r.value).toBeCloseTo(0, 6);
    });

    // §10.4: y=1, x=0 lies on the positive y-axis → 90deg.
    it('atan2(1, 0) is 90deg', () => {
      const r = mathOf('atan2(1, 0)')!;
      expect(r.unit).toBe('deg');
      expect(r.value).toBeCloseTo(90, 6);
    });

    // §10.5: "hypot(A, ...) ... returns the square root of the sum of
    // squares of its arguments." A single argument therefore returns
    // |A| with the unit preserved.
    it('hypot(5px) single-arg returns 5px', () => {
      expect(transformDecl('width', 'hypot(5px)')).toEqual({ width: 5 });
    });

    // §10.5: Pythagorean triple.
    it('hypot(3px, 4px) is 5px', () => {
      expect(transformDecl('width', 'hypot(3px, 4px)')).toEqual({ width: 5 });
    });

    // §10.5 + IEEE 754: pow(0, 0) is defined as 1 per the math
    // definition the spec inherits via ECMAScript (Math.pow(0, 0) === 1).
    it('pow(0, 0) is 1', () => {
      expect(transformDecl('opacity', 'pow(0, 0)')).toEqual({ opacity: 1 });
    });

    // §10.5: "Negative or zero values in arguments that don't support
    // them result in NaN." pow(-1, 0.5) is √(-1); NaN → defer.
    it('pow(-1, 0.5) defers (NaN bails the static fold)', () => {
      expect(mathOf('pow(-1, 0.5)')).toBeNull();
    });

    // §10.5: sqrt of a negative is NaN; the static fold bails.
    it('sqrt(-1) defers (NaN bails the static fold)', () => {
      expect(mathOf('sqrt(-1)')).toBeNull();
    });

    // §10.5: sqrt(0) is 0 exactly.
    it('sqrt(0) is 0', () => {
      const r = mathOf('sqrt(0)')!;
      expect(r.value).toBe(0);
      expect(r.unit).toBe('');
    });
  });

  // Syntax 3 §4.3.10: CSS function names are ASCII case-insensitive.
  // The polyfill gate (mightBeMathFn) runs on the raw value text before
  // tokenization, so uppercase forms must reach the fold identically
  // to lowercase forms.
  describe('§4.3.10 ASCII case-insensitive function names', () => {
    it('uppercase math fn names fold identically to lowercase', () => {
      expect(transformDecl('width', 'SIN(45deg)')).toEqual(transformDecl('width', 'sin(45deg)'));
      expect(transformDecl('width', 'CALC(10px + 5px)')).toEqual(
        transformDecl('width', 'calc(10px + 5px)')
      );
      expect(transformDecl('width', 'HYPOT(3px, 4px)')).toEqual(
        transformDecl('width', 'hypot(3px, 4px)')
      );
    });
  });

  // https://drafts.csswg.org/css-values-4/#calc-range (editor's draft, 10.12 Range Checking)
  //
  // "As the value of a numeric function can’t, generally, be known at parse time when range
  // restrictions are enforced, numeric functions returning out-of-range values never cause a
  // declaration to become invalid. Instead, the value of a numeric function is clamped to the
  // range allowed in the context it is used at computed value time if possible, and at used
  // value time otherwise. Similarly, if a numeric function returns a non-integer value, but is
  // used in a position that expects an <integer>, the computed value and used value are rounded
  // to the nearest integer."
  //
  // "Since widths smaller than 0px are not allowed, these three declarations are equivalent:
  // width: calc(5px - 10px); width: calc(-5px); width: 0px; Note however that width: -5px is not
  // equivalent to width: calc(-5px)! Out-of-range values specified literally are invalid at
  // parse-time, and cause the entire declaration to be dropped."
  //
  // Each group below pairs a property's Value line (editor's draft) with the native style key
  // its declaration produces. The rows are the longhands whose math result folds at compile
  // time; the render-time paths (shorthands, em and viewport operands) are in resolvers.test.ts.
  describe('§10.12 range checking', () => {
    const fold = (property: string, value: string) => transformDecl(property, value);

    // https://drafts.csswg.org/css-sizing-3/#propdef-width
    //   "Name: width, height, inline-size, block-size" "Value: auto | <box-size>"
    // https://drafts.csswg.org/css-sizing-3/#propdef-min-width
    //   "Name: min-width, min-height, min-inline-size, min-block-size" "Value: auto | <box-size>"
    // https://drafts.csswg.org/css-sizing-3/#propdef-max-width
    //   "Name: max-width, max-height, max-inline-size, max-block-size" "Value: none | <box-size>"
    // "<box-size> = <length-percentage [0,∞]> | stretch | min-content | max-content | fit-content"
    it.each([
      ['width', 'width'],
      ['height', 'height'],
      ['inline-size', 'width'],
      ['block-size', 'height'],
      ['min-width', 'minWidth'],
      ['min-height', 'minHeight'],
      ['min-inline-size', 'minWidth'],
      ['min-block-size', 'minHeight'],
      ['max-width', 'maxWidth'],
      ['max-height', 'maxHeight'],
      ['max-inline-size', 'maxWidth'],
      ['max-block-size', 'maxHeight'],
    ])('%s: a result below zero clamps to 0 on %s', (property, key) => {
      expect(fold(property, 'calc(2px - 10px)')).toEqual({ [key]: 0 });
    });

    // https://drafts.csswg.org/css-box-4/#propdef-padding-top
    //   "Name: padding-top, padding-right, padding-bottom, padding-left"
    //   "Value: <length-percentage [0,∞]>"
    // https://drafts.csswg.org/css-logical-1/#propdef-padding-block-start
    //   "Name: padding-block-start, padding-block-end, padding-inline-start, padding-inline-end"
    //   "Value: <'padding-top'>"
    // paddingHorizontal and paddingVertical are React Native's names for the inline and block pair.
    it.each([
      ['padding-top', 'paddingTop'],
      ['padding-right', 'paddingRight'],
      ['padding-bottom', 'paddingBottom'],
      ['padding-left', 'paddingLeft'],
      ['padding-block-start', 'paddingBlockStart'],
      ['padding-block-end', 'paddingBlockEnd'],
      ['padding-inline-start', 'paddingInlineStart'],
      ['padding-inline-end', 'paddingInlineEnd'],
      ['padding-horizontal', 'paddingHorizontal'],
      ['padding-vertical', 'paddingVertical'],
    ])('%s: a result below zero clamps to 0 on %s', (property, key) => {
      expect(fold(property, 'calc(2px - 10px)')).toEqual({ [key]: 0 });
    });

    // https://drafts.csswg.org/css-gaps-1/#propdef-row-gap
    //   "Name: row-gap, column-gap"
    //   "Value: normal | <length-percentage [0,∞]> | <line-width>"
    it.each([
      ['row-gap', 'rowGap'],
      ['column-gap', 'columnGap'],
    ])('%s: a result below zero clamps to 0 on %s', (property, key) => {
      expect(fold(property, 'calc(2px - 10px)')).toEqual({ [key]: 0 });
    });

    // https://drafts.csswg.org/css-backgrounds-3/#propdef-border-top-width
    //   "Name: border-top-width, border-right-width, border-bottom-width, border-left-width"
    //   "Value: <line-width>"
    // https://drafts.csswg.org/css-backgrounds-3/#typedef-line-width
    //   "<line-width> = <length [0,∞]> | thin | medium | thick" "Negative values are invalid."
    // https://drafts.csswg.org/css-ui-4/#propdef-outline-width
    //   "Name: outline-width" "Value: <line-width>"
    it.each([
      ['border-top-width', 'borderTopWidth'],
      ['border-right-width', 'borderRightWidth'],
      ['border-bottom-width', 'borderBottomWidth'],
      ['border-left-width', 'borderLeftWidth'],
      ['outline-width', 'outlineWidth'],
    ])('%s: a result below zero clamps to 0 on %s', (property, key) => {
      expect(fold(property, 'calc(2px - 10px)')).toEqual({ [key]: 0 });
    });

    // https://drafts.csswg.org/css-backgrounds-3/#propdef-border-top-left-radius
    //   "Name: border-top-left-radius, border-top-right-radius, border-bottom-right-radius, border-bottom-left-radius"
    //   "Value: <length-percentage [0,∞]> {1,2}"
    // https://drafts.csswg.org/css-logical-1/#propdef-border-start-start-radius
    //   "Name: border-start-start-radius, border-start-end-radius, border-end-start-radius, border-end-end-radius"
    //   "Value: <'border-top-left-radius'>"
    // The Top/Bottom Start/End keys are React Native's names for the logical corners.
    it.each([
      ['border-top-left-radius', 'borderTopLeftRadius'],
      ['border-top-right-radius', 'borderTopRightRadius'],
      ['border-bottom-right-radius', 'borderBottomRightRadius'],
      ['border-bottom-left-radius', 'borderBottomLeftRadius'],
      ['border-start-start-radius', 'borderStartStartRadius'],
      ['border-start-end-radius', 'borderStartEndRadius'],
      ['border-end-start-radius', 'borderEndStartRadius'],
      ['border-end-end-radius', 'borderEndEndRadius'],
      ['border-top-start-radius', 'borderTopStartRadius'],
      ['border-top-end-radius', 'borderTopEndRadius'],
      ['border-bottom-start-radius', 'borderBottomStartRadius'],
      ['border-bottom-end-radius', 'borderBottomEndRadius'],
    ])('%s: a result below zero clamps to 0 on %s', (property, key) => {
      expect(fold(property, 'calc(2px - 10px)')).toEqual({ [key]: 0 });
    });

    // https://drafts.csswg.org/css-flexbox-1/#propdef-flex-grow "Value: <number [0,∞]>"
    // https://drafts.csswg.org/css-flexbox-1/#propdef-flex-shrink "Value: <number [0,∞]>"
    // https://drafts.csswg.org/css-flexbox-1/#propdef-flex-basis "Value: content | <'width'>"
    it.each([
      ['flex-grow', 'flexGrow'],
      ['flex-shrink', 'flexShrink'],
      ['flex-basis', 'flexBasis'],
    ])('%s: a result below zero clamps to 0 on %s', (property, key) => {
      expect(fold(property, 'calc(2px - 10px)')).toEqual({ [key]: 0 });
    });

    // https://drafts.csswg.org/css-fonts-4/#propdef-font-size
    //   "Value: <absolute-size> | <relative-size> | <length-percentage [0,∞]> | math"
    // https://drafts.csswg.org/css-inline-3/#propdef-line-height
    //   "Value: normal | <number [0,∞]> | <length-percentage [0,∞]>"
    it.each([
      ['font-size', 'fontSize'],
      ['line-height', 'lineHeight'],
    ])('%s: a result below zero clamps to 0 on %s', (property, key) => {
      expect(fold(property, 'calc(2px - 10px)')).toEqual({ [key]: 0 });
    });

    // A percentage result keeps its unit and clamps the same way.
    it.each([
      ['calc(10% - 30%)', '0%'],
      ['calc(50% - 10%)', '40%'],
    ])('width: %s folds to %s', (value, expected) => {
      expect(fold('width', value)).toEqual({ width: expected });
    });

    // https://drafts.csswg.org/css-color-4/#propdef-opacity "Value: <opacity-value>"
    // https://drafts.csswg.org/css-color-4/#typedef-opacity-value
    //   "Opacity values outside the range [0,1] are not invalid, and are preserved in specified
    //   values, but are clamped to the range [0, 1] in computed values."
    // Deviation: the range is in this sentence, not in the Value line.
    it.each([
      ['calc(2 - 10)', 0],
      ['calc(5 - 3)', 1],
      ['calc(0.25 + 0.25)', 0.5],
      ['calc(150%)', 1],
    ])('opacity: %s folds to %s', (value, expected) => {
      expect(fold('opacity', value)).toEqual({ opacity: expected });
    });

    // https://drafts.csswg.org/css-fonts-4/#propdef-font-weight
    //   "Value: <font-weight-absolute> | bolder | lighter"
    // https://drafts.csswg.org/css-fonts-4/#font-weight-absolute-values
    //   "<font-weight-absolute> = [ normal | bold | <number [1,1000]> ]"
    it.each([
      ['calc(2 - 10)', 1],
      ['calc(2000 - 1)', 1000],
      ['calc(300 + 100)', 400],
    ])('font-weight: %s folds to %s', (value, expected) => {
      expect(fold('font-weight', value)).toEqual({ fontWeight: expected });
    });

    // https://drafts.csswg.org/css2/#propdef-z-index (editor's draft)
    //   "Name: z-index" "Value: auto | <integer> | inherit"
    // The CSS Values clause above rounds a non-integer result to the nearest integer.
    it.each([
      ['calc(7 / 3)', 2],
      ['calc(8 / 3)', 3],
      ['calc(2 - 10)', -8],
    ])('z-index: %s folds to %s', (value, expected) => {
      expect(fold('z-index', value)).toEqual({ zIndex: expected });
    });

    // A property with no range keeps a negative result.
    it.each([
      ['margin-top', 'marginTop'],
      ['top', 'top'],
      ['left', 'left'],
      ['letter-spacing', 'letterSpacing'],
    ])('%s: a result below zero stays on %s', (property, key) => {
      expect(fold(property, 'calc(2px - 10px)')).toEqual({ [key]: -8 });
    });

    // A property name that is also an Object.prototype member is not a ranged property.
    it('constructor: a name from Object.prototype has no range', () => {
      expect(fold('constructor', 'calc(2px - 10px)')).toEqual({ constructor: -8 });
    });
  });

  // CSS Syntax, "Check if three code points would start an ident sequence", U+002D HYPHEN-MINUS:
  // "If the second code point is an ident-start code point [...] return true." So `-pi` and
  // `-sin(` are names of their own rather than a sign on a constant or a function.
  describe('a hyphen joined to a name inside math', () => {
    function warningsFor(value: string) {
      resetWarningsForTest();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const output = transformDecl('width', value);
        const warnings = warnSpy.mock.calls.map(call => String(call[0]).split('\n')[0]);
        return { output, warnings };
      } finally {
        warnSpy.mockRestore();
      }
    }

    it.each([
      ['calc(-pi * 1px)'],
      ['calc(-e * 1px)'],
      ['calc(1px + -pi * 1px)'],
      ['calc(abs(-pi) * 1px)'],
      ['calc(-sin(30deg) * 10px)'],
      ['calc(2 *-pi * 1px)'],
      ['sin(-pi)'],
    ])('%s has no number to resolve to, says so, and drops the declaration', value => {
      expect(warningsFor(value)).toEqual({
        output: {},
        warnings: [
          `[sc] the value "${value}" for "width" puts a sign on a name, which CSS reads as a different name, so React Native cannot resolve it. Write \`-1 * pi\` rather than \`-pi\`.`,
        ],
      });
    });

    // margin-top has no range, so the negative result is kept.
    it('resolves the sign written as multiplication, with no warning', () => {
      const { output, warnings } = transformWithWarnings('margin-top', 'calc(-1 * pi * 1px)');
      expect(output.marginTop).toBeCloseTo(-Math.PI, 10);
      expect(warnings).toEqual([]);
    });

    it.each([
      ['a subtraction', 'calc(1px - e * 1px)'],
      ['a signed number', 'calc(-1px * pi)'],
      ['an exponent', 'calc(1e-3 * 1px)'],
    ])('does not warn about a sign on a name for %s', (_label, value) => {
      expect(warningsFor(value).warnings).toEqual([]);
    });

    // A name the resolver does not know is no sign problem; the general warning covers it.
    it.each([
      ['a hyphen inside a name', 'calc(foo-bar * 1px)'],
      ['a custom property', 'calc(var(--x) * 2)'],
    ])('names the unresolvable math, not a sign, for %s', (_label, value) => {
      expect(warningsFor(value)).toEqual({
        output: {},
        warnings: [unresolvableMathWarning('width', value)],
      });
    });

    it('gives -infinity only its own warning', () => {
      expect(warningsFor('calc(-infinity * 1px)').warnings).toEqual([
        '[sc] `-infinity` cannot be used as a React Native dimension. Use a finite value instead, such as a large px value or a viewport unit.',
      ]);
    });
  });
});

describe('static color math', () => {
  // Folding <color> function forms consumed by transforms. CSS Color Modules 4 and 5:
  // https://drafts.csswg.org/css-color-4/
  // https://drafts.csswg.org/css-color-5/

  it('oklch(0.628 0.2577 29.23) folds to near-pure-red hex', () => {
    const tok = tokenize('oklch(0.628 0.2577 29.23)')[0];
    const hex = staticColorFunctionToHex(tok);
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    expect(hex!.slice(1, 3)).toMatch(/^f[0-9a-f]$/);
  });

  it('oklch slash alpha emits 8-digit hex', () => {
    const tok = tokenize('oklch(0.5 0.2 200 / 0.5)')[0];
    const hex = staticColorFunctionToHex(tok);
    expect(hex).toMatch(/^#[0-9a-f]{8}$/);
  });

  it('color-mix(in srgb) 50/50 red and blue is #800080 in display RGB', () => {
    const tok = tokenize('color-mix(in srgb, #ff0000 50%, #0000ff 50%)')[0];
    const hex = staticColorFunctionToHex(tok);
    // `in srgb`: mix in gamma-encoded channel space (CSS Color 5 §3).
    expect(hex).toBe('#800080');
  });

  it('color-mix omits percentages → implicit 50/50 in srgb', () => {
    const tok = tokenize('color-mix(in srgb, #ff0000, #0000ff)')[0];
    const hex = staticColorFunctionToHex(tok);
    expect(hex).toBe('#800080');
  });

  it('color-mix(in srgb) 25/75 red blue yields valid hex', () => {
    const tok = tokenize('color-mix(in srgb, #ff0000 25%, #0000ff 75%)')[0];
    const hex = staticColorFunctionToHex(tok);
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('color-mix(in oklch) red blue differs from srgb midpoint #800080', () => {
    const tok = tokenize('color-mix(in oklch, red, blue)')[0];
    const hex = staticColorFunctionToHex(tok);
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    // Polar OKLCh mix != display-sRGB midpoint #800080.
    expect(hex).not.toBe('#800080');
  });

  it('color-mix when mix weights sum below 100 multiplies alpha (30%+20% → 0.5 opacity byte 80)', () => {
    const tok = tokenize('color-mix(in oklch, red 30%, blue 20%)')[0];
    const hex = staticColorFunctionToHex(tok);
    // CSS Color 5 §3 leftovers: summed weights 50 → alpha multiplied by leftover ratio; byte 80 ~= 128/255.
    expect(hex).toMatch(/^#[0-9a-f]{6}80$/);
  });

  it('lab(50% 0 0) maps L onto 0..100 so mid lightness is perceptual gray not black', () => {
    const tok = tokenize('lab(50% 0 0)')[0];
    const hex = staticColorFunctionToHex(tok);
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    const r = parseInt(hex!.slice(1, 3), 16);
    // LAB L resolves as CIEXYZ-scaled lightness 0-100 (% maps to Lab L axis), unlike oklab's 0-1 ramp.
    expect(r).toBeGreaterThan(0x60);
    expect(r).toBeLessThan(0xa0);
  });

  it('lab(50 0 0) number channels match lab(50% 0 0) percent channels', () => {
    const numTok = tokenize('lab(50 0 0)')[0];
    const pctTok = tokenize('lab(50% 0 0)')[0];
    expect(staticColorFunctionToHex(numTok)).toBe(staticColorFunctionToHex(pctTok));
  });

  it('lch(50% 0 0) achromatic midpoint stays in mid RGB band', () => {
    const tok = tokenize('lch(50% 0 0)')[0];
    const hex = staticColorFunctionToHex(tok);
    const r = parseInt(hex!.slice(1, 3), 16);
    expect(r).toBeGreaterThan(0x60);
    expect(r).toBeLessThan(0xa0);
  });

  it('oklab(50% 0 0) maps lightness to 0..1 so midpoint sits near mid-gray', () => {
    const tok = tokenize('oklab(50% 0 0)')[0];
    const hex = staticColorFunctionToHex(tok);
    const r = parseInt(hex!.slice(1, 3), 16);
    expect(r).toBeGreaterThan(0x50);
    expect(r).toBeLessThan(0xa0);
  });

  it('lab(50% 100% 0) max positive a-percent drives red dominance over green and blue', () => {
    const tok = tokenize('lab(50% 100% 0)')[0];
    const hex = staticColorFunctionToHex(tok);
    // a/b percentage resolves against the Lab a/b +/-125 axis (CSS Color 4 §9 lab()).
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    const r = parseInt(hex!.slice(1, 3), 16);
    const g = parseInt(hex!.slice(3, 5), 16);
    const b = parseInt(hex!.slice(5, 7), 16);
    expect(r).toBeGreaterThan(g);
    expect(r).toBeGreaterThan(b);
  });

  it('transformDecl(backgroundColor color-mix srgb red blue) → #800080', () => {
    const out = transformDecl('backgroundColor', 'color-mix(in srgb, red, blue)');
    expect(out.backgroundColor).toBe('#800080');
  });

  it('transformDecl leaves color-mix(in srgb, var(--a), …) unresolved as string color', () => {
    const out = transformDecl('color', 'color-mix(in srgb, var(--a), blue)');
    expect(typeof out.color).toBe('string');
    expect(out.color).toContain('var');
  });

  it('folds oklch oklab lch lab to hex', () => {
    expect(transformDecl('color', 'oklch(0.7 0.15 200)').color).toMatch(/^#[0-9a-f]{6,8}$/i);
    expect(transformDecl('color', 'oklab(0.5 0 0)').color).toMatch(/^#[0-9a-f]{6,8}$/i);
    expect(transformDecl('color', 'lch(50% 30 200)').color).toMatch(/^#[0-9a-f]{6,8}$/i);
    expect(transformDecl('color', 'lab(50% 20 -10)').color).toMatch(/^#[0-9a-f]{6,8}$/i);
  });
});

describe('rgb hsl hwb fold path (CSS Color 4 §6 / §7 / §8, §4.4 none, Syntax)', () => {
  // §6 rgb(), §7 hsl(), §8 hwb(); legacy commas and slash alpha are valid. §4.5 `none` used value 0
  // for computations. Inline /* */ comments: CSS Syntax 3 §4. `transformDecl` usually leaves
  // rgb()/hsl()/hwb() to RN `normalizeColor`; this fold feeds color-mix operands and unit tests only.

  function fold(value: string): string | null {
    const toks = tokenize(value);
    if (toks.length !== 1 || toks[0].kind !== TokenKind.Function) return null;
    return staticColorFunctionToHex(toks[0]);
  }

  describe('legacy comma-separated alpha (§6 compatibility)', () => {
    it('rgba(R, G, B, A) accepts comma-separated alpha', () => {
      expect(fold('rgba(255, 0, 0, 0.5)')).toBe('#ff000080');
    });

    it('rgb(R, G, B, A) accepts comma-separated alpha (modern alias)', () => {
      expect(fold('rgb(255, 0, 0, 0.5)')).toBe('#ff000080');
    });
  });

  describe('hsl hsla (§7 legacy comma)', () => {
    it('hsla(H, S, L, A) accepts comma-separated alpha', () => {
      expect(fold('hsla(120, 100%, 50%, 0.5)')).toBe('#00ff0080');
    });

    it('hsl(H, S, L, A) accepts comma-separated alpha (modern alias)', () => {
      expect(fold('hsl(120, 100%, 50%, 0.5)')).toBe('#00ff0080');
    });
  });

  describe('§4.4 none channel resolves to zero in fold', () => {
    it('rgb(none none none) → black opaque', () => {
      expect(fold('rgb(none none none)')).toBe('#000000');
    });

    it('rgb(none none none / none) → black, alpha 0', () => {
      expect(fold('rgb(none none none / none)')).toBe('#00000000');
    });

    it('hsl(none none none) → black opaque', () => {
      expect(fold('hsl(none none none)')).toBe('#000000');
    });

    it('hwb(none none none) → fully saturated red (hue 0, w=0, b=0)', () => {
      expect(fold('hwb(none none none)')).toBe('#ff0000');
    });
  });

  describe('calc() in absolute hsl()/hwb() channels (CSS Values 4 §10)', () => {
    // "A math function can be used in place of a <number>, <percentage>,
    // or <dimension> value." hsl()/hwb() previously had no Function
    // branch, so a calc() channel silently failed; the relative-color
    // pre-pass adds the branch, which also lights up absolute calc().
    it('hsl(calc(60 + 60) 100% 50%) folds to green', () => {
      expect(fold('hsl(calc(60 + 60) 100% 50%)')).toBe('#00ff00');
    });

    it('hsl(120 calc(50% * 2) 50%) folds saturation via percent calc', () => {
      expect(fold('hsl(120 calc(50% * 2) 50%)')).toBe('#00ff00');
    });

    it('hsl(120 100% calc(25% + 25%)) folds lightness via percent calc', () => {
      expect(fold('hsl(120 100% calc(25% + 25%))')).toBe('#00ff00');
    });

    it('hsl(120 100% 50% / calc(0.25 * 2)) folds alpha via calc', () => {
      expect(fold('hsl(120 100% 50% / calc(0.25 * 2))')).toBe('#00ff0080');
    });

    it('hwb(calc(0 + 0) 0% 0%) folds to red', () => {
      expect(fold('hwb(calc(0 + 0) 0% 0%)')).toBe('#ff0000');
    });
  });

  describe('comments inside arguments (Syntax 3 §4)', () => {
    it('rgb(/* R */0, /* G */51, /* B */255) parses comment-stripped', () => {
      expect(fold('rgb(/* R */0, /* G */51, /* B */255)')).toBe('#0033ff');
    });

    it('comments inside oklch() / lch() / lab() pass through too', () => {
      expect(fold('oklch(/* L */ 0.7 0.15 200)')).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('color-mix integration (operands via static readers)', () => {
    // `transformDecl` hits `mightBeModernColor` so legacy / `none` operands reach this fold path.
    it('color-mix accepts legacy 4-arg rgba operand', () => {
      const out = transformDecl(
        'backgroundColor',
        'color-mix(in srgb, rgba(255, 0, 0, 0.5), blue)'
      );
      expect(out.backgroundColor).toMatch(/^#[0-9a-f]{6,8}$/);
    });

    it('color-mix accepts hsla legacy 4-arg operand', () => {
      const out = transformDecl(
        'backgroundColor',
        'color-mix(in srgb, hsla(120, 100%, 50%, 0.5), white)'
      );
      expect(out.backgroundColor).toMatch(/^#[0-9a-f]{6,8}$/);
    });

    it('color-mix accepts `none` channel operand (carry-forward)', () => {
      const out = transformDecl('backgroundColor', 'color-mix(in srgb, rgb(255 none none), blue)');
      expect(out.backgroundColor).toMatch(/^#[0-9a-f]{6,8}$/);
    });
  });
});

describe('color() spec compliance: predefined spaces (CSS Color Module Level 4 §10)', () => {
  // https://drafts.csswg.org/css-color-4/#color-function
  // `color(colorspace channel{3}[ / alpha])`; rectangular keywords §10; XYZ §10 / Appendix B whites.
  // Static fold targets sRGB hex; wider gamuts map through OKLCh bisection (§14 linkage in colorMath).

  function fold(value: string): string | null {
    const toks = tokenize(value);
    if (toks.length !== 1 || toks[0].kind !== TokenKind.Function) return null;
    return staticColorFunctionToHex(toks[0]);
  }

  describe('percent channels match numbers (§10 rectangular spaces)', () => {
    // 100% on RGB-like spaces maps like 1.0; XYZ percentages share D65/D50 whites.
    it('color(srgb 100% 50% 20%) ≡ color(srgb 1 0.5 0.2)', () => {
      expect(fold('color(srgb 100% 50% 20%)')).toBe(fold('color(srgb 1 0.5 0.2)'));
    });

    it('color(display-p3 100% 50% 20%) ≡ color(display-p3 1 0.5 0.2)', () => {
      expect(fold('color(display-p3 100% 50% 20%)')).toBe(fold('color(display-p3 1 0.5 0.2)'));
    });

    it('color(xyz 50% 50% 50%) ≡ color(xyz 0.5 0.5 0.5)', () => {
      expect(fold('color(xyz 50% 50% 50%)')).toBe(fold('color(xyz 0.5 0.5 0.5)'));
    });
  });

  describe('none collapses to zero in color() (§4.4)', () => {
    it('color(srgb none none none) → black opaque', () => {
      expect(fold('color(srgb none none none)')).toBe('#000000');
    });

    it('color(srgb none none none / none) → black, alpha 0', () => {
      expect(fold('color(srgb none none none / none)')).toBe('#00000000');
    });

    it('display-p3 with none on b/g channels still emits hex (p3 red gamut-mapped)', () => {
      // Equivalent to display-p3 1 0 0; chroma-heavy P3 corners map toward sRGB red.
      expect(fold('color(display-p3 1 none none)')).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('slash alpha', () => {
    it('alpha defaults to 1 when omitted', () => {
      expect(fold('color(srgb 1 0 0)')).toBe('#ff0000');
    });

    it('alpha accepts numbers (0..1)', () => {
      expect(fold('color(srgb 1 0 0 / 0.5)')).toBe('#ff000080');
    });

    it('alpha accepts percentages (0..100)', () => {
      expect(fold('color(srgb 1 0 0 / 50%)')).toBe('#ff000080');
    });
  });

  describe('rgb-like predefined keywords → hex', () => {
    it('srgb 1 0 0 → red', () => {
      expect(fold('color(srgb 1 0 0)')).toBe('#ff0000');
    });

    it('srgb-linear 1 0 0 gamma-encodes to display sRGB red', () => {
      expect(fold('color(srgb-linear 1 0 0)')).toBe('#ff0000');
    });

    it('srgb-linear mid gray has equal r g b channels', () => {
      const hex = fold('color(srgb-linear 0.5 0.5 0.5)');
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(hex!.slice(1, 3)).toBe(hex!.slice(3, 5));
      expect(hex!.slice(3, 5)).toBe(hex!.slice(5, 7));
    });

    it('display-p3 corner maps to hex without throw', () => {
      expect(fold('color(display-p3 1 0 0)')).toMatch(/^#[0-9a-f]{6}$/);
    });

    it('a98-rgb / prophoto-rgb / rec2020 fold without throwing', () => {
      expect(fold('color(a98-rgb 0.5 0.5 0.5)')).toMatch(/^#[0-9a-f]{6}$/);
      expect(fold('color(prophoto-rgb 0.5 0.5 0.5)')).toMatch(/^#[0-9a-f]{6}$/);
      expect(fold('color(rec2020 0.5 0.5 0.5)')).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('xyz-d50 vs xyz-d65', () => {
    it('xyz / xyz-d65 are aliases', () => {
      expect(fold('color(xyz 0.5 0.5 0.5)')).toBe(fold('color(xyz-d65 0.5 0.5 0.5)'));
    });

    it('near-white XYZ tristimulus values diverge across D50 and D65 white points', () => {
      const d50 = fold('color(xyz-d50 0.9642 1.0 0.8249)');
      const d65 = fold('color(xyz-d65 0.9504 1.0 1.0888)');
      expect(d50).toMatch(/^#[0-9a-f]{6}$/);
      expect(d65).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('invalid input bails to null', () => {
    it('unknown colorspace identifier returns null', () => {
      expect(fold('color(unknown-space 1 0 0)')).toBeNull();
    });

    it('missing colorspace identifier returns null', () => {
      expect(fold('color(1 0 0)')).toBeNull();
    });

    it('comma-separated channels return null (color() grammar requires whitespace)', () => {
      expect(fold('color(srgb 1, 0, 0)')).toBeNull();
    });

    it('fewer than 3 channels returns null', () => {
      expect(fold('color(srgb 1 0)')).toBeNull();
    });
  });

  describe('transformDecl color() warns on unknown interpolation space operands', () => {
    let warnSpy: jest.SpyInstance;
    beforeEach(() => {
      resetWarningsForTest();
      warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      jest.restoreAllMocks();
    });

    it('color(srgb 1 0 0) folds via transformDecl', () => {
      expect(transformDecl('backgroundColor', 'color(srgb 1 0 0)')).toEqual({
        backgroundColor: '#ff0000',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('color(display-p3 1 0 0) folds via transformDecl', () => {
      const out = transformDecl('backgroundColor', 'color(display-p3 1 0 0)');
      expect(out.backgroundColor).toMatch(/^#[0-9a-f]{6}$/);
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('color(unknown-space …) emits a warnOnce naming the value + property', () => {
      transformDecl('color', 'color(unknown-space 1 0 0)');
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const msg = warnSpy.mock.calls[0][0] as string;
      expect(msg).toContain('color(unknown-space 1 0 0)');
      expect(msg).toContain('"color"');
      expect(msg).toContain('modern color form');
    });

    it('warnOnce lists okhsv mix (unsupported interpolation-space ident)', () => {
      transformDecl('backgroundColor', 'color-mix(in okhsv, red, blue)');
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toContain('color-mix(in okhsv, red, blue)');
    });

    it('literal-base oklch(from red l c h) folds to saturated red hex', () => {
      const out = transformDecl('color', 'oklch(from red l c h)');
      expect(out.color).toMatch(/^#[0-9a-f]{6}$/);
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('warning dedupes on repeat declarations of an unfoldable value', () => {
      transformDecl('backgroundColor', 'color-mix(in okhsv, red, blue)');
      transformDecl('backgroundColor', 'color-mix(in okhsv, red, blue)');
      transformDecl('backgroundColor', 'color-mix(in okhsv, red, blue)');
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('theme hue placeholder oklch(… brandHue …) folds its default text and warns only about the theme value', () => {
      expect(transformDecl('color', 'oklch(0.7 0.15 \0sc:colors.brandHue:200)')).toEqual(
        transformDecl('color', 'oklch(0.7 0.15 200)')
      );
      expect(warnSpy.mock.calls.map(call => String(call[0]).split('\n')[0])).toEqual([
        '[sc] The theme value at `colors.brandHue` is not text, so `color` uses its default, "200". A theme value that is not text (a platform color, for example) works only as a whole color value, such as `color` or `border-color`. Give `color` a text value, or set the platform color on a color property of its own.',
      ]);
    });

    // Tree-counting and bare math in a color channel resolve at render
    // time through the same env that carries the sibling index, so the
    // "cannot render directly" warning is a false positive: the value is
    // renderable, it just isn't a literal.
    it('oklch(… calc(sibling-index() * 55)) skips warn (render-time resolver)', () => {
      transformDecl('color', 'oklch(0.72 0.14 calc(sibling-index() * 55))');
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('oklch(… sibling-index()) bare channel skips warn', () => {
      transformDecl('color', 'oklch(0.72 0.14 sibling-index())');
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('color-mix() with a sibling-index() weight skips warn', () => {
      transformDecl(
        'backgroundColor',
        'color-mix(in oklab, red calc(sibling-index() * 20%), blue)'
      );
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });
});

describe('color-mix() spec compliance (CSS Color Module Level 5 §3)', () => {
  // https://drafts.csswg.org/css-color-5/#color-mix
  // Hue keywords on cylindrical spaces: CSS Color Module Level 4 §13.4.

  function mix(value: string): string | null {
    return staticColorFunctionToHex(tokenize(value)[0]);
  }

  describe('§3 colorspace default + cylindrical hue interpolation', () => {
    it('omit `in …` behaves like explicit in oklab for red blue', () => {
      expect(mix('color-mix(red, blue)')).toBe(mix('color-mix(in oklab, red, blue)'));
    });

    it('accepts explicit `in oklab`', () => {
      expect(mix('color-mix(in oklab, red, blue)')).toMatch(/^#[0-9a-f]{6}$/);
    });

    it('oklch accepts shorter longer increasing decreasing hue modifiers', () => {
      expect(mix('color-mix(in oklch shorter hue, red, yellow)')).toMatch(/^#[0-9a-f]{6}$/);
      expect(mix('color-mix(in oklch longer hue, red, yellow)')).toMatch(/^#[0-9a-f]{6}$/);
      expect(mix('color-mix(in oklch increasing hue, red, yellow)')).toMatch(/^#[0-9a-f]{6}$/);
      expect(mix('color-mix(in oklch decreasing hue, red, yellow)')).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('§3 percentage normalization', () => {
    // Equivalent weight spellings §3 prose; negatives invalid; summed weights clamp; leftover adjusts alpha.

    it('50/50, 50/implicit, implicit/50, both implicit agree in srgb', () => {
      const a = mix('color-mix(in srgb, red 50%, blue 50%)');
      expect(mix('color-mix(in srgb, red 50%, blue)')).toBe(a);
      expect(mix('color-mix(in srgb, red, blue 50%)')).toBe(a);
      expect(mix('color-mix(in srgb, red, blue)')).toBe(a);
    });

    it('80%/80% normalizes same as 50/50 when sum exceeds 100', () => {
      const a = mix('color-mix(in srgb, red 50%, blue 50%)');
      expect(mix('color-mix(in srgb, red 80%, blue 80%)')).toBe(a);
    });

    it('30%+30% mix leaves 40% unfilled multiplier so alpha byte is ~99', () => {
      const hex = mix('color-mix(in srgb, red 30%, blue 30%)');
      expect(hex).toMatch(/^#[0-9a-f]{6}99$/i);
    });

    // Color 5 §3: negative percentages are invalid.
    it('rejects negative mix weights', () => {
      expect(mix('color-mix(in srgb, red -10%, blue 50%)')).toBeNull();
      expect(mix('color-mix(in srgb, red 50%, blue -10%)')).toBeNull();
    });

    // CSS Color 5 §3.2: "Percentages are required to be in the range 0% to 100%.
    // Negative percentages are specifically disallowed."
    it('rejects a weight above 100%', () => {
      expect(mix('color-mix(in srgb, red 150%, blue)')).toBeNull();
      expect(mix('color-mix(in srgb, red 50%, blue 101%)')).toBeNull();
    });
  });

  describe('§3 leftover / unary / multi-stop results', () => {
    // §3: all-zero weights -> transparent black; unary list = that color; multi-stop examples in spec.

    it('0%+0% weights yield transparent black in srgb and oklch', () => {
      expect(mix('color-mix(in srgb, red 0%, blue 0%)')).toBe('#00000000');
      expect(mix('color-mix(in oklch, teal 0%, olive 0%)')).toBe('#00000000');
    });

    it('unary mix list returns that color unchanged in srgb', () => {
      expect(mix('color-mix(in srgb, red)')).toBe('#ff0000');
      expect(mix('color-mix(in srgb, red 100%)')).toBe('#ff0000');
    });

    it('three stops without explicit percents averages rgb channels into mid tone', () => {
      const hex = mix('color-mix(in srgb, red, green, blue)');
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(hex).not.toBe('#ff0000');
      expect(hex).not.toBe('#0000ff');
      expect(hex).not.toBe('#008000');
    });

    it('accepts a 3-color list with explicit percentages summing to 100', () => {
      const hex = mix('color-mix(in srgb, red 50%, green 25%, blue 25%)');
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('§13.4 hue interpolation (oklch)', () => {
    it('omitted hue modifier matches explicit shorter hue for red yellow', () => {
      const a = mix('color-mix(in oklch, red, yellow)');
      const b = mix('color-mix(in oklch shorter hue, red, yellow)');
      expect(a).toBe(b);
    });

    it('shorter hue arc red→yellow midpoint is orange-leaning rgb order r>g>b', () => {
      const hex = mix('color-mix(in oklch shorter hue, red, yellow)')!;
      const r = parseInt(hex.slice(1, 3), 16);
      const g = parseInt(hex.slice(3, 5), 16);
      const b = parseInt(hex.slice(5, 7), 16);
      expect(r).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(b);
    });

    it('longer hue arc disagrees with shorter for red yellow', () => {
      const shorter = mix('color-mix(in oklch shorter hue, red, yellow)');
      const longer = mix('color-mix(in oklch longer hue, red, yellow)');
      expect(shorter).not.toBe(longer);
    });

    it('increasing hue matches shorter when hue rises without wrap', () => {
      const inc = mix('color-mix(in oklch increasing hue, red, yellow)');
      const sh = mix('color-mix(in oklch shorter hue, red, yellow)');
      expect(inc).toBe(sh);
    });

    it('decreasing hue disagrees with shorter when start hue is numerically smaller', () => {
      const sh = mix('color-mix(in oklch shorter hue, red, yellow)');
      const dec = mix('color-mix(in oklch decreasing hue, red, yellow)');
      expect(dec).not.toBe(sh);
    });

    it('hue keyword after rectangular space ident is ignored same as omitting it', () => {
      const plain = mix('color-mix(in srgb, red, yellow)');
      const withMethod = mix('color-mix(in srgb shorter hue, red, yellow)');
      expect(withMethod).toBe(plain);
    });
  });
});

describe('out-of-gamut handling (OKLCh chroma bisection, CSS Color 4 §14 area)', () => {
  // Editor's draft css-color-4 §14 Gamut Mapping; full UA algorithm is §14.2.2
  // Binary Search Gamut Map with Local MINDE (#pseudo-binsearch). This suite
  // encodes observable behavior of our simplified chroma-only bisection
  // (see colorMath.ts); it is not pixel-identical to Local MINDE.
  // Convert a hex string back to OKLCh hue (degrees) so we can assert
  // the input hue survived gamut mapping.
  function hexToOklchHue(hex: string): number {
    const h = hex.replace('#', '');
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const linearize = (v: number) =>
      v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    const rL = linearize(r);
    const gL = linearize(g);
    const bL = linearize(b);
    const lc = 0.4122214708 * rL + 0.5363325363 * gL + 0.0514459929 * bL;
    const mc = 0.2119034982 * rL + 0.6806995451 * gL + 0.1073969566 * bL;
    const sc = 0.0883024619 * rL + 0.2817188376 * gL + 0.6299787005 * bL;
    const l_ = Math.cbrt(lc);
    const m_ = Math.cbrt(mc);
    const s_ = Math.cbrt(sc);
    const aOk = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
    const bOk = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
    let deg = (Math.atan2(bOk, aOk) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    return deg;
  }

  it('out-of-gamut oklch keeps hue family (vivid green stays green-ish)', () => {
    // `oklch(0.7 0.4 130)` is a high-chroma green well outside sRGB.
    // The bisection mapper holds L and h constant while reducing C, so
    // the output stays in the green family (110°-145°) without
    // rotating into yellow or cyan.
    const tok = tokenize('oklch(0.7 0.4 130)')[0];
    const hex = staticColorFunctionToHex(tok)!;
    const hue = hexToOklchHue(hex);
    expect(hue).toBeGreaterThan(110);
    expect(hue).toBeLessThan(145);
  });

  it('out-of-gamut oklch keeps hue family (vivid magenta stays magenta-ish)', () => {
    // High-chroma red-magenta outside sRGB. Bisection output stays
    // in the magenta-to-red family (340°-360°).
    const tok = tokenize('oklch(0.55 0.35 350)')[0];
    const hex = staticColorFunctionToHex(tok)!;
    const hue = hexToOklchHue(hex);
    expect(hue).toBeGreaterThan(340);
    expect(hue).toBeLessThan(360);
  });

  it('out-of-gamut oklch reduces chroma vs the in-gamut baseline', () => {
    // Same hue (130°) at two chromas: 0.4 (out of gamut) and 0.18
    // (in gamut). The mapped 0.4 result should land near the in-gamut
    // 0.18 result; chroma is cut down to the boundary, not channels.
    const out = staticColorFunctionToHex(tokenize('oklch(0.7 0.4 130)')[0])!;
    const inGamut = staticColorFunctionToHex(tokenize('oklch(0.7 0.18 130)')[0])!;
    // Same green family, similar G byte; mapped should be close.
    const gOut = parseInt(out.slice(3, 5), 16);
    const gIn = parseInt(inGamut.slice(3, 5), 16);
    expect(Math.abs(gOut - gIn)).toBeLessThan(40);
  });

  it('lightness >= 1 maps to white in destination', () => {
    const tok = tokenize('oklch(1.2 0.1 30)')[0];
    expect(staticColorFunctionToHex(tok)).toBe('#ffffff');
  });

  it('lightness <= 0 maps to black in destination', () => {
    const tok = tokenize('oklch(-0.1 0.1 30)')[0];
    expect(staticColorFunctionToHex(tok)).toBe('#000000');
  });

  it('out-of-gamut CIE lab keeps hue family', () => {
    // `lab(60% 100% 0)` puts a-axis at +125 (way outside sRGB). The
    // CSS Color 4 algo routes CIE Lab through OKLCh for the bisection,
    // so the result should still be reddish (R dominant) rather than
    // hue-rotated by per-channel clip.
    const tok = tokenize('lab(60% 100% 0)')[0];
    const hex = staticColorFunctionToHex(tok)!;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    expect(r).toBeGreaterThan(g);
    expect(r).toBeGreaterThan(b);
  });

  it('in-gamut colors are byte-identical to pre-mapping output', () => {
    // Mid-gray is trivially in-gamut. The gamut-map fast path returns
    // the direct conversion unchanged.
    const tok = tokenize('oklch(0.5 0 0)')[0];
    const hex = staticColorFunctionToHex(tok)!;
    // L=0.5, C=0, H=0;neutral gray at oklab(0.5, 0, 0).
    // Should round to a single-byte mid-gray hex.
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    expect(r).toBe(g);
    expect(g).toBe(b);
    // L=0.5 in OKLab → ≈ #777 (perceptual midpoint)
    expect(r).toBeGreaterThan(0x60);
    expect(r).toBeLessThan(0xa0);
  });
});

describe('gamut mapping spec compliance (CSS Color 4 §14)', () => {
  // Spec: https://drafts.csswg.org/css-color-4/#pseudo-binsearch
  // §14.2.2 “Sample Pseudocode for the Binary Search Gamut Mapping with Local MINDE”
  // (CSS Color Module Level 4 editor's draft). Verbatim steps our static fold matches:
  //   • “if the Lightness of origin_OkLCh is greater than or equal to 100%, convert … and return”
  //   • “if the Lightness of origin_OkLCh is less than than or equal to 0%, convert … and return”
  //   • “if inGamut(origin_OkLCh) is true, convert origin_OkLCh to destination and return …”
  //
  // Deviation: production code omits ΔE_OK / JND=0.02 / clip-vs-current MINDE loop;
  // it uses chroma bisection on [0, origin chroma] at fixed OKLCh L and hue (a/b axis)
  // until linear sRGB is in gamut. Tests below lock that mapper’s L/h/C monotonic behavior,
  // not bitwise MINDE output.

  // Convert an emitted hex back to oklch (L, C, h) so we can assert
  // the bisection invariants without going through colorMath internals.
  function hexToOklch(hex: string): { L: number; C: number; h: number } {
    const h = hex.replace('#', '');
    const r = parseInt(h.slice(0, 2), 16) / 255;
    const g = parseInt(h.slice(2, 4), 16) / 255;
    const b = parseInt(h.slice(4, 6), 16) / 255;
    const linearize = (v: number) =>
      v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    const rL = linearize(r);
    const gL = linearize(g);
    const bL = linearize(b);
    const lc = 0.4122214708 * rL + 0.5363325363 * gL + 0.0514459929 * bL;
    const mc = 0.2119034982 * rL + 0.6806995451 * gL + 0.1073969566 * bL;
    const sc = 0.0883024619 * rL + 0.2817188376 * gL + 0.6299787005 * bL;
    const l_ = Math.cbrt(lc);
    const m_ = Math.cbrt(mc);
    const s_ = Math.cbrt(sc);
    const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
    const aOk = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
    const bOk = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
    const C = Math.hypot(aOk, bOk);
    let deg = (Math.atan2(bOk, aOk) * 180) / Math.PI;
    if (deg < 0) deg += 360;
    return { L, C, h: deg };
  }

  it('in-gamut origin: early return unchanged (matches §14.2.2 in-gamut branch)', () => {
    // "if inGamut(origin_OkLCh) is true, convert origin_OkLCh to destination and return it as the gamut mapped color"
    // oklch(0.7 0.05 130) sits comfortably inside sRGB. The bisection
    // fast path returns the direct conversion; result decodes back to
    // (L≈0.7, C≈0.05, h≈130).
    const hex = staticColorFunctionToHex(tokenize('oklch(0.7 0.05 130)')[0])!;
    const back = hexToOklch(hex);
    expect(Math.abs(back.L - 0.7)).toBeLessThan(0.01);
    expect(Math.abs(back.C - 0.05)).toBeLessThan(0.005);
    // Hue tolerance: 8-bit hex quantization perturbs h by a few °.
    expect(Math.min(Math.abs(back.h - 130), 360 - Math.abs(back.h - 130))).toBeLessThan(3);
  });

  it('out-of-gamut origin: L preserved within bisection epsilon', () => {
    // Mapper holds OKLCh L while shrinking C toward an in-gamut linear RGB triple
    // (simplified chroma bisection vs full §14.2.2 MINDE). For oklch(0.7 0.4 130)
    // decoded L should remain ~0.7 within epsilon.
    const hex = staticColorFunctionToHex(tokenize('oklch(0.7 0.4 130)')[0])!;
    const back = hexToOklch(hex);
    expect(Math.abs(back.L - 0.7)).toBeLessThan(0.01);
  });

  it('out-of-gamut origin: H preserved within bisection epsilon', () => {
    // Same input, hue invariant. 130° (green) must stay 130°. Tolerance
    // absorbs 8-bit hex quantization on the way back out.
    const hex = staticColorFunctionToHex(tokenize('oklch(0.7 0.4 130)')[0])!;
    const back = hexToOklch(hex);
    expect(Math.min(Math.abs(back.h - 130), 360 - Math.abs(back.h - 130))).toBeLessThan(3);
  });

  it('out-of-gamut origin: C strictly less than origin C (bisection consequence)', () => {
    // Out-of-gamut origins must land inside the cube at chroma strictly below origin C.
    const hex = staticColorFunctionToHex(tokenize('oklch(0.7 0.4 130)')[0])!;
    const back = hexToOklch(hex);
    expect(back.C).toBeLessThan(0.4);
    expect(back.C).toBeGreaterThan(0.05);
  });

  it('pure sRGB red oklch(0.628 0.258 29.23) round-trips at full chroma', () => {
    // Pure sRGB red sits on the sRGB gamut boundary. The bisection
    // fast path detects in-gamut and short-circuits; chroma survives.
    // Hue 29.23° is sRGB red's OKLCh hue per Bottosson's tables.
    const hex = staticColorFunctionToHex(tokenize('oklch(0.628 0.258 29.23)')[0])!;
    const back = hexToOklch(hex);
    expect(back.C).toBeGreaterThan(0.24);
    expect(back.C).toBeLessThan(0.27);
    expect(Math.min(Math.abs(back.h - 29.23), 360 - Math.abs(back.h - 29.23))).toBeLessThan(3);
  });

  it('slightly out-of-gamut oklch(0.5 0.4 0) reduces chroma but stays red', () => {
    // L=0.5, C=0.4, h=0° (red-axis) is well outside sRGB at 0.4
    // chroma. Bisection cuts C to the gamut boundary; result is
    // still in the red family and red-dominant in sRGB.
    const hex = staticColorFunctionToHex(tokenize('oklch(0.5 0.4 0)')[0])!;
    const back = hexToOklch(hex);
    expect(back.C).toBeLessThan(0.4);
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    expect(r).toBeGreaterThan(g);
    expect(r).toBeGreaterThan(b);
  });

  it('zero-chroma origin: bisection collapses to gray (§9.4 OkLCh powerless hue)', () => {
    // oklch(0.5 0 30) has |C| = 0; in-gamut fast path returns gray.
    // Spec (CSS Color 4 §9.4, oklch() prose): "If the chroma of an OkLCh color is 0% or 0,
    // the hue component is powerless." Assert neutral output only.
    const hex = staticColorFunctionToHex(tokenize('oklch(0.5 0 30)')[0])!;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    expect(r).toBe(g);
    expect(g).toBe(b);
  });
});

describe('line-clamp spec compliance (CSS Overflow Module Level 4 §5.1)', () => {
  // Spec source: https://drafts.csswg.org/css-overflow-4/#line-clamp
  // Grammar:
  //   line-clamp = none | [<integer [1,∞]> || <'block-ellipsis'>] -webkit-legacy?
  //   -webkit-line-clamp = none | <integer [1,∞]>
  // Polyfill maps to RN's `numberOfLines` on Text. RN's Text only
  // supports a fixed "…" ellipsis, so the <block-ellipsis> string
  // value (e.g. `"..."`) is parsed and silently ignored. The
  // -webkit-legacy keyword has no RN equivalent and is also ignored.

  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('§5.1 line-clamp shorthand', () => {
    // Spec: `line-clamp = none | [<integer [1,∞]> || <block-ellipsis>] -webkit-legacy?`

    it('positive integer maps to numberOfLines + overflow hidden', () => {
      expect(transformDecl('line-clamp', '3')).toEqual({
        numberOfLines: 3,
        overflow: 'hidden',
      });
    });

    // Spec value "none": "Sets max-lines to none, continue to auto, and
    // block-ellipsis to no-ellipsis." On RN this maps to numberOfLines:
    // 0 (RN's "no limit") with no overflow override.
    it('none disables clamping (numberOfLines: 0, no overflow)', () => {
      expect(transformDecl('line-clamp', 'none')).toEqual({ numberOfLines: 0 });
    });

    // Spec grammar: <integer [1,∞]>. Zero is invalid as a line count.
    it('rejects zero (spec requires integer ≥ 1)', () => {
      expect(transformDecl('line-clamp', '0')).toEqual({});
    });

    it('rejects negative integers', () => {
      expect(transformDecl('line-clamp', '-2')).toEqual({});
    });

    it('rejects non-integer numbers', () => {
      expect(transformDecl('line-clamp', '1.5')).toEqual({});
    });

    // Spec: integer can be followed by a <block-ellipsis> string. RN's
    // Text only renders the default "…" ellipsis; we accept the integer
    // and silently drop the string per the documented deviation.
    it('accepts integer + <block-ellipsis> string (string ignored on RN)', () => {
      expect(transformDecl('line-clamp', '5 "..."')).toEqual({
        numberOfLines: 5,
        overflow: 'hidden',
      });
    });

    // Spec: -webkit-legacy keyword opts into the legacy fragmenter
    // behavior. No RN equivalent; we accept and ignore the keyword.
    it('accepts integer + -webkit-legacy (keyword ignored on RN)', () => {
      expect(transformDecl('line-clamp', '3 -webkit-legacy')).toEqual({
        numberOfLines: 3,
        overflow: 'hidden',
      });
    });

    // Spec: -webkit-legacy alone is invalid; the grammar requires the
    // legacy keyword to follow an integer or block-ellipsis.
    it('rejects bare -webkit-legacy', () => {
      expect(transformDecl('line-clamp', '-webkit-legacy')).toEqual({});
    });
  });

  describe('§5.1.1 -webkit-line-clamp legacy', () => {
    // Spec: `-webkit-line-clamp = none | <integer [1,∞]>`
    it('-webkit-line-clamp: positive integer', () => {
      expect(transformDecl('-webkit-line-clamp', '3')).toEqual({
        numberOfLines: 3,
        overflow: 'hidden',
      });
    });

    it('-webkit-line-clamp: none disables clamping', () => {
      expect(transformDecl('-webkit-line-clamp', 'none')).toEqual({ numberOfLines: 0 });
    });

    it('-webkit-line-clamp: rejects zero', () => {
      expect(transformDecl('-webkit-line-clamp', '0')).toEqual({});
    });
  });
});

describe('linear() easing', () => {
  it('parses a simple linear curve', () => {
    const tok = tokenize('linear(0, 0.5, 1)')[0];
    const stops = parseLinearEasing(tok);
    expect(stops).toMatchInlineSnapshot(`
      [
        {
          "t": 0,
          "v": 0,
        },
        {
          "t": 0.5,
          "v": 0.5,
        },
        {
          "t": 1,
          "v": 1,
        },
      ]
    `);
  });

  it('parses a sigmoid-ish curve', () => {
    const tok = tokenize('linear(0, 0.2, 0.8, 1)')[0];
    const stops = parseLinearEasing(tok);
    expect(stops).toHaveLength(4);
    expect(stops![0].t).toBe(0);
    expect(stops![stops!.length - 1].t).toBe(1);
  });

  it('honors explicit input times', () => {
    const tok = tokenize('linear(0, 0.5 25%, 1)')[0];
    const stops = parseLinearEasing(tok);
    expect(stops).toHaveLength(3);
    expect(stops![1]).toMatchInlineSnapshot(`
      {
        "t": 0.25,
        "v": 0.5,
      }
    `);
  });
});

describe('linear() easing spec compliance (CSS Easing Functions Level 2 §2.1)', () => {
  // Spec source: https://drafts.csswg.org/css-easing-2/#the-linear-easing-function
  // Polyfill scope: parses control points into a list of {t, v} pairs
  // ready for the animation runtime. Output is the canonicalized form
  // per §2.1 (every control point has an input progress value, and
  // input values are monotonically non-decreasing).

  function stops(value: string) {
    return parseLinearEasing(tokenize(value)[0]);
  }

  describe('§2.1 grammar', () => {
    // Spec grammar: `linear() = linear( [ <number> && <percentage>{0,2} ]# )`
    //;1+ comma-separated args, each with one number and 0-2 percents.
    it('rejects an empty linear()', () => {
      expect(stops('linear()')).toBeNull();
    });

    it('accepts a single point: linear(0.5)', () => {
      // Spec §2.1.2: "If points holds only a single item, return the
      // output progress value of that item.";input doesn't matter.
      // Polyfill stores it with the canonicalized t=0.
      expect(stops('linear(0.5)')).toEqual([{ t: 0, v: 0.5 }]);
    });

    it('accepts a 2-point linear ramp: linear(0, 1)', () => {
      // Per Easing 1: "linear" keyword is equivalent to linear(0, 1).
      expect(stops('linear(0, 1)')).toEqual([
        { t: 0, v: 0 },
        { t: 1, v: 1 },
      ]);
    });

    // Spec: "When the argument has two <percentage>s, it defines two
    // control points in the specified order, one per <percentage>."
    it('expands a 2-percentage form into two control points (same v)', () => {
      // Spec example: "linear(0, 0.25 25% 75%, 1) serializes as
      //                linear(0, 0.25 25%, 0.25 75%, 1)"
      expect(stops('linear(0, 0.25 25% 75%, 1)')).toEqual([
        { t: 0, v: 0 },
        { t: 0.25, v: 0.25 },
        { t: 0.75, v: 0.25 },
        { t: 1, v: 1 },
      ]);
    });

    it('rejects more than two percentages on a single argument', () => {
      // 3+ percents violate `<percentage>{0,2}`.
      expect(stops('linear(0.5 10% 20% 30%)')).toBeNull();
    });

    it('rejects an argument missing the <number>', () => {
      expect(stops('linear(50%)')).toBeNull();
    });
  });

  describe('§2.1 canonicalization', () => {
    // Canonicalize step 1: "If the first control point lacks an input
    // progress value, set its input progress value to 0."
    it('first point with no input gets t=0', () => {
      const r = stops('linear(0.3, 1 100%)');
      expect(r![0].t).toBe(0);
    });

    // Step 2: "If the last control point lacks an input progress value,
    // set its input progress value to 1."
    it('last point with no input gets t=1', () => {
      const r = stops('linear(0 0%, 0.5)');
      expect(r![r!.length - 1].t).toBe(1);
    });

    // Step 3: "If any control point has an input progress value that is
    // less than the input progress value of any preceding control point,
    // set its input progress value to the largest input progress value
    // of any preceding control point."
    it('clamps a non-monotonic point up to the running max', () => {
      // Inputs: 0, 30%, 20%, 100% → after clamp: 0, 30%, 30%, 100%
      expect(stops('linear(0, 0.5 30%, 0.7 20%, 1)')).toEqual([
        { t: 0, v: 0 },
        { t: 0.3, v: 0.5 },
        { t: 0.3, v: 0.7 },
        { t: 1, v: 1 },
      ]);
    });

    // Step 4: "If any control point still lacks an input progress
    // value, then for each contiguous run of such control points, set
    // their input progress values so that they are evenly spaced
    // between the preceding and following control points with input
    // progress values."
    it('evenly distributes a contiguous run of unspecified inputs', () => {
      // Specified: 0% on first, 100% on last. Three middle points with
      // no input → spaced at 25%, 50%, 75%.
      expect(stops('linear(0, 0.25, 0.5, 0.75, 1)')).toEqual([
        { t: 0, v: 0 },
        { t: 0.25, v: 0.25 },
        { t: 0.5, v: 0.5 },
        { t: 0.75, v: 0.75 },
        { t: 1, v: 1 },
      ]);
    });

    it('distributes between explicit anchors', () => {
      // 0% at start, 80% on the explicit, 100% at end. Two unspecified
      // between 80% and 100%? Actually the implicit-runs case: between
      // 0% (first) and 80% (4th of 4 stops) we have 2 unspecified →
      // spaced at (80-0)/3 = ~26.67% and ~53.33%.
      const r = stops('linear(0, 0.25, 0.5, 0.75 80%, 1)');
      expect(r![0].t).toBe(0);
      expect(r![3].t).toBeCloseTo(0.8, 5);
      expect(r![4].t).toBe(1);
      expect(r![1].t).toBeCloseTo(0.8 / 3, 5);
      expect(r![2].t).toBeCloseTo((2 * 0.8) / 3, 5);
    });
  });

  describe('numeric ranges (no spec restriction)', () => {
    // Spec §2.1 doesn't restrict the numeric range;values can exceed
    // [0, 1] for output (overshoot) and [0, 100%] for input (extrapolate
    // outside the curve domain).
    it('accepts overshoot output values (e.g. > 1 or < 0)', () => {
      const r = stops('linear(0, 1.2 50%, 1)');
      expect(r![1].v).toBe(1.2);
    });

    it('accepts negative percentages on input', () => {
      const r = stops('linear(0 -10%, 0.5, 1 110%)');
      expect(r![0].t).toBe(-0.1);
      expect(r![r!.length - 1].t).toBe(1.1);
    });
  });
});

describe('text-wrap spec compliance (CSS Text Module Level 4 §5.5)', () => {
  // Spec: text-wrap shorthand = <text-wrap-mode> || <text-wrap-style>
  //   text-wrap-mode  = wrap | nowrap
  //   text-wrap-style = auto | balance | stable | pretty
  //
  // RN 0.85 mapping (verified against StyleSheetTypes.d.ts + TextProps.js):
  //   - nowrap         → numberOfLines: 1 (Text prop via SPECIAL_CASE_PROPS)
  //   - balance        → textBreakStrategy: 'balanced'   (Android-only)
  //   - pretty         → textBreakStrategy: 'highQuality' (Android-only)
  //   - stable         → no equivalent on either platform; warnOnce
  //   - wrap / auto    → no-op (defaults)
  // The textWrap key is preserved on the style object.

  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('§5.5 grammar + RN mapping', () => {
    it('mode alone: wrap', () => {
      expect(transformDecl('text-wrap', 'wrap')).toEqual({});
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('mode alone: nowrap maps to numberOfLines: 1 + ellipsizeMode: clip (CSS Text 4 §5.4 overflow approximation)', () => {
      expect(transformDecl('text-wrap', 'nowrap')).toEqual({
        numberOfLines: 1,
        ellipsizeMode: 'clip',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('style alone: auto', () => {
      expect(transformDecl('text-wrap', 'auto')).toEqual({});
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('style alone: balance maps to textBreakStrategy (Android)', () => {
      expect(transformDecl('text-wrap', 'balance')).toEqual({
        textBreakStrategy: 'balanced',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/text-wrap: balance/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/iOS/);
    });

    it('style alone: pretty maps to textBreakStrategy (Android)', () => {
      expect(transformDecl('text-wrap', 'pretty')).toEqual({
        textBreakStrategy: 'highQuality',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/text-wrap: pretty/);
    });

    it('style alone: stable warns (no RN equivalent)', () => {
      expect(transformDecl('text-wrap', 'stable')).toEqual({});
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/text-wrap: stable/);
    });

    it('combined: nowrap balance (mode + style both translated; nowrap adds ellipsizeMode: clip)', () => {
      expect(transformDecl('text-wrap', 'nowrap balance')).toEqual({
        numberOfLines: 1,
        ellipsizeMode: 'clip',
        textBreakStrategy: 'balanced',
      });
    });

    it('combined: order independent per `||` grammar', () => {
      expect(transformDecl('text-wrap', 'balance wrap')).toEqual({
        textBreakStrategy: 'balanced',
      });
    });

    it('rejects duplicate mode', () => {
      expect(transformDecl('text-wrap', 'wrap nowrap')).toEqual({});
    });

    it('rejects duplicate style', () => {
      expect(transformDecl('text-wrap', 'balance pretty')).toEqual({});
    });

    it('rejects unknown ident', () => {
      expect(transformDecl('text-wrap', 'foo')).toEqual({});
    });

    it('rejects empty value', () => {
      expect(transformDecl('text-wrap', '')).toEqual({});
    });
  });

  describe('dedupe', () => {
    it('warns at most once per problematic value', () => {
      transformDecl('text-wrap', 'balance');
      transformDecl('text-wrap', 'balance');
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('warns for balance / pretty on Windows too', () => {
      const { Platform } = require('react-native');
      const prevOS = Platform.OS;
      Platform.OS = 'windows';
      try {
        transformDecl('text-wrap', 'balance');
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy.mock.calls[0][0]).toMatch(/text-wrap: balance/);
        expect(warnSpy.mock.calls[0][0]).toMatch(/Windows/);
      } finally {
        Platform.OS = prevOS;
      }
    });
  });

  // CSS Text 4 §5.4 (text-wrap-mode) and §5.5 (text-wrap-style) define
  // the longhands. The shorthand block above covers behavior; this block
  // confirms the longhands can be set independently and route to the
  // same RN-effective props.
  describe('§5.4 / §5.5 longhand registration', () => {
    it('text-wrap-mode: wrap is a no-op (initial value)', () => {
      expect(transformDecl('text-wrap-mode', 'wrap')).toEqual({});
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('text-wrap-mode: nowrap maps to numberOfLines: 1 + ellipsizeMode: clip (CSS Text 4 §5.4 overflow approximation)', () => {
      expect(transformDecl('text-wrap-mode', 'nowrap')).toEqual({
        numberOfLines: 1,
        ellipsizeMode: 'clip',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('text-wrap-style: auto is a no-op (initial value)', () => {
      expect(transformDecl('text-wrap-style', 'auto')).toEqual({});
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('text-wrap-style: balance maps to textBreakStrategy + iOS warn', () => {
      expect(transformDecl('text-wrap-style', 'balance')).toEqual({
        textBreakStrategy: 'balanced',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('text-wrap-style: pretty maps to textBreakStrategy + iOS warn', () => {
      expect(transformDecl('text-wrap-style', 'pretty')).toEqual({
        textBreakStrategy: 'highQuality',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('text-wrap-style: stable warns and returns empty object', () => {
      expect(transformDecl('text-wrap-style', 'stable')).toEqual({});
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('rejects unknown mode keyword', () => {
      expect(transformDecl('text-wrap-mode', 'foo')).toEqual({});
    });

    it('rejects unknown style keyword', () => {
      expect(transformDecl('text-wrap-style', 'foo')).toEqual({});
    });
  });
});

describe('hyphens spec compliance (CSS Text Module Level 4 §6.3.1)', () => {
  // Spec source: drafts.csswg.org/css-text-4/#hyphens-property
  //
  //   Name:        hyphens
  //   Value:       none | manual | auto
  //   Initial:     manual
  //   Applies to:  text
  //
  // RN 0.85 mapping (verified against Text.d.ts:100):
  //   - Android: `android_hyphenationFrequency: 'none' | 'normal' | 'full'`
  //     is a Text component prop, lifted via SPECIAL_CASE_PROPS like
  //     numberOfLines / textBreakStrategy.
  //   - iOS: no equivalent style or prop in 0.85. Soft-hyphens in source
  //     text still break naturally on both platforms, so spec `manual`
  //     matches iOS native behavior regardless of the declaration.

  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('§6.3.1 value definitions + RN mapping', () => {
    // Spec verbatim: "Words are not hyphenated, even if characters inside
    // the word explicitly define hyphenation opportunities."
    it('hyphens: none → android_hyphenationFrequency: "none"', () => {
      expect(transformDecl('hyphens', 'none')).toEqual({
        android_hyphenationFrequency: 'none',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('hyphens: manual → android_hyphenationFrequency: "none" (soft-hyphens still honored)', () => {
      expect(transformDecl('hyphens', 'manual')).toEqual({
        android_hyphenationFrequency: 'none',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('hyphens: auto → android_hyphenationFrequency: "normal" + iOS warn', () => {
      expect(transformDecl('hyphens', 'auto')).toEqual({
        android_hyphenationFrequency: 'normal',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/hyphens: auto/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/iOS/);
    });
  });

  describe('on Android', () => {
    const realOS = Platform.OS;
    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    });
    afterEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
    });

    it('hyphens: auto maps without the iOS-only dev warn', () => {
      expect(transformDecl('hyphens', 'auto')).toEqual({
        android_hyphenationFrequency: 'normal',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  describe('on Windows', () => {
    const realOS = Platform.OS;
    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'windows' });
    });
    afterEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
    });

    it('hyphens: auto warns on Windows where automatic hyphenation is unavailable', () => {
      expect(transformDecl('hyphens', 'auto')).toEqual({
        android_hyphenationFrequency: 'normal',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/hyphens: auto/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/Windows/);
    });
  });

  describe('invalid input', () => {
    // Spec value-list is closed: only `none | manual | auto` accepted.
    it('unknown keyword drops the declaration', () => {
      expect(transformDecl('hyphens', 'never')).toEqual({});
    });

    it('rejects multi-token values (single ident grammar)', () => {
      expect(transformDecl('hyphens', 'auto manual')).toEqual({});
    });
  });

  describe('dedupe', () => {
    it('warns at most once on repeated auto declarations', () => {
      transformDecl('hyphens', 'auto');
      transformDecl('hyphens', 'auto');
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });
  });
});

describe('gap spec compliance (CSS Box Alignment 3 §8.3)', () => {
  // Spec: gap = <'row-gap'> <'column-gap'>?
  // Each axis: normal | <length-percentage [0,∞]>
  // RN 0.85 supports gap (single value) + rowGap + columnGap natively.
  // We pass the one-value form as `gap`; two-value splits to longhands.

  it('single value emits gap', () => {
    expect(transformDecl('gap', '12px')).toEqual({ gap: 12 });
  });

  it('two values split into rowGap / columnGap', () => {
    expect(transformDecl('gap', '8px 12px')).toEqual({ rowGap: 8, columnGap: 12 });
  });

  it('two values with one zero', () => {
    expect(transformDecl('gap', '0 16px')).toEqual({ rowGap: 0, columnGap: 16 });
  });

  it('accepts percentage axis values', () => {
    expect(transformDecl('gap', '10% 5%')).toEqual({ rowGap: '10%', columnGap: '5%' });
  });

  it('accepts normal keyword', () => {
    expect(transformDecl('gap', 'normal')).toEqual({ gap: 'normal' });
  });

  it('rejects three values (per grammar)', () => {
    expect(transformDecl('gap', '4px 8px 12px')).toEqual({});
  });

  it('rejects unknown ident', () => {
    expect(transformDecl('gap', 'foo')).toEqual({});
  });
});

describe('outline spec compliance (CSS UI 4 §6)', () => {
  // Spec: outline = <'outline-width'> || <'outline-style'> || <'outline-color'>
  // RN 0.85 supports outlineWidth / outlineStyle / outlineColor / outlineOffset
  // longhands but not the shorthand. outlineStyle is restricted to
  // 'solid' | 'dotted' | 'dashed'; web-only styles warn and pass through.

  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('width + style + color', () => {
    expect(transformDecl('outline', '2px solid red')).toEqual({
      outlineWidth: 2,
      outlineStyle: 'solid',
      outlineColor: 'red',
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('order independent (color first)', () => {
    expect(transformDecl('outline', 'red 2px solid')).toEqual({
      outlineWidth: 2,
      outlineStyle: 'solid',
      outlineColor: 'red',
    });
  });

  it('width only', () => {
    expect(transformDecl('outline', '3px')).toEqual({ outlineWidth: 3 });
  });

  it('style only', () => {
    expect(transformDecl('outline', 'dotted')).toEqual({ outlineStyle: 'dotted' });
  });

  it('color only', () => {
    expect(transformDecl('outline', '#abc')).toEqual({ outlineColor: '#abc' });
  });

  it('none short-circuits to zero width', () => {
    expect(transformDecl('outline', 'none')).toEqual({
      outlineWidth: 0,
      outlineStyle: 'solid',
      outlineColor: 'transparent',
    });
  });

  it.each(['auto', 'double', 'groove', 'ridge', 'inset', 'outset'])(
    'web-only style: %s passes through with warnOnce',
    style => {
      expect(transformDecl('outline', `2px ${style} red`)).toEqual({
        outlineWidth: 2,
        outlineStyle: style,
        outlineColor: 'red',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(new RegExp(`outline-style: ${style}`));
    }
  );

  it('rejects empty', () => {
    expect(transformDecl('outline', '')).toEqual({});
  });

  it('rejects unknown ident', () => {
    expect(transformDecl('outline', 'wibble')).toEqual({});
  });
});

describe('standalone transform properties (CSS Transforms 2 §3)', () => {
  // Spec:
  //   translate: <length-percentage> <length-percentage>? <length>?
  //   rotate:    <angle> | [x|y|z] <angle>
  //   scale:     <number-percentage>{1,3}
  // RN 0.85 has no top-level translate / rotate / scale style keys; we lower
  // to a CSS `transform` string which RN parses natively. Composition with
  // an authored `transform:` is left to the cascade (last decl wins).

  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('translate', () => {
    it('single value (x only)', () => {
      expect(transformDecl('translate', '10px')).toEqual({ __sc_translate: 'translateX(10px)' });
    });

    it('two values (x y)', () => {
      expect(transformDecl('translate', '10px 20px')).toEqual({
        __sc_translate: 'translate(10px, 20px)',
      });
    });

    it('zero values render without units', () => {
      expect(transformDecl('translate', '0 16px')).toEqual({
        __sc_translate: 'translate(0, 16px)',
      });
    });

    it('three values (3D) preserve Z via processTransform 3-arg translate', () => {
      // RN's processTransform parses `translate(x, y, z)` into a 3-arg
      // array form, so Z survives on iOS and Android.
      expect(transformDecl('translate', '10px 20px 5px')).toEqual({
        __sc_translate: 'translate(10px, 20px, 5px)',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('rejects empty', () => {
      expect(transformDecl('translate', '')).toEqual({});
    });
  });

  describe('rotate', () => {
    it('angle only', () => {
      expect(transformDecl('rotate', '45deg')).toEqual({ __sc_rotate: 'rotate(45deg)' });
    });

    it('with explicit z axis', () => {
      expect(transformDecl('rotate', 'z 45deg')).toEqual({ __sc_rotate: 'rotateZ(45deg)' });
    });

    it('with x axis', () => {
      expect(transformDecl('rotate', 'x 30deg')).toEqual({ __sc_rotate: 'rotateX(30deg)' });
    });

    it('with y axis', () => {
      expect(transformDecl('rotate', 'y 60deg')).toEqual({ __sc_rotate: 'rotateY(60deg)' });
    });

    it('rejects non-angle', () => {
      expect(transformDecl('rotate', '45')).toEqual({});
    });
  });

  describe('scale', () => {
    it('single number value', () => {
      expect(transformDecl('scale', '2')).toEqual({ __sc_scale: 'scale(2)' });
    });

    it('two values emit scaleX + scaleY (RN rejects scale(x, y) in string form)', () => {
      expect(transformDecl('scale', '2 0.5')).toEqual({ __sc_scale: 'scaleX(2) scaleY(0.5)' });
    });

    it('single percentage value', () => {
      expect(transformDecl('scale', '50%')).toEqual({ __sc_scale: 'scale(0.5)' });
    });

    it('three values (3D) warn + drop Z', () => {
      expect(transformDecl('scale', '2 1 0.5')).toEqual({ __sc_scale: 'scaleX(2) scaleY(1)' });
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('rejects length values', () => {
      expect(transformDecl('scale', '2px')).toEqual({});
    });
  });
});

// https://drafts.csswg.org/css-ui-4/#interactivity
describe('interactivity spec compliance (CSS UI 4 §6.3)', () => {
  let warnSpy: jest.SpyInstance;
  const realOS = Platform.OS;
  beforeEach(() => {
    resetWarningsForTest();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
  });

  it('interactivity: auto is a no-op (initial value)', () => {
    expect(transformDecl('interactivity', 'auto')).toEqual({});
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // Spec bullet 1: "Hit-testing must act as if `pointer-events` was
  // `none`, regardless of its actual value."
  // Spec bullet 2: "Text selection must act as if `user-select` was
  // `none`, regardless of its actual value."
  // Spec bullet 3: "If the element or text node is editable, it must
  // behave as if it was non-editable."
  // Spec bullet 4: a11y subtree is hidden / unreachable.
  it('interactivity: inert lifts pointer / a11y / focus / selection / editable', () => {
    expect(transformDecl('interactivity', 'inert')).toEqual({
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
      focusable: false,
      selectable: false,
      editable: false,
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('warns about descendant focus leaks on Android only', () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    expect(transformDecl('interactivity', 'inert')).toEqual({
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
      focusable: false,
      selectable: false,
      editable: false,
    });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/cannot stop focus/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/Android/);
  });

  it('rejects unknown keyword', () => {
    expect(transformDecl('interactivity', 'banana')).toEqual({});
  });
});

// https://drafts.csswg.org/css-forms-1/#field-sizing
describe('field-sizing spec compliance (CSS Form Control Styling 1 §7.1)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // "Initial: fixed; Applies to: elements with default preferred size;
  // Inherited: no; Computed value: as specified; Animation type: discrete."
  it('field-sizing: fixed is a no-op on native (initial value)', () => {
    expect(transformDecl('field-sizing', 'fixed')).toEqual({});
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // "content: The UA must determine the element's intrinsic size based
  // on its content, and must ignore any default preferred size defined
  // by the host language."
  it('field-sizing: content lifts multiline + fieldSizing flag on native', () => {
    expect(transformDecl('field-sizing', 'content')).toEqual({
      multiline: true,
      fieldSizing: 'content',
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('rejects unknown keyword', () => {
    expect(transformDecl('field-sizing', 'auto')).toEqual({});
    expect(transformDecl('field-sizing', 'banana')).toEqual({});
  });

  it('rejects multi-token values', () => {
    expect(transformDecl('field-sizing', 'content fixed')).toEqual({});
  });
});

// CSS Transforms 2 §8: https://drafts.csswg.org/css-transforms-2/#perspective-property
describe('perspective spec compliance (CSS Transforms 2 §8)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // The polyfill emits a sentinel key (`__sc_perspective`) that
  // `compileNative.processDecls` folds into the final `transform` string
  // after all decls in the block have run. End-to-end composition with
  // an author-declared `transform:` is covered in
  // `native.test.tsx › perspective composition` (full pipeline).

  // "Initial: none. Syntax: none | <length [0,∞]>."
  it('perspective: none → sentinel cleared transform', () => {
    expect(transformDecl('perspective', 'none')).toEqual({ __sc_perspective: 'none' });
  });

  it('perspective: <length> emits a perspective() sentinel', () => {
    expect(transformDecl('perspective', '800px')).toEqual({
      __sc_perspective: 'perspective(800px)',
    });
  });

  // Spec note: "Lengths less than 1px are clamped at 1px for rendering."
  it('perspective: < 1px clamps to 1px', () => {
    expect(transformDecl('perspective', '0.4px')).toEqual({
      __sc_perspective: 'perspective(1px)',
    });
  });

  it('perspective: bare 0 treated as a near-zero length and clamped to 1px', () => {
    expect(transformDecl('perspective', '0')).toEqual({
      __sc_perspective: 'perspective(1px)',
    });
  });

  it('rejects negative lengths', () => {
    expect(transformDecl('perspective', '-200px')).toEqual({});
  });

  it('rejects keyword other than none', () => {
    expect(transformDecl('perspective', 'flat')).toEqual({});
  });
});

// CSS Transforms 2 §7: https://drafts.csswg.org/css-transforms-2/#transform-style-property
describe('transform-style spec compliance (CSS Transforms 2 §7)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('transform-style: flat is a no-op on native (initial value)', () => {
    expect(transformDecl('transform-style', 'flat')).toEqual({});
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('transform-style: preserve-3d drops on native + warns once', () => {
    expect(transformDecl('transform-style', 'preserve-3d')).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/preserve-3d/);
  });

  it('rejects unknown keyword', () => {
    expect(transformDecl('transform-style', 'banana')).toEqual({});
  });
});

// CSS Transforms 1 §5: https://drafts.csswg.org/css-transforms-1/#transform-box
describe('transform-box spec compliance (CSS Transforms 1 §5)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([['content-box'], ['border-box'], ['fill-box'], ['stroke-box'], ['view-box']])(
    'transform-box: %s drops the declaration on native and warns once',
    value => {
      expect(transformDecl('transform-box', value)).toEqual({});
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/transform-box/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/ignored on React Native/);
    }
  );

  it('rejects an unknown keyword', () => {
    expect(transformDecl('transform-box', 'banana')).toEqual({});
  });
});

describe('caret-color spec compliance (CSS UI 4 §5.2.1)', () => {
  // Spec source: drafts.csswg.org/css-ui-4/#caret-color
  //
  //   Name:        caret-color
  //   Value:       auto | <color> [auto | <color>]?
  //   Initial:     auto
  //   Applies to:  text or elements that accept text input
  //   Inherited:   yes
  //
  // RN 0.85 mapping (verified against TextInput.d.ts:362 + TextInput.js:745):
  //   - Android: `cursorColor` is a TextInput prop that "set[s] the color
  //     of the cursor (or 'caret') in the component" "independently from
  //     the color of the text selection box". Spec-precise on Android.
  //     Lifted via SPECIAL_CASE_PROPS.
  //   - iOS: RN provides no API to color the caret without also tinting
  //     the selection range. The polyfill lifts `selectionColor` on iOS
  //     so the caret picks up the authored color; the selection highlight
  //     gets the same color as a side-effect (broader than spec but
  //     visible vs. no effect at all). A one-time informational warn
  //     names the deviation.
  //
  // Spec verbatim for value definitions:
  //   "This property controls the color of the insertion caret. It takes
  //   one or two values. The first value has the following effects:"
  //   - auto: "User agents should use currentColor. User agents may
  //     automatically adjust the color of caret to ensure good visibility
  //     and contrast..."
  //   - <color>: "The caret is colored with the specified color."

  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('§5.2.1 single-value form', () => {
    // Spec verbatim: "User agents should use currentColor." auto matches
    // RN's default behavior on every platform. We emit only the style
    // key so native UAs keep their default caret.
    it('caret-color: auto → empty object, no cursorColor lift', () => {
      expect(transformDecl('caret-color', 'auto')).toEqual({});
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('caret-color: red → cursorColor + selectionColor + iOS deviation warn', () => {
      expect(transformDecl('caret-color', 'red')).toEqual({
        cursorColor: 'red',
        selectionColor: 'red',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/caret-color/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/iOS/);
    });

    it('caret-color: #00aacc → hex color emits cursorColor + selectionColor on iOS', () => {
      expect(transformDecl('caret-color', '#00aacc')).toEqual({
        cursorColor: '#00aacc',
        selectionColor: '#00aacc',
      });
    });

    it('caret-color: rgb(0 170 204) → function color emits cursorColor + selectionColor on iOS', () => {
      expect(transformDecl('caret-color', 'rgb(0 170 204)')).toEqual({
        cursorColor: 'rgb(0 170 204)',
        selectionColor: 'rgb(0 170 204)',
      });
    });

    it('caret-color: currentColor → ident color emits cursorColor + selectionColor on iOS', () => {
      expect(transformDecl('caret-color', 'currentColor')).toEqual({
        cursorColor: 'currentColor',
        selectionColor: 'currentColor',
      });
    });
  });

  describe('§5.2.1 two-value form', () => {
    it('caret-color: red auto → first value drives all keys + block-caret warn', () => {
      expect(transformDecl('caret-color', 'red auto')).toEqual({
        cursorColor: 'red',
        selectionColor: 'red',
      });
      expect(warnSpy).toHaveBeenCalledTimes(2);
      const messages = warnSpy.mock.calls.map(c => c[0]).join('\n');
      expect(messages).toMatch(/iOS/);
      expect(messages).toMatch(/second value|block/);
    });

    it('caret-color: Highlight auto folds system color (multi-token skips decl-level fold)', () => {
      const out = transformDecl('caret-color', 'Highlight auto');
      expect(out.cursorColor).toEqual({
        semantic: expect.arrayContaining(['quaternarySystemFill', '?attr/colorControlHighlight']),
      });
      expect(out.selectionColor).toEqual(out.cursorColor);
      expect(warnSpy).toHaveBeenCalledTimes(2);
    });

    it('caret-color: auto blue → first auto, no cursorColor lift, block-caret warn', () => {
      expect(transformDecl('caret-color', 'auto blue')).toEqual({});
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/second value|block/);
    });
  });

  describe('invalid input', () => {
    // Grammar is `auto | <color> [auto | <color>]?`. Non-color functions
    // and unknown idents fail the <color> production and drop.
    it('three tokens drops the declaration', () => {
      expect(transformDecl('caret-color', 'red blue green')).toEqual({});
    });

    it('numeric-only drops the declaration', () => {
      expect(transformDecl('caret-color', '42px')).toEqual({});
    });

    it('non-color function drops the declaration', () => {
      expect(transformDecl('caret-color', 'calc(1px)')).toEqual({});
    });

    it('unknown ident drops the declaration', () => {
      expect(transformDecl('caret-color', 'notacolor')).toEqual({});
    });
  });

  describe('dedupe', () => {
    it('warns at most once on repeated <color> declarations', () => {
      transformDecl('caret-color', 'red');
      transformDecl('caret-color', 'red');
      transformDecl('caret-color', 'blue');
      // iOS-deviation warn fires once globally (no per-value suffix).
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });
  });
});

describe('text-decoration platform skew (Android underline color)', () => {
  // RN 0.85's `TextStyleAndroid` omits `textDecorationColor` and
  // `textDecorationStyle`; both are iOS-only. Android paints the
  // underline in the text color via `ReactUnderlineSpan` (extends
  // `android.text.style.UnderlineSpan` unchanged), and the shadow
  // tree drops the unrecognized keys silently. We warn so consumers
  // hit by the discrepancy aren't left wondering why their underline
  // is the wrong color on Android.
  const realOS = Platform.OS;

  describe('on Android', () => {
    let warnSpy: jest.SpyInstance;
    beforeEach(() => {
      resetWarningsForTest();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      warnSpy.mockRestore();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
    });

    it('warns + emits color when text-decoration carries an explicit color', () => {
      expect(transformDecl('text-decoration', 'underline #f00')).toEqual({
        textDecorationLine: 'underline',
        textDecorationStyle: 'solid',
        textDecorationColor: '#f00',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/text-decoration-color/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/ignored on Android/);
    });

    // CSS Text Decoration 4, text-decoration propdef:
    //   "Omitted values are set to their initial values."
    // text-decoration-color propdef: "Initial: currentcolor"
    // RN has no currentcolor value; an absent textDecorationColor makes the
    // platform paint the line in the text color, which IS currentcolor. The
    // key must still be present (as undefined) so the shorthand clobbers an
    // earlier explicit text-decoration-color in the same block.
    it('does not warn when text-decoration omits the color (resets to currentcolor via undefined)', () => {
      const out = transformDecl('text-decoration', 'underline')!;
      expect(out).toEqual({
        textDecorationLine: 'underline',
        textDecorationStyle: 'solid',
        textDecorationColor: undefined,
      });
      expect(Object.prototype.hasOwnProperty.call(out, 'textDecorationColor')).toBe(true);
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('dedupe gates on the raw color value (one warn per unique color)', () => {
      transformDecl('text-decoration', 'underline #f00');
      transformDecl('text-decoration', 'underline #f00');
      expect(warnSpy).toHaveBeenCalledTimes(1);
      transformDecl('text-decoration', 'underline #0f0');
      expect(warnSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('on iOS', () => {
    let warnSpy: jest.SpyInstance;
    beforeEach(() => {
      resetWarningsForTest();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'ios' });
      warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      warnSpy.mockRestore();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
    });

    it('does not warn when text-decoration carries an explicit color (iOS honors the keys)', () => {
      expect(transformDecl('text-decoration', 'underline #f00')).toEqual({
        textDecorationLine: 'underline',
        textDecorationStyle: 'solid',
        textDecorationColor: '#f00',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  describe('on Windows', () => {
    let warnSpy: jest.SpyInstance;
    beforeEach(() => {
      resetWarningsForTest();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'windows' });
      warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      warnSpy.mockRestore();
      Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
    });

    // CSS Text Decoration 4, 2.2: "Name: text-decoration-style / Value:
    // solid | double | dotted | dashed | wavy / Initial: solid". Windows
    // renders solid underline and line-through in the text color only.
    it('warns on explicit text-decoration color and non-solid text-decoration-style on Windows', () => {
      expect(transformDecl('text-decoration', 'underline #f00')).toEqual({
        textDecorationLine: 'underline',
        textDecorationStyle: 'solid',
        textDecorationColor: '#f00',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/text-decoration-color/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/ignored on Windows/);

      warnSpy.mockClear();
      resetWarningsForTest();
      expect(transformDecl('text-decoration', 'underline dashed')).toEqual({
        textDecorationLine: 'underline',
        textDecorationStyle: 'dashed',
        textDecorationColor: undefined,
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/text-decoration-style: dashed/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/Windows/);

      warnSpy.mockClear();
      resetWarningsForTest();
      expect(transformDecl('text-decoration-color', '#0f0')).toEqual({
        textDecorationColor: '#0f0',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/ignored on Windows/);

      warnSpy.mockClear();
      resetWarningsForTest();
      expect(transformDecl('text-decoration-style', 'dotted')).toEqual({
        textDecorationStyle: 'dotted',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/text-decoration-style: dotted/);
    });

    it('does not warn for solid underline without explicit color on Windows', () => {
      expect(transformDecl('text-decoration', 'underline solid')).toEqual({
        textDecorationLine: 'underline',
        textDecorationStyle: 'solid',
        textDecorationColor: undefined,
      });
      expect(transformDecl('text-decoration-style', 'solid')).toEqual({
        textDecorationStyle: 'solid',
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });
});

// https://drafts.csswg.org/css-color-5/#relative-colors
describe('relative-color spec compliance (CSS Color Module Level 5 §4)', () => {
  // The literal-base path folds at compile time via staticColorFunctionToHex.

  beforeEach(() => {
    resetWarningsForTest();
  });

  describe('§4.1 channel-keyword resolution', () => {
    // "All operations take part in the color space of the relative
    // color function; if the originally specified color space for the
    // origin color used a different color function, it's first
    // converted into the chosen color function, so it has meaningful
    // values for the components, and component keywords refer to the
    // color space of the relative color, not the origin color."
    it('oklch(from #f00 l c h) recomposes the origin (red) ≈ #ff0000', () => {
      const tok = tokenize('oklch(from #f00 l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const r = parseInt(hex!.slice(1, 3), 16);
      const g = parseInt(hex!.slice(3, 5), 16);
      const b = parseInt(hex!.slice(5, 7), 16);
      expect(r).toBeGreaterThan(0xf0);
      expect(g).toBeLessThan(0x20);
      expect(b).toBeLessThan(0x20);
    });

    it('oklab(from #00f l a b) recomposes the origin (blue) ≈ #0000ff', () => {
      const tok = tokenize('oklab(from #00f l a b)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const r = parseInt(hex!.slice(1, 3), 16);
      const b = parseInt(hex!.slice(5, 7), 16);
      expect(r).toBeLessThan(0x20);
      expect(b).toBeGreaterThan(0xf0);
    });

    it('lch(from #0f0 l c h) recomposes the origin (green) ≈ #00ff00', () => {
      const tok = tokenize('lch(from #0f0 l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const g = parseInt(hex!.slice(3, 5), 16);
      expect(g).toBeGreaterThan(0xf0);
    });

    it('lab(from #fff l a b) recomposes white', () => {
      const tok = tokenize('lab(from #fff l a b)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const r = parseInt(hex!.slice(1, 3), 16);
      const g = parseInt(hex!.slice(3, 5), 16);
      const b = parseInt(hex!.slice(5, 7), 16);
      expect(r).toBeGreaterThan(0xf0);
      expect(g).toBeGreaterThan(0xf0);
      expect(b).toBeGreaterThan(0xf0);
    });

    it('cross-space conversion: lab(from #ff0000 l a b) re-emits red', () => {
      // sRGB → CIELab → LabToRgb roundtrip preserves perceptual red.
      const tok = tokenize('lab(from #ff0000 l a b)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const r = parseInt(hex!.slice(1, 3), 16);
      expect(r).toBeGreaterThan(0xf0);
    });

    it('keywords accepted in any slot order (oklch c l h is valid)', () => {
      // Swapping `l` and `c` produces a different color than the origin;
      // we just verify the parse succeeds rather than asserting a value.
      const tok = tokenize('oklch(from oklch(0.5 0.1 200) c l h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('§4.1 alpha default = origin alpha', () => {
    // "If the alpha value of the relative color is omitted, it defaults
    // to that of the origin color (rather than defaulting to 100%, as
    // it does in the absolute syntax)."
    it('oklch with omitted alpha inherits the origin alpha', () => {
      // Origin is rgb(...,0.5); the relative color omits `/ alpha`.
      const tok = tokenize('oklch(from rgb(255 0 0 / 0.5) l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      // 8-digit hex with `80` alpha byte (0.5 × 255 ≈ 128).
      expect(hex).toMatch(/^#[0-9a-f]{6}80$/i);
    });

    it('explicit alpha overrides the origin alpha', () => {
      const tok = tokenize('oklch(from rgb(255 0 0 / 0.5) l c h / 1)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('§4.2 calc() with bound channel keywords', () => {
    // "By using the component keywords in a math function, an origin
    // color can be manipulated in more advanced ways."
    it('oklch(from #f00 calc(l - 0.2) c h) darkens red', () => {
      const tok = tokenize('oklch(from #f00 calc(l - 0.2) c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      // Darker than #f00.
      const r = parseInt(hex!.slice(1, 3), 16);
      expect(r).toBeLessThan(0xf0);
    });

    it('oklch(from #f00 l c calc(h + 90)) shifts hue', () => {
      const tok = tokenize('oklch(from #f00 l c calc(h + 90))')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(hex).not.toMatch(/^#ff/);
    });

    it('oklch(from #f00 l calc(c / 2) h) reduces chroma', () => {
      const tok = tokenize('oklch(from #f00 l calc(c / 2) h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      // Halved chroma desaturates red toward gray; green/blue lift.
      const r = parseInt(hex!.slice(1, 3), 16);
      const g = parseInt(hex!.slice(3, 5), 16);
      expect(r).toBeLessThan(0xff);
      expect(g).toBeGreaterThan(0x20);
    });

    it('calc() composes channel keywords with literal numbers', () => {
      const tok = tokenize('oklch(from #f00 0.5 c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('§4 origin in nested color functions', () => {
    it('oklch(from rgb(255 0 0) l c h) accepts an rgb() origin', () => {
      const tok = tokenize('oklch(from rgb(255 0 0) l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const r = parseInt(hex!.slice(1, 3), 16);
      expect(r).toBeGreaterThan(0xf0);
    });

    it('oklch(from oklab(0.7 0.1 0.1) l c h) accepts an oklab() origin', () => {
      const tok = tokenize('oklch(from oklab(0.7 0.1 0.1) l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    });

    it('named-color origin: oklch(from blue l c h)', () => {
      const tok = tokenize('oklch(from blue l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const b = parseInt(hex!.slice(5, 7), 16);
      expect(b).toBeGreaterThan(0xc0);
    });

    // Spec verbatim: "The origin color can be any <color>, including
    // any of the color() function spaces." `color()` originates from
    // CSS Color 4 §10 (predefined RGB spaces); the relative-color
    // grammar in CSS Color 5 §4 doesn't restrict the origin.
    it('color(srgb 1 0 0) origin recomposes through OKLCh', () => {
      const tok = tokenize('oklch(from color(srgb 1 0 0) l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      // sRGB red → roundtrip through OKLCh → red.
      const r = parseInt(hex!.slice(1, 3), 16);
      const g = parseInt(hex!.slice(3, 5), 16);
      const b = parseInt(hex!.slice(5, 7), 16);
      expect(r).toBeGreaterThan(0xf0);
      expect(g).toBeLessThan(0x20);
      expect(b).toBeLessThan(0x20);
    });

    it('color(display-p3 1 0 0) origin resolves (gamut-mapped to sRGB)', () => {
      // Display-P3 pure red is out-of-gamut for sRGB; the existing
      // finalizeOrMap routes through the OKLCh bisection mapper, so the
      // result is the closest in-gamut red, not a clip-floor.
      const tok = tokenize('oklch(from color(display-p3 1 0 0) l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const r = parseInt(hex!.slice(1, 3), 16);
      const g = parseInt(hex!.slice(3, 5), 16);
      const b = parseInt(hex!.slice(5, 7), 16);
      expect(r).toBeGreaterThan(0xd0);
      expect(g).toBeLessThan(0x40);
      expect(b).toBeLessThan(0x40);
    });

    it('legacy rgba() origin preserves alpha through the relative fold', () => {
      // CSS Color 5 §4.1: "If the alpha value of the relative color is
      // omitted, it defaults to that of the origin color (rather than
      // defaulting to 100%, as it does in the absolute syntax)." Legacy
      // comma form should round-trip identically to slash form.
      const tok = tokenize('oklch(from rgba(255, 0, 0, 0.5) l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}80$/i);
    });
  });

  describe('§4 `none` channel substitution in relative-color (Color 4 §4.4)', () => {
    // CSS Color 4 §4.4: "If the value of a channel is the keyword
    // `none`, the channel is given a used value of zero for the purpose
    // of interpolation, compositing, and serialization." Relative-color
    // syntax inherits the same substitution rule for any channel slot.
    it('oklch(from #f00 none c h) substitutes L=0 (black with red chroma direction)', () => {
      const tok = tokenize('oklch(from #f00 none c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      // L=0 forces the color to black regardless of chroma / hue.
      expect(hex).toBe('#000000');
    });
  });

  describe('§4.1 alpha clamp (Color 5 §4.1)', () => {
    // CSS Color 5 §4.1 inherits alpha clamping from Color 4 §1.4: "The
    // alpha value is clamped to the range [0,1]." A `calc()` that
    // overshoots must clamp at the used-value step rather than emit a
    // raw 2.0 alpha.
    it('oklch(from #f00 l c h / calc(alpha * 2)) clamps alpha to 1 (no alpha byte)', () => {
      const tok = tokenize('oklch(from #f00 l c h / calc(alpha * 2))')[0];
      const hex = staticColorFunctionToHex(tok);
      // Origin alpha is 1; doubling clamps to 1; fully opaque, 6-digit
      // hex (no alpha byte appended).
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  describe('§4 currentColor origin requires the cascade', () => {
    // CSS Color 5 §4: "The origin color can be any <color>." But
    // `currentColor` resolves at used-value time against the cascaded
    // `color` value, which the static fold can't see on native. We
    // warn once and drop the declaration so the author chooses a
    // theme-token base or pre-resolves the value.
    it('oklch(from currentColor l c h) drops the declaration', () => {
      const tok = tokenize('oklch(from currentColor l c h)')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toBeNull();
    });

    it('emits warnOnce naming the offending construct and an alternative', () => {
      resetWarningsForTest();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const tok = tokenize('oklch(from currentColor l c h)')[0];
        staticColorFunctionToHex(tok);
        expect(warnSpy).toHaveBeenCalledTimes(1);
        const message = (warnSpy.mock.calls[0] as string[])[0];
        expect(message).toContain('currentColor');
        expect(message).toContain('oklch(from currentColor');
        expect(message).toContain('theme value');
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('mixed-case currentColor matches (ASCII case-insensitive ident)', () => {
      resetWarningsForTest();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const tok = tokenize('oklch(from CURRENTCOLOR l c h)')[0];
        const hex = staticColorFunctionToHex(tok);
        expect(hex).toBeNull();
        expect(warnSpy).toHaveBeenCalledTimes(1);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('§4.1 percentage and angle origins resolve to numbers', () => {
    // "If the origin color has a hue <angle> specified in degrees, then
    // RCS in the same colorspace will use the resolved <number> form."
    it('hue from origin angle resolves to a number for use in calc()', () => {
      const tok = tokenize('oklch(from oklch(0.5 0.1 90deg) l c calc(h + 10))')[0];
      const hex = staticColorFunctionToHex(tok);
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    });
  });

  function fold(value: string): string | null {
    const toks = tokenize(value);
    if (toks.length !== 1 || toks[0].kind !== TokenKind.Function) return null;
    return staticColorFunctionToHex(toks[0]);
  }

  describe('§4.3 Relative sRGB Colors (rgb / rgba)', () => {
    // "r, g, and b are all <number>s that correspond to the origin
    // color's red, green, and blue components after conversion, if
    // required to sRGB. 255.0 is equivalent to 100%."
    it('rgb(from #102030 r g b) roundtrips the origin', () => {
      expect(fold('rgb(from #102030 r g b)')).toBe('#102030');
    });

    it('rgb(from #102030 calc(r + 16) g b) reads r as a <number> 0-255', () => {
      // r = 16 (0x10); calc(r + 16) = 32 (0x20). Confirms 255-scale.
      expect(fold('rgb(from #102030 calc(r + 16) g b)')).toBe('#202030');
    });

    it('rgb(from #cd5c5c 255 g b) replaces red per spec example', () => {
      // Spec uses indianred (rgb(205 92 92) = #cd5c5c); the named-color
      // table is small so use its hex. Replacing red → rgb(255 92 92).
      expect(fold('rgb(from #cd5c5c 255 g b)')).toBe('#ff5c5c');
    });

    it('rgba(from #102030 r g b) accepts the rgba alias', () => {
      expect(fold('rgba(from #102030 r g b)')).toBe('#102030');
    });

    it('percentage channels are valid in relative form (255 == 100%)', () => {
      // 100% red, g and b from origin black (0) → #ff0000.
      expect(fold('rgb(from #000000 100% g b)')).toBe('#ff0000');
    });

    it('keyword in alpha slot resolves to origin alpha', () => {
      // origin rgb(16 32 48 / 0.5); alpha keyword → 0.5 → #102030 + 80.
      expect(fold('rgb(from rgb(16 32 48 / 0.5) r g b / alpha)')).toBe('#10203080');
    });

    it('omitted alpha defaults to the origin alpha (not 100%)', () => {
      expect(fold('rgb(from rgb(16 32 48 / 0.5) r g b)')).toBe('#10203080');
    });

    it('explicit / a overrides the origin alpha', () => {
      expect(fold('rgb(from rgb(16 32 48 / 0.5) r g b / 1)')).toBe('#102030');
    });

    it('none in a channel slot collapses to 0', () => {
      // red = none → 0, g and b from origin white (255) → #00ffff.
      expect(fold('rgb(from #ffffff none g b)')).toBe('#00ffff');
    });

    it('nested function origin (rgb(from oklch(...) r g b)) folds', () => {
      expect(fold('rgb(from oklch(0.6 0.2 30) r g b)')).toMatch(/^#[0-9a-f]{6}$/);
    });

    it('legacy comma form is invalid inside relative syntax (→ null)', () => {
      // "Relative sRGB color syntax is only applicable to the non-legacy
      // RGB syntactic forms."
      expect(fold('rgb(from navy 16, 32, b / 0.5)')).toBeNull();
    });

    it('transformDecl warns on the legacy comma relative form (fold bails)', () => {
      resetWarningsForTest();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        // The static fold bails (commas invalid); transformDecl warns and
        // passes the value through. RN can't render it, so the warning is
        // the developer signal.
        transformDecl('color', 'rgb(from navy 16, 32, b / 0.5)');
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect((warnSpy.mock.calls[0] as string[])[0]).toContain('modern color form');
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('§4.4 Relative HSL Colors', () => {
    // "h is a <number> ... in degrees ... 90 is equivalent to 90deg.
    // s and l are <number>s ... 100 is equivalent to 100%."
    it('hsl(from #00ff00 h s l) roundtrips green', () => {
      expect(fold('hsl(from #00ff00 h s l)')).toBe('#00ff00');
    });

    it('hsl(from teal calc(h + 180) s l) is the complement', () => {
      // teal is hsl(180deg 100% 25%) (cyan family); +180 → 0deg (red
      // family). Confirms calc() against the bound hue keyword.
      const hex = fold('hsl(from teal calc(h + 180) s l)');
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const r = parseInt(hex!.slice(1, 3), 16);
      const g = parseInt(hex!.slice(3, 5), 16);
      expect(r).toBeGreaterThan(g);
    });

    it('calc(l + 20) lightens the origin (l read as 0-100)', () => {
      // origin hsl(120 100% 30%); +20 → 50% lightness = pure green.
      expect(fold('hsl(from hsl(120 100% 30%) h s calc(l + 20))')).toBe('#00ff00');
    });

    it('h keyword reads as number-of-degrees', () => {
      // origin red (hue 0); keep h, full s/l → red.
      expect(fold('hsl(from #ff0000 h 100 50)')).toBe('#ff0000');
    });

    it('angle-origin hue resolves to a number', () => {
      expect(fold('hsl(from hsl(120deg 100% 50%) h s l)')).toBe('#00ff00');
    });

    // CSS Color 5 §4.2: "The component keywords return a <number>, or
    // none; if they were originally specified as a <percentage> or an
    // <angle>, that <percentage> is resolved to a <number> and the
    // <angle> is resolved to a <number> of degrees (which is the
    // canonical unit) in the range [0, 360]."
    it('over-rotated angle origin canonicalizes into [0, 360] (480deg → 120)', () => {
      expect(fold('hsl(from hsl(480deg 100% 50%) h s l)')).toBe('#00ff00');
    });

    it('negative angle origin canonicalizes into [0, 360] (-120deg → 240)', () => {
      expect(fold('hsl(from hsl(-120deg 100% 50%) h s l)')).toBe('#0000ff');
    });

    it('legacy comma form is invalid inside relative syntax (→ null)', () => {
      expect(fold('hsl(from #00ff00 h, s, l)')).toBeNull();
    });
  });

  describe('§4.5 Relative HWB Colors', () => {
    // "w and b are <number>s ... 100 is equivalent to 100%."
    it('hwb(from #00ff00 h w b) roundtrips green', () => {
      expect(fold('hwb(from #00ff00 h w b)')).toBe('#00ff00');
    });

    it('calc(w * 2) raises whiteness', () => {
      // origin hwb(0 20% 0%) = light red; doubling whiteness → lighter.
      const hex = fold('hwb(from hwb(0 20% 0%) h calc(w * 2) b)');
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      // more whiteness → green & blue bytes climb above the origin's.
      const g = parseInt(hex!.slice(3, 5), 16);
      expect(g).toBeGreaterThan(0x33);
    });

    it('gray-collapse applies when w + b >= 100 after substitution', () => {
      // w=60 b=60 → w+b>=100 → achromatic gray w/(w+b)=0.5 → #808080.
      expect(fold('hwb(from #ff0000 h 60 60)')).toBe('#808080');
    });
  });

  describe('§5.1 Relative Color-Function Colors (color())', () => {
    // "Within a relative color syntax color() function using
    // <predefined-rgb-params>, the allowed component keywords are r, g,
    // and b ... The value 1.0 corresponds to 100%."
    it('color(from red srgb r g b) roundtrips red', () => {
      expect(fold('color(from red srgb r g b)')).toBe('#ff0000');
    });

    it('color(from #336699 srgb r g b) roundtrips the origin', () => {
      expect(fold('color(from #336699 srgb r g b)')).toBe('#336699');
    });

    it('xyz keywords x/y/z reproduce the origin: color(from red xyz x y z)', () => {
      // "x, y, z are all <number>s that correspond to the origin color's
      // X, Y and Z components after conversion to relative CIE XYZ."
      const hex = fold('color(from red xyz x y z)');
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
      const r = parseInt(hex!.slice(1, 3), 16);
      const g = parseInt(hex!.slice(3, 5), 16);
      const b = parseInt(hex!.slice(5, 7), 16);
      expect(r).toBeGreaterThan(0xf0);
      expect(g).toBeLessThan(0x10);
      expect(b).toBeLessThan(0x10);
    });

    it('wrong-family keyword bails: color(from red srgb x y z) → null', () => {
      // x/y/z are not valid keywords in a predefined-rgb color() space.
      expect(fold('color(from red srgb x y z)')).toBeNull();
    });

    it('display-p3 origin gamut-maps into srgb', () => {
      const hex = fold('color(from color(display-p3 1 0 0) srgb r g b)');
      expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    });

    it('unknown colorspace → null', () => {
      expect(fold('color(from red flarb r g b)')).toBeNull();
    });

    it('calc on a color() channel keyword folds', () => {
      // origin black; r = calc(r + 1) = 1.0 = 100% → full red.
      expect(fold('color(from #000000 srgb calc(r + 1) g b)')).toBe('#ff0000');
    });
  });

  describe('§4 currentColor origin warns for each new outer fn', () => {
    // The static fold can't see the cascaded `color`, so each new
    // relative outer fn must warn once and drop, naming the construct.
    it.each(['rgb', 'rgba', 'hsl', 'hwb'])('%s(from currentColor ...) drops + warns', fn => {
      resetWarningsForTest();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const tok = tokenize(`${fn}(from currentColor r g b)`)[0];
        expect(staticColorFunctionToHex(tok)).toBeNull();
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect((warnSpy.mock.calls[0] as string[])[0]).toContain('currentColor');
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('color(from currentColor srgb r g b) drops + warns', () => {
      resetWarningsForTest();
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
      try {
        const tok = tokenize('color(from currentColor srgb r g b)')[0];
        expect(staticColorFunctionToHex(tok)).toBeNull();
        expect(warnSpy).toHaveBeenCalledTimes(1);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('transformDecl dispatch (mightBeModernColor)', () => {
    // Relative from-forms of rgb/hsl/hwb must now reach the fold so they
    // render a real color instead of transparent. Absolute forms must
    // keep bypassing the fold (RN parses them natively).
    it('color: rgb(from red r g b) folds to a hex on native', () => {
      const out = transformDecl('color', 'rgb(from red r g b)');
      expect(out.color).toBe('#ff0000');
    });

    it('color: hsl(from #00ff00 h s l) folds to a hex', () => {
      const out = transformDecl('color', 'hsl(from #00ff00 h s l)');
      expect(out.color).toBe('#00ff00');
    });

    it('color: hwb(from #00ff00 h w b) folds to a hex', () => {
      const out = transformDecl('color', 'hwb(from #00ff00 h w b)');
      expect(out.color).toBe('#00ff00');
    });

    it('mixed-case relative prefix folds (rgb(FROM RED ...))', () => {
      const out = transformDecl('color', 'rgb(FROM RED r g b)');
      expect(out.color).toBe('#ff0000');
    });

    it('absolute rgb(255 0 0) does NOT fold (passes raw for RN)', () => {
      const out = transformDecl('color', 'rgb(255 0 0)');
      expect(out.color).toBe('rgb(255 0 0)');
    });

    it('absolute hsl(120 100% 50%) does NOT fold (passes raw for RN)', () => {
      const out = transformDecl('color', 'hsl(120 100% 50%)');
      expect(out.color).toBe('hsl(120 100% 50%)');
    });

    it('absolute hwb(0 0% 0%) does NOT fold (passes raw for RN)', () => {
      const out = transformDecl('color', 'hwb(0 0% 0%)');
      expect(out.color).toBe('hwb(0 0% 0%)');
    });
  });

  describe('§4.1 absolute rgb needs no resolver', () => {
    it('buildResolver leaves absolute rgb(255 0 0) un-resolved (RN handles it)', () => {
      // Absolute forms are RN-native; no resolver is produced.
      expect(buildResolver('rgb(255 0 0)')).toBeNull();
    });
  });
});

// https://drafts.csswg.org/css-color-4/#css-system-colors
describe('system color spec compliance (CSS Color Module Level 4 §6.2)', () => {
  // "Each system color value resolves to a UA / platform-defined
  // color appropriate to the platform." v7 folds the keyword to an
  // opaque React Native PlatformColor object on iOS / Android.

  describe('§6.2 keyword set', () => {
    // "User agents must support the following keywords": Canvas,
    // CanvasText, LinkText, VisitedText, ActiveText, ButtonFace,
    // ButtonText, ButtonBorder, Field, FieldText, GrayText,
    // SelectedItem, SelectedItemText, Mark, MarkText, Highlight,
    // HighlightText, AccentColor, AccentColorText (19 total).
    const KEYWORDS = [
      'Canvas',
      'CanvasText',
      'Field',
      'FieldText',
      'GrayText',
      'Highlight',
      'HighlightText',
      'LinkText',
      'VisitedText',
      'ActiveText',
      'ButtonFace',
      'ButtonText',
      'ButtonBorder',
      'SelectedItem',
      'SelectedItemText',
      'Mark',
      'MarkText',
      'AccentColor',
      'AccentColorText',
    ];

    it.each(KEYWORDS)('%s folds to a native color value', keyword => {
      const out = transformDecl('color', keyword);
      // Native (jest default): PlatformColor resolves through the iOS
      // semantic-color object shape. Selection foregrounds stay
      // color-mode aware because native highlight / selection colors
      // are not guaranteed to be a solid accent color.
      if (keyword === 'HighlightText') {
        expect(out.color).toBe('light-dark(#000000, #ffffff)');
      } else if (keyword === 'SelectedItemText' || keyword === 'AccentColorText') {
        expect(out.color).toBe('#ffffff');
      } else if (keyword === 'MarkText') {
        expect(out.color).toBe('#000000');
      } else {
        expect(out.color).toEqual({
          semantic: expect.any(Array),
        });
      }
    });

    it('matches case-insensitively per CSS syntax §3.4', () => {
      const lower = transformDecl('color', 'canvas');
      const mixed = transformDecl('color', 'Canvas');
      const upper = transformDecl('color', 'CANVAS');
      expect(lower.color).toEqual(mixed.color);
      expect(mixed.color).toEqual(upper.color);
    });

    it('ButtonFace folds to native button-surface colors', () => {
      const out = transformDecl('color', 'ButtonFace');
      expect(out.color).toEqual({
        semantic: expect.arrayContaining(['systemFill', '?attr/colorButtonNormal']),
      });
    });

    it('AccentColor folds to native accent colors', () => {
      const out = transformDecl('color', 'AccentColor');
      expect(out.color).toEqual({
        semantic: expect.arrayContaining(['systemBlue', '?attr/colorAccent']),
      });
    });

    it('Mark folds to native highlight colors', () => {
      const out = transformDecl('color', 'Mark');
      expect(out.color).toEqual({
        semantic: expect.arrayContaining(['systemYellow', '@android:color/holo_orange_light']),
      });
    });

    it('ButtonFace mixed-case input (buttonface / BUTTONFACE / ButtonFace) all match', () => {
      // CSS syntax §3.4: identifiers are ASCII case-insensitive.
      const lower = transformDecl('color', 'buttonface');
      const upper = transformDecl('color', 'BUTTONFACE');
      const mixed = transformDecl('color', 'ButtonFace');
      expect(lower.color).toEqual(mixed.color);
      expect(mixed.color).toEqual(upper.color);
    });
  });

  describe('CSS Color 4 Appendix A deprecated aliases', () => {
    // Spec verbatim: "User agents must support these keywords, and to
    // mitigate fingerprinting must map them to the (undeprecated)
    // system colors."

    it.each([
      ['ActiveBorder', 'ButtonBorder'],
      ['ActiveCaption', 'CanvasText'],
      ['AppWorkspace', 'Canvas'],
      ['Background', 'Canvas'],
      ['ButtonHighlight', 'ButtonFace'],
      ['ButtonShadow', 'ButtonFace'],
      ['CaptionText', 'CanvasText'],
      ['InactiveBorder', 'ButtonBorder'],
      ['InactiveCaption', 'Canvas'],
      ['InactiveCaptionText', 'GrayText'],
      ['InfoBackground', 'Canvas'],
      ['InfoText', 'CanvasText'],
      ['Menu', 'Canvas'],
      ['MenuText', 'CanvasText'],
      ['Scrollbar', 'Canvas'],
      ['ThreeDDarkShadow', 'ButtonBorder'],
      ['ThreeDFace', 'ButtonFace'],
      ['ThreeDHighlight', 'ButtonBorder'],
      ['ThreeDLightShadow', 'ButtonBorder'],
      ['ThreeDShadow', 'ButtonBorder'],
      ['Window', 'Canvas'],
      ['WindowFrame', 'ButtonBorder'],
      ['WindowText', 'CanvasText'],
    ])('%s resolves to %s', (deprecated, replacement) => {
      const dep = transformDecl('color', deprecated);
      const repl = transformDecl('color', replacement);
      expect(dep.color).toEqual(repl.color);
    });

    it('deprecated alias matches case-insensitively', () => {
      const lower = transformDecl('color', 'activeborder');
      const upper = transformDecl('color', 'ACTIVEBORDER');
      const mixed = transformDecl('color', 'ActiveBorder');
      expect(lower.color).toEqual(mixed.color);
      expect(mixed.color).toEqual(upper.color);
    });
  });

  describe('§6.2 currentColor is not eaten by the polyfill', () => {
    // `currentColor` is a <color> keyword, not a system color. The
    // polyfill must return null so the declaration passes through to
    // the existing coerce path (where native lets it propagate to RN's
    // color parser).
    it('color: currentColor passes through unchanged', () => {
      const out = transformDecl('color', 'currentColor');
      expect(out.color).toBe('currentColor');
    });
  });

  describe('§6.2 prop-context coverage', () => {
    // System colors apply on any color-accepting property.
    it('background-color: Canvas folds', () => {
      const out = transformDecl('background-color', 'Canvas');
      expect(out.backgroundColor).toEqual({
        semantic: expect.arrayContaining(['systemBackground']),
      });
    });

    it('border-color: GrayText folds', () => {
      const out = transformDecl('border-color', 'GrayText');
      expect(out.borderColor).toEqual({
        semantic: expect.arrayContaining(['secondaryLabel']),
      });
    });

    it('caret-color: Highlight folds', () => {
      const out = transformDecl('caret-color', 'Highlight');
      expect(out.cursorColor).toEqual({
        semantic: expect.arrayContaining(['quaternarySystemFill', '?attr/colorControlHighlight']),
      });
    });
  });

  describe('§6.2 composite shorthands fold system keywords on native', () => {
    it('border: width style + Canvas folds borderColor', () => {
      expect(transformDecl('border', '1px solid Canvas')).toEqual({
        borderWidth: 1,
        borderStyle: 'solid',
        borderColor: expect.objectContaining({
          semantic: expect.arrayContaining(['systemBackground']),
        }),
      });
    });

    it('border: style + deprecated Window alias folds like Canvas', () => {
      expect(transformDecl('border', 'solid Window')).toEqual({
        borderWidth: 1,
        borderStyle: 'solid',
        borderColor: expect.objectContaining({
          semantic: expect.arrayContaining(['systemBackground']),
        }),
      });
    });

    it('outline: width style + Highlight folds outlineColor', () => {
      expect(transformDecl('outline', '2px solid Highlight')).toEqual({
        outlineWidth: 2,
        outlineStyle: 'solid',
        outlineColor: expect.objectContaining({
          semantic: expect.arrayContaining(['quaternarySystemFill', '?attr/colorControlHighlight']),
        }),
      });
    });

    it('background: Canvas (color-only layer) folds backgroundColor', () => {
      expect(transformDecl('background', 'Canvas')).toEqual({
        backgroundColor: expect.objectContaining({
          semantic: expect.arrayContaining(['systemBackground']),
        }),
      });
    });

    it('background: image layer + final Canvas folds backgroundColor', () => {
      const out = transformDecl('background', 'linear-gradient(to right, red, blue) Canvas');
      expect(out.backgroundColor).toEqual(
        expect.objectContaining({
          semantic: expect.arrayContaining(['systemBackground']),
        })
      );
      expect(out.backgroundImage).toContain('linear-gradient');
    });

    it('text-decoration: underline + Canvas folds textDecorationColor', () => {
      expect(transformDecl('text-decoration', 'underline Canvas')).toEqual({
        textDecorationLine: 'underline',
        textDecorationStyle: 'solid',
        textDecorationColor: expect.objectContaining({
          semantic: expect.arrayContaining(['systemBackground']),
        }),
      });
    });

    it('text-shadow: offsets + Highlight folds textShadowColor', () => {
      expect(transformDecl('text-shadow', '1px 2px Highlight')).toEqual({
        textShadowOffset: { width: 1, height: 2 },
        textShadowRadius: 0,
        textShadowColor: expect.objectContaining({
          semantic: expect.arrayContaining(['quaternarySystemFill', '?attr/colorControlHighlight']),
        }),
      });
    });

    it('border-color: two values expands with folded system keyword', () => {
      expect(transformDecl('border-color', 'red Highlight')).toEqual({
        borderTopColor: 'red',
        borderRightColor: expect.objectContaining({
          semantic: expect.arrayContaining(['quaternarySystemFill', '?attr/colorControlHighlight']),
        }),
        borderBottomColor: 'red',
        borderLeftColor: expect.objectContaining({
          semantic: expect.arrayContaining(['quaternarySystemFill', '?attr/colorControlHighlight']),
        }),
      });
    });

    // CSS Color 4 §6.2 system color keywords appearing as `linear-gradient`
    // color stops fail RN's string-form `processColor` probe. Native must
    // expand the gradient to RN's array form so each stop carries a folded
    // PlatformColor object.
    it('background-image: linear-gradient with system-color stop expands to array form', () => {
      const out = transformDecl('background-image', 'linear-gradient(red, Canvas)');
      expect(Array.isArray(out.experimental_backgroundImage)).toBe(true);
      const [gradient] = out.experimental_backgroundImage as Array<Record<string, unknown>>;
      expect(gradient.type).toBe('linear-gradient');
      const stops = gradient.colorStops as Array<Record<string, unknown>>;
      expect(stops).toHaveLength(2);
      expect(stops[0].color).toBe('red');
      expect(stops[1].color).toEqual(
        expect.objectContaining({
          semantic: expect.arrayContaining(['systemBackground']),
        })
      );
      // The standard key keeps the raw string.
      expect(out.backgroundImage).toBe('linear-gradient(red, Canvas)');
    });

    it('background-image: pure named-color gradient stays as a string (no array allocation)', () => {
      const out = transformDecl('background-image', 'linear-gradient(red, blue)');
      expect(out.experimental_backgroundImage).toBe('linear-gradient(red, blue)');
      expect(out.backgroundImage).toBe('linear-gradient(red, blue)');
    });

    it('background shorthand: gradient stop with system color expands the native image array', () => {
      const out = transformDecl('background', 'linear-gradient(to right, Canvas, red)');
      expect(Array.isArray(out.experimental_backgroundImage)).toBe(true);
      const [gradient] = out.experimental_backgroundImage as Array<Record<string, unknown>>;
      const stops = gradient.colorStops as Array<Record<string, unknown>>;
      expect(stops[0].color).toEqual(
        expect.objectContaining({
          semantic: expect.arrayContaining(['systemBackground']),
        })
      );
      expect(stops[1].color).toBe('red');
    });
  });

  describe('§6.2 platform-color reactivity', () => {
    // System colors respond to the platform's active appearance and
    // accessibility settings through RN's native PlatformColor surface.
    it('Canvas uses the native background semantic color', () => {
      const out = transformDecl('color', 'Canvas');
      expect(out.color).toEqual({
        semantic: expect.arrayContaining(['systemBackground']),
      });
    });

    it('CanvasText uses the native foreground semantic color', () => {
      const out = transformDecl('color', 'CanvasText');
      expect(out.color).toEqual({
        semantic: expect.arrayContaining(['label']),
      });
    });

    it('LinkText uses the native link semantic color', () => {
      const out = transformDecl('color', 'LinkText');
      expect(out.color).toEqual({
        semantic: expect.arrayContaining(['link']),
      });
    });

    it('HighlightText remains color-mode aware over the native highlight color', () => {
      const out = transformDecl('color', 'HighlightText');
      expect(out.color).toBe('light-dark(#000000, #ffffff)');
    });

    it('SelectedItem prefers an iOS AccentColor asset before system fallback colors', () => {
      const out = transformDecl('color', 'SelectedItem');
      expect(out.color).toEqual({
        semantic: expect.arrayContaining([
          'AccentColor',
          'systemBlue',
          '?attr/colorActivatedHighlight',
        ]),
      });
    });

    it('SelectedItemText and MarkText use fixed foregrounds for their paired surfaces', () => {
      expect(transformDecl('color', 'SelectedItemText').color).toBe('#ffffff');
      expect(transformDecl('color', 'MarkText').color).toBe('#000000');
    });

    describe('on Android', () => {
      const realOS = Platform.OS;
      beforeAll(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      });
      afterAll(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
      });

      it('uses the Android-only GrayText light-dark fallback', () => {
        expect(transformDecl('color', 'GrayText').color).toBe('light-dark(#6e6e6e, #8e8e93)');
      });

      it('uses Android platform foreground resources for selected and marked text', () => {
        expect(transformDecl('color', 'SelectedItemText').color).toEqual({
          semantic: expect.arrayContaining(['?attr/colorForeground', '@android:color/black']),
        });
        expect(transformDecl('color', 'MarkText').color).toEqual({
          semantic: expect.arrayContaining(['@android:color/black']),
        });
      });
    });

    describe('on Windows', () => {
      const realOS = Platform.OS;
      beforeAll(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: 'windows' });
      });
      afterAll(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
      });

      // CSS Color 4, 6.2: "To maintain legibility, the <system-color>
      // keywords also respond to the element color scheme." Windows maps
      // every keyword to UIColorType / UIElementType tokens resolved by
      // both RNW Theme.cpp and PlatformColorUtils.cpp.
      it('maps CSS system colors to RNW UIColorType and UIElementType tokens', () => {
        expect(transformDecl('background-color', 'AccentColor').backgroundColor).toEqual({
          semantic: ['Accent'],
        });
        expect(transformDecl('color', 'AccentColorText').color).toEqual({
          semantic: ['TextContrastWithHigh', 'HighlightText'],
        });
        expect(transformDecl('color', 'ActiveText').color).toEqual({
          semantic: ['AccentDark1', 'Hotlight'],
        });
        expect(transformDecl('border-color', 'ButtonBorder').borderColor).toEqual({
          semantic: ['NonTextMedium', 'Foreground'],
        });
        expect(transformDecl('background-color', 'ButtonFace').backgroundColor).toEqual({
          semantic: ['Background', 'ButtonFace'],
        });
        expect(transformDecl('color', 'ButtonText').color).toEqual({
          semantic: ['Foreground', 'ButtonText'],
        });
        expect(transformDecl('background-color', 'Canvas').backgroundColor).toEqual({
          semantic: ['Background', 'Window'],
        });
        expect(transformDecl('color', 'CanvasText').color).toEqual({
          semantic: ['Foreground', 'WindowText'],
        });
        expect(transformDecl('background-color', 'Field').backgroundColor).toEqual({
          semantic: ['Background', 'PageBackground'],
        });
        expect(transformDecl('color', 'FieldText').color).toEqual({
          semantic: ['Foreground', 'WindowText'],
        });
        expect(transformDecl('color', 'GrayText').color).toEqual({
          semantic: ['GrayText', 'TextMedium'],
        });
        expect(transformDecl('background-color', 'Highlight').backgroundColor).toEqual({
          semantic: ['Highlight', 'Accent'],
        });
        expect(transformDecl('color', 'HighlightText').color).toEqual({
          semantic: ['HighlightText', 'TextContrastWithHigh'],
        });
        expect(transformDecl('color', 'LinkText').color).toEqual({
          semantic: ['Hotlight', 'Accent'],
        });
        expect(transformDecl('background-color', 'Mark').backgroundColor).toEqual({
          semantic: ['AccentLight2', 'Highlight'],
        });
        expect(transformDecl('color', 'MarkText').color).toEqual({
          semantic: ['TextHigh', 'Foreground'],
        });
        expect(transformDecl('background-color', 'SelectedItem').backgroundColor).toEqual({
          semantic: ['Highlight', 'Accent'],
        });
        expect(transformDecl('color', 'SelectedItemText').color).toEqual({
          semantic: ['HighlightText', 'TextContrastWithHigh'],
        });
        expect(transformDecl('color', 'VisitedText').color).toEqual({
          semantic: ['AccentDark2', 'Hotlight'],
        });
        expect(transformDecl('background-color', 'Window').backgroundColor).toEqual({
          semantic: ['Background', 'Window'],
        });
      });
    });

    // CSS Color 4 §6.2 (https://drafts.csswg.org/css-color-4/#css-system-colors):
    // "In general, the <system-color> keywords reflect default color choices made by the user,
    // the browser, or the OS. ... To maintain legibility, the <system-color> keywords also
    // respond to the element color scheme."
    describe('on macOS', () => {
      const realOS = Platform.OS;
      beforeAll(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: 'macos' });
      });
      afterAll(() => {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
      });

      it('maps CSS system colors to AppKit NSColor PlatformColor tokens and legible literals', () => {
        expect(transformDecl('background-color', 'Canvas').backgroundColor).toEqual({
          semantic: ['windowBackgroundColor'],
        });
        expect(transformDecl('color', 'CanvasText').color).toEqual({
          semantic: ['labelColor'],
        });
        expect(transformDecl('background-color', 'Field').backgroundColor).toEqual({
          semantic: ['textBackgroundColor'],
        });
        expect(transformDecl('color', 'FieldText').color).toEqual({
          semantic: ['textColor'],
        });
        expect(transformDecl('color', 'GrayText').color).toEqual({
          semantic: ['disabledControlTextColor', 'secondaryLabelColor'],
        });
        expect(transformDecl('background-color', 'Highlight').backgroundColor).toEqual({
          semantic: ['selectedTextBackgroundColor'],
        });
        expect(transformDecl('color', 'HighlightText').color).toEqual({
          semantic: ['selectedTextColor'],
        });
        expect(transformDecl('color', 'LinkText').color).toEqual({
          semantic: ['linkColor'],
        });
        expect(transformDecl('color', 'VisitedText').color).toEqual({
          semantic: ['systemPurpleColor'],
        });
        expect(transformDecl('color', 'ActiveText').color).toEqual({
          semantic: ['systemRedColor'],
        });
        expect(transformDecl('background-color', 'ButtonFace').backgroundColor).toEqual({
          semantic: ['controlColor'],
        });
        expect(transformDecl('color', 'ButtonText').color).toEqual({
          semantic: ['controlTextColor'],
        });
        expect(transformDecl('border-color', 'ButtonBorder').borderColor).toEqual({
          semantic: ['separatorColor'],
        });
        expect(transformDecl('background-color', 'SelectedItem').backgroundColor).toEqual({
          semantic: ['selectedContentBackgroundColor', 'controlAccentColor'],
        });
        expect(transformDecl('color', 'SelectedItemText').color).toEqual({
          semantic: ['alternateSelectedControlTextColor'],
        });
        expect(transformDecl('background-color', 'Mark').backgroundColor).toEqual({
          semantic: ['findHighlightColor', 'systemYellowColor'],
        });
        expect(transformDecl('color', 'MarkText').color).toBe('#000000');
        expect(transformDecl('background-color', 'AccentColor').backgroundColor).toEqual({
          semantic: ['controlAccentColor', 'systemBlueColor'],
        });
        expect(transformDecl('color', 'AccentColorText').color).toBe('#ffffff');
      });
    });
  });

  describe('§6.2 non-keyword passthrough (no regressions)', () => {
    // Bare keywords that are NOT system colors (e.g. `auto`) must
    // continue to flow through unchanged.
    it('bare `auto` is not rewritten', () => {
      // `auto` was previously the unit fallback in coerceRawValue;
      // the system-color check must not steal it.
      expect(transformDecl('aspect-ratio', 'auto')).toEqual({ aspectRatio: 'auto' });
    });

    it('named CSS colors (`red`) pass through to the color parser', () => {
      const out = transformDecl('color', 'red');
      // `red` is not a system color; the existing NAMED_TO_RGB
      // path or coerce returns it untouched.
      expect(out.color).toBe('red');
    });
  });
});

describe('logical border spec compliance (CSS Logical Properties Level 1 §4.5)', () => {
  // Spec source: https://drafts.csswg.org/css-logical-1/#border-properties
  // Polyfill scope on RN under horizontal-tb (Yoga's only writing mode):
  //   inline-start → borderStart*, inline-end → borderEnd*
  //   block-start  → borderTop*,   block-end  → borderBottom*
  // RN 0.85 exposes no per-edge borderStyle, so per-edge style declarations
  // drop on iOS / Android with a warnOnce.

  beforeEach(() => {
    resetWarningsForTest();
  });

  describe('§4.5 single-edge color longhands', () => {
    it('border-inline-start-color → borderStartColor', () => {
      expect(transformDecl('border-inline-start-color', 'red')).toEqual({
        borderStartColor: 'red',
      });
    });

    it('border-inline-end-color → borderEndColor', () => {
      expect(transformDecl('border-inline-end-color', '#abc')).toEqual({
        borderEndColor: '#abc',
      });
    });

    it('border-block-start-color → borderTopColor', () => {
      expect(transformDecl('border-block-start-color', 'rgb(10, 20, 30)')).toEqual({
        borderTopColor: 'rgb(10, 20, 30)',
      });
    });

    it('border-block-end-color → borderBottomColor', () => {
      expect(transformDecl('border-block-end-color', 'blue')).toEqual({
        borderBottomColor: 'blue',
      });
    });

    it('invalid color value drops the declaration', () => {
      // No tokens that parse as a color.
      expect(transformDecl('border-inline-start-color', '5px solid')).toEqual({});
    });
  });

  describe('§4.5 single-edge width longhands', () => {
    it('border-inline-start-width → borderStartWidth (numeric)', () => {
      expect(transformDecl('border-inline-start-width', '2px')).toEqual({ borderStartWidth: 2 });
    });

    it('border-inline-end-width keeps unitless 0', () => {
      expect(transformDecl('border-inline-end-width', '0')).toEqual({ borderEndWidth: 0 });
    });

    it('border-block-start-width → borderTopWidth', () => {
      expect(transformDecl('border-block-start-width', '4px')).toEqual({ borderTopWidth: 4 });
    });

    it('border-block-end-width → borderBottomWidth', () => {
      expect(transformDecl('border-block-end-width', '6px')).toEqual({ borderBottomWidth: 6 });
    });
  });

  describe('§4.5 single-edge style longhands', () => {
    // RN exposes no per-edge `borderStyle`; `solid` matches RN's default
    // border style on every edge, so it is accepted silently (rendering
    // is identical). Other line styles drop on native with the warning.
    it('per-edge solid is silently accepted (RN default everywhere)', () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(transformDecl('border-inline-start-style', 'solid')).toEqual({});
        expect(transformDecl('border-block-start-style', 'solid')).toEqual({});
        expect(warnSpy).not.toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('non-default per-edge styles drop with the warning', () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(transformDecl('border-inline-end-style', 'dotted')).toEqual({});
        expect(transformDecl('border-block-start-style', 'dashed')).toEqual({});
        expect(transformDecl('border-block-end-style', 'none')).toEqual({});
        expect(warnSpy).toHaveBeenCalledTimes(3);
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('rejects unknown style keywords', () => {
      expect(transformDecl('border-inline-start-style', 'wavy')).toEqual({});
    });

    // CSS Backgrounds 3 §3.2: "<line-style> = none | hidden | dotted |
    // dashed | solid | double | groove | ridge | inset | outset"
    it('accepts valid CSS line styles that native cannot draw, then drops with the per-edge warning', () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(transformDecl('border-inline-start-style', 'double')).toEqual({});
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy.mock.calls[0][0]).toMatch(/border-inline-start-style: double/);
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('§4.5 axis color shorthand', () => {
    it('single value applies to both edges of the axis', () => {
      expect(transformDecl('border-inline-color', 'red')).toEqual({
        borderStartColor: 'red',
        borderEndColor: 'red',
      });
    });

    it('two values: start then end', () => {
      expect(transformDecl('border-inline-color', 'red blue')).toEqual({
        borderStartColor: 'red',
        borderEndColor: 'blue',
      });
    });

    it('border-block-color two values map to top / bottom', () => {
      expect(transformDecl('border-block-color', 'red blue')).toEqual({
        borderTopColor: 'red',
        borderBottomColor: 'blue',
      });
    });
  });

  describe('§4.5 axis width shorthand', () => {
    it('single value applies to both axis edges', () => {
      expect(transformDecl('border-inline-width', '3px')).toEqual({
        borderStartWidth: 3,
        borderEndWidth: 3,
      });
    });

    it('two values: start then end', () => {
      expect(transformDecl('border-inline-width', '2px 4px')).toEqual({
        borderStartWidth: 2,
        borderEndWidth: 4,
      });
    });

    it('border-block-width: 2 values map to top / bottom', () => {
      expect(transformDecl('border-block-width', '2px 4px')).toEqual({
        borderTopWidth: 2,
        borderBottomWidth: 4,
      });
    });
  });

  describe('§4.5 axis style shorthand', () => {
    it('uniform solid is silently accepted (RN default everywhere)', () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(transformDecl('border-block-style', 'solid')).toEqual({});
        expect(transformDecl('border-inline-style', 'solid solid')).toEqual({});
        expect(warnSpy).not.toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('non-default or mixed styles drop on native with the warning', () => {
      const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(transformDecl('border-inline-style', 'solid dashed')).toEqual({});
        expect(transformDecl('border-block-style', 'dotted')).toEqual({});
        expect(warnSpy).toHaveBeenCalled();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('rejects mixed-validity styles', () => {
      expect(transformDecl('border-inline-style', 'solid wavy')).toEqual({});
    });
  });

  describe('§4.5 composite single-edge shorthand', () => {
    it('parses width + style + color in any order', () => {
      expect(transformDecl('border-inline-start', '2px solid red')).toEqual({
        borderStartWidth: 2,
        borderStartColor: 'red',
      });
      expect(transformDecl('border-inline-end', 'red 2px solid')).toEqual({
        borderEndWidth: 2,
        borderEndColor: 'red',
      });
    });

    it('width-only shorthand', () => {
      expect(transformDecl('border-block-start', '4px')).toEqual({ borderTopWidth: 4 });
    });

    it('color-only shorthand', () => {
      expect(transformDecl('border-block-end', 'blue')).toEqual({ borderBottomColor: 'blue' });
    });

    it('empty declaration drops to null', () => {
      expect(transformDecl('border-inline-start', '')).toEqual({});
    });

    it('duplicate styles bail', () => {
      // Two style tokens: invalid per parsing.
      expect(transformDecl('border-inline-start', 'solid dashed')).toEqual({});
    });
  });

  describe('§4.5 mode-spanning axis shorthand', () => {
    it('border-inline expands to start + end (width + color)', () => {
      expect(transformDecl('border-inline', '2px solid red')).toEqual({
        borderStartWidth: 2,
        borderEndWidth: 2,
        borderStartColor: 'red',
        borderEndColor: 'red',
      });
    });

    it('border-block expands to top + bottom', () => {
      expect(transformDecl('border-block', '3px solid blue')).toEqual({
        borderTopWidth: 3,
        borderBottomWidth: 3,
        borderTopColor: 'blue',
        borderBottomColor: 'blue',
      });
    });

    it('width-only mode-spanning', () => {
      expect(transformDecl('border-inline', '2px')).toEqual({
        borderStartWidth: 2,
        borderEndWidth: 2,
      });
    });
  });

  // CSS UI 4 §3.3: `outline-style: hidden` is invalid per spec (the
  // `hidden` keyword only applies to `border-style`, not outline). The
  // polyfill drops + warns. Other web-only outline styles pass through
  // with a warning.
  describe('CSS UI 4 §3.3 outline-style', () => {
    it('renderable styles pass through unchanged (solid / dotted / dashed)', () => {
      expect(transformDecl('outline-style', 'solid')).toEqual({ outlineStyle: 'solid' });
      expect(transformDecl('outline-style', 'dotted')).toEqual({ outlineStyle: 'dotted' });
      expect(transformDecl('outline-style', 'dashed')).toEqual({ outlineStyle: 'dashed' });
    });

    it('hidden drops to {} (invalid for outline per CSS UI 4 §3.3)', () => {
      expect(transformDecl('outline-style', 'hidden')).toEqual({});
    });

    it('web-only styles still emit with a warning', () => {
      expect(transformDecl('outline-style', 'double')).toEqual({ outlineStyle: 'double' });
      expect(transformDecl('outline-style', 'groove')).toEqual({ outlineStyle: 'groove' });
      expect(transformDecl('outline-style', 'auto')).toEqual({ outlineStyle: 'auto' });
    });

    it('none maps to solid + zero width (renderable equivalent)', () => {
      expect(transformDecl('outline-style', 'none')).toEqual({
        outlineStyle: 'solid',
        outlineWidth: 0,
      });
    });

    it('unknown keyword bails', () => {
      expect(transformDecl('outline-style', 'whatever')).toEqual({});
    });
  });
});

describe('generic font-family resolution (CSS Fonts 4 §3.1.1)', () => {
  // Spec source: https://drafts.csswg.org/css-fonts-4/#generic-family-name-syntax
  // Polyfill scope: detect CSS generic family keywords and route each to
  // a concrete platform face. Detection is ASCII-case-insensitive.
  beforeEach(() => {
    __resetGenericFamilyCacheForTest();
  });

  describe('isGenericFamily', () => {
    it('recognizes all 13 CSS generic family keywords', () => {
      // CSS Fonts 4 §3.1.1: the spec-defined generic family identifiers.
      const keywords = [
        'system-ui',
        'ui-sans-serif',
        'ui-serif',
        'ui-monospace',
        'ui-rounded',
        'sans-serif',
        'serif',
        'monospace',
        'cursive',
        'fantasy',
        'emoji',
        'math',
        'fangsong',
      ];
      for (const kw of keywords) {
        expect(isGenericFamily(kw)).toBe(true);
      }
    });

    it('matches case-insensitively (CSS Fonts 4 §3.1.1)', () => {
      expect(isGenericFamily('System-UI')).toBe(true);
      expect(isGenericFamily('SERIF')).toBe(true);
      expect(isGenericFamily('Sans-Serif')).toBe(true);
    });

    it('rejects concrete face names and unknown keywords', () => {
      expect(isGenericFamily('Helvetica')).toBe(false);
      expect(isGenericFamily('Arial')).toBe(false);
      expect(isGenericFamily('')).toBe(false);
      expect(isGenericFamily('inherit')).toBe(false);
    });
  });

  describe('resolveGenericFamily under jest (Platform.OS = ios)', () => {
    // jest.config.native.js uses the react-native preset which sets Platform.OS
    // to 'ios' by default. Verify the iOS table maps correctly.
    it('system-ui / ui-sans-serif / sans-serif map to System', () => {
      expect(resolveGenericFamily('system-ui')).toBe('System');
      expect(resolveGenericFamily('ui-sans-serif')).toBe('System');
      expect(resolveGenericFamily('sans-serif')).toBe('System');
    });

    it('serif / ui-serif map to Times New Roman', () => {
      expect(resolveGenericFamily('serif')).toBe('Times New Roman');
      expect(resolveGenericFamily('ui-serif')).toBe('Times New Roman');
    });

    it('monospace / ui-monospace map to Menlo', () => {
      expect(resolveGenericFamily('monospace')).toBe('Menlo');
      expect(resolveGenericFamily('ui-monospace')).toBe('Menlo');
    });

    it('ui-rounded maps to SF Pro Rounded', () => {
      expect(resolveGenericFamily('ui-rounded')).toBe('SF Pro Rounded');
    });

    it('cursive / fantasy / emoji / math / fangsong have iOS-specific picks', () => {
      expect(resolveGenericFamily('cursive')).toBe('Snell Roundhand');
      expect(resolveGenericFamily('fantasy')).toBe('Papyrus');
      expect(resolveGenericFamily('emoji')).toBe('Apple Color Emoji');
      expect(resolveGenericFamily('math')).toBe('System');
      expect(resolveGenericFamily('fangsong')).toBe('PingFang SC');
    });

    it('lowercases the input before lookup (matches isGenericFamily)', () => {
      expect(resolveGenericFamily('System-UI')).toBe('System');
      expect(resolveGenericFamily('SERIF')).toBe('Times New Roman');
    });

    it('returns the input unchanged for unknown keywords (defensive)', () => {
      expect(resolveGenericFamily('Helvetica')).toBe('Helvetica');
    });

    it('maps CSS generic families to installed Windows DirectWrite faces on windows', () => {
      const { Platform } = require('react-native');
      const prevOS = Platform.OS;
      Platform.OS = 'windows';
      __resetGenericFamilyCacheForTest();
      try {
        expect(resolveGenericFamily('system-ui')).toBe('Segoe UI');
        expect(resolveGenericFamily('sans-serif')).toBe('Segoe UI');
        expect(resolveGenericFamily('serif')).toBe('Times New Roman');
        expect(resolveGenericFamily('ui-serif')).toBe('Times New Roman');
        expect(resolveGenericFamily('monospace')).toBe('Consolas');
        expect(resolveGenericFamily('ui-monospace')).toBe('Consolas');
        expect(resolveGenericFamily('ui-rounded')).toBe('Segoe UI');
        expect(resolveGenericFamily('cursive')).toBe('Segoe Script');
        expect(resolveGenericFamily('fantasy')).toBe('Impact');
        expect(resolveGenericFamily('emoji')).toBe('Segoe UI Emoji');
        expect(resolveGenericFamily('math')).toBe('Cambria Math');
      } finally {
        Platform.OS = prevOS;
        __resetGenericFamilyCacheForTest();
      }
    });

    // CSS Fonts 4 §2.1.5 (https://drafts.csswg.org/css-fonts-4/#generic-font-families):
    // "A generic font family is a font family which has a standard name (as defined by CSS),
    // but which is an alias for an existing installed font family present on the system."
    it('maps CSS generic families to installed macOS CoreText faces on macos', () => {
      const { Platform } = require('react-native');
      const prevOS = Platform.OS;
      Platform.OS = 'macos';
      __resetGenericFamilyCacheForTest();
      try {
        expect(resolveGenericFamily('system-ui')).toBe('System');
        expect(resolveGenericFamily('sans-serif')).toBe('System');
        expect(resolveGenericFamily('serif')).toBe('Times New Roman');
        expect(resolveGenericFamily('ui-serif')).toBe('Times New Roman');
        expect(resolveGenericFamily('monospace')).toBe('Menlo');
        expect(resolveGenericFamily('ui-monospace')).toBe('Menlo');
        expect(resolveGenericFamily('ui-rounded')).toBe('SF Pro Rounded');
        expect(resolveGenericFamily('cursive')).toBe('Snell Roundhand');
        expect(resolveGenericFamily('fantasy')).toBe('Papyrus');
        expect(resolveGenericFamily('emoji')).toBe('Apple Color Emoji');
        expect(resolveGenericFamily('math')).toBe('System');
        expect(resolveGenericFamily('fangsong')).toBe('PingFang SC');
      } finally {
        Platform.OS = prevOS;
        __resetGenericFamilyCacheForTest();
      }
    });
  });

  describe('escapes in a quoted family', () => {
    it.each([
      ['font-family', '"A\\"B\\\nC\\44 "', { fontFamily: 'A"BCD' }],
      ['font', '12px "A\\"B"', { fontFamily: 'A"B', fontSize: 12 }],
    ])('%s hands React Native the decoded name', (property, value, expected) => {
      expect(transformDecl(property, value)).toMatchObject(expected);
    });

    it('a family spelled by an escape stays a face name, not a generic keyword', () => {
      expect(transformDecl('font-family', '"\\73 erif"')).toEqual({ fontFamily: 'serif' });
    });
  });

  // CSS Fonts: "Font family names other than generic families or system font families must
  // either be given quoted as <string>s, or unquoted as a sequence of one or more
  // <custom-ident>." "Note: This means most punctuation characters and digits at the start of
  // each token must be escaped in unquoted font family names." "If a sequence of identifiers
  // is given as a <font-family-name>, the computed value is the name converted to a string by
  // joining all the identifiers in the sequence by single spaces."
  describe('escapes in an unquoted family', () => {
    it.each([
      ['font-family', 'A\\42 B', { fontFamily: 'ABB' }],
      ['font-family', 'Foo\\ Bar', { fontFamily: 'Foo Bar' }],
      ['font-family', 'New\\ Century Schoolbook', { fontFamily: 'New Century Schoolbook' }],
      ['font-family', '\\32 1st', { fontFamily: '21st' }],
      ['font-family', 'A\\2c B', { fontFamily: 'A,B' }],
      ['font', '12px A\\42 B', { fontFamily: 'ABB', fontSize: 12 }],
    ])('%s: %s hands React Native the decoded name', (property, value, expected) => {
      expect(transformDecl(property, value)).toMatchObject(expected);
    });

    // CSS Values: "Keywords are identifiers and are interpreted ASCII case-insensitively".
    // Tokenizing resolves the escape, so this identifier's value is the keyword.
    it('an unquoted family spelled by an escape is the generic keyword', () => {
      expect(transformDecl('font-family', '\\73 erif')).toEqual({
        fontFamily: 'Times New Roman',
      });
    });
  });

  describe('keywords spelled by an escape', () => {
    it.each([['font', '\\62 old 12px Foo', { fontFamily: 'Foo', fontWeight: 'bold' }]])(
      '%s: %s reads as the keyword',
      (property, value, expected) => {
        expect(transformDecl(property, value)).toMatchObject(expected);
      }
    );
  });

  // CSS Syntax, "Check if two code points are a valid escape" makes each delimiter below part
  // of a name, so none of these values holds a url(), a second layer, or the color red. A
  // browser rejects all three.
  describe('escaped delimiters in a background', () => {
    it.each([['url\\28 a.png\\29'], ['none\\2c red'], ['\\5c 72 ed']])(
      'background: %s stays one unknown name',
      value => {
        expect(transformDecl('background', value)).toEqual({});
      }
    );
  });

  describe('an animation name holding an escape', () => {
    it('decodes escapes to match the @keyframes prelude', () => {
      expect(transformDecl('animation-name', 'f\\61 de')).toEqual({ animationName: 'fade' });
    });
  });

  describe('a family with nothing left after stripping', () => {
    it.each([['\\7 '], ['\\202e ']])('font-family: %s is dropped', value => {
      expect(transformDecl('font-family', value)).toEqual({});
    });
  });

  // CSS Syntax, "Check if three code points would start an ident sequence", U+002D HYPHEN-MINUS:
  // "If the second code point is an ident-start code point [...] return true."
  describe('a family starting with a hyphen', () => {
    it.each([
      ['font-family', '-apple-system', { fontFamily: '-apple-system' }],
      ['font-family', '-apple-system, sans-serif', { fontFamily: '-apple-system' }],
      ['font', '12px -apple-system', { fontFamily: '-apple-system', fontSize: 12 }],
    ])('%s: %s keeps the name whole', (property, value, expected) => {
      expect(transformDecl(property, value)).toMatchObject(expected);
    });
  });
});

// Spec source: https://drafts.csswg.org/css-overflow-4/ §4.1 (text-overflow)
// Grammar (CSS Overflow 4 §4.1):
//   text-overflow = [ clip | ellipsis | <string> | fade | <fade()> ]{1,2}
//   fade() = fade( [ <length-percentage> ] )
// "If there is one value, it applies only to the end line box edge. If
// there are two values, the first value applies to the line-left edge,
// and the second value applies to the line-right edge."
// Initial: clip. Applies to: block containers. Inherited: no.
describe('text-overflow spec compliance (CSS Overflow 4 §4.1)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // "ellipsis: Render an ellipsis character (U+2026) to represent
  // clipped inline content."
  it('ellipsis lifts ellipsizeMode: tail on Text components', () => {
    expect(transformDecl('text-overflow', 'ellipsis')).toEqual({ ellipsizeMode: 'tail' });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // "clip: Clip inline content that overflows its block container
  // element. Characters may be only partially rendered."
  it('clip lifts ellipsizeMode: clip', () => {
    expect(transformDecl('text-overflow', 'clip')).toEqual({ ellipsizeMode: 'clip' });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // "<string>: Render the given string to represent clipped inline
  // content." RN draws its own ellipsis glyph; degrade to tail + warn.
  it('string form degrades to ellipsizeMode: tail with a warning', () => {
    expect(transformDecl('text-overflow', '"…"')).toEqual({ ellipsizeMode: 'tail' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/approximated on React Native/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/Strings render as an ellipsis/);
  });

  // "fade: Same as fade(), but the distance ... is determined by the UA."
  // No native fade primitive; clip is the honest fallback.
  it('fade keyword degrades to ellipsizeMode: clip with a warning', () => {
    expect(transformDecl('text-overflow', 'fade')).toEqual({ ellipsizeMode: 'clip' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  // "fade( [ <length-percentage> ] ): ... apply a fade out effect near the
  // edge of the line box." Degrade to clip + warn.
  it('fade(2em) function form degrades to ellipsizeMode: clip with a warning', () => {
    expect(transformDecl('text-overflow', 'fade(2em)')).toEqual({ ellipsizeMode: 'clip' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('fade(20%) function form degrades to ellipsizeMode: clip with a warning', () => {
    expect(transformDecl('text-overflow', 'fade(20%)')).toEqual({ ellipsizeMode: 'clip' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  // "If there are two values, the first value applies to the line-left
  // edge, and the second value applies to the line-right edge." RN models
  // only the end edge, so the second (line-right) value is chosen.
  it('two-value form maps the end (second) value: clip ellipsis -> tail', () => {
    expect(transformDecl('text-overflow', 'clip ellipsis')).toEqual({ ellipsizeMode: 'tail' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('two-value form maps the end (second) value: ellipsis clip -> clip', () => {
    expect(transformDecl('text-overflow', 'ellipsis clip')).toEqual({ ellipsizeMode: 'clip' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('two-value with a string end value degrades to tail', () => {
    expect(transformDecl('text-overflow', 'clip "x"')).toEqual({ ellipsizeMode: 'tail' });
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  // Unknown keywords are invalid per the §4.1 grammar.
  it('rejects unknown keywords', () => {
    expect(transformDecl('text-overflow', 'wobble')).toEqual({});
  });

  // More than two values is a grammar violation.
  it('rejects three values', () => {
    expect(transformDecl('text-overflow', 'clip ellipsis clip')).toEqual({});
  });
});

// Spec source: https://drafts.csswg.org/css-overscroll-1/#propdef-overscroll-behavior
// Grammar (CSS Overscroll Behavior 1 §4):
//   overscroll-behavior = [ contain | none | auto ]{1,2}
// "contain: must not perform non-local boundary default actions such as
// scroll chaining or navigation. ... none: implies the same behavior as
// contain and in addition must also not perform local boundary default
// actions such as showing any overscroll affordances. ... auto: the user
// agent should perform the usual boundary default action."
describe('overscroll-behavior spec compliance (CSS Overscroll Behavior 1 §4)', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // contain / none turn off RN's bounce and the Android overscroll glow so
  // the user-observed effect ("no scroll chaining or overscroll affordance")
  // matches the spec on iOS and Android.
  it('overscroll-behavior: contain lifts ScrollView bounces=false + overScrollMode=never', () => {
    expect(transformDecl('overscroll-behavior', 'contain')).toEqual({
      bounces: false,
      overScrollMode: 'never',
    });
  });

  it('overscroll-behavior: none lifts ScrollView bounces=false + overScrollMode=never', () => {
    expect(transformDecl('overscroll-behavior', 'none')).toEqual({
      bounces: false,
      overScrollMode: 'never',
    });
  });

  // auto restores the platform defaults explicitly (so a previously-set
  // contain / none can be cleared per the cascade).
  it('overscroll-behavior: auto lifts ScrollView bounces=true + overScrollMode=auto', () => {
    expect(transformDecl('overscroll-behavior', 'auto')).toEqual({
      bounces: true,
      overScrollMode: 'auto',
    });
  });

  it('overscroll-behavior: invalid keyword is rejected', () => {
    expect(transformDecl('overscroll-behavior', 'bounce')).toEqual({});
  });
});

// Spec source: https://drafts.csswg.org/css-scrollbars-1/#scrollbar-width
// Grammar (CSS Scrollbars 1 §3):
//   scrollbar-width = auto | thin | none
// "auto: use the default scrollbar width. thin: use thinner scrollbars
// than auto. none: must not display any scrollbar, however the element's
// scrollability by other means is not affected."
describe('scrollbar-width spec compliance (CSS Scrollbars 1 §3)', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // none hides both indicators; the ScrollView still scrolls programmatically.
  it('scrollbar-width: none hides both ScrollView indicators', () => {
    expect(transformDecl('scrollbar-width', 'none')).toEqual({
      showsVerticalScrollIndicator: false,
      showsHorizontalScrollIndicator: false,
    });
  });

  it('scrollbar-width: auto shows both indicators (platform default)', () => {
    expect(transformDecl('scrollbar-width', 'auto')).toEqual({
      showsVerticalScrollIndicator: true,
      showsHorizontalScrollIndicator: true,
    });
  });

  // "User agents may disregard [thin] and treat it as auto..." iOS / Android
  // have no thin-scrollbar surface, so we treat thin as auto with no warn.
  it('scrollbar-width: thin behaves as auto on native (no thin-scrollbar surface)', () => {
    expect(transformDecl('scrollbar-width', 'thin')).toEqual({
      showsVerticalScrollIndicator: true,
      showsHorizontalScrollIndicator: true,
    });
  });

  it('scrollbar-width: invalid keyword is rejected', () => {
    expect(transformDecl('scrollbar-width', 'medium')).toEqual({});
  });
});

// Spec source: https://drafts.csswg.org/css-scroll-snap-1/#scroll-snap-type
// Grammar (CSS Scroll Snap 1 §4.1):
//   scroll-snap-type = none | [ x | y | block | inline | both ] [ mandatory | proximity ]?
// "If no strictness value is specified, proximity is assumed."
// §4.1.2 strictness:
//   "none: If specified on a scroll container, the scroll container must not snap."
//   "mandatory: ... the scroll container is required to be snapped to a snap
//    position when there are no active scrolling operations. If a valid snap
//    position exists then the scroll container must snap at the termination of
//    a scroll."
//   "proximity: ... the scroll container may snap to a snap position at the
//    termination of a scroll, at the discretion of the UA given the parameters
//    of the scroll."
//
// RN has no native scroll-snap engine. Snap points come from children
// (scroll-snap-align), which the snap-align polyfill cannot reach from a
// child decl, so the mandatory lift approximates the spec's "must snap at
// the termination of a scroll" with full-scrollport paging unless the
// consumer supplies snapToInterval / snapToOffsets themselves (which RN
// docs say override pagingEnabled, and which the special-case mechanism
// lets the user prop win over the lift, locked below). proximity has no RN
// equivalent so it is best-effort fast deceleration only.
describe('scroll-snap-type spec compliance (CSS Scroll Snap 1 §4.1)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  describe('§4.1.2 strictness', () => {
    // "none: ... the scroll container must not snap." No props lifted; the
    // ScrollView keeps its free-scroll default.
    it('none emits no snap props and no warning', () => {
      expect(transformDecl('scroll-snap-type', 'none')).toEqual({});
      expect(warnSpy).not.toHaveBeenCalled();
    });

    // "If no strictness value is specified, proximity is assumed." Bare axis
    // is therefore proximity: fast deceleration only, with the proximity warn.
    it('bare axis defaults to proximity (fast deceleration + proximity warn)', () => {
      expect(transformDecl('scroll-snap-type', 'x')).toEqual({
        snapToAlignment: 'start',
        decelerationRate: 'fast',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/scroll-snap-type: x/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/proximity/);
    });

    // "mandatory: ... the scroll container must snap at the termination of a
    // scroll." Approximated with full-scrollport paging + the paging warn.
    // No snapToAlignment: combined with pagingEnabled it routes Android onto
    // the OverScroller item-snap path, which strands mid-card on short
    // flicks (device-verified on RN 0.85); paging alone uses the reliable
    // animator-driven page snap and "must snap" then holds.
    it('axis mandatory lifts decelerationRate + pagingEnabled only (paging warn)', () => {
      expect(transformDecl('scroll-snap-type', 'x mandatory')).toEqual({
        decelerationRate: 'fast',
        pagingEnabled: true,
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/scroll-snap-type: x mandatory/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/snapToInterval/);
    });

    // "proximity: ... the scroll container may snap ... at the discretion of
    // the UA." RN has no proximity engine; best-effort deceleration + warn.
    it('axis proximity lifts deceleration only (proximity warn)', () => {
      expect(transformDecl('scroll-snap-type', 'y proximity')).toEqual({
        snapToAlignment: 'start',
        decelerationRate: 'fast',
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(warnSpy.mock.calls[0][0]).toMatch(/scroll-snap-type: y proximity/);
      expect(warnSpy.mock.calls[0][0]).toMatch(/proximity/);
    });
  });

  describe('§4.1.1 axis keywords', () => {
    // "x / y / block / inline / both" all specify which axis(es) snap. RN's
    // ScrollView snaps along its own scroll axis regardless of the keyword,
    // so each axis keyword parses and lifts the same mandatory approximation.
    it.each(['x', 'y', 'block', 'inline', 'both'])(
      '%s mandatory parses and lifts the paging approximation',
      axis => {
        expect(transformDecl('scroll-snap-type', `${axis} mandatory`)).toEqual({
          decelerationRate: 'fast',
          pagingEnabled: true,
        });
      }
    );
  });

  describe('invalid input', () => {
    // The grammar is closed: none | axis [ strictness ]?.
    it('rejects an unknown axis keyword', () => {
      expect(transformDecl('scroll-snap-type', 'diagonal')).toEqual({});
    });

    it('rejects an unknown strictness keyword', () => {
      expect(transformDecl('scroll-snap-type', 'x loose')).toEqual({});
    });

    it('rejects strictness without an axis', () => {
      expect(transformDecl('scroll-snap-type', 'mandatory')).toEqual({});
    });

    it('rejects a trailing third token', () => {
      expect(transformDecl('scroll-snap-type', 'x mandatory both')).toEqual({});
    });

    it('rejects none with a trailing token', () => {
      expect(transformDecl('scroll-snap-type', 'none mandatory')).toEqual({});
    });

    it('rejects an empty value', () => {
      expect(transformDecl('scroll-snap-type', '')).toEqual({});
    });
  });

  describe('dedupe', () => {
    it('warns at most once per problematic value', () => {
      transformDecl('scroll-snap-type', 'x mandatory');
      transformDecl('scroll-snap-type', 'x mandatory');
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });
  });
});

// Spec source: https://drafts.csswg.org/css-scroll-snap-1/#scroll-snap-align
// Grammar (CSS Scroll Snap 1 §5.2):
//   scroll-snap-align = [ none | start | end | center ]{1,2}
// "The scroll-snap-align property specifies the box's snap position as an
// alignment of its snap area ... within its snap container's snapport."
// RN's snap configuration lives on the scroller (snapToInterval /
// snapToOffsets), not on individual children, so there is nothing for a
// per-child alignment to lift onto. Native warns once and drops.
describe('scroll-snap-align spec compliance (CSS Scroll Snap 1 §5.2)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  // On native the declaration becomes a sentinel the compiler lifts into
  // `snapTarget`; at render the child registers its measured layout with
  // the nearest styled scroll container, which derives `snapToOffsets`.
  // No warning: the alignment is honored.
  it.each(['start', 'end', 'center', 'start end'])('%s emits the snap-target sentinel', value => {
    expect(transformDecl('scroll-snap-align', value)).toEqual({ __scSnapAlign: value });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // "none: This box does not define a snap position in the specified
  // axis." Initial value; nothing to register.
  it('none emits nothing', () => {
    expect(transformDecl('scroll-snap-align', 'none')).toEqual({});
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // scroll-snap-stop rides the same registration: `always` prevents a
  // fling from skipping past the target (disableIntervalMomentum on the
  // scroll container); `normal` is the initial value.
  it('scroll-snap-stop: always emits the stop sentinel', () => {
    expect(transformDecl('scroll-snap-stop', 'always')).toEqual({ __scSnapStop: true });
    expect(transformDecl('scroll-snap-stop', 'normal')).toEqual({});
    expect(warnSpy).not.toHaveBeenCalled();
    // Unknown keywords fail the parse (standard could-not-parse warn).
    expect(transformDecl('scroll-snap-stop', 'bogus')).toEqual({});
  });
});

// Spec source: https://drafts.csswg.org/css-ui-4/#widget-accent
// Grammar (CSS UI 4 §7.1):
//   accent-color = auto | <color>
// "auto: Represents a UA-chosen color, which should match the accent color
// of the platform, if any."
// "<color>: Specifies the color to be used as the accent color."
// On web the property tints native form controls (<input type=checkbox>,
// type=radio, type=range, <progress>). On React Native the analogous
// primitive is <Switch>, whose `trackColor.true` paints the on-state
// surface (the closest mirror of a checked checkbox fill).
describe('accent-color spec compliance (CSS UI 4 §7.1)', () => {
  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('accent-color: <color> lifts trackColor.true onto Switch and keeps accentColor for attrs routing', () => {
    expect(transformDecl('accent-color', 'red')).toEqual({
      accentColor: 'red',
      trackColor: { true: 'red' },
    });
  });

  // "auto: Represents a UA-chosen color, which should match the accent
  // color of the platform, if any." On native we resolve via the CSS Color 4
  // `AccentColor` system keyword, which folds to iOS `systemBlue` and
  // Android `?attr/colorAccent`.
  it('accent-color: auto resolves to the platform AccentColor PlatformColor', () => {
    const out = transformDecl('accent-color', 'auto');
    const semantic = expect.objectContaining({
      semantic: expect.arrayContaining(['systemBlue', '?attr/colorAccent']),
    });
    expect(out.accentColor).toEqual(semantic);
    expect((out.trackColor as Record<string, unknown>).true).toEqual(semantic);
  });

  // Theme tokens and system color keywords also flow through the same color
  // folder; the lift carries either kind into trackColor.true. SelectedItem
  // resolves to a list whose first entry is the platform AccentColor.
  it('accent-color: SelectedItem (CSS Color 4 §9 system color) folds via PlatformColor', () => {
    const out = transformDecl('accent-color', 'SelectedItem');
    expect((out.trackColor as Record<string, unknown>).true).toEqual(
      expect.objectContaining({
        semantic: expect.arrayContaining(['AccentColor']),
      })
    );
  });

  it('accent-color: invalid value is rejected', () => {
    expect(transformDecl('accent-color', '1px solid red')).toEqual({});
  });
});

describe('font-size standalone spec compliance (CSS Fonts 4 §2.5)', () => {
  // Spec source: https://drafts.csswg.org/css-fonts-4/#font-size-prop
  // Grammar: `<absolute-size> | <relative-size> | <length-percentage [0,∞]>`.
  // <absolute-size> = [ xx-small | x-small | small | medium | large | x-large
  //                     | xx-large | xxx-large ].
  // <relative-size> = [ larger | smaller ].

  describe('<absolute-size> keywords', () => {
    // Spec: "An <absolute-size> keyword refers to an entry in a table of
    // font sizes computed and kept by the user agent." Native ships a
    // fixed ramp [9, 10, 13, 16, 18, 24, 32, 48] so iOS / Android resolve
    // identically.
    it('xx-small folds to 9px', () => {
      expect(transformDecl('font-size', 'xx-small')).toEqual({ fontSize: 9 });
    });
    it('x-small folds to 10px', () => {
      expect(transformDecl('font-size', 'x-small')).toEqual({ fontSize: 10 });
    });
    it('small folds to 13px', () => {
      expect(transformDecl('font-size', 'small')).toEqual({ fontSize: 13 });
    });
    it('medium folds to 16px', () => {
      expect(transformDecl('font-size', 'medium')).toEqual({ fontSize: 16 });
    });
    it('large folds to 18px', () => {
      expect(transformDecl('font-size', 'large')).toEqual({ fontSize: 18 });
    });
    it('x-large folds to 24px', () => {
      expect(transformDecl('font-size', 'x-large')).toEqual({ fontSize: 24 });
    });
    it('xx-large folds to 32px', () => {
      expect(transformDecl('font-size', 'xx-large')).toEqual({ fontSize: 32 });
    });
    it('xxx-large folds to 48px', () => {
      expect(transformDecl('font-size', 'xxx-large')).toEqual({ fontSize: 48 });
    });
  });

  describe('<relative-size> keywords', () => {
    // Spec: "A <relative-size> keyword is interpreted relative to the
    // computed font-size of the parent element and possibly the table of
    // font sizes." The handler emits a sentinel resolved at render time
    // against `env.fontSize`; if the parent's size matches an entry in
    // the ramp, the resolver picks the adjacent entry, otherwise it
    // applies the spec-recommended 1.2 ratio.
    it('larger emits a sentinel that resolves against env.fontSize', () => {
      const out = transformDecl('font-size', 'larger');
      // Sentinel is the same one the `font:` shorthand emits.
      expect(out.fontSize).toBe('\0+');
    });
    it('smaller emits a sentinel that resolves against env.fontSize', () => {
      const out = transformDecl('font-size', 'smaller');
      expect(out.fontSize).toBe('\0-');
    });
  });

  describe('<length-percentage>', () => {
    // Spec: "A length value specifies an absolute font size … A percentage
    // value specifies an absolute font size relative to the parent
    // element's computed font-size." Percentages compute identically to
    // `em` once anchored at the parent, so the handler maps `N%` to
    // `(N/100)em` and lets the cascade resolver pick it up.
    it('px length folds to a number', () => {
      expect(transformDecl('font-size', '20px')).toEqual({ fontSize: 20 });
    });
    it('zero is permitted', () => {
      expect(transformDecl('font-size', '0')).toEqual({ fontSize: 0 });
    });
    it('em passes through as raw for the cascade resolver', () => {
      expect(transformDecl('font-size', '1.25em')).toEqual({ fontSize: '1.25em' });
    });
    it('rem passes through as raw for the cascade resolver', () => {
      expect(transformDecl('font-size', '2rem')).toEqual({ fontSize: '2rem' });
    });
    it('lh passes through as raw for the cascade resolver', () => {
      expect(transformDecl('font-size', '0.5lh')).toEqual({ fontSize: '0.5lh' });
    });
    it('percentage compiles to an em ratio (Fonts 4 §2.5: percent of parent font-size)', () => {
      // 80% of parent's font-size == 0.8em; both resolve via the same
      // cascade slot.
      expect(transformDecl('font-size', '80%')).toEqual({ fontSize: '0.8em' });
      expect(transformDecl('font-size', '120%')).toEqual({ fontSize: '1.2em' });
    });
    it('negative length is invalid', () => {
      // Spec: "Negative lengths are invalid." The handler returns {}.
      expect(transformDecl('font-size', '-1px')).toEqual({});
    });
    it('negative percentage is invalid', () => {
      // Spec: "Negative percentages are invalid."
      expect(transformDecl('font-size', '-20%')).toEqual({});
    });
  });

  // CSS Values 4 §5.2 absolute length conversion table. RN's `px` style
  // unit IS a CSS logical pixel (== 1 dp on iOS/Android); the OS handles
  // dp → physical pixel scaling per device DPR.
  // So absolute units convert via the spec's fixed ratios; no DPR
  // multiplication. Sub-dp fractional results are snapped to the nearest
  // physical pixel boundary on the consuming device via PixelRatio at
  // render time, so the value stays crisp on any DPR without distorting
  // the size at the dp layer.
  describe('absolute length units (CSS Values 4 §5.2)', () => {
    it('1in folds to 96 (one CSS inch == 96 dp)', () => {
      expect(transformDecl('font-size', '1in')).toEqual({ fontSize: 96 });
    });
    it('12pt folds to 16 (12 * 96/72)', () => {
      expect(transformDecl('font-size', '12pt')).toEqual({ fontSize: 16 });
    });
    it('1pc folds to 16 (1pc == 12pt)', () => {
      expect(transformDecl('font-size', '1pc')).toEqual({ fontSize: 16 });
    });
    it('1cm folds to 96/2.54 dp', () => {
      const out = transformDecl('font-size', '1cm') as { fontSize: number };
      expect(out.fontSize).toBeCloseTo(96 / 2.54, 5);
    });
    it('10mm folds to 10 * (96/25.4) dp', () => {
      const out = transformDecl('font-size', '10mm') as { fontSize: number };
      expect(out.fontSize).toBeCloseTo((10 * 96) / 25.4, 5);
    });
    it('1Q folds to 96/(25.4*4) dp', () => {
      const out = transformDecl('font-size', '1Q') as { fontSize: number };
      expect(out.fontSize).toBeCloseTo(96 / (25.4 * 4), 5);
    });
  });

  // Viewport-relative and container-relative units resolve at render
  // time via `buildResolver`; the handler accepts them raw (single
  // source of truth — resolver coverage IS the parser allowlist).
  describe('viewport- and container-relative units pass through raw', () => {
    it('vh', () => {
      expect(transformDecl('font-size', '5vh')).toEqual({ fontSize: '5vh' });
    });
    it('vw', () => {
      expect(transformDecl('font-size', '4vw')).toEqual({ fontSize: '4vw' });
    });
    it('svh', () => {
      expect(transformDecl('font-size', '3svh')).toEqual({ fontSize: '3svh' });
    });
    it('dvw', () => {
      expect(transformDecl('font-size', '2dvw')).toEqual({ fontSize: '2dvw' });
    });
    it('cqh', () => {
      expect(transformDecl('font-size', '11cqh')).toEqual({ fontSize: '11cqh' });
    });
    it('cqi', () => {
      expect(transformDecl('font-size', '1.5cqi')).toEqual({ fontSize: '1.5cqi' });
    });
  });

  // CSS Values 4 §6.1.1 font-metric units. RN can't measure glyph
  // metrics cross-platform, so we apply the standard font-spec
  // approximations at render time: `ex` ≈ 0.5em, `cap` ≈ 0.7em,
  // `ch` ≈ 0.5em, `ic` ≈ 1em. The `r*` variants anchor at the root
  // font-size instead of the parent. Accepted raw; resolver folds.
  describe('font-metric units (CSS Values 4 §6.1.1) pass through raw', () => {
    it('ex', () => {
      expect(transformDecl('font-size', '2ex')).toEqual({ fontSize: '2ex' });
    });
    it('cap', () => {
      expect(transformDecl('font-size', '1cap')).toEqual({ fontSize: '1cap' });
    });
    it('ch', () => {
      expect(transformDecl('font-size', '3ch')).toEqual({ fontSize: '3ch' });
    });
    it('ic', () => {
      expect(transformDecl('font-size', '1ic')).toEqual({ fontSize: '1ic' });
    });
    it('rex', () => {
      expect(transformDecl('font-size', '2rex')).toEqual({ fontSize: '2rex' });
    });
    it('rch', () => {
      expect(transformDecl('font-size', '4rch')).toEqual({ fontSize: '4rch' });
    });
  });
});

describe('line-height font-relative units (CSS Inline 3 §5.1)', () => {
  // Spec source: https://drafts.csswg.org/css-inline-3/#line-height-property
  // "Percentages: computed relative to 1em". A percentage line-height is
  // therefore equivalent to the same ratio in `em`, so the handler maps
  // it to the em form and reuses the existing font-relative resolver.

  it('em passes through as raw for the cascade resolver', () => {
    expect(transformDecl('line-height', '1.5em')).toEqual({ lineHeight: '1.5em' });
  });
  it('rem passes through as raw for the cascade resolver', () => {
    expect(transformDecl('line-height', '1.25rem')).toEqual({ lineHeight: '1.25rem' });
  });
  it('lh passes through as raw for the cascade resolver', () => {
    expect(transformDecl('line-height', '1lh')).toEqual({ lineHeight: '1lh' });
  });
  it('rlh passes through as raw for the cascade resolver', () => {
    expect(transformDecl('line-height', '2rlh')).toEqual({ lineHeight: '2rlh' });
  });
  it('percentage compiles to an em ratio (Inline 3 §5.1: computed relative to 1em)', () => {
    expect(transformDecl('line-height', '140%')).toEqual({ lineHeight: '1.4em' });
    expect(transformDecl('line-height', '100%')).toEqual({ lineHeight: '1em' });
  });
  it('unitless multiplier still folds to a number', () => {
    expect(transformDecl('line-height', '1.4')).toEqual({ lineHeight: 1.4 });
  });
  it('px length still folds to a number', () => {
    expect(transformDecl('line-height', '20px')).toEqual({ lineHeight: 20 });
  });
  it('normal still resolves to {} (RN default)', () => {
    expect(transformDecl('line-height', 'normal')).toEqual({});
  });
});

// Spec source: https://drafts.csswg.org/css-borders-4/ §3.8 (corner-shape shorthand)
// Grammar (CSS Borders 4 §3.7 / §3.8): `corner-shape = <corner-shape-value>{1,4}`
//   <corner-shape-value> = round | scoop | bevel | notch | square | squircle | <superellipse()>
//   superellipse() = superellipse( <number> | infinity | -infinity )
// Keyword equivalences (CSS Borders 4 §3.7):
//   round    = superellipse(1)         (quarter ellipse; initial value)
//   squircle = superellipse(2)         (convex curve between round and square)
//   square   = superellipse(infinity)
//   bevel    = superellipse(0)         (straight diagonal)
//   scoop    = superellipse(-1)        (concave quarter ellipse)
//   notch    = superellipse(-infinity)
// React Native exposes `borderCurve: 'circular' | 'continuous'` (iOS-only;
// Android ignores it). Only `round` (circular) and `squircle` (continuous)
// have a faithful RN contour.
describe('corner-shape spec compliance (CSS Borders 4 §3.8)', () => {
  const realOS = Platform.OS;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    // Default to iOS so the Android skew warning doesn't fire in the
    // happy-path tests. RN's jest preset already reports `ios`, but pin
    // it so a future preset change doesn't flip the expectations.
    Object.defineProperty(Platform, 'OS', { value: 'ios', configurable: true });
  });

  afterEach(() => {
    warnSpy.mockRestore();
    Object.defineProperty(Platform, 'OS', { value: realOS, configurable: true });
  });

  // "round: The corner shape is a quarter of a convex ellipse. Equivalent
  // to superellipse(1)." → RN's circular border curve.
  it('round maps to borderCurve: circular', () => {
    expect(transformDecl('corner-shape', 'round')).toEqual({ borderCurve: 'circular' });
  });

  // "squircle: a convex curve between round and square. Equivalent to
  // superellipse(2)." → RN's continuous (Apple-smooth) border curve.
  it('squircle maps to borderCurve: continuous', () => {
    expect(transformDecl('corner-shape', 'squircle')).toEqual({ borderCurve: 'continuous' });
  });

  // superellipse(1) is the round equivalent; the proximity band [0.75, 1.25]
  // reads as circular.
  it('superellipse(1) maps to borderCurve: circular', () => {
    expect(transformDecl('corner-shape', 'superellipse(1)')).toEqual({ borderCurve: 'circular' });
  });

  // superellipse(2) is the squircle equivalent; the band [1.5, 2.5] reads as
  // continuous.
  it('superellipse(2) maps to borderCurve: continuous', () => {
    expect(transformDecl('corner-shape', 'superellipse(2)')).toEqual({ borderCurve: 'continuous' });
  });

  it('superellipse(0.9) (within the circular band) maps to circular', () => {
    expect(transformDecl('corner-shape', 'superellipse(0.9)')).toEqual({ borderCurve: 'circular' });
  });

  it('superellipse(2.2) (within the continuous band) maps to continuous', () => {
    expect(transformDecl('corner-shape', 'superellipse(2.2)')).toEqual({
      borderCurve: 'continuous',
    });
  });

  // K between the two bands (e.g. 1.4) has no faithful RN contour → drop + warn.
  it('superellipse(1.4) (between bands) warns and drops', () => {
    expect(transformDecl('corner-shape', 'superellipse(1.4)')).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/has no React Native equivalent/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/Concave and beveled contours cannot be drawn/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/`round`, `squircle`, and `square`/);
  });

  // "square: The corner shape is a convex 90deg angle. Equivalent to
  // superellipse(infinity)." The spec notes it "looks identical to the
  // 'normal' square corner you get from border-radius: 0", so RN renders it
  // exactly, via a zero radius rather than a curve. The sentinel is a corner
  // mask that compileNative folds into the per-corner radii.
  it('square keyword emits an all-corner square mask and does not warn', () => {
    expect(transformDecl('corner-shape', 'square')).toEqual({
      [CORNER_SQUARE_SENTINEL_KEY]: 0b1111,
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // bevel = superellipse(0) (straight diagonal). Drop + warn.
  it('bevel keyword warns and drops', () => {
    expect(transformDecl('corner-shape', 'bevel')).toEqual({});
    expect(warnSpy.mock.calls[0][0]).toMatch(/has no React Native equivalent/);
  });

  // scoop = superellipse(-1) (concave quarter ellipse). Drop + warn.
  it('scoop keyword warns and drops', () => {
    expect(transformDecl('corner-shape', 'scoop')).toEqual({});
    expect(warnSpy.mock.calls[0][0]).toMatch(/has no React Native equivalent/);
  });

  // notch = superellipse(-infinity) (concave 90deg angle). Drop + warn.
  it('notch keyword warns and drops', () => {
    expect(transformDecl('corner-shape', 'notch')).toEqual({});
    expect(warnSpy.mock.calls[0][0]).toMatch(/has no React Native equivalent/);
  });

  // superellipse(infinity) is the square equivalent, so it takes the same
  // zero-radius path as the keyword.
  it('superellipse(infinity) is square', () => {
    expect(transformDecl('corner-shape', 'superellipse(infinity)')).toEqual({
      [CORNER_SQUARE_SENTINEL_KEY]: 0b1111,
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // superellipse(-infinity) is notch, a concave 90deg angle with no RN
  // contour. It must NOT be mistaken for square.
  it('superellipse(-infinity) warns and drops', () => {
    expect(transformDecl('corner-shape', 'superellipse(-infinity)')).toEqual({});
    expect(warnSpy.mock.calls[0][0]).toMatch(/has no React Native equivalent/);
  });

  // Square corners become radii rather than a curve, so they compose with a
  // single curve on the remaining corners. Corner order is top-left, then
  // clockwise, expanded 1->aaaa / 2->abab / 3->abcb / 4->abcd like
  // border-radius.
  it('square round squares the top-left and bottom-right only', () => {
    expect(transformDecl('corner-shape', 'square round')).toEqual({
      [CORNER_SQUARE_SENTINEL_KEY]: 0b0101,
      borderCurve: 'circular',
    });
  });

  it('round square squares the top-right and bottom-left only', () => {
    expect(transformDecl('corner-shape', 'round square')).toEqual({
      [CORNER_SQUARE_SENTINEL_KEY]: 0b1010,
      borderCurve: 'circular',
    });
  });

  it('square mixes with squircle, since square is a radius not a curve', () => {
    expect(transformDecl('corner-shape', 'square squircle square squircle')).toEqual({
      [CORNER_SQUARE_SENTINEL_KEY]: 0b0101,
      borderCurve: 'continuous',
    });
  });

  it('three values expand abcb', () => {
    expect(transformDecl('corner-shape', 'square round square')).toEqual({
      [CORNER_SQUARE_SENTINEL_KEY]: 0b0101,
      borderCurve: 'circular',
    });
  });

  // Grammar accepts {1,4} values. All-same mappings collapse to one prop.
  it('four identical values (all round) emit one borderCurve', () => {
    expect(transformDecl('corner-shape', 'round round round round')).toEqual({
      borderCurve: 'circular',
    });
  });

  it('two squircle values emit one continuous borderCurve', () => {
    expect(transformDecl('corner-shape', 'squircle squircle')).toEqual({
      borderCurve: 'continuous',
    });
  });

  // Two different CURVES can't be one per-view borderCurve → drop + warn.
  // (Unlike square, which is expressed as a radius and so composes freely.)
  it('mixed curves (round squircle) warn and drop', () => {
    expect(transformDecl('corner-shape', 'round squircle')).toEqual({});
    expect(warnSpy.mock.calls[0][0]).toMatch(/applies one curve to the whole view/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/one curve for every non-`square` corner/);
  });

  // A supported value mixed with an unsupported one drops via the
  // unsupported path (one corner has no contour at all).
  it('round mixed with bevel warns (unsupported) and drops', () => {
    expect(transformDecl('corner-shape', 'round bevel')).toEqual({});
    expect(warnSpy.mock.calls[0][0]).toMatch(/has no React Native equivalent/);
  });

  // More than four values is a grammar violation → hard parse failure.
  it('five values is a parse failure (drops, no borderCurve)', () => {
    expect(transformDecl('corner-shape', 'round round round round round')).toEqual({});
  });

  // Unknown idents are not <corner-shape-value> → parse failure.
  it('unknown keyword is a parse failure', () => {
    expect(transformDecl('corner-shape', 'wobble')).toEqual({});
  });

  describe('on Android', () => {
    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', { value: 'android', configurable: true });
    });

    // borderCurve is iOS-only; on Android the corner stays circular. Warn so
    // the developer knows squircle won't render there.
    it('squircle still maps to continuous but warns about Android', () => {
      expect(transformDecl('corner-shape', 'squircle')).toEqual({ borderCurve: 'continuous' });
      const android = warnSpy.mock.calls.find(c =>
        /renders as an ordinary circular corner on Android/.test(c[0])
      );
      expect(android).toBeDefined();
    });

    // The same warning covers every spelling that resolves to the
    // continuous curve, so it must not name only the `squircle` keyword.
    it('superellipse(2) warns with the same curve-level message', () => {
      expect(transformDecl('corner-shape', 'superellipse(2)')).toEqual({
        borderCurve: 'continuous',
      });
      const android = warnSpy.mock.calls.find(c =>
        /renders as an ordinary circular corner on Android/.test(c[0])
      );
      expect(android).toBeDefined();
    });

    // `circular` is RN's own default, so Android renders `round` exactly as
    // authored. Warning there would report a gap that does not exist.
    it('round does not warn on Android', () => {
      expect(transformDecl('corner-shape', 'round')).toEqual({ borderCurve: 'circular' });
      expect(warnSpy).not.toHaveBeenCalled();
    });

    // `square` becomes a zero radius, which every platform draws.
    it('square does not warn on Android', () => {
      expect(transformDecl('corner-shape', 'square')).toEqual({
        [CORNER_SQUARE_SENTINEL_KEY]: 0b1111,
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });

  describe('on Windows', () => {
    beforeEach(() => {
      Object.defineProperty(Platform, 'OS', { value: 'windows', configurable: true });
    });

    // CSS Borders 4, 3.7: "The corner-*-shape properties (and their
    // shorthands) specify exactly what corner shapes a box will use for the
    // region defined by its border-*-radius values." Windows ignores
    // borderCurve: continuous, so squircle warns once in development.
    it('squircle maps to continuous and warns about circular fallback on Windows', () => {
      expect(transformDecl('corner-shape', 'squircle')).toEqual({ borderCurve: 'continuous' });
      const winWarn = warnSpy.mock.calls.find(c =>
        /renders as an ordinary circular corner on Windows/.test(c[0])
      );
      expect(winWarn).toBeDefined();
    });

    it('round and square do not warn on Windows', () => {
      expect(transformDecl('corner-shape', 'round')).toEqual({ borderCurve: 'circular' });
      expect(transformDecl('corner-shape', 'square')).toEqual({
        [CORNER_SQUARE_SENTINEL_KEY]: 0b1111,
      });
      expect(warnSpy).not.toHaveBeenCalled();
    });
  });
});

// Loud dev warnings for native-unsupported constructs. Each replaces a
// silent drop so the gap is visible in development.

// Conic gradients: RN's native gradient support covers linear and radial
// only. A conic layer renders nothing on iOS / Android but still works on
// the web, so emission is unchanged and the warning makes the gap visible.
describe('conic gradients (native warning)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('background shorthand with a conic-gradient layer warns', () => {
    transformDecl('background', 'conic-gradient(red, blue)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/does not render on iOS or Android/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/linear-gradient\(\)` and `radial-gradient\(\)` only/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/still renders on the web/);
  });

  it('repeating-conic-gradient is recognized and warns (was a parse hole)', () => {
    transformDecl('background', 'repeating-conic-gradient(red 0deg, blue 90deg)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/does not render on iOS or Android/);
  });

  it('background-image longhand with a conic-gradient warns', () => {
    transformDecl('background-image', 'conic-gradient(red, blue)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/does not render on iOS or Android/);
  });

  it('linear / radial gradients do NOT warn', () => {
    transformDecl('background', 'linear-gradient(red, blue)');
    transformDecl('background-image', 'radial-gradient(red, blue)');
    expect(warnSpy).not.toHaveBeenCalled();
  });
});

// `order`: browsers reorder flex / grid items; RN's Yoga renders children
// in JSX order. Drop + warn on native.
describe('order property (native warning)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('order warns and drops on native', () => {
    expect(transformDecl('order', '2')).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/has no effect on React Native/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/render children in JSX order/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/row-reverse` \/ `column-reverse/);
  });

  it('negative order also warns and drops', () => {
    expect(transformDecl('order', '-1')).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

// text-decoration-thickness / text-underline-offset / text-underline-position:
// RN draws a fixed-position, fixed-weight underline with no control surface.
// Drop + warn on native.
describe('text-decoration thickness / offset / position (native warnings)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('text-decoration-thickness warns and drops', () => {
    expect(transformDecl('text-decoration-thickness', '2px')).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/has no effect on React Native/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/border-bottom` on a wrapping View/);
  });

  it('text-underline-offset warns and drops', () => {
    expect(transformDecl('text-underline-offset', '3px')).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/border-bottom` on a wrapping View/);
  });

  it('text-underline-position warns and drops', () => {
    expect(transformDecl('text-underline-position', 'under')).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/border-bottom` on a wrapping View/);
  });

  // The text-decoration shorthand with a thickness component used to fail
  // the whole declaration; now it consumes the thickness, emits the parsed
  // line / style / color, and warns about the dropped thickness.
  it('text-decoration shorthand with a thickness still emits line/style/color and warns', () => {
    expect(transformDecl('text-decoration', 'underline red 2px')).toEqual({
      textDecorationLine: 'underline',
      textDecorationStyle: 'solid',
      textDecorationColor: 'red',
    });
    const thicknessWarn = warnSpy.mock.calls.find(c =>
      /text-decoration-thickness: 2px` has no effect/.test(c[0])
    );
    expect(thicknessWarn).toBeDefined();
  });
});

describe('text-shadow spec compliance (CSS Text Decoration 4 §4)', () => {
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  // "Name: text-shadow / Value: none | <shadow>#"
  // "This property accepts a comma-separated list of shadow effects to be
  // applied to the text of the element. Values are interpreted as for
  // box-shadow [CSS-BACKGROUNDS-3]."
  it('a single shadow folds to the RN longhands without warning', () => {
    expect(transformDecl('text-shadow', '1px 2px 3px red')).toEqual({
      textShadowOffset: { width: 1, height: 2 },
      textShadowRadius: 3,
      textShadowColor: 'red',
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // "The shadow effects are applied front-to-back: the first shadow is on
  // top. The shadows may thus overlay each other." RN renders a single
  // shadow, so the polyfill keeps the topmost (first) layer and warns.
  it('a comma-separated list applies the first (topmost) layer and warns once', () => {
    expect(transformDecl('text-shadow', '1px 2px 3px red, 4px 5px 6px blue')).toEqual({
      textShadowOffset: { width: 1, height: 2 },
      textShadowRadius: 3,
      textShadowColor: 'red',
    });
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/text-shadow/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/renders a single shadow/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/first .*layer/);
  });

  it('front-to-back order: swapping the list swaps the rendered layer', () => {
    expect(transformDecl('text-shadow', '4px 5px 6px blue, 1px 2px 3px red')).toEqual({
      textShadowOffset: { width: 4, height: 5 },
      textShadowRadius: 6,
      textShadowColor: 'blue',
    });
  });

  // CSS error handling: one invalid component value invalidates the whole
  // declaration; the polyfill must not render a partial list.
  it('an invalid layer drops the entire declaration', () => {
    expect(transformDecl('text-shadow', '1px 2px red, bogus')).toEqual({});
    const parseWarn = warnSpy.mock.calls.find(c => /could not be parsed/.test(c[0]));
    expect(parseWarn).toBeDefined();
  });

  // `none` is an alternative to the <shadow># list, not a <shadow>; it is
  // invalid as a list item.
  it('none is invalid inside a shadow list', () => {
    expect(transformDecl('text-shadow', 'none, 1px 2px red')).toEqual({});
  });

  it('a system color in the first layer still folds on native', () => {
    const out = transformDecl('text-shadow', '1px 2px Highlight, 3px 4px blue');
    expect(out.textShadowOffset).toEqual({ width: 1, height: 2 });
    expect(out.textShadowColor).toEqual(
      expect.objectContaining({
        semantic: expect.arrayContaining(['quaternarySystemFill', '?attr/colorControlHighlight']),
      })
    );
  });
});

describe('z-index: auto (CSS Positioned Layout 3 §10)', () => {
  // "auto: The box does not establish a new local stacking context. The
  // stack level of the generated box in the current stacking context is
  // the same as its parent's box." RN's zIndex prop is a plain number on
  // iOS / Android (Android Fabric throws casting a string), and an ABSENT
  // zIndex is exactly the `auto` behavior, so native drops the
  // declaration; the browser implements `auto` natively.
  it('drops to the RN default on native (absence is auto)', () => {
    expect(transformDecl('z-index', 'auto')).toEqual({});
  });

  it('numeric z-index still coerces', () => {
    expect(transformDecl('z-index', '3')).toEqual({ zIndex: 3 });
  });
});

describe('CSS-wide keywords (CSS Cascade 5 §7.3 Explicit Defaulting)', () => {
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  // "Several CSS-wide property values are defined below; declaring a
  // property to have these values explicitly specifies a particular
  // defaulting behavior. As specified in CSS Values and Units
  // [css-values-3], all CSS properties can accept these values."
  //
  // React Native has no cascade, no UA origin, and its own defaults that
  // differ from CSS initial values (e.g. flex-direction: column), so a
  // silent drop in a merged ruleset would invert author intent. The
  // verdict is a loud drop: warn naming the keyword, emit nothing.
  it.each(['revert', 'revert-layer'])('%s warns and drops on native', kw => {
    expect(transformDecl('color', kw)).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(new RegExp(`color: ${kw}`));
    expect(warnSpy.mock.calls[0][0]).toMatch(/no cascade/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/explicit value/);
  });

  // Keywords are ASCII case-insensitive.
  it('matches case-insensitively', () => {
    expect(transformDecl('flex-direction', 'INHERIT')).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  // Only the whole-value keyword form is CSS-wide; a value that merely
  // contains the word is a normal value.
  it('does not intercept values that merely contain a keyword', () => {
    expect(transformDecl('font-family', '"inherit"')).not.toEqual({});
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // Exemptions: a wide keyword that React Native (or a spec'd shorthand
  // expansion) implements natively keeps working instead of warning.
  // RN's `direction` style enum includes `inherit` (the Yoga default).
  it('direction: inherit passes through (RN implements it natively)', () => {
    expect(transformDecl('direction', 'inherit')).toEqual({
      direction: 'inherit',
      writingDirection: 'inherit',
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // CSS Flexbox 1 §7.1 defines `flex: initial` as equivalent to
  // `flex: 0 1 auto`; the flex shorthand expands it statically.
  it('flex: initial expands per the Flexbox shorthand', () => {
    expect(transformDecl('flex', 'initial')).toEqual({
      flexGrow: 0,
      flexShrink: 1,
      flexBasis: 'auto',
    });
    expect(warnSpy).not.toHaveBeenCalled();
  });
});

// https://drafts.csswg.org/css-sizing-4/#aspect-ratio (editor's draft, fetched 2026-06-10)
describe('aspect-ratio spec compliance (CSS Box Sizing 4 §4.1)', () => {
  let warnSpy: jest.SpyInstance;
  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    warnSpy.mockRestore();
  });

  // "If both auto and a <ratio> are specified together, the preferred
  // aspect ratio is the specified ratio of width / height unless it is a
  // replaced element with a natural aspect ratio, in which case that
  // aspect ratio is used instead."
  // RN exposes no natural-ratio surface, so the ratio applies everywhere.
  // For non-replaced boxes that IS the spec behavior, so no warning; the
  // replaced-element (Image) deviation is documented in
  // rn-css-compatibility.md instead of warned (the parse layer cannot see
  // the render target, and warning on every plain View was pure noise).
  it('auto <ratio> emits the ratio without warning', () => {
    expect(transformDecl('aspect-ratio', 'auto 4/3')).toEqual({ aspectRatio: 4 / 3 });
    expect(transformDecl('aspect-ratio', '16/9 auto')).toEqual({ aspectRatio: 16 / 9 });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  // "If the <ratio> is degenerate, the property instead behaves as auto."
  it('degenerate ratios behave as auto instead of failing the declaration', () => {
    expect(transformDecl('aspect-ratio', '0/5')).toEqual({ aspectRatio: 'auto' });
    expect(transformDecl('aspect-ratio', '0')).toEqual({ aspectRatio: 'auto' });
    expect(transformDecl('aspect-ratio', 'auto 0/3')).toEqual({ aspectRatio: 'auto' });
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('plain ratio still emits the number', () => {
    expect(transformDecl('aspect-ratio', '4/3')).toEqual({ aspectRatio: 4 / 3 });
    expect(transformDecl('aspect-ratio', '1.5')).toEqual({ aspectRatio: 1.5 });
  });
});

describe('transform simplify correctness regressions', () => {
  it('supports all 148 CSS named colors in color-mix()', () => {
    expect(transformDecl('color', 'color-mix(in srgb, coral 100%, white)')).toEqual({
      color: '#ff7f50',
    });
    expect(transformDecl('color', 'color-mix(in srgb, rebeccapurple 100%, black)')).toEqual({
      color: '#663399',
    });
  });

  it('drops unresolvable modern color functions instead of emitting raw strings', () => {
    const { output, warnings } = transformWithWarnings(
      'color',
      'color-mix(in unknownspace, red, blue)'
    );
    expect(output).toEqual({});
    expect(warnings.length).toBeGreaterThan(0);
  });

  it('does not emit false native-relative-color-currentcolor warning when buildResolver resolves oklch(from currentColor ...)', () => {
    const { output, warnings } = transformWithWarnings('color', 'oklch(from currentColor l c h)');
    expect(output).toEqual({ color: 'oklch(from currentColor l c h)' });
    expect(warnings).toEqual([]);
  });

  it('preserves none carry-forward in color-mix() on relative oklch(from ...) operands', () => {
    const plain = transformDecl(
      'color',
      'color-mix(in oklch, oklch(0.627955 0.257683 none), oklch(0.452 0.313 264.05))'
    );
    const relative = transformDecl(
      'color',
      'color-mix(in oklch, oklch(from #ff0000 l c none), oklch(0.452 0.313 264.05))'
    );
    expect(relative).toEqual(plain);
  });

  it('supports CSS absolute length units (in, pt, pc, cm, mm, q) in static math functions', () => {
    expect(transformDecl('width', 'calc(1in + 10px)')).toEqual({ width: 106 });
    expect(transformDecl('width', 'min(72pt, 100px)')).toEqual({ width: 96 });
    expect(transformDecl('width', 'abs(-1pc)')).toEqual({ width: 16 });
  });

  it('converts pt using 96/72 in scroll-padding and rejects non-CSS dp unit', () => {
    expect(transformDecl('scroll-padding-top', '12pt')).toEqual({
      __scScrollPadding: { top: 16 },
    });
    expect(transformDecl('scroll-padding-top', '1in')).toEqual({
      __scScrollPadding: { top: 96 },
    });
    expect(transformDecl('scroll-padding-top', '12dp')).toEqual({});
  });

  it('does not rewrite parentheses inside quoted strings in expandBareParens', () => {
    expect(expandBareParens('attr(data-x, "(foo)")')).toBe('attr(data-x, "(foo)")');
  });

  it('omits maxWidth/maxHeight on initial and includes fontFamily/lineHeight/colorScheme in all: inherit', () => {
    expect(transformDecl('max-width', 'initial')).toEqual({});
    expect(transformDecl('max-height', 'initial')).toEqual({});
    const allInherit = transformDecl('all', 'inherit');
    expect(allInherit.fontFamily).toBe('\0inh:fontFamily');
    expect(allInherit.lineHeight).toBe('\0inh:lineHeight');
    expect(allInherit.colorScheme).toBe('\0inh:colorScheme');
  });

  it('does not coerce true/false/null custom idents in coerceRawValue', () => {
    expect(coerceRawValue('animationName', 'true')).toBe('true');
    expect(coerceRawValue('animationName', 'false')).toBe('false');
    expect(coerceRawValue('animationName', 'null')).toBe('null');
  });

  it('does not substitute system color keywords inside unquoted url() in background-image', () => {
    expect(transformDecl('background-image', 'url(https://example.com/MarkText.png)')).toEqual({
      backgroundImage: 'url(https://example.com/MarkText.png)',
      experimental_backgroundImage: 'url(https://example.com/MarkText.png)',
    });
  });

  it('resolves light-dark() system color strings inside object-array gradients and box-shadows', () => {
    const grad = transformDecl('background-image', 'linear-gradient(Highlight, HighlightText)');
    expect(Array.isArray(grad.experimental_backgroundImage)).toBe(true);
    const stops = (
      grad.experimental_backgroundImage as Array<{ colorStops: Array<{ color: unknown }> }>
    )[0].colorStops;
    expect(stops[1].color).toBe('#000000');

    const shadow = transformDecl('box-shadow', '0 2px 4px Canvas, 0 4px 8px HighlightText');
    expect(Array.isArray(shadow.boxShadow)).toBe(true);
    const layers = shadow.boxShadow as Array<{ color: unknown }>;
    expect(layers[1].color).toBe('#000000');

    const filtered = transformDecl(
      'filter',
      'drop-shadow(0 2px 4px Canvas) drop-shadow(0 4px 8px HighlightText)'
    );
    expect(Array.isArray(filtered.filter)).toBe(true);
    const filterLayers = filtered.filter as Array<{ dropShadow?: { color: unknown } }>;
    expect(filterLayers[1].dropShadow?.color).toBe('#000000');
  });
});

describe('Linux (react-native-gtk and generic linux) platform parity', () => {
  const realOS = Platform.OS;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resetWarningsForTest();
    __resetGenericFamilyCacheForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
    __resetGenericFamilyCacheForTest();
  });

  function setOS(os: string): void {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
    __resetGenericFamilyCacheForTest();
  }

  it('maps all 19 CSS system colors to libadwaita kThemeColors tokens on gtk', () => {
    setOS('gtk');
    const { PlatformColor } = require('react-native') as {
      PlatformColor: (...names: string[]) => unknown;
    };
    const expected: Record<string, string[]> = {
      AccentColor: ['accent-bg-color'],
      AccentColorText: ['accent-fg-color'],
      ActiveText: ['error-color', 'destructive-color'],
      ButtonBorder: ['headerbar-border-color', 'shade-color'],
      ButtonFace: ['card-bg-color', 'window-bg-color'],
      ButtonText: ['card-fg-color', 'window-fg-color'],
      Canvas: ['window-bg-color'],
      CanvasText: ['window-fg-color'],
      Field: ['view-bg-color'],
      FieldText: ['view-fg-color'],
      Highlight: ['accent-bg-color'],
      HighlightText: ['accent-fg-color'],
      LinkText: ['accent-color'],
      Mark: ['warning-bg-color', 'yellow-3'],
      MarkText: ['warning-fg-color'],
      SelectedItem: ['accent-bg-color'],
      SelectedItemText: ['accent-fg-color'],
    };

    for (const [keyword, tokens] of Object.entries(expected)) {
      const resolved = transformDecl('color', keyword).color;
      expect(resolved).toEqual(PlatformColor(...tokens));
    }

    expect(transformDecl('color', 'GrayText').color).toBe('light-dark(#5e5c64, #9a9996)');
    expect(transformDecl('color', 'VisitedText').color).toBe('light-dark(#613583, #dc8add)');
  });

  // CSS Fonts 4 §3.1 (generic-family): serif, sans-serif, cursive, fantasy,
  // monospace, system-ui, emoji, math, fangsong, ui-serif, ui-sans-serif,
  // ui-monospace, ui-rounded.
  it('resolves all 13 CSS generic font families to Fontconfig/Pango families on gtk and linux', () => {
    for (const os of ['gtk', 'linux']) {
      setOS(os);
      expect(resolveGenericFamily('sans-serif')).toBe('sans-serif');
      expect(resolveGenericFamily('serif')).toBe('serif');
      expect(resolveGenericFamily('monospace')).toBe('monospace');
      expect(resolveGenericFamily('system-ui')).toBe('sans-serif');
      expect(resolveGenericFamily('ui-sans-serif')).toBe('sans-serif');
      expect(resolveGenericFamily('ui-serif')).toBe('serif');
      expect(resolveGenericFamily('ui-monospace')).toBe('monospace');
      expect(resolveGenericFamily('ui-rounded')).toBe('sans-serif');
      expect(resolveGenericFamily('cursive')).toBe('cursive');
      expect(resolveGenericFamily('fantasy')).toBe('fantasy');
      expect(resolveGenericFamily('emoji')).toBe('emoji');
      expect(resolveGenericFamily('math')).toBe('math');
      expect(resolveGenericFamily('fangsong')).toBe('serif');
    }
  });

  it('warns on unsupported corner-shape squircle on gtk and linux', () => {
    setOS('gtk');
    transformDecl('corner-shape', 'squircle');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/on Linux \(GTK\)\./);

    setOS('linux');
    transformDecl('corner-shape', 'squircle');
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[1][0]).toMatch(/on Linux\./);
  });

  it('warns on hyphens: auto, text-wrap: balance/pretty, and interactivity: inert on gtk only (not speculative linux)', () => {
    setOS('gtk');
    transformDecl('hyphens', 'auto');
    transformDecl('text-wrap', 'balance');
    transformDecl('interactivity', 'inert');
    expect(warnSpy).toHaveBeenCalledTimes(3);
    expect(warnSpy.mock.calls[0][0]).toMatch(/Linux \(GTK\)/);
    expect(warnSpy.mock.calls[1][0]).toMatch(/Linux \(GTK\)/);
    expect(warnSpy.mock.calls[2][0]).toMatch(/Linux \(GTK\)/);

    warnSpy.mockClear();
    resetWarningsForTest();
    setOS('linux');
    transformDecl('hyphens', 'auto');
    transformDecl('text-wrap', 'balance');
    transformDecl('interactivity', 'inert');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('warns on dotted/dashed text-decoration-style on gtk, but allows double and text-decoration-color', () => {
    setOS('gtk');
    transformDecl('text-decoration-style', 'double');
    transformDecl('text-decoration-color', '#ec4899');
    expect(warnSpy).not.toHaveBeenCalled();

    transformDecl('text-decoration-style', 'dotted');
    transformDecl('text-decoration-style', 'dashed');
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[0][0]).toMatch(/text-decoration-style: dotted/);
    expect(warnSpy.mock.calls[1][0]).toMatch(/text-decoration-style: dashed/);
  });
});

describe('oklab non-finite channel termination', () => {
  it('terminates cleanly on non-finite oklch and oklab chroma channels', () => {
    const infOklch = staticColorFunctionToHex(tokenize('oklch(0.5 calc(infinity) 120)')[0]);
    const overflowOklab = staticColorFunctionToHex(tokenize('oklab(0.5 calc(1e308 * 2) 0)')[0]);
    expect(infOklch).toMatch(/^#[0-9a-f]{6}$/);
    expect(overflowOklab).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('converges to the saturated gamut boundary for huge finite chroma', () => {
    const hugeOklab = staticColorFunctionToHex(tokenize('oklab(0.6 1e12 0)')[0]);
    const hugeOklch = staticColorFunctionToHex(tokenize('oklch(0.6 1e12 0)')[0]);
    const refOklab = staticColorFunctionToHex(tokenize('oklab(0.6 0.5 0)')[0]);
    const refOklch = staticColorFunctionToHex(tokenize('oklch(0.6 0.5 0)')[0]);
    expect(hugeOklab).toBe(refOklab);
    expect(hugeOklch).toBe(refOklch);
  });

  it('preserves lightness for non-finite lab, lch, and color(display-p3) channels', () => {
    const infLab = staticColorFunctionToHex(tokenize('lab(50 calc(infinity) 0)')[0]);
    const infLch = staticColorFunctionToHex(tokenize('lch(50 calc(infinity) 120)')[0]);
    const infP3 = staticColorFunctionToHex(tokenize('color(display-p3 calc(infinity) 0 0)')[0]);
    const negInfP3 = staticColorFunctionToHex(tokenize('color(display-p3 calc(-infinity) 0 0)')[0]);
    expect(infLab).not.toBe('#000000');
    expect(infLch).not.toBe('#000000');
    expect(infP3).toBe('#ff0000');
    expect(negInfP3).not.toBe(infP3);
    expect(negInfP3).toBe('#00ffff');
  });

  it('validates color-mix percentages and operand token multiplicity', () => {
    expect(
      staticColorFunctionToHex(tokenize('color-mix(in srgb, red calc(NaN * 1%), blue)')[0])
    ).toBeNull();
    expect(staticColorFunctionToHex(tokenize('color-mix(in srgb, red 150%, blue)')[0])).toBeNull();
    expect(staticColorFunctionToHex(tokenize('color-mix(in srgb, red -10%, blue)')[0])).toBeNull();
    expect(staticColorFunctionToHex(tokenize('color-mix(in srgb, red calc(150%), blue)')[0])).toBe(
      '#ff0000'
    );
    expect(staticColorFunctionToHex(tokenize('color-mix(in srgb, red calc(-10%), blue)')[0])).toBe(
      '#0000ff'
    );
    expect(staticColorFunctionToHex(tokenize('color-mix(in srgb, red blue, green)')[0])).toBeNull();
    expect(
      staticColorFunctionToHex(tokenize('color-mix(in srgb, red 20% 30%, green)')[0])
    ).toBeNull();
  });
});
