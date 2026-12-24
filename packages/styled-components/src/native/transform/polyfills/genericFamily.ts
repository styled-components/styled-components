import { getReactNativePlatformOS } from '../dev';

type GenericFamilyKeyword =
  | 'cursive'
  | 'emoji'
  | 'fangsong'
  | 'fantasy'
  | 'math'
  | 'monospace'
  | 'sans-serif'
  | 'serif'
  | 'system-ui'
  | 'ui-monospace'
  | 'ui-rounded'
  | 'ui-sans-serif'
  | 'ui-serif';

const IOS_GENERICS: Record<GenericFamilyKeyword, string> = {
  cursive: 'Snell Roundhand',
  emoji: 'Apple Color Emoji',
  fangsong: 'PingFang SC',
  fantasy: 'Papyrus',
  math: 'System',
  monospace: 'Menlo',
  'sans-serif': 'System',
  serif: 'Times New Roman',
  'system-ui': 'System',
  'ui-monospace': 'Menlo',
  'ui-rounded': 'SF Pro Rounded',
  'ui-sans-serif': 'System',
  'ui-serif': 'Times New Roman',
};

const ANDROID_GENERICS: Record<GenericFamilyKeyword, string> = {
  cursive: 'cursive',
  emoji: 'sans-serif',
  fangsong: 'serif',
  fantasy: 'cursive',
  math: 'serif',
  monospace: 'monospace',
  'sans-serif': 'sans-serif',
  serif: 'serif',
  'system-ui': 'sans-serif',
  'ui-monospace': 'monospace',
  'ui-rounded': 'sans-serif',
  'ui-sans-serif': 'sans-serif',
  'ui-serif': 'serif',
};

const LINUX_GENERICS: Record<GenericFamilyKeyword, string> = {
  cursive: 'cursive',
  emoji: 'emoji',
  fangsong: 'serif',
  fantasy: 'fantasy',
  math: 'math',
  monospace: 'monospace',
  'sans-serif': 'sans-serif',
  serif: 'serif',
  'system-ui': 'sans-serif',
  'ui-monospace': 'monospace',
  'ui-rounded': 'sans-serif',
  'ui-sans-serif': 'sans-serif',
  'ui-serif': 'serif',
};

const WINDOWS_GENERICS: Record<GenericFamilyKeyword, string> = {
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

const GENERIC_KEYWORDS: ReadonlySet<string> = new Set<GenericFamilyKeyword>([
  'cursive',
  'emoji',
  'fangsong',
  'fantasy',
  'math',
  'monospace',
  'sans-serif',
  'serif',
  'system-ui',
  'ui-monospace',
  'ui-rounded',
  'ui-sans-serif',
  'ui-serif',
]);

function isGenericFamilyKeyword(name: string): name is GenericFamilyKeyword {
  return GENERIC_KEYWORDS.has(name);
}

let osCache: 'android' | 'gtk' | 'ios' | 'linux' | 'macos' | 'unknown' | 'windows' | null = null;

function getPlatformOS(): 'android' | 'gtk' | 'ios' | 'linux' | 'macos' | 'unknown' | 'windows' {
  if (osCache !== null) return osCache;
  const os = getReactNativePlatformOS();
  osCache =
    os === 'ios' ||
    os === 'android' ||
    os === 'macos' ||
    os === 'windows' ||
    os === 'gtk' ||
    os === 'linux'
      ? os
      : 'unknown';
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
 * when the keyword is unknown.
 */
export function resolveGenericFamily(keyword: string): string {
  const lower = keyword.toLowerCase();
  if (!isGenericFamilyKeyword(lower)) return keyword;
  const os = getPlatformOS();
  const table =
    os === 'ios' || os === 'macos'
      ? IOS_GENERICS
      : os === 'windows'
        ? WINDOWS_GENERICS
        : os === 'gtk' || os === 'linux'
          ? LINUX_GENERICS
          : ANDROID_GENERICS;
  return table[lower];
}

/** Test-only: reset the platform cache so subsequent calls re-detect. */
export function __resetGenericFamilyCacheForTest(): void {
  osCache = null;
}
