/**
 * Native-side style polyfills.
 *
 * {@link applyStylePolyfills} runs at the elementProps boundary, just
 * before `React.createElement`. Currently synthesizes the
 * `background-blend-mode` spec on RN native by injecting absolutely-
 * positioned blend layers + `isolation: isolate` on the wrapper.
 *
 * New polyfills should be added as separate functions in this file and
 * chained into {@link applyStylePolyfills}.
 *
 * Each individual polyfill returns the input reference unchanged when
 * no rewrite applies, so cache identity downstream stays intact.
 */

import * as React from 'react';
import { splitTopLevelCommas } from '../parser/parser';
import { getRN } from './responsive';
import { substituteBackgroundSizeKeywordsForNative } from './transform/passthrough';

/**
 * The props these polyfills pass, not RN's full prop types: the style
 * carries `experimental_*` keys RN's published `ViewStyle` omits.
 */
interface BlendLayerProps {
  pointerEvents: 'none';
  shouldRasterizeIOS: boolean;
  style: Record<string, unknown>;
}

interface BlendImageProps {
  pointerEvents?: 'none';
  resizeMode: 'cover' | 'contain' | 'stretch' | 'center';
  source: { uri: string };
  style: Record<string, unknown>;
}

type BlendLayerComponent = React.ComponentType<BlendLayerProps>;

type RNComponentRefs = {
  View: BlendLayerComponent | null;
  Image: React.ComponentType<BlendImageProps> | null;
};

let cachedRn: RNComponentRefs | undefined = undefined;

function getRNComponents(): RNComponentRefs {
  if (cachedRn === undefined) {
    try {
      const rn: {
        View?: BlendLayerComponent;
        Image?: React.ComponentType<BlendImageProps>;
      } = require('react-native');
      cachedRn = { View: rn.View ?? null, Image: rn.Image ?? null };
    } catch {
      cachedRn = { View: null, Image: null };
    }
  }
  return cachedRn;
}

// ──────────────────────────────────────────────────────────────────
//  elementProps polyfills (chained at render boundary)
// ──────────────────────────────────────────────────────────────────

/**
 * Run all native-side polyfills against the resolved element props
 * just before `React.createElement`. Each polyfill returns the input
 * reference unchanged on miss, so the chain is cheap on the hot path.
 *
 * `layerSlot` marks a component that renders, or may later render, blend layers:
 * its children then always sit in the slot after them, whether or not a layer
 * is present, so the layers appearing never moves the children.
 */
export function applyStylePolyfills(
  elementProps: Record<string, unknown>,
  layerSlot = false
): Record<string, unknown> {
  if (hasBackgroundBlendMode(elementProps.style)) {
    return applyBackgroundBlendModePolyfill(elementProps, layerSlot);
  }
  if (hasBackgroundImage(elementProps.style)) {
    return applyStandaloneBackgroundImagePolyfill(elementProps, layerSlot);
  }
  return unlayered(elementProps, layerSlot);
}

// ── background-blend-mode ─────────────────────────────────────────

/**
 * Polyfill `background-blend-mode` on RN native. RN 0.85's
 * `experimental_backgroundImage` paints layered gradients but doesn't
 * composite them with `backgroundColor`. We synthesize the spec
 * (CSS Compositing L1) by injecting absolutely-positioned child Views,
 * one per `background-image` layer, each carrying the matching
 * `mix-blend-mode` value. The wrapper picks up `isolation: isolate` so
 * the blend stays in the element's own group:
 *
 *   "Background layers must blend with each other and with the
 *   element's background color. Background layers must not blend with
 *   the content that is behind the element, instead they must act as
 *   if they are rendered into an isolated group."
 *
 * Spec ordering: the first comma layer is on top. Absolute siblings
 * stack in DOM order, so we iterate the layer list in reverse (last
 * pushed first = bottom; first pushed last = top). Per-layer
 * `background-size`, `-position`, and `-repeat` cycle by index when
 * their comma counts mismatch the layer count, matching CSS shorthand
 * semantics.
 *
 * COLOR-SPACE PIN. Every blend layer (photo, gradient, bgColor backdrop)
 * sets `shouldRasterizeIOS: true`. iOS rasterizes through Core Graphics
 * which is 8-bit sRGB, so the subsequent compositingFilter operates on
 * gamma-encoded byte values, matching browser CSS-spec blend math.
 *
 * No equivalent fix exists on Android: `renderToHardwareTextureAndroid`
 * forces an `RGBA_F16` linear-light HardwareLayer on wide-gamut devices,
 * which is the opposite of what we want. Toggling it doesn't move the
 * needle on color-burn / color-dodge / soft-light, which still blend in
 * the activity's surface color space (linear on Pixel-class devices).
 * Recovering full parity for those modes on Android requires either
 * configuring the activity for `COLOR_MODE_DEFAULT` or rendering through
 * an explicitly-sRGB Skia surface, both outside the polyfill's reach.
 *
 * BACKDROP PLACEMENT. RN's iOS view manager paints `backgroundColor`
 * via a dedicated `_backgroundColorLayer` at zPosition=-1024, which
 * sits outside normal sibling stacking. CALayer.compositingFilter on
 * the blend layers samples the parent's normal compositing buffer, so
 * a negative-zPosition backdrop gets ignored and the blend collapses
 * (color-burn becomes solid red, lighten stays solid bgColor). The
 * polyfill lifts bgColor out of the wrapper into an explicit
 * bottom-most sibling View so it lives in the same stacking order as
 * the blend layers. Android benefits too: the saveLayer offscreen
 * buffer fills with bgColor before drawChild runs the per-child blend.
 */
export function applyBackgroundBlendModePolyfill(
  elementProps: Record<string, unknown>,
  layerSlot = false
): Record<string, unknown> {
  if (!hasBackgroundBlendMode(elementProps.style)) return unlayered(elementProps, layerSlot);

  const flat: Record<string, unknown> = {};
  flatten(elementProps.style, flat);
  const blendMode = flat.backgroundBlendMode;
  if (typeof blendMode !== 'string') return unlayered(elementProps, layerSlot);
  const bgImage =
    typeof flat.experimental_backgroundImage === 'string'
      ? flat.experimental_backgroundImage
      : typeof flat.backgroundImage === 'string'
        ? flat.backgroundImage
        : null;
  if (bgImage === null) return unlayered(elementProps, layerSlot);

  const { View, Image } = getRNComponents();
  if (View === null) return unlayered(elementProps, layerSlot);

  const images = splitTopLevelCommas(bgImage, true);
  const modes = splitTopLevelCommas(blendMode, true);
  // The standard key carries the authored `cover` / `contain` for a url()
  // layer's resizeMode; a gradient layer's experimental key gets them folded
  // to `auto` again, as the transform emits, since RN's native parser drops
  // the bare keywords there.
  const sizes = readLayered(flat, 'backgroundSize', 'experimental_backgroundSize');
  const positions = readLayered(flat, 'experimental_backgroundPosition', 'backgroundPosition');
  const repeats = readLayered(flat, 'experimental_backgroundRepeat', 'backgroundRepeat');

  const layers: React.ReactElement[] = [];
  for (let i = images.length - 1; i >= 0; i--) {
    const image = images[i];
    if (image.length === 0) continue;
    const blend = modes[i % modes.length] ?? 'normal';
    const url = parseImageLayer(image);
    const key = `__sc_bg_blend_${i}`;
    if (url !== null && Image !== null) {
      // Photo / asset layer. RN's gradient parser doesn't handle url();
      // render an Image with the resolved URI. The Image is wrapped in
      // a View that carries mixBlendMode because iOS's
      // RCTImageComponentView keeps the photo bitmap on an inner
      // _imageView sublayer; setting compositingFilter on the outer
      // image layer doesn't reliably composite the inner sublayer with
      // the parent's backdrop. A plain View with mixBlendMode + Image
      // child gives Core Animation a single-layer compositing subject.
      layers.push(
        createBlendLayer(
          View,
          key,
          blend,
          { overflow: 'hidden' },
          React.createElement(Image, {
            source: { uri: url },
            resizeMode: parseResizeMode(sizes ? sizes[i % sizes.length] : undefined),
            // Lock to absolute fill: `width/height: '100%'` on Image inside an
            // absolute-positioned parent doesn't always resolve on Android.
            style: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
          })
        )
      );
      continue;
    }
    // Gradient layer. The View carries the gradient string directly.
    const layerStyle: Record<string, unknown> = {
      experimental_backgroundImage: image,
      backgroundImage: image,
    };
    applyLayered(layerStyle, sizes, i, 'experimental_backgroundSize', 'backgroundSize');
    if (typeof layerStyle.backgroundSize === 'string') {
      layerStyle.experimental_backgroundSize = substituteBackgroundSizeKeywordsForNative(
        layerStyle.backgroundSize
      );
    }
    applyLayered(layerStyle, positions, i, 'experimental_backgroundPosition', 'backgroundPosition');
    applyLayered(layerStyle, repeats, i, 'experimental_backgroundRepeat', 'backgroundRepeat');
    layers.push(createBlendLayer(View, key, blend, layerStyle));
  }
  if (layers.length === 0) return unlayered(elementProps, layerSlot);

  const wrapperStyle: Record<string, unknown> = {};
  for (const k in flat) {
    if (!BG_BLEND_STRIP_KEYS.has(k)) wrapperStyle[k] = flat[k];
  }
  wrapperStyle.isolation = 'isolate';

  const bgColor = wrapperStyle.backgroundColor;
  if (bgColor !== undefined && bgColor !== null && bgColor !== 'transparent') {
    delete wrapperStyle.backgroundColor;
    layers.unshift(
      createBlendLayer(View, '__sc_bg_blend_color', null, { backgroundColor: bgColor })
    );
  }

  return { ...elementProps, style: wrapperStyle, children: slotChildren(layers, elementProps) };
}

/**
 * The props with `backgroundBlendMode` removed from the style, for a target that
 * cannot hold blend layers. Call after {@link hasBackgroundBlendMode} says it is there.
 */
export function withoutBackgroundBlendMode(
  elementProps: Record<string, unknown>
): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  flatten(elementProps.style, flat);
  delete flat.backgroundBlendMode;
  return { ...elementProps, style: flat };
}

/**
 * The props of a component with no layer to render. Asking for a layer slot gives
 * the children the position they hold when layers are present.
 */
function unlayered(
  elementProps: Record<string, unknown>,
  layerSlot: boolean
): Record<string, unknown> {
  return layerSlot ? { ...elementProps, children: slotChildren(null, elementProps) } : elementProps;
}

/**
 * The `[layers, children]` pair. A function child (Pressable's render prop) stays a
 * function so its target still calls it; the pair wraps what it returns.
 */
function slotChildren(layers: React.ReactNode, elementProps: Record<string, unknown>): unknown {
  const { children } = elementProps;
  if (typeof children === 'function') {
    return (state: unknown) => [layers, keyedChildren(children(state) as React.ReactNode)];
  }
  return [layers, keyedChildren(children as React.ReactNode)];
}

/** A keyed Fragment, since an unkeyed element inside the `[layers, children]` array draws React's missing-key warning. */
function keyedChildren(children: React.ReactNode): React.ReactElement {
  return React.createElement(React.Fragment, { key: '__sc_bg_children' }, children);
}

const BG_IMAGE_STRIP_KEYS: ReadonlySet<string> = new Set([
  'backgroundImage',
  'experimental_backgroundImage',
  'backgroundSize',
  'experimental_backgroundSize',
  'backgroundPosition',
  'experimental_backgroundPosition',
  'backgroundRepeat',
  'experimental_backgroundRepeat',
]);

const BG_BLEND_STRIP_KEYS: ReadonlySet<string> = new Set([
  ...BG_IMAGE_STRIP_KEYS,
  'backgroundBlendMode',
]);

/**
 * Polyfill standalone `background-image: url(...)` and `image-set(...)` layers
 * on RN native without `background-blend-mode`. Renders absolutely-positioned
 * `<Image>` layers with `resizeMode` from `backgroundSize` and `pointerEvents: 'none'`,
 * omitting `mixBlendMode` and `isolation: isolate`.
 */
function applyStandaloneBackgroundImagePolyfill(
  elementProps: Record<string, unknown>,
  layerSlot = false
): Record<string, unknown> {
  const flat: Record<string, unknown> = {};
  flatten(elementProps.style, flat);
  const bgImage =
    typeof flat.experimental_backgroundImage === 'string'
      ? flat.experimental_backgroundImage
      : typeof flat.backgroundImage === 'string'
        ? flat.backgroundImage
        : null;
  if (bgImage === null) return unlayered(elementProps, layerSlot);

  const images = splitTopLevelCommas(bgImage, true);
  let hasImageRef = false;
  for (let i = 0; i < images.length; i++) {
    if (parseImageLayer(images[i]) !== null) {
      hasImageRef = true;
      break;
    }
  }
  if (!hasImageRef) return unlayered(elementProps, layerSlot);

  const { View, Image } = getRNComponents();
  if (Image === null) return unlayered(elementProps, layerSlot);

  const sizes = readLayered(flat, 'backgroundSize', 'experimental_backgroundSize');
  const positions = readLayered(flat, 'experimental_backgroundPosition', 'backgroundPosition');
  const repeats = readLayered(flat, 'experimental_backgroundRepeat', 'backgroundRepeat');

  const layers: React.ReactElement[] = [];
  for (let i = images.length - 1; i >= 0; i--) {
    const image = images[i];
    if (image.length === 0) continue;
    const url = parseImageLayer(image);
    const key = `__sc_bg_img_${i}`;
    if (url !== null) {
      layers.push(
        React.createElement(Image, {
          key,
          pointerEvents: 'none',
          resizeMode: parseResizeMode(sizes ? sizes[i % sizes.length] : undefined),
          source: { uri: url },
          style: { bottom: 0, left: 0, position: 'absolute', right: 0, top: 0 },
        })
      );
      continue;
    }
    if (View === null) continue;
    const layerStyle: Record<string, unknown> = {
      backgroundImage: image,
      bottom: 0,
      experimental_backgroundImage: image,
      left: 0,
      position: 'absolute',
      right: 0,
      top: 0,
    };
    applyLayered(layerStyle, sizes, i, 'experimental_backgroundSize', 'backgroundSize');
    if (typeof layerStyle.backgroundSize === 'string') {
      layerStyle.experimental_backgroundSize = substituteBackgroundSizeKeywordsForNative(
        layerStyle.backgroundSize
      );
    }
    applyLayered(layerStyle, positions, i, 'experimental_backgroundPosition', 'backgroundPosition');
    applyLayered(layerStyle, repeats, i, 'experimental_backgroundRepeat', 'backgroundRepeat');
    layers.push(
      React.createElement(View, {
        key,
        pointerEvents: 'none',
        shouldRasterizeIOS: false,
        style: layerStyle,
      })
    );
  }
  if (layers.length === 0) return unlayered(elementProps, layerSlot);

  const wrapperStyle: Record<string, unknown> = {};
  for (const k in flat) {
    if (!BG_IMAGE_STRIP_KEYS.has(k)) wrapperStyle[k] = flat[k];
  }

  return { ...elementProps, children: slotChildren(layers, elementProps), style: wrapperStyle };
}

/**
 * Build one absolutely-positioned blend layer. Shared shell for the
 * bgColor backdrop, photo wrappers, and gradient wrappers; the call
 * sites differ only in `extraStyle` and the optional Image child.
 *
 * `blend === null` is the bgColor backdrop case: no mixBlendMode
 * (compositing it would re-blend the bgColor with the wrapper's
 * parent), but raster pinning still applies so the backdrop bitmap
 * lives in the same sRGB-encoded buffer as the overlay layers.
 */
function createBlendLayer(
  View: BlendLayerComponent,
  key: string,
  blend: string | null,
  extraStyle: Record<string, unknown>,
  child?: React.ReactNode
): React.ReactElement {
  const style: Record<string, unknown> = {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    ...extraStyle,
  };
  if (blend !== null) style.mixBlendMode = blend;
  return React.createElement(
    View,
    {
      key,
      pointerEvents: 'none',
      shouldRasterizeIOS: true,
      style,
    },
    child
  );
}

/**
 * Cycle a layered `background-*` value into the per-layer style at
 * index `i`. Mirrors CSS shorthand semantics: when there are fewer
 * commas than image layers, values cycle by `i % length`. Empty-string
 * values are dropped (no behavioral difference vs. unset).
 */
function applyLayered(
  out: Record<string, unknown>,
  values: string[] | null,
  i: number,
  experimentalKey: string,
  standardKey: string
): void {
  if (values === null) return;
  const v = values[i % values.length];
  if (!v) return;
  out[experimentalKey] = v;
  out[standardKey] = v;
}

// ──────────────────────────────────────────────────────────────────
//  Shared helpers
// ──────────────────────────────────────────────────────────────────

/**
 * Flatten array-form style into a plain object (later entries win).
 * Function-form styles (Pressable state callbacks) and primitives are
 * skipped: the polyfill chain doesn't try to evaluate callbacks.
 */
function flatten(style: unknown, out: Record<string, unknown>): void {
  if (style === null || style === undefined) return;
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) flatten(style[i], out);
    return;
  }
  if (typeof style !== 'object') return;
  for (const k in style as Record<string, unknown>) {
    const v = (style as Record<string, unknown>)[k];
    if (v !== undefined) out[k] = v;
  }
}

/**
 * Cheap pre-check that walks arrays without flattening, returning at
 * the first hit. The hot path for components without
 * `backgroundBlendMode` pays roughly one property-existence check.
 */
export function hasBackgroundBlendMode(style: unknown): boolean {
  if (style === null || style === undefined || typeof style === 'function') {
    return false;
  }
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) {
      if (hasBackgroundBlendMode(style[i])) return true;
    }
    return false;
  }
  if (typeof style !== 'object') return false;
  return (style as Record<string, unknown>).backgroundBlendMode !== undefined;
}

/** Cheap pre-check for `backgroundImage` / `experimental_backgroundImage` in a style or style array. */
function hasBackgroundImage(style: unknown): boolean {
  if (style === null || style === undefined || typeof style === 'function') {
    return false;
  }
  if (Array.isArray(style)) {
    for (let i = 0; i < style.length; i++) {
      if (hasBackgroundImage(style[i])) return true;
    }
    return false;
  }
  if (typeof style !== 'object') return false;
  const s = style as Record<string, unknown>;
  return s.backgroundImage !== undefined || s.experimental_backgroundImage !== undefined;
}

/**
 * Read a `background-*` value (`preferredKey` when both keys are present)
 * and split it on top-level commas. Returns `null` when the value isn't a
 * string the polyfill can consume.
 */
function readLayered(
  flat: Record<string, unknown>,
  preferredKey: string,
  fallbackKey: string
): string[] | null {
  const v = flat[preferredKey] ?? flat[fallbackKey];
  return typeof v === 'string' ? splitTopLevelCommas(v, true) : null;
}

/**
 * Recognize `url(...)`, `image-set(...)`, and `-webkit-image-set(...)`
 * background layers and extract the selected URI. Returns `null` for
 * gradients, colors, or keywords.
 */
function parseImageLayer(image: string): string | null {
  const url = parseUrlLayer(image);
  if (url !== null) return url;
  return parseImageSetLayer(image);
}

function startsWithIgnoreCase(str: string, prefix: string): boolean {
  if (str.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    let a = str.charCodeAt(i);
    let b = prefix.charCodeAt(i);
    if (a >= 0x41 && a <= 0x5a) a += 0x20;
    if (b >= 0x41 && b <= 0x5a) b += 0x20;
    if (a !== b) return false;
  }
  return true;
}

function findClosingParen(str: string, openIndex: number): number {
  let quote = 0;
  for (let i = openIndex + 1; i < str.length; i++) {
    const c = str.charCodeAt(i);
    if (quote !== 0) {
      if (c === 0x5c /* \ */) {
        i++;
      } else if (c === quote) {
        quote = 0;
      }
      continue;
    }
    if (c === 0x22 /* " */ || c === 0x27 /* ' */) {
      quote = c;
    } else if (c === 0x29 /* ) */) {
      return i;
    }
  }
  return -1;
}

/**
 * Parse `image-set(...)` / `-webkit-image-set(...)` and choose the best
 * candidate URI for `PixelRatio.get()`. Supports `x`, `dppx`, and `dpi`
 * density descriptors; omits `type(...)` matching.
 */
function parseImageSetLayer(image: string): string | null {
  let prefixLen = 0;
  if (startsWithIgnoreCase(image, 'image-set(') && image.endsWith(')')) {
    prefixLen = 10;
  } else if (startsWithIgnoreCase(image, '-webkit-image-set(') && image.endsWith(')')) {
    prefixLen = 18;
  } else {
    return null;
  }
  const inner = image.slice(prefixLen, -1).trim();
  if (inner.length === 0) return null;

  const entries = splitTopLevelCommas(inner, true);
  const candidates: Array<{ density: number; uri: string }> = [];
  for (let i = 0; i < entries.length; i++) {
    const parsed = parseImageSetCandidate(entries[i]);
    if (parsed !== null) candidates.push(parsed);
  }
  if (candidates.length === 0) return null;

  const target = getRN().PixelRatio?.get?.() ?? 1;
  let exact: { density: number; uri: string } | null = null;
  let nearestHigher: { density: number; uri: string } | null = null;
  let highest = candidates[0];

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (Math.abs(c.density - target) < 0.001) {
      exact = c;
      break;
    }
    if (c.density > target && (nearestHigher === null || c.density < nearestHigher.density)) {
      nearestHigher = c;
    }
    if (c.density > highest.density) {
      highest = c;
    }
  }
  return (exact ?? nearestHigher ?? highest).uri;
}

const DENSITY_RE = /^(-?(?:\d+(?:\.\d+)?|\.\d+))(x|dppx|dpi)$/i;

function parseImageSetCandidate(raw: string): { density: number; uri: string } | null {
  const s = raw.trim();
  if (s.length === 0) return null;

  let uri: string | null = null;
  let rest = '';
  if (startsWithIgnoreCase(s, 'url(')) {
    const close = findClosingParen(s, 3);
    if (close === -1) return null;
    uri = parseUrlLayer(s.slice(0, close + 1));
    rest = s.slice(close + 1).trim();
  } else {
    const first = s.charCodeAt(0);
    if (first === 0x22 /* " */ || first === 0x27 /* ' */) {
      const close = s.indexOf(s[0], 1);
      if (close === -1) return null;
      uri = s.slice(1, close);
      rest = s.slice(close + 1).trim();
    }
  }
  if (uri === null || uri.length === 0) return null;

  let density = 1;
  if (rest.length > 0) {
    const parts = rest.split(/\s+/);
    for (let i = 0; i < parts.length; i++) {
      const m = DENSITY_RE.exec(parts[i]);
      if (m !== null) {
        const val = Number(m[1]);
        const unit = m[2].toLowerCase();
        if (val > 0) {
          density = unit === 'dpi' ? val / 96 : val;
        }
      }
    }
  }
  return { density, uri };
}

/**
 * Recognize `url(...)` background layers and extract the URL. Strips
 * surrounding single or double quotes per the CSS Values spec. Returns
 * `null` for anything that isn't a `url()` reference (gradient, color,
 * keyword) so the caller can fall back to the gradient render path.
 */
function parseUrlLayer(image: string): string | null {
  if (!startsWithIgnoreCase(image, 'url(') || !image.endsWith(')')) return null;
  let inner = image.slice(4, -1).trim();
  if (inner.length >= 2) {
    const first = inner.charCodeAt(0);
    if (
      (first === 0x22 /* " */ || first === 0x27) /* ' */ &&
      inner.charCodeAt(inner.length - 1) === first
    ) {
      inner = inner.slice(1, -1);
    }
  }
  return inner.length === 0 ? null : inner;
}

/**
 * Map a `background-size` keyword to the `Image` `resizeMode` prop.
 * `cover` and `contain` map directly; the percentage / pixel forms,
 * `auto`, and unset all default to `'cover'` (the most common photo-
 * background expectation, matching CSS's `cover` keyword behavior).
 */
function parseResizeMode(size: string | undefined): 'cover' | 'contain' | 'stretch' | 'center' {
  if (size === 'contain') return 'contain';
  if (size === 'stretch' || size === '100% 100%') return 'stretch';
  if (size === 'center') return 'center';
  return 'cover';
}
