import { camelizeProp } from './camelizeProp';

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
  'animationIterationCount aspectRatio borderImageOutset borderImageSlice borderImageWidth columnCount columns flex flexGrow flexShrink fontSizeAdjust gridArea gridRow gridRowEnd gridRowSpan gridRowStart gridColumn gridColumnEnd gridColumnSpan gridColumnStart fontWeight hyphenateLimitChars initialLetter lineClamp lineHeight maskBorderOutset maskBorderSlice maskBorderWidth mathDepth opacity order orphans scale shapeImageThreshold tabSize widows zIndex zoom fillOpacity floodOpacity stopOpacity strokeDasharray strokeDashoffset strokeMiterlimit strokeOpacity strokeWidth'.split(
    ' '
  )
);

// Taken from https://github.com/facebook/react/blob/b87aabdfe1b7461e7331abb3601d9e6bb27544bc/packages/react-dom/src/shared/dangerousStyleValue.js
export default function addUnitIfNeeded(name: string, value: unknown) {
  // https://github.com/amilajack/eslint-plugin-flowtype-errors/issues/133
  if (value == null || typeof value === 'boolean' || value === '') {
    return '';
  }

  /**
   * The list above is camelCase, but style objects also accept hyphenated keys
   * (`'z-index'`) and vendor-prefixed spellings (`'-webkit-flex-grow'`,
   * `'WebkitFlexGrow'`, `'msFlexGrow'`). Those name the same property, so strip
   * any vendor prefix and camelize hyphens before the lookup. The plain
   * camelCase path stays a single set lookup.
   */
  if (
    typeof value === 'number' &&
    value !== 0 &&
    !unitless.has(name) &&
    !unitless.has(
      camelizeProp(name).replace(
        /^(webkit|moz|ms|o)([A-Z])/i,
        (_match, _prefix: string, letter: string) => letter.toLowerCase()
      )
    ) &&
    !name.startsWith('--')
  ) {
    return value + 'px'; // Presumes implicit 'px' suffix for unitless numbers except for CSS variables
  }

  return String(value).trim();
}
