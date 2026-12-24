import { Dict } from '../../types';
import * as $ from '../../utils/charCodes';
import { camelize } from '../camelize';
import {
  getReactNativePlatformOS,
  runWithWarningsSuppressed,
  warnIfAndroidSkew,
  warnIfIosGatedFilter,
  warnIfUnsupportedVerticalAlign,
  warnOnce,
} from './dev';
import {
  getPassthroughKeys,
  isValidLayeredBackgroundValue,
  normalizeBackgroundPositionValue,
  substituteBackgroundSizeKeywordsForNative,
} from './passthrough';
import { ensureFeatureLoaded, getColorMathPack } from '../features/registry';
import {
  clampNumericResult,
  mathRangeOf,
  numericResultToRn,
  resolveStaticMathFunction,
} from './polyfills/mathFns';
import {
  buildResolver,
  findThemePlaceholders,
  mentionsUnsupportedMathKeyword,
} from './polyfills/resolvers';
import { hasRelativeFromPrefix } from './polyfills/relativeColorPrefix';
import { getSystemColorPlatformColor } from './polyfills/systemColors';
import { getShorthand } from './shorthands';
import { tokenize } from './tokenize';
import { Token, TokenKind } from './tokens';
import { warnIfConicGradientNative } from './handlers/background';
import {
  warnIfUnsupportedTextDecorationColor,
  warnIfUnsupportedTextDecorationStyle,
} from './handlers/text';
import { maybeExpandBackgroundImageSystemColors } from './backgroundGradientNative';
import { maybeExpandBoxShadowSystemColors } from './boxShadowSystemColors';
import { maybeExpandFilterDropShadowSystemColors } from './filterSystemColors';
import { coerceRawValue } from './units';

import './shorthands.register';
import './polyfills/colorScheme';
import { resolveCssWideKeyword } from './polyfills/cssWideKeywords';

type SinglePassthroughHandler = (value: string, rawValue: string) => Dict<unknown>;
const SINGLE_PASSTHROUGH_HANDLERS: Record<string, SinglePassthroughHandler> = {
  boxShadow: value => ({ boxShadow: maybeExpandBoxShadowSystemColors(value) }),
  direction: value => ({ direction: value, writingDirection: value }),
  filter: value => ({ filter: maybeExpandFilterDropShadowSystemColors(value) }),
  isolation: value => {
    if (value !== 'isolate') return { isolation: value };
    return getReactNativePlatformOS() === 'macos'
      ? { isolation: value, renderToHardwareTextureAndroid: true, shouldRasterizeIOS: true }
      : { isolation: value, renderToHardwareTextureAndroid: true };
  },
};

/**
 * Transforms a single CSS declaration into a React Native style partial,
 * resolving system colors, shorthands, static math, and modern color functions.
 */
export function transformDecl(prop: string, rawValue: string): Dict<unknown> {
  if (rawValue.indexOf('\0') === -1) return transformValue(prop, rawValue);
  return transformWithPlaceholders(prop, rawValue);
}

const isColorKey = (key: string): boolean => key === 'color' || key.endsWith('Color');

function isEmpty(dict: Dict<unknown>): boolean {
  for (const _key in dict) return false;
  return true;
}

function transformWithPlaceholders(prop: string, rawValue: string): Dict<unknown> {
  const parts = findThemePlaceholders(rawValue);
  if (parts.length === 0) return transformValue(prop, rawValue);

  const probe = runWithWarningsSuppressed(() => transformValue(prop, rawValue));
  const dropped = isEmpty(probe);
  let text = '';
  let copied = 0;
  for (let i = 0; i < parts.length; i++) {
    const { end, fallback, keys, start } = parts[i];
    const placeholder = rawValue.slice(start, end);
    let wholeColor = false;
    if (!dropped) {
      for (const key in probe) {
        if (isColorKey(key) && probe[key] === placeholder) wholeColor = true;
      }
    }
    if (wholeColor) continue;

    if (__DEV__) {
      const path = keys.join('.');
      warnOnce(
        'native-theme-value-not-text',
        `The theme value at \`${path}\` is not text, so \`${prop}\` uses its default, "${fallback}". A theme value that is not text (a platform color, for example) works only as a whole color value, such as \`color\` or \`border-color\`. Give \`${prop}\` a text value, or set the platform color on a color property of its own.`,
        path + ':' + prop
      );
    }
    text += rawValue.slice(copied, start) + fallback;
    copied = end;
  }
  if (copied === 0) return __DEV__ ? transformValue(prop, rawValue) : probe;
  return transformValue(prop, text + rawValue.slice(copied));
}

function transformValue(prop: string, rawValue: string): Dict<unknown> {
  const camel = camelize(prop);

  if (__DEV__ && asCssWideKeyword(rawValue) === null && rawValue.indexOf('var(') === -1) {
    if (camel === 'textDecorationColor') {
      warnIfUnsupportedTextDecorationColor(rawValue);
    } else if (camel === 'textDecorationStyle') {
      warnIfUnsupportedTextDecorationStyle(rawValue);
    }
  }

  if (
    isColorKey(camel) &&
    camel !== 'accentColor' &&
    camel !== 'caretColor' &&
    rawValue.length > 0 &&
    rawValue.indexOf(' ') === -1 &&
    rawValue.indexOf('(') === -1 &&
    rawValue.indexOf(',') === -1 &&
    rawValue.charCodeAt(0) !== $.HASH
  ) {
    const platformColor = getSystemColorPlatformColor(rawValue);
    if (platformColor !== null) return { [camel]: platformColor };
  }

  if (camel === 'zIndex' && rawValue.trim() === 'auto') return {};

  if (camel === 'order') {
    if (__DEV__) {
      warnOnce(
        'native-order-unsupported',
        '`order: ' +
          rawValue +
          '` has no effect on React Native; iOS and Android render children in JSX order. Reorder the JSX children directly, or use `flex-direction: row-reverse` / `column-reverse` to flip a whole axis.',
        rawValue
      );
    }
    return {};
  }

  if (camel === 'display') {
    const lowerDisplay = rawValue.trim().toLowerCase();
    if (lowerDisplay === 'grid' || lowerDisplay === 'inline-grid') {
      ensureFeatureLoaded('grid');
      if (lowerDisplay === 'grid') {
        return { __scGridContainer: true, display: 'flex', flexDirection: 'row', flexWrap: 'wrap' };
      }
    }
  }

  const wideKeyword = asCssWideKeyword(rawValue);
  if (wideKeyword !== null) {
    return resolveCssWideKeyword(prop, camel, wideKeyword);
  }

  const passthroughKeys = getPassthroughKeys(camel);
  if (passthroughKeys !== undefined) {
    if (__DEV__) {
      if (passthroughKeys[0] === 'transform') {
        warnIfAndroidSkew(rawValue);
      } else if (camel === 'verticalAlign') {
        warnIfUnsupportedVerticalAlign(rawValue);
      } else if (camel === 'filter') {
        warnIfIosGatedFilter(rawValue);
      }
    }
    if (!isValidLayeredBackgroundValue(camel, rawValue)) {
      if (__DEV__) {
        warnOnce(
          'native-shorthand-parse',
          `the value "${rawValue}" could not be parsed for property "${prop}". The declaration was ignored. Rewrite the value in standard CSS syntax.`,
          camel + ':' + rawValue
        );
      }
      return {};
    }
    const value =
      camel === 'backgroundPosition' ? normalizeBackgroundPositionValue(rawValue) : rawValue;
    if (passthroughKeys.length === 1) {
      const handler = SINGLE_PASSTHROUGH_HANDLERS[camel];
      if (handler !== undefined) return handler(value, rawValue);
      return { [passthroughKeys[0]]: value };
    }
    if (__DEV__ && camel === 'backgroundImage' && value.indexOf('conic-gradient(') !== -1) {
      warnIfConicGradientNative(value);
    }
    const nativeImage =
      camel === 'backgroundImage' ? maybeExpandBackgroundImageSystemColors(value) : value;
    const out: Dict<unknown> = {};
    for (let i = 0; i < passthroughKeys.length; i++) {
      const key = passthroughKeys[i];
      if (key === 'experimental_backgroundImage') {
        out[key] = nativeImage;
        continue;
      }
      out[key] =
        key === 'experimental_backgroundSize'
          ? substituteBackgroundSizeKeywordsForNative(value)
          : value;
    }
    return out;
  }

  let tokens: Token[] | null = null;

  const shorthand = getShorthand(camel);
  if (shorthand !== undefined) {
    tokens = tokenize(rawValue);
    const out = shorthand(tokens, rawValue);
    if (out !== null) {
      if (rawValue.indexOf('(') !== -1 && hasUnbuildableMathText(out)) {
        if (__DEV__ && !mentionsUnsupportedMathKeyword(rawValue)) {
          warnMathUnresolvable(camel, rawValue);
        }
        return {};
      }
      return out;
    }
    if (__DEV__) {
      warnOnce(
        'native-shorthand-parse',
        `the value "${rawValue}" could not be parsed for property "${camel}". The declaration was ignored. Rewrite the value in standard CSS syntax.`,
        camel + ':' + rawValue
      );
    }
    return {};
  }

  if (mightBeMathFn(rawValue)) {
    tokens = tokens ?? tokenize(rawValue);
    if (tokens.length === 1 && tokens[0].kind === TokenKind.Function) {
      const numeric = resolveStaticMathFunction(tokens[0]);
      if (numeric !== null) {
        if (numeric.unit === '' || numeric.unit === 'px' || numeric.unit === '%') {
          const result =
            camel === 'opacity' && numeric.unit === '%'
              ? { unit: '', value: numeric.value / 100 }
              : numeric;
          const range = mathRangeOf(camel);
          return {
            [camel]: numericResultToRn(
              range === undefined ? result : clampNumericResult(result, range)
            ),
          };
        }
      }
    }

    const signedName = __DEV__ && /(?:^|[\s(,*/])-(?!infinity\b)[a-z]/i.test(rawValue);
    if (signedName) {
      warnOnce(
        'native-math-signed-name',
        `the value "${rawValue}" for "${camel}" puts a sign on a name, which CSS reads as a different name, so React Native cannot resolve it. ` +
          'Write `-1 * pi` rather than `-pi`.',
        camel + ':' + rawValue
      );
    }

    if (
      tokens.length === 1 &&
      tokens[0].kind === TokenKind.Function &&
      buildResolver(rawValue, camel) === null
    ) {
      if (__DEV__ && !signedName && !mentionsUnsupportedMathKeyword(rawValue)) {
        warnMathUnresolvable(camel, rawValue);
      }
      return {};
    }
  }

  if (mightBeModernColor(rawValue)) {
    const colorMath = getColorMathPack();
    if (colorMath !== undefined) {
      tokens = tokens ?? tokenize(rawValue);
      if (tokens.length === 1 && tokens[0].kind === TokenKind.Function) {
        const tok = tokens[0];
        const hex = runWithWarningsSuppressed(() => colorMath.staticColorFunctionToHex(tok));
        if (hex !== null) return { [camel]: hex };
      }
      if (buildResolver(rawValue, camel) === null) {
        if (__DEV__) {
          warnOnce(
            'native-modern-color-cant-fold',
            `the value "${rawValue}" for "${camel}" uses a modern color form React Native cannot render directly. ` +
              `Use a literal \`#hex\`, \`rgb()\`, or \`hsl()\` value, or make sure any color math can be resolved before render.`,
            camel + ':' + rawValue
          );
        }
        return {};
      }
    }
  }

  return { [camel]: coerceRawValue(camel, rawValue) };
}

function warnMathUnresolvable(camel: string, rawValue: string): void {
  warnOnce(
    'native-math-unresolvable',
    `the value "${rawValue}" for "${camel}" is a math function React Native cannot resolve, so the declaration was ignored. ` +
      'Give every operand the same type, and put font-relative or viewport operands in calc(), min(), max() or clamp().',
    camel + ':' + rawValue
  );
}

function hasUnbuildableMathText(out: Dict<unknown>): boolean {
  for (const key in out) {
    const v = out[key];
    if (
      typeof v === 'string' &&
      (v.startsWith('calc(') ||
        v.startsWith('min(') ||
        v.startsWith('max(') ||
        v.startsWith('clamp(')) &&
      buildResolver(v, key) === null
    ) {
      return true;
    }
  }
  return false;
}

function hasUpperInPrefix(v: string, endExclusive: number): boolean {
  const limit = v.length < endExclusive ? v.length : endExclusive;
  for (let i = 0; i < limit; i++) {
    const c = v.charCodeAt(i);
    if (c >= 0x41 && c <= 0x5a) return true;
  }
  return false;
}

function mightBeMathFn(v: string): boolean {
  if (v.length <= 4) return false;
  const haystack = hasUpperInPrefix(v, 9) ? v.toLowerCase() : v;
  const c0 = haystack.charCodeAt(0);
  if (c0 === 0x63)
    return (
      haystack.startsWith('calc(') || haystack.startsWith('clamp(') || haystack.startsWith('cos(')
    );
  if (c0 === 0x6d)
    return (
      haystack.startsWith('min(') || haystack.startsWith('max(') || haystack.startsWith('mod(')
    );
  if (c0 === 0x72) return haystack.startsWith('round(') || haystack.startsWith('rem(');
  if (c0 === 0x73)
    return (
      haystack.startsWith('sin(') || haystack.startsWith('sqrt(') || haystack.startsWith('sign(')
    );
  if (c0 === 0x74) return haystack.startsWith('tan(');
  if (c0 === 0x61)
    return (
      haystack.startsWith('abs(') ||
      haystack.startsWith('asin(') ||
      haystack.startsWith('acos(') ||
      haystack.startsWith('atan(') ||
      haystack.startsWith('atan2(')
    );
  if (c0 === 0x70) return haystack.startsWith('pow(') || haystack.startsWith('progress(');
  if (c0 === 0x68) return haystack.startsWith('hypot(');
  if (c0 === 0x6c) return haystack.startsWith('log(');
  if (c0 === 0x65) return haystack.startsWith('exp(');
  return false;
}

function asCssWideKeyword(v: string): string | null {
  const trimmed = v.trim();
  if (trimmed.length === 0) return null;
  const c0 = trimmed.charCodeAt(0) | 0x20;
  if (c0 !== 0x69 && c0 !== 0x75 && c0 !== 0x72) return null;
  const t = trimmed.toLowerCase();
  if (t === 'initial' || t === 'inherit' || t === 'unset' || t === 'revert' || t === 'revert-layer')
    return t;
  return null;
}

function mightBeModernColor(v: string): boolean {
  if (v.length < 5) return false;
  const haystack = hasUpperInPrefix(v, 15) ? v.toLowerCase() : v;
  const c0 = haystack.charCodeAt(0);
  if (c0 === 0x6f) return haystack.startsWith('oklch(') || haystack.startsWith('oklab(');
  if (c0 === 0x6c) return haystack.startsWith('lch(') || haystack.startsWith('lab(');
  if (c0 === 0x63)
    return (
      haystack.startsWith('color-mix(') ||
      haystack.startsWith('color(') ||
      haystack.startsWith('contrast-color(')
    );
  if (c0 === 0x72) {
    if (haystack.startsWith('rgb(')) return hasRelativeFromPrefix(v, 3);
    if (haystack.startsWith('rgba(')) return hasRelativeFromPrefix(v, 4);
    return false;
  }
  if (c0 === 0x68) {
    if (haystack.startsWith('hsl(') || haystack.startsWith('hwb('))
      return hasRelativeFromPrefix(v, 3);
    if (haystack.startsWith('hsla(')) return hasRelativeFromPrefix(v, 4);
    return false;
  }
  return false;
}
