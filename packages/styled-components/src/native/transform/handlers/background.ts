import { Dict } from '../../../types';
import { splitTopLevelCommas } from '../../../parser/parser';
import { maybeExpandBackgroundImageSystemColors } from '../backgroundGradientNative';
import { warnOnce } from '../dev';
import {
  isValidLayeredBackgroundValue,
  normalizeBackgroundPositionValue,
  POSITION_KEYWORDS,
  SINGLE_REPEAT_KEYWORDS,
  SIZE_KEYWORDS,
  substituteBackgroundSizeKeywordsForNative,
  TWO_VALUE_REPEAT_KEYWORDS,
} from '../passthrough';
import { consumeColor, cssColorRawToRnStyleValue } from '../shorthandHelpers';
import { tokenize } from '../tokenize';
import { Token, TokenKind } from '../tokens';
import { TokenStream } from '../tokenStream';

/**
 * `background` shorthand. Sets all eight background longhands; comma-separated
 * layers, only the final layer may carry `background-color`; position and size
 * split by `/`. RN 0.85 has no surface for `background-attachment / origin / clip`
 * so non-surface declarations warn.
 */

const ATTACHMENT_KEYWORDS = new Set(['scroll', 'fixed', 'local']);
const BOX_KEYWORDS = new Set(['content-box', 'padding-box', 'border-box']);
const NONE_IDENT = 'none';

/**
 * Warn once when a conic (or repeating-conic) gradient layer is present on
 * native. RN's gradient support covers linear and radial only; conic layers
 * silently render nothing on iOS and Android. Emission is left untouched;
 * the warning makes the gap visible in dev. dedupeSuffix is the raw
 * value so distinct gradients each warn once.
 */
export function warnIfConicGradientNative(value: string): void {
  if (!__DEV__) return;
  if (value.indexOf('conic-gradient(') === -1) return;
  warnOnce(
    'native-conic-gradient-unsupported',
    '`' +
      value +
      '` does not render on iOS or Android; React Native gradients cover `linear-gradient()` and `radial-gradient()` only. Use a radial or linear gradient, or a prebaked image, for native. The conic gradient still renders on the web.',
    value
  );
}

interface ParsedLayer {
  image: string | null;
  position: string | null;
  size: string | null;
  repeat: string | null;
  attachment: string | null;
  origin: string | null;
  clip: string | null;
  color: string | null;
}

function emptyLayer(): ParsedLayer {
  return {
    image: null,
    position: null,
    size: null,
    repeat: null,
    attachment: null,
    origin: null,
    clip: null,
    color: null,
  };
}

function isLengthLike(t: Token): boolean {
  return t.kind === TokenKind.Length || t.kind === TokenKind.Percent || t.kind === TokenKind.Number;
}

function isPositionToken(t: Token): boolean {
  if (isLengthLike(t)) return true;
  if (t.kind === TokenKind.Ident && POSITION_KEYWORDS.has(t.name)) return true;
  return false;
}

function isSizeToken(t: Token): boolean {
  if (isLengthLike(t)) return true;
  if (t.kind === TokenKind.Ident && SIZE_KEYWORDS.has(t.name)) return true;
  return false;
}

function parseLayer(layerSrc: string, isFinal: boolean): ParsedLayer | null {
  // Slashes are part of the layer grammar (position / size split); the
  // shared `withoutSlashes` helper would strip them, so we tokenize the
  // layer's source directly and let the loop dispatch on the slash.
  const tokens = tokenize(layerSrc);
  const stream = new TokenStream(tokens);
  const layer = emptyLayer();
  const positionTokens: string[] = [];
  const sizeTokens: string[] = [];
  const repeatTokens: string[] = [];
  let sawSlash = false;
  let boxSlot = 0;

  for (let t = stream.peek(); t !== undefined; t = stream.peek()) {
    // Slash separator: enters a 1-2 size-token sub-state.
    if (t.kind === TokenKind.Slash) {
      if (positionTokens.length === 0 || sawSlash) return null;
      sawSlash = true;
      stream.consume();
      // Consume 1-2 size tokens, then return to the general loop.
      const first = stream.peek();
      if (first === undefined || !isSizeToken(first)) return null;
      sizeTokens.push(first.raw);
      stream.consume();
      const second = stream.peek();
      if (second !== undefined && isSizeToken(second)) {
        sizeTokens.push(second.raw);
        stream.consume();
      }
      continue;
    }

    // Image (gradient / url / none).
    if (
      t.kind === TokenKind.Function &&
      (t.name === 'linear-gradient' ||
        t.name === 'radial-gradient' ||
        t.name === 'conic-gradient' ||
        t.name === 'repeating-linear-gradient' ||
        t.name === 'repeating-radial-gradient' ||
        t.name === 'repeating-conic-gradient' ||
        t.name === 'url')
    ) {
      if (layer.image !== null) return null;
      layer.image = t.raw;
      stream.consume();
      continue;
    }
    if (t.kind === TokenKind.Ident && t.name === NONE_IDENT && layer.image === null) {
      layer.image = NONE_IDENT;
      stream.consume();
      continue;
    }

    // Position tokens (1-4 consecutive position values BEFORE the slash).
    if (isPositionToken(t) && positionTokens.length < 4) {
      positionTokens.push(t.raw);
      stream.consume();
      continue;
    }

    // Repeat-style: single-form (`repeat-x` / `repeat-y`) takes one token
    // only; two-value form takes up to 2 of the symmetric keywords. Spec
    // explicitly excludes the single-form keywords from the two-token slot.
    if (
      t.kind === TokenKind.Ident &&
      SINGLE_REPEAT_KEYWORDS.has(t.name) &&
      repeatTokens.length === 0
    ) {
      repeatTokens.push(t.raw);
      stream.consume();
      continue;
    }
    if (
      t.kind === TokenKind.Ident &&
      TWO_VALUE_REPEAT_KEYWORDS.has(t.name) &&
      repeatTokens.length < 2 &&
      // Mixed forms are invalid: once a two-value keyword is consumed
      // the next slot cannot be a single-form keyword (above), and a
      // previously-consumed single-form keyword closes the slot.
      (repeatTokens.length === 0 || !SINGLE_REPEAT_KEYWORDS.has(repeatTokens[0]))
    ) {
      repeatTokens.push(t.raw);
      stream.consume();
      continue;
    }

    // Attachment.
    if (
      t.kind === TokenKind.Ident &&
      ATTACHMENT_KEYWORDS.has(t.name) &&
      layer.attachment === null
    ) {
      layer.attachment = t.raw;
      stream.consume();
      continue;
    }

    // Box keywords: first → origin, second → clip (or both = same value).
    if (t.kind === TokenKind.Ident && BOX_KEYWORDS.has(t.name) && boxSlot < 2) {
      if (boxSlot === 0) {
        layer.origin = t.raw;
        layer.clip = t.raw;
      } else {
        layer.clip = t.raw;
      }
      boxSlot++;
      stream.consume();
      continue;
    }

    // Color; only valid on the final layer.
    const colorTok = consumeColor(stream);
    if (colorTok !== null) {
      if (!isFinal) return null;
      if (layer.color !== null) return null;
      layer.color = colorTok.raw;
      continue;
    }

    return null;
  }

  if (positionTokens.length > 0) {
    layer.position = positionTokens.join(' ');
    if (!isValidLayeredBackgroundValue('backgroundPosition', layer.position)) return null;
  }
  if (sizeTokens.length > 0) {
    layer.size = sizeTokens.join(' ');
    if (!isValidLayeredBackgroundValue('backgroundSize', layer.size)) return null;
  }
  if (repeatTokens.length > 0) {
    layer.repeat = repeatTokens.join(' ');
    if (!isValidLayeredBackgroundValue('backgroundRepeat', layer.repeat)) return null;
  }
  return layer;
}

export function backgroundShorthand(tokens: Token[]): Dict<unknown> | null {
  // The tokenizer already operates over the whole declaration; to reach
  // layers we round-trip through the original source string the parser
  // tracks on each token. Reconstruct per-layer source via splitTopLevelCommas
  // on the joined raw form, since layer parsing is bracket-aware (gradient
  // commas don't split layers).
  const raw = tokens
    .map(t => t.raw)
    .join(' ')
    .trim();
  if (raw.length === 0) return null;

  const layerSources = splitTopLevelCommas(raw, true);
  const layers: ParsedLayer[] = [];
  for (let i = 0; i < layerSources.length; i++) {
    const parsed = parseLayer(layerSources[i], i === layerSources.length - 1);
    if (parsed === null) return null;
    layers.push(parsed);
  }
  if (layers.length === 0) return null;

  // Warn for unsupported native surfaces.
  const finalLayer = layers[layers.length - 1];
  for (let i = 0; i < layers.length; i++) {
    const layer = layers[i];
    if (__DEV__ && layer.image !== null && layer.image.indexOf('conic-gradient(') !== -1) {
      warnIfConicGradientNative(layer.image);
    }
    if (__DEV__ && layer.attachment !== null && layer.attachment !== 'scroll') {
      if (layer.attachment === 'fixed') {
        warnOnce(
          'native-background-attachment-fixed',
          '`background-attachment: fixed` is ignored on React Native because iOS and Android do not expose scroll-anchored backgrounds. Remove the declaration.',
          'fixed'
        );
      } else {
        warnOnce(
          'native-background-attachment-local',
          '`background-attachment: local` is ignored on React Native because iOS and Android do not expose content-anchored backgrounds. rn-web keeps it. Remove the declaration.',
          'local'
        );
      }
    }
    if (__DEV__ && layer.origin !== null && layer.origin !== 'padding-box') {
      warnOnce(
        'native-background-origin-unsupported',
        '`background-origin: ' +
          layer.origin +
          '` is ignored on React Native. Native backgrounds paint from the default box on iOS and Android. Remove the declaration.',
        layer.origin
      );
    }
    if (__DEV__ && layer.clip !== null && layer.clip !== 'border-box') {
      warnOnce(
        'native-background-clip-unsupported',
        '`background-clip: ' +
          layer.clip +
          '` is ignored on React Native. rn-web keeps the authored value. For `background-clip: text`, use a dedicated native text rendering library.',
        layer.clip
      );
    }
  }

  // Color-only final layers drop out of the comma list and just feed
  // backgroundColor. This keeps the image / position / size / repeat
  // declarations clean and avoids emitting a trailing `none` entry that
  // some downstream renderers might choke on.
  const imageLayers =
    finalLayer.color !== null && finalLayer.image === null ? layers.slice(0, -1) : layers;

  // The shorthand resets every longhand it controls, so `background: url(...)`
  // (image-only) clears any preceding `background-color`.
  const out: Dict<unknown> = {};
  out.backgroundColor =
    finalLayer.color !== null ? cssColorRawToRnStyleValue(finalLayer.color) : 'transparent';

  if (imageLayers.length > 0) {
    const images = imageLayers.map(l => l.image ?? 'none').join(', ');
    const positions = normalizeBackgroundPositionValue(
      imageLayers.map(l => l.position ?? '0% 0%').join(', ')
    );
    const sizes = imageLayers.map(l => l.size ?? 'auto').join(', ');
    const repeats = imageLayers.map(l => l.repeat ?? 'repeat').join(', ');

    // Pre-fold gradient stops carrying system colors so RN's array form
    // ships a PlatformColor object.
    out.experimental_backgroundImage = maybeExpandBackgroundImageSystemColors(images);
    out.backgroundImage = images;
    out.experimental_backgroundPosition = positions;
    out.backgroundPosition = positions;
    // `experimental_backgroundSize` folds `cover` / `contain` to `auto`
    // (see `substituteBackgroundSizeKeywordsForNative` in passthrough.ts).
    out.experimental_backgroundSize = substituteBackgroundSizeKeywordsForNative(sizes);
    out.backgroundSize = sizes;
    out.experimental_backgroundRepeat = repeats;
    out.backgroundRepeat = repeats;
  }

  return out;
}

function rawBackgroundLonghand(tokens: Token[]): string | null {
  if (tokens.length === 0) return null;
  let out = '';
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === TokenKind.Comma) {
      out += ',';
      continue;
    }
    if (out.length !== 0 && out.charCodeAt(out.length - 1) !== 0x2c /* , */) out += ' ';
    out += t.raw;
  }
  return out;
}

function everyIdentInSet(tokens: Token[], values: ReadonlySet<string>): boolean {
  let expectIdent = true;
  let sawIdent = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (expectIdent) {
      if (t.kind !== TokenKind.Ident || !values.has(t.name)) return false;
      sawIdent = true;
      expectIdent = false;
      continue;
    }
    if (t.kind !== TokenKind.Comma) return false;
    expectIdent = true;
  }
  return sawIdent && !expectIdent;
}

function everyIdentIs(tokens: Token[], value: string): boolean {
  let sawIdent = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== TokenKind.Ident) continue;
    sawIdent = true;
    if (t.name !== value) return false;
  }
  return sawIdent;
}

export function backgroundAttachmentLonghand(tokens: Token[]): Dict<unknown> | null {
  const raw = rawBackgroundLonghand(tokens);
  if (raw === null) return null;
  if (!everyIdentInSet(tokens, ATTACHMENT_KEYWORDS)) return null;
  if (__DEV__ && !everyIdentIs(tokens, 'scroll')) {
    warnOnce(
      'native-background-attachment-unsupported',
      '`background-attachment: ' +
        raw +
        '` is ignored on React Native because iOS and Android do not expose scroll-anchored or content-anchored backgrounds. rn-web keeps the authored value. Remove the declaration.',
      raw
    );
  }
  return {};
}

export function backgroundOriginLonghand(tokens: Token[]): Dict<unknown> | null {
  const raw = rawBackgroundLonghand(tokens);
  if (raw === null) return null;
  if (!everyIdentInSet(tokens, BOX_KEYWORDS)) return null;
  if (__DEV__ && !everyIdentIs(tokens, 'padding-box')) {
    warnOnce(
      'native-background-origin-unsupported',
      '`background-origin: ' +
        raw +
        '` is ignored on React Native. Native backgrounds paint from the default box on iOS and Android. Remove the declaration.',
      raw
    );
  }
  return {};
}

export function backgroundClipLonghand(tokens: Token[]): Dict<unknown> | null {
  const raw = rawBackgroundLonghand(tokens);
  if (raw === null) return null;
  if (!everyIdentInSet(tokens, BOX_KEYWORDS)) return null;
  if (__DEV__ && !everyIdentIs(tokens, 'border-box')) {
    warnOnce(
      'native-background-clip-unsupported',
      '`background-clip: ' +
        raw +
        '` is ignored on React Native. rn-web keeps the authored value. For `background-clip: text`, use a dedicated native text rendering library.',
      raw
    );
  }
  return {};
}

/** Sentinel key for `background-position-x` / `-inline` folded in compileNative. */
export const BG_POS_X_SENTINEL = '__sc_bgPosX';
/** Sentinel key for `background-position-y` / `-block` folded in compileNative. */
export const BG_POS_Y_SENTINEL = '__sc_bgPosY';
/** Sentinel key for `background-repeat-x` / `-inline` folded in compileNative. */
export const BG_REPEAT_X_SENTINEL = '__sc_bgRepeatX';
/** Sentinel key for `background-repeat-y` / `-block` folded in compileNative. */
export const BG_REPEAT_Y_SENTINEL = '__sc_bgRepeatY';

const POS_X_KEYWORDS: Record<string, string> = {
  left: 'left',
  right: 'right',
  'x-end': 'right',
  'x-start': 'left',
};

const POS_Y_KEYWORDS: Record<string, string> = {
  bottom: 'bottom',
  top: 'top',
  'y-end': 'bottom',
  'y-start': 'top',
};

const POS_INLINE_KEYWORDS: Record<string, string> = {
  end: 'right',
  start: 'left',
};

const POS_BLOCK_KEYWORDS: Record<string, string> = {
  end: 'bottom',
  start: 'top',
};

function isBgPosLengthOrPercent(t: Token): boolean {
  if (t.kind === TokenKind.Length || t.kind === TokenKind.Percent) return true;
  if (t.kind === TokenKind.Number && t.value === 0) return true;
  if (t.kind === TokenKind.Function) {
    return t.name === 'calc' || t.name === 'min' || t.name === 'max' || t.name === 'clamp';
  }
  return false;
}

function parseBgPosAxis(
  tokens: Token[],
  edgeMap: Record<string, string>,
  sentinelKey: string
): Dict<unknown> | null {
  const raw = rawBackgroundLonghand(tokens);
  if (raw === null) return null;
  const parts = splitTopLevelCommas(raw, true);
  if (parts.length === 0) return null;
  const layers: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const layerTokens = tokenize(parts[i]);
    if (layerTokens.length === 1) {
      const t = layerTokens[0];
      if (t.kind === TokenKind.Ident && t.name === 'center') {
        layers.push('center');
        continue;
      }
      if (t.kind === TokenKind.Ident && edgeMap[t.name] !== undefined) {
        layers.push(edgeMap[t.name]);
        continue;
      }
      if (isBgPosLengthOrPercent(t)) {
        layers.push(t.raw);
        continue;
      }
      return null;
    }
    if (layerTokens.length === 2) {
      const first = layerTokens[0];
      const second = layerTokens[1];
      if (
        first.kind === TokenKind.Ident &&
        edgeMap[first.name] !== undefined &&
        isBgPosLengthOrPercent(second)
      ) {
        layers.push(edgeMap[first.name] + ' ' + second.raw);
        continue;
      }
      return null;
    }
    return null;
  }
  return { [sentinelKey]: layers };
}

/** Longhand `background-position-x` handler emitting a sentinel folded in compileNative. */
export function backgroundPositionXLonghand(tokens: Token[]): Dict<unknown> | null {
  return parseBgPosAxis(tokens, POS_X_KEYWORDS, BG_POS_X_SENTINEL);
}

/** Longhand `background-position-y` handler emitting a sentinel folded in compileNative. */
export function backgroundPositionYLonghand(tokens: Token[]): Dict<unknown> | null {
  return parseBgPosAxis(tokens, POS_Y_KEYWORDS, BG_POS_Y_SENTINEL);
}

/** Longhand `background-position-inline` handler emitting a sentinel folded in compileNative. */
export function backgroundPositionInlineLonghand(tokens: Token[]): Dict<unknown> | null {
  return parseBgPosAxis(tokens, POS_INLINE_KEYWORDS, BG_POS_X_SENTINEL);
}

/** Longhand `background-position-block` handler emitting a sentinel folded in compileNative. */
export function backgroundPositionBlockLonghand(tokens: Token[]): Dict<unknown> | null {
  return parseBgPosAxis(tokens, POS_BLOCK_KEYWORDS, BG_POS_Y_SENTINEL);
}

function parseBgRepeatAxis(tokens: Token[], sentinelKey: string): Dict<unknown> | null {
  if (!everyIdentInSet(tokens, TWO_VALUE_REPEAT_KEYWORDS)) return null;
  const layers: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === TokenKind.Ident) layers.push(t.name);
  }
  return layers.length > 0 ? { [sentinelKey]: layers } : null;
}

/** Longhand `background-repeat-x` handler emitting a sentinel folded in compileNative. */
export function backgroundRepeatXLonghand(tokens: Token[]): Dict<unknown> | null {
  return parseBgRepeatAxis(tokens, BG_REPEAT_X_SENTINEL);
}

/** Longhand `background-repeat-y` handler emitting a sentinel folded in compileNative. */
export function backgroundRepeatYLonghand(tokens: Token[]): Dict<unknown> | null {
  return parseBgRepeatAxis(tokens, BG_REPEAT_Y_SENTINEL);
}

/** Longhand `background-repeat-inline` handler emitting a sentinel folded in compileNative. */
export function backgroundRepeatInlineLonghand(tokens: Token[]): Dict<unknown> | null {
  return parseBgRepeatAxis(tokens, BG_REPEAT_X_SENTINEL);
}

/** Longhand `background-repeat-block` handler emitting a sentinel folded in compileNative. */
export function backgroundRepeatBlockLonghand(tokens: Token[]): Dict<unknown> | null {
  return parseBgRepeatAxis(tokens, BG_REPEAT_Y_SENTINEL);
}
