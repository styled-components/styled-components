import * as $ from '../utils/charCodes';
import { EMPTY_ARRAY } from '../utils/empties';
import { warnOnce } from '../utils/warnOnce';

/**
 * A block nested past this depth is skipped with its contents, so input
 * carrying runtime values cannot exhaust the call stack. Authored CSS nests
 * a handful deep.
 */
export const MAX_DEPTH = 512;

/**
 * The closer each open block of the running {@link scanQPB} waits for; a scan never
 * reenters. Past its end a write is ignored and a read matches nothing, so deeper
 * blocks never close and the text counts as left open.
 */
const closers = new Uint8Array(MAX_DEPTH);

/** A byte that opens a string, block, escape, or comment: `\ " ' ( [ { /`. */
const STRUCT = 1;
/** `:` */
export const STOP_COLON = 2;
/** `;` */
export const STOP_SEMI = 4;
/** `{` */
export const STOP_LBRACE = 8;
/** `}` */
export const STOP_RBRACE = 16;
/** `,` */
export const STOP_COMMA = 32;
/** Space, tab, line feed, carriage return, and form feed. */
export const STOP_WS = 64;
/** `>`, `+`, and `~` */
export const STOP_COMBINATOR = 128;
/** `)` */
export const STOP_RPAREN = 256;
/** `]` */
export const STOP_RBRACKET = 512;
/** Bytes significant inside a quoted string: `\ " ' \n \r \f`. */
const STR_MASK = 1024;
/** Internal mode for {@link normalize}: stop at `/*` (any paren depth) or top-level `//`. */
const STOP_COMMENT = 2048;
/** Bytes significant inside an open paren, bracket, or brace block. */
const INNER_MASK = STRUCT | STOP_RPAREN | STOP_RBRACKET | STOP_RBRACE;
/** Bytes significant during comment stripping (`normalize`). */
const COMMENT_MASK = STRUCT | STOP_RPAREN;

const BYTE_BITS = new Uint16Array(128);
'\\"\'([{/|:|;|{|}|,| \t\n\r\f|>+~|)|]|\\"\'\n\r\f'.split('|').forEach((chars, b) => {
  for (const ch of chars) BYTE_BITS[ch.charCodeAt(0)] |= 1 << b;
});

/** Paren depth carried across stripped comments inside {@link normalize}. */
let commentParenDepth = 0;

/** A pseudo-element at its colon: `::`, or one of the Level 1 and 2 names a browser still reads after one colon. */
export const PSEUDO_ELEMENT = /:(?::|(?:before|after|first-line|first-letter)(?![\w-]))/iy;

/**
 * Scan `s[start..end]` tracking strings, escapes, url tokens, and `(`, `[`, and `{`
 * as blocks only their own closer ends, so `[attr=",b"]` stays whole and the `)` in
 * `[)` closes nothing. Return the first index whose top-level byte holds a bit of
 * `stopMask` (the `STOP_*` flags), or `end` if none match, or `end + 1` if the text is
 * left open there: a string or block still open, a newline ending a string, an unpaired
 * backslash at the end, a `/*` reaching the scan, or blocks nested past {@link MAX_DEPTH}.
 *
 * The state is local; callers that resume scanning past a known top-level boundary
 * (`;` `{` `}` `:` `,`) restart with a fresh state without losing correctness, because
 * those bytes always sit at top level by definition.
 */
export function scanQPB(s: string, start: number, end: number, stopMask: number): number {
  const commentMode = stopMask === STOP_COMMENT;
  let i = start;
  let depth = commentMode ? commentParenDepth : 0;
  let quote = 0;
  let escape = -1;
  while (i < end) {
    const mask = quote
      ? STR_MASK
      : commentMode
        ? COMMENT_MASK
        : depth
          ? INNER_MASK
          : STRUCT | stopMask;
    let ch = 0;
    while (i < end && !((ch = s.charCodeAt(i)) < 128 && (BYTE_BITS[ch] & mask) !== 0)) i++;
    if (i >= end) break;
    if (ch === $.BACKSLASH) {
      escape = i;
      i = $.skipCssEscape(s, i, end);
      continue;
    }
    if (quote) {
      if (ch === quote || (commentMode && ch < $.DOUBLE_QUOTE)) quote = 0;
      else if (ch < $.DOUBLE_QUOTE) return end + 1;
    } else if (ch === $.DOUBLE_QUOTE || ch === $.SINGLE_QUOTE) {
      quote = ch;
    } else if (ch === $.OPEN_PAREN) {
      const urlEnd =
        escape === -1 && (s.charCodeAt(i - 1) | $.UPPER_TO_LOWER) !== $.LOWER_L
          ? -1
          : $.urlTokenEnd(s, i, end, escape);
      if (urlEnd === -1) {
        closers[depth++] = $.CLOSE_PAREN;
      } else if (urlEnd === end) {
        return commentMode ? end : end + 1;
      } else {
        i = urlEnd;
      }
    } else if (!commentMode && !depth && (BYTE_BITS[ch] & stopMask) !== 0) {
      return i;
    } else if (!commentMode && (ch === $.OPEN_BRACKET || ch === $.OPEN_BRACE)) {
      closers[depth++] = ch + 2;
    } else if (depth > 0 && ch === (commentMode ? $.CLOSE_PAREN : closers[depth - 1])) {
      depth--;
    } else if (ch === $.SLASH && i + 1 < end) {
      const next = s.charCodeAt(i + 1);
      if (next === $.ASTERISK) {
        if (!commentMode) return end + 1;
        commentParenDepth = depth;
        return i;
      }
      if (commentMode && !depth && next === $.SLASH) {
        commentParenDepth = 0;
        return i;
      }
    }
    i++;
  }
  return commentMode ? end : quote || depth || i > end ? end + 1 : end;
}

const COMMENT_MERGE =
  /^(?:[\w\x80-\uffff\\#@-]\n[\w\x80-\uffff\\-]|[\w\x80-\uffff\\-]\n\(|\/\n\*|[.+]\n\d|[+\d-]\n\.\d|\d\n%)/;

/**
 * Strip JS-style line comments and CSS block comments in one pass; the parser
 * never sees a comment. A `//` inside parens stays, since it is usually part of
 * a value. Brace repair (a stray `}`, an unclosed block or string) is the
 * scanner's job at its root block, so comment-free input returns as is.
 */
export function normalize(css: string): string {
  if (css.indexOf('//') === -1 && css.indexOf('/*') === -1) return css;

  const len = css.length;
  let out = '';
  let start = 0;
  let i = 0;
  let lastOut = '';
  commentParenDepth = 0;

  while (i < len) {
    const hit = scanQPB(css, i, len, STOP_COMMENT);
    if (hit >= len) break;

    const isBlockComment = css.charCodeAt(hit + 1) === $.ASTERISK;
    let end = hit + 2;
    if (isBlockComment) {
      end = css.indexOf('*/', end);
      end = end === -1 ? len : end + 2;
    } else {
      let k = hit;
      while (css.charCodeAt(--k) === $.SPACE || css.charCodeAt(k) === $.TAB) {}
      if (css.charCodeAt(k) === $.COLON) {
        i = end;
        continue;
      }
      end = css.indexOf('\n', hit);
      if (end === -1) end = len;
    }

    if (hit > start) {
      out += css.slice(start, hit);
      lastOut = css[hit - 1];
    }
    i = end;

    if (isBlockComment) {
      if ($.isSpace(lastOut.charCodeAt(0))) {
        while ($.isSpace(css.charCodeAt(i))) i++;
      } else if (lastOut && i < len && !$.isSpace(css.charCodeAt(i))) {
        let seam = lastOut + '\n' + css.slice(i, i + 2);
        if (commentParenDepth > 0) seam = seam.replace(/\0/g, 'a');
        if (COMMENT_MERGE.test(seam)) {
          out += ' ';
          lastOut = ' ';
        }
      }
    }
    start = i;
  }

  return start === 0 ? css : out + css.slice(start);
}

/** The stops of a field: a statement end, or a block edge. */
export const STOP_FIELD = STOP_SEMI | STOP_LBRACE | STOP_RBRACE;

/** What ends a part of a statement: its colon, its end, or its block edges. */
const STOP_STATEMENT = STOP_COLON | STOP_FIELD;

/**
 * False when the text holds a `;`, `{`, or `}` outside a string or block, a comment, or an
 * unclosed string, paren, or bracket, or a top-level byte of `stopMask` such as a
 * selector's `,` (`STOP_COMMA`).
 */
export function staysOneField(text: string, stopMask = 0): boolean {
  return scanQPB(text, 0, text.length, STOP_FIELD | stopMask) === text.length;
}

/**
 * Text this does not match stays one field and holds no `/`, so it holds no comment or
 * server-rendering separator. Measured: on a selector, this test is cheaper than the scan.
 */
export const NEEDS_FIELD_SCAN = /[\\"'([{};/]/;

/**
 * The `\0<digits>\0` slot sentinel `parseSource` writes. Other `\0`-prefixed
 * sequences (e.g. createTheme `\0sc:` tokens) don't match and ride through as opaque text.
 * `lastIndex` is reset at every call site since the regex is shared.
 */
export const SENTINEL_RE = /\0(\d+)\0/g;

/** One slot sentinel, read at `lastIndex` only. */
export const SLOT_RE = /\0(\d+)\0/y;

/**
 * Characters after a slot that keep it in the same statement: indices 0..6 (`{&:>+~,`) join
 * whether spaced or adjacent; indices 7..10 (`*.#[`) join only when adjacent to the slot.
 */
const JOINS = '{&:>+~,*.#[';
const SPACED_JOIN_COUNT = 7;

/**
 * Start of a declaration or selector name written against a slot, as in
 * `${side}-width`, `${prefix}box-shadow`, or `${block}__über`. `-webkit-`
 * (and other vendor prefixes) and `--x` open names of their own.
 */
const GLUED_NAME_START = /(?!-(?:-|webkit-|moz-|ms-|o-))[\w\x80-\uffff\\-]/iy;

const DASHED_IDENT =
  /^--[\w\x80-\uffff-]*(?:\\(?:[\da-f]{1,6}(?:\r\n|[ \t\n\r\f])|[^\r\n\f])[\w\x80-\uffff-]*)*$/i;

/** A CSS custom property name is a `<dashed-ident>` (excluding `--`). */
export function isCustomProperty(prop: string): boolean {
  return prop.length > 2 && prop.charCodeAt(0) === $.HYPHEN && DASHED_IDENT.test(prop);
}

/**
 * `css.substring(start, end)` with CSS whitespace trimmed from both ends. An
 * escaped space stays: without it the text would end in a bare backslash.
 */
export function trimRange(css: string, start = 0, end = css.length): string {
  while (start < end && $.isSpace(css.charCodeAt(start))) start++;
  let last = end - 1;
  while (last >= start && $.isSpace(css.charCodeAt(last))) {
    let bs = last;
    while (bs > start && css.charCodeAt(bs - 1) === $.BACKSLASH) bs--;
    if ((last - bs) & 1) break;
    last--;
  }
  return start <= last ? css.slice(start, last + 1) : '';
}

function skipStrayClose(css: string, i: number, len: number): number {
  let quote = 0;
  while (i < len) {
    const c = css.charCodeAt(i);
    if (c === $.LF) return i;
    if (c === $.BACKSLASH) i++;
    else if (quote) {
      if (c === quote) quote = 0;
    } else if (c === $.SEMICOLON) return i + 1;
    else if (c === $.DOUBLE_QUOTE || c === $.SINGLE_QUOTE) quote = c;
    i++;
  }
  return i;
}

/**
 * A runtime value up to the end of its whole statements, comments gone: it stops before a `}`
 * the value did not open, a `{` it never closes, or a statement left open, so it can hold
 * declarations and whole rules and nothing that reaches past itself.
 */
export function wholeStatements(value: string): string {
  const text = normalize(value);
  const len = text.length;
  let depth = 0;
  let i = 0;
  let whole = 0;
  while (true) {
    const stop = scanQPB(text, i, len, STOP_FIELD);
    if (stop >= len) {
      if (stop === len && !depth) return text;
      break;
    }

    i = stop + 1;
    const code = text.charCodeAt(stop);
    if (code === $.OPEN_BRACE) {
      depth++;
    } else if (code === $.CLOSE_BRACE && depth-- === 0) {
      break;
    } else if (depth === 0) {
      whole = i;
    }
  }

  if (__DEV__) {
    const dropped = text.slice(whole, whole + 80).trim();
    warnOnce(
      'value-left-open',
      `An interpolated value holds an unmatched brace or leaves a string, paren, or bracket open, so "${dropped}" was dropped. Write a value as \`property: value;\` declarations or whole \`selector { ... }\` rules.`,
      dropped
    );
  }

  return text.slice(0, whole);
}

/**
 * Split a comma-separated list at the top level only, preserving commas
 * inside `:is()`, `:where()`, `:has()`, `[attr="a,b"]`, quoted strings,
 * and any other paren/bracket-bounded context.
 */
export function splitTopLevelCommas(raw: string, trim = false): string[] {
  const out: string[] = [];
  const len = raw.length;
  let start = 0;
  while (start <= len) {
    const stop = scanQPB(raw, start, len, STOP_COMMA);
    const end = stop > len ? len : stop;
    const part = trim ? trimRange(raw, start, end) : raw.slice(start, end);
    if (part || !trim) out.push(part);
    start = end + 1;
  }
  return out;
}

/**
 * Replace valid `\0<index>\0` slot sentinels (`index < slotCount`) in `raw` with
 * `filled[index]`. Returns `null` when `raw` holds no valid slot sentinel so callers
 * can skip dynamic re-validation on static fields.
 */
export function spliceSentinels(
  raw: string,
  filled: ReadonlyArray<string>,
  slotCount: number,
  getFragment?: (idx: number) => string | undefined
): string | null {
  let pos = raw.indexOf('\0');
  if (pos === -1) return null;

  let out = '';
  let last = 0;
  let matched = false;

  while (pos !== -1) {
    let j = pos + 1;
    let idx = 0;
    let c: number;
    while ((c = raw.charCodeAt(j)) >= $.DIGIT_0 && c <= $.DIGIT_9) {
      idx = idx * 10 + (c - $.DIGIT_0);
      j++;
    }

    if (j > pos + 1 && raw.charCodeAt(j) === $.NUL && idx < slotCount) {
      const value = getFragment?.(idx) ?? filled[idx];
      if (!matched && pos === 0 && j === raw.length - 1) return value;
      out += raw.slice(last, pos) + value;
      last = pos = j + 1;
      matched = true;
    } else {
      pos++;
    }
    pos = raw.indexOf('\0', pos);
  }

  return matched ? out + raw.slice(last) : null;
}

/** True when `raw` holds at least one valid `\0<index>\0` slot sentinel (`index < slotCount`). */
export function hasSlotSentinel(raw: string, slotCount: number): boolean {
  return spliceSentinels(raw, EMPTY_ARRAY, slotCount) !== null;
}

/**
 * Mutable cursor state for {@link readBlock}. `isSourceRoot` is decoupled from `depth` so
 * spliced fragments and standalone values inside nested rules still repair stray `}` at their
 * own root while sharing the outer `MAX_DEPTH` call-stack bound.
 */
export interface ScanContext {
  /** @internal */
  _css: string;
  /** @internal */
  depth: number;
  i: number;
  /** @internal */
  isSourceRoot: boolean;
  /** @internal */
  len: number;
  /** @internal */
  slotCount: number;
}

/**
 * Zero-allocation push-grammar callbacks driven by {@link readBlock}.
 * For `onRule` and `onAtRule` with `hasBody === true`, `ctx.i` sits right after `{`;
 * the visitor must consume the body with {@link enterBlock} or {@link skipNested}.
 */
export interface BlockVisitor {
  /** @internal */
  onAtRule(
    nameStart: number,
    nameEnd: number,
    preludeStart: number,
    preludeEnd: number,
    hasBody: boolean,
    ctx: ScanContext
  ): void;
  /** @internal */
  onDecl(
    propStart: number,
    propEnd: number,
    valStart: number,
    valEnd: number,
    ctx: ScanContext
  ): void;
  /** @internal */
  onRule(selStart: number, selEnd: number, ctx: ScanContext): void;
  /** @internal */
  onSlot?(index: number, ended: boolean, ctx: ScanContext): void;
}

/** Name a statement left out for a string, paren, or bracket still open at the end of input. */
function warnOpenStatement(css: string, start: number): void {
  const text = css
    .slice(start, start + 80)
    .trim()
    .replace(SENTINEL_RE, '${...}');
  warnOnce(
    'unclosed-statement',
    `\`${text}\` holds a \`(\`, a \`[\`, or a quote that never closes, so it and everything after it in that text are dropped. Close it, and keep a string on one line.`,
    text
  );
}

const AT_WORD = /(-?(?:[a-z_\x80-\uffff\0]|\\[^\n\r\f])|--)?(?:[\w\x80-\uffff\0-]|\\[^\n\r\f])*/iy;

/** Skip the body of a block opened just before `ctx.i`, matching balanced `{...}`. */
export function skipNested(ctx: ScanContext): void {
  if (ctx.depth < 0) return;
  let open = 1;
  while (open > 0) {
    const j = scanQPB(ctx._css, ctx.i, ctx.len, STOP_LBRACE | STOP_RBRACE);
    if (j >= ctx.len) {
      ctx.i = ctx.len;
      return;
    }
    ctx.i = j + 1;
    open += ctx._css.charCodeAt(j) === $.OPEN_BRACE ? 1 : -1;
  }
}

/** Enter a nested block body opened just before `ctx.i`, enforcing {@link MAX_DEPTH}. */
export function enterBlock(ctx: ScanContext, visitor: BlockVisitor): void {
  if (ctx.depth >= MAX_DEPTH) {
    skipNested(ctx);
    return;
  }
  const prevRoot = ctx.isSourceRoot;
  ctx.isSourceRoot = ctx.depth < 0;
  ctx.depth++;
  readBlock(ctx, visitor);
  ctx.depth--;
  ctx.isSourceRoot = prevRoot;
}

function takeSlots(ctx: ScanContext, visitor: BlockVisitor, from: number): number {
  const { _css: css, len, slotCount } = ctx;
  let at = from;
  let gluedStart = -1;
  let end = from;
  let next = from;
  const emitRun = (ended: boolean) => {
    for (let pos = gluedStart; pos < end; pos = SLOT_RE.lastIndex) {
      SLOT_RE.lastIndex = pos;
      const m = SLOT_RE.exec(css);
      if (!m) break;
      visitor.onSlot?.(+m[1], ended && SLOT_RE.lastIndex === end, ctx);
    }
  };
  for (;;) {
    SLOT_RE.lastIndex = at;
    const match = SLOT_RE.exec(css);
    if (!match || +match[1] >= slotCount) break;

    if (gluedStart === -1) gluedStart = at;
    else if (at > end) {
      emitRun(false);
      gluedStart = at;
    }
    next = end = SLOT_RE.lastIndex;
    while ($.isSpace(css.charCodeAt(next))) next++;
    if (css.charCodeAt(next) !== $.NUL) break;
    at = next;
  }
  if (gluedStart === -1) return from;

  const join = next < len ? JOINS.indexOf(css[next]) : -1;
  if (join !== -1 && (next === end || join < SPACED_JOIN_COUNT)) return gluedStart;
  if (next === end && ((GLUED_NAME_START.lastIndex = next), GLUED_NAME_START.test(css))) {
    const stop = scanQPB(css, next, len, STOP_STATEMENT);
    if (stop < len && (css.charCodeAt(stop) === $.COLON || css.charCodeAt(stop) === $.OPEN_BRACE))
      return gluedStart;
  }
  emitRun(css.charCodeAt(next) === $.SEMICOLON);
  ctx.i = end;
  return -1;
}

function readAtRule(ctx: ScanContext, visitor: BlockVisitor): void {
  const { _css: css, isSourceRoot: root, len } = ctx;
  const nameStart = ctx.i + 1;
  AT_WORD.lastIndex = nameStart;
  const m = AT_WORD.exec(css);
  const nameEnd = AT_WORD.lastIndex;
  let j = nameEnd;

  while ($.isSpace(css.charCodeAt(j))) j++;

  const preludeStart = j;
  let invalid = !m?.[1];
  j = scanQPB(css, nameStart, len, STOP_FIELD);
  while (root && j < len && css.charCodeAt(j) === $.CLOSE_BRACE) {
    invalid = true;
    j = scanQPB(css, j + 1, len, STOP_FIELD);
  }

  if (j > len) {
    if (__DEV__) warnOpenStatement(css, preludeStart);
    ctx.i = len;
    return;
  }

  const delim = css.charCodeAt(j);
  const hasBody = delim === $.OPEN_BRACE;
  ctx.i = hasBody || delim === $.SEMICOLON ? j + 1 : j;

  if (invalid) {
    if (hasBody) skipNested(ctx);
    return;
  }

  visitor.onAtRule(nameStart, nameEnd, preludeStart, j, hasBody, ctx);
}

/**
 * Single-pass push-grammar scan of a CSS block body. At a source root (`ctx.isSourceRoot`)
 * a `}` is stray and skipped up to the next `;` or newline; in a nested block it ends the block.
 */
export function readBlock(ctx: ScanContext, visitor: BlockVisitor): void {
  const { _css: css, isSourceRoot: root, len, slotCount } = ctx;

  while (ctx.i < len) {
    let i = ctx.i;
    let first = css.charCodeAt(i);
    while ($.isSpace(first) || first === $.SEMICOLON) first = css.charCodeAt(++i);
    ctx.i = i;
    if (i >= len) break;

    if (first === $.CLOSE_BRACE) {
      ctx.i = i + 1;
      if (!root) return;
      ctx.i = skipStrayClose(css, ctx.i, len);
      continue;
    }

    if (first === $.AT) {
      readAtRule(ctx, visitor);
      continue;
    }

    if (first === $.NUL && slotCount > 0) {
      i = takeSlots(ctx, visitor, i);
      if (i === -1) continue;
    }

    const start = i;
    let colon = -1;
    let stopMask = STOP_STATEMENT;
    while (true) {
      const stop = scanQPB(css, i, len, stopMask);
      if (stop >= len) {
        if (stop > len) {
          if (__DEV__) warnOpenStatement(css, start);
        } else if (colon !== -1) {
          visitor.onDecl(start, colon, colon + 1, stop, ctx);
        }
        ctx.i = len;
        return;
      }
      const c = css.charCodeAt(stop);
      if (c === $.COLON) {
        colon = stop;
        stopMask = STOP_FIELD;
        // Custom property values may contain balanced `{...}` blocks.
        if (css.charCodeAt(start) === $.HYPHEN && css.charCodeAt(start + 1) === $.HYPHEN) {
          const rawProp = trimRange(css, start, colon);
          if (
            isCustomProperty(
              slotCount > 0 && rawProp.indexOf('\0') !== -1
                ? rawProp.replace(SENTINEL_RE, 'x')
                : rawProp
            )
          ) {
            stopMask = STOP_SEMI | STOP_RBRACE;
          }
        }
        i = stop + 1;
        continue;
      }
      if (c === $.OPEN_BRACE) {
        ctx.i = stop + 1;
        visitor.onRule(start, stop, ctx);
        break;
      }
      if (c === $.CLOSE_BRACE && root) {
        ctx.i = skipStrayClose(css, stop + 1, len);
        break;
      }
      if (colon !== -1) visitor.onDecl(start, colon, colon + 1, stop, ctx);
      ctx.i = stop + 1;
      if (c === $.CLOSE_BRACE) return;
      break;
    }
  }
}

/** Create a root {@link ScanContext} positioned at the start of `css`. */
export function makeCtx(_css: string, slotCount = 0, depth = 0): ScanContext {
  return { _css, depth, i: 0, isSourceRoot: true, len: _css.length, slotCount };
}

/**
 * Visit every top-level declaration in normalized CSS without allocating an AST.
 * Nested rules and at-rules are skipped with {@link skipNested}.
 */
export function forEachTopDecl(
  css: string,
  slotCount: number,
  onDecl: (prop: string, value: string) => void
): void {
  readBlock(makeCtx(css, slotCount), {
    onAtRule(_ns, _ne, _ps, _pe, hasBody, c) {
      if (hasBody) skipNested(c);
    },
    onDecl(ps, pe, vs, ve) {
      const prop = trimRange(css, ps, pe);
      if (!prop) return;
      const value = trimRange(css, vs, ve);
      if (
        value ||
        isCustomProperty(prop) ||
        (slotCount > 0 && prop.indexOf('\0') !== -1 && (prop[0] === '\0' || prop[0] === '-'))
      ) {
        onDecl(prop, value);
      }
    },
    onRule: (_ss, _se, c) => skipNested(c),
  });
}
