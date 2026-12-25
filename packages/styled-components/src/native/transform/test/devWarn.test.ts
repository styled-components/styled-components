import { Platform } from 'react-native';
import {
  getReactNativePlatformOS,
  getUserCallSite,
  resetWarningsForTest,
  runWithWarningsSuppressed,
  warnIfAndroidSkew,
  warnIfIosGatedFilter,
  warnIfNativeCssVar,
  warnIfUnsupportedVerticalAlign,
  warnOnce,
} from '../dev';

describe('warnIfAndroidSkew', () => {
  const realOS = Platform.OS;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    Object.defineProperty(Platform, 'OS', { value: realOS, configurable: true });
  });

  function setPlatform(os: 'ios' | 'android' | 'web' | 'windows' | 'macos'): void {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  }

  it('warns once when transform contains skewX on Android', () => {
    setPlatform('android');
    warnIfAndroidSkew('skewX(-12deg) translateY(8px)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/skewX.*ignored on Android/);
  });

  it('warns when transform contains skewY on Android', () => {
    setPlatform('android');
    warnIfAndroidSkew('skewY(15deg)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('warns when transform uses the bare skew() shorthand on Android', () => {
    setPlatform('android');
    warnIfAndroidSkew('skew(10deg, 5deg)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('does NOT warn on iOS', () => {
    setPlatform('ios');
    warnIfAndroidSkew('skewX(-12deg)');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('does NOT warn on web', () => {
    setPlatform('web');
    warnIfAndroidSkew('skewX(-12deg)');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('does NOT warn for transforms without skew', () => {
    setPlatform('android');
    warnIfAndroidSkew('translateX(16px) rotate(45deg) scale(1.2)');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('does NOT match unrelated identifiers ending in skew', () => {
    setPlatform('android');
    // Hypothetical custom prop / arbitrary string. The regex anchors on
    // a word boundary + skew + (X|Y|nothing) + `(`, so this should not
    // trigger.
    warnIfAndroidSkew('myskewfn(1)');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('does NOT warn for non-string values', () => {
    setPlatform('android');
    warnIfAndroidSkew(undefined);
    warnIfAndroidSkew(null);
    warnIfAndroidSkew([{ skewX: '-12deg' }] as unknown);
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('warns at most once across many calls on Android', () => {
    setPlatform('android');
    warnIfAndroidSkew('skewX(-12deg)');
    warnIfAndroidSkew('skewY(15deg)');
    warnIfAndroidSkew('skew(5deg)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

describe('warnIfUnsupportedVerticalAlign', () => {
  const realOS = Platform.OS;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    Object.defineProperty(Platform, 'OS', { value: realOS, configurable: true });
  });

  function setPlatform(os: 'ios' | 'android' | 'web' | 'windows' | 'macos'): void {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  }

  it('warns when middle is set on iOS', () => {
    setPlatform('ios');
    warnIfUnsupportedVerticalAlign('middle');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/`vertical-align: middle` has no effect on iOS/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/`<Text>` or `<TextInput>`/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/wrap it in a View with `justify-content/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/`<TextInput>` has no Text-level workaround/);
  });

  it('warns for top and bottom too', () => {
    setPlatform('ios');
    warnIfUnsupportedVerticalAlign('top');
    warnIfUnsupportedVerticalAlign('bottom');
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it('does NOT warn for the default `auto` value', () => {
    setPlatform('ios');
    warnIfUnsupportedVerticalAlign('auto');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('does NOT warn on Android', () => {
    setPlatform('android');
    warnIfUnsupportedVerticalAlign('middle');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('warns when middle is set on Windows', () => {
    setPlatform('windows');
    warnIfUnsupportedVerticalAlign('middle');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/`vertical-align: middle` has no effect on Windows/);
  });

  it('warns when middle is set on macOS', () => {
    setPlatform('macos');
    warnIfUnsupportedVerticalAlign('middle');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/`vertical-align: middle` has no effect on macOS/);
  });

  it('does NOT warn on web', () => {
    setPlatform('web');
    warnIfUnsupportedVerticalAlign('middle');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('dedupes per value so each distinct value warns once', () => {
    setPlatform('ios');
    warnIfUnsupportedVerticalAlign('middle');
    warnIfUnsupportedVerticalAlign('middle');
    warnIfUnsupportedVerticalAlign('bottom');
    warnIfUnsupportedVerticalAlign('bottom');
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });
});

describe('warnIfIosGatedFilter and getReactNativePlatformOS', () => {
  const realOS = Platform.OS;
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
    Object.defineProperty(Platform, 'OS', { value: realOS, configurable: true });
  });

  function setPlatform(os: 'ios' | 'android' | 'web' | 'windows' | 'macos'): void {
    Object.defineProperty(Platform, 'OS', { value: os, configurable: true });
  }

  // Filter Effects 1, 5: "Name: filter / Value: none | <filter-value-list> /
  // Initial: none". iOS and macOS gate non-brightness/opacity functions behind
  // the experimental release level; Windows does not render filter chains yet.
  it('warns on gated filter functions on iOS and macOS, but not brightness() or opacity()', () => {
    setPlatform('ios');
    warnIfIosGatedFilter('blur(4px)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/iOS does not render/);

    setPlatform('macos');
    warnIfIosGatedFilter('blur(4px)');
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[1][0]).toMatch(/macOS does not render/);

    warnSpy.mockClear();
    warnIfIosGatedFilter('brightness(1.2) opacity(0.8)');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('warns on any filter function chain on Windows, including brightness(), and ignores none', () => {
    setPlatform('windows');
    warnIfIosGatedFilter('blur(4px)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/`filter: blur\(4px\)` has no effect on Windows/);

    warnIfIosGatedFilter('brightness(1.2)');
    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls[1][0]).toMatch(
      /`filter: brightness\(1\.2\)` has no effect on Windows/
    );

    warnIfIosGatedFilter('none');
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it('does NOT warn on Android, web, gtk, or linux', () => {
    setPlatform('android');
    warnIfIosGatedFilter('blur(4px)');
    setPlatform('web');
    warnIfIosGatedFilter('blur(4px)');
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'gtk' });
    warnIfIosGatedFilter('blur(4px) drop-shadow(0 2px 4px black)');
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'linux' });
    warnIfIosGatedFilter('blur(4px)');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('warns on vertical-align on gtk, but not on generic linux', () => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'gtk' });
    warnIfUnsupportedVerticalAlign('middle');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/Linux \(GTK\)/);

    warnSpy.mockClear();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'linux' });
    warnIfUnsupportedVerticalAlign('middle');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('reads dynamic Platform.OS updates without re-resolving react-native Platform', () => {
    const rn = require('react-native');
    const realPlatform = Platform;
    let platformGetterCalls = 0;
    const descriptor = Object.getOwnPropertyDescriptor(rn, 'Platform');
    Object.defineProperty(rn, 'Platform', {
      configurable: true,
      get() {
        platformGetterCalls++;
        return realPlatform;
      },
    });
    try {
      Object.defineProperty(realPlatform, 'OS', { configurable: true, value: 'ios' });
      expect(getReactNativePlatformOS()).toBe('ios');
      Object.defineProperty(realPlatform, 'OS', { configurable: true, value: 'windows' });
      expect(getReactNativePlatformOS()).toBe('windows');
      Object.defineProperty(realPlatform, 'OS', { configurable: true, value: 'android' });
      expect(getReactNativePlatformOS()).toBe('android');
      expect(platformGetterCalls).toBeLessThanOrEqual(1);
    } finally {
      if (descriptor) Object.defineProperty(rn, 'Platform', descriptor);
    }
  });
});

describe('warnIfNativeCssVar', () => {
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('warns when a var() reference is unresolved at render time', () => {
    warnIfNativeCssVar('color', 'var(--brand)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy.mock.calls[0][0]).toMatch(/var\(--brand\)/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/Declare it on an ancestor/);
    expect(warnSpy.mock.calls[0][0]).toMatch(/createTheme/);
  });

  it('warns once per (prop, ref) pair', () => {
    warnIfNativeCssVar('color', 'var(--brand)');
    warnIfNativeCssVar('color', 'var(--brand)');
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });

  it('warns separately for different var() references', () => {
    warnIfNativeCssVar('color', 'var(--brand)');
    warnIfNativeCssVar('color', 'var(--accent)');
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });

  it('does NOT warn for declarations without var()', () => {
    warnIfNativeCssVar('color', '#fff');
    warnIfNativeCssVar('padding', '10px');
    warnIfNativeCssVar('margin', '0 16px');
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it('does NOT warn for createTheme sentinel values', () => {
    warnIfNativeCssVar('color', '\0sc:colors.fg:#000');
    expect(warnSpy).not.toHaveBeenCalled();
  });
});

describe('warning call-site picker', () => {
  it('picks the first user-code frame from a typical stack', () => {
    const stack = [
      'Error',
      '    at warnOnce (/repo/packages/styled-components/src/native/transform/dev.ts:60:5)',
      '    at warnIfAndroidSkew (/repo/packages/styled-components/src/native/transform/dev.ts:90:3)',
      '    at transformDecl (/repo/packages/styled-components/src/native/transform/index.ts:81:7)',
      '    at transformPair (/repo/packages/styled-components/src/models/compileNative.ts:1004:21)',
      '    at Tile (/Users/me/app/widgets/TransformPlayground.tsx:42:10)',
      '    at React (/Users/me/app/node_modules/react-dom/index.js:1:1)',
    ].join('\n');
    expect(getUserCallSite(stack)).toBe(
      'at Tile (/Users/me/app/widgets/TransformPlayground.tsx:42:10)'
    );
  });

  it('skips both src and dist styled-components paths', () => {
    const stack = [
      'Error',
      '    at warnOnce (/dist/styled-components/dist/dev.js:8:5)',
      '    at transformDecl (/dist/styled-components/native/dist/transform.js:10:1)',
      '    at userComponent (/Users/me/app/Card.tsx:5:1)',
    ].join('\n');
    expect(getUserCallSite(stack)).toBe('at userComponent (/Users/me/app/Card.tsx:5:1)');
  });

  it('returns null when only SC frames are present', () => {
    const stack = [
      'Error',
      '    at warnOnce (/repo/packages/styled-components/src/native/transform/dev.ts:60:5)',
      '    at warnIfAndroidSkew (/repo/packages/styled-components/src/native/transform/dev.ts:90:3)',
    ].join('\n');
    expect(getUserCallSite(stack)).toBeNull();
  });

  it('skips node:internal/ frames', () => {
    const stack = [
      'Error',
      '    at warnOnce (/repo/packages/styled-components/src/native/transform/dev.ts:60:5)',
      '    at process.processTicksAndRejections (node:internal/process/task_queues:96:5)',
      '    at userCallSite (/Users/me/app/main.ts:1:1)',
    ].join('\n');
    expect(getUserCallSite(stack)).toBe('at userCallSite (/Users/me/app/main.ts:1:1)');
  });

  it('returns null on a malformed stack with no frames', () => {
    expect(getUserCallSite('Error\n    nothing here\n    junk')).toBeNull();
  });

  it('skips Metro/Hermes bundle frames where source info is not yet symbolicated', () => {
    // Real shape from Metro dev on Android: every frame URL points into
    // the concatenated entry.bundle with line:col offsets, function name
    // is reported as "anonymous". These frames are useless without
    // sourcemap resolution, which we can't do synchronously; fall through
    // to null so the warning omits the noisy "Called from:" suffix.
    const stack = [
      'Error',
      '    at warnOnce (http://10.0.2.2:8081/entry.bundle/?platform=android:148000:5)',
      '    at warnIfAndroidSkew (http://10.0.2.2:8081/entry.bundle/?platform=android:148100:3)',
      '    at anonymous (http://10.0.2.2:8081/node_modules/expo-router/entry.bundle/?platform=android:148330:24)',
    ].join('\n');
    expect(getUserCallSite(stack)).toBeNull();
  });

  it('does not skip a real source path that happens to mention bundle in a directory name', () => {
    // Defensive: bundleFrame regex is anchored on `.bundle/`, `.bundle?`,
    // or `.bundle:` so a project directory called `bundles/` or `dist-bundle/`
    // shouldn't be filtered.
    const stack = [
      'Error',
      '    at warnOnce (/repo/packages/styled-components/src/native/transform/dev.ts:60:5)',
      '    at userComponent (/Users/me/bundles/app/Card.tsx:5:1)',
    ].join('\n');
    expect(getUserCallSite(stack)).toBe('at userComponent (/Users/me/bundles/app/Card.tsx:5:1)');
  });
});

describe('cross-bundle warnSuppressed singleton', () => {
  it('stores suppression state on globalThis via Symbol.for', () => {
    const sym = Symbol.for('styled-components.native.warnSuppressed');
    const g = globalThis as Record<symbol, boolean | undefined>;
    expect(g[sym]).toBeFalsy();
    runWithWarningsSuppressed(() => {
      expect(g[sym]).toBe(true);
    });
    expect(g[sym]).toBe(false);
  });

  it('honors external globalThis suppression when warnOnce runs', () => {
    resetWarningsForTest();
    const sym = Symbol.for('styled-components.native.warnSuppressed');
    const g = globalThis as Record<symbol, boolean | undefined>;
    const spy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const prev = g[sym];
    g[sym] = true;
    try {
      warnOnce('test-cross-bundle-suppressed', 'should not print');
      expect(spy).not.toHaveBeenCalled();
    } finally {
      g[sym] = prev;
      spy.mockRestore();
    }
  });
});
