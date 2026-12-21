import { SC_ATTR, SPLITTER } from '../constants';
import { alignContentFor } from '../utils/bridgeRewrites';
import * as $ from '../utils/charCodes';
import type { DeclTransform, SelectorTransform } from '../utils/compiler';
import { EMPTY_ARRAY } from '../utils/empties';
import { CAN_HOLD_REFERENCE, hasReferenceMarker } from '../utils/serverReference';
import { warnOnce } from '../utils/warnOnce';
import { isKeyframesName } from './atRuleNames';
import {
  type BlockVisitor,
  enterBlock,
  isCustomProperty,
  makeCtx,
  MAX_DEPTH,
  NEEDS_FIELD_SCAN,
  normalize,
  PSEUDO_ELEMENT,
  readBlock,
  type ScanContext,
  scanQPB,
  skipNested,
  SLOT_RE,
  spliceSentinels,
  splitTopLevelCommas,
  staysOneField,
  STOP_COLON,
  STOP_COMBINATOR,
  STOP_COMMA,
  STOP_LBRACE,
  STOP_RBRACE,
  STOP_RPAREN,
  STOP_SEMI,
  STOP_WS,
  trimRange,
  wholeStatements,
} from './scan';
import { type FastPathFragment, type Source, stringifyEmbeddedFragment } from './source';

const MAX_COMPOSED_SIZE = 1 << 22;
let composedSize = 0;

const LOWER_C = 99;
const LOWER_V = 118;

const GROUP_MARKER = SC_ATTR + '.g';
const SCOPE_REF = ':where(:scope)';
const SEPARATOR = SPLITTER.trim();

const EMPTY_FILLED: ReadonlyArray<string> = EMPTY_ARRAY;

export interface EmitOptions {
  /**
   * When provided alongside a `selfRefSelector`, selectors that contain
   * `selfRefSelector` in a self-reference position (e.g., `X + X`, `X > X`)
   * have that token rewritten to `.${componentId}` so the combinator refers
   * to the STATIC component class rather than the current render's hashed
   * class. Also the fallback for `ids`.
   */
  componentId?: string | undefined;
  /**
   * Declaration transform. Invoked on every emitted `prop: value` pair,
   * including declarations inside @keyframes and decl-body at-rules
   * (@font-face, @property, etc). Return `{prop, value}` to rewrite, an
   * array to expand one authored declaration into several, or undefined
   * to pass through. Used by first-party plugins like RTL and prefix.
   */
  decl?: DeclTransform | undefined;
  /**
   * Space-joined ids of the extension chain, base first and `componentId` last. Names the
   * automatic `container-name` and `view-transition-class`; defaults to `componentId`.
   * @internal
   */
  ids?: string | undefined;
  /**
   * Final-stage selector transform, run after self-reference resolution.
   * Return a string to replace the selector, or an array to emit one rule
   * per selector. Short name keeps bundle size down; object keys aren't
   * mangled by minifiers. A namespace is the first transform of the chain
   * (`createNamespaceTransform`).
   */
  rw?: SelectorTransform | undefined;
  /** @internal */
  selfRefSelector?: string | undefined;
}

const enum AutoProp {
  ContainerName = 0,
  ContainerType = 1,
  ViewTransitionClass = 2,
  ViewTransitionName = 3,
  Container = 4,
}

const AUTO_PROPS =
  'container-name container-type view-transition-class view-transition-name container'.split(' ');

const DECL_AT_RULES =
  /^(?:font-(?:face|(?:feature|palette)-values)|page|property|c(?:ounter-style|olor-profile)|viewport|position-try|view-transition)$/i;

const enum ScanState {
  Off,
  Other,
  Own,
}

const enum WalkState {
  Off,
  On,
  Root,
}

const enum EmitMode {
  Normal = 0,
  DeclBody = 1,
  Keyframes = 2,
  KeyframesFrame = 3,
}

interface EmitFrame {
  emBody: string;
  emDropBodiless: boolean;
  emInScope: boolean;
  emMode: EmitMode;
  emOther: string[] | null;
  emPending: number[] | null;
  emSelector: string;
  emWalk: WalkState;
}

function makeFrame(
  emSelector = '',
  emMode = EmitMode.Normal,
  emWalk = WalkState.Off,
  emInScope = false
): EmitFrame {
  return {
    emBody: '',
    emDropBodiless: false,
    emInScope,
    emMode,
    emOther: null,
    emPending: null,
    emSelector,
    emWalk,
  };
}

let autoIds = '';
let foundNames = 0;
let activeOptions: EmitOptions | undefined;
let activeDeclTransform: DeclTransform | undefined;
let activeCheckRef = false;
let curFilled: ReadonlyArray<string> = EMPTY_FILLED;
let curFragments: ReadonlyArray<FastPathFragment | null> | null = null;
let curCompanions = '';
let hasFrameDecl = false;
let f: EmitFrame = makeFrame();

const scanStack: Array<string[] | null> = [];

const holdsNothing = (text: string): boolean => text === '' || text === '0' || text === 'NaN';

const splitSelectors = (raw: string): string[] =>
  raw.indexOf(',') === -1 ? (raw ? [raw] : []) : splitTopLevelCommas(raw, true);

const RESET_AUTO_RE = /^(normal|none)(?:[ \t\n\r\f]*![ \t\n\r\f]*important)?$/i;
const SCOPE_PSEUDO = /:scope(?![\w\\-]|[^\x00-\x7f])/iy;

const isSafeField = (text: string, stop = 0): boolean =>
  ((!stop || text.indexOf(',') === -1) && !NEEDS_FIELD_SCAN.test(text)) ||
  staysOneField(text, stop);

function hasScopeAnchor(s: string): boolean {
  let quote = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === $.BACKSLASH) i++;
    else if (quote) {
      if (c === quote) quote = 0;
    } else if (c === $.DOUBLE_QUOTE || c === $.SINGLE_QUOTE) quote = c;
    else if (c === $.AMPERSAND) return true;
    else if (c === $.COLON && s.charCodeAt(i - 1) !== $.COLON) {
      SCOPE_PSEUDO.lastIndex = i;
      if (SCOPE_PSEUDO.test(s)) return true;
    }
  }
  return false;
}

const splice = (s: string, slotCount: number): string | null =>
  slotCount ? spliceSentinels(s, curFilled, slotCount) : null;

const atHeader = (name: string, prelude: string): string =>
  '@' + name + (prelude ? ' ' + prelude : '');

function joinParts(parts: string[], slotCount: number): string {
  return parts.map(part => splice(part, slotCount) ?? part).join(',');
}

function pushOther(rule: string): void {
  if (rule) (f.emOther || (f.emOther = [])).push(rule);
}

function atRuleEnds(value: string, after: string): boolean {
  return /^@\S+\s+\S/.test(value) && !/^\s*(?:,|$)|^[\w\s-]*\(/.test(after);
}

function formatDecl(prop: string, value: string): string {
  const t = activeDeclTransform?.(prop, value);
  if (!t) return prop + ':' + value + ';';

  const list = Array.isArray(t) ? t : [t];
  let out = '';
  for (const d of list) {
    const pair = d.prop + ':' + d.value;
    if (
      scanQPB(
        pair,
        0,
        pair.length,
        isCustomProperty(d.prop) ? STOP_SEMI | STOP_RBRACE : STOP_LBRACE | STOP_RBRACE
      ) !== pair.length
    ) {
      if (__DEV__) {
        const text = list
          .map(x => x.prop + ':' + x.value)
          .join(';')
          .slice(0, 80);
        warnOnce(
          'plugin-declaration-not-whole',
          `A plugin rewrote "${prop}" to "${text}", which holds a brace or a comment, or leaves a string, paren, or bracket open, so the declaration was dropped. Have the plugin return a complete value.`,
          text
        );
      }
      return '';
    }
    out += pair + ';';
  }
  return out;
}

function scanState(): ScanState {
  let state = ScanState.Own;
  for (const selectors of scanStack) {
    if (!selectors?.length) {
      state = ScanState.Other;
      continue;
    }
    for (const s of selectors) {
      if (
        s.charCodeAt(0) !== $.AMPERSAND ||
        scanQPB(s, 1, s.length, STOP_WS | STOP_COMBINATOR) !== s.length
      ) {
        return ScanState.Off;
      }
      if (!/^&+$/.test(s)) state = ScanState.Other;
    }
  }
  return state;
}

function onElement(): boolean {
  if (!scanState()) return false;

  for (let i = 0; i < scanStack.length; i++) {
    const selectors = scanStack[i];
    if (selectors && selectors.some(holdsPseudoElement)) return false;
  }
  return true;
}

function holdsPseudoElement(selector: string): boolean {
  const len = selector.length;
  for (
    let from = 0, stop: number;
    (stop = scanQPB(selector, from, len, STOP_COLON)) < len;
    from = stop + 1
  ) {
    PSEUDO_ELEMENT.lastIndex = stop;
    if (PSEUDO_ELEMENT.test(selector)) return true;
  }
  return false;
}

const TOKEN_DOT = /("[^"]*"|'[^']*')|(^|[\s,(/])\./g;

function stripTokenDots(value: string): string {
  return value.replace(TOKEN_DOT, (_match, quoted, lead) => quoted || lead);
}

function wholeRule(head: string, block: string, unread = block): string {
  if (
    isSafeField(head) &&
    head.indexOf(SEPARATOR) === -1 &&
    unread.indexOf(SEPARATOR) === -1 &&
    !head.trimStart().startsWith(GROUP_MARKER)
  ) {
    return head + block;
  }

  if (__DEV__) {
    const text = head.slice(0, 80);
    warnOnce(
      'rule-not-whole',
      `The rule "${text}" holds an unmatched brace, leaves a comment, string, paren, or bracket open, or holds text reserved for server rendering, so it was dropped. Check the interpolated values and plugins that write it.`,
      text
    );
  }
  return '';
}

function exceededSize(parent: string): boolean {
  if (composedSize <= MAX_COMPOSED_SIZE) return false;
  if (__DEV__) {
    warnOnce(
      'selector-too-large',
      `A nested selector under "${parent.slice(0, 80)}" composes past the size limit, so the rule was dropped. Nest fewer selector lists or fewer \`&\` references.`
    );
  }
  return true;
}

function resolveSingle(selector: string, rawParent: string): string {
  const parent = trimRange(rawParent);
  let expanded = '';
  let from = 0;
  if (selector.indexOf('&') !== -1) {
    let quote = 0;
    for (let i = 0; i < selector.length; i++) {
      const c = selector.charCodeAt(i);
      if (c === $.BACKSLASH) i++;
      else if (quote) {
        if (c === quote) quote = 0;
      } else if (c === $.DOUBLE_QUOTE || c === $.SINGLE_QUOTE) quote = c;
      else if (c === $.AMPERSAND) {
        if ((composedSize += parent.length) > MAX_COMPOSED_SIZE) return '';
        expanded += selector.substring(from, i) + parent;
        from = i + 1;
      }
    }
  }
  composedSize += selector.length;
  if (from) return expanded + selector.substring(from);
  composedSize += parent.length;
  return parent ? parent + ' ' + selector : selector;
}

function resolveRuleSelectors(selectors: string[], parent: string): string | null {
  if (exceededSize(parent)) return null;

  if (!selectors.length) {
    composedSize += parent.length;
    return parent;
  }

  let out: string;
  if (selectors.length === 1 && parent.indexOf(',') === -1) {
    out = resolveSingle(selectors[0], parent);
  } else {
    const parents = parent ? splitTopLevelCommas(parent) : [parent];
    const resolved: string[] = [];
    for (const c of selectors) {
      for (const p of parents) {
        if (composedSize > MAX_COMPOSED_SIZE) break;
        resolved.push(resolveSingle(c, p));
      }
    }
    out = resolved.join(',');
  }
  return exceededSize(parent) ? null : applySelfRef(out);
}

function applySelfRef(compiledSelector: string): string {
  const selfRef = activeOptions?.selfRefSelector;
  const compId = activeOptions?.componentId;
  if (
    !selfRef ||
    !compId ||
    !compiledSelector.startsWith(selfRef) ||
    !compiledSelector.endsWith(selfRef)
  ) {
    return compiledSelector;
  }

  const parts = compiledSelector.split(selfRef);
  if (!parts.join('')) return compiledSelector;

  const replacement = '.' + compId;
  let out = '';
  for (let i = 1; i < parts.length; i++) {
    out += ($.isIdentChar(parts[i].charCodeAt(0)) ? selfRef : replacement) + parts[i];
  }
  return out;
}

function filterRefSelectors(selectors: string[]): string[] {
  return CAN_HOLD_REFERENCE && activeCheckRef
    ? selectors.filter(s => !hasReferenceMarker(s))
    : selectors;
}

function holdsMarker(
  filled: ReadonlyArray<string>,
  fragments: ReadonlyArray<FastPathFragment | null> | null | undefined
): boolean {
  for (let i = 0; i < filled.length; i++) {
    const fragment = fragments?.[i];
    if (
      fragment ? holdsMarker(fragment.filled, fragment.fragments) : hasReferenceMarker(filled[i])
    ) {
      return true;
    }
  }
  return false;
}

function flushFrame(frame: EmitFrame): string[] {
  let body = frame.emBody;
  const other = frame.emOther;

  if (frame.emWalk === WalkState.Root && foundNames) {
    const names = stripTokenDots(autoIds);
    if (
      (foundNames & ((1 << AutoProp.ContainerName) | (1 << AutoProp.ContainerType))) ===
      1 << AutoProp.ContainerType
    ) {
      body += formatDecl(AUTO_PROPS[AutoProp.ContainerName], names);
    }
    if (
      (foundNames & ((1 << AutoProp.ViewTransitionClass) | (1 << AutoProp.ViewTransitionName))) ===
      1 << AutoProp.ViewTransitionName
    ) {
      body += formatDecl(AUTO_PROPS[AutoProp.ViewTransitionClass], names);
    }
  }

  const declSelector = frame.emSelector || (frame.emInScope ? SCOPE_REF : '');
  if (!(body && declSelector)) return other || [];

  const result: string[] = [];
  const block = '{' + body + '}';
  const rw = activeOptions?.rw;
  const rewritten = rw ? rw(declSelector) : declSelector;
  const heads = typeof rewritten === 'string' ? [rewritten] : rewritten;
  let written = 0;
  for (const head of heads) {
    written += head.length;
    const rule = wholeRule(head, block);
    if (rule) result.push(rule);
  }
  composedSize += Math.max(written - declSelector.length, 0);
  return other ? result.concat(other) : result;
}

function flushPending(depth: number, count?: number): void {
  const pending = f.emPending;
  if (!pending) return;
  f.emPending = null;
  const end = count ?? pending.length;
  for (let k = 0; k < end; k++) emitSlot(pending[k], depth);
}

function runChild(
  ctx: ScanContext,
  emMode: EmitMode,
  emSelector = '',
  emWalk = WalkState.Off,
  emInScope = false
): EmitFrame {
  const prev = f;
  let prevCompanions = '';
  const child = (f = makeFrame(emSelector, emMode, emWalk, emInScope));
  if (emMode === EmitMode.Normal) {
    if (__NATIVE_WEB__) {
      prevCompanions = curCompanions;
      curCompanions = '';
    }
  }

  enterBlock(ctx, webVisitor);
  flushPending(ctx.depth + 2);
  if (emMode === EmitMode.Normal) {
    if (__NATIVE_WEB__) {
      if (curCompanions) child.emBody = curCompanions + child.emBody;
      curCompanions = prevCompanions;
    }
  }
  f = prev;
  return child;
}

function scanIntoCurrentBucket(
  ctx: ScanContext,
  filled: ReadonlyArray<string>,
  fragments: ReadonlyArray<FastPathFragment | null> | null,
  dropBodiless: boolean
): void {
  const prevFilled = curFilled;
  const prevFragments = curFragments;
  const prevDropBodiless = f.emDropBodiless;
  const prevPending = f.emPending;

  curFilled = filled;
  curFragments = fragments;
  f.emDropBodiless = dropBodiless;
  f.emPending = null;

  readBlock(ctx, webVisitor);
  flushPending(ctx.depth + 1);

  curFilled = prevFilled;
  curFragments = prevFragments;
  f.emDropBodiless = prevDropBodiless;
  f.emPending = prevPending;
}

function scanValue(value: string, depth: number, dropBodiless = false): void {
  if (!value || depth > MAX_DEPTH) return;
  const clean = wholeStatements(value);
  if (clean) scanIntoCurrentBucket(makeCtx(clean, 0, depth), EMPTY_FILLED, null, dropBodiless);
}

function emitSlot(index: number, depth: number): void {
  const frag = curFragments?.[index];
  if (frag) {
    if (depth <= MAX_DEPTH && frag.source._css) {
      scanIntoCurrentBucket(
        makeCtx(frag.source._css, frag.source.interpolations.length, depth),
        frag.filled,
        frag.fragments,
        false
      );
    }
  } else {
    scanValue(curFilled[index], depth);
  }
}

function emitDecl(prop: string, rawVal: string): void {
  if (
    CAN_HOLD_REFERENCE &&
    activeCheckRef &&
    (hasReferenceMarker(prop) || hasReferenceMarker(rawVal))
  ) {
    return;
  }

  const mode = f.emMode;
  if (mode === EmitMode.Keyframes) return;

  let value = rawVal;
  if (mode === EmitMode.Normal) {
    const lower = prop.charCodeAt(0) | $.UPPER_TO_LOWER;
    const idx =
      prop.length >= 9 && (lower === LOWER_C || lower === LOWER_V)
        ? AUTO_PROPS.indexOf(prop.toLowerCase())
        : -1;
    if (idx !== -1) {
      const resetMatch = idx & 1 ? RESET_AUTO_RE.exec(value) : null;
      if (
        f.emWalk &&
        idx < AutoProp.Container &&
        !(resetMatch && resetMatch[1].length === (idx === AutoProp.ContainerType ? 6 : 4))
      ) {
        const bit = 1 << idx;
        if (!(foundNames & bit)) {
          const state = scanState();
          if (state && (idx === AutoProp.ViewTransitionName || state === ScanState.Own)) {
            foundNames |= bit;
          }
        }
      }
      if (!(idx & 1)) value = stripTokenDots(value);
    }
  } else if (mode === EmitMode.KeyframesFrame) {
    hasFrameDecl = true;
  }

  const authored = formatDecl(prop, value);
  f.emBody += authored;

  if (mode === EmitMode.Normal && f.emWalk) {
    if (
      __NATIVE_WEB__ &&
      authored &&
      prop.length === 14 &&
      (prop.charCodeAt(0) | $.UPPER_TO_LOWER) === LOWER_V
    ) {
      const alignContent = alignContentFor(prop, rawVal);
      if (alignContent && onElement()) {
        curCompanions += formatDecl('align-content', alignContent);
      }
    }
  }
}

function emitRuleBody(selectors: string[], ctx: ScanContext): void {
  if (CAN_HOLD_REFERENCE && activeCheckRef && selectors.length) {
    selectors = filterRefSelectors(selectors);
    if (!selectors.length) {
      skipNested(ctx);
      return;
    }
  }

  const mode = f.emMode;
  if (mode === EmitMode.Keyframes) {
    hasFrameDecl = false;
    const body = runChild(ctx, EmitMode.KeyframesFrame).emBody;
    if (hasFrameDecl) f.emBody += selectors.join(',') + '{' + body + '}';
    return;
  }

  if (mode !== EmitMode.Normal) {
    skipNested(ctx);
    return;
  }

  let resolved: string | null;
  if (f.emInScope) {
    const list = selectors.length ? selectors : [SCOPE_REF];
    const hasRw = Boolean(activeOptions?.rw);
    let out = '';
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      const item = hasRw && ('>+~'.includes(s[0]) || !hasScopeAnchor(s)) ? '& ' + s : s;
      if ((composedSize += item.length) > MAX_COMPOSED_SIZE) break;
      out += (i ? ',' : '') + item;
    }
    resolved = exceededSize(SCOPE_REF) ? null : out;
  } else {
    resolved = resolveRuleSelectors(selectors, f.emSelector);
  }
  if (resolved === null) {
    skipNested(ctx);
    return;
  }

  const childWalk = f.emWalk ? WalkState.On : WalkState.Off;
  if (childWalk) scanStack.push(selectors);
  const child = runChild(ctx, EmitMode.Normal, resolved, childWalk);
  if (childWalk) scanStack.pop();
  const childResults = flushFrame(child);
  if (childResults.length) {
    if (!f.emOther) f.emOther = childResults;
    else for (const r of childResults) f.emOther.push(r);
  }
}

function emitAtRuleBody(name: string, prelude: string, hasBody: boolean, ctx: ScanContext): void {
  const lowerName = name.toLowerCase();
  const isKf = isKeyframesName(lowerName);
  if (
    (CAN_HOLD_REFERENCE &&
      activeCheckRef &&
      (hasReferenceMarker(name) || hasReferenceMarker(prelude))) ||
    f.emMode >= EmitMode.Keyframes ||
    (f.emMode === EmitMode.DeclBody
      ? !hasBody || isKf
      : lowerName === 'charset' || (!hasBody && f.emDropBodiless))
  ) {
    if (hasBody) skipNested(ctx);
    return;
  }

  if (f.emMode === EmitMode.DeclBody) {
    const body = runChild(ctx, EmitMode.DeclBody).emBody;
    if (body) f.emBody += wholeRule(atHeader(name, prelude), '{' + body + '}');
    return;
  }

  const isScope = lowerName === 'scope';
  let rawStart = '';
  if (lowerName === AUTO_PROPS[AutoProp.Container] && prelude[0] === '.') {
    prelude = prelude.slice(1);
  } else if (isScope && prelude[0] === '(') {
    const close = scanQPB(prelude, 1, prelude.length, STOP_RPAREN);
    if (close < prelude.length) {
      rawStart = trimRange(prelude, 1, close);
      const parent = rawStart && trimRange(f.emSelector);
      let start = rawStart;
      if (parent) {
        const ancestor =
          scanQPB(parent, 0, parent.length, STOP_COMMA) < parent.length
            ? ':is(' + parent + ')'
            : parent;
        start = splitTopLevelCommas(rawStart, true)
          .map(s =>
            composedSize > MAX_COMPOSED_SIZE ? '' : applySelfRef(resolveSingle(s, ancestor))
          )
          .join(',');
      }
      if (exceededSize(parent || SCOPE_REF)) {
        if (hasBody) skipNested(ctx);
        return;
      }
      prelude = '(' + start + ')' + prelude.slice(close + 1);
    }
  }

  const header = atHeader(name, prelude);
  if (!hasBody) {
    pushOther(wholeRule(header, ';'));
    return;
  }

  if (isKf || DECL_AT_RULES.test(lowerName)) {
    const body = runChild(ctx, isKf ? EmitMode.Keyframes : EmitMode.DeclBody).emBody;
    if (isKf || body) pushOther(wholeRule(header, '{' + body + '}'));
    return;
  }

  const bodySelector = isScope ? '' : f.emSelector;
  const bodyScope = isScope || (f.emInScope && !f.emSelector);
  const bodyWalk = f.emWalk && (!isScope || rawStart === '&') ? WalkState.On : WalkState.Off;
  composedSize += bodySelector ? bodySelector.length : bodyScope ? SCOPE_REF.length : 0;
  if (exceededSize(bodySelector || SCOPE_REF)) {
    skipNested(ctx);
    return;
  }

  if (bodyWalk) scanStack.push(null);
  const child = runChild(ctx, EmitMode.Normal, bodySelector, bodyWalk, bodyScope);
  if (bodyWalk) scanStack.pop();

  const childStrings = flushFrame(child);
  if (childStrings.length || (lowerName === 'layer' && prelude)) {
    pushOther(wholeRule(header, '{' + childStrings.join('') + '}', ''));
  }
}

function emitHead(head: string, ctx: ScanContext): void {
  const probe = normalize(head + '{}');
  if (staysOneField(normalize(head))) {
    let matched = false;
    readBlock(makeCtx(probe), {
      onAtRule(ns, ne, ps, pe, hb, pc) {
        if (!hb) return;
        pc.i = probe.length;
        matched = true;
        emitAtRuleBody(probe.substring(ns, ne), trimRange(probe, ps, pe), true, ctx);
      },
      onDecl() {},
      onRule(ss, se, pc) {
        pc.i = probe.length;
        const selectors = splitSelectors(trimRange(probe, ss, se));
        if (selectors.length) {
          matched = true;
          emitRuleBody(selectors, ctx);
        }
      },
    });
    if (matched) return;
  }

  skipNested(ctx);
  if (__DEV__) {
    const shown = head.slice(0, 80);
    warnOnce(
      'value-ended-head',
      `An interpolated value leaves "${shown}" with no selector or condition for the block after it, so that block was dropped. Write the selector or condition whole, with no \`;\`, before the \`{\`.`,
      shown
    );
  }
  scanValue(head + '{}', ctx.depth + 1, true);
}

const webVisitor: BlockVisitor = {
  onAtRule(ns, ne, ps, pe, hasBody, c) {
    flushPending(c.depth + 1);
    const rawName = c.css.substring(ns, ne);
    const rawPrelude = trimRange(c.css, ps, pe);
    const sn = splice(rawName, c.slotCount);
    const sp = splice(rawPrelude, c.slotCount);
    const name = sn ?? rawName;
    const prelude = sp ?? rawPrelude;
    if (sn !== null || (sp !== null && !isSafeField(prelude))) {
      const head = '@' + name + ' ' + prelude;
      if (hasBody) emitHead(head, c);
      else scanValue(head + ';', c.depth + 1);
      return;
    }
    emitAtRuleBody(name, prelude, hasBody, c);
  },
  onDecl(ps, pe, vs, ve, c) {
    if (f.emPending) flushPending(c.depth + 1);
    let prop = trimRange(c.css, ps, pe);
    if (!prop) return;
    let val = trimRange(c.css, vs, ve);
    if (c.slotCount > 0) {
      const sp = splice(prop, c.slotCount);
      const sv = splice(val, c.slotCount);
      if (sp !== null || sv !== null) {
        const p = sp ?? prop;
        const v = sv ?? val;
        if ((sp !== null && !isSafeField(p)) || (sv !== null && !isSafeField(v))) {
          scanValue(p + ':' + v, c.depth + 1);
          return;
        }
        if (sp !== null && !(prop = trimRange(p))) return;
        if (sv !== null) val = trimRange(v);
      }
    }
    if (val || isCustomProperty(prop)) emitDecl(prop, val);
  },
  onRule(ss, se, c) {
    const rawSelector = trimRange(c.css, ss, se);
    const parts = splitSelectors(rawSelector);
    const pending = f.emPending;
    if (pending) {
      let head = '';
      let headStart = 0;
      for (let k = 0; k < pending.length; k++) {
        const idx = pending[k];
        const frag = curFragments?.[idx];
        const text = trimRange(frag ? stringifyEmbeddedFragment(frag) : curFilled[idx]);
        if (holdsNothing(text)) continue;
        const named = /^[\w-]+\s*:(\s?)/.exec(text);
        if (
          !staysOneField(text) ||
          normalize(text) !== text ||
          (named &&
            (named[1] ||
              k < pending.length - 1 ||
              !rawSelector ||
              !'*.#['.includes(rawSelector[0])))
        ) {
          head = '';
        } else {
          if (!head) headStart = k;
          head += text + ' ';
        }
      }

      if (head) {
        const joined = joinParts(parts, c.slotCount);
        if (!atRuleEnds(head, joined)) {
          flushPending(c.depth + 1, headStart);
          emitHead(head + joined, c);
          return;
        }
      }
      flushPending(c.depth + 1);
    }

    if (!c.slotCount || rawSelector.indexOf('\0') === -1) {
      emitRuleBody(parts, c);
      return;
    }

    const filledSelectors: string[] = [];
    for (const part of parts) {
      const spliced = splice(part, c.slotCount);
      if (spliced === null) {
        filledSelectors.push(part);
        continue;
      }
      const bare = isSafeField(spliced, STOP_COMMA) ? trimRange(spliced) : null;
      if (bare === null || bare[0] === '@') {
        SLOT_RE.lastIndex = 0;
        const m = SLOT_RE.exec(parts[0]);
        const opening = m && +m[1] < c.slotCount ? curFilled[+m[1]] : '';
        const headText = joinParts(parts, c.slotCount);
        const lead =
          /[;}]\s*$/.test(normalize(opening)) || atRuleEnds(opening, headText.slice(opening.length))
            ? opening
            : '';
        if (lead) scanValue(lead, c.depth + 1);
        emitHead(headText.slice(lead.length), c);
        return;
      }
      if (parts.length === 1 || !holdsNothing(bare)) filledSelectors.push(bare);
    }

    if (filledSelectors.length) emitRuleBody(filledSelectors, c);
    else skipNested(c);
  },
  onSlot(index, ended, c) {
    if (ended) {
      flushPending(c.depth + 1);
      emitSlot(index, c.depth + 1);
    } else {
      (f.emPending || (f.emPending = [])).push(index);
    }
  },
};

function initFrame(
  filled: ReadonlyArray<string>,
  fragments: ReadonlyArray<FastPathFragment | null> | null,
  selector: string,
  walk: WalkState,
  options: EmitOptions | undefined,
  checkRef: boolean
): void {
  activeOptions = options;
  activeDeclTransform = options?.decl;
  activeCheckRef = checkRef;
  curFilled = filled;
  curFragments = fragments;
  if (__NATIVE_WEB__) curCompanions = '';
  f = makeFrame(selector, EmitMode.Normal, walk);
}

function runRoot(
  css: string,
  parentSelector: string,
  options: EmitOptions | undefined,
  checkRef: boolean,
  allowAutoWalk = false,
  slotCount = 0,
  filled: ReadonlyArray<string> = EMPTY_FILLED,
  fragments: ReadonlyArray<FastPathFragment | null> | null = null
): string[] {
  const ids = allowAutoWalk && options && (options.ids || options.componentId);
  let walk = WalkState.Off;
  if (ids && parentSelector) {
    walk = WalkState.Root;
    autoIds = ids;
    foundNames = 0;
    scanStack.length = 0;
  }

  initFrame(filled, fragments, parentSelector, walk, options, checkRef);
  readBlock(makeCtx(css, slotCount), webVisitor);
  flushPending(1);
  if (__NATIVE_WEB__ && curCompanions) f.emBody = curCompanions + f.emBody;
  return flushFrame(f);
}

/**
 * Emit minified web CSS rules directly from a {@link Source} and evaluated slot values
 * in a single zero-AST pass.
 */
export function compileWebSource(
  source: Source,
  filled: ReadonlyArray<string>,
  parentSelector: string,
  options?: EmitOptions,
  fragments?: ReadonlyArray<FastPathFragment | null> | null
): string[] {
  composedSize = 0;
  return runRoot(
    source._css,
    parentSelector,
    options,
    CAN_HOLD_REFERENCE && holdsMarker(filled, fragments),
    true,
    source.interpolations.length,
    filled,
    fragments || null
  );
}

/**
 * Emit minified web CSS rules directly from a normalized CSS string.
 * Enables auto-naming when `options.ids || options.componentId` and `parentSelector` are set.
 */
export function emitWebCss(css: string, parentSelector: string, options?: EmitOptions): string[] {
  composedSize = 0;
  return runRoot(css, parentSelector, options, CAN_HOLD_REFERENCE && hasReferenceMarker(css), true);
}

/**
 * String-input web compile path (`Compiler.compile`): normalizes `css`, optionally wraps it
 * in a selector or `@at-rule` prefix without AST allocation, and keeps auto-naming off.
 */
export function compileWebString(
  css: string,
  wrapSelector: string,
  options?: EmitOptions
): string[] {
  const norm = normalize(css);
  const checkRef =
    CAN_HOLD_REFERENCE && (hasReferenceMarker(norm) || hasReferenceMarker(wrapSelector));
  composedSize = 0;

  let resolved = '';
  if (wrapSelector) {
    if (wrapSelector[0] === '@') {
      const space = wrapSelector.indexOf(' ');
      initFrame(EMPTY_FILLED, null, '', WalkState.Off, options, checkRef);
      emitAtRuleBody(
        wrapSelector.substring(1, space === -1 ? wrapSelector.length : space),
        space === -1 ? '' : trimRange(wrapSelector, space + 1),
        true,
        makeCtx(norm, 0, -1)
      );
      return f.emOther || [];
    }
    activeOptions = options;
    activeCheckRef = checkRef;
    const selectors = filterRefSelectors(splitSelectors(trimRange(wrapSelector)));
    const r = selectors.length ? resolveRuleSelectors(selectors, '') : null;
    if (r === null) return [];
    resolved = r;
  }
  return runRoot(norm, resolved, options, checkRef);
}
