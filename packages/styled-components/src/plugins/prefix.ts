import * as $ from '../utils/charCodes';
import type { DeclResult, SCPlugin } from '../utils/compiler';

const WEBKIT = '-webkit-';
const MOZ = '-moz-';
const IMAGE_SET = 'image-set(';
const IMAGE_SET_LEN = IMAGE_SET.length;

/** Emit `-webkit-prop` then `prop`. */
const KIND_WEBKIT = 1;
/** Emit `-moz-prop` then `prop`. */
const KIND_MOZ = 2;
/** Emit `-webkit-prop`, `-moz-prop`, then `prop`. */
const KIND_WEBKIT_MOZ = 3;

/**
 * Property strategy table keyed by standard CSS property name. One lookup
 * covers the pass-through miss path so most declarations pay a single probe.
 */
const PROPS: Record<string, number> = {
  appearance: KIND_WEBKIT_MOZ,
  'backdrop-filter': KIND_WEBKIT,
  'box-decoration-break': KIND_WEBKIT,
  hyphens: KIND_WEBKIT,
  'line-clamp': KIND_WEBKIT,
  mask: KIND_WEBKIT,
  'mask-clip': KIND_WEBKIT,
  'mask-composite': KIND_WEBKIT,
  'mask-image': KIND_WEBKIT,
  'mask-mode': KIND_WEBKIT,
  'mask-origin': KIND_WEBKIT,
  'mask-position': KIND_WEBKIT,
  'mask-repeat': KIND_WEBKIT,
  'mask-size': KIND_WEBKIT,
  'tab-size': KIND_MOZ,
  'text-size-adjust': KIND_WEBKIT,
  'user-select': KIND_WEBKIT,
};

function dual(prefixedProp: string, prop: string, value: string): DeclResult[] {
  return [
    { prop: prefixedProp, value },
    { prop, value },
  ];
}

function webkitMoz(prop: string, value: string): DeclResult[] {
  return [
    { prop: WEBKIT + prop, value },
    { prop: MOZ + prop, value },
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

function replacePseudo(sel: string, target: string, replacement: string): string | null {
  const len = sel.length;
  const targetLen = target.length;
  let out = '';
  let last = 0;
  let inString = 0;
  let bracketDepth = 0;

  for (let i = 0; i < len; i++) {
    const c = sel.charCodeAt(i);
    if (c === $.BACKSLASH) {
      i = $.skipCssEscape(sel, i, len) - 1;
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
    if (c === $.OPEN_BRACKET) {
      bracketDepth++;
      continue;
    }
    if (c === $.CLOSE_BRACKET) {
      if (bracketDepth > 0) bracketDepth--;
      continue;
    }
    if (bracketDepth === 0 && c === $.COLON) {
      if (sel.charCodeAt(i + 1) === $.COLON) {
        i++;
        continue;
      }
      if (sel.startsWith(target, i)) {
        const end = i + targetLen;
        const next = sel.charCodeAt(end);
        if (!$.isIdentChar(next) && !(next >= 128) && next !== $.BACKSLASH) {
          out += sel.slice(last, i) + replacement;
          last = end;
          i = end - 1;
        }
      }
    }
  }

  return last === 0 ? null : out + sel.slice(last);
}

function rewriteSingleSelector(sel: string): string[] | null {
  const mozReadOnly =
    sel.indexOf(':read-only') !== -1 ? replacePseudo(sel, ':read-only', ':-moz-read-only') : null;
  const mozReadWrite =
    sel.indexOf(':read-write') !== -1
      ? replacePseudo(sel, ':read-write', ':-moz-read-write')
      : null;
  if (!mozReadOnly && !mozReadWrite) return null;

  const out: string[] = [];
  if (mozReadOnly) out.push(mozReadOnly);
  if (mozReadWrite) out.push(mozReadWrite);
  out.push(sel);
  return out;
}

/**
 * Vendor-prefix plugin for `<StyleSheetManager plugins={[prefixPlugin]}>`.
 *
 * Emits prefixed forms for CSS that CanIUse still marks as prefixed at the
 * React 19 / ES2020 browser floor (Chrome 80+, Edge 80+, Safari 13.1+,
 * Firefox 74+). Properties already unprefixed at that floor pass through
 * unchanged.
 *
 * Opt in per subtree; the default StyleSheetManager emits unprefixed CSS.
 */
const prefixPlugin: SCPlugin = {
  name: 'prefix',
  decl(prop, value) {
    // Already-prefixed authored forms pass through untouched.
    if (prop.charCodeAt(0) === $.HYPHEN) return undefined;

    const entry = PROPS[prop];
    if (entry !== undefined) {
      const decls =
        entry === KIND_WEBKIT
          ? dual(WEBKIT + prop, prop, value)
          : entry === KIND_MOZ
            ? dual(MOZ + prop, prop, value)
            : webkitMoz(prop, value);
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
    // Cheap rejection: selector rewrite only for :read-only / :read-write forms.
    if (selector.indexOf(':read-') === -1) {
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
