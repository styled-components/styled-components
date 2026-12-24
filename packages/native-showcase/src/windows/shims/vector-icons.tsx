import React from 'react';
import { StyleProp, Text, TextProps, TextStyle } from 'react-native';

const GLYPHS: Record<string, string> = {
  'chevron-down': '\u25BE',
  'fast-forward': '\u00BB',
  'fast-rewind': '\u00AB',
  pause: '\u275A\u275A',
  'play-arrow': '\u25B6',
};

interface IconProps extends Omit<TextProps, 'style'> {
  color?: string;
  name: string;
  size?: number;
  style?: StyleProp<TextStyle>;
}

export default function WindowsIcon({ color, name, size = 16, style, ...rest }: IconProps) {
  return (
    <Text
      {...rest}
      style={[
        {
          color,
          fontSize: size,
          includeFontPadding: false,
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
