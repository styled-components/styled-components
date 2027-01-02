import * as $ from '../utils/charCodes';
import type { SCPlugin } from '../utils/compiler';

/**
 * Direct prop-name swaps (1:1 mapping). Physical `left`/`right` sides swap
 * positions so LTR-authored CSS renders correctly in RTL locales. Logical
 * properties (`margin-inline-start`, `padding-block-end`) are intentionally
 * NOT swapped; they already flip with writing direction.
 */
const PROP_SWAP: Record<string, string> = {
  left: 'right',
  right: 'left',
  'padding-left': 'padding-right',
  'padding-right': 'padding-left',
  'margin-left': 'margin-right',
  'margin-right': 'margin-left',
  'border-left': 'border-right',
  'border-right': 'border-left',
  'border-left-color': 'border-right-color',
  'border-right-color': 'border-left-color',
  'border-left-style': 'border-right-style',
  'border-right-style': 'border-left-style',
  'border-left-width': 'border-right-width',
  'border-right-width': 'border-left-width',
  'border-top-left-radius': 'border-top-right-radius',
  'border-top-right-radius': 'border-top-left-radius',
  'border-bottom-left-radius': 'border-bottom-right-radius',
  'border-bottom-right-radius': 'border-bottom-left-radius',
  'scroll-margin-left': 'scroll-margin-right',
  'scroll-margin-right': 'scroll-margin-left',
  'scroll-padding-left': 'scroll-padding-right',
  'scroll-padding-right': 'scroll-padding-left',
};

/**
 * Properties whose VALUES may contain `left` / `right` keywords that should flip.
 * Plain object (not Set) so unused-plugin DCE treats the table as pure.
 */
const DIRECTIONAL_VALUE_PROPS: Record<string, 1> = {
  'caption-side': 1,
  clear: 1,
  float: 1,
  'text-align': 1,
};

/** Shorthand properties using the `top right bottom left` 4-value order. */
const FOUR_VALUE_PROPS: Record<string, 1> = {
  'border-color': 1,
  'border-style': 1,
  'border-width': 1,
  inset: 1,
  margin: 1,
  padding: 1,
  'scroll-margin': 1,
  'scroll-padding': 1,
};

const LR_RE = /\b(left|right)\b/g;

/** Swap whole-word `left` ↔ `right` occurrences in a single pass. */
function swapDirectionKeyword(value: string): string {
  if (value.indexOf('left') === -1 && value.indexOf('right') === -1) return value;
  return value.replace(LR_RE, m => (m === 'left' ? 'right' : 'left'));
}

/**
 * Tokenize a shorthand value by top-level whitespace, preserving
 * parenthesized groups (`rgb(0, 0, 0)`, `calc(1px + 2px)`, etc). A
 * top-level `/` is a token of its own.
 */
function tokenizeShorthand(value: string): string[] {
  const tokens: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (c === $.OPEN_PAREN) depth++;
    else if (c === $.CLOSE_PAREN) depth--;
    else if (depth === 0 && (c === $.SLASH || $.isSpace(c))) {
      if (i > start) tokens.push(value.substring(start, i));
      if (c === $.SLASH) tokens.push('/');
      start = i + 1;
    }
  }
  if (start < value.length) tokens.push(value.substring(start));
  return tokens;
}

/**
 * Split a trailing `!important` priority suffix (case-insensitive, allowing
 * optional whitespace around `!`) in linear time so shorthand swapping operates
 * only on value tokens.
 */
function splitImportant(value: string): [base: string, suffix: string] | null {
  const bang = value.lastIndexOf('!');
  if (bang === -1) return null;

  let i = bang + 1;
  while (i < value.length && $.isSpace(value.charCodeAt(i))) i++;
  if (value.slice(i, i + 9).toLowerCase() !== 'important') return null;

  let end = i + 9;
  while (end < value.length && $.isSpace(value.charCodeAt(end))) end++;
  if (end !== value.length) return null;

  let baseEnd = bang;
  while (baseEnd > 0 && $.isSpace(value.charCodeAt(baseEnd - 1))) baseEnd--;
  return [value.slice(0, baseEnd), value.slice(baseEnd)];
}

/**
 * Swap positions 1 and 3 (right and left) of a 4-value shorthand.
 * Leaves 1/2/3-value forms untouched; they're directionally symmetric.
 */
function swapSides(tokens: string[]): string[] {
  return tokens.length === 4 ? [tokens[0], tokens[3], tokens[2], tokens[1]] : tokens;
}

/**
 * Swap the left and right corners of 1 to 4 radii, given in top-left, top-right,
 * bottom-right, bottom-left order.
 */
function swapRadii(radii: string[]): string[] {
  const [topLeft, topRight, bottomRight, bottomLeft] = radii;
  switch (radii.length) {
    case 2:
      return [topRight, topLeft];
    case 3:
      return [topRight, topLeft, topRight, bottomRight];
    case 4:
      return [topRight, topLeft, bottomLeft, bottomRight];
    default:
      return radii;
  }
}

/** Swap `border-radius` corners in the horizontal radii and in the vertical radii after a `/`. */
function swapCorners(tokens: string[]): string[] {
  const slash = tokens.indexOf('/');
  return slash === -1
    ? swapRadii(tokens)
    : [...swapRadii(tokens.slice(0, slash)), '/', ...swapRadii(tokens.slice(slash + 1))];
}

/**
 * Reorder the tokens of a shorthand value with `swap`, keeping `!important` last. A value
 * holding a quote or an escape stays as written: none of these shorthands takes one, and
 * moving its pieces could change what a browser reads.
 */
function swapShorthand(value: string, swap: (tokens: string[]) => string[]): string {
  if (/["'\\]/.test(value)) return value;

  const important = splitImportant(value);
  const base = important ? important[0] : value;
  const tokens = tokenizeShorthand(base);
  const swapped = swap(tokens).join(' ');
  if (swapped === tokens.join(' ')) return value;

  return important ? swapped + important[1] : swapped;
}

/**
 * Right-to-left layout plugin for `<StyleSheetManager plugins={[rtlPlugin]}>`.
 *
 * Covers the 80% of real RTL needs: physical side property swaps
 * (`padding-left` → `padding-right`), direction keyword values (`float: left`
 * → `float: right`), 4-value shorthand position swap (`margin: 1 2 3 4`
 * → `margin: 1 4 3 2`), and `border-radius` corner swaps. Logical properties
 * (`margin-inline-start` etc) are passed through; they already flip with
 * writing direction.
 *
 * Transforms the author's LTR-authored CSS at emit time. For per-component
 * opt-in, scope a `<StyleSheetManager plugins={[rtlPlugin]}>` around the
 * subtree that needs flipping; the rest of the app keeps LTR output.
 */
const rtl: SCPlugin = {
  name: 'rtl',
  decl(prop, value) {
    const swappedProp = PROP_SWAP[prop];
    if (swappedProp) return { prop: swappedProp, value };
    if (DIRECTIONAL_VALUE_PROPS[prop]) {
      const swapped = swapDirectionKeyword(value);
      if (swapped !== value) return { prop, value: swapped };
    }
    const isRadius = prop === 'border-radius';
    if (isRadius || FOUR_VALUE_PROPS[prop]) {
      const swapped = swapShorthand(value, isRadius ? swapCorners : swapSides);
      if (swapped !== value) return { prop, value: swapped };
    }
    return undefined;
  },
};

export default rtl;
