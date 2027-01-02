import React from 'react';
import { ColorValue, Text, TextProps, useColorScheme } from 'react-native';

const GLYPHS: Record<string, string> = {
  'chevron-down': '\u25BE',
  'fast-forward': '\u00BB',
  'fast-rewind': '\u00AB',
  pause: '\u275A\u275A',
  'play-arrow': '\u25B6',
};

interface IconProps extends TextProps {
  color?: ColorValue;
  name: string;
  size?: number;
}

function resolveColor(color: ColorValue | undefined, isDark: boolean): ColorValue | undefined {
  if (typeof color !== 'string') return color;
  const trimmed = color.trim();
  if (!trimmed.toLowerCase().startsWith('light-dark(') || !trimmed.endsWith(')')) {
    return color;
  }
  const inner = trimmed.slice(11, -1);
  let depth = 0;
  let splitAt = -1;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      splitAt = i;
      break;
    }
  }
  if (splitAt === -1) return color;
  const light = inner.slice(0, splitAt).trim();
  const dark = inner.slice(splitAt + 1).trim();
  return isDark ? dark : light;
}

/** Unicode glyph fallback for `@expo/vector-icons` on desktop React Native targets. */
export default function DesktopIcon({ color, name, size = 16, style, ...rest }: IconProps) {
  const isDark = useColorScheme() === 'dark';
  const resolvedColor = resolveColor(color, isDark);

  return (
    <Text
      {...rest}
      style={[
        {
          color: resolvedColor,
          fontSize: size,
          lineHeight: size,
          textAlign: 'center',
        },
        style,
      ]}
    >
      {GLYPHS[name] ?? '\u2022'}
    </Text>
  );
}
