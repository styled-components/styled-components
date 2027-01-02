/**
 * True when `value` opens with a `from` relative-color prefix immediately
 * inside the function's parentheses, e.g. `rgb(from red ...)`. `parenIdx`
 * is the index of the `(`. Matches `from` case-insensitively and requires a
 * CSS whitespace boundary after it so identifiers like `fromage` do not match.
 * Kept in its own leaf module so native dispatch can route relative rgb / hsl /
 * hwb into the color-math feature pack without eagerly bundling `colorMath.ts`.
 */
export function hasRelativeFromPrefix(value: string, parenIdx: number): boolean {
  let i = parenIdx + 1;
  const len = value.length;
  while (i < len) {
    const c = value.charCodeAt(i);
    if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d || c === 0x0c) i++;
    else break;
  }
  if (i + 4 >= len) return false;
  if (
    (value.charCodeAt(i) | 0x20) !== 0x66 /* f */ ||
    (value.charCodeAt(i + 1) | 0x20) !== 0x72 /* r */ ||
    (value.charCodeAt(i + 2) | 0x20) !== 0x6f /* o */ ||
    (value.charCodeAt(i + 3) | 0x20) !== 0x6d /* m */
  ) {
    return false;
  }
  const after = value.charCodeAt(i + 4);
  return after === 0x20 || after === 0x09 || after === 0x0a || after === 0x0d || after === 0x0c;
}
