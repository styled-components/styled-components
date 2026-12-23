import { CLOSE_PAREN, DOUBLE_QUOTE, isWS, OPEN_PAREN, SINGLE_QUOTE } from '../utils/charCodes';

/** Three-valued CSS boolean result: `null` represents unknown / invalid grammar. */
export type Tri = boolean | null;

/**
 * Advance past a quoted string literal starting at `i`, returning the index of
 * its closing quote (or `s.length` if unterminated). Honors `\<x>` escapes.
 */
export function skipQuotedString(s: string, i: number, quote: number): number {
  const len = s.length;
  let j = i + 1;
  while (j < len) {
    const c = s.charCodeAt(j);
    if (c === 0x5c /* \ */) {
      j += 2;
      continue;
    }
    if (c === quote) return j;
    j++;
  }
  return j;
}

/**
 * Find the `)` matching the `(` at `openIdx`, skipping quoted strings.
 * Returns `-1` when unbalanced or not found.
 */
export function findMatchingParen(s: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === DOUBLE_QUOTE || c === SINGLE_QUOTE) {
      i = skipQuotedString(s, i, c);
      continue;
    }
    if (c === OPEN_PAREN) depth++;
    else if (c === CLOSE_PAREN) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** True when `s` starts with ASCII keyword `kw` followed by CSS whitespace (` `, `\t`, `\n`, `\r`). */
export function startsWithBoolKeyword(s: string, kw: string): boolean {
  const len = kw.length;
  if (s.length <= len) return false;
  if (s.slice(0, len).toLowerCase() !== kw) return false;
  return isWS(s.charCodeAt(len));
}

export interface BoolSplit {
  op: 'and' | 'or' | null;
  terms: string[];
}

/**
 * Split a CSS Conditional boolean expression on top-level homogeneous `and` or
 * `or` keywords. Quote-aware and honors all ASCII whitespace (` `, `\t`, `\n`,
 * `\r`). Returns `null` on unbalanced parens or unparenthesized mixed `and`/`or`.
 */
export function splitTopLevelKeyword(s: string): BoolSplit | null {
  const terms: string[] = [];
  let op: 'and' | 'or' | null = null;
  const len = s.length;
  let depth = 0;
  let start = 0;

  for (let i = 0; i < len; i++) {
    const c = s.charCodeAt(i);
    if (c === DOUBLE_QUOTE || c === SINGLE_QUOTE) {
      i = skipQuotedString(s, i, c);
      continue;
    }
    if (c === OPEN_PAREN) {
      depth++;
      continue;
    }
    if (c === CLOSE_PAREN) {
      depth--;
      if (depth < 0) return null;
      continue;
    }
    if (depth !== 0) continue;

    const prevBoundary =
      i > 0 && (isWS(s.charCodeAt(i - 1)) || s.charCodeAt(i - 1) === CLOSE_PAREN);
    if (!prevBoundary) continue;

    const lc0 = c | 0x20;
    if (
      lc0 === 0x61 /* a */ &&
      i + 3 <= len &&
      (s.charCodeAt(i + 1) | 0x20) === 0x6e /* n */ &&
      (s.charCodeAt(i + 2) | 0x20) === 0x64 /* d */ &&
      (i + 3 === len || isWS(s.charCodeAt(i + 3)) || s.charCodeAt(i + 3) === OPEN_PAREN)
    ) {
      if (op === 'or') return null;
      op = 'and';
      terms.push(s.substring(start, i).trim());
      start = i + 3;
      i += 2;
    } else if (
      lc0 === 0x6f /* o */ &&
      i + 2 <= len &&
      (s.charCodeAt(i + 1) | 0x20) === 0x72 /* r */ &&
      (i + 2 === len || isWS(s.charCodeAt(i + 2)) || s.charCodeAt(i + 2) === OPEN_PAREN)
    ) {
      if (op === 'and') return null;
      op = 'or';
      terms.push(s.substring(start, i).trim());
      start = i + 2;
      i += 1;
    }
  }
  if (depth !== 0) return null;
  terms.push(s.substring(start).trim());
  return { op, terms };
}

/**
 * Evaluate a CSS Conditional boolean expression using Kleene 3-valued logic.
 * Handles homogeneous top-level `and` / `or` chains and delegates each term
 * (including `not <term>` and parenthesized groups) to `evalTerm`.
 * Returns `null` for empty input, unbalanced parens, or mixed `and`/`or`.
 */
export function evalBoolCondition(input: string, evalTerm: (term: string) => Tri): Tri {
  const s = input.trim();
  if (s.length === 0) return null;

  const split = splitTopLevelKeyword(s);
  if (split === null) return null;
  if (split.op === null) return evalTerm(s);

  let hasUnknown = false;
  if (split.op === 'and') {
    for (let i = 0; i < split.terms.length; i++) {
      const r = evalTerm(split.terms[i]);
      if (r === false) return false;
      if (r === null) hasUnknown = true;
    }
    return hasUnknown ? null : true;
  }
  for (let i = 0; i < split.terms.length; i++) {
    const r = evalTerm(split.terms[i]);
    if (r === true) return true;
    if (r === null) hasUnknown = true;
  }
  return hasUnknown ? null : false;
}
