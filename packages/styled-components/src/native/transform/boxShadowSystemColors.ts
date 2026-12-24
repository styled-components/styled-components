import { splitTopLevelCommas } from '../../parser/parser';
import { Dict } from '../../types';
import {
  getSystemColorPlatformColor,
  resolveLightDarkForObjectColor,
  scanSystemColorsInValue,
} from './polyfills/systemColors';
import { cssColorRawToRnStyleValue, isSingleTokenColorArg } from './shorthandHelpers';
import { tokenize } from './tokenize';
import { TokenKind } from './tokens';

function parseBoxShadowLayer(
  trimmed: string
): { layer: Dict<unknown>; hadSystemColor: boolean } | null {
  const boxShadow: Dict<unknown> = {};
  let offsetX: string | undefined;
  let offsetY: string | undefined;
  let keywordDetectedAfterLength = false;
  let lengthCount = 0;
  let hadSystemColor = false;

  const tokens = tokenize(trimmed);
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const arg = tok.raw;
    if (isSingleTokenColorArg(arg)) {
      if (boxShadow.color !== undefined) return null;
      if (offsetX !== undefined) keywordDetectedAfterLength = true;
      if (getSystemColorPlatformColor(arg) !== null) hadSystemColor = true;
      boxShadow.color = resolveLightDarkForObjectColor(cssColorRawToRnStyleValue(arg));
      continue;
    }
    if (tok.kind === TokenKind.Ident && tok.name === 'inset') {
      if (boxShadow.inset !== undefined) return null;
      if (offsetX !== undefined) keywordDetectedAfterLength = true;
      boxShadow.inset = true;
      continue;
    }
    switch (lengthCount) {
      case 0:
        offsetX = arg;
        lengthCount++;
        break;
      case 1:
        if (keywordDetectedAfterLength) return null;
        offsetY = arg;
        lengthCount++;
        break;
      case 2:
        if (keywordDetectedAfterLength) return null;
        boxShadow.blurRadius = arg;
        lengthCount++;
        break;
      case 3:
        if (keywordDetectedAfterLength) return null;
        boxShadow.spreadDistance = arg;
        lengthCount++;
        break;
      default:
        return null;
    }
  }

  if (offsetX === undefined || offsetY === undefined) return null;

  boxShadow.offsetX = offsetX;
  boxShadow.offsetY = offsetY;
  return { layer: boxShadow, hadSystemColor };
}

/**
 * When a CSS system color keyword appears in `box-shadow`, RN's string parser
 * cannot detect the color token (`processColor` rejects the keyword). Expand
 * to the object-array form so `color` can be a `PlatformColor`, or substitute
 * string-valued system colors inline so `buildResolver` can resolve them.
 */
export function maybeExpandBoxShadowSystemColors(rawValue: string): string | Dict<unknown>[] {
  const scan = scanSystemColorsInValue(rawValue);
  if (scan === null) return rawValue;
  if (!scan.hasObject) return scan.stringSubstituted;

  const normalized = rawValue.replace(/\n/g, ' ');
  const layerStrings = splitTopLevelCommas(normalized, true);
  if (layerStrings.length === 0) return rawValue;

  let anySystem = false;
  const layers: Dict<unknown>[] = [];

  for (let i = 0; i < layerStrings.length; i++) {
    const parsed = parseBoxShadowLayer(layerStrings[i].trim());
    if (parsed === null) return rawValue;
    if (parsed.hadSystemColor) anySystem = true;
    layers.push(parsed.layer);
  }

  return anySystem ? layers : rawValue;
}
