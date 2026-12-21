import * as $ from '../utils/charCodes';
import type { DeclResult, SCPlugin } from '../utils/compiler';

const WEBKIT = '-webkit-';
const MOZ = '-moz-';
const MS = '-ms-';
const IMAGE_SET = 'image-set(';
const IMAGE_SET_LEN = IMAGE_SET.length;

/** Emit `-webkit-prop` then `prop`. */
const KIND_WEBKIT = 1;
/** Emit `-moz-prop` then `prop`. */
const KIND_MOZ = 2;
/** Emit webkit + moz + ms + standard. */
const KIND_TRIPLE = 3;
/** Emit webkit + ms + standard. */
const KIND_WEBKIT_MS = 4;

/**
 * Property strategy table. Number entries are KIND_*; string entries are the
 * full renamed prefixed property (logical longhands). One lookup covers the
 * pass-through miss path so most declarations pay a single object probe.
 */
const PROPS: Record<string, number | string> = {
  appearance: KIND_TRIPLE,
  'backdrop-filter': KIND_WEBKIT,
  'box-decoration-break': KIND_WEBKIT,
  'clip-path': KIND_WEBKIT,
  'column-count': KIND_WEBKIT,
  'column-fill': KIND_WEBKIT,
  'column-gap': KIND_WEBKIT,
  'column-rule': KIND_WEBKIT,
  'column-rule-color': KIND_WEBKIT,
  'column-rule-style': KIND_WEBKIT,
  'column-rule-width': KIND_WEBKIT,
  'column-span': KIND_WEBKIT,
  'column-width': KIND_WEBKIT,
  columns: KIND_WEBKIT,
  filter: KIND_WEBKIT,
  'font-feature-settings': KIND_WEBKIT,
  hyphens: KIND_TRIPLE,
  'line-clamp': KIND_WEBKIT,
  'margin-inline-end': WEBKIT + 'margin-end',
  'margin-inline-start': WEBKIT + 'margin-start',
  mask: KIND_WEBKIT,
  'mask-clip': KIND_WEBKIT,
  'mask-composite': KIND_WEBKIT,
  'mask-image': KIND_WEBKIT,
  'mask-mode': KIND_WEBKIT,
  'mask-origin': KIND_WEBKIT,
  'mask-position': KIND_WEBKIT,
  'mask-repeat': KIND_WEBKIT,
  'mask-size': KIND_WEBKIT,
  'padding-inline-end': WEBKIT + 'padding-end',
  'padding-inline-start': WEBKIT + 'padding-start',
  'scroll-snap-type': KIND_WEBKIT,
  'tab-size': KIND_MOZ,
  'text-size-adjust': KIND_WEBKIT_MS,
  'user-select': KIND_TRIPLE,
  'writing-mode': KIND_WEBKIT,
};

function dual(prefixedProp: string, prop: string, value: string): DeclResult[] {
  return [
    { prop: prefixedProp, value },
    { prop, value },
  ];
}

function triple(prop: string, value: string): DeclResult[] {
  return [
    { prop: WEBKIT + prop, value },
    { prop: MOZ + prop, value },
    { prop: MS + prop, value },
    { prop, value },
  ];
}

function withImageSetFallback(
  decls: DeclResult[],
  value: string,
  webkitValue: string
): DeclResult[] {
  if (webkitValue === value) return decls;
  const out: DeclResult[] = [];
  for (let i = 0; i < decls.length; i++) {
    const d = decls[i];
    if (d.prop.charCodeAt(0) === $.HYPHEN) {
      out.push({ prop: d.prop, value: d.prop.startsWith(WEBKIT) ? webkitValue : value });
    } else {
      out.push({ prop: d.prop, value: webkitValue });
      out.push(d);
    }
  }
  return out;
}

function prefixImageSet(value: string): string {
  const len = value.length;
  let out = '';
  let last = 0;
  let inString = 0;
  let escape = -1;

  for (let i = 0; i < len; i++) {
    const c = value.charCodeAt(i);
    if (c === $.BACKSLASH) {
      escape = i;
      i = $.skipCssEscape(value, i, len) - 1;
      continue;
    }
    if (inString !== 0) {
      if (c === inString || c === $.LF || c === $.CR || c === $.FF) inString = 0;
      continue;
    }
    if (c === $.DOUBLE_QUOTE || c === $.SINGLE_QUOTE) {
      inString = c;
      continue;
    }
    if (c === $.OPEN_PAREN) {
      const urlEnd =
        escape === -1 && (value.charCodeAt(i - 1) | $.UPPER_TO_LOWER) !== $.LOWER_L
          ? -1
          : $.urlTokenEnd(value, i, len, escape);
      if (urlEnd !== -1) {
        i = urlEnd;
        continue;
      }
      if (i >= IMAGE_SET_LEN - 1 && value.startsWith(IMAGE_SET, i - (IMAGE_SET_LEN - 1))) {
        const start = i - (IMAGE_SET_LEN - 1);
        const prev = start > 0 ? value.charCodeAt(start - 1) : 0;
        if (!$.isIdentChar(prev) && prev <= 0x7f && prev !== $.BACKSLASH) {
          out += value.slice(last, start) + WEBKIT + IMAGE_SET;
          last = i + 1;
        }
      }
    }
  }

  return last === 0 ? value : out + value.slice(last);
}

function trimSegment(s: string, start: number, end: number): string {
  while (start < end && $.isSpace(s.charCodeAt(start))) start++;
  while (end > start && $.isSpace(s.charCodeAt(end - 1))) {
    if (end - 2 >= start && s.charCodeAt(end - 2) === $.BACKSLASH) {
      let bs = end - 2;
      while (bs > start && s.charCodeAt(bs - 1) === $.BACKSLASH) bs--;
      if (((end - 1 - bs) & 1) === 1) break;
    }
    end--;
  }
  return start < end ? s.substring(start, end) : '';
}

function splitTopLevelCommas(selector: string): string[] {
  const parts: string[] = [];
  const closers: number[] = [];
  let inString = 0;
  let start = 0;
  const len = selector.length;

  for (let i = 0; i < len; i++) {
    const c = selector.charCodeAt(i);
    if (c === $.BACKSLASH) {
      i = $.skipCssEscape(selector, i, len) - 1;
      continue;
    }
    if (inString !== 0) {
      if (c === inString || c === $.LF || c === $.CR || c === $.FF) inString = 0;
      continue;
    }
    if (c === $.DOUBLE_QUOTE || c === $.SINGLE_QUOTE) {
      inString = c;
    } else if (c === $.OPEN_PAREN) {
      closers.push($.CLOSE_PAREN);
    } else if (c === $.OPEN_BRACKET || c === $.OPEN_BRACE) {
      // `[` and `{` each sit two codes below their mirror.
      closers.push(c + 2);
    } else if (closers.length > 0 && c === closers[closers.length - 1]) {
      closers.pop();
    } else if (c === $.COMMA && closers.length === 0) {
      const part = trimSegment(selector, start, i);
      if (part) parts.push(part);
      start = i + 1;
    }
  }

  const tail = trimSegment(selector, start, len);
  if (tail) parts.push(tail);
  return parts;
}

function rewriteSingleSelector(sel: string): string[] | null {
  const hasPlaceholder = sel.indexOf('::placeholder') !== -1;
  const hasReadOnly = sel.indexOf(':read-only') !== -1;
  const hasReadWrite = sel.indexOf(':read-write') !== -1;
  if (!hasPlaceholder && !hasReadOnly && !hasReadWrite) return null;

  const out: string[] = [];
  const mozPlaceholder = hasPlaceholder
    ? sel.split('::placeholder').join('::-moz-placeholder')
    : sel;
  if (hasPlaceholder) {
    out.push(sel.split('::placeholder').join('::-webkit-input-placeholder'));
    out.push(mozPlaceholder);
    out.push(sel.split('::placeholder').join(':-ms-input-placeholder'));
  }
  if (hasReadOnly) {
    out.push(mozPlaceholder.split(':read-only').join(':-moz-read-only'));
  }
  if (hasReadWrite) {
    out.push(mozPlaceholder.split(':read-write').join(':-moz-read-write'));
  }
  out.push(sel);
  return out;
}

/**
 * Vendor-prefix plugin for `<StyleSheetManager plugins={[prefixPlugin]}>`.
 *
 * Emits prefixed forms for CSS that CanIUse still marks as prefixed at the
 * React JS API browser floor (Chrome 45 / Firefox 36 / Safari 9 / Edge 12).
 * Flexbox, transforms, transitions, and animations are already unprefixed
 * at that floor and pass through unchanged.
 *
 * Opt in per subtree; the default StyleSheetManager emits unprefixed CSS.
 */
const prefixPlugin: SCPlugin = {
  name: 'prefix',
  decl(prop, value) {
    // Already-prefixed authored forms pass through untouched.
    if (prop.charCodeAt(0) === $.HYPHEN) return undefined;

    if (prop === 'position') {
      if (value === 'sticky') {
        return [
          { prop: 'position', value: WEBKIT + 'sticky' },
          { prop: 'position', value: 'sticky' },
        ];
      }
      return undefined;
    }

    const entry = PROPS[prop];
    if (entry !== undefined) {
      let decls: DeclResult[];
      if (typeof entry === 'string') decls = dual(entry, prop, value);
      else if (entry === KIND_WEBKIT) decls = dual(WEBKIT + prop, prop, value);
      else if (entry === KIND_MOZ) decls = dual(MOZ + prop, prop, value);
      else if (entry === KIND_TRIPLE) decls = triple(prop, value);
      // KIND_WEBKIT_MS
      else {
        decls = [
          { prop: WEBKIT + prop, value },
          { prop: MS + prop, value },
          { prop, value },
        ];
      }
      if (value.indexOf(IMAGE_SET) === -1) return decls;
      return withImageSetFallback(decls, value, prefixImageSet(value));
    }

    if (value.indexOf(IMAGE_SET) !== -1) {
      const webkitValue = prefixImageSet(value);
      if (webkitValue !== value) {
        return [
          { prop, value: webkitValue },
          { prop, value },
        ];
      }
    }

    return undefined;
  },
  rw(selector) {
    // Cheap rejection: selector rewrite only for placeholder / read-* forms.
    if (selector.indexOf('::placeholder') === -1 && selector.indexOf(':read-') === -1) {
      return selector;
    }

    if (selector.indexOf(',') === -1) {
      return rewriteSingleSelector(selector) ?? selector;
    }

    const parts = splitTopLevelCommas(selector);
    if (parts.length === 1) {
      return rewriteSingleSelector(parts[0]) ?? selector;
    }

    let changed = false;
    const out: string[] = [];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const rewritten = rewriteSingleSelector(part);
      if (rewritten) {
        changed = true;
        for (let j = 0; j < rewritten.length; j++) out.push(rewritten[j]);
      } else {
        out.push(part);
      }
    }

    return changed ? out : selector;
  },
};

export default prefixPlugin;
