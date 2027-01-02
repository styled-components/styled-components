import { resetWarningsForTest } from '../../dev';
import {
  applyResolvers,
  buildResolver,
  escapeSentinelFallback,
  ResolveEnv,
  substituteVars,
} from '../resolvers';
import { staticColorFunctionToHex } from '../colorMath';
import { tokenize } from '../../tokenize';

const baseEnv: ResolveEnv = {
  media: {
    width: 400,
    height: 800,
    colorScheme: 'light',
    reduceMotion: false,
    fontScale: 1,
    pixelRatio: 1,
  },
  container: { width: 200, height: 100 },
  theme: {},
  insets: { top: 44, right: 0, bottom: 34, left: 0 },
  rootFontSize: 16,
  fontSize: 16,
  lineHeight: 24,
  direction: 'ltr',
};

describe('runtime resolvers', () => {
  it('resolves viewport width units', () => {
    const r = buildResolver('50vw')!;
    expect(r(baseEnv)).toBe(200);
  });

  it('resolves viewport height units', () => {
    const r = buildResolver('100vh')!;
    expect(r(baseEnv)).toBe(800);
  });

  it('resolves vmin / vmax', () => {
    expect(buildResolver('10vmin')!(baseEnv)).toBe(40);
    expect(buildResolver('10vmax')!(baseEnv)).toBe(80);
  });

  // CSS Values 4 §6.1.1: https://drafts.csswg.org/css-values-4/#rem
  describe('rem (CSS Values 4 §6.1.1)', () => {
    // "Equal to the computed value of font-size on the root element."
    it('resolves to rootFontSize × n', () => {
      expect(buildResolver('1rem')!(baseEnv)).toBe(16);
      expect(buildResolver('2rem')!(baseEnv)).toBe(32);
      expect(buildResolver('0.5rem')!(baseEnv)).toBe(8);
    });

    it('honors a custom rootFontSize from the env', () => {
      const env: ResolveEnv = { ...baseEnv, rootFontSize: 20 };
      expect(buildResolver('1rem')!(env)).toBe(20);
      expect(buildResolver('1.5rem')!(env)).toBe(30);
    });

    it('handles negative rem values', () => {
      expect(buildResolver('-1rem')!(baseEnv)).toBe(-16);
      expect(buildResolver('-0.25rem')!(baseEnv)).toBe(-4);
    });

    it('handles zero rem', () => {
      expect(buildResolver('0rem')!(baseEnv)).toBe(0);
    });

    it('rem regex does not absorb the trailing characters of similar units', () => {
      // `rem` and `em` share a suffix; the unit regex must match the
      // longer form first so `12rem` doesn't accidentally fold to
      // `12r` + `em`. Verified by checking that `1em` resolves
      // against fontSize, not rootFontSize.
      const env: ResolveEnv = { ...baseEnv, fontSize: 24, rootFontSize: 16 };
      expect(buildResolver('1em')!(env)).toBe(24);
      expect(buildResolver('1rem')!(env)).toBe(16);
    });
  });

  // CSS Values 4 §6.1.1: https://drafts.csswg.org/css-values-4/#em
  describe('em / lh / rlh (CSS Values 4 §6.1.1)', () => {
    // "Equal to the computed value of the font-size property of the
    // element on which it is used."
    it('em resolves against env.fontSize', () => {
      const env: ResolveEnv = { ...baseEnv, fontSize: 20 };
      expect(buildResolver('1em')!(env)).toBe(20);
      expect(buildResolver('1.5em')!(env)).toBe(30);
      expect(buildResolver('-0.5em')!(env)).toBe(-10);
    });

    // "Equal to the computed value of the line-height property of
    // the element on which it is used."
    it('lh resolves against env.lineHeight', () => {
      const env: ResolveEnv = { ...baseEnv, lineHeight: 28 };
      expect(buildResolver('1lh')!(env)).toBe(28);
      expect(buildResolver('0.5lh')!(env)).toBe(14);
    });

    // "Equal to the computed value of the line-height property on
    // the root element." v7 today tracks one cascade.lineHeight
    // (parent-anchored); rlh matches lh until a future split tracks
    // root-only.
    it('rlh resolves against env.lineHeight', () => {
      const env: ResolveEnv = { ...baseEnv, lineHeight: 24 };
      expect(buildResolver('1rlh')!(env)).toBe(24);
      expect(buildResolver('2rlh')!(env)).toBe(48);
    });
  });

  // CSS Values 4 §6.1.1 font-metric units. RN has no font measurement
  // API, so we apply the spec's documented approximations: ex ≈ 0.5em,
  // cap ≈ 0.7em, ch ≈ 0.5em, ic ≈ 1em. The r-prefixed forms anchor
  // against env.rootFontSize instead of env.fontSize.
  describe('font-metric units (CSS Values 4 §6.1.1) — approximation fallback', () => {
    const env: ResolveEnv = { ...baseEnv, fontSize: 20, rootFontSize: 16 };

    it('ex ≈ 0.5em (parent-anchored)', () => {
      expect(buildResolver('1ex')!(env)).toBe(10);
      expect(buildResolver('2ex')!(env)).toBe(20);
    });
    it('cap ≈ 0.7em (parent-anchored)', () => {
      expect(buildResolver('1cap')!(env)).toBeCloseTo(14, 5);
    });
    it('ch ≈ 0.5em (parent-anchored)', () => {
      expect(buildResolver('1ch')!(env)).toBe(10);
      expect(buildResolver('3ch')!(env)).toBe(30);
    });
    it('ic ≈ 1em (parent-anchored)', () => {
      expect(buildResolver('1ic')!(env)).toBe(20);
    });
    it('rex anchors at root font-size', () => {
      expect(buildResolver('1rex')!(env)).toBe(8);
      expect(buildResolver('2rex')!(env)).toBe(16);
    });
    it('rcap anchors at root font-size', () => {
      expect(buildResolver('1rcap')!(env)).toBeCloseTo(11.2, 5);
    });
    it('rch anchors at root font-size', () => {
      expect(buildResolver('4rch')!(env)).toBe(32);
    });
    it('ric anchors at root font-size', () => {
      expect(buildResolver('1ric')!(env)).toBe(16);
    });
    it('handles negative and zero values', () => {
      expect(buildResolver('-1ex')!(env)).toBe(-10);
      expect(buildResolver('0ic')!(env)).toBe(0);
    });
    it('regex does not collapse rex/rch/rcap/ric into rem/em', () => {
      // Disambiguation: `1rex` is one rex (=10), not one rem followed by
      // a stray `x`. Anchored whole-token match guards this.
      expect(buildResolver('1rex')!(env)).toBe(8);
      expect(buildResolver('1rem')!(env)).toBe(16);
    });
  });

  // https://drafts.csswg.org/css-fonts-4/#valdef-font-size-larger
  // CSS Fonts 4 §2.3.2 relative-size keywords. The font handler emits
  // a 2-byte sentinel (`\0+` for `larger`, `\0-` for `smaller`); this
  // resolver steps along the absolute-size ramp when the inherited
  // font-size matches a keyword entry, falling back to a 1.2
  // multiplicative factor otherwise.
  describe('relative-size sentinel (CSS Fonts 4 §2.3.2)', () => {
    // Ramp navigation when the inherited size matches a keyword:
    // medium (16) → large (18) under `larger`.
    it('larger steps from medium (16) to large (18)', () => {
      const env: ResolveEnv = { ...baseEnv, fontSize: 16 };
      expect(buildResolver('\0+')!(env)).toBe(18);
    });

    // small (13) → x-small (10) under `smaller`.
    it('smaller steps from small (13) to x-small (10)', () => {
      const env: ResolveEnv = { ...baseEnv, fontSize: 13 };
      expect(buildResolver('\0-')!(env)).toBe(10);
    });

    // xx-large (32) → xxx-large (48) under `larger` (highest non-cap).
    it('larger steps from xx-large (32) to xxx-large (48)', () => {
      const env: ResolveEnv = { ...baseEnv, fontSize: 32 };
      expect(buildResolver('\0+')!(env)).toBe(48);
    });

    // At the top of the ramp, larger applies the 1.2 factor.
    it('larger at the top of the ramp scales by 1.2', () => {
      const env: ResolveEnv = { ...baseEnv, fontSize: 48 };
      expect(buildResolver('\0+')!(env)).toBe(48 * 1.2);
    });

    // At the bottom of the ramp, smaller applies the 1/1.2 factor.
    it('smaller at the bottom of the ramp scales by 1/1.2', () => {
      const env: ResolveEnv = { ...baseEnv, fontSize: 9 };
      expect(buildResolver('\0-')!(env)).toBe(9 / 1.2);
    });

    // Off-ramp inherited sizes use the multiplicative fallback.
    it('larger from an off-ramp size scales by 1.2', () => {
      const env: ResolveEnv = { ...baseEnv, fontSize: 14 };
      expect(buildResolver('\0+')!(env)).toBe(14 * 1.2);
    });

    it('smaller from an off-ramp size scales by 1/1.2', () => {
      const env: ResolveEnv = { ...baseEnv, fontSize: 14 };
      expect(buildResolver('\0-')!(env)).toBe(14 / 1.2);
    });
  });

  // https://drafts.csswg.org/css-values-4/#snap-as-a-line-width
  // CSS Values 4 §10.3 + "snap a length as a line width" algorithm in §6:
  //   "If len is an integer number of device pixels, do nothing.
  //    If |len| > 0 but < 1 device pixel, round it away from zero to ±1
  //    device pixel.
  //    If |len| > 1 device pixel, round it towards zero to the nearest
  //    integer number of device pixels."
  describe('round(line-width, A): snap-as-line-width (CSS Values 4 §10.3 + §6)', () => {
    // A in CSS px is multiplied by pixelRatio to land in device pixels.
    it('already on the device-pixel grid passes through unchanged', () => {
      // At @2x, 0.5 CSS px = 1 device pixel; passes through.
      const env: ResolveEnv = { ...baseEnv, media: { ...baseEnv.media, pixelRatio: 2 } };
      expect(buildResolver('round(line-width, 0.5px)')!(env)).toBe(0.5);
    });

    it('snaps to ±1 device pixel when |A| < 1 device pixel', () => {
      // At @1x, 0.3 CSS px < 1 device pixel → snap to 1 CSS px (= 1 device pixel).
      const env: ResolveEnv = { ...baseEnv, media: { ...baseEnv.media, pixelRatio: 1 } };
      expect(buildResolver('round(line-width, 0.3px)')!(env)).toBe(1);
    });

    it('negative sub-device-pixel A snaps to -1 device pixel preserving sign', () => {
      const env: ResolveEnv = { ...baseEnv, media: { ...baseEnv.media, pixelRatio: 2 } };
      // At @2x, -0.2 CSS px is -0.4 device pixels → snap to -0.5 CSS px (-1 device px).
      expect(buildResolver('round(line-width, -0.2px)')!(env)).toBe(-0.5);
    });

    it('rounds towards zero when |A| > 1 device pixel', () => {
      const env: ResolveEnv = { ...baseEnv, media: { ...baseEnv.media, pixelRatio: 2 } };
      // 1.6 CSS px == 3.2 device pixels → trunc to 3 → 1.5 CSS px.
      expect(buildResolver('round(line-width, 1.6px)')!(env)).toBe(1.5);
    });

    it('@1x: integer CSS px is the device-pixel grid', () => {
      const env: ResolveEnv = { ...baseEnv, media: { ...baseEnv.media, pixelRatio: 1 } };
      expect(buildResolver('round(line-width, 3px)')!(env)).toBe(3);
    });

    it('@3x: A snaps to the nearest 1/3 CSS px', () => {
      const env: ResolveEnv = { ...baseEnv, media: { ...baseEnv.media, pixelRatio: 3 } };
      // 2.5 CSS px == 7.5 device pixels → trunc to 7 → 7/3 CSS px.
      expect(buildResolver('round(line-width, 2.5px)')!(env)).toBe(7 / 3);
    });

    it('unitless A is treated as px (RN convention)', () => {
      const env: ResolveEnv = { ...baseEnv, media: { ...baseEnv.media, pixelRatio: 2 } };
      expect(buildResolver('round(line-width, 1.6)')!(env)).toBe(1.5);
    });

    it('with-B form is not handled by the resolver (returns null)', () => {
      // The compile-time path passes the value through as a string; the
      // resolver opts out so the value never lands as a number.
      expect(buildResolver('round(line-width, 1.5px, 1px)')).toBeNull();
    });
  });

  // Native runtimes do not have a "URL bar collapses" surface, so the
  // dynamic / smallest / largest variants of viewport units defined for
  // browsers all collapse to the same numeric result on this platform.
  // The collapse is enforced here so a future "split out smallest using
  // safe-area" refactor must update the test suite explicitly.
  it('treats vh / dvh / svh / lvh as identical on native', () => {
    expect(buildResolver('100vh')!(baseEnv)).toBe(800);
    expect(buildResolver('100dvh')!(baseEnv)).toBe(800);
    expect(buildResolver('100svh')!(baseEnv)).toBe(800);
    expect(buildResolver('100lvh')!(baseEnv)).toBe(800);
  });

  it('treats vw / dvw / svw / lvw as identical on native', () => {
    expect(buildResolver('50vw')!(baseEnv)).toBe(200);
    expect(buildResolver('50dvw')!(baseEnv)).toBe(200);
    expect(buildResolver('50svw')!(baseEnv)).toBe(200);
    expect(buildResolver('50lvw')!(baseEnv)).toBe(200);
  });

  it('handles negative viewport units (e.g. negative translate offsets)', () => {
    expect(buildResolver('-10vh')!(baseEnv)).toBe(-80);
    expect(buildResolver('-50vw')!(baseEnv)).toBe(-200);
    expect(buildResolver('-25vmin')!(baseEnv)).toBe(-100);
  });

  it('handles zero viewport units', () => {
    expect(buildResolver('0vh')!(baseEnv)).toBe(0);
    expect(buildResolver('0vw')!(baseEnv)).toBe(0);
    expect(buildResolver('0dvh')!(baseEnv)).toBe(0);
  });

  it('handles fractional viewport units', () => {
    expect(buildResolver('12.5vh')!(baseEnv)).toBe(100); // 12.5% of 800
    expect(buildResolver('.5vw')!(baseEnv)).toBe(2); // 0.5% of 400
    expect(buildResolver('33.333vw')!(baseEnv)).toBeCloseTo(133.332, 3);
  });

  it('is case-insensitive (CSS allows uppercase units)', () => {
    expect(buildResolver('100VH')!(baseEnv)).toBe(800);
    expect(buildResolver('50Vw')!(baseEnv)).toBe(200);
    expect(buildResolver('25DVH')!(baseEnv)).toBe(200);
    expect(buildResolver('10VMIN')!(baseEnv)).toBe(40);
  });

  it('updates when env.media.width / height change', () => {
    const r = buildResolver('100vh')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, height: 800 } })).toBe(800);
    expect(r({ ...baseEnv, media: { ...baseEnv.media, height: 1000 } })).toBe(1000);
    expect(r({ ...baseEnv, media: { ...baseEnv.media, height: 0 } })).toBe(0);

    const w = buildResolver('50vw')!;
    expect(w({ ...baseEnv, media: { ...baseEnv.media, width: 400 } })).toBe(200);
    expect(w({ ...baseEnv, media: { ...baseEnv.media, width: 1024 } })).toBe(512);
  });

  it('vmin / vmax pick the correct axis when orientation flips', () => {
    // Portrait: width < height
    const portrait = { ...baseEnv, media: { ...baseEnv.media, width: 400, height: 800 } };
    expect(buildResolver('100vmin')!(portrait)).toBe(400);
    expect(buildResolver('100vmax')!(portrait)).toBe(800);
    // Landscape: width > height
    const landscape = { ...baseEnv, media: { ...baseEnv.media, width: 1000, height: 600 } };
    expect(buildResolver('100vmin')!(landscape)).toBe(600);
    expect(buildResolver('100vmax')!(landscape)).toBe(1000);
    // Square
    const square = { ...baseEnv, media: { ...baseEnv.media, width: 500, height: 500 } };
    expect(buildResolver('100vmin')!(square)).toBe(500);
    expect(buildResolver('100vmax')!(square)).toBe(500);
  });

  it('does not match malformed viewport-unit strings', () => {
    // Bare unit (no number) is not a valid CSS dimension.
    expect(buildResolver('vh')).toBeNull();
    // Trailing junk after the unit suffix bails the regex.
    expect(buildResolver('100vhh')).toBeNull();
    expect(buildResolver('100vh ')).toBeNull();
    // Plus sign is not in the regex's number alternation; treated as junk.
    expect(buildResolver('+50vw')).toBeNull();
    // Number alone (no unit);would be a flat number, not a unit string.
    expect(buildResolver('100')).toBeNull();
  });

  it('resolves container units against the nearest registered container', () => {
    expect(buildResolver('50cqw')!(baseEnv)).toBe(100);
    expect(buildResolver('50cqh')!(baseEnv)).toBe(50);
    expect(buildResolver('50cqmin')!(baseEnv)).toBe(50);
    expect(buildResolver('50cqmax')!(baseEnv)).toBe(100);
  });

  it('falls back to the small viewport when no container is registered (Conditional 5 §7)', () => {
    // Spec: "If no eligible query container is available, then use the
    // small viewport size for that axis."
    expect(buildResolver('50cqw')!({ ...baseEnv, container: null })).toBe(200);
  });

  it('resolves light-dark() against Appearance', () => {
    const r = buildResolver('light-dark(#333, #eee)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe('#333');
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('#eee');
  });

  it('resolves env(safe-area-inset-*)', () => {
    expect(buildResolver('env(safe-area-inset-top)')!(baseEnv)).toBe(44);
    expect(buildResolver('env(safe-area-inset-bottom)')!(baseEnv)).toBe(34);
  });

  it('env() with fallback returns the fallback for unknown names', () => {
    const r = buildResolver('env(keyboard-inset-top, 0px)')!;
    expect(r(baseEnv)).toBe(0);
  });

  it('returns null for non-resolvable strings', () => {
    expect(buildResolver('red')).toBeNull();
    expect(buildResolver('#fff')).toBeNull();
    expect(buildResolver('10px')).toBeNull();
    expect(buildResolver(50)).toBeNull();
  });

  it('resolves createTheme sentinel tokens against theme', () => {
    const r = buildResolver('\0sc:colors.bg:#fff')!;
    expect(r({ ...baseEnv, theme: { colors: { bg: '#111' } } })).toBe('#111');
    // Falls back when path missing
    expect(r(baseEnv)).toBe('#fff');
  });

  it('theme resolver walks nested paths safely', () => {
    const r = buildResolver('\0sc:spacing.md.desktop:16px')!;
    expect(r({ ...baseEnv, theme: { spacing: { md: { desktop: 24 } } } })).toBe(24);
    expect(r({ ...baseEnv, theme: { spacing: null } })).toBe('16px');
  });

  it('passes a non-scalar provider value through unchanged, as a platform color override', () => {
    const r = buildResolver('\0sc:colors.bg:#fff')!;
    const platformColor = { semantic: ['systemBackground'] };
    expect(r({ ...baseEnv, theme: { colors: { bg: platformColor } } })).toBe(platformColor);
  });

  it('falls back when the provider value at the path is null or undefined', () => {
    const r = buildResolver('\0sc:colors.bg:#fff')!;
    expect(r({ ...baseEnv, theme: { colors: { bg: null } } })).toBe('#fff');
    expect(r({ ...baseEnv, theme: { colors: { bg: undefined } } })).toBe('#fff');
  });

  it('rejects theme paths that would walk the prototype chain', () => {
    expect(buildResolver('\0sc:__proto__.toString:fb')).toBeNull();
    expect(buildResolver('\0sc:constructor.name:fb')).toBeNull();
    expect(buildResolver('\0sc:colors.__proto__:fb')).toBeNull();
    expect(buildResolver('\0sc:prototype:fb')).toBeNull();
  });

  describe('escaped sentinel fallbacks (round-trip composite leaves)', () => {
    it('round-trips a comma-bearing fallback (rgba color)', () => {
      const escaped = escapeSentinelFallback('rgba(0,0,0,0.4)');
      // No literal commas; the tokenizer's terminator scan won't cut it.
      expect(escaped.indexOf(',')).toBe(-1);
      const r = buildResolver('\0sc:colors.shadow:' + escaped)!;
      // When theme is missing the path, the resolver returns the unescaped fallback
      expect(r({ ...baseEnv, theme: {} })).toBe('rgba(0,0,0,0.4)');
    });

    it('round-trips a slash-bearing fallback', () => {
      const escaped = escapeSentinelFallback('2px / 4px');
      expect(escaped.indexOf('/')).toBe(-1);
      expect(escaped.indexOf(' ')).toBe(-1);
      const r = buildResolver('\0sc:radius.composite:' + escaped)!;
      expect(r({ ...baseEnv, theme: {} })).toBe('2px / 4px');
    });

    it('round-trips a whitespace-bearing fallback (linear-gradient)', () => {
      const escaped = escapeSentinelFallback('linear-gradient(to right, red, blue)');
      const r = buildResolver('\0sc:gradients.brand:' + escaped)!;
      expect(r({ ...baseEnv, theme: {} })).toBe('linear-gradient(to right, red, blue)');
    });

    it('escape lead char `\\x01` itself round-trips when it appears in input', () => {
      const escaped = escapeSentinelFallback('a\x01b');
      const r = buildResolver('\0sc:weird:' + escaped)!;
      expect(r({ ...baseEnv, theme: {} })).toBe('a\x01b');
    });

    it('does NOT alter atomic fallbacks (no escape lead present)', () => {
      // Numbers, hex colors, idents;common case;pass through untouched.
      expect(escapeSentinelFallback('55px')).toBe('55px');
      expect(escapeSentinelFallback('#fafafa')).toBe('#fafafa');
      expect(escapeSentinelFallback('inherit')).toBe('inherit');
    });

    it('does NOT alter the resolved value when the theme provides the path', () => {
      const escaped = escapeSentinelFallback('rgba(0,0,0,0.4)');
      const r = buildResolver('\0sc:colors.shadow:' + escaped)!;
      // Theme provides actual value; escape is irrelevant.
      expect(r({ ...baseEnv, theme: { colors: { shadow: '#fff' } } })).toBe('#fff');
    });
  });
});

describe('applyResolvers', () => {
  it('overlays resolved values onto base', () => {
    const base = { color: 'red', padding: 10 };
    const r = [
      ['width', buildResolver('50vw')!],
      ['height', buildResolver('100vh')!],
    ] as const;
    const out = applyResolvers(base, r as any, baseEnv);
    expect(out).toEqual({ color: 'red', padding: 10, width: 200, height: 800 });
    // Does not mutate the base
    expect(base).toEqual({ color: 'red', padding: 10 });
  });

  it('drops keys when resolver returns null', () => {
    const r = [['titlebar', buildResolver('env(titlebar-area-x)')!]] as const;
    const out = applyResolvers({ titlebar: 'env(...)' }, r as any, baseEnv);
    expect(out).toEqual({});
  });

  it('returns same ref for empty resolvers (no allocation)', () => {
    const base = { color: 'red' };
    const out = applyResolvers(base, [], baseEnv);
    expect(out).toBe(base);
  });
});

describe('dynamic math fn resolver;calc()', () => {
  it('resolves calc() with env() arm + static', () => {
    const r = buildResolver('calc(env(safe-area-inset-top) + 10px)')!;
    expect(r({ ...baseEnv, insets: { top: 47, right: 0, bottom: 0, left: 0 } })).toBe(57);
  });

  it('resolves calc() with viewport unit arm + static', () => {
    const r = buildResolver('calc(50vw + 10px)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, width: 400 } })).toBe(210);
  });

  it('resolves calc() with rem arm + static (Values 4 §6.1.1)', () => {
    const r = buildResolver('calc(2rem + 4px)')!;
    expect(r(baseEnv)).toBe(36);
  });

  it('resolves calc() rem against custom rootFontSize', () => {
    const r = buildResolver('calc(1.5rem - 2px)')!;
    expect(r({ ...baseEnv, rootFontSize: 20 })).toBe(28);
  });

  it('resolves calc() with container unit arm + static', () => {
    const r = buildResolver('calc(50cqw + 10px)')!;
    expect(r({ ...baseEnv, container: { width: 200, height: 100 } })).toBe(110);
  });

  it('resolves calc() with two dynamic arms', () => {
    const r = buildResolver('calc(10vw + 10vh)')!;
    expect(r(baseEnv)).toBe(120);
  });

  it('resolves calc() with subtraction', () => {
    const r = buildResolver('calc(50vw - 10px)')!;
    expect(r(baseEnv)).toBe(190);
  });

  it('resolves calc() with multiplication (dynamic × scalar)', () => {
    const r = buildResolver('calc(10vw * 3)')!;
    expect(r(baseEnv)).toBe(120);
  });

  it('resolves calc() with division', () => {
    const r = buildResolver('calc(100vw / 4)')!;
    expect(r(baseEnv)).toBe(100);
  });

  it('honors operator precedence (* over +)', () => {
    const r = buildResolver('calc(10vw + 2px * 5)')!;
    expect(r(baseEnv)).toBe(50);
  });

  it('resolves nested calc() with a dynamic inner arm', () => {
    const r = buildResolver('calc(calc(10vw + 5px) + 3px)')!;
    expect(r(baseEnv)).toBe(48);
  });

  it('returns null for divide-by-zero', () => {
    const r = buildResolver('calc(10vw / 0)')!;
    expect(r(baseEnv)).toBeNull();
  });

  it('returns null for malformed calc() (missing operand)', () => {
    expect(buildResolver('calc(10px +)')).toBeNull();
  });

  it('static-mixed-unit calc resolves on native against container / viewport', () => {
    // Yoga can't parse calc strings. On native we evaluate the math
    // ourselves, with `%` operands resolved against the nearest
    // container's width (or viewport as fallback). Tests run with
    // `Platform.OS === 'ios'` per the RN jest preset, so this is the
    // native branch. baseEnv.container.width = 200.
    const calc = buildResolver('calc(33% - 5px)')!;
    // 33% of 200 = 66; 66 - 5 = 61.
    expect(calc(baseEnv)).toBe(61);

    const clamp = buildResolver('clamp(10px, 50%, 100px)')!;
    // 50% of 200 = 100; clamp(10, 100, 100) = 100.
    expect(clamp(baseEnv)).toBe(100);

    const min = buildResolver('min(50%, 200px)')!;
    // 50% of 200 = 100; min(100, 200) = 100.
    expect(min(baseEnv)).toBe(100);

    // Pure-px math also evaluates fine through this path.
    const allPx = buildResolver('calc(50px - 10px)')!;
    expect(allPx(baseEnv)).toBe(40);
  });

  it('static-mixed-unit calc falls back to viewport when no container is published', () => {
    // Without `container-type` on an ancestor, env.container is null
    // and the `%` base falls back to env.media.width (viewport). Useful
    // for top-level layouts where the screen is the implicit container.
    const calc = buildResolver('calc(50% - 4px)')!;
    // viewport = 400 → 50% of 400 = 200; 200 - 4 = 196.
    expect(calc({ ...baseEnv, container: null })).toBe(196);
  });

  it('static-mixed-unit calc returns null when neither container nor viewport are available', () => {
    // Pre-Dimensions hydration or torn-down environment. Drop the decl
    // rather than ship a value computed against bogus zero base.
    const calc = buildResolver('calc(33% - 5px)')!;
    expect(
      calc({
        ...baseEnv,
        container: null,
        media: { ...baseEnv.media, width: 0 },
      })
    ).toBeNull();
  });

  it('still emits a runtime resolver when a calc arm is dynamic', () => {
    // env(), light-dark(), and viewport / container units all keep the
    // runtime resolver path because the value depends on render-time
    // inputs that the layout engine alone can't see (safe-area +
    // viewport / container metrics).
    expect(buildResolver('calc(env(safe-area-inset-top) + 10px)')).not.toBeNull();
    expect(buildResolver('calc(50vw - 10px)')).not.toBeNull();
    expect(buildResolver('calc(50cqw + 10px)')).not.toBeNull();
  });

  it('resolves a dynamic arm + % by converting % to px against the container', () => {
    // On native, every `%` operand converts to px against
    // env.container.width or env.media.width. baseEnv.container.width =
    // 200, so 50% = 100; adding 10vw (40px) gives 140px.
    const r = buildResolver('calc(10vw + 50%)')!;
    expect(r(baseEnv)).toBe(140);
  });
});

describe('dynamic math fn resolver;min / max / clamp', () => {
  it('resolves max() with viewport + static', () => {
    const r = buildResolver('max(10vw, 50px)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, width: 1000 } })).toBe(100);
    expect(r({ ...baseEnv, media: { ...baseEnv.media, width: 200 } })).toBe(50);
  });

  it('resolves clamp() with three resolvable arms', () => {
    const r = buildResolver('clamp(10px, 10vw, 100px)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, width: 300 } })).toBe(30);
    expect(r({ ...baseEnv, media: { ...baseEnv.media, width: 50 } })).toBe(10);
    expect(r({ ...baseEnv, media: { ...baseEnv.media, width: 2000 } })).toBe(100);
  });

  it('clamp() rejects malformed arity', () => {
    expect(buildResolver('clamp(10px, 50px)')).toBeNull();
    expect(buildResolver('clamp(10px, 50px, 100px, 150px)')).toBeNull();
  });

  it('min/max with viewport units', () => {
    const r = buildResolver('min(50vw, 150px)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, width: 200 } })).toBe(100);
    expect(r({ ...baseEnv, media: { ...baseEnv.media, width: 400 } })).toBe(150);
  });

  it('min/max % operands convert to px against the container width', () => {
    // On native, % converts to px before unifyUnits runs, so the typed
    // unit reduces to px. baseEnv.container.width = 200; 10% = 20px;
    // min(30, 20) = 20.
    const r = buildResolver('min(10vw, 10%)')!;
    expect(r(baseEnv)).toBe(20);
  });
});

describe('light-dark with dynamic branches', () => {
  it('resolves a dynamic branch for the active color scheme', () => {
    const r = buildResolver('light-dark(10vw, 20vw)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(40);
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(80);
  });

  it('keeps literal strings working unchanged', () => {
    const r = buildResolver('light-dark(red, blue)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe('red');
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('blue');
  });

  it('substitutes embedded light-dark inside compound values (box-shadow)', () => {
    // `box-shadow: 0 4px 8px light-dark(...)`;the call is embedded
    // inside a multi-token value so the top-level dispatch in
    // buildResolver can't catch it. The compound resolver substitutes
    // each call in place so the assembled string reaches RN with a
    // concrete color.
    const r = buildResolver(
      '0 4px 8px light-dark(rgba(14, 14, 16, 0.18), rgba(245, 243, 238, 0.08))'
    )!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      '0 4px 8px rgba(14, 14, 16, 0.18)'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      '0 4px 8px rgba(245, 243, 238, 0.08)'
    );
  });

  it('substitutes multiple embedded light-dark calls (multi-stop box-shadow)', () => {
    const r = buildResolver(
      '0 1px 1px light-dark(red, blue), 0 16px 28px light-dark(green, white)'
    )!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      '0 1px 1px red, 0 16px 28px green'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      '0 1px 1px blue, 0 16px 28px white'
    );
  });

  it('rejects identifier substrings ending in light-dark', () => {
    // `mylight-dark(...)` looks like a function call but isn't;the
    // boundary check (preceding char must be space / comma / paren /
    // slash / start-of-string) keeps it out.
    expect(buildResolver('1px solid mylight-dark(red, blue)')).toBeNull();
  });

  // ── CSS Color Module Level 5 spec compliance ──

  it('rejects light-dark with zero args (spec requires exactly two)', () => {
    expect(buildResolver('light-dark()')).toBeNull();
  });

  it('rejects light-dark with one arg', () => {
    expect(buildResolver('light-dark(red)')).toBeNull();
  });

  it('rejects light-dark with three or more args', () => {
    // Spec: light-dark( <color>, <color> );exactly two arguments.
    // Earlier behavior silently folded extras into the dark branch.
    expect(buildResolver('light-dark(red, blue, green)')).toBeNull();
    expect(buildResolver('light-dark(red, blue, green, yellow)')).toBeNull();
  });

  it('rejects light-dark with empty branches', () => {
    expect(buildResolver('light-dark(, blue)')).toBeNull();
    expect(buildResolver('light-dark(red, )')).toBeNull();
    expect(buildResolver('light-dark(,)')).toBeNull();
  });

  it('handles colors with internal commas (rgb / rgba) inside branches', () => {
    // The arg-comma vs. function-comma distinction relies on top-level
    // comma counting (parens nested inside an arg increment depth).
    const r = buildResolver('light-dark(rgb(255, 0, 0), rgb(0, 0, 255))')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      'rgb(255, 0, 0)'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      'rgb(0, 0, 255)'
    );
  });

  it('handles recursive light-dark (nested call inside a branch)', () => {
    // Per spec, light-dark args are <color>, which can itself contain
    // a light-dark call. Outer + inner both honor the active scheme,
    // and since both pick the same branch on a given scheme, the
    // result resolves to the leaf literal.
    const r = buildResolver('light-dark(light-dark(red, blue), green)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe('red');
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('green');
  });

  it('substitutes light-dark embedded inside another function (gradient)', () => {
    const r = buildResolver(
      'linear-gradient(45deg, light-dark(red, blue), light-dark(green, yellow))'
    )!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      'linear-gradient(45deg, red, green)'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      'linear-gradient(45deg, blue, yellow)'
    );
  });

  it('resolves light-dark inside calc() to its branch numeric', () => {
    // Spec: light-dark args can be any computed-value-compatible
    // expression. Inside calc, our math evaluator delegates the
    // light-dark token to buildResolver, parses the literal length
    // result back to numeric, and continues arithmetic.
    const r = buildResolver('calc(light-dark(10px, 20px) + 5px)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(15);
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(25);
  });

  it('handles whitespace variations between args', () => {
    expect(
      buildResolver('light-dark(red,blue)')!({
        ...baseEnv,
        media: { ...baseEnv.media, colorScheme: 'light' },
      })
    ).toBe('red');
    expect(
      buildResolver('light-dark(red ,  blue)')!({
        ...baseEnv,
        media: { ...baseEnv.media, colorScheme: 'dark' },
      })
    ).toBe('blue');
  });
});

// ──────────────────────────────────────────────────────────────────────
// CSS Color Module Level 5 §7;`light-dark()` spec compliance.
// Drafts source: https://drafts.csswg.org/css-color-5/#light-dark
//
// Verbatim grammar from the spec:
//   light-dark() = <light-dark-color> | <light-dark-image>
//   <light-dark-color> = light-dark(<color>, <color>)
//   <light-dark-image> = light-dark( [ <image> | none ] , [ <image> | none ] )
//
// Spec quotes that drove these tests:
// - "Attempting to use one image and one color will result in a parse-time
//   error."
// - "computes to the computed value of the first color, if the used color
//   scheme is light or unknown, or to the computed value of the second
//   color, if the used color scheme is dark."
// - For images: "The none keyword produces a fully transparent image with
//   no natural size. It is equivalent to a single-stop gradient whose stop
//   color is transparent: linear-gradient(transparent)."
// ──────────────────────────────────────────────────────────────────────

describe('light-dark() spec compliance (CSS Color Module Level 5 §7)', () => {
  // Form: `<light-dark-color> = light-dark(<color>, <color>)`.

  it('color form: both branches are colors, returns first when light, second when dark', () => {
    const r = buildResolver('light-dark(red, blue)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe('red');
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('blue');
  });

  // Form: `<light-dark-image> = light-dark([<image>|none],[<image>|none])`.

  it('image form: url() in both branches resolves per scheme', () => {
    const r = buildResolver('light-dark(url("a.png"), url("b.png"))')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      'url("a.png")'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      'url("b.png")'
    );
  });

  it('image form: gradient functions in both branches resolve per scheme', () => {
    const r = buildResolver(
      'light-dark(linear-gradient(red, white), linear-gradient(black, blue))'
    )!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      'linear-gradient(red, white)'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      'linear-gradient(black, blue)'
    );
  });

  it('image form: `none` keyword in dark branch (transparent image fallback)', () => {
    const r = buildResolver('light-dark(url("a.png"), none)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      'url("a.png")'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('none');
  });

  it('image form: both branches `none` is allowed', () => {
    const r = buildResolver('light-dark(none, none)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe('none');
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('none');
  });

  // Mixed-form rejection; parse-time error per spec ("Attempting to use one
  // image and one color will result in a parse-time error.").

  it('rejects mixed form: image in light branch, color in dark branch', () => {
    expect(buildResolver('light-dark(url("a.png"), red)')).toBeNull();
    expect(buildResolver('light-dark(linear-gradient(red, blue), black)')).toBeNull();
  });

  it('rejects mixed form: color in light branch, image in dark branch', () => {
    expect(buildResolver('light-dark(red, url("a.png"))')).toBeNull();
    expect(buildResolver('light-dark(black, linear-gradient(red, blue))')).toBeNull();
  });

  it('rejects mixed form: `none` (image keyword) paired with a color', () => {
    // `none` is image-form syntax; pairing with a color is mixed.
    expect(buildResolver('light-dark(none, red)')).toBeNull();
    expect(buildResolver('light-dark(red, none)')).toBeNull();
  });

  // Used color scheme determination.

  it('used color scheme `light` selects the first branch', () => {
    const r = buildResolver('light-dark(red, blue)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe('red');
  });

  it('used color scheme `dark` selects the second branch', () => {
    const r = buildResolver('light-dark(red, blue)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('blue');
  });

  it('used color scheme `unknown` selects the first branch (per spec: "light or unknown")', () => {
    // Spec: "if the used color scheme is light or unknown" → first arg.
    // We model "unknown" as any non-`dark` value: undefined, null, or
    // anything else from a misconfigured Appearance API.
    const r = buildResolver('light-dark(red, blue)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: undefined as any } })).toBe(
      'red'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: null as any } })).toBe('red');
  });

  // Grammar: exactly two comma-separated branches.

  it('grammar: rejects zero arguments', () => {
    expect(buildResolver('light-dark()')).toBeNull();
  });

  it('grammar: rejects one argument', () => {
    expect(buildResolver('light-dark(red)')).toBeNull();
  });

  it('grammar: rejects three or more arguments', () => {
    expect(buildResolver('light-dark(red, blue, green)')).toBeNull();
    expect(buildResolver('light-dark(red, blue, green, yellow)')).toBeNull();
  });

  it('grammar: rejects empty branches', () => {
    expect(buildResolver('light-dark(, blue)')).toBeNull();
    expect(buildResolver('light-dark(red, )')).toBeNull();
    expect(buildResolver('light-dark(,)')).toBeNull();
  });

  // Allowed branch values: any <color>.

  it('accepts named colors in branches', () => {
    expect(
      buildResolver('light-dark(red, blue)')!({
        ...baseEnv,
        media: { ...baseEnv.media, colorScheme: 'light' },
      })
    ).toBe('red');
  });

  it('accepts hex colors in branches', () => {
    expect(
      buildResolver('light-dark(#fff, #000)')!({
        ...baseEnv,
        media: { ...baseEnv.media, colorScheme: 'light' },
      })
    ).toBe('#fff');
  });

  it('accepts rgb / rgba (with internal commas) in branches', () => {
    const r = buildResolver('light-dark(rgba(255, 0, 0, 0.5), rgb(0, 0, 255))')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      'rgba(255, 0, 0, 0.5)'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      'rgb(0, 0, 255)'
    );
  });

  // Composition / nesting (`<color>` may itself contain nested functions).

  it('accepts nested light-dark in a branch (recursive)', () => {
    // Spec implication: <color> in a branch can itself be a light-dark()
    // call, since light-dark() resolves to a <color>.
    const r = buildResolver('light-dark(light-dark(red, orange), blue)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe('red');
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe('blue');
  });

  it('substitutes embedded light-dark inside a compound value (box-shadow)', () => {
    const r = buildResolver(
      '0 4px 8px light-dark(rgba(14, 14, 16, 0.18), rgba(245, 243, 238, 0.08))'
    )!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      '0 4px 8px rgba(14, 14, 16, 0.18)'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      '0 4px 8px rgba(245, 243, 238, 0.08)'
    );
  });

  it('substitutes multiple embedded light-dark calls (multi-stop box-shadow)', () => {
    const r = buildResolver(
      '0 1px 1px light-dark(red, blue), 0 16px 28px light-dark(green, white)'
    )!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      '0 1px 1px red, 0 16px 28px green'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      '0 1px 1px blue, 0 16px 28px white'
    );
  });

  it('substitutes light-dark embedded inside another function (gradient)', () => {
    const r = buildResolver(
      'linear-gradient(45deg, light-dark(red, blue), light-dark(green, yellow))'
    )!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(
      'linear-gradient(45deg, red, green)'
    );
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(
      'linear-gradient(45deg, blue, yellow)'
    );
  });

  it('resolves light-dark inside calc() to its branch numeric', () => {
    const r = buildResolver('calc(light-dark(10px, 20px) + 5px)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(15);
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'dark' } })).toBe(25);
  });

  // Identifier-boundary rejection (substring `mylight-dark` must not parse).

  it('rejects identifier substrings ending in light-dark (no boundary before paren)', () => {
    expect(buildResolver('1px solid mylight-dark(red, blue)')).toBeNull();
  });

  it('rejects mixed image + color forms', () => {
    expect(buildResolver('light-dark(red, linear-gradient(black, white))')).toBeNull();
  });
});

describe('env() with resolvable fallback', () => {
  it('returns the resolved dynamic fallback when name is unknown', () => {
    const r = buildResolver('env(titlebar-area-x, 10vw)')!;
    expect(r(baseEnv)).toBe(40);
  });

  it('static fallback path still works for unknown names', () => {
    const r = buildResolver('env(titlebar-area-x, 12px)')!;
    expect(r(baseEnv)).toBe(12);
  });

  it('safe-area-inset-* names ignore the fallback when env supplies a value', () => {
    const r = buildResolver('env(safe-area-inset-top, 10vw)')!;
    expect(r({ ...baseEnv, insets: { top: 47, right: 0, bottom: 0, left: 0 } })).toBe(47);
  });
});

describe('cross-feature integrations', () => {
  it('calc(env() + viewport);the showcase Header pattern', () => {
    const r = buildResolver('calc(env(safe-area-inset-top) + 10vw)')!;
    const env = { ...baseEnv, insets: { top: 47, right: 0, bottom: 0, left: 0 } };
    expect(r(env)).toBe(87);
  });

  it('calc(viewport + env fallback)', () => {
    const r = buildResolver('calc(10vw + env(titlebar-area-x, 16px))')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, width: 500 } })).toBe(66);
  });

  it('clamp(static, viewport, static)', () => {
    const r = buildResolver('clamp(100px, 50vw, 300px)')!;
    const env = (w: number) => ({ ...baseEnv, media: { ...baseEnv.media, width: w } });
    expect(r(env(400))).toBe(200); // 50vw of 400 = 200
    expect(r(env(100))).toBe(100); // clamped low
    expect(r(env(800))).toBe(300); // clamped high
  });

  it('leaves a placeholder glued to other text unresolved', () => {
    expect(buildResolver('47\0sc:space.xl:55')).toBeNull();
  });

  it('full-value single sentinel still uses themeResolver (preserves native return type)', () => {
    const r = buildResolver('\0sc:space.xl:55')!;
    // themeResolver returns the value directly, not a string
    expect(r({ ...baseEnv, theme: { space: { xl: 55 } } })).toBe(55);
    // typeof check confirms native type preservation
    const v = r({ ...baseEnv, theme: { space: { xl: 55 } } });
    expect(typeof v).toBe('number');
  });

  describe('color functions with dynamic channel arms', () => {
    const atIndex = (siblingIndex: number) => ({ ...baseEnv, siblingIndex });

    it('oklch with a sibling-index() channel resolves to hex via static converter', () => {
      const r = buildResolver('oklch(0.5 0.1 calc(sibling-index() * 55))')!;
      const result = r(atIndex(2));
      expect(typeof result).toBe('string');
      expect(result).toMatch(/^#[0-9a-f]{6,8}$/);
      // A different index yields a different hex
      expect(r(atIndex(5))).not.toBe(result);
    });

    it('oklab with all dynamic channels', () => {
      const r = buildResolver(
        'oklab(calc(sibling-index() * 0.1) calc(sibling-index() * 0.05) calc(sibling-index() * -0.05))'
      )!;
      expect(r(atIndex(2))).toMatch(/^#[0-9a-f]{6,8}$/);
    });

    it('lch with dynamic chroma + hue', () => {
      const r = buildResolver('lch(50% calc(sibling-index() * 10) calc(sibling-index() * 80))')!;
      expect(r(atIndex(3))).toMatch(/^#[0-9a-f]{6,8}$/);
    });

    it('lab with mixed dynamic + literal channels', () => {
      const r = buildResolver('lab(calc(sibling-index() * 10) 25 -25)')!;
      expect(r(atIndex(7))).toMatch(/^#[0-9a-f]{6,8}$/);
    });

    it('color-mix with a sibling-index() weight resolves to hex', () => {
      const r = buildResolver('color-mix(in srgb, red calc(sibling-index() * 20%), blue)')!;
      expect(r(atIndex(2))).toMatch(/^#[0-9a-f]{6,8}$/);
    });

    it('static-only color fns are NOT routed through the runtime path', () => {
      // With no segments to substitute, colorFnResolver bails; the static
      // fold in transformDecl handles this case.
      expect(buildResolver('oklch(0.5 0.1 200)')).toBeNull();
    });

    it('oklab with min() and max() in the a/b channels', () => {
      const r = buildResolver('oklab(0.5 min(0.1, calc(sibling-index() * 0.05)) max(0, -0.05))')!;
      expect(r(atIndex(2))).toMatch(/^#[0-9a-f]{6,8}$/);
    });

    it('lch with clamp() bounding the chroma channel', () => {
      const r = buildResolver('lch(60% clamp(0, calc(sibling-index() * 50), 100) 200)')!;
      expect(r(atIndex(1))).toMatch(/^#[0-9a-f]{6,8}$/);
    });

    it('color-mix with a calc() percentage on the first color', () => {
      const r = buildResolver('color-mix(in srgb, red calc(100% - sibling-index() * 10%), white)')!;
      expect(r(atIndex(3))).toMatch(/^#[0-9a-f]{6,8}$/);
    });
  });

  it('light-dark with calc inner is not supported (calc returns numeric, light-dark expects string output)', () => {
    // light-dark inner is treated as a value; calc inside is a viable arm
    // because buildResolver-> mathFnResolver returns a number. The dispatch
    // works because calcResolverFromFn yields numericToCss output which
    // is a number for px-units, valid for color-position contexts only if
    // RN accepts it. This test asserts no crash and a real number returns
    // for the chosen branch.
    const r = buildResolver('light-dark(calc(10vw + 5px), 999)')!;
    expect(r({ ...baseEnv, media: { ...baseEnv.media, colorScheme: 'light' } })).toBe(45);
  });
});

describe('math functions spec compliance (CSS Values Level 4 §10)', () => {
  // Spec source: https://drafts.csswg.org/css-values-4/#math
  // The polyfill scope covers calc / min / max / clamp over <length>,
  // <percentage>, and <number>. Other math functions (round, mod, rem,
  // sin, cos, etc.) and other dimension types (<angle>, <time>,
  // <frequency>, <resolution>, <flex>) are out of scope and assumed
  // invalid (resolver returns null, declaration is dropped).

  describe('§10.1 calc()', () => {
    // Spec: "The calc() function ... allows basic arithmetic to be
    // performed on numerical values, using addition (+), subtraction (-),
    // multiplication (*), division (/), and parentheses."

    it('addition: calc(10px + 5px) = 15px', () => {
      const r = buildResolver('calc(10px + 5px)')!;
      expect(r(baseEnv)).toBe(15);
    });

    it('subtraction: calc(10px - 3px) = 7px', () => {
      const r = buildResolver('calc(10px - 3px)')!;
      expect(r(baseEnv)).toBe(7);
    });

    it('multiplication (length × number): calc(2 * 5px) = 10px', () => {
      const r = buildResolver('calc(2 * 5px)')!;
      expect(r(baseEnv)).toBe(10);
    });

    it('division (length / number): calc(20px / 4) = 5px', () => {
      const r = buildResolver('calc(20px / 4)')!;
      expect(r(baseEnv)).toBe(5);
    });

    // Spec: "standard operator precedence rules (* and / bind tighter than
    // + and -, and operators are otherwise evaluated left-to-right)."
    it('precedence: calc(2 + 3 * 4) = 14', () => {
      const r = buildResolver('calc(2 + 3 * 4)')!;
      // calc resolves to a number; numericToCss returns it as a number.
      expect(r(baseEnv)).toBe(14);
    });

    it('left-to-right within +/-: calc(20 - 5 - 3) = 12', () => {
      const r = buildResolver('calc(20 - 5 - 3)')!;
      expect(r(baseEnv)).toBe(12);
    });

    it('left-to-right within * and /: calc(20 / 4 / 5) = 1', () => {
      const r = buildResolver('calc(20 / 4 / 5)')!;
      expect(r(baseEnv)).toBe(1);
    });

    // Spec: "Parentheses can be used to manipulate precedence: calc((2 +
    // 3) * 4) is instead equal to 20."
    it('parenthesized grouping: calc((2 + 3) * 4) = 20', () => {
      const r = buildResolver('calc((2 + 3) * 4)')!;
      expect(r(baseEnv)).toBe(20);
    });

    it('parenthesized grouping with mixed units: calc((10px + 5px) * 2) = 30px', () => {
      const r = buildResolver('calc((10px + 5px) * 2)')!;
      expect(r(baseEnv)).toBe(30);
    });

    it('parenthesized grouping in divisor: calc(2 / (3 + 1)) = 0.5', () => {
      const r = buildResolver('calc(2 / (3 + 1))')!;
      expect(r(baseEnv)).toBe(0.5);
    });

    // Spec: "Parentheses and nesting additional calc() functions are
    // equivalent; the preceding expression could equivalently have been
    // written as calc(calc(2 + 3) * 4)."
    it('nested calc() equivalent to parens: calc(calc(2 + 3) * 4) = 20', () => {
      const r = buildResolver('calc(calc(2 + 3) * 4)')!;
      expect(r(baseEnv)).toBe(20);
    });

    // Spec §10.8: "whitespace is required on both sides of the + and -
    // operators."
    it('rejects calc(10px+5px);whitespace required around + and -', () => {
      // CSS tokenizer reads `10px-5px` as two adjacent dimensions
      // (`10px` and `-5px`), not as subtraction. Same logic for `+`.
      // Without surrounding whitespace, the polyfill must reject.
      expect(buildResolver('calc(10px+5px)')).toBeNull();
      expect(buildResolver('calc(10px-5px)')).toBeNull();
    });

    // Spec §10.8: "The * and / operators can be used without white space
    // around them."
    it('accepts * and / flush against operands: calc(2*5px) = 10px', () => {
      const r = buildResolver('calc(2*5px)')!;
      expect(r(baseEnv)).toBe(10);
      const r2 = buildResolver('calc(20px/4)')!;
      expect(r2(baseEnv)).toBe(5);
    });

    it('rejects calc with no calculation: calc()', () => {
      expect(buildResolver('calc()')).toBeNull();
    });

    // Spec §10.1: "A calc() function contains a single calculation"
    it('rejects calc() with multiple comma-separated arguments', () => {
      expect(buildResolver('calc(100px, 50px)')).toBeNull();
    });

    it('rejects malformed calc with trailing operator: calc(10px +)', () => {
      expect(buildResolver('calc(10px +)')).toBeNull();
    });
  });

  describe('§10.2 min(), max(), clamp()', () => {
    // Spec: "The min() or max() functions contain one or more
    // comma-separated calculations, and represent the smallest (most
    // negative) or largest (most positive) of them, respectively."

    it('min returns the smallest operand: min(10px, 20px, 5px) = 5px', () => {
      const r = buildResolver('min(10px, 20px, 5px)')!;
      expect(r(baseEnv)).toBe(5);
    });

    it('max returns the largest operand: max(10px, 20px, 5px) = 20px', () => {
      const r = buildResolver('max(10px, 20px, 5px)')!;
      expect(r(baseEnv)).toBe(20);
    });

    it('min with a single argument acts as identity: min(10px) = 10px', () => {
      const r = buildResolver('min(10px)')!;
      expect(r(baseEnv)).toBe(10);
    });

    it('max with a single argument acts as identity: max(10px) = 10px', () => {
      const r = buildResolver('max(10px)')!;
      expect(r(baseEnv)).toBe(10);
    });

    // Spec: "the argument calculations can resolve to any <number>,
    // <dimension>, or <percentage>, but must have a consistent type or
    // else the function is invalid"
    it('mixes px with em now that em resolves against cascade.fontSize', () => {
      // em is a font-relative length (CSS Values 4 §6.1.1); same
      // "length" type as px, so min() / max() accept the mix once
      // the cascade is plumbed.
      const env: ResolveEnv = { ...baseEnv, fontSize: 12 };
      // min(10px, 5em) = min(10, 60) = 10
      expect(buildResolver('min(10px, 5em)')!(env)).toBe(10);
      // max(10px, 5em) = max(10, 60) = 60
      expect(buildResolver('max(10px, 5em)')!(env)).toBe(60);
    });

    it('rejects empty min(): min()', () => {
      expect(buildResolver('min()')).toBeNull();
    });

    it('rejects empty max(): max()', () => {
      expect(buildResolver('max()')).toBeNull();
    });

    // Spec: "The clamp() function takes three calculations;a minimum
    // value, a central value, and a maximum value;and represents its
    // central calculation, clamped according to its min and max
    // calculations"
    it('clamp returns VAL when in range: clamp(5px, 10px, 20px) = 10px', () => {
      const r = buildResolver('clamp(5px, 10px, 20px)')!;
      expect(r(baseEnv)).toBe(10);
    });

    it('clamp returns MIN when VAL is below MIN: clamp(10px, 5px, 20px) = 10px', () => {
      const r = buildResolver('clamp(10px, 5px, 20px)')!;
      expect(r(baseEnv)).toBe(10);
    });

    it('clamp returns MAX when VAL is above MAX: clamp(10px, 30px, 20px) = 20px', () => {
      const r = buildResolver('clamp(10px, 30px, 20px)')!;
      expect(r(baseEnv)).toBe(20);
    });

    // Spec: "given clamp(MIN, VAL, MAX), it represents exactly the same
    // value as max(MIN, min(VAL, MAX))"
    it('clamp matches max(MIN, min(VAL, MAX)): clamp(0, 10, 20) = 10', () => {
      const r = buildResolver('clamp(0px, 10px, 20px)')!;
      expect(r(baseEnv)).toBe(10);
    });

    // Spec: "matching CSS conventions elsewhere, has its minimum value
    // 'win' over its maximum value if the two are in the 'wrong order'.
    // That is, clamp(100px, ..., 50px) will resolve to 100px"
    it('MIN wins over MAX when out of order: clamp(100px, 200px, 50px) = 100px', () => {
      const r = buildResolver('clamp(100px, 200px, 50px)')!;
      expect(r(baseEnv)).toBe(100);
    });

    it('MIN wins when MIN >= MAX even with VAL between: clamp(100px, 75px, 50px) = 100px', () => {
      const r = buildResolver('clamp(100px, 75px, 50px)')!;
      expect(r(baseEnv)).toBe(100);
    });

    it('rejects clamp with 0 args', () => {
      expect(buildResolver('clamp()')).toBeNull();
    });

    it('rejects clamp with 1 arg', () => {
      expect(buildResolver('clamp(10px)')).toBeNull();
    });

    it('rejects clamp with 2 args', () => {
      expect(buildResolver('clamp(10px, 50px)')).toBeNull();
    });

    it('rejects clamp with 4+ args', () => {
      expect(buildResolver('clamp(10px, 50px, 100px, 150px)')).toBeNull();
    });

    // Spec: "Either the min or max calculations (or even both) can
    // instead be the keyword none, which indicates the value is not
    // clamped from that side."
    it('clamp(none, VAL, MAX) is equivalent to min(VAL, MAX)', () => {
      const r = buildResolver('clamp(none, 30px, 20px)')!;
      expect(r(baseEnv)).toBe(20);
      const r2 = buildResolver('clamp(none, 5px, 20px)')!;
      expect(r2(baseEnv)).toBe(5);
    });

    it('clamp(MIN, VAL, none) is equivalent to max(MIN, VAL)', () => {
      const r = buildResolver('clamp(10px, 5px, none)')!;
      expect(r(baseEnv)).toBe(10);
      const r2 = buildResolver('clamp(10px, 30px, none)')!;
      expect(r2(baseEnv)).toBe(30);
    });

    it('clamp(none, VAL, none) is equivalent to calc(VAL)', () => {
      const r = buildResolver('clamp(none, 42px, none)')!;
      expect(r(baseEnv)).toBe(42);
    });
  });

  describe('§10.7.1 numeric constants e, pi', () => {
    // Spec: "Both of these keywords are <number>s, and resolve at parse
    // time. ASCII case-insensitive."

    it('pi resolves to the mathematical constant', () => {
      const r = buildResolver('calc(pi * 1)')!;
      const v = r(baseEnv) as number;
      expect(v).toBeCloseTo(Math.PI, 10);
    });

    it('e resolves to the mathematical constant', () => {
      const r = buildResolver('calc(e * 1)')!;
      const v = r(baseEnv) as number;
      expect(v).toBeCloseTo(Math.E, 10);
    });

    it('keywords are ASCII case-insensitive: PI, Pi, pI all resolve', () => {
      const a = buildResolver('calc(PI * 1)')!;
      const b = buildResolver('calc(Pi * 1)')!;
      const c = buildResolver('calc(pI * 1)')!;
      expect(a(baseEnv)).toBeCloseTo(Math.PI, 10);
      expect(b(baseEnv)).toBeCloseTo(Math.PI, 10);
      expect(c(baseEnv)).toBeCloseTo(Math.PI, 10);
    });

    it('combines with arithmetic: calc(pi * 2)', () => {
      const r = buildResolver('calc(pi * 2)')!;
      expect(r(baseEnv) as number).toBeCloseTo(Math.PI * 2, 10);
    });

    // Deviation from spec: bare `e` / `pi` are <number>s, so
    // `calc(pi * 1px)` is the canonical idiom for "π pixels".
    it('multiplied by a length yields a length: calc(pi * 1px)', () => {
      const r = buildResolver('calc(pi * 1px)')!;
      expect(r(baseEnv) as number).toBeCloseTo(Math.PI, 10);
    });
  });

  describe('§10.7.2 degenerate constants infinity, -infinity, NaN', () => {
    // RN's layout engine has no concept of an infinite or NaN dimension;
    // RN clamps unknown numerics to 0 silently. Per AGENTS.md polyfill
    // procedure, we warnOnce + drop the declaration so the developer
    // hears about the attempt instead of debugging a silent layout
    // collapse.

    it('infinity inside calc bails to null and warns', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(buildResolver('calc(infinity * 1px)')).toBeNull();
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[sc\] `infinity`/));
      } finally {
        warn.mockRestore();
      }
    });

    it('-infinity inside calc bails to null and warns', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(buildResolver('calc(-infinity * 1px)')).toBeNull();
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[sc\] `-infinity`/));
      } finally {
        warn.mockRestore();
      }
    });

    it('NaN inside calc bails to null and warns', () => {
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(buildResolver('calc(NaN * 1px)')).toBeNull();
        expect(warn).toHaveBeenCalledWith(expect.stringMatching(/^\[sc\] `NaN`/));
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe('§10.9 type checking', () => {
    // Spec: '"unitless 0" <length>s aren\'t supported in math functions.
    // That is, width: calc(0 + 5px); is invalid, because it\'s trying to
    // add a <number> to a <length>'.
    it('rejects <number> + <length> at top level: calc(0 + 5px)', () => {
      expect(buildResolver('calc(0 + 5px)')).toBeNull();
    });

    // Spec §10.9: "At a + or - sub-expression, attempt to add the types of
    // the left and right arguments. If this returns failure, the entire
    // calculation's type is failure." sibling-index() is a <number>, so
    // adding a <length> fails and the declaration yields no value. sibling-index()
    // is a <number> whatever the tree, so the type is known when the resolver would be built.
    it.each([
      'calc(sibling-index() + 5px)',
      'calc(5px - sibling-index())',
      'calc(calc(sibling-index() * 2) + 5px)',
      'calc(min(sibling-index(), 4) - 5px)',
    ])('builds no resolver for a <number> added to a <length>: %s', value => {
      expect(buildResolver(value)).toBeNull();
    });

    // "For each of the above, if the type is failure, the math function is invalid."
    // attr() reads a prop, so its type is known only at render. The mismatch drops the
    // declaration then, and says so once in development.
    it.each([
      ['calc(attr(data-n number) + 5px)', '"number" with a "length"'],
      ['calc(5px - attr(data-n number))', '"length" with a "number"'],
      ['min(attr(data-n number), 5px)', '"number" with a "length"'],
      ['calc(attr(data-n number) * attr(data-n number) + 5px)', '"number" with a "length"'],
      ['calc(attr(data-n px) * attr(data-n px))', '"length" with a "length"'],
    ])('drops %s at render with one development warning', (value, combined) => {
      resetWarningsForTest();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const r = buildResolver(value, 'width')!;
        const env = { ...baseEnv, props: { 'data-n': 3 } };
        expect(r(env)).toBeNull();
        expect(r(env)).toBeNull();
        expect(warn.mock.calls.map(call => String(call[0]).split('\n')[0])).toEqual([
          `[sc] a math function combines a ${combined}, which CSS does not allow, so the declaration was ignored. Give every operand the same type.`,
        ]);
      } finally {
        warn.mockRestore();
      }
    });

    it('stays quiet when the attr() prop is missing', () => {
      resetWarningsForTest();
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        expect(buildResolver('calc(attr(data-n number) + 5px)', 'width')!(baseEnv)).toBeNull();
        expect(warn).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });

    it('adds a nested runtime <length> to a <length>: calc(calc(sibling-index() * 2px) + 5px) = 11px', () => {
      const r = buildResolver('calc(calc(sibling-index() * 2px) + 5px)')!;
      expect(r({ ...baseEnv, siblingIndex: 3 })).toBe(11);
    });

    // Spec §10.9: "At a * sub-expression, multiply the types of the left and
    // right arguments." The operand of + is the product, not the token beside
    // the operator, so these add a <length> to a <length> and a <number> to a
    // <number>.
    it.each([
      ['calc(sibling-index() * 4px * 2 + 1px)', 25],
      ['calc(sibling-index() * 10px / 5px + 1)', 7],
    ])('types a + operand by its whole product: %s = %s', (value, expected) => {
      const r = buildResolver(value)!;
      expect(r({ ...baseEnv, siblingIndex: 3 })).toBe(expected);
    });

    // Spec §10.2: "For all three functions, the argument calculations can
    // resolve to any <number>, <dimension>, or <percentage>, but must have a
    // consistent type or else the function is invalid; the result's type will
    // be the consistent type." A <number> and a <length> have no consistent
    // type, so the declaration yields no value.
    it.each([
      'min(sibling-index(), 5px)',
      'max(5px, sibling-index())',
      'clamp(1, sibling-index(), 5px)',
      'clamp(none, sibling-index(), 5px)',
      'min(1, 5px)',
    ])(
      'builds no resolver for a <number> mixed with a <length> in min()/max()/clamp(): %s',
      value => {
        expect(buildResolver(value)).toBeNull();
      }
    );

    it.each([
      ['min(sibling-index(), 4)', 3],
      ['clamp(1, sibling-index(), 5)', 3],
      ['min(10px, 50px)', 10],
      ['clamp(10px, 10vw, 100px)', 40],
    ])('accepts min()/max()/clamp() arguments of consistent type: %s = %d', (value, expected) => {
      const r = buildResolver(value)!;
      expect(r({ ...baseEnv, siblingIndex: 3 })).toBe(expected);
    });

    // Spec §10.9: "At a * sub-expression, multiply the types of the left and
    // right arguments. The sub-expression's type is the returned result."
    it('accepts a runtime <number> times a <length>: calc(sibling-index() * 5px) = 15px', () => {
      const r = buildResolver('calc(sibling-index() * 5px)')!;
      expect(r({ ...baseEnv, siblingIndex: 3 })).toBe(15);
    });

    // "At a * sub-expression, multiply the types of the left and right
    // arguments. The sub-expression's type is the returned result." A
    // <length> times a <length> is «[ "length" → 2 ]», a type no property
    // accepts: "the width property accepts <length> values, so a math
    // function that resolves to a <length>, such as calc(5px + 1em), can be
    // used in width." Deviation: the draft also allows length² as an
    // intermediate (calc(5px * 5px / 1px) is a <length>); the polyfill tracks
    // one unit per operand, so any <length> * <length> is invalid.
    it.each(['calc(5px * 5px)', 'calc(5px * sibling-index() * 5px)'])(
      'rejects a <length> times a <length>: %s',
      value => {
        const r = buildResolver(value);
        expect(r === null ? null : r({ ...baseEnv, siblingIndex: 3 })).toBeNull();
      }
    );

    // "At a / sub-expression, let left type be the result of finding the
    // types of its left argument, and right type be the result of finding
    // the types of its right argument and then inverting it. The
    // sub-expression's type is the result of multiplying the left type and
    // right type." «[ "length" → 1 ]» times the inverse of «[ "length" → 1 ]»
    // is «[ ]», a <number>; a <number> over a <length> is «[ "length" → -1 ]»,
    // which no property accepts; a <length> over a <number> stays a <length>.
    it.each([
      ['calc(10px / 2px)', 5],
      ['calc(10px / 2px * 3px)', 15],
      ['calc(sibling-index() * 10px / 2px)', 15],
      ['calc(10px / 4)', 2.5],
    ])('divides by the divisor type: %s = %d', (value, expected) => {
      const r = buildResolver(value)!;
      expect(r({ ...baseEnv, siblingIndex: 3 })).toBe(expected);
    });

    it.each(['calc(10 / 2px)', 'calc(sibling-index() / 2px)', 'calc(10px / 2px / 2px)'])(
      'rejects a <number> divided by a <length>: %s',
      value => {
        const r = buildResolver(value);
        expect(r === null ? null : r({ ...baseEnv, siblingIndex: 3 })).toBeNull();
      }
    );

    it('accepts 0px + 5px (both <length>): calc(0px + 5px) = 5px', () => {
      const r = buildResolver('calc(0px + 5px)')!;
      expect(r(baseEnv)).toBe(5);
    });

    // Spec: "Algebraic simplifications do not affect the validity of a
    // math function or its resolved type. For example, calc(5px - 5px +
    // 10s) ... [is] invalid due to the attempt to add a length and a
    // time."
    it('rejects mixing <length> and <time>: calc(5px - 5px + 10s)', () => {
      // <time> is not in our polyfill scope; the resolver bails to null.
      expect(buildResolver('calc(5px - 5px + 10s)')).toBeNull();
    });

    // Spec §10.9: "Math functions that resolve to <number> can be used
    // anywhere that only accepts <integer>; the value is rounded to the
    // nearest integer as it resolves." We surface raw numerics; whoever
    // consumes them (transformDecl) handles integer rounding per prop.
    it('<number> result preserves precision: calc(20 / 4)', () => {
      const r = buildResolver('calc(20 / 4)')!;
      expect(r(baseEnv)).toBe(5);
    });
  });

  describe('§10.9.2 IEEE-754 corners (RN deviations)', () => {
    // Spec describes IEEE-754 ∞ and NaN propagation inside the
    // calculation tree, with top-level censoring (∞ → range-clamped, NaN
    // → 0). RN can't represent ∞ in dimensions, so the sensible
    // user-visible outcome is to drop the declaration. We do not warn
    // for division-by-zero / 0/0 because the source code already shows
    // the developer intent (a literal `/ 0`); a runtime warn would only
    // add noise.

    it('division by zero drops the declaration: calc(1 / 0)', () => {
      const r = buildResolver('calc(1 / 0)')!;
      expect(r(baseEnv)).toBeNull();
    });

    it('0 / 0 drops the declaration: calc(0 / 0)', () => {
      const r = buildResolver('calc(0 / 0)')!;
      expect(r(baseEnv)).toBeNull();
    });
  });

  describe('§10.9.1 percentage-bearing context (Native fallback)', () => {
    // Spec: "in top: calc(25% + 50px), the <percentage> is resolved as
    // normal for top, as if top: 25% were specified". RN can't compute
    // percentages against the containing block at layout time when the
    // expression involves mixed units, so the polyfill resolves % against
    // the nearest registered container, falling back to the viewport.
    // This is a documented native deviation: web takes the spec path
    // (% resolved against the actual containing block at paint time).

    it('static-mixed-unit calc resolves % against the container: calc(50% + 5px)', () => {
      // 50% of container width 200 = 100; +5 = 105.
      const r = buildResolver('calc(50% + 5px)')!;
      expect(r(baseEnv)).toBe(105);
    });

    it('falls back to viewport when no container is registered', () => {
      // 50% of viewport width 400 = 200; -10 = 190.
      const r = buildResolver('calc(50% - 10px)')!;
      expect(r({ ...baseEnv, container: null })).toBe(190);
    });

    it('drops the declaration when neither container nor viewport are available', () => {
      const r = buildResolver('calc(33% - 5px)')!;
      expect(
        r({
          ...baseEnv,
          container: null,
          media: { ...baseEnv.media, width: 0 },
        })
      ).toBeNull();
    });
  });
});

describe('env() spec compliance (CSS Environment Variables Level 1 §3)', () => {
  // Spec source: https://drafts.csswg.org/css-env-1/
  // Grammar: env() = env( <custom-ident> <integer [0,∞]>*, <declaration-value>? )
  // Polyfill scope on RN: safe-area-inset-{top,right,bottom,left} from
  // `react-native-safe-area-context` (`useSafeAreaInsets` under
  // SafeAreaProvider). Other UA-defined names (safe-area-max-inset-*,
  // viewport-segment-*, preferred-text-scale) and any user-defined
  // (`--*`) names fall through to the fallback per §3 substitution
  // step 2; without a fallback the property drops per step 3.

  describe('§3 substitution algorithm', () => {
    // Spec: "If the name provided by the first argument of the env()
    // function is a recognized environment variable name ... replace
    // the env() function by the value of the named environment variable."
    it('safe-area-inset-top resolves against env.insets.top', () => {
      const r = buildResolver('env(safe-area-inset-top)')!;
      expect(r(baseEnv)).toBe(44);
      expect(r({ ...baseEnv, insets: { top: 60, right: 0, bottom: 0, left: 0 } })).toBe(60);
    });

    it('safe-area-inset-right / -bottom / -left also resolve', () => {
      const right = buildResolver('env(safe-area-inset-right)')!;
      const bottom = buildResolver('env(safe-area-inset-bottom)')!;
      const left = buildResolver('env(safe-area-inset-left)')!;
      const insets = { top: 1, right: 2, bottom: 3, left: 4 };
      expect(right({ ...baseEnv, insets })).toBe(2);
      expect(bottom({ ...baseEnv, insets })).toBe(3);
      expect(left({ ...baseEnv, insets })).toBe(4);
    });

    // Spec: "if the env() function has a fallback value as its second
    // argument, replace the env() function by the fallback value."
    it('unrecognized name with fallback returns the fallback', () => {
      const r = buildResolver('env(unknown-name, 5px)')!;
      expect(r(baseEnv)).toBe(5);
    });

    // Spec: "Otherwise, the property or descriptor containing the env()
    // function is invalid at computed-value time."
    it('unrecognized name without fallback drops the declaration', () => {
      const r = buildResolver('env(unknown-name)')!;
      expect(r(baseEnv)).toBeNull();
    });

    // Spec: "If there are any env() references in the fallback,
    // substitute them as well."
    it('recursive fallback substitutes nested env() calls', () => {
      const r = buildResolver('env(unknown-name, env(safe-area-inset-top))')!;
      expect(r(baseEnv)).toBe(44);
    });

    it('recursive fallback also drops when nested env is unresolvable', () => {
      const r = buildResolver('env(unknown-name, env(another-unknown))')!;
      expect(r(baseEnv)).toBeNull();
    });

    // Recognised names ignore their fallback per spec;substitution is
    // by the variable's value, not the fallback.
    it('recognized name ignores fallback', () => {
      const r = buildResolver('env(safe-area-inset-top, 999px)')!;
      expect(r(baseEnv)).toBe(44);
    });
  });

  describe('§3 fallback grammar', () => {
    // Spec: "The syntax of the fallback, like that of custom properties,
    // allows commas. For example, env(foo, red, blue) defines a fallback
    // of red, blue; that is, anything between the first comma and the
    // end of the function is considered a fallback value."
    it('multi-comma fallback preserves the entire post-first-comma slice', () => {
      const r = buildResolver('env(unknown-name, red, blue)')!;
      expect(r(baseEnv)).toBe('red, blue');
    });

    // Spec: "Like var(), a bare comma can be used with nothing
    // following it, indicating that the second <declaration-value> was
    // passed, just as an empty sequence." Empty value at computed time
    // makes the declaration invalid → drop.
    it('bare-comma empty fallback drops the declaration', () => {
      const r = buildResolver('env(unknown-name,)')!;
      expect(r(baseEnv)).toBeNull();
    });

    it('whitespace-only fallback drops the declaration', () => {
      const r = buildResolver('env(unknown-name,   )')!;
      expect(r(baseEnv)).toBeNull();
    });
  });

  describe('§3 indexed names + dimension matching', () => {
    // Spec grammar: "env() = env( <custom-ident> <integer [0,∞]>*, ...)".
    // Indices follow the name; dimension count must match. Polyfill
    // scope: 0-dim safe-area-inset-*;extra indices make the variable
    // unmatched, falling through to the fallback (or drop).
    it('extra index on a 0-dim variable falls through to fallback', () => {
      const r = buildResolver('env(safe-area-inset-top 0, 5px)')!;
      expect(r(baseEnv)).toBe(5);
    });

    it('extra index on a 0-dim variable without fallback drops', () => {
      const r = buildResolver('env(safe-area-inset-top 0)')!;
      expect(r(baseEnv)).toBeNull();
    });

    // viewport-segment-* are 2-dim per spec but unsupported on RN
    // (no folding-display API); always falls through.
    it('viewport-segment with two indices falls through to fallback', () => {
      const r = buildResolver('env(viewport-segment-width 0 0, 300px)')!;
      expect(r(baseEnv)).toBe(300);
    });
  });

  describe('§3 user-defined variables (custom properties)', () => {
    // Custom env vars are user-defined `--name`. The polyfill has no
    // user-var registry, so all `--*` names always fall through.
    it('custom property with fallback returns the fallback', () => {
      const r = buildResolver('env(--my-token, 12px)')!;
      expect(r(baseEnv)).toBe(12);
    });

    it('custom property without fallback drops', () => {
      const r = buildResolver('env(--my-token)')!;
      expect(r(baseEnv)).toBeNull();
    });
  });

  it('unknown UA name + px fallback substitutes the fallback', () => {
    expect(buildResolver('env(keyboard-height, 20px)')!(baseEnv)).toBe(20);
  });
});

describe('container units spec compliance (CSS Conditional 5 §7)', () => {
  // Spec source: https://www.w3.org/TR/css-conditional-5/#container-lengths
  // Polyfill scope: cqw, cqh, cqi, cqb, cqmin, cqmax. RN runs in
  // `horizontal-tb` writing-mode (Yoga's only supported mode), so
  // inline = horizontal and block = vertical.

  // Spec table:
  //   cqw   1% of a query container's width
  //   cqh   1% of a query container's height
  //   cqi   1% of a query container's inline size
  //   cqb   1% of a query container's block size
  //   cqmin smaller of cqi or cqb
  //   cqmax larger of cqi or cqb

  describe('§7 unit resolution against the registered container', () => {
    // Container is 200×100 in baseEnv; viewport is 400×800.
    it('cqw resolves to 1% of container width', () => {
      const r = buildResolver('50cqw')!;
      expect(r(baseEnv)).toBe(100);
    });

    it('cqh resolves to 1% of container height', () => {
      const r = buildResolver('50cqh')!;
      expect(r(baseEnv)).toBe(50);
    });

    it('cqi (inline axis) resolves to width in horizontal-tb', () => {
      const r = buildResolver('50cqi')!;
      expect(r(baseEnv)).toBe(100);
    });

    it('cqb (block axis) resolves to height in horizontal-tb', () => {
      const r = buildResolver('50cqb')!;
      expect(r(baseEnv)).toBe(50);
    });

    // Spec §7: "cqmin and cqmax units represent the larger or smaller
    // of the cqi and cqb units"
    it('cqmin resolves to the smaller of cqi or cqb', () => {
      const r = buildResolver('100cqmin')!;
      // cqi = 200, cqb = 100 → min = 100
      expect(r(baseEnv)).toBe(100);
    });

    it('cqmax resolves to the larger of cqi or cqb', () => {
      const r = buildResolver('100cqmax')!;
      // cqi = 200, cqb = 100 → max = 200
      expect(r(baseEnv)).toBe(200);
    });
  });

  describe('§7 no-container fallback', () => {
    // Spec: "If no eligible query container is available, then use the
    // small viewport size for that axis." On RN we treat env.media as
    // both the layout and small viewport (no chrome surface to differ).
    it('cqw with no container uses the viewport width (small viewport)', () => {
      const r = buildResolver('50cqw')!;
      expect(r({ ...baseEnv, container: null })).toBe(200); // 50% × 400
    });

    it('cqh with no container uses the viewport height', () => {
      const r = buildResolver('25cqh')!;
      expect(r({ ...baseEnv, container: null })).toBe(200); // 25% × 800
    });

    it('cqi with no container uses the viewport inline-axis (width)', () => {
      const r = buildResolver('50cqi')!;
      expect(r({ ...baseEnv, container: null })).toBe(200);
    });

    it('cqb with no container uses the viewport block-axis (height)', () => {
      const r = buildResolver('25cqb')!;
      expect(r({ ...baseEnv, container: null })).toBe(200);
    });

    it('cqmin with no container resolves against the viewport min axis', () => {
      const r = buildResolver('25cqmin')!;
      expect(r({ ...baseEnv, container: null })).toBe(100); // 25% × min(400, 800) = 100
    });

    it('cqmax with no container resolves against the viewport max axis', () => {
      const r = buildResolver('25cqmax')!;
      expect(r({ ...baseEnv, container: null })).toBe(200); // 25% × max(400, 800) = 200
    });
  });

  describe('numeric forms', () => {
    it('zero', () => {
      expect(buildResolver('0cqw')!(baseEnv)).toBe(0);
    });

    it('fractional', () => {
      // 50.5% × 200 = 101
      expect(buildResolver('50.5cqw')!(baseEnv)).toBe(101);
    });

    it('negative (e.g. negative offset)', () => {
      expect(buildResolver('-25cqw')!(baseEnv)).toBe(-50);
    });

    it('case-insensitive (CSS allows uppercase units)', () => {
      expect(buildResolver('50CQW')!(baseEnv)).toBe(100);
      // 50CqMaX = 50% × max(width=200, height=100) = 50% × 200 = 100
      expect(buildResolver('50CqMaX')!(baseEnv)).toBe(100);
    });
  });

  describe('inside math functions', () => {
    it('cqw inside calc resolves at evaluation time', () => {
      // 50cqw = 100, + 5 = 105
      const r = buildResolver('calc(50cqw + 5px)')!;
      expect(r(baseEnv)).toBe(105);
    });

    it('cqi inside clamp', () => {
      // clamp(50, 50cqi=100, 200) = 100
      const r = buildResolver('clamp(50px, 50cqi, 200px)')!;
      expect(r(baseEnv)).toBe(100);
    });

    it('cqmin inside min()', () => {
      // min(150, 100cqmin=100) = 100
      const r = buildResolver('min(150px, 100cqmin)')!;
      expect(r(baseEnv)).toBe(100);
    });
  });
});

describe('viewport units spec compliance (CSS Values Level 4 §6.1.2)', () => {
  // Spec source: https://drafts.csswg.org/css-values-4/#viewport-relative-lengths
  // Polyfill scope: vw / vh / vmin / vmax (default → large viewport)
  // plus all four variants (sv*, lv*, dv*) and the inline/block forms
  // (*vi, *vb). RN runs in horizontal-tb writing-mode, so inline axis =
  // width and block axis = height.

  // Spec §6.1.2.1: "the default viewport-percentage units (v*) are
  // defined with respect to the large viewport size." On RN there's no
  // URL-bar surface that retracts, so small / large / dynamic viewports
  // collapse to a single source;env.media. This is a UA-permitted
  // collapse per §6.1.2.1: "Whether the expansion/retraction of a
  // particular interface ... changes the sizes of all of the
  // viewport-percentage lengths simultaneously or contributes to the
  // differences ... is largely UA-dependent."

  // baseEnv viewport: 400 wide, 800 tall.

  describe('§6.1.2.2 width-axis units (vw / svw / lvw / dvw)', () => {
    it('vw resolves to 1% of viewport width', () => {
      expect(buildResolver('50vw')!(baseEnv)).toBe(200);
    });

    it('svw collapses to vw on RN (no chrome surface)', () => {
      expect(buildResolver('50svw')!(baseEnv)).toBe(200);
    });

    it('lvw collapses to vw on RN', () => {
      expect(buildResolver('50lvw')!(baseEnv)).toBe(200);
    });

    it('dvw collapses to vw on RN', () => {
      expect(buildResolver('50dvw')!(baseEnv)).toBe(200);
    });
  });

  describe('§6.1.2.2 height-axis units (vh / svh / lvh / dvh)', () => {
    it('vh resolves to 1% of viewport height', () => {
      expect(buildResolver('50vh')!(baseEnv)).toBe(400);
    });

    it('svh collapses to vh on RN', () => {
      expect(buildResolver('50svh')!(baseEnv)).toBe(400);
    });

    it('lvh collapses to vh on RN', () => {
      expect(buildResolver('50lvh')!(baseEnv)).toBe(400);
    });

    it('dvh collapses to vh on RN', () => {
      expect(buildResolver('50dvh')!(baseEnv)).toBe(400);
    });
  });

  describe('§6.1.2.2 inline-axis units (vi / svi / lvi / dvi)', () => {
    // Spec: "Equal to 1% of the size of the [...] viewport in the box's
    // inline axis." In horizontal-tb (RN's only mode), inline = width.
    it('vi resolves to 1% of viewport inline-axis (= width on RN)', () => {
      expect(buildResolver('50vi')!(baseEnv)).toBe(200);
    });

    it('svi / lvi / dvi all collapse to vi on RN', () => {
      expect(buildResolver('50svi')!(baseEnv)).toBe(200);
      expect(buildResolver('50lvi')!(baseEnv)).toBe(200);
      expect(buildResolver('50dvi')!(baseEnv)).toBe(200);
    });
  });

  describe('§6.1.2.2 block-axis units (vb / svb / lvb / dvb)', () => {
    // Spec: "Equal to 1% of the size of the [...] viewport in the box's
    // block axis." In horizontal-tb, block = height.
    it('vb resolves to 1% of viewport block-axis (= height on RN)', () => {
      expect(buildResolver('50vb')!(baseEnv)).toBe(400);
    });

    it('svb / lvb / dvb all collapse to vb on RN', () => {
      expect(buildResolver('50svb')!(baseEnv)).toBe(400);
      expect(buildResolver('50lvb')!(baseEnv)).toBe(400);
      expect(buildResolver('50dvb')!(baseEnv)).toBe(400);
    });
  });

  describe('§6.1.2.2 vmin / vmax', () => {
    // Spec: "Equal to the smaller of *vw or *vh" / "Equal to the larger".
    // baseEnv: width=400, height=800; min=400, max=800.
    it('vmin resolves to the smaller of vw or vh', () => {
      expect(buildResolver('50vmin')!(baseEnv)).toBe(200);
    });

    it('vmax resolves to the larger of vw or vh', () => {
      expect(buildResolver('50vmax')!(baseEnv)).toBe(400);
    });

    it('svmin / lvmin / dvmin all collapse to vmin on RN', () => {
      expect(buildResolver('50svmin')!(baseEnv)).toBe(200);
      expect(buildResolver('50lvmin')!(baseEnv)).toBe(200);
      expect(buildResolver('50dvmin')!(baseEnv)).toBe(200);
    });

    it('svmax / lvmax / dvmax all collapse to vmax on RN', () => {
      expect(buildResolver('50svmax')!(baseEnv)).toBe(400);
      expect(buildResolver('50lvmax')!(baseEnv)).toBe(400);
      expect(buildResolver('50dvmax')!(baseEnv)).toBe(400);
    });

    it('vmin / vmax pick the correct axis when orientation flips', () => {
      // Wide viewport: width=800, height=400. min=400, max=800.
      const wideEnv = { ...baseEnv, media: { ...baseEnv.media, width: 800, height: 400 } };
      expect(buildResolver('50vmin')!(wideEnv)).toBe(200);
      expect(buildResolver('50vmax')!(wideEnv)).toBe(400);
    });
  });

  describe('numeric forms', () => {
    it('zero', () => {
      expect(buildResolver('0vw')!(baseEnv)).toBe(0);
    });

    it('fractional', () => {
      expect(buildResolver('50.5vw')!(baseEnv)).toBe(202);
    });

    it('negative', () => {
      expect(buildResolver('-25vw')!(baseEnv)).toBe(-100);
    });

    it('case-insensitive (CSS allows uppercase units)', () => {
      expect(buildResolver('50VW')!(baseEnv)).toBe(200);
      expect(buildResolver('50DvHeIgHt'.replace(/eIgHt/, ''))!(baseEnv)).toBe(400);
    });
  });

  describe('inside math functions', () => {
    it('vw inside calc', () => {
      // 50vw=200, + 5 = 205
      expect(buildResolver('calc(50vw + 5px)')!(baseEnv)).toBe(205);
    });

    it('vh inside clamp', () => {
      // clamp(100, 50vh=400, 200) = 200
      expect(buildResolver('clamp(100px, 50vh, 200px)')!(baseEnv)).toBe(200);
    });

    it('vmin inside min', () => {
      // min(500, 50vmin=200) = 200
      expect(buildResolver('min(500px, 50vmin)')!(baseEnv)).toBe(200);
    });
  });
});

// ──────────────────────────────────────────────────────────────────────
// CSS Values 5: Tree Counting Functions.
// Drafts source: https://drafts.csswg.org/css-values-5/#tree-counting
// (fetched 2026-06-09 into /tmp/css-values-5.html).
//
// Verbatim spec text that drove these tests:
// - "The sibling-count() functional notation represents, as an <integer>,
//   the total number of child elements in the parent of the element on
//   which the notation is used."
// - "The sibling-index() functional notation represents, as an <integer>,
//   the index of the element on which the notation is used among its
//   inclusive siblings. Like :nth-child(), sibling-index() is 1-indexed."
// - Spec example: `width: calc(sibling-index() * 10px);`
//
// Deviation note: the spec's failure value (0) applies to shadow-tree
// boundary crossings, which do not exist on React Native. The analogous
// native situation is an element whose parent is not a styled component
// (no sibling tracking); we resolve as an only child (index 1, count 1)
// instead of 0 so multiplicative patterns degrade to the base size
// rather than collapsing the layout. Locked below.
// ──────────────────────────────────────────────────────────────────────
describe('tree-counting functions spec compliance (CSS Values 5, sibling-index / sibling-count)', () => {
  const at = (idx: number, count: number): ResolveEnv => ({
    ...baseEnv,
    siblingIndex: idx,
    siblingCount: count,
  });

  it('sibling-index() resolves to the 1-indexed position', () => {
    const r = buildResolver('sibling-index()')!;
    expect(r(at(1, 5))).toBe(1);
    expect(r(at(4, 5))).toBe(4);
  });

  it('sibling-count() resolves to the total child count of the parent', () => {
    const r = buildResolver('sibling-count()')!;
    expect(r(at(2, 7))).toBe(7);
  });

  it('composes inside calc() per the spec example (width: calc(sibling-index() * 10px))', () => {
    const r = buildResolver('calc(sibling-index() * 10px)')!;
    expect(r(at(3, 5))).toBe(30);
  });

  // CSS Values 4 §5.5.1: "Unless otherwise specified ... the computed
  // value of a percentage is the specified percentage." A purely
  // percent-scaled expression therefore stays a percentage; React
  // Native resolves it against the parent box natively, which is the
  // per-property reference (the containing block for width). Converting
  // to absolute px against the container/viewport mis-sized children
  // whose parent is not the measuring box.
  it('composes with sibling-count() arithmetic, staying a percentage', () => {
    const r = buildResolver('calc(100% / sibling-count())')!;
    expect(r(at(1, 4))).toBe('25%');
  });

  it('sibling-index() percent ramp stays percent (width: calc(sibling-index() * 13%))', () => {
    const r = buildResolver('calc(sibling-index() * 13%)')!;
    expect(r(at(1, 5))).toBe('13%');
    expect(r(at(2, 5))).toBe('26%');
    expect(r(at(5, 5))).toBe('65%');
  });

  it('fractional even division stays percent (calc(94% / sibling-count()))', () => {
    const r = buildResolver('calc(94% / sibling-count())')!;
    expect(r(at(1, 3))).toBe(`${94 / 3}%`);
  });

  // Mixed percent + length cannot stay symbolic on RN (no native calc);
  // it converts against the measured base (container 200px in this env).
  it('mixed percent + length math still converts to absolute px', () => {
    const r = buildResolver('calc(100% / sibling-count() - 20px)')!;
    expect(r(at(1, 2))).toBe(80);
  });

  it('composes inside min()/max()/clamp() arms', () => {
    const r = buildResolver('min(100px, calc(sibling-index() * 30px))')!;
    expect(r(at(2, 3))).toBe(60);
    expect(r(at(4, 4))).toBe(100);
  });

  it('untracked position resolves as an only child (deviation: 1/1, not 0)', () => {
    const ri = buildResolver('sibling-index()')!;
    const rc = buildResolver('sibling-count()')!;
    expect(ri(baseEnv)).toBe(1);
    expect(rc(baseEnv)).toBe(1);
  });

  it('arguments are not part of the grammar; any argument invalidates', () => {
    expect(buildResolver('sibling-index(2)')).toBeNull();
    expect(buildResolver('sibling-count(of)')).toBeNull();
  });
});

// ──────────────────────────────────────────────────────────────────────
// Dynamic math inside color functions. The static fold bails on any
// channel that is not a literal; channels carrying env-dependent math
// (calc()/min()/max()/clamp(), bare sibling-index()/sibling-count())
// must resolve per render and re-fold, instead of shipping the raw
// function string to React Native (whose color parser rejects it,
// rendering transparent).
// ──────────────────────────────────────────────────────────────────────
describe('dynamic math inside color functions', () => {
  const at = (idx: number, count: number): ResolveEnv => ({
    ...baseEnv,
    siblingIndex: idx,
    siblingCount: count,
  });

  function staticHex(literal: string): string {
    const tok = tokenize(literal)[0];
    return staticColorFunctionToHex(tok) as string;
  }

  it('oklch() with a calc(sibling-index()) hue folds per position', () => {
    const r = buildResolver('oklch(0.72 0.14 calc(sibling-index() * 55))');
    expect(r).not.toBeNull();
    expect(r!(at(1, 5))).toBe(staticHex('oklch(0.72 0.14 55)'));
    expect(r!(at(2, 5))).toBe(staticHex('oklch(0.72 0.14 110)'));
    expect(r!(at(3, 5))).toBe(staticHex('oklch(0.72 0.14 165)'));
  });

  it('a bare sibling-index() channel resolves', () => {
    const r = buildResolver('oklch(0.72 0.14 sibling-index())');
    expect(r).not.toBeNull();
    expect(r!(at(3, 5))).toBe(staticHex('oklch(0.72 0.14 3)'));
  });

  it('min()/clamp() channels resolve', () => {
    const r = buildResolver('oklch(0.72 0.14 min(calc(sibling-index() * 90), 200))');
    expect(r).not.toBeNull();
    expect(r!(at(1, 3))).toBe(staticHex('oklch(0.72 0.14 90)'));
    expect(r!(at(3, 3))).toBe(staticHex('oklch(0.72 0.14 200)'));
  });

  it('color-mix() with a dynamic percent weight resolves', () => {
    const r = buildResolver('color-mix(in oklab, red calc(sibling-index() * 20%), blue)');
    expect(r).not.toBeNull();
    expect(r!(at(1, 4))).toBe(staticHex('color-mix(in oklab, red 20%, blue)'));
    expect(r!(at(3, 4))).toBe(staticHex('color-mix(in oklab, red 60%, blue)'));
  });
});

// ──────────────────────────────────────────────────────────────────────
// CSS Values 5 §8.7: Attribute References, the attr() notation.
// Drafts source: https://drafts.csswg.org/css-values-5/#attr-notation
// (fetched 2026-06-09 into /tmp/css-values-5.html).
//
// Verbatim grammar:
//   attr() = attr( <attr-name> <attr-type>? , <declaration-value>?)
//   <attr-type> = type( <syntax> ) | raw-string | number | <attr-unit>
//
// Verbatim spec text that drove these tests:
// - number: "it causes the attribute's literal value, after stripping
//   leading and trailing whitespace, to be parsed as a <number-token>.
//   Values that fail to parse trigger fallback."
// - <attr-unit>: "the value is first parsed as if number keyword was
//   specified; if this fails to parse, it triggers fallback. Then, if the
//   <attr-unit> value matches a known CSS unit name or is %, the number is
//   turned into a dimension or percentage with that value and the given
//   unit. If the <attr-unit> does not match a known CSS unit, it triggers
//   fallback."
// - raw-string / omitted: "it causes the attribute's literal value to be
//   treated as the value of a CSS string, with no CSS parsing performed at
//   all ... No value triggers fallback; only the lack of the attribute
//   entirely does."
// - fallback: "Specifies a fallback value for the attr(), which will be
//   substituted instead of the attribute's value if the attribute is
//   missing or fails to parse as the specified type."
// - "If the <attr-type> argument is omitted, the fallback defaults to the
//   empty string if omitted; otherwise, it defaults to the
//   guaranteed-invalid value if omitted."
//
// Deviation note: React Native has no DOM attributes; attr() reads the
// styled component's React props, the same source the attribute-selector
// implementation matches against ([data-x="y"]). Prop names are
// case-sensitive JS keys. Props that are already JS numbers are accepted
// directly by the number / <attr-unit> types (a strict reading would
// stringify first; the result is identical for finite numbers).
// Namespaced <attr-name> forms (`ns|name`) are not supported (React
// props have no namespaces); they invalidate the function.
// ──────────────────────────────────────────────────────────────────────
describe('attr() spec compliance (CSS Values 5 §8.7)', () => {
  const withProps = (props: Record<string, unknown>): ResolveEnv => ({ ...baseEnv, props });

  describe('<attr-unit> form', () => {
    it('px unit produces a device-pixel number', () => {
      const r = buildResolver('attr(data-size px, 40px)')!;
      expect(r(withProps({ 'data-size': '12' }))).toBe(12);
    });

    it('accepts JS number props directly (deviation)', () => {
      const r = buildResolver('attr(data-size px, 40px)')!;
      expect(r(withProps({ 'data-size': 12 }))).toBe(12);
    });

    it('% produces a percentage', () => {
      const r = buildResolver('attr(data-w %, 100%)')!;
      expect(r(withProps({ 'data-w': '50' }))).toBe('50%');
    });

    it('missing attribute triggers fallback', () => {
      const r = buildResolver('attr(data-size px, 40px)')!;
      expect(r(withProps({}))).toBe(40);
      expect(r(baseEnv)).toBe(40);
    });

    it('a value that fails to parse as a number triggers fallback', () => {
      const r = buildResolver('attr(data-size px, 40px)')!;
      expect(r(withProps({ 'data-size': 'large' }))).toBe(40);
    });

    it('whitespace around the literal value is stripped before number parsing', () => {
      const r = buildResolver('attr(data-size px, 40px)')!;
      expect(r(withProps({ 'data-size': '  12  ' }))).toBe(12);
    });

    it('an unknown unit name triggers fallback rather than invalidating', () => {
      const r = buildResolver('attr(data-size florps, 40px)')!;
      expect(r(withProps({ 'data-size': '12' }))).toBe(40);
    });

    it('non-px dimension units carry their unit as a string (deg)', () => {
      const r = buildResolver('attr(data-turn deg, 0deg)')!;
      expect(r(withProps({ 'data-turn': '45' }))).toBe('45deg');
    });

    it('guaranteed-invalid: typed attr with no fallback drops the declaration', () => {
      const r = buildResolver('attr(data-size px)')!;
      expect(r(withProps({}))).toBeNull();
      expect(r(withProps({ 'data-size': 'nope' }))).toBeNull();
    });
  });

  describe('number keyword', () => {
    it('parses the literal as a number', () => {
      const r = buildResolver('attr(data-n number, 1)')!;
      expect(r(withProps({ 'data-n': '0.5' }))).toBe(0.5);
    });

    it('fallback fires on parse failure', () => {
      const r = buildResolver('attr(data-n number, 1)')!;
      expect(r(withProps({ 'data-n': 'abc' }))).toBe(1);
    });
  });

  describe('raw-string / omitted type', () => {
    it('omitted type yields the literal value as a string with no parsing', () => {
      const r = buildResolver('attr(data-label)')!;
      expect(r(withProps({ 'data-label': ' 12px ' }))).toBe(' 12px ');
    });

    it('raw-string keyword behaves identically', () => {
      const r = buildResolver('attr(data-label raw-string)')!;
      expect(r(withProps({ 'data-label': 'hello' }))).toBe('hello');
    });

    it('only the missing attribute triggers fallback; empty string does not', () => {
      const r = buildResolver('attr(data-label, fallback)')!;
      expect(r(withProps({ 'data-label': '' }))).toBe('');
      expect(r(withProps({}))).toBe('fallback');
    });

    it('omitted type with omitted fallback defaults the fallback to the empty string', () => {
      const r = buildResolver('attr(data-label)')!;
      expect(r(withProps({}))).toBe('');
    });

    it('bare trailing comma passes an explicitly empty fallback', () => {
      const r = buildResolver('attr(data-size px,)')!;
      expect(r(withProps({}))).toBe('');
    });
  });

  describe('type() form', () => {
    it('type(<length>) parses px lengths to numbers', () => {
      const r = buildResolver('attr(data-size type(<length>), 40px)')!;
      expect(r(withProps({ 'data-size': '12px' }))).toBe(12);
    });

    it('type(<length>) falls back when the value is not a length', () => {
      const r = buildResolver('attr(data-size type(<length>), 40px)')!;
      expect(r(withProps({ 'data-size': 'red' }))).toBe(40);
    });

    it('type(<number>) parses numbers', () => {
      const r = buildResolver('attr(data-n type(<number>), 0)')!;
      expect(r(withProps({ 'data-n': '3' }))).toBe(3);
    });

    it('type(<percentage>) parses percentages', () => {
      const r = buildResolver('attr(data-w type(<percentage>), 100%)')!;
      expect(r(withProps({ 'data-w': '25%' }))).toBe('25%');
    });

    it('type(<color>) passes through parseable colors and falls back otherwise', () => {
      const r = buildResolver('attr(data-tint type(<color>), gray)')!;
      expect(r(withProps({ 'data-tint': '#ff0000' }))).toBe('#ff0000');
      expect(r(withProps({ 'data-tint': '12px' }))).toBe('gray');
    });

    it('type(*) substitutes the parsed value with no type requirement', () => {
      const r = buildResolver('attr(data-x type(*), none)')!;
      expect(r(withProps({ 'data-x': 'whatever 3' }))).toBe('whatever 3');
    });
  });

  describe('fallback substitution', () => {
    // "Specifies a fallback value for the attr(), which will be
    // substituted instead of the attribute's value". Substitution means
    // the fallback re-enters value resolution: dynamic fallbacks
    // (light-dark(), viewport units, math) resolve like any declaration.
    it('a light-dark() fallback resolves against the active color scheme', () => {
      const r = buildResolver('attr(data-tint type(<color>), light-dark(#111111, #eeeeee))')!;
      expect(r({ ...baseEnv, props: {} })).toBe('#111111');
      expect(
        r({
          ...baseEnv,
          props: {},
          media: { ...baseEnv.media, colorScheme: 'dark' },
        })
      ).toBe('#eeeeee');
    });

    it('a math-function fallback resolves', () => {
      const r = buildResolver('attr(data-size px, calc(10px + 30px))')!;
      expect(r({ ...baseEnv, props: {} })).toBe(40);
    });

    it('a viewport-unit fallback resolves', () => {
      const r = buildResolver('attr(data-size px, 50vw)')!;
      expect(r({ ...baseEnv, props: {} })).toBe(200);
    });
  });

  describe('math operand types', () => {
    // css-values-5: "If given as an <attr-unit> value, the value is first
    // parsed as if number keyword was specified; if this fails to parse, it
    // triggers fallback. Then, if the <attr-unit> value matches a known CSS
    // unit name or is %, the number is turned into a dimension or
    // percentage with that value and the given unit."
    // css-values-4: "<length> the type is «[ "length" → 1 ]»"; "<number>
    // <integer> the type is «[ ]» (empty map)". So px and type(<length>)
    // operands are <length>s that add to a <length>.
    it.each([
      ['calc(attr(data-size px) + 5px)', '10'],
      ['calc(attr(data-size type(<length>)) + 5px)', '10px'],
    ])('a <length> attr() adds to a <length>: %s', (value, text) => {
      const r = buildResolver(value)!;
      expect(r(withProps({ 'data-size': 10 }))).toBe(15);
      expect(r(withProps({ 'data-size': text }))).toBe(15);
    });

    // css-values-5: "If given as the number keyword, it causes the
    // attribute's literal value, after stripping leading and trailing
    // whitespace, to be parsed as a <number-token>." A <number> plus a
    // <length> is a type failure ("add the types of the left and right
    // arguments. If this returns failure, the entire calculation's type is
    // failure").
    it.each(['calc(attr(data-size number) + 5px)', 'calc(attr(data-size type(<number>)) + 5px)'])(
      'a <number> attr() does not add to a <length>: %s',
      value => {
        const r = buildResolver(value)!;
        expect(r(withProps({ 'data-size': 10 }))).toBeNull();
      }
    );

    it('a <length> attr() times a <length> is invalid: calc(attr(data-size px) * 5px)', () => {
      const r = buildResolver('calc(attr(data-size px) * 5px)')!;
      expect(r(withProps({ 'data-size': 10 }))).toBeNull();
    });

    it('a <number> attr() times a <length> is a <length>: calc(attr(data-size number) * 5px)', () => {
      const r = buildResolver('calc(attr(data-size number) * 5px)')!;
      expect(r(withProps({ 'data-size': 10 }))).toBe(50);
    });

    // A <length> over a <length> is a <number>, which adds to a <number>.
    it('a <length> attr() over a <length> is a <number>: calc(1 + attr(data-size px) / 5px)', () => {
      const r = buildResolver('calc(1 + attr(data-size px) / 5px)')!;
      expect(r(withProps({ 'data-size': 10 }))).toBe(3);
    });
  });

  describe('grammar edges', () => {
    it('namespaced attr names are not supported (deviation: invalidates)', () => {
      expect(buildResolver('attr(svg|width px, 0px)')).toBeNull();
    });

    it('composes inside calc()', () => {
      const r = buildResolver('calc(attr(data-size px, 40px) * 2)')!;
      expect(r(withProps({ 'data-size': '12' }))).toBe(24);
      expect(r(withProps({}))).toBe(80);
    });

    // css-values-5: "<declaration-value> Specifies a fallback value for the
    // attr(), which will be substituted instead of the attribute’s value if
    // the attribute is missing or fails to parse as the specified type." The
    // fallback's tokens are substituted, so its type is its own text's: 40px
    // adds to a <length>, 4 does not.
    it('types a fallback by its own text inside calc()', () => {
      expect(buildResolver('calc(attr(data-size px, 40px) + 5px)')!(withProps({}))).toBe(45);
      expect(buildResolver('calc(attr(data-size px, 4) + 5px)')!(withProps({}))).toBeNull();
    });

    // The same rule types a fallback that is itself an expression: the type of
    // the expression it builds ("<number> <integer> the type is «[ ]»",
    // "<length> the type is «[ "length" → 1 ]»", and the type of a * or /
    // sub-expression from its two sides).
    it.each([
      // <number> + <length> is a type failure
      ['calc(attr(data-size number, sibling-index()) + 5px)', { siblingIndex: 3 }, null],
      ['calc(attr(data-size px, calc(2 * 3)) + 5px)', {}, null],
      ['calc(attr(data-size px, 1 + 2) + 5px)', {}, null],
      // a <length>
      ['calc(attr(data-size px, calc(2px * 3)) + 5px)', {}, 11],
      ['calc(attr(data-size px, 2em) + 5px)', {}, 37],
      ['calc(attr(data-size px, 20px / 4) + 5px)', {}, 10],
      // a <number> times a <length> is a <length>
      ['calc(attr(data-size number, sibling-index()) * 5px)', { siblingIndex: 3 }, 15],
      ['calc(attr(data-size number, sibling-index()) * 5px + 1px)', { siblingIndex: 3 }, 16],
      // a present, valid attribute is typed by the attr() type, not the fallback
      ['calc(attr(data-size px, 4) + 5px)', { props: { 'data-size': 10 } }, 15],
    ])('types the fallback of %s by its own expression', (value, extra, expected) => {
      const env: ResolveEnv = { ...baseEnv, props: {}, ...extra };
      expect(buildResolver(value)!(env)).toBe(expected);
    });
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
// The Value lines that give each range are quoted above the rows in polyfills.test.ts,
// "§10.12 range checking"; these rows run the render-time resolver the declaration builds
// when an operand (em, viewport units) is only known at render time, or when a shorthand
// keeps its math text for the resolver.
describe('math results at render time are clamped to the range of the property (CSS Values 4 §10.12)', () => {
  // 1em is 20, so every calc below is -10 before range checking.
  const env: ResolveEnv = { ...baseEnv, fontSize: 20 };
  const resolve = (value: string, prop?: string) => buildResolver(value, prop)!(env);

  it.each([
    'width',
    'height',
    'minWidth',
    'minHeight',
    'maxWidth',
    'maxHeight',
    'inlineSize',
    'blockSize',
    'minInlineSize',
    'minBlockSize',
    'maxInlineSize',
    'maxBlockSize',
    'padding',
    'paddingTop',
    'paddingRight',
    'paddingBottom',
    'paddingLeft',
    'paddingStart',
    'paddingEnd',
    'paddingHorizontal',
    'paddingVertical',
    'paddingBlock',
    'paddingBlockStart',
    'paddingBlockEnd',
    'paddingInline',
    'paddingInlineStart',
    'paddingInlineEnd',
    'gap',
    'rowGap',
    'columnGap',
    'borderWidth',
    'borderTopWidth',
    'borderRightWidth',
    'borderBottomWidth',
    'borderLeftWidth',
    'borderStartWidth',
    'borderEndWidth',
    'borderRadius',
    'borderTopLeftRadius',
    'borderTopRightRadius',
    'borderBottomLeftRadius',
    'borderBottomRightRadius',
    'borderStartStartRadius',
    'borderStartEndRadius',
    'borderEndStartRadius',
    'borderEndEndRadius',
    'borderTopStartRadius',
    'borderTopEndRadius',
    'borderBottomStartRadius',
    'borderBottomEndRadius',
    'outlineWidth',
    'flexGrow',
    'flexShrink',
    'flexBasis',
    'fontSize',
    'lineHeight',
  ])('%s: a result below zero clamps to 0', prop => {
    expect(resolve('calc(1em - 30px)', prop)).toBe(0);
    expect(resolve('max(1em - 30px, -50px)', prop)).toBe(0);
  });

  it('a result inside the range is untouched', () => {
    expect(resolve('calc(1em + 30px)', 'width')).toBe(50);
    expect(resolve('calc(1em + 30px)', 'paddingTop')).toBe(50);
  });

  it('a pure-percentage result below zero clamps to 0%', () => {
    expect(resolve('calc(10% - 30%)', 'width')).toBe('0%');
    expect(resolve('calc(50% - 10%)', 'width')).toBe('40%');
  });

  it('opacity clamps to [0,1]', () => {
    expect(resolve('calc(1em / 10px)', 'opacity')).toBe(1);
    expect(resolve('calc(1em - 30px)', 'opacity')).toBe(0);
    expect(resolve('calc(1em / 40px)', 'opacity')).toBe(0.5);
  });

  it('font-weight clamps to [1,1000]', () => {
    expect(resolve('calc(1em * 100)', 'fontWeight')).toBe(1000);
    expect(resolve('calc(1em - 30px)', 'fontWeight')).toBe(1);
    expect(resolve('calc(1em * 20)', 'fontWeight')).toBe(400);
  });

  it('z-index rounds to the nearest integer and has no bound', () => {
    expect(resolve('calc(1em / 3px)', 'zIndex')).toBe(7);
    expect(resolve('calc(1em / 6px)', 'zIndex')).toBe(3);
    expect(resolve('calc(1em - 30px)', 'zIndex')).toBe(-10);
  });

  it.each(['marginTop', 'top', 'letterSpacing', 'outlineOffset'])(
    '%s has no range and keeps a negative result',
    prop => {
      expect(resolve('calc(1em - 30px)', prop)).toBe(-10);
    }
  );

  it('a declaration whose property is not known keeps a negative result', () => {
    expect(resolve('calc(1em - 30px)')).toBe(-10);
  });

  // The clamp applies to the root of the calculation only: "the value of a numeric function is
  // clamped to the range allowed in the context it is used", so an inner calc() that is
  // negative still contributes its negative value to the sum.
  it('clamps the root and not a nested function: calc(calc(1em - 30px) + 15px)', () => {
    expect(resolve('calc(calc(1em - 30px) + 15px)', 'width')).toBe(5);
    expect(resolve('calc(min(1em - 30px, 0px) + 15px)', 'width')).toBe(5);
  });

  // Each of these re-enters value resolution for the property they stand in.
  it.each([
    'light-dark(calc(1em - 30px), 5px)',
    'env(not-a-name, calc(1em - 30px))',
    'attr(data-size px, calc(1em - 30px))',
  ])('clamps a math result inside %s', value => {
    expect(resolve(value, 'width')).toBe(0);
  });
});

describe('resolver case-insensitivity, quoting, absolute units, and WeakMap cache', () => {
  it('substitutes ASCII uppercase VAR(--x)', () => {
    const map = new Map([['--c', '#ff0000']]);
    expect(substituteVars('VAR(--c)', map)).toBe('#ff0000');
  });

  it('resolves uppercase embedded LIGHT-DARK() and uppercase NONE/URL() image branches', () => {
    const r1 = buildResolver('0 2px 4px LIGHT-DARK(red, blue)');
    expect(r1).not.toBeNull();
    expect(r1!(baseEnv)).toBe('0 2px 4px red');

    const r2 = buildResolver('light-dark(NONE, URL("b.png"))');
    expect(r2).not.toBeNull();
    expect(r2!(baseEnv)).toBe('NONE');
  });

  it('handles quoted commas and parens inside light-dark(url(...), ...)', () => {
    const r = buildResolver('light-dark(url("a,b).png"), url("c.png"))');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe('url("a,b).png")');
  });

  it('matches uppercase color math heads inside oklch()', () => {
    const envWithVar: ResolveEnv = {
      ...baseEnv,
      customProperties: new Map([['--c', '#ff0000']]),
    };
    const r = buildResolver('oklch(from VAR(--c) l c h)');
    expect(r).not.toBeNull();
    expect(r!(envWithVar)).toBe('#ff0000');
  });

  it('resolves CSS absolute length units inside dynamic calc()', () => {
    const r = buildResolver('calc(1in + 10vw)', 'width');
    expect(r).not.toBeNull();
    expect(r!(baseEnv)).toBe(136);
  });

  it('caches applyResolvers per (resolvers, base) without mutating the resolvers array', () => {
    const resolvers = Object.freeze([['width', buildResolver('50vw')!]]) as Array<
      [string, NonNullable<ReturnType<typeof buildResolver>>]
    >;
    const base1 = { height: 10 };
    const base2 = { height: 20 };
    const res1a = applyResolvers(base1, resolvers, baseEnv);
    const res2a = applyResolvers(base2, resolvers, baseEnv);
    const res1b = applyResolvers(base1, resolvers, baseEnv);
    const res2b = applyResolvers(base2, resolvers, baseEnv);
    expect(res1b).toBe(res1a);
    expect(res2b).toBe(res2a);
    expect(Object.getOwnPropertySymbols(resolvers)).toEqual([]);
  });

  it('ignores var( inside ident-prefixed functions and unquoted url() spans in substituteVars', () => {
    const map = new Map([['--c', '#ff0000']]);
    expect(substituteVars('url(https://example.com/avatar(1).png)', map)).toBe(
      'url(https://example.com/avatar(1).png)'
    );
    expect(substituteVars('url(https://example.com/avatar(1,2).png)', map)).toBe(
      'url(https://example.com/avatar(1,2).png)'
    );
    expect(substituteVars('url(https://example.com/var(1).png) var(--c)', map)).toBe(
      'url(https://example.com/var(1).png) #ff0000'
    );
    expect(substituteVars('my-var(--c)', map)).toBe('my-var(--c)');
  });

  it('caps cumulative output length on exponential var() diamond DAGs', () => {
    const map = new Map<string, string>([['--v0', '1px 1px']]);
    for (let i = 1; i <= 20; i++) {
      map.set(`--v${i}`, `var(--v${i - 1}) var(--v${i - 1})`);
    }
    expect(substituteVars('var(--v20)', map)).toBeNull();
  });

  it('treats the initial sentinel as unset in substituteVars', () => {
    const map = new Map<string, string>([['--foo', '\0']]);
    expect(substituteVars('var(--foo, green)', map)).toBe('green');
    expect(substituteVars('var(--foo)', map)).toBeNull();
  });

  it('propagates cycle taint past inner fallback on self and mutual cycles', () => {
    const selfCycle = new Map([['--a', 'var(--a, red)']]);
    expect(substituteVars('var(--a)', selfCycle)).toBeNull();
    expect(substituteVars('var(--a, green)', selfCycle)).toBe('green');

    const mutualCycle = new Map([
      ['--a', 'var(--b, red)'],
      ['--b', 'var(--a, blue)'],
    ]);
    expect(substituteVars('var(--a)', mutualCycle)).toBeNull();
    expect(substituteVars('var(--a, green)', mutualCycle)).toBe('green');
  });

  it('does not let an outer fallback mask a limit abort in substituteVars', () => {
    const map = new Map<string, string>([['--v0', '1px 1px']]);
    for (let i = 1; i <= 20; i++) {
      map.set(`--v${i}`, `var(--v${i - 1}) var(--v${i - 1})`);
    }
    expect(substituteVars('var(--v20, green)', map)).toBeNull();
  });
});
