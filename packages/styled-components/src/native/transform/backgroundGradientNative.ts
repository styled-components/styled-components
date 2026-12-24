import { splitTopLevelCommas } from '../../parser/parser';
import { Dict } from '../../types';
import {
  getSystemColorPlatformColor,
  resolveLightDarkForObjectColor,
  scanSystemColorsInValue,
} from './polyfills/systemColors';
import { cssColorRawToRnStyleValue } from './shorthandHelpers';
import { tokenize } from './tokenize';
import { Token } from './tokens';

const LINEAR_GRADIENT_DIRECTION_REGEX =
  /^to\s+(?:top|bottom|left|right)(?:\s+(?:top|bottom|left|right))?$/i;
const LINEAR_GRADIENT_ANGLE_UNIT_REGEX = /^([+-]?\d*\.?\d+)(deg|grad|rad|turn)$/i;

function getAngleInDegrees(angle: string): number | null {
  const match = angle.match(LINEAR_GRADIENT_ANGLE_UNIT_REGEX);
  if (!match) return null;
  const numericValue = parseFloat(match[1]);
  const unit = match[2].toLowerCase();
  switch (unit) {
    case 'deg':
      return numericValue;
    case 'grad':
      return numericValue * 0.9;
    case 'rad':
      return (numericValue * 180) / Math.PI;
    case 'turn':
      return numericValue * 360;
    default:
      return null;
  }
}

function directionKeywordToDirectionField(direction: string): string | null {
  const normalized = direction.replace(/\s+/g, ' ').toLowerCase();
  switch (normalized) {
    case 'to top':
      return '0deg';
    case 'to right':
      return '90deg';
    case 'to bottom':
      return '180deg';
    case 'to left':
      return '270deg';
    case 'to top right':
    case 'to right top':
      return 'to top right';
    case 'to bottom right':
    case 'to right bottom':
      return 'to bottom right';
    case 'to top left':
    case 'to left top':
      return 'to top left';
    case 'to bottom left':
    case 'to left bottom':
      return 'to bottom left';
    default:
      return null;
  }
}

function getPositionFromCSSValue(position: string): number | string | null {
  const lower = position.toLowerCase();
  if (lower.endsWith('px')) return parseFloat(lower);
  if (lower.endsWith('%')) return lower;
  return null;
}

function parseColorStopsSystemColors(
  stopParts: string[]
): { stops: Dict<unknown>[]; hadSystemColor: boolean } | null {
  let hadSystemColor = false;
  const out: Dict<unknown>[] = [];
  let prevStop: Token[] | null = null;

  for (let i = 0; i < stopParts.length; i++) {
    const colorStopParts = tokenize(stopParts[i]);
    if (colorStopParts.length === 0) return null;

    const fold = (colorTok: string): unknown => {
      if (getSystemColorPlatformColor(colorTok) !== null) hadSystemColor = true;
      return resolveLightDarkForObjectColor(cssColorRawToRnStyleValue(colorTok));
    };

    if (colorStopParts.length === 3) {
      const colorTok = colorStopParts[0].raw;
      const position1 = getPositionFromCSSValue(colorStopParts[1].raw);
      const position2 = getPositionFromCSSValue(colorStopParts[2].raw);
      if (position1 === null || position2 === null) return null;
      out.push({
        color: fold(colorTok),
        positions: [String(position1), String(position2)],
      });
    } else if (colorStopParts.length === 2) {
      const colorTok = colorStopParts[0].raw;
      const position = getPositionFromCSSValue(colorStopParts[1].raw);
      if (position === null) return null;
      out.push({
        color: fold(colorTok),
        positions: [String(position)],
      });
    } else if (colorStopParts.length === 1) {
      const position = getPositionFromCSSValue(colorStopParts[0].raw);
      if (position !== null) {
        if (
          (prevStop !== null &&
            prevStop.length === 1 &&
            getPositionFromCSSValue(prevStop[0].raw) !== null) ||
          i === stopParts.length - 1 ||
          i === 0
        ) {
          return null;
        }
        out.push({
          color: null,
          positions: [String(position)],
        });
      } else {
        out.push({ color: fold(colorStopParts[0].raw) });
      }
    } else {
      return null;
    }
    prevStop = colorStopParts;
  }

  return { stops: out, hadSystemColor };
}

function linearGradientInner(trimmedLayer: string): string | null {
  const head = 'linear-gradient(';
  const lc = trimmedLayer.toLowerCase();
  if (!lc.startsWith(head)) return null;
  let depth = 0;
  let start = -1;
  for (let i = 0; i < trimmedLayer.length; i++) {
    const ch = trimmedLayer[i];
    if (ch === '(') {
      if (depth === 0) start = i + 1;
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0 && start !== -1) {
        return trimmedLayer.slice(start, i);
      }
    }
  }
  return null;
}

function parseLinearGradientLayer(
  trimmedLayer: string
): { obj: Dict<unknown>; hadSystemColor: boolean } | null {
  const inner = linearGradientInner(trimmedLayer.trim());
  if (inner === null) return null;

  const parts = splitTopLevelCommas(inner.trim(), false).map(p => p.trim());
  if (parts.length === 0) return null;

  let direction: string | undefined;
  let rest = parts;
  const head = parts[0].trim().toLowerCase();

  if (LINEAR_GRADIENT_ANGLE_UNIT_REGEX.test(head)) {
    const angleDeg = getAngleInDegrees(parts[0].trim());
    if (angleDeg === null) return null;
    direction = `${angleDeg}deg`;
    rest = parts.slice(1);
  } else if (LINEAR_GRADIENT_DIRECTION_REGEX.test(head)) {
    const dk = directionKeywordToDirectionField(parts[0].trim());
    if (dk === null) return null;
    direction = dk;
    rest = parts.slice(1);
  }

  const parsedStops = parseColorStopsSystemColors(rest);
  if (parsedStops === null) return null;

  const obj: Dict<unknown> = {
    colorStops: parsedStops.stops,
    type: 'linear-gradient',
  };
  if (direction !== undefined) obj.direction = direction;

  return { obj, hadSystemColor: parsedStops.hadSystemColor };
}

/**
 * When `linear-gradient()` stops use CSS system color keywords, RN's string parser
 * rejects them (`processColor`). Emit structured gradient objects for the array path,
 * or substitute string-valued system colors inline so `buildResolver` resolves them.
 * Linear gradients only; `radial-gradient()` passes through unchanged.
 */
export function maybeExpandBackgroundImageSystemColors(rawValue: string): string | Dict<unknown>[] {
  const normalized = rawValue.replace(/\n/g, ' ');
  const lower = normalized.toLowerCase();
  if (lower.indexOf('linear-gradient(') === -1 || lower.includes('radial-gradient')) {
    return rawValue;
  }

  const scan = scanSystemColorsInValue(rawValue);
  if (scan === null) return rawValue;
  if (!scan.hasObject) return scan.stringSubstituted;

  const layers = splitTopLevelCommas(normalized, true).filter(Boolean);
  if (layers.length === 0) return rawValue;

  let anySystem = false;
  const out: Dict<unknown>[] = [];

  for (let i = 0; i < layers.length; i++) {
    const parsed = parseLinearGradientLayer(layers[i].trim());
    if (parsed === null) return rawValue;
    if (parsed.hadSystemColor) anySystem = true;
    out.push(parsed.obj);
  }

  return anySystem ? out : rawValue;
}
