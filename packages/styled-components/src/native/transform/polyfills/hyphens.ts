import { Dict } from '../../../types';
import { getReactNativePlatformOS, warnOnce } from '../dev';
import { register } from '../shorthands';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

const VALUES = new Set(['none', 'manual', 'auto']);

const SPEC_TO_ANDROID: Record<string, 'full' | 'none' | 'normal'> = {
  auto: 'normal',
  manual: 'none',
  none: 'none',
};

function hyphensShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || t.kind !== TokenKind.Ident || !stream.eof()) return null;
  const name = t.name;
  if (!VALUES.has(name)) return null;
  const out: Dict<unknown> = {
    android_hyphenationFrequency: SPEC_TO_ANDROID[name],
  };
  if (__DEV__ && name === 'auto') {
    const os = getReactNativePlatformOS();
    if (os === 'ios' || os === 'macos' || os === 'windows' || os === 'gtk') {
      const platform =
        os === 'windows'
          ? 'Windows'
          : os === 'macos'
            ? 'macOS'
            : os === 'gtk'
              ? 'Linux (GTK)'
              : 'iOS';
      warnOnce(
        `native-hyphens-${os}`,
        `\`hyphens: auto\` cannot enable automatic hyphenation on ${platform} in React Native. On ${platform}, add soft hyphens (U+00AD) where words may break.`
      );
    }
  }
  return out;
}

register('hyphens', hyphensShorthand);
