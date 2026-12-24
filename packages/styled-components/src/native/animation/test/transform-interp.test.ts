/**
 * Direct coverage of the transform interpolation helper. We exercise
 * the parser + identity-fill + ordering rules against a fake `progress`
 * stub so the assertions don't depend on RN's runtime evaluation.
 */
import {
  __buildSegmentedInterpolationForTests as buildSegmentedInterpolation,
  __interpolateTransformForTests as interpolateTransform,
  __parseTransformStringForTests as parseTransformString,
  __transformIdentityForTests as transformIdentity,
} from '../';
import type { EasingDescriptor } from '../types';

interface FakeInterp {
  inputRange: number[];
  outputRange: ReadonlyArray<number | string>;
  extrapolate?: string;
}

const fakeProgress = {
  interpolate(config: {
    inputRange: number[];
    outputRange: ReadonlyArray<number | string>;
    extrapolate?: string;
  }): FakeInterp {
    return {
      inputRange: config.inputRange,
      outputRange: config.outputRange,
      extrapolate: config.extrapolate,
    };
  },
};

const LINEAR: EasingDescriptor = { kind: 'linear' };

function readKind(entry: any): string {
  for (const k in entry) return k;
  return '';
}

describe('parseTransformString', () => {
  it('parses translate components', () => {
    expect(parseTransformString('translateX(16px) translateY(-12px)')).toMatchInlineSnapshot(`
      [
        {
          "kind": "translateX",
          "value": 16,
        },
        {
          "kind": "translateY",
          "value": -12,
        },
      ]
    `);
  });

  it('parses rotate + scale', () => {
    expect(parseTransformString('rotate(18deg) scale(0.85)')).toMatchInlineSnapshot(`
      [
        {
          "kind": "rotate",
          "value": "18deg",
        },
        {
          "kind": "scale",
          "value": 0.85,
        },
      ]
    `);
  });

  it('parses skew + translate', () => {
    expect(parseTransformString('skewX(-12deg) translateY(8px)')).toMatchInlineSnapshot(`
      [
        {
          "kind": "skewX",
          "value": "-12deg",
        },
        {
          "kind": "translateY",
          "value": 8,
        },
      ]
    `);
  });

  // RN's object-array transform form has no `translate`/`translate3d`
  // key and no 2-arg `scale`; passing them through unsplit makes
  // `processTransform` throw "must have an array as the value". The
  // shorthands decompose into the per-axis keys RN accepts.
  it('decomposes translate(x, y) into translateX + translateY', () => {
    expect(parseTransformString('translate(26px, -12px)')).toMatchInlineSnapshot(`
      [
        {
          "kind": "translateX",
          "value": 26,
        },
        {
          "kind": "translateY",
          "value": -12,
        },
      ]
    `);
  });

  it('defaults the y axis to 0 for single-arg translate(x)', () => {
    expect(parseTransformString('translate(26px)')).toMatchInlineSnapshot(`
      [
        {
          "kind": "translateX",
          "value": 26,
        },
        {
          "kind": "translateY",
          "value": 0,
        },
      ]
    `);
  });

  it('decomposes translate3d(x, y, z) into translateX and translateY, omitting unsupported translateZ', () => {
    expect(parseTransformString('translate3d(4px, 8px, 12px)')).toEqual([
      { kind: 'translateX', value: 4 },
      { kind: 'translateY', value: 8 },
    ]);
  });

  it('preserves percentage strings on translateX, translateY, and translate', () => {
    expect(parseTransformString('translateX(50%) translateY(-25%)')).toEqual([
      { kind: 'translateX', value: '50%' },
      { kind: 'translateY', value: '-25%' },
    ]);
    expect(parseTransformString('translate(50%, 25%)')).toEqual([
      { kind: 'translateX', value: '50%' },
      { kind: 'translateY', value: '25%' },
    ]);
  });

  it('decomposes 2-arg scale(x, y) into scaleX + scaleY', () => {
    expect(parseTransformString('scale(2, 3)')).toMatchInlineSnapshot(`
      [
        {
          "kind": "scaleX",
          "value": 2,
        },
        {
          "kind": "scaleY",
          "value": 3,
        },
      ]
    `);
  });

  // A malformed/omitted axis must fall back to the other axis (uniform),
  // never NaN, since NaN in an Animated outputRange crashes RN at runtime.
  it('falls back to uniform for a trailing-comma scale(x,)', () => {
    expect(parseTransformString('scale(1,)')).toMatchInlineSnapshot(`
      [
        {
          "kind": "scaleX",
          "value": 1,
        },
        {
          "kind": "scaleY",
          "value": 1,
        },
      ]
    `);
  });

  it('falls back to identity for a missing x in scale(,y)', () => {
    expect(parseTransformString('scale(,2)')).toMatchInlineSnapshot(`
      [
        {
          "kind": "scaleX",
          "value": 1,
        },
        {
          "kind": "scaleY",
          "value": 2,
        },
      ]
    `);
  });

  // Regression guard: the previous /([A-Za-z]+)\s*\(\s*([^)]+?)\s*\)/g
  // shape exhibited polynomial backtracking. A user-authored value with
  // a long whitespace run and no closing paren — reachable from any
  // styled `transform:` animation tick — spun the CPU for ~16 s. The
  // budget catches any reintroduction of the lazy-quantifier shape.
  it('rejects whitespace-padded malformed transform within a wall-clock budget', () => {
    const attack = 'translate(' + ' '.repeat(2000) + 'X';
    const t0 = Date.now();
    parseTransformString(attack);
    expect(Date.now() - t0).toBeLessThan(50);
  });
});

describe('transformIdentity', () => {
  it('returns 0 for translate', () => {
    expect(transformIdentity('translateX')).toBe(0);
    expect(transformIdentity('translateY')).toBe(0);
    expect(transformIdentity('translateZ')).toBe(0);
  });
  it('returns 1 for scale', () => {
    expect(transformIdentity('scale')).toBe(1);
    expect(transformIdentity('scaleX')).toBe(1);
    expect(transformIdentity('scaleY')).toBe(1);
  });
  it('returns "0deg" for rotate / skew', () => {
    expect(transformIdentity('rotate')).toBe('0deg');
    expect(transformIdentity('rotateZ')).toBe('0deg');
    expect(transformIdentity('skewX')).toBe('0deg');
  });
  it('returns 1000 for perspective', () => {
    expect(transformIdentity('perspective')).toBe(1000);
  });
});

describe('interpolateTransform', () => {
  it('morphs disjoint kinds via identity fill (translate → rotate+scale)', () => {
    const out = interpolateTransform(
      fakeProgress as any,
      'translateX(16px) translateY(-12px)',
      'rotate(18deg) scale(0.85)',
      ['translateX', 'translateY', 'rotate', 'scale'],
      LINEAR,
      300
    );
    expect(out).not.toBeNull();
    // Order: prev's kinds first (translateX, translateY), then any new
    // kinds from next (rotate, scale).
    expect(out!.map(readKind)).toMatchInlineSnapshot(`
      [
        "translateX",
        "translateY",
        "rotate",
        "scale",
      ]
    `);
    // translateX morphs from 16 → 0 (identity), rotate morphs from 0deg → 18deg, etc.
    expect((out![0].translateX as FakeInterp).outputRange).toEqual([16, 0]);
    expect((out![1].translateY as FakeInterp).outputRange).toEqual([-12, 0]);
    expect((out![2].rotate as FakeInterp).outputRange).toEqual(['0deg', '18deg']);
    expect((out![3].scale as FakeInterp).outputRange).toEqual([1, 0.85]);
  });

  // End-to-end guard for the reported RN crash: a keyframe authored with
  // the `translate(x, y)` shorthand must assemble into a per-axis array
  // (`translateX`/`translateY`), never the bare `translate` key RN rejects
  // with "must have an array as the value".
  it('assembles translate(x, y) shorthand into per-axis interpolations', () => {
    const out = interpolateTransform(
      fakeProgress as any,
      'translate(26px, -12px)',
      'translate(-30px, 16px)',
      ['translateX', 'translateY'],
      LINEAR,
      300
    );
    expect(out).not.toBeNull();
    expect(out!.map(readKind)).toEqual(['translateX', 'translateY']);
    expect(out!.some(e => 'translate' in e)).toBe(false);
    expect((out![0].translateX as FakeInterp).outputRange).toEqual([26, -30]);
    expect((out![1].translateY as FakeInterp).outputRange).toEqual([-12, 16]);
  });

  it('morphs matched-kind transforms (translateX only)', () => {
    const out = interpolateTransform(
      fakeProgress as any,
      'translateX(0px)',
      'translateX(100px)',
      ['translateX'],
      LINEAR,
      300
    );
    expect(out).not.toBeNull();
    expect(out!.length).toBe(1);
    expect((out![0].translateX as FakeInterp).inputRange).toEqual([0, 1]);
    expect((out![0].translateX as FakeInterp).outputRange).toEqual([0, 100]);
  });

  it('emits the union of kinds in the supplied order', () => {
    // Caller supplies the stable, growing union; the output array
    // matches that order regardless of which kinds are present in
    // prev/next individually.
    const out = interpolateTransform(
      fakeProgress as any,
      'rotate(0deg) translateX(0px)',
      'translateX(100px) rotate(45deg)',
      ['rotate', 'translateX'],
      LINEAR,
      300
    );
    expect(out).not.toBeNull();
    expect(out!.map(readKind)).toEqual(['rotate', 'translateX']);
  });

  it('accepts array form for prev or next', () => {
    const out = interpolateTransform(
      fakeProgress as any,
      [{ translateX: 0 }],
      'translateX(50px)',
      ['translateX'],
      LINEAR,
      300
    );
    expect(out).not.toBeNull();
    expect((out![0].translateX as FakeInterp).inputRange).toEqual([0, 1]);
    expect((out![0].translateX as FakeInterp).outputRange).toEqual([0, 50]);
  });

  // A transform entry whose value is neither a number nor a string (RN's
  // `{ matrix: [..] }`) cannot be interpolated here. RN rejects an outputRange
  // holding anything but numbers or strings, so the entry reads as absent and
  // takes the kind's identity instead of reaching the range.
  it('never puts a non-scalar array-form entry value into an outputRange', () => {
    const out = interpolateTransform(
      fakeProgress as any,
      [{ matrix: [1, 0, 0, 1, 0, 0] }, { translateX: 10 }],
      [{ matrix: [1, 0, 0, 1, 20, 0] }, { translateX: 30 }],
      ['matrix', 'translateX'],
      LINEAR,
      300
    );
    const matrixRange = (out![0].matrix as FakeInterp).outputRange;
    expect(matrixRange.every(v => typeof v === 'number' || typeof v === 'string')).toBe(true);
    expect((out![1].translateX as FakeInterp).outputRange).toEqual([10, 30]);
  });

  it('returns null when neither prev nor next is parseable', () => {
    expect(
      interpolateTransform(fakeProgress as any, 42, 99, ['translateX'], LINEAR, 300)
    ).toBeNull();
  });

  it('fills identity values for kinds in the union but absent from prev/next', () => {
    // The union contains all four kinds, but next only mentions rotate
    // + scale. The translateX/translateY entries should interpolate
    // from prev's literal values to identity (0).
    const out = interpolateTransform(
      fakeProgress as any,
      'translateX(16px) translateY(-12px)',
      'rotate(45deg) scale(1.4)',
      ['translateX', 'translateY', 'rotate', 'scale'],
      LINEAR,
      300
    );
    expect(out).not.toBeNull();
    expect((out![0].translateX as FakeInterp).outputRange).toEqual([16, 0]);
    expect((out![1].translateY as FakeInterp).outputRange).toEqual([-12, 0]);
    expect((out![2].rotate as FakeInterp).outputRange).toEqual(['0deg', '45deg']);
    expect((out![3].scale as FakeInterp).outputRange).toEqual([1, 1.4]);
  });

  it('bakes a cubic-bezier easing curve into the per-kind outputRange', () => {
    // Native driver runs Animated.timing on a linear timeline, so the
    // adapter has to bake the curve into the interpolate outputRange.
    // ease-in-out cubic-bezier(0.37, 0, 0.63, 1) dwells at the extremes
    // and accelerates through the middle;the breath curve.
    const ease: EasingDescriptor = { kind: 'cubic-bezier', p: [0.37, 0, 0.63, 1] };
    const out = interpolateTransform(
      fakeProgress as any,
      'scale(1)',
      'scale(4)',
      ['scale'],
      ease,
      1600
    );
    expect(out).not.toBeNull();
    const interp = out![0].scale as FakeInterp;
    // 1600ms / 16.67ms ≈ 96 frames; sample count clamps in [32, 240].
    // Endpoints are guaranteed.
    expect(interp.inputRange.length).toBeGreaterThanOrEqual(60);
    expect(interp.inputRange[0]).toBe(0);
    expect(interp.inputRange[interp.inputRange.length - 1]).toBe(1);
    expect(interp.outputRange[0]).toBe(1);
    expect(interp.outputRange[interp.outputRange.length - 1]).toBe(4);
    // ease-in-out is symmetric: the midpoint sits at the linear midpoint…
    const midIdx = Math.floor((interp.inputRange.length - 1) / 2);
    const linearMid = 1 + 3 * interp.inputRange[midIdx];
    expect(Math.abs((interp.outputRange[midIdx] as number) - linearMid)).toBeLessThan(0.01);
    // …but a quarter through, the eased curve trails the linear ramp.
    const quarterIdx = Math.floor((interp.inputRange.length - 1) / 4);
    const quarterT = interp.inputRange[quarterIdx];
    const linearAtQuarter = 1 + 3 * quarterT;
    const easedAtQuarter = interp.outputRange[quarterIdx] as number;
    expect(easedAtQuarter).toBeLessThan(linearAtQuarter - 0.05);
  });

  it('uses more samples for longer durations (>=1 sample per 60fps frame)', () => {
    const ease: EasingDescriptor = { kind: 'cubic-bezier', p: [0.37, 0, 0.63, 1] };
    const short = interpolateTransform(
      fakeProgress as any,
      'scale(1)',
      'scale(2)',
      ['scale'],
      ease,
      100
    );
    const long = interpolateTransform(
      fakeProgress as any,
      'scale(1)',
      'scale(2)',
      ['scale'],
      ease,
      2000
    );
    const shortLen = (short![0].scale as FakeInterp).inputRange.length;
    const longLen = (long![0].scale as FakeInterp).inputRange.length;
    expect(longLen).toBeGreaterThan(shortLen);
    // 2000ms at 60fps = 120 frames; expect at least that many stops.
    expect(longLen).toBeGreaterThanOrEqual(120);
  });

  it('interpolates percentage translateX against translateX(0) and none without NaN or unit mismatch', () => {
    const fwd = interpolateTransform(
      fakeProgress as any,
      'translateX(100%)',
      'translateX(0)',
      ['translateX'],
      LINEAR,
      300
    );
    expect((fwd![0].translateX as FakeInterp).outputRange).toEqual(['100%', '0%']);

    const rev = interpolateTransform(
      fakeProgress as any,
      'translateX(0)',
      'translateX(100%)',
      ['translateX'],
      LINEAR,
      300
    );
    expect((rev![0].translateX as FakeInterp).outputRange).toEqual(['0%', '100%']);

    const fromNone = interpolateTransform(
      fakeProgress as any,
      'none',
      'translateX(100%)',
      ['translateX'],
      LINEAR,
      300
    );
    expect((fromNone![0].translateX as FakeInterp).outputRange).toEqual(['0%', '100%']);

    const toNone = interpolateTransform(
      fakeProgress as any,
      'translateX(100%)',
      'none',
      ['translateX'],
      LINEAR,
      300
    );
    expect((toNone![0].translateX as FakeInterp).outputRange).toEqual(['100%', '0%']);
  });
});

describe('buildSegmentedInterpolation', () => {
  function build(values: Array<{ offset: number; value: unknown }>): FakeInterp {
    return buildSegmentedInterpolation(
      fakeProgress as any,
      values,
      values.slice(1).map(() => undefined),
      LINEAR,
      300
    ) as FakeInterp;
  }

  it('interpolates numbers over a numeric range', () => {
    const out = build([
      { offset: 0, value: 0 },
      { offset: 1, value: 10 },
    ]);
    expect(out.inputRange).toEqual([0, 1]);
    expect(out.outputRange).toEqual([0, 10]);
    expect(out.extrapolate).toBe('clamp');
  });

  it('interpolates matching-unit strings numerically and keeps the unit', () => {
    const out = build([
      { offset: 0, value: '0deg' },
      { offset: 1, value: '180deg' },
    ]);
    expect(out.outputRange).toEqual(['0deg', '180deg']);
  });

  it('extends the range to cover 0 and 1, holding the nearest output', () => {
    const out = build([
      { offset: 0.2, value: 4 },
      { offset: 0.8, value: 8 },
    ]);
    expect(out.inputRange).toEqual([0, 0.2, 0.8, 1]);
    expect(out.outputRange).toEqual([4, 4, 8, 8]);
  });

  it('keeps the output range all strings and coerces numeric 0 to the shared unit', () => {
    const out = build([
      { offset: 0, value: '50%' },
      { offset: 1, value: 0 },
    ]);
    expect(out.outputRange.every(v => typeof v === 'string')).toBe(true);
    expect(out.outputRange).toEqual(['50%', '0%']);
  });

  it('coerces numeric 0 to the shared unit in both directions without emitting NaN', () => {
    expect(
      build([
        { offset: 0, value: 0 },
        { offset: 1, value: '100%' },
      ]).outputRange
    ).toEqual(['0%', '100%']);
    expect(
      build([
        { offset: 0, value: 0 },
        { offset: 1, value: '180deg' },
      ]).outputRange
    ).toEqual(['0deg', '180deg']);
    expect(
      build([
        { offset: 0, value: '1.5rad' },
        { offset: 1, value: 0 },
      ]).outputRange
    ).toEqual(['1.5rad', '0rad']);
  });
});
