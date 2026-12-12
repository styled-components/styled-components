/**
 * CSS properties that accept unitless numeric values.
 * Inlined from @emotion/unitless with IE-only entries removed
 * (boxFlex, boxFlexGroup, boxOrdinalGroup, flexPositive, flexNegative,
 * flexOrder, msGridRow, msGridRowSpan, msGridColumn, msGridColumnSpan),
 * plus gridArea and lineClamp, which React's inline styles also leave unitless,
 * as well as fontSizeAdjust, hyphenateLimitChars, initialLetter, mathDepth,
 * shapeImageThreshold, and the maskBorder* aliases of the borderImage* entries.
 */
const unitless = new Set(
  'animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth columnCount columns flex flexGrow flexShrink fontSizeAdjust gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight hyphenateLimitChars initialLetter lineClamp lineHeight maskBorderOutset maskBorderSlice maskBorderWidth mathDepth opacity order orphans scale shapeImageThreshold tabSize widows zIndex zoom WebkitLineClamp fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth'.split(
    ' '
  )
);

/**
 * The list above is camelCase, but style objects also accept hyphenated keys
 * (`'z-index'`) and vendor-prefixed spellings (`'-webkit-flex-grow'`,
 * `'WebkitFlexGrow'`, `'msFlexGrow'`). Those name the same property, so
 * normalize them to the unprefixed camelCase form before the lookup. The
 * plain camelCase path stays a single set lookup.
 */
function isUnitless(name: string): boolean {
  if (unitless.has(name)) return true;

  let normalized = name;
  if (normalized.indexOf('-') !== -1) {
    normalized = normalized
      .toLowerCase()
      .replace(/-([a-z])/g, (_match, letter: string) => letter.toUpperCase());
  }
  const prefixLength = normalized.startsWith('Webkit')
    ? 6
    : normalized.startsWith('Moz')
      ? 3
      : normalized.startsWith('ms') || normalized.startsWith('O')
        ? normalized[0] === 'm'
          ? 2
          : 1
        : 0;
  if (prefixLength !== 0 && normalized.length > prefixLength) {
    const rest = normalized.slice(prefixLength);
    if (rest[0] >= 'A' && rest[0] <= 'Z') {
      normalized = rest[0].toLowerCase() + rest.slice(1);
    }
  }

  return normalized !== name && unitless.has(normalized);
}

// Taken from https://github.com/facebook/react/blob/b87aabdfe1b7461e7331abb3601d9e6bb27544bc/packages/react-dom/src/shared/dangerousStyleValue.js
export default function addUnitIfNeeded(name: string, value: unknown) {
  // https://github.com/amilajack/eslint-plugin-flowtype-errors/issues/133
  if (value == null || typeof value === 'boolean' || value === '') {
    return '';
  }

  if (typeof value === 'number' && value !== 0 && !isUnitless(name) && !name.startsWith('--')) {
    return value + 'px'; // Presumes implicit 'px' suffix for unitless numbers except for CSS variables
  }

  return String(value).trim();
}
