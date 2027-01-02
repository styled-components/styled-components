/**
 * RN props where a bare CSS number / `Xpx` / `0` / `X%` / `auto` is
 * accepted. These are the properties whose values we want to reduce
 * to plain JS primitives where possible.
 *
 * RN's own DimensionValue is `number | 'auto' | '${number}%' | null`.
 * We never try to emit `'10px'`; RN treats strings-with-units as
 * invalid for dimension props (outside of a few exceptions like
 * `borderRadius` which accepts `"10px"` strings since 0.78).
 */

import * as $ from '../../utils/charCodes';

/**
 * CSS Values 4 absolute-length ratios, anchored at 1in === 96px; RN dp
 * === CSS px so no device-pixel-ratio multiply. Shared by every native
 * Length-token fold (font metrics, scroll-timeline range offsets).
 */
export const ABSOLUTE_LENGTH_PX_PER_UNIT: Record<string, number> = {
  cm: 96 / 2.54,
  in: 96,
  mm: 96 / 25.4,
  pc: 16,
  pt: 96 / 72,
  px: 1,
  q: 96 / (25.4 * 4),
};

const UNITLESS_NUMERIC_PROPS = new Set([
  'opacity',
  'flex',
  'flexGrow',
  'flexShrink',
  'zIndex',
  'aspectRatio',
  'fontWeight',
  'elevation',
  'shadowOpacity',
]);

const ABS_LENGTH_RE = /^([+-]?(?:\d*\.)?\d+(?:e[+-]?\d+)?)(px|pt|pc|in|cm|mm|q)?$/i;

/**
 * Convert an angle value in `deg`, `rad`, `grad`, or `turn` to degrees,
 * returning `null` for unrecognized units.
 */
export function angleToDeg(value: number, unit: string): number | null {
  switch (unit) {
    case 'deg':
      return value;
    case 'rad':
      return (value * 180) / Math.PI;
    case 'grad':
      return value * 0.9;
    case 'turn':
      return value * 360;
    default:
      return null;
  }
}

/**
 * Convert a raw post-tokenize string to React Native's preferred form for a
 * given property: unitless numeric props become numbers, absolute CSS lengths
 * fold to dp numbers, and unrecognized values pass through unchanged.
 */
export function coerceRawValue(prop: string, value: string): number | string | null {
  if (UNITLESS_NUMERIC_PROPS.has(prop)) {
    if (prop === 'opacity' && value.charCodeAt(value.length - 1) === $.PERCENT) {
      const percent = value.length > 1 ? Number(value.slice(0, -1)) : Number.NaN;
      return Number.isFinite(percent) ? percent / 100 : value;
    }
    const n = Number(value);
    return Number.isFinite(n) ? n : value;
  }
  const c0 = value.charCodeAt(0);
  if ((c0 >= $.DIGIT_0 && c0 <= $.DIGIT_9) || c0 === $.HYPHEN || c0 === $.DOT || c0 === $.PLUS) {
    const match = ABS_LENGTH_RE.exec(value);
    if (match) {
      const num = parseFloat(match[1]);
      const unit = match[2];
      if (unit === undefined) return num;
      const lower = unit.toLowerCase();
      if (lower === 'px') return num;
      const ratio = ABSOLUTE_LENGTH_PX_PER_UNIT[lower];
      return ratio !== undefined ? num * ratio : num;
    }
  }
  return value;
}
