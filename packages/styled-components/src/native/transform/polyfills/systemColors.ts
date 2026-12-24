import { getReactNativePlatformOS } from '../dev';

type PlatformColorFn = (...names: string[]) => unknown;
type PlatformOS = 'android' | 'ios' | 'unknown' | 'windows';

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
  return os === 'ios' || os === 'android' || os === 'windows' ? os : 'unknown';
}

const SYSTEM_COLOR_LITERAL: Record<string, string> = {
  accentcolortext: '#ffffff',
  highlighttext: 'light-dark(#000000, #ffffff)',
};

const IOS_SYSTEM_COLOR_LITERAL: Record<string, string> = {
  marktext: '#000000',
  selecteditemtext: '#ffffff',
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

const WINDOWS_SYSTEM_COLOR_PLATFORM: Record<string, readonly string[]> = {
  accentcolor: ['AccentFillColorDefault', 'Accent'],
  accentcolortext: ['TextOnAccentFillColorPrimary'],
  activetext: ['HyperlinkButtonForegroundPointerOver', 'AccentDark1', 'Hotlight'],
  buttonborder: ['ControlStrongStrokeColorDefault', 'ButtonBorderBrush'],
  buttonface: ['ButtonBackground', 'ButtonFace'],
  buttontext: ['ButtonForeground', 'ButtonText'],
  canvas: ['SolidBackgroundFillColorBase', 'Background'],
  canvastext: ['TextFillColorPrimary', 'Foreground'],
  field: ['ControlFillColorDefault', 'Background'],
  fieldtext: ['TextFillColorPrimary', 'Foreground'],
  graytext: ['TextFillColorDisabled', 'GrayText'],
  highlight: ['Highlight', 'Accent'],
  highlighttext: ['HighlightText', 'TextOnAccentFillColorPrimary'],
  linktext: ['HyperlinkButtonForeground', 'Hotlight', 'Accent'],
  mark: ['AccentLight2', 'Highlight'],
  marktext: ['TextOnAccentFillColorPrimary', 'HighlightText'],
  selecteditem: ['Highlight', 'Accent'],
  selecteditemtext: ['HighlightText', 'TextOnAccentFillColorPrimary'],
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
  ...Object.keys(ANDROID_SYSTEM_COLOR_LITERAL),
  ...Object.keys(IOS_SYSTEM_COLOR_PLATFORM),
  ...Object.keys(ANDROID_SYSTEM_COLOR_PLATFORM),
  ...Object.keys(WINDOWS_SYSTEM_COLOR_PLATFORM),
]);

function isSystemColorKey(key: string): boolean {
  return SYSTEM_COLOR_KEYS.has(key);
}

/** True for CSS system color identifiers and deprecated aliases (ASCII case-insensitive). */
export function isCssSystemColorKeyword(ident: string): boolean {
  return isSystemColorKey(ident.toLowerCase());
}

/** Resolves a CSS system color keyword to the host platform's `PlatformColor` or literal fallback. */
export function getSystemColorPlatformColor(keyword: string): unknown | null {
  const key = keyword.toLowerCase();
  if (!isSystemColorKey(key)) return null;
  const alias = DEPRECATED_SYSTEM_COLOR_ALIAS[key];
  const canonical = alias ?? key;
  const os = getPlatformOS();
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
