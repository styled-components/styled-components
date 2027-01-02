import { hasWarned, resetWarnOnce, warnOnce as baseWarnOnce, warnKey } from '../../utils/warnOnce';

const SC_FRAME = /styled-components[\\/](?:src|dist|native)[\\/]/;
const BUNDLE_FRAME = /\.bundle(?:\/|\?|:)/;
const INTRINSIC_FRAME = /\((?:native|<anonymous>)\)\s*$/;

/**
 * Walk an `Error().stack` and return the first frame that lives outside
 * styled-components' own source tree, or `null` when no recognizable user
 * frame is available.
 */
export function getUserCallSite(stack?: string | null): string | null {
  if (stack === undefined) {
    if (typeof Error === 'undefined') return null;
    stack = new Error().stack;
  }
  if (!stack) return null;
  const lines = stack.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.indexOf(' at ') === -1) continue;
    if (SC_FRAME.test(line)) continue;
    if (BUNDLE_FRAME.test(line)) continue;
    if (INTRINSIC_FRAME.test(line)) continue;
    if (line.indexOf('node:internal/') !== -1) continue;
    if (line.indexOf('node_modules/jest') !== -1) continue;
    if (line.indexOf('node_modules/@jest') !== -1) continue;
    return line.trim();
  }
  return null;
}

const WARN_SUPPRESSED_SYMBOL = Symbol.for('styled-components.native.warnSuppressed');

function getWarnSuppressed(): boolean {
  return (globalThis as Record<symbol, boolean | undefined>)[WARN_SUPPRESSED_SYMBOL] === true;
}

function setWarnSuppressed(value: boolean): void {
  (globalThis as Record<symbol, boolean | undefined>)[WARN_SUPPRESSED_SYMBOL] = value;
}

/** Suppresses native transform limitation warnings while running an internal probe such as `@supports`. */
export function runWithWarningsSuppressed<T>(fn: () => T): T {
  const prev = getWarnSuppressed();
  setWarnSuppressed(true);
  try {
    return fn();
  } finally {
    setWarnSuppressed(prev);
  }
}

/** Emits a deduplicated development warning annotated with the first user-code stack frame. */
export function warnOnce(code: string, message: string, dedupeSuffix?: string): void {
  if (!__DEV__) return;
  if (getWarnSuppressed()) return;
  if (hasWarned(warnKey(code, dedupeSuffix))) return;
  const callSite = getUserCallSite();
  const suffix = callSite === null ? '' : `\n    Called from: ${callSite}`;
  baseWarnOnce(code, message + suffix, dedupeSuffix);
}

/** Resets warning deduplication state for tests. */
export function resetWarningsForTest(): void {
  resetWarnOnce();
}

/** Warns when a `var(--name)` reference has no ancestor declaration and no fallback. */
export function warnIfNativeCssVar(prop: string, value: string): void {
  if (!__DEV__) return;
  const idx = value.indexOf('var(--');
  if (idx === -1) return;
  const end = value.indexOf(')', idx);
  const ref = end === -1 ? value.substring(idx) : value.substring(idx, end + 1);
  warnOnce(
    'native-css-var-unresolved',
    `\`${prop}: ${value}\` couldn't resolve ${ref}: no ancestor styled component declared it and no fallback was provided. Declare it on an ancestor (\`\${'--' + 'name'}: value;\`), pass a fallback (\`var(--name, default)\`), or use \`createTheme({ ... })\` for typed design tokens. See https://styled-components.com/docs/api#createtheme.`,
    prop + ':' + ref
  );
}

const SKEW_RE = /\bskew[XY]?\s*\(/;

let platformRef: { OS?: string } | null | undefined;

/** Returns `Platform.OS` from a cached `react-native` `Platform` reference, or `undefined` when unavailable. */
export function getReactNativePlatformOS(): string | undefined {
  if (platformRef === undefined) {
    try {
      platformRef = (require('react-native') as { Platform?: { OS?: string } }).Platform ?? null;
    } catch {
      platformRef = null;
    }
  }
  return platformRef?.OS;
}

/** Warns once in development if a `transform` value uses `skewX`, `skewY`, or `skew` on Android. */
export function warnIfAndroidSkew(value: unknown): void {
  if (!__DEV__) return;
  if (typeof value !== 'string') return;
  if (!SKEW_RE.test(value)) return;
  if (getReactNativePlatformOS() !== 'android') return;
  warnOnce(
    'native-android-skew',
    `\`skewX\` / \`skewY\` are ignored on Android (seen in transform: "${value}"). Android views support translation, rotation, and scale, but not skew. Use \`rotate\`, \`scale\`, or \`translate\` where Android must match. Tracked at https://github.com/facebook/react-native/issues/27649.`
  );
}

const IOS_GATED_FILTER_RE =
  /(?:^|[\s(])(blur|grayscale|saturate|contrast|hue-rotate|drop-shadow|invert|sepia)\s*\(/i;
const WINDOWS_FILTER_RE =
  /(?:^|[\s(])(blur|brightness|contrast|drop-shadow|grayscale|hue-rotate|invert|opacity|saturate|sepia)\s*\(/i;

/** Warns once when a `filter` value contains functions the active native host does not render by default. */
export function warnIfIosGatedFilter(value: string): void {
  if (!__DEV__) return;
  const os = getReactNativePlatformOS();
  if (os === 'windows') {
    if (!WINDOWS_FILTER_RE.test(value)) return;
    warnOnce(
      'native-filter-windows',
      `\`filter: ${value}\` has no effect on Windows in React Native; filter chains are not rendered there yet. Bake the effect into the source colors or use \`opacity\` as a separate property where Windows must match.`,
      value
    );
    return;
  }
  if (os !== 'ios' && os !== 'macos') return;
  if (!IOS_GATED_FILTER_RE.test(value)) return;
  const platform = os === 'macos' ? 'macOS' : 'iOS';
  const release = os === 'ios' ? ' in React Native 0.85' : '';
  warnOnce(
    os === 'macos' ? 'native-filter-macos-gated' : 'native-filter-ios-gated',
    `\`filter: ${value}\` includes effects ${platform} does not render${release} unless the app opts into the experimental release level; only \`brightness()\` and \`opacity()\` render by default. While the filter is present, ${platform} also stops blending descendants' \`mix-blend-mode\` against the backdrop. Bake the effect into the source colors, or keep blended descendants outside the filtered element.`,
    value
  );
}

/** Warns once when `vertical-align` is set on a native platform with no vertical text-alignment handler. */
export function warnIfUnsupportedVerticalAlign(value: string): void {
  if (!__DEV__) return;
  if (value === 'auto') return;
  const os = getReactNativePlatformOS();
  if (os !== 'ios' && os !== 'windows' && os !== 'macos' && os !== 'gtk') return;
  const platform =
    os === 'windows' ? 'Windows' : os === 'macos' ? 'macOS' : os === 'gtk' ? 'Linux (GTK)' : 'iOS';
  warnOnce(
    `native-vertical-align-${os}`,
    `\`vertical-align: ${value}\` has no effect on ${platform} \`<Text>\` or \`<TextInput>\` in React Native (no platform API; the prop only renders on Android and rn-web). For \`<Text>\`, wrap it in a View with \`justify-content: <flex-start | center | flex-end>\` to align glyphs within a fixed-height container. \`<TextInput>\` has no Text-level workaround; ${platform} positions the caret and content at the platform default.`,
    value
  );
}
