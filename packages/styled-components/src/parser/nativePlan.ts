import { KNOWN_PSEUDOS } from '../native/pseudoBits';
import * as $ from '../utils/charCodes';
import {
  AncestorHop,
  AttrOperator,
  AttrSelector,
  ConditionalAttr,
  HasInner,
  HasStep,
  NativeAtClass,
  NativeRuleClass,
  NativeSelectorClass,
  NthOfBranch,
  NthSpec,
  PseudoState,
  PseudoTerm,
} from './ast';
import { isKeyframesName } from './atRuleNames';
import { scanQPB, STOP_RBRACKET, STOP_RPAREN } from './parser';

/**
 * Compute the native classification for an AtRule by its `name` + `prelude`.
 * Cached lazily per static AtRuleNode inside `compileNative.ts`.
 */
export function classifyAtRuleNow(name: string, prelude: string): NativeAtClass {
  const lowerName = name.toLowerCase();
  if (lowerName === 'starting-style') return { kind: 'starting-style' };
  if (lowerName === 'custom-media') {
    const trimmed = prelude.trim();
    let i = 0;
    while (i < trimmed.length && !$.isWS(trimmed.charCodeAt(i))) i++;
    const cmName = trimmed.substring(0, i);
    const cmQuery = trimmed.substring(i).trim();
    if (!cmName.startsWith('--') || cmName.length <= 2 || cmQuery.length === 0) {
      return { kind: 'unsupported', warn: 'unknown' };
    }
    return { kind: 'custom-media', name: cmName, query: cmQuery };
  }
  if (lowerName === 'when') {
    return { condition: prelude.trim(), kind: 'when' };
  }
  if (lowerName === 'else') {
    const trimmed = prelude.trim();
    return { condition: trimmed.length > 0 ? trimmed : null, kind: 'else' };
  }
  if (lowerName === 'media' || lowerName === 'container' || lowerName === 'supports') {
    if (lowerName === 'container') {
      // `${Component}` interpolation pre-stringifies as a class selector
      // (`.sc-aBcDeF`) for normal selector contexts; in the `@container
      // <name>` slot the bare ident is wanted. Strip a leading dot from
      // the prelude before extraction so both the name and the
      // remaining condition substring stay consistent.
      const trimmedPrelude = prelude.trim();
      const normalizedPrelude =
        trimmedPrelude.charCodeAt(0) === $.DOT ? trimmedPrelude.substring(1) : trimmedPrelude;
      const containerName = extractContainerName(normalizedPrelude);
      const condition = containerName
        ? normalizedPrelude.substring(containerName.length).replace(/^\s+/, '')
        : normalizedPrelude;
      return { kind: 'container', containerName, condition };
    }
    return { kind: lowerName, containerName: undefined, condition: prelude };
  }
  if (isKeyframesName(lowerName)) return { kind: 'keyframes' };
  if (lowerName === 'property') return { kind: 'property' };
  if (lowerName === 'font-face' || lowerName === 'page') {
    return { kind: 'unsupported', warn: 'web-only' };
  }
  return { kind: 'unsupported', warn: 'unknown' };
}

/**
 * Classify a rule's filled selectors string array. Cached lazily per static
 * RuleNode inside `compileNative.ts`. A selector list is classified member by
 * member, so one unsupported member leaves the others usable.
 */
export function classifyRuleNow(selectors: string[]): NativeRuleClass {
  if (selectors.length === 1) return classifySelector(selectors[0]);
  const members: NativeSelectorClass[] = [];
  for (let i = 0; i < selectors.length; i++) members.push(classifySelector(selectors[i]));
  return { kind: 'list', members };
}

function classifySelector(sel: string): NativeSelectorClass {
  const c0 = sel.charCodeAt(0);
  if (c0 === $.DOT) {
    // `${Foo} &` / `${Foo} > &` / `+ &` / `~ &`: `.sc-FooId` after `${StyledComponent}.toString()`.
    return detectCombinator(sel) ?? { kind: 'unsupported' };
  }
  if (c0 !== $.AMPERSAND) return { kind: 'unsupported' };
  const c1 = sel.charCodeAt(1);
  if (c1 === $.OPEN_BRACKET) {
    const attrSel = parseAttrChain(sel);
    return attrSel === null ? { kind: 'unsupported' } : { kind: 'attr', selectors: [attrSel] };
  }
  if (c1 !== $.COLON) return { kind: 'unsupported' };
  if (sel.charCodeAt(2) === $.COLON) {
    return detectPseudoElement(sel) ?? { kind: 'unsupported' };
  }
  const pseudoCls = detectPseudoTerms(sel);
  if (pseudoCls !== null) return pseudoCls;
  const fanOut = detectIsWhereStates(sel);
  if (fanOut) return { kind: 'pseudoFanOut', pseudos: fanOut };
  // Sibling-position pseudo-classes, then `&:has(<selector>)`.
  return detectNthChild(sel) ?? detectHas(sel) ?? { kind: 'unsupported' };
}

function detectPseudoElement(sel: string): NativeSelectorClass | null {
  if (sel === '&::before') return { kind: 'pseudoElement', pseudoElement: 'before' };
  if (sel === '&::after') return { kind: 'pseudoElement', pseudoElement: 'after' };
  if (sel === '&::placeholder' || sel === '&::-webkit-input-placeholder') {
    return { kind: 'pseudoElement', pseudoElement: 'placeholder' };
  }
  if (sel === '&::selection') return { kind: 'pseudoElement', pseudoElement: 'selection' };
  return null;
}

/**
 * Parse a single simple-selector inner shared by `:has(<simple>)` and
 * `:nth-child(an+b of <simple>)`. Returns null on compound / complex
 * inner forms (with combinators, comma lists, or pseudo-states).
 */
function parseSimpleInner(inner: string): NthOfBranch | null {
  if (inner.length === 0) return null;

  // Component reference: `.sc-<id>` produced by `${Component}.toString()`.
  if (inner.charCodeAt(0) === $.DOT) {
    let i = 1;
    while (i < inner.length) {
      if (!$.isIdentChar(inner.charCodeAt(i))) break;
      i++;
    }
    if (i !== inner.length) return null;
    if (i === 1) return null;
    return { kind: 'component', id: inner.substring(1) };
  }

  // Attribute selector: `[attr]`, `[attr=value]`, `[attr='value']`.
  if (inner.charCodeAt(0) === $.OPEN_BRACKET) {
    const end = findClosing(inner, 0, STOP_RBRACKET);
    if (end !== inner.length - 1) return null;
    const attr = parseAttrInner(inner.substring(1, end));
    if (attr === null) return null;
    return { kind: 'attr', attr };
  }

  return null;
}

/**
 * `&:has(<inner>)`: match when the element has a descendant matching
 * the inner selector. Supports:
 * - simple: `${Component}`, `[attr]`, `[attr='value']`
 * - direct child: `> ${Component}`
 * - descendant/child chains: `${A} ${B}`, `${A} > ${B}`
 * - compound attrs: `[a][b]`
 * - pseudo-states: `:checked`, `:disabled`, etc.
 */
function detectHas(sel: string): NativeSelectorClass | null {
  const prefix = '&:has(';
  if (!sel.startsWith(prefix) || sel.charCodeAt(sel.length - 1) !== $.CLOSE_PAREN) return null;
  const inner = sel.substring(prefix.length, sel.length - 1).trim();
  const simple = parseSimpleInner(inner);
  if (simple !== null) return { kind: 'has', inner: simple };
  const parsed = parseHasInner(inner);
  if (parsed === null) return null;
  return { kind: 'has', inner: parsed };
}

function parseHasInner(raw: string): HasInner | null {
  const steps: HasStep[] = [];
  let i = 0;
  const len = raw.length;
  let pendingCombinator: 'child' | 'descendant' = 'descendant';
  let sawFirst = false;

  while (i < len) {
    while (i < len && $.isWS(raw.charCodeAt(i))) i++;
    if (i >= len) break;

    if (raw.charCodeAt(i) === 0x3e /* > */) {
      pendingCombinator = 'child';
      i++;
      while (i < len && $.isWS(raw.charCodeAt(i))) i++;
      if (i >= len) return null;
    } else if (sawFirst) {
      pendingCombinator = 'descendant';
    }

    const step: HasStep = {};
    if (pendingCombinator === 'child' || sawFirst) {
      step.combinator = pendingCombinator;
    }

    let matchedAny = false;
    while (i < len) {
      const ch = raw.charCodeAt(i);
      if (ch === $.DOT) {
        if (step.id !== undefined) return null;
        let end = i + 1;
        while (end < len && $.isIdentChar(raw.charCodeAt(end))) end++;
        if (end === i + 1) return null;
        step.id = raw.substring(i + 1, end);
        i = end;
        matchedAny = true;
      } else if (ch === $.OPEN_BRACKET) {
        const end = findClosing(raw, i, STOP_RBRACKET);
        if (end === -1) return null;
        const attr = parseAttrInner(raw.substring(i + 1, end));
        if (attr === null) return null;
        if (step.attrs === undefined) step.attrs = [];
        step.attrs.push(attr);
        i = end + 1;
        matchedAny = true;
      } else if (ch === $.COLON) {
        const parsedPseudo = parseSinglePseudoTerm(raw, i);
        if (parsedPseudo === null) return null;
        if (parsedPseudo.attr !== undefined) {
          if (step.attrs === undefined) step.attrs = [];
          step.attrs.push(parsedPseudo.attr);
        } else if (parsedPseudo.term !== undefined) {
          if (!HAS_SUPPORTED_PSEUDOS.has(parsedPseudo.term.pseudo)) return null;
          if (step.pseudos === undefined) step.pseudos = [];
          step.pseudos.push(parsedPseudo.term);
        }
        i = parsedPseudo.nextIndex;
        matchedAny = true;
      } else {
        break;
      }
    }

    if (!matchedAny) return null;
    steps.push(step);
    sawFirst = true;
    pendingCombinator = 'descendant';
  }

  return steps.length > 0 ? { kind: 'chain', steps } : null;
}

/**
 * Parse the `an+b` syntax inside a `:nth-child` family pseudo. Returns
 * null on unrecognized forms (keeps caller bailing to generic
 * "complex selector" treatment). Supports literal integers (`3`),
 * keyword shortcuts (`odd`, `even`), and the full `[+-]?(\d*)n([+-]\d+)?`
 * grammar with whitespace tolerance.
 */
/** Anchored with no overlapping quantifiers, so matching is linear. Groups: integer | sign, digits, `n`, b sign, b digits. */
const AN_PLUS_B_RE = /^(?:([+-]?\d+)|([+-]?)(\d*)n\s*(?:([+-])\s*(\d+))?)$/;

function parseAnPlusB(raw: string): { a: number; b: number } | null {
  const s = raw.trim().toLowerCase();
  if (s === 'odd') return { a: 2, b: 1 };
  if (s === 'even') return { a: 2, b: 0 };
  const m = AN_PLUS_B_RE.exec(s);
  if (m === null) return null;
  if (m[1] !== undefined) return { a: 0, b: parseInt(m[1], 10) };
  const sign = m[2];
  const a = m[3] === '' ? (sign === '-' ? -1 : 1) : parseInt(sign + m[3], 10);
  return { a, b: m[4] === undefined ? 0 : parseInt(m[4] + m[5], 10) };
}

/**
 * Split `:nth-child(an+b of S)` style inner into formula + of-selector.
 * Returns null when no ` of ` keyword is present. The split is
 * bracket-depth-aware so attribute values containing literal ` of `
 * substrings inside `[...]` don't trigger a false split.
 */
function splitNthInner(inner: string): { formula: string; ofRaw: string } | null {
  let depth = 0;
  for (let i = 0; i < inner.length - 3; i++) {
    const c = inner.charCodeAt(i);
    if (c === $.DOUBLE_QUOTE || c === $.SINGLE_QUOTE) {
      i++;
      while (i < inner.length) {
        const ch = inner.charCodeAt(i);
        if (ch === $.BACKSLASH) {
          i += 2;
          continue;
        }
        if (ch === c) break;
        i++;
      }
      continue;
    }
    if (c === $.OPEN_BRACKET) {
      depth++;
      continue;
    }
    if (c === $.CLOSE_BRACKET) {
      depth--;
      continue;
    }
    if (depth !== 0) continue;
    if (
      $.isWS(c) &&
      (inner.charCodeAt(i + 1) === 0x6f /* o */ || inner.charCodeAt(i + 1) === 0x4f) /* O */ &&
      (inner.charCodeAt(i + 2) === 0x66 /* f */ || inner.charCodeAt(i + 2) === 0x46) /* F */ &&
      $.isWS(inner.charCodeAt(i + 3))
    ) {
      return { formula: inner.substring(0, i), ofRaw: inner.substring(i + 4) };
    }
  }
  return null;
}

/**
 * Parse the contents of `:nth-child(...)` / `:nth-last-child(...)` /
 * `:nth-of-type(...)` / `:nth-last-of-type(...)`. The `acceptOf`
 * argument controls whether ` of S` suffixes are permitted (only the
 * `:nth-child` and `:nth-last-child` forms accept it per spec).
 * Returns null on unrecognized forms; the caller routes a complex
 * inner that contains ` of ` to the generic complex-selector warn.
 */
function parseNthInner(
  raw: string,
  acceptOf: boolean
): { a: number; b: number; of?: NthOfBranch } | null {
  const split = splitNthInner(raw);
  if (split === null) {
    const ab = parseAnPlusB(raw);
    return ab === null ? null : ab;
  }
  if (!acceptOf) return null;
  const ab = parseAnPlusB(split.formula);
  if (ab === null) return null;
  const of = parseSimpleInner(split.ofRaw.trim());
  if (of === null) return null;
  return { a: ab.a, b: ab.b, of };
}

const NTH_KEYWORDS: ReadonlySet<string> = new Set([
  'first-child',
  'last-child',
  'only-child',
  'first-of-type',
  'last-of-type',
  'only-of-type',
]);
const NTH_FUNCTIONS: ReadonlySet<string> = new Set([
  'nth-child',
  'nth-last-child',
  'nth-of-type',
  'nth-last-of-type',
]);

/**
 * `&:first-child` / `&:last-child` / `&:only-child` / `&:nth-child(...)`
 * / `&:nth-last-child(...)` / `&:nth-of-type(...)` /
 * `&:nth-last-of-type(...)` and optional trailing pseudo-state.
 */
function detectNthChild(sel: string): NativeSelectorClass | null {
  // Caller verified `&:`. The nth pseudo ends at its closing paren, or at the next `:` when it
  // takes no argument; whatever follows is the run of trailing pseudo-classes (`&:first-child:hover:not(:disabled)`).
  let nameEnd = 2;
  while (nameEnd < sel.length) {
    const c = sel.charCodeAt(nameEnd);
    if (c === $.COLON || c === $.OPEN_PAREN) break;
    nameEnd++;
  }
  const name = sel.substring(2, nameEnd);
  const hasParen = sel.charCodeAt(nameEnd) === $.OPEN_PAREN;
  if (!(hasParen ? NTH_FUNCTIONS : NTH_KEYWORDS).has(name)) return null;

  let headEnd = nameEnd;
  if (hasParen) {
    const closeParen = findClosing(sel, nameEnd, STOP_RPAREN);
    if (closeParen === -1) return null;
    headEnd = closeParen + 1;
  }

  let tailTerms: PseudoTerm[] | null = null;
  let tailAttrs: ConditionalAttr[] | null = null;
  if (headEnd < sel.length) {
    const attrs: ConditionalAttr[] = [];
    tailTerms = parsePseudoRun(sel, headEnd, attrs);
    if (tailTerms === null || (tailTerms.length === 0 && attrs.length === 0)) return null;
    if (attrs.length > 0) tailAttrs = attrs;
  }

  const ofType = name.endsWith('type');
  const spec: NthSpec = { a: 0, b: 1, fromEnd: name.indexOf('last') !== -1, ofType };
  if (!hasParen) {
    if (name.startsWith('only')) spec.onlyChild = true;
  } else {
    const parsed = parseNthInner(sel.substring(nameEnd + 1, headEnd - 1), !ofType);
    if (parsed === null) return null;
    spec.a = parsed.a;
    spec.b = parsed.b;
    if (parsed.of !== undefined) spec.of = parsed.of;
  }
  const cls: Extract<NativeSelectorClass, { kind: 'nthChild' }> = { kind: 'nthChild', spec };
  if (tailTerms !== null && tailTerms.length > 0) attachPseudoTerms(cls, tailTerms);
  if (tailAttrs !== null) cls.attrs = tailAttrs;
  return cls;
}

/**
 * Records a run of pseudo-class terms on a gated selector: the first leads (`pseudo`, `pseudoNegate`)
 * and any others go in `and`, the shape the matcher reads off an entry.
 */
function attachPseudoTerms(
  target: { and?: PseudoTerm[]; pseudo?: PseudoState; pseudoNegate?: boolean },
  terms: PseudoTerm[]
): void {
  target.pseudo = terms[0].pseudo;
  if (terms[0].negate) target.pseudoNegate = true;
  if (terms.length > 1) target.and = terms.slice(1);
}

/** Find the matching closing delimiter for the opener at `start`; quote- and escape-aware. */
function findClosing(s: string, start: number, stopMask: number): number {
  const end = scanQPB(s, start + 1, s.length, stopMask);
  return end < s.length ? end : -1;
}

/**
 * The terms of `&:hover`, `&:not(:hover)`, `&:hover:not(:disabled)`: one or more known pseudo-classes,
 * each optionally wrapped in `:not(...)`. A `:not([attr])` among them (`&:not([x]):hover`,
 * `&:hover:not([x])`) turns the selector into an attribute selector with pseudo-class terms. Null when
 * the selector is anything else; complex arguments (`&:not(:hover, :focus)`, `&:not(.foo .bar)`) are
 * null too.
 */
function detectPseudoTerms(sel: string): NativeSelectorClass | null {
  const attrs: ConditionalAttr[] = [];
  const terms = parsePseudoRun(sel, 1, attrs);
  if (terms === null) return null;

  if (attrs.length > 0) {
    const selector: AttrSelector = { attrs };
    if (terms.length > 0) attachPseudoTerms(selector, terms);
    return { kind: 'attr', selectors: [selector] };
  }

  const [first, ...rest] = terms;
  const cls: NativeSelectorClass = { kind: 'pseudo', pseudo: first.pseudo };
  if (first.negate) cls.negate = true;
  if (rest.length > 0) cls.and = rest;
  return cls;
}

function lookupPseudoName(raw: string): PseudoState | undefined {
  const lower = raw.toLowerCase();
  if (lower === 'dir(ltr)') return 'dirLtr';
  if (lower === 'dir(rtl)') return 'dirRtl';
  return KNOWN_PSEUDOS.get(lower);
}

/** Parse one `:pseudo`, `:dir(ltr|rtl)`, `:not(:pseudo)`, or `:not([attr])` starting at `start`. */
function parseSinglePseudoTerm(
  sel: string,
  start: number
): { attr?: ConditionalAttr; nextIndex: number; term?: PseudoTerm } | null {
  if (sel.charCodeAt(start) !== $.COLON) return null;
  if (sel.slice(start, start + 5).toLowerCase() === ':not(') {
    const close = findClosing(sel, start + 4, STOP_RPAREN);
    if (close === -1) return null;
    const inner = sel.substring(start + 5, close).trim();
    if (inner.charCodeAt(0) === $.OPEN_BRACKET) {
      if (findClosing(inner, 0, STOP_RBRACKET) !== inner.length - 1) return null;
      const attr = parseAttrInner(inner.substring(1, inner.length - 1));
      if (attr === null) return null;
      attr.negate = true;
      return { attr, nextIndex: close + 1 };
    }
    if (inner.charCodeAt(0) !== $.COLON) return null;
    const pseudo = lookupPseudoName(inner.substring(1));
    if (!pseudo) return null;
    return { nextIndex: close + 1, term: { negate: true, pseudo } };
  }
  if (sel.slice(start, start + 5).toLowerCase() === ':dir(') {
    const close = findClosing(sel, start + 4, STOP_RPAREN);
    if (close === -1) return null;
    const dir = sel
      .substring(start + 5, close)
      .trim()
      .toLowerCase();
    if (dir !== 'ltr' && dir !== 'rtl') return null;
    return {
      nextIndex: close + 1,
      term: { negate: false, pseudo: dir === 'ltr' ? 'dirLtr' : 'dirRtl' },
    };
  }
  let end = start + 1;
  while (end < sel.length) {
    const c = sel.charCodeAt(end);
    if (c === $.COLON || c === $.OPEN_BRACKET || c === $.DOT || $.isWS(c) || c === 0x3e) break;
    end++;
  }
  if (end === start + 1) return null;
  const pseudo = lookupPseudoName(sel.substring(start + 1, end));
  if (!pseudo) return null;
  return { nextIndex: end, term: { negate: false, pseudo } };
}

/**
 * The pseudo-class terms `sel` holds from index `start` (a `:`) to its end: each a known pseudo-class,
 * optionally wrapped in `:not(...)`, or null when anything else is there. A `:not([attr])` term is
 * pushed onto `attrs` as a negated attribute instead of returned. A single scan, so cost is linear.
 */
function parsePseudoRun(sel: string, start: number, attrs: ConditionalAttr[]): PseudoTerm[] | null {
  const terms: PseudoTerm[] = [];
  let i = start;
  while (i < sel.length) {
    const parsed = parseSinglePseudoTerm(sel, i);
    if (parsed === null) return null;
    if (parsed.attr !== undefined) attrs.push(parsed.attr);
    else if (parsed.term !== undefined) terms.push(parsed.term);
    i = parsed.nextIndex;
  }
  return terms;
}

/**
 * `${StyledFoo} &` (descendant) or `${StyledFoo} > &` (child). After
 * `${StyledComponent}.toString()` interpolates to
 * `.<styledComponentId>`, the selector string lands here as
 * `.sc-FooId &` / `.sc-FooId > &`. Optional pseudo on `&`
 * (`${Foo} &:hover`) is captured for composite matching.
 *
 * Direct-children limitation: the chain
 * threads through every styled-component intermediary's ParentContext
 * publish, so a non-styled user component between Foo and the
 * matching descendant breaks the match. Both the dynamic and the
 * static impls publish ParentContext, so a static styled intermediary
 * stays visible to the chain as an ancestor.
 */
function detectCombinator(sel: string): NativeSelectorClass | null {
  // Walk one or more `.sc-<id>` hops separated by whitespace / `>` / `+` / `~`, ending in `&[:pseudo]`.
  const hops: Array<{
    combinator: 'descendant' | 'child' | 'adjacent-sibling' | 'general-sibling';
    id: string;
  }> = [];
  let j = 0;

  while (j < sel.length) {
    if (sel.charCodeAt(j) !== $.DOT) return null;
    let end = j + 1;
    while (end < sel.length && $.isIdentChar(sel.charCodeAt(end))) end++;
    if (end === j + 1) return null;
    const id = sel.substring(j + 1, end);
    j = end;

    let sawSpace = false;
    while (j < sel.length && $.isWS(sel.charCodeAt(j))) {
      sawSpace = true;
      j++;
    }

    let combinator: 'descendant' | 'child' | 'adjacent-sibling' | 'general-sibling' = 'descendant';
    const ch = sel.charCodeAt(j);
    if (ch === 0x3e /* > */) {
      combinator = 'child';
      j++;
      while (j < sel.length && $.isWS(sel.charCodeAt(j))) j++;
    } else if (ch === 0x2b /* + */) {
      combinator = 'adjacent-sibling';
      j++;
      while (j < sel.length && $.isWS(sel.charCodeAt(j))) j++;
    } else if (ch === 0x7e /* ~ */) {
      combinator = 'general-sibling';
      j++;
      while (j < sel.length && $.isWS(sel.charCodeAt(j))) j++;
    } else if (!sawSpace) {
      return null;
    }

    hops.push({ combinator, id });
    if (sel.charCodeAt(j) === $.AMPERSAND) break;
  }

  if (hops.length === 0 || sel.charCodeAt(j) !== $.AMPERSAND) return null;
  j++;
  let pseudo: PseudoState | undefined;
  if (j < sel.length) {
    if (sel.charCodeAt(j) !== $.COLON) return null;
    const p = lookupPseudoName(sel.substring(j + 1));
    if (!p) return null;
    pseudo = p;
  }

  if (hops.length === 1) {
    const only = hops[0];
    return pseudo === undefined
      ? { ancestorId: only.id, combinator: only.combinator, kind: 'combinator' }
      : { ancestorId: only.id, combinator: only.combinator, kind: 'combinator', pseudo };
  }

  // Multi-hop chains only support ancestor combinators (`descendant` / `child`).
  const chain: AncestorHop[] = [];
  for (let k = 0; k < hops.length; k++) {
    const c = hops[k].combinator;
    if (c !== 'descendant' && c !== 'child') return null;
    chain.push({ combinator: c, id: hops[k].id });
  }
  const last = chain[chain.length - 1];
  return pseudo === undefined
    ? { ancestorId: last.id, chain, combinator: last.combinator, kind: 'combinator' }
    : { ancestorId: last.id, chain, combinator: last.combinator, kind: 'combinator', pseudo };
}

/**
 * Expand `&:is(:state1, :state2, …)` and `&:where(...)` into the set of
 * individual pseudo-states covered by the argument list. Returns the
 * matched states or `null` if the selector isn't a pseudo-enumeration
 * pattern we can polyfill.
 *
 * Polyfill: CSS Selectors L4 `:is` / `:where` are non-existent on RN ;
 * no selector engine. But when every argument is a known pseudo-state,
 * we can emit N parallel pseudo buckets with the same decls, which is
 * semantically equivalent (union-of-states in the state-predicate sense).
 */
function detectIsWhereStates(sel: string): PseudoState[] | null {
  const lower = sel.toLowerCase();
  let innerStart: number;
  if (lower.startsWith('is(', 2)) innerStart = 5;
  else if (lower.startsWith('where(', 2)) innerStart = 8;
  else if (lower.startsWith('matches(', 2)) innerStart = 10;
  else return null;

  const closeParen = findClosing(sel, innerStart - 1, STOP_RPAREN);
  if (closeParen !== sel.length - 1) return null;
  const inner = sel.substring(innerStart, closeParen);

  const states: PseudoState[] = [];
  const parts = inner.split(',');
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i].trim();
    if (p.charCodeAt(0) !== $.COLON) return null;
    const mapped = lookupPseudoName(p.substring(1));
    if (!mapped) return null;
    states.push(mapped);
  }
  return states.length > 0 ? states : null;
}

/**
 * Parse one selector made of an attribute-selector chain plus optional trailing pseudo-classes.
 *
 * Supports:
 * - Single: `&[attr]`, `&[attr=value]`
 * - Compound (AND): `&[a][b]`, `&[a=x][b=y]`
 * - Attr + pseudo-classes: `&[attr]:active`, `&[a][b]:focus`, `&[attr]:hover:not(:disabled)`
 *
 * Returns `null` if the selector isn't a pure attribute chain with optional pseudo-classes, so the
 * caller can fall through to the "complex selector" warning instead of silently dropping a
 * partially-parseable rule.
 */
function parseAttrChain(sel: string): AttrSelector | null {
  const attrs: ConditionalAttr[] = [];
  let i = 1;
  while (i < sel.length && sel.charCodeAt(i) === $.OPEN_BRACKET) {
    const end = findClosing(sel, i, STOP_RBRACKET);
    if (end === -1) return null;
    const attr = parseAttrInner(sel.substring(i + 1, end));
    if (attr === null) return null;
    attrs.push(attr);
    i = end + 1;
  }
  if (i === sel.length) return { attrs };
  const terms = parsePseudoRun(sel, i, attrs);
  if (terms === null) return null;
  const selector: AttrSelector = { attrs };
  if (terms.length > 0) attachPseudoTerms(selector, terms);
  return selector;
}

const ATTR_OPERATORS: Record<string, AttrOperator | undefined> = {
  '~': '~=',
  '|': '|=',
  '^': '^=',
  $: '$=',
  '*': '*=',
};

function parseAttrInner(inner: string): ConditionalAttr | null {
  const eqIdx = inner.indexOf('=');
  if (eqIdx === -1) {
    const name = inner.trim();
    return isAttrName(name) ? { name } : null;
  }
  // Operator detection. The operator char sits immediately before `=`.
  // `=` alone is the default exact-match.
  let operator: AttrOperator = '=';
  let nameEnd = eqIdx;
  if (eqIdx > 0) {
    const op = ATTR_OPERATORS[inner[eqIdx - 1]];
    if (op !== undefined) {
      nameEnd = eqIdx - 1;
      operator = op;
    }
  }
  const name = inner.substring(0, nameEnd).trim();
  if (!isAttrName(name)) return null;
  const raw = inner.substring(eqIdx + 1).trim();
  if (raw.length === 0) return null;
  let value = '';
  let restIdx = 0;
  const first = raw.charCodeAt(0);
  if (first === $.SINGLE_QUOTE || first === $.DOUBLE_QUOTE) {
    let i = 1;
    let closed = false;
    while (i < raw.length) {
      const ch = raw.charCodeAt(i);
      if (ch === $.BACKSLASH && i + 1 < raw.length) {
        const next = raw.charCodeAt(i + 1);
        const isHex =
          (next >= 0x30 && next <= 0x39) ||
          (next >= 0x41 && next <= 0x46) ||
          (next >= 0x61 && next <= 0x66);
        if (isHex) {
          let j = i + 1;
          while (j < raw.length && j - (i + 1) < 6) {
            const hc = raw.charCodeAt(j);
            const hexDigit =
              (hc >= 0x30 && hc <= 0x39) ||
              (hc >= 0x41 && hc <= 0x46) ||
              (hc >= 0x61 && hc <= 0x66);
            if (!hexDigit) break;
            j++;
          }
          const code = parseInt(raw.substring(i + 1, j), 16);
          const isValid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
          value += isValid ? String.fromCodePoint(code) : '\uFFFD';
          if (j < raw.length) {
            const ws = raw.charCodeAt(j);
            if (ws === 0x0d && j + 1 < raw.length && raw.charCodeAt(j + 1) === 0x0a) {
              j += 2;
            } else if (ws === 0x20 || ws === 0x09 || ws === 0x0a || ws === 0x0d || ws === 0x0c) {
              j += 1;
            }
          }
          i = j;
          continue;
        }
        if (next === 0x0d && i + 2 < raw.length && raw.charCodeAt(i + 2) === 0x0a) {
          i += 3;
          continue;
        }
        if (next === 0x0a || next === 0x0d || next === 0x0c) {
          i += 2;
          continue;
        }
        value += raw[i + 1];
        i += 2;
        continue;
      }
      if (ch === first) {
        closed = true;
        restIdx = i + 1;
        break;
      }
      value += raw[i];
      i++;
    }
    if (!closed) return null;
  } else {
    let i = 0;
    while (i < raw.length && !$.isWS(raw.charCodeAt(i))) i++;
    value = raw.substring(0, i);
    restIdx = i;
  }
  while (restIdx < raw.length && $.isWS(raw.charCodeAt(restIdx))) restIdx++;
  let caseFlag: 'i' | undefined;
  if (restIdx < raw.length) {
    if (restIdx !== raw.length - 1) return null;
    const flag = raw.charCodeAt(restIdx);
    if (flag === $.LOWER_I || flag === $.UPPER_I) {
      caseFlag = 'i';
    } else if (flag !== $.LOWER_S && flag !== $.UPPER_S) {
      return null;
    }
  }
  const out: ConditionalAttr = { name, value };
  if (operator !== '=') out.operator = operator;
  if (caseFlag !== undefined) out.caseFlag = caseFlag;
  return out;
}

function isAttrName(name: string): boolean {
  if (name.length === 0) return false;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    if (!$.isIdentChar(c) && c !== $.COLON) return false;
  }
  return true;
}

const HAS_SUPPORTED_PSEUDOS: ReadonlySet<PseudoState> = new Set([
  'checked',
  'disabled',
  'empty',
  'enabled',
  'indeterminate',
  'placeholderShown',
  'readOnly',
  'readWrite',
  'unchecked',
]);

const CONTAINER_KEYWORDS = new Set(['and', 'none', 'not', 'or']);

function extractContainerName(prelude: string): string | undefined {
  const trimmed = prelude.trim();
  if (trimmed.length === 0) return undefined;
  const firstChar = trimmed.charCodeAt(0);
  if (firstChar === $.OPEN_PAREN) return undefined;
  let i = 0;
  while (i < trimmed.length) {
    const c = trimmed.charCodeAt(i);
    if ($.isWS(c) || c === $.OPEN_PAREN) break;
    i++;
  }
  if (i === 0 || trimmed.charCodeAt(i) === $.OPEN_PAREN) return undefined;
  const name = trimmed.substring(0, i);
  if (CONTAINER_KEYWORDS.has(name.toLowerCase())) return undefined;
  return name;
}
