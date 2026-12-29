const UNITLESS =
  /^(?:--|(?:(?:borderImage|maskBorder)(?:Outset|Slice|Width)|grid(?:Area|(?:Row|Column)(?:End|Span|Start)?)|flex(?:Grow|LineCount|Shrink)?|column(?:Count|Span|s)|font(?:SizeAdjust|Weight)|line(?:Clamp|Height)|(?:fill|flood|stop)Opacity|stroke(?:Dash(?:array|offset)|Miterlimit|Opacity|Width)|animationIterationCount|aspectRatio|bookmarkLevel|environmentIntensity|floatDefer|hyphenateLimit(?:Chars|Lines)|initialLetter|mathDepth|maxLines|opacity|order|orphans|readingOrder|scale|shapeImageThreshold|tabSize|textAutospaceSize|voiceBalance|widows|zIndex|zoom|WebkitLineClamp)$)/;

const camelizeHyphen = (_: string, c: string) => c.toUpperCase();

/** Append `px` to non-zero numeric values for CSS properties that take a length unit. */
export default function addUnitIfNeeded(name: string, value: unknown): string {
  if (value == null || typeof value === 'boolean' || value === '') return '';
  if (typeof value === 'number' && !Number.isFinite(value)) return '';
  if (
    typeof value === 'number' &&
    value !== 0 &&
    !UNITLESS.test(name) &&
    (name.indexOf('-') === -1 || !UNITLESS.test(name.replace(/-([a-z])/g, camelizeHyphen)))
  ) {
    return value + 'px';
  }
  return String(value).trim();
}
