import { Dict } from '../../../types';
import { getReactNativePlatformOS, warnOnce } from '../dev';
import { register } from '../shorthands';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

const MODES = new Set(['wrap', 'nowrap']);
const STYLES = new Set(['auto', 'balance', 'stable', 'pretty']);

function warnUnsupportedTextWrapStyle(style: string): void {
  if (!__DEV__) return;
  const os = getReactNativePlatformOS();
  if (os !== 'ios' && os !== 'windows') return;
  const platform = os === 'windows' ? 'Windows' : 'iOS';
  warnOnce(
    `native-text-wrap-${os}`,
    '`text-wrap: ' +
      style +
      '` uses Android-only line-breaking controls. ' +
      platform +
      ' keeps its default line breaking. Add explicit line breaks to the text if ' +
      platform +
      ' needs to match.',
    style
  );
}

function applyTextWrapNowrap(out: Dict<unknown>): void {
  out.numberOfLines = 1;
  out.ellipsizeMode = 'clip';
}

function applyTextWrapStyle(out: Dict<unknown>, style: string | null): void {
  if (style === 'balance') {
    out.textBreakStrategy = 'balanced';
    if (__DEV__) warnUnsupportedTextWrapStyle(style);
  } else if (style === 'pretty') {
    out.textBreakStrategy = 'highQuality';
    if (__DEV__) warnUnsupportedTextWrapStyle(style);
  } else if (style === 'stable') {
    if (__DEV__) {
      warnOnce(
        'native-text-wrap-stable',
        '`text-wrap: stable` is ignored on React Native because iOS and Android do not expose reflow stability controls. Remove the declaration.'
      );
    }
  }
}

function textWrapShorthand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  let mode: string | null = null;
  let style: string | null = null;

  while (!stream.eof()) {
    const t = stream.consume();
    if (!t || t.kind !== TokenKind.Ident) return null;
    const name = t.name;
    if (MODES.has(name)) {
      if (mode !== null) return null;
      mode = name;
    } else if (STYLES.has(name)) {
      if (style !== null) return null;
      style = name;
    } else {
      return null;
    }
  }
  if (mode === null && style === null) return null;

  const value = mode !== null && style !== null ? mode + ' ' + style : mode !== null ? mode : style;
  const out: Dict<unknown> = { textWrap: value };
  if (mode === 'nowrap') applyTextWrapNowrap(out);
  applyTextWrapStyle(out, style);
  return out;
}

function textWrapModeLonghand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || t.kind !== TokenKind.Ident || !stream.eof()) return null;
  const name = t.name;
  if (!MODES.has(name)) return null;
  const out: Dict<unknown> = { textWrapMode: name };
  if (name === 'nowrap') applyTextWrapNowrap(out);
  return out;
}

function textWrapStyleLonghand(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || t.kind !== TokenKind.Ident || !stream.eof()) return null;
  const name = t.name;
  if (!STYLES.has(name)) return null;
  const out: Dict<unknown> = { textWrapStyle: name };
  applyTextWrapStyle(out, name);
  return out;
}

const WHITE_SPACE_UNSUPPORTED = new Set(['break-spaces', 'pre', 'pre-line', 'pre-wrap']);

function whiteSpaceHandler(tokens: Token[]): Dict<unknown> | null {
  const stream = new TokenStream(tokens);
  const t = stream.consume();
  if (!t || t.kind !== TokenKind.Ident || !stream.eof()) return null;
  const name = t.name;
  if (name === 'normal') return {};
  if (name === 'nowrap') {
    const out: Dict<unknown> = {};
    applyTextWrapNowrap(out);
    return out;
  }
  if (WHITE_SPACE_UNSUPPORTED.has(name)) {
    if (__DEV__) {
      warnOnce(
        'native-white-space-unsupported',
        '`white-space: ' +
          name +
          "` is ignored on React Native. Use 'normal' or 'nowrap', or preserve line breaks explicitly in your text content.",
        name
      );
    }
    return {};
  }
  return null;
}

register('textWrap', textWrapShorthand);
register('textWrapMode', textWrapModeLonghand);
register('textWrapStyle', textWrapStyleLonghand);
register('whiteSpace', whiteSpaceHandler);
