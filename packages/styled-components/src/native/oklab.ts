/** Linear-light sRGB triple (0..1 in-gamut, unclamped when out-of-gamut). */
export interface LinearRGB {
  b: number;
  g: number;
  r: number;
}

/** Display-space sRGB triple (0..1 channels) plus alpha (0..1). */
export interface OklabRGB {
  a: number;
  b: number;
  g: number;
  r: number;
}

/** Oklab coordinates plus alpha (0..1). */
export interface OklabTriple {
  L: number;
  a: number;
  alpha: number;
  b: number;
}

/**
 * ASCII hex charCode to 0..15 nibble, or -1 for non-hex characters.
 */
export function hexNibble(c: number): number {
  if (c >= 48 && c <= 57) return c - 48;
  if (c >= 65 && c <= 70) return c - 55;
  if (c >= 97 && c <= 102) return c - 87;
  return -1;
}

/** Display-space sRGB channel (0..1) to linear light. */
export function srgbToLinear(v: number): number {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  return x <= 0.04045 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
}

/** Linear-light sRGB channel (clamped to 0..1) to display-space sRGB. */
export function linearToSrgb(v: number): number {
  const x = v < 0 ? 0 : v > 1 ? 1 : v;
  return x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
}

/** Pure Oklab to linear sRGB conversion (Bottosson's matrices). No clipping. */
function oklabToLinearRgb(L: number, a: number, b: number): LinearRGB {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;
  return {
    b: -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
    g: -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    r: 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
  };
}

/** Linear sRGB to Oklab. Inverse of {@link oklabToLinearRgb}. */
export function linearRgbToOklab(
  r: number,
  g: number,
  b: number
): { L: number; a: number; b: number } {
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const l_ = Math.cbrt(l);
  const m_ = Math.cbrt(m);
  const s_ = Math.cbrt(s);
  return {
    L: 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_,
    a: 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_,
    b: 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_,
  };
}

/** Display-space sRGB (0..1) to Oklab; alpha passes through unchanged. */
export function srgbToOklab(r: number, g: number, b: number, alpha: number): OklabTriple {
  const ok = linearRgbToOklab(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
  return { L: ok.L, a: ok.a, alpha, b: ok.b };
}

function inSrgbGamut(c: LinearRGB): boolean {
  const E = 1e-6;
  return c.r >= -E && c.r <= 1 + E && c.g >= -E && c.g <= 1 + E && c.b >= -E && c.b <= 1 + E;
}

function finalizeSrgb(c: LinearRGB, alpha: number): OklabRGB {
  return {
    a: alpha,
    b: linearToSrgb(c.b),
    g: linearToSrgb(c.g),
    r: linearToSrgb(c.r),
  };
}

function mapOklchToSrgb(L: number, a: number, b: number, alpha: number): OklabRGB {
  const cHi = Math.hypot(a, b);
  if (!Number.isFinite(cHi) || cHi === 0) {
    return finalizeSrgb(oklabToLinearRgb(L, 0, 0), alpha);
  }
  const ax = a / cHi;
  const ay = b / cHi;
  let lo = 0;
  let hi = Math.min(cHi, 0.5);
  for (let iter = 0; iter < 32 && hi - lo > 0.0001; iter++) {
    const mid = (lo + hi) * 0.5;
    if (inSrgbGamut(oklabToLinearRgb(L, ax * mid, ay * mid))) lo = mid;
    else hi = mid;
  }
  return finalizeSrgb(oklabToLinearRgb(L, ax * lo, ay * lo), alpha);
}

/**
 * Oklab to display-space sRGB (0..1). In-gamut input goes straight through gamma
 * encoding; out-of-gamut input runs bounded OKLCh chroma bisection. Non-finite
 * chroma falls back cleanly to achromatic gray at L without looping.
 */
export function oklabToRgb(L: number, a: number, b: number, alpha: number): OklabRGB {
  if (!Number.isFinite(L)) {
    const g = L > 0 ? 1 : 0;
    return { a: alpha, b: g, g, r: g };
  }
  if (L >= 1) return { a: alpha, b: 1, g: 1, r: 1 };
  if (L <= 0) return { a: alpha, b: 0, g: 0, r: 0 };
  if (!Number.isFinite(a) || !Number.isFinite(b)) {
    return finalizeSrgb(oklabToLinearRgb(L, 0, 0), alpha);
  }
  const lin = oklabToLinearRgb(L, a, b);
  if (inSrgbGamut(lin)) return finalizeSrgb(lin, alpha);
  return mapOklchToSrgb(L, a, b, alpha);
}
