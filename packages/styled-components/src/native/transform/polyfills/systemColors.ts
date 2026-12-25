import { getReactNativePlatformOS } from '../dev';

type PlatformColorFn = (...names: string[]) => unknown;
type PlatformOS = 'android' | 'gtk' | 'ios' | 'macos' | 'unknown' | 'windows';

let platformColor: PlatformColorFn | null | undefined;

function getPlatformColor(): PlatformColorFn | null {
  if (platformColor !== undefined) return platformColor;
  try {
    const rn = require('react-native') as { PlatformColor?: PlatformColorFn };
    platformColor = typeof rn.PlatformColor === 'function' ? rn.PlatformColor : null;
  } catch {
    platformColor = null;
  }
  return platformColor;
}

function getPlatformOS(): PlatformOS {
  const os = getReactNativePlatformOS();
  return os === 'ios' || os === 'android' || os === 'macos' || os === 'windows' || os === 'gtk'
    ? os
    : 'unknown';
}

const SYSTEM_COLOR_LITERAL: Record<string, string> = {
  accentcolortext: '#ffffff',
  highlighttext: 'light-dark(#000000, #ffffff)',
};

const IOS_SYSTEM_COLOR_LITERAL: Record<string, string> = {
  marktext: '#000000',
  selecteditemtext: '#ffffff',
};

const MACOS_SYSTEM_COLOR_LITERAL: Record<string, string> = {
  accentcolortext: '#ffffff',
  marktext: '#000000',
};

const GTK_SYSTEM_COLOR_LITERAL: Record<string, string> = {
  graytext: 'light-dark(#5e5c64, #9a9996)',
  visitedtext: 'light-dark(#613583, #dc8add)',
};

const ANDROID_SYSTEM_COLOR_LITERAL: Record<string, string> = {
  graytext: 'light-dark(#6e6e6e, #8e8e93)',
};

const SYSTEM_COLOR_PLATFORM: Record<string, readonly string[]> = {
  accentcolor: ['systemBlue', '?attr/colorAccent', '?attr/colorControlActivated'],
  activetext: ['systemRed', '?attr/colorAccent', '@android:color/holo_red_dark'],
  buttonborder: ['separator', '?attr/colorControlNormal'],
  buttonface: ['systemFill', '?attr/colorButtonNormal'],
  buttontext: ['label', '?attr/colorForeground'],
  canvas: ['systemBackground', '?attr/colorBackground'],
  canvastext: ['label', '?attr/colorForeground'],
  field: ['secondarySystemBackground', '?attr/colorBackgroundFloating', '?attr/colorBackground'],
  fieldtext: ['label', '?attr/colorForeground'],
  graytext: ['secondaryLabel', '?attr/textColorSecondary', '?attr/colorForeground'],
  highlight: ['quaternarySystemFill', '?attr/colorControlHighlight'],
  linktext: ['link', '?attr/textColorLink'],
  mark: ['systemYellow', '@android:color/holo_orange_light'],
  selecteditem: [
    'AccentColor',
    'systemBlue',
    '?attr/colorActivatedHighlight',
    '?attr/colorControlActivated',
    '?attr/colorAccent',
  ],
  visitedtext: ['systemPurple', '@android:color/holo_purple'],
};

const IOS_SYSTEM_COLOR_PLATFORM: Record<string, readonly string[]> = {
  graytext: ['secondaryLabel'],
};

const ANDROID_SYSTEM_COLOR_PLATFORM: Record<string, readonly string[]> = {
  marktext: ['@android:color/black'],
  selecteditemtext: ['?attr/colorForeground', '@android:color/black'],
};

const MACOS_SYSTEM_COLOR_PLATFORM: Record<string, readonly string[]> = {
  accentcolor: ['controlAccentColor', 'systemBlueColor'],
  activetext: ['systemRedColor'],
  buttonborder: ['separatorColor'],
  buttonface: ['controlColor'],
  buttontext: ['controlTextColor'],
  canvas: ['windowBackgroundColor'],
  canvastext: ['labelColor'],
  field: ['textBackgroundColor'],
  fieldtext: ['textColor'],
  graytext: ['disabledControlTextColor', 'secondaryLabelColor'],
  highlight: ['selectedTextBackgroundColor'],
  highlighttext: ['selectedTextColor'],
  linktext: ['linkColor'],
  mark: ['findHighlightColor', 'systemYellowColor'],
  selecteditem: ['selectedContentBackgroundColor', 'controlAccentColor'],
  selecteditemtext: ['alternateSelectedControlTextColor'],
  visitedtext: ['systemPurpleColor'],
};

const GTK_SYSTEM_COLOR_PLATFORM: Record<string, readonly string[]> = {
  accentcolor: ['accent-bg-color'],
  accentcolortext: ['accent-fg-color'],
  activetext: ['error-color', 'destructive-color'],
  buttonborder: ['headerbar-border-color', 'shade-color'],
  buttonface: ['card-bg-color', 'window-bg-color'],
  buttontext: ['card-fg-color', 'window-fg-color'],
  canvas: ['window-bg-color'],
  canvastext: ['window-fg-color'],
  field: ['view-bg-color'],
  fieldtext: ['view-fg-color'],
  highlight: ['accent-bg-color'],
  highlighttext: ['accent-fg-color'],
  linktext: ['accent-color'],
  mark: ['warning-bg-color', 'yellow-3'],
  marktext: ['warning-fg-color'],
  selecteditem: ['accent-bg-color'],
  selecteditemtext: ['accent-fg-color'],
};

const WINDOWS_SYSTEM_COLOR_PLATFORM: Record<string, readonly string[]> = {
  accentcolor: ['Accent'],
  accentcolortext: ['TextContrastWithHigh', 'HighlightText'],
  activetext: ['AccentDark1', 'Hotlight'],
  buttonborder: ['NonTextMedium', 'Foreground'],
  buttonface: ['Background', 'ButtonFace'],
  buttontext: ['Foreground', 'ButtonText'],
  canvas: ['Background', 'Window'],
  canvastext: ['Foreground', 'WindowText'],
  field: ['Background', 'PageBackground'],
  fieldtext: ['Foreground', 'WindowText'],
  graytext: ['GrayText', 'TextMedium'],
  highlight: ['Highlight', 'Accent'],
  highlighttext: ['HighlightText', 'TextContrastWithHigh'],
  linktext: ['Hotlight', 'Accent'],
  mark: ['AccentLight2', 'Highlight'],
  marktext: ['TextHigh', 'Foreground'],
  selecteditem: ['Highlight', 'Accent'],
  selecteditemtext: ['HighlightText', 'TextContrastWithHigh'],
  visitedtext: ['AccentDark2', 'Hotlight'],
};

const DEPRECATED_SYSTEM_COLOR_ALIAS: Record<string, string> = {
  activeborder: 'buttonborder',
  activecaption: 'canvastext',
  appworkspace: 'canvas',
  background: 'canvas',
  buttonhighlight: 'buttonface',
  buttonshadow: 'buttonface',
  captiontext: 'canvastext',
  inactiveborder: 'buttonborder',
  inactivecaption: 'canvas',
  inactivecaptiontext: 'graytext',
  infobackground: 'canvas',
  infotext: 'canvastext',
  menu: 'canvas',
  menutext: 'canvastext',
  scrollbar: 'canvas',
  threeddarkshadow: 'buttonborder',
  threedface: 'buttonface',
  threedhighlight: 'buttonborder',
  threedlightshadow: 'buttonborder',
  threedshadow: 'buttonborder',
  window: 'canvas',
  windowframe: 'buttonborder',
  windowtext: 'canvastext',
};

const SYSTEM_COLOR_KEYS = new Set<string>([
  ...Object.keys(SYSTEM_COLOR_PLATFORM),
  ...Object.keys(DEPRECATED_SYSTEM_COLOR_ALIAS),
  ...Object.keys(SYSTEM_COLOR_LITERAL),
  ...Object.keys(IOS_SYSTEM_COLOR_LITERAL),
  ...Object.keys(MACOS_SYSTEM_COLOR_LITERAL),
  ...Object.keys(ANDROID_SYSTEM_COLOR_LITERAL),
  ...Object.keys(GTK_SYSTEM_COLOR_LITERAL),
  ...Object.keys(IOS_SYSTEM_COLOR_PLATFORM),
  ...Object.keys(MACOS_SYSTEM_COLOR_PLATFORM),
  ...Object.keys(ANDROID_SYSTEM_COLOR_PLATFORM),
  ...Object.keys(GTK_SYSTEM_COLOR_PLATFORM),
  ...Object.keys(WINDOWS_SYSTEM_COLOR_PLATFORM),
]);

function isSystemColorKey(key: string): boolean {
  return SYSTEM_COLOR_KEYS.has(key);
}

/** True for CSS system color identifiers and deprecated aliases (ASCII case-insensitive). */
export function isCssSystemColorKeyword(ident: string): boolean {
  return isSystemColorKey(ident.toLowerCase());
}

function isAsciiLetter(c: number): boolean {
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
}

function isIdentChar(c: number): boolean {
  return isAsciiLetter(c) || (c >= 0x30 && c <= 0x39) || c === 0x2d || c === 0x5f;
}

/**
 * Single-pass linear scan for CSS system color keywords outside quoted strings.
 * Returns `null` when no system color keyword is present, `{ hasObject: false,
 * stringSubstituted }` when every system color resolves to a string (such as
 * `light-dark(...)`), or `{ hasObject: true, stringSubstituted: '' }` when at
 * least one system color resolves to a `PlatformColor` object.
 */
export function scanSystemColorsInValue(
  value: string
): { hasObject: boolean; stringSubstituted: string } | null {
  let hasObject = false;
  let hasString = false;
  let out = '';
  let lastCopy = 0;
  const len = value.length;

  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if (c === 0x22 || c === 0x27) {
      const quote = c;
      i++;
      while (i < len) {
        const d = value.charCodeAt(i);
        if (d === 0x5c) {
          i += 2;
          continue;
        }
        if (d === quote) break;
        i++;
      }
      continue;
    }
    if (!isAsciiLetter(c)) continue;
    if (i > 0) {
      const prev = value.charCodeAt(i - 1);
      if (isIdentChar(prev) || prev === 0x23) continue;
    }
    let end = i + 1;
    while (end < len && isIdentChar(value.charCodeAt(end))) end++;
    if (end < len && value.charCodeAt(end) === 0x28) {
      if (end - i === 3 && value.slice(i, end).toLowerCase() === 'url') {
        let depth = 1;
        let j = end + 1;
        while (j < len && depth > 0) {
          const ch = value.charCodeAt(j);
          if (ch === 0x5c) {
            j += 2;
            continue;
          }
          if (ch === 0x22 || ch === 0x27) {
            const quote = ch;
            j++;
            while (j < len) {
              const d = value.charCodeAt(j);
              if (d === 0x5c) {
                j += 2;
                continue;
              }
              if (d === quote) {
                j++;
                break;
              }
              j++;
            }
            continue;
          }
          if (ch === 0x28) depth++;
          else if (ch === 0x29) depth--;
          j++;
        }
        i = j - 1;
        continue;
      }
      i = end;
      continue;
    }
    const wordLen = end - i;
    if (wordLen >= 4 && wordLen <= 19) {
      const resolved = getSystemColorPlatformColor(value.slice(i, end));
      if (resolved !== null) {
        if (typeof resolved === 'string') {
          hasString = true;
          if (!hasObject) {
            out += value.slice(lastCopy, i) + resolved;
            lastCopy = end;
          }
        } else {
          hasObject = true;
        }
      }
    }
    i = end - 1;
  }

  if (!hasObject && !hasString) return null;
  if (hasObject) return { hasObject: true, stringSubstituted: '' };
  return { hasObject: false, stringSubstituted: out + value.slice(lastCopy) };
}

/**
 * Resolve a `light-dark(a, b)` string against the current host color scheme when
 * embedding a system color inside an RN object-array style (where `buildResolver`
 * cannot run on nested fields).
 */
export function resolveLightDarkForObjectColor(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed.toLowerCase().startsWith('light-dark(') || !trimmed.endsWith(')')) {
    return value;
  }
  const inner = trimmed.slice('light-dark('.length, -1);
  let depth = 0;
  let commaIdx = -1;
  for (let i = 0; i < inner.length; i++) {
    const c = inner.charCodeAt(i);
    if (c === 0x28) depth++;
    else if (c === 0x29) depth--;
    else if (c === 0x2c && depth === 0) {
      commaIdx = i;
      break;
    }
  }
  if (commaIdx === -1) return value;
  let scheme: string | null | undefined;
  try {
    const rn = require('react-native') as {
      Appearance?: { getColorScheme?: () => string | null | undefined };
    };
    scheme = rn.Appearance?.getColorScheme?.();
  } catch {
    scheme = 'light';
  }
  return (scheme === 'dark' ? inner.slice(commaIdx + 1) : inner.slice(0, commaIdx)).trim();
}

/** Resolves a CSS system color keyword to the host platform's `PlatformColor` or literal fallback. */
export function getSystemColorPlatformColor(keyword: string): unknown | null {
  const key = keyword.toLowerCase();
  if (!isSystemColorKey(key)) return null;
  const alias = DEPRECATED_SYSTEM_COLOR_ALIAS[key];
  const canonical = alias ?? key;
  const os = getPlatformOS();
  if (os === 'macos') {
    const macLiteral = MACOS_SYSTEM_COLOR_LITERAL[canonical];
    if (macLiteral !== undefined) return macLiteral;
    const macNames = MACOS_SYSTEM_COLOR_PLATFORM[canonical];
    if (macNames !== undefined) {
      const PlatformColor = getPlatformColor();
      return PlatformColor === null ? null : PlatformColor(...macNames);
    }
  }
  if (os === 'gtk') {
    const gtkLiteral = GTK_SYSTEM_COLOR_LITERAL[canonical];
    if (gtkLiteral !== undefined) return gtkLiteral;
    const gtkNames = GTK_SYSTEM_COLOR_PLATFORM[canonical];
    if (gtkNames !== undefined) {
      const PlatformColor = getPlatformColor();
      return PlatformColor === null ? null : PlatformColor(...gtkNames);
    }
    return SYSTEM_COLOR_LITERAL[canonical] ?? null;
  }
  if (os === 'windows') {
    const winNames = WINDOWS_SYSTEM_COLOR_PLATFORM[canonical];
    if (winNames !== undefined) {
      const PlatformColor = getPlatformColor();
      return PlatformColor === null ? null : PlatformColor(...winNames);
    }
    return SYSTEM_COLOR_LITERAL[canonical] ?? null;
  }
  const literal =
    (os === 'ios'
      ? IOS_SYSTEM_COLOR_LITERAL[canonical]
      : os === 'android'
        ? ANDROID_SYSTEM_COLOR_LITERAL[canonical]
        : undefined) ?? SYSTEM_COLOR_LITERAL[canonical];
  if (literal !== undefined) return literal;
  const names =
    (os === 'ios'
      ? IOS_SYSTEM_COLOR_PLATFORM[canonical]
      : os === 'android'
        ? ANDROID_SYSTEM_COLOR_PLATFORM[canonical]
        : undefined) ?? SYSTEM_COLOR_PLATFORM[canonical];
  if (names === undefined) return null;
  const PlatformColor = getPlatformColor();
  return PlatformColor === null ? null : PlatformColor(...names);
}
