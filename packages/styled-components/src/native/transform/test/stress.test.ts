/**
 * Stress tests for the transform and native compiler caches: large and
 * repeated inputs, checked by output, cost growth, and cache identity.
 */

import { toNativeStyles, resetNativeStyleCache } from '../../../models/compileNative';
import { expectLinearGrowth } from '../../../test/growth';
import { transformDecl } from '../index';

// Minimal StyleSheet stub;create() just returns the object wrapped.
const MOCK_SHEET = {
  create: <T extends Record<string, any>>(styles: T) => styles,
  hairlineWidth: 1,
  absoluteFill: {},
  absoluteFillObject: {},
  flatten: (s: any) => s,
  compose: () => ({}),
} as any;

function heapUsedMB(): number {
  if (typeof process !== 'undefined' && process.memoryUsage) {
    return process.memoryUsage().heapUsed / 1024 / 1024;
  }
  return 0;
}

describe('transform stress;cache bounds driven by measurement', () => {
  beforeEach(() => resetNativeStyleCache());

  it('transformDecl handles 20k unique (prop, value) pairs without throwing', () => {
    const start = heapUsedMB();
    for (let i = 0; i < 20_000; i++) {
      transformDecl('margin', `${i}px`);
    }
    const delta = heapUsedMB() - start;
    // No hard upper bound;we want this value visible in CI logs for tuning.
    console.log(`[stress] 20k unique transformDecl pairs Δheap: ${delta.toFixed(2)} MB`);
    expect(true).toBe(true);
  });

  it('transformDecl handles 50k repeated (prop, value) pairs;heap stays bounded', () => {
    // Warm the camelize + shorthand code paths once.
    transformDecl('margin', '10px');
    const start = heapUsedMB();
    for (let i = 0; i < 50_000; i++) {
      transformDecl('margin', '10px');
    }
    const delta = heapUsedMB() - start;
    console.log(`[stress] 50k repeated transformDecl pairs Δheap: ${delta.toFixed(2)} MB`);
    // `transformDecl` itself is uncached;each call allocates a result
    // object. The real cache is in `compileNative.transformPair`
    // (keyed by prop+value). So heap growth proportional to call count
    // is EXPECTED here; what we're checking is that it scales roughly
    // linearly without a leak or cache pathology.
    expect(delta).toBeLessThan(100); // 2 KB/call budget × 50k = 100 MB ceiling
  });

  it('tokenizes a 1MB single declaration value without OOM', () => {
    const huge = 'a'.repeat(1_000_000);
    const out = transformDecl('fontFamily', huge);
    expect(out.fontFamily).toBeDefined();
  });

  it.each<[string, (escapes: number) => string]>([
    ['a quoted', n => `"${'\\41 '.repeat(n)}"`],
    ['an unquoted', n => '\\41 '.repeat(n)],
  ])('decodes %s family holding 250k escapes in linear time', (_label, familyOf) => {
    const decode = (family: string) => transformDecl('fontFamily', family);

    expect(decode(familyOf(250_000)).fontFamily).toBe('A'.repeat(250_000));
    expectLinearGrowth(250_000, familyOf, decode);
  });

  it('handles 10k distinct shorthand values (margin: Npx)', () => {
    for (let i = 0; i < 10_000; i++) {
      expect(transformDecl('margin', `${i}px ${i + 1}px`)).toEqual({
        marginBottom: i,
        marginLeft: i + 1,
        marginRight: i + 1,
        marginTop: i,
      });
    }
  });

  it('toNativeStyles returns the cached object for every repeated CSS string', () => {
    const cssStrings = Array.from(
      { length: 150 },
      (_, i) => `padding: ${i}px; color: rgb(${i}, 0, 0);`
    );
    const first = cssStrings.map(css => toNativeStyles(css, MOCK_SHEET));
    for (let pass = 0; pass < 10; pass++) {
      cssStrings.forEach((css, i) => expect(toNativeStyles(css, MOCK_SHEET)).toBe(first[i]));
    }
  });

  it('toNativeStyles evicts the oldest entry past the cache ceiling and keeps recent ones', () => {
    const cssOf = (i: number) => `padding: ${i}px; margin: ${i}px;`;
    const oldest = toNativeStyles(cssOf(0), MOCK_SHEET);
    for (let i = 1; i < 1_999; i++) {
      toNativeStyles(cssOf(i), MOCK_SHEET);
    }
    const recent = toNativeStyles(cssOf(1_999), MOCK_SHEET);

    expect(toNativeStyles(cssOf(1_999), MOCK_SHEET)).toBe(recent);

    const recompiled = toNativeStyles(cssOf(0), MOCK_SHEET);
    expect(recompiled).not.toBe(oldest);
    expect(recompiled).toEqual(oldest);
  });
});
