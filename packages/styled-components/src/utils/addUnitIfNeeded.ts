const UNITLESS =
  /^(?:--|(?:(?:borderImage|maskBorder)(?:Outset|Slice|Width)|grid(?:Area|(?:Row|Column)(?:End|Span|Start)?)|flex(?:Grow|Shrink)?|column(?:Count|s)|font(?:SizeAdjust|Weight)|line(?:Clamp|Height)|(?:fill|flood|stop)Opacity|stroke(?:Dash(?:array|offset)|Miterlimit|Opacity|Width)|animationIterationCount|aspectRatio|hyphenateLimitChars|initialLetter|mathDepth|opacity|order|orphans|scale|shapeImageThreshold|tabSize|widows|zIndex|zoom|WebkitLineClamp)$)/;

const camelizeHyphen = (_: string, c: string) => c.toUpperCase();

/** Append `px` to non-zero numeric values for CSS properties that take a length unit. */
export default function addUnitIfNeeded(name: string, value: unknown): string {
  if (value == null || typeof value === 'boolean' || value === '') return '';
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
