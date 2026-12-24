import { getReactNativePlatformOS } from '../dev';

/**
 * Generic font-family keywords. RN exposes no concept of "system serif"
 * / "system mono" / etc.; each platform registers concrete font names
 * that ship with the OS. We resolve the keyword to a per-platform face
 * name at the v7 transform boundary so a single CSS declaration produces
 * the right glyphs on iOS and Android.
 *
 * Picks below are conservative defaults; document any iOS-version /
 * Android-API gates inline. Update when a platform exposes a better
 * canonical face name through PlatformColor / fontVariant.
 */

const IOS_GENERICS: Record<string, string> = {
  // The bare "System" font follows the user-selected Dynamic Type face.
  'system-ui': 'System',
  'ui-sans-serif': 'System',
  'sans-serif': 'System',
  // No clean serif system face; Times New Roman ships on iOS since 2.0.
  serif: 'Times New Roman',
  'ui-serif': 'Times New Roman',
  // Mono: Menlo since iOS 7; SF Mono exists but isn't whitelisted for
  // arbitrary apps until iOS 14, so Menlo stays the safe default.
  monospace: 'Menlo',
  'ui-monospace': 'Menlo',
  // Rounded variant ships on iOS 13+ as "SF Pro Rounded"; fall back to
  // System on earlier versions (we target RN 0.85 which is iOS 15+, so
  // SF Pro Rounded is always available).
  'ui-rounded': 'SF Pro Rounded',
  // No platform cursive face; Snell Roundhand ships with the OS.
  cursive: 'Snell Roundhand',
  // No fantasy face; Papyrus is the loudest preinstalled choice.
  fantasy: 'Papyrus',
  // Apple Color Emoji is the only emoji face installed.
  emoji: 'Apple Color Emoji',
  // No platform math face; route to System and let the dev pick a
  // dedicated math font if needed.
  math: 'System',
  fangsong: 'PingFang SC',
};

const ANDROID_GENERICS: Record<string, string> = {
  'system-ui': 'sans-serif',
  'ui-sans-serif': 'sans-serif',
  'sans-serif': 'sans-serif',
  serif: 'serif',
  'ui-serif': 'serif',
  monospace: 'monospace',
  'ui-monospace': 'monospace',
  'ui-rounded': 'sans-serif',
  cursive: 'cursive',
  fantasy: 'cursive',
  emoji: 'sans-serif',
  math: 'serif',
  fangsong: 'serif',
};

const WINDOWS_GENERICS: Record<string, string> = {
  cursive: 'Segoe Script',
  emoji: 'Segoe UI Emoji',
  fangsong: 'FangSong',
  fantasy: 'Impact',
  math: 'Cambria Math',
  monospace: 'Consolas',
  'sans-serif': 'Segoe UI',
  serif: 'Times New Roman',
  'system-ui': 'Segoe UI',
  'ui-monospace': 'Consolas',
  'ui-rounded': 'Segoe UI',
  'ui-sans-serif': 'Segoe UI',
  'ui-serif': 'Times New Roman',
};

const GENERIC_KEYWORDS = new Set([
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
]);

let osCache: 'ios' | 'android' | 'windows' | 'unknown' | null = null;

function getPlatformOS(): 'ios' | 'android' | 'windows' | 'unknown' {
  if (osCache !== null) return osCache;
  const os = getReactNativePlatformOS();
  osCache =
    os === 'ios' ? 'ios' : os === 'android' ? 'android' : os === 'windows' ? 'windows' : 'unknown';
  return osCache;
}

/**
 * True when the identifier is a CSS generic font-family keyword.
 * Generic family names match ASCII-case-insensitively, so the input is
 * lowercased before lookup. Callers must NOT pass quoted strings;
 * quotes opt the family out of generic resolution by definition.
 */
export function isGenericFamily(name: string): boolean {
  return GENERIC_KEYWORDS.has(name.toLowerCase());
}

/**
 * Resolve a generic font-family keyword to the platform-specific face
 * name. Input is lowercased before lookup so `Sans-Serif` and
 * `SANS-SERIF` resolve identically. Returns the input string unchanged
 * when the keyword is unknown (defensive; callers gate on
 * {@link isGenericFamily} first).
 */
export function resolveGenericFamily(keyword: string): string {
  const os = getPlatformOS();
  const table =
    os === 'ios' ? IOS_GENERICS : os === 'windows' ? WINDOWS_GENERICS : ANDROID_GENERICS;
  return table[keyword.toLowerCase()] ?? keyword;
}

/** Test-only: reset the platform cache so subsequent calls re-detect. */
export function __resetGenericFamilyCacheForTest(): void {
  osCache = null;
}
