import React from 'react';
import { Appearance } from 'react-native';
import TestRenderer from 'react-test-renderer';
import { splitTopLevelKeyword } from '../boolCondition';
import {
  matchMedia,
  MediaQueryEnv,
  parseMediaQuery,
  resetResponsiveCache,
  useMediaEnv,
} from '../responsive';

const env = (overrides: Partial<MediaQueryEnv> = {}): MediaQueryEnv => ({
  width: 375,
  height: 667,
  colorScheme: 'light',
  reduceMotion: false,
  fontScale: 1,
  pixelRatio: 2,
  ...overrides,
});

describe('parseMediaQuery', () => {
  beforeEach(() => resetResponsiveCache());

  it('parses a single feature', () => {
    const q = parseMediaQuery('(min-width: 400px)');
    expect(q).toHaveLength(1);
    expect(q[0]).toEqual([{ kind: 'minWidth', value: 400 }]);
  });

  it('caches parsed queries', () => {
    const a = parseMediaQuery('(min-width: 400px)');
    const b = parseMediaQuery('(min-width: 400px)');
    expect(a).toBe(b);
  });

  it('parses compound queries joined by `and`', () => {
    const q = parseMediaQuery('(min-width: 400px) and (orientation: portrait)');
    expect(q).toHaveLength(1);
    expect(q[0]).toEqual([
      { kind: 'minWidth', value: 400 },
      { kind: 'orientation', value: 'portrait' },
    ]);
  });

  it('parses comma-separated clauses as OR', () => {
    const q = parseMediaQuery('(max-width: 400px), (orientation: landscape)');
    expect(q).toHaveLength(2);
  });

  it('caps cache growth so unbounded unique inputs cannot leak memory', () => {
    // Long-lived sessions that interpolate runtime variation into a query
    // string would otherwise grow this cache without bound. The eviction
    // discipline matches the parser's other per-string caches.
    const original = parseMediaQuery('(min-width: 1px)');
    for (let i = 2; i <= 250; i++) {
      parseMediaQuery(`(min-width: ${i}px)`);
    }
    const reparsed = parseMediaQuery('(min-width: 1px)');
    expect(reparsed).not.toBe(original);
    expect(parseMediaQuery('(min-width: 1px)')).toBe(reparsed);
  });
});

describe('matchMedia', () => {
  beforeEach(() => resetResponsiveCache());

  describe('min-width / max-width', () => {
    it('matches when viewport >= min-width', () => {
      expect(matchMedia('(min-width: 320px)', env({ width: 375 }))).toBe(true);
    });

    it('rejects when viewport < min-width', () => {
      expect(matchMedia('(min-width: 400px)', env({ width: 375 }))).toBe(false);
    });

    it('matches when viewport <= max-width', () => {
      expect(matchMedia('(max-width: 400px)', env({ width: 375 }))).toBe(true);
    });

    it('rejects when viewport > max-width', () => {
      expect(matchMedia('(max-width: 300px)', env({ width: 375 }))).toBe(false);
    });

    it('accepts em/rem units (treated as 16px)', () => {
      expect(matchMedia('(min-width: 20em)', env({ width: 320 }))).toBe(true); // 20*16=320
      expect(matchMedia('(min-width: 21em)', env({ width: 320 }))).toBe(false);
    });
  });

  describe('orientation', () => {
    it('detects portrait when height >= width', () => {
      expect(matchMedia('(orientation: portrait)', env({ width: 375, height: 667 }))).toBe(true);
      expect(matchMedia('(orientation: landscape)', env({ width: 375, height: 667 }))).toBe(false);
    });

    it('detects landscape when width > height', () => {
      expect(matchMedia('(orientation: landscape)', env({ width: 800, height: 400 }))).toBe(true);
      expect(matchMedia('(orientation: portrait)', env({ width: 800, height: 400 }))).toBe(false);
    });
  });

  describe('prefers-color-scheme', () => {
    it('matches light in light env', () => {
      expect(matchMedia('(prefers-color-scheme: light)', env({ colorScheme: 'light' }))).toBe(true);
    });

    it('rejects dark in light env', () => {
      expect(matchMedia('(prefers-color-scheme: dark)', env({ colorScheme: 'light' }))).toBe(false);
    });

    it('matches dark in dark env', () => {
      expect(matchMedia('(prefers-color-scheme: dark)', env({ colorScheme: 'dark' }))).toBe(true);
    });
  });

  describe('prefers-reduced-motion', () => {
    it('matches reduce when reduceMotion is true', () => {
      expect(matchMedia('(prefers-reduced-motion: reduce)', env({ reduceMotion: true }))).toBe(
        true
      );
    });

    it('matches no-preference when reduceMotion is false', () => {
      expect(
        matchMedia('(prefers-reduced-motion: no-preference)', env({ reduceMotion: false }))
      ).toBe(true);
    });
  });

  describe('aspect-ratio', () => {
    it('matches min-aspect-ratio when viewport is wider than the ratio', () => {
      // 16/9 ≈ 1.778;a 1920×1080 window (1.778) matches; a 4:3 window (1.333) does not
      expect(matchMedia('(min-aspect-ratio: 16/9)', env({ width: 1920, height: 1080 }))).toBe(true);
      expect(matchMedia('(min-aspect-ratio: 16/9)', env({ width: 1024, height: 768 }))).toBe(false);
    });

    it('matches max-aspect-ratio when viewport is narrower than the ratio', () => {
      expect(matchMedia('(max-aspect-ratio: 1/1)', env({ width: 375, height: 667 }))).toBe(true);
      expect(matchMedia('(max-aspect-ratio: 1/1)', env({ width: 800, height: 400 }))).toBe(false);
    });

    it('matches exact aspect-ratio with float tolerance', () => {
      expect(matchMedia('(aspect-ratio: 16/9)', env({ width: 1920, height: 1080 }))).toBe(true);
      expect(matchMedia('(aspect-ratio: 1/1)', env({ width: 500, height: 500 }))).toBe(true);
      expect(matchMedia('(aspect-ratio: 16/9)', env({ width: 1024, height: 768 }))).toBe(false);
    });

    it('treats a bare number as ratio/1', () => {
      expect(matchMedia('(min-aspect-ratio: 1.5)', env({ width: 600, height: 400 }))).toBe(true);
      expect(matchMedia('(min-aspect-ratio: 2)', env({ width: 600, height: 400 }))).toBe(false);
    });

    it('tolerates whitespace around the slash', () => {
      expect(matchMedia('(min-aspect-ratio: 4 / 3)', env({ width: 400, height: 300 }))).toBe(true);
    });

    it('rejects malformed values without falling through to always-true', () => {
      // Bad ratios → feature returns null → query parses to no clauses → matchMedia returns false
      expect(matchMedia('(min-aspect-ratio: 0/1)', env({ width: 800, height: 600 }))).toBe(false);
      expect(matchMedia('(min-aspect-ratio: 1/0)', env({ width: 800, height: 600 }))).toBe(false);
      expect(matchMedia('(min-aspect-ratio: -1/1)', env({ width: 800, height: 600 }))).toBe(false);
      expect(matchMedia('(min-aspect-ratio: foo)', env({ width: 800, height: 600 }))).toBe(false);
    });

    it('safely handles zero-height env without dividing by zero', () => {
      expect(matchMedia('(min-aspect-ratio: 1/1)', env({ width: 100, height: 0 }))).toBe(false);
    });

    it('combines with orientation in compound clauses', () => {
      // Wide-and-landscape should match; portrait-but-wide-ratio is impossible (height >= width
      // implies ratio <= 1) so this combo proves AND semantics.
      expect(
        matchMedia(
          '(min-aspect-ratio: 16/9) and (orientation: landscape)',
          env({ width: 1920, height: 1080 })
        )
      ).toBe(true);
      expect(
        matchMedia(
          '(min-aspect-ratio: 16/9) and (orientation: portrait)',
          env({ width: 1920, height: 1080 })
        )
      ).toBe(false);
    });

    it('caches parsed aspect-ratio queries', () => {
      const a = parseMediaQuery('(min-aspect-ratio: 16/9)');
      const b = parseMediaQuery('(min-aspect-ratio: 16/9)');
      expect(a).toBe(b);
      expect(a[0]).toEqual([{ kind: 'aspectRatio', min: 16 / 9 }]);
    });
  });

  describe('compound and OR queries', () => {
    it('evaluates AND of features', () => {
      expect(
        matchMedia(
          '(min-width: 300px) and (orientation: portrait)',
          env({ width: 375, height: 667 })
        )
      ).toBe(true);

      expect(
        matchMedia(
          '(min-width: 300px) and (orientation: landscape)',
          env({ width: 375, height: 667 })
        )
      ).toBe(false);
    });

    it('evaluates OR across clauses', () => {
      const q = '(max-width: 320px), (orientation: landscape)';
      expect(matchMedia(q, env({ width: 375, height: 667 }))).toBe(false); // 375px portrait → neither matches
      expect(matchMedia(q, env({ width: 800, height: 400 }))).toBe(true); // landscape matches
      expect(matchMedia(q, env({ width: 300, height: 400 }))).toBe(true); // ≤320 matches
    });
  });

  describe('range syntax (CSS Media Queries Level 4)', () => {
    it('matches strict greater-than: (width > N)', () => {
      expect(matchMedia('(width > 400px)', env({ width: 500 }))).toBe(true);
      expect(matchMedia('(width > 400px)', env({ width: 400 }))).toBe(false);
      expect(matchMedia('(width > 400px)', env({ width: 300 }))).toBe(false);
    });

    it('matches inclusive greater-than-or-equal: (width >= N)', () => {
      expect(matchMedia('(width >= 400px)', env({ width: 500 }))).toBe(true);
      expect(matchMedia('(width >= 400px)', env({ width: 400 }))).toBe(true);
      expect(matchMedia('(width >= 400px)', env({ width: 399 }))).toBe(false);
    });

    it('matches strict less-than: (width < N)', () => {
      expect(matchMedia('(width < 400px)', env({ width: 300 }))).toBe(true);
      expect(matchMedia('(width < 400px)', env({ width: 400 }))).toBe(false);
    });

    it('matches inclusive less-than-or-equal: (width <= N)', () => {
      expect(matchMedia('(width <= 400px)', env({ width: 400 }))).toBe(true);
      expect(matchMedia('(width <= 400px)', env({ width: 401 }))).toBe(false);
    });

    it('accepts reversed-operand form: (N op width)', () => {
      // 400 < width ≡ width > 400
      expect(matchMedia('(400px < width)', env({ width: 500 }))).toBe(true);
      expect(matchMedia('(400px < width)', env({ width: 400 }))).toBe(false);
      // 400 <= width ≡ width >= 400
      expect(matchMedia('(400px <= width)', env({ width: 400 }))).toBe(true);
    });

    it('matches sandwich form: (lo <= width <= hi)', () => {
      expect(matchMedia('(400px <= width <= 800px)', env({ width: 400 }))).toBe(true);
      expect(matchMedia('(400px <= width <= 800px)', env({ width: 600 }))).toBe(true);
      expect(matchMedia('(400px <= width <= 800px)', env({ width: 800 }))).toBe(true);
      expect(matchMedia('(400px <= width <= 800px)', env({ width: 399 }))).toBe(false);
      expect(matchMedia('(400px <= width <= 800px)', env({ width: 801 }))).toBe(false);
    });

    it('matches sandwich strict form: (lo < width < hi)', () => {
      expect(matchMedia('(400px < width < 800px)', env({ width: 400 }))).toBe(false);
      expect(matchMedia('(400px < width < 800px)', env({ width: 500 }))).toBe(true);
      expect(matchMedia('(400px < width < 800px)', env({ width: 800 }))).toBe(false);
    });

    it('handles height-dimension ranges', () => {
      expect(matchMedia('(height > 600px)', env({ height: 800 }))).toBe(true);
      expect(matchMedia('(height > 600px)', env({ height: 400 }))).toBe(false);
      expect(matchMedia('(400px <= height <= 900px)', env({ height: 500 }))).toBe(true);
    });

    it('combines range syntax with other features via `and`', () => {
      expect(
        matchMedia('(width >= 400px) and (orientation: portrait)', env({ width: 500, height: 800 }))
      ).toBe(true);
      expect(
        matchMedia(
          '(width >= 400px) and (orientation: landscape)',
          env({ width: 500, height: 800 })
        )
      ).toBe(false);
    });

    it('combines width and height ranges via `and`', () => {
      expect(
        matchMedia('(width >= 400px) and (height >= 600px)', env({ width: 500, height: 800 }))
      ).toBe(true);
      expect(
        matchMedia('(width >= 400px) and (height >= 600px)', env({ width: 500, height: 400 }))
      ).toBe(false);
    });

    it('rejects mixed-direction sandwich forms', () => {
      // `400 < width > 300` is nonsensical; should fail to match silently.
      expect(matchMedia('(400px < width > 300px)', env({ width: 500 }))).toBe(false);
    });

    it('rejects malformed range expressions', () => {
      expect(matchMedia('(width >)', env({ width: 500 }))).toBe(false);
      expect(matchMedia('(> 400px)', env({ width: 500 }))).toBe(false);
      expect(matchMedia('(foo > 400px)', env({ width: 500 }))).toBe(false);
    });
  });

  describe('malformed input', () => {
    it('returns false for empty query', () => {
      expect(matchMedia('', env())).toBe(false);
    });

    it('ignores unknown features silently', () => {
      expect(matchMedia('(unsupported-feature: foo)', env())).toBe(false);
    });

    it('rejects parenthesized media types like (all) as invalid features', () => {
      expect(matchMedia('(all)', env())).toBe(false);
    });

    it('keeps commas and parens inside quoted style() values intact', () => {
      const styleEnv = {
        ...env(),
        customProperties: new Map([['--label', '"a), b"']]),
      };
      expect(matchMedia('style(--label: "a), b")', styleEnv)).toBe(true);
    });

    it('requires whitespace after boolean keywords', () => {
      expect(splitTopLevelKeyword('(a)and(b)')).toEqual({
        op: null,
        terms: ['(a)and(b)'],
      });
      expect(splitTopLevelKeyword('(a)or(b)')).toEqual({
        op: null,
        terms: ['(a)or(b)'],
      });
    });

    it('rejects unparenthesized not (<feature>) and (<feature>)', () => {
      expect(matchMedia('not (min-width: 800px) and (max-width: 900px)', env({ width: 500 }))).toBe(
        false
      );
    });

    it('rejects unparenthesized not (<feature>) or (<feature>)', () => {
      expect(matchMedia('not (min-width: 800px) or (max-width: 900px)', env({ width: 500 }))).toBe(
        false
      );
    });

    it('rejects invalid Media Queries 4 boolean, only, and media-type combinations', () => {
      const e = env({ width: 500 });
      const styleEnv: MediaQueryEnv = {
        ...e,
        customProperties: new Map([['--a', '1']]),
      };

      expect(matchMedia('(min-width: 100px) and not (min-width: 800px)', e)).toBe(false);
      expect(matchMedia('(min-width: 800px) or not (min-width: 800px)', e)).toBe(false);
      expect(matchMedia('not style(--a: 2) and (min-width: 100px)', styleEnv)).toBe(false);
      expect(matchMedia('(min-width: 100px) or not style(--a: 2)', styleEnv)).toBe(false);
      expect(matchMedia('((min-width: 100px) and not (min-width: 800px))', e)).toBe(false);
      expect(matchMedia('(not (min-width: 800px) or (min-width: 800px))', e)).toBe(false);
      expect(matchMedia('not not (min-width: 100px)', e)).toBe(false);
      expect(matchMedia('only (min-width: 100px)', e)).toBe(false);
      expect(matchMedia('only style(--a: 1)', styleEnv)).toBe(false);
      expect(matchMedia('(min-width: 100px) and screen', e)).toBe(false);
      expect(matchMedia('screen or (min-width: 100px)', e)).toBe(false);
      expect(matchMedia('(min-width: 100px) or all', e)).toBe(false);
      expect(matchMedia('(screen)', e)).toBe(false);

      expect(matchMedia('not screen and (min-width: 800px)', e)).toBe(true);
      expect(matchMedia('only screen and (min-width: 100px)', e)).toBe(true);
      expect(matchMedia('(min-width: 100px) and (not (min-width: 800px))', e)).toBe(true);
      expect(matchMedia('not (min-width: 800px)', e)).toBe(true);
      expect(matchMedia('not style(--a: 2)', styleEnv)).toBe(true);
    });
  });
});

describe('useMediaEnv colorScheme', () => {
  beforeEach(() => resetResponsiveCache());
  afterEach(() => resetResponsiveCache());

  function readColorScheme(): MediaQueryEnv['colorScheme'] {
    let seen: MediaQueryEnv['colorScheme'] = 'light';
    function Probe() {
      seen = useMediaEnv().colorScheme;
      return null;
    }
    TestRenderer.act(() => {
      TestRenderer.create(React.createElement(Probe));
    });
    return seen;
  }

  // MediaQueryEnv declares `'light' | 'dark' | null | undefined`. React Native
  // also reports `'unspecified'` when the platform has no preference; that is
  // "no scheme", which the env models as null.
  it("reports null when the platform scheme is 'unspecified'", () => {
    const spy = jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('unspecified');
    try {
      expect(readColorScheme()).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("reports null when an appearance change delivers 'unspecified'", () => {
    const getSpy = jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('light');
    const addSpy = jest.spyOn(Appearance, 'addChangeListener');
    try {
      let seen: MediaQueryEnv['colorScheme'];
      function Probe() {
        seen = useMediaEnv().colorScheme;
        return null;
      }
      TestRenderer.act(() => {
        TestRenderer.create(React.createElement(Probe));
      });
      expect(seen).toBe('light');
      const listener = addSpy.mock.calls[addSpy.mock.calls.length - 1][0];
      TestRenderer.act(() => {
        listener({ colorScheme: 'unspecified' });
      });
      expect(seen).toBeNull();
    } finally {
      getSpy.mockRestore();
      addSpy.mockRestore();
    }
  });

  it('passes light and dark through unchanged', () => {
    const spy = jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('dark');
    try {
      expect(readColorScheme()).toBe('dark');
    } finally {
      spy.mockRestore();
    }
  });

  it('defaults to fine pointer and hover capabilities on gtk and linux', () => {
    const { Platform } = require('react-native') as { Platform: { OS: string } };
    const realOS = Platform.OS;
    try {
      for (const os of ['gtk', 'linux']) {
        Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
        resetResponsiveCache();
        let seen: MediaQueryEnv | undefined;
        function Probe() {
          seen = useMediaEnv();
          return null;
        }
        TestRenderer.act(() => {
          TestRenderer.create(React.createElement(Probe));
        });
        expect(seen?.hover).toBe('hover');
        expect(seen?.anyHover).toBe('hover');
        expect(seen?.pointer).toBe('fine');
        expect(seen?.anyPointer).toBe('fine');
      }
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
      resetResponsiveCache();
    }
  });
});
