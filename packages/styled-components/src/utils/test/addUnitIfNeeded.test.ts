import addUnitIfNeeded from '../addUnitIfNeeded';

it('adds a px prefix if needed for properties that require a unit', () => {
  const pairs: Array<[string, number]> = [
    ['marginLeft', 1],
    ['top', -1],
    ['flexBasis', 100],
    ['gridTemplateColumns', 200],
    ['fontSize', 10],
  ];
  pairs.forEach(([key, value]) => expect(addUnitIfNeeded(key, value)).toEqual(`${value}px`));
});

it('does not add a px prefix for unitless properties', () => {
  const pairs: Array<[string, number]> = [
    ['lineHeight', 1],
    ['flex', 2],
    ['fontWeight', 400],
    ['--tooltip-z-index', 1000],
  ];
  pairs.forEach(([key, value]) => expect(addUnitIfNeeded(key, value)).toEqual(String(value)));
});

it('does not add a px prefix to properties whose grammar takes a bare number', () => {
  // https://drafts.csswg.org/css-fonts-5/#propdef-font-size-adjust
  // "font-size-adjust Value: none | [ ex-height | cap-height | ch-width | ic-width | ic-height ]? [ from-font | <number [0,∞]> ]"
  expect(addUnitIfNeeded('fontSizeAdjust', 0.5)).toEqual('0.5');

  // https://drafts.csswg.org/css-inline-3/#propdef-initial-letter
  // "initial-letter Value: normal | <number [1,∞]> <integer [1,∞]> | <number [1,∞]> && [ drop | raise ]?"
  expect(addUnitIfNeeded('initialLetter', 3)).toEqual('3');

  // https://w3c.github.io/mathml-core/#propdef-math-depth
  // "math-depth Value: auto-add | add(<integer>) | <integer>"
  expect(addUnitIfNeeded('mathDepth', 2)).toEqual('2');

  // https://drafts.csswg.org/css-shapes-1/#propdef-shape-image-threshold
  // "shape-image-threshold Value: <opacity-value>"
  expect(addUnitIfNeeded('shapeImageThreshold', 0.5)).toEqual('0.5');

  // https://drafts.csswg.org/css-text-4/#propdef-hyphenate-limit-chars
  // "hyphenate-limit-chars Value: [ auto | <integer [0,∞]> ]{1,3}"
  expect(addUnitIfNeeded('hyphenateLimitChars', 3)).toEqual('3');

  // https://drafts.csswg.org/css-masking-1/#propdef-mask-border-slice
  // "mask-border-slice Value: <'border-image-slice'>"
  // "mask-border-width Value: <'border-image-width'>"
  // "mask-border-outset Value: <'border-image-outset'>"
  expect(addUnitIfNeeded('maskBorderSlice', 30)).toEqual('30');
  expect(addUnitIfNeeded('maskBorderWidth', 2)).toEqual('2');
  expect(addUnitIfNeeded('maskBorderOutset', 1)).toEqual('1');
});

it('does not add a px prefix to the other draft properties whose value can be a bare number', () => {
  // https://drafts.csswg.org/css-display-4/#propdef-reading-order
  // "reading-order Value: <integer>"
  expect(addUnitIfNeeded('readingOrder', 2)).toEqual('2');
  expect(addUnitIfNeeded('readingOrder', -1)).toEqual('-1');

  // https://drafts.csswg.org/css-flexbox-2/#propdef-flex-line-count
  // "flex-line-count Value: <integer [1,∞]>"
  expect(addUnitIfNeeded('flexLineCount', 2)).toEqual('2');

  // https://drafts.csswg.org/css-overflow-4/#propdef-max-lines
  // "max-lines Value: <integer [1,∞]> || auto"
  expect(addUnitIfNeeded('maxLines', 3)).toEqual('3');

  // https://drafts.csswg.org/css-text-4/#propdef-hyphenate-limit-lines
  // "hyphenate-limit-lines Value: no-limit | <integer [0,∞]>"
  expect(addUnitIfNeeded('hyphenateLimitLines', 2)).toEqual('2');

  // https://drafts.csswg.org/css-text-4/#propdef-text-autospace-size
  // "text-autospace-size Value: <number [0,∞]>"
  expect(addUnitIfNeeded('textAutospaceSize', 0.5)).toEqual('0.5');

  // https://drafts.csswg.org/css-multicol-2/#propdef-column-span
  // "column-span Value: none | <integer [1,∞]> | all | auto"
  expect(addUnitIfNeeded('columnSpan', 2)).toEqual('2');

  // https://drafts.csswg.org/css-content-3/#propdef-bookmark-level
  // "bookmark-level Value: none | <integer [1,∞]>"
  expect(addUnitIfNeeded('bookmarkLevel', 2)).toEqual('2');

  // https://drafts.csswg.org/css-page-floats-3/#propdef-float-defer
  // "float-defer Value: <integer> | last | none"
  expect(addUnitIfNeeded('floatDefer', 1)).toEqual('1');

  // https://drafts.csswg.org/css-speech-1/#propdef-voice-balance
  // "voice-balance Value: <number> | left | center | right | leftwards | rightwards"
  expect(addUnitIfNeeded('voiceBalance', -50)).toEqual('-50');

  // https://drafts.csswg.org/css-spatial-1/#propdef-environment-intensity
  // "environment-intensity Value: <number [0,∞]>#"
  expect(addUnitIfNeeded('environmentIntensity', 0.8)).toEqual('0.8');

  // The hyphenated spelling resolves to the same entry.
  expect(addUnitIfNeeded('reading-order', 2)).toEqual('2');
});

it('treats an Object.prototype key as a property that takes a unit', () => {
  // No prototype key is a CSS property, so only the listed names are unitless.
  expect(addUnitIfNeeded('constructor', 5)).toEqual('5px');
  expect(addUnitIfNeeded('toString', 2)).toEqual('2px');
  expect(addUnitIfNeeded('opacity', 0.5)).toEqual('0.5');
});

it('does not add a px prefix to grid-area and line-clamp integers', () => {
  // https://drafts.csswg.org/css-grid-2/#propdef-grid-area
  // "grid-area Value: <grid-line> [ / <grid-line> ]{0,3}"
  // "<grid-line> = auto | <custom-ident> | [ [ <integer [-∞,-1]> | <integer [1,∞]> ] && <custom-ident>? ] | [ span && [ <integer [1,∞]> || <custom-ident> ] ]"
  expect(addUnitIfNeeded('gridArea', 2)).toEqual('2');
  expect(addUnitIfNeeded('gridArea', -1)).toEqual('-1');

  // https://drafts.csswg.org/css-overflow-4/#propdef-line-clamp
  // "line-clamp Value: none | [<'max-lines'> || <'block-ellipsis'>] -webkit-legacy?"
  // https://drafts.csswg.org/css-overflow-4/#propdef-max-lines
  // "max-lines Value: auto || <integer [1,∞]>"
  expect(addUnitIfNeeded('lineClamp', 3)).toEqual('3');
});

it('does not add a px prefix for hyphenated unitless properties', () => {
  const pairs: Array<[string, number]> = [
    ['z-index', 5],
    ['flex-grow', 1],
    ['line-height', 1.5],
    ['font-weight', 400],
    ['-webkit-line-clamp', 3],
  ];
  pairs.forEach(([key, value]) => expect(addUnitIfNeeded(key, value)).toEqual(String(value)));
  expect(addUnitIfNeeded('margin-top', 4)).toEqual('4px');
  expect(addUnitIfNeeded('-webkit-margin-before', 4)).toEqual('4px');
});

it('drops non-finite numeric values instead of emitting invalid CSS', () => {
  expect(addUnitIfNeeded('width', NaN)).toEqual('');
  expect(addUnitIfNeeded('width', Infinity)).toEqual('');
  expect(addUnitIfNeeded('width', -Infinity)).toEqual('');
  expect(addUnitIfNeeded('opacity', NaN)).toEqual('');
  expect(addUnitIfNeeded('z-index', Infinity)).toEqual('');
});
