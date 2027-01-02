import { HYPHEN, NUL } from '../utils/charCodes';
import {
  type AtRuleNode,
  InterpolationKind,
  type InterpolationNode,
  type Node,
  NodeKind,
  type Root,
  type RuleNode,
  type TemplateValue,
} from './ast';
import {
  type BlockVisitor,
  enterBlock,
  isCustomProperty,
  makeCtx,
  readBlock,
  SENTINEL_RE,
  splitTopLevelCommas,
  trimRange,
} from './scan';
import type { Source } from './source';

export {
  isCustomProperty,
  NEEDS_FIELD_SCAN,
  scanQPB,
  splitTopLevelCommas,
  staysOneField,
  STOP_COLON,
  STOP_COMBINATOR,
  STOP_COMMA,
  STOP_LBRACE,
  STOP_RBRACE,
  STOP_RBRACKET,
  STOP_RPAREN,
  STOP_SEMI,
  STOP_WS,
  trimRange,
} from './scan';

/**
 * Lazily populate and return the AST for a {@link Source}. Used by React Native
 * paths; web paths emit directly from `source._css` and tree-shake this module out.
 */
export function ensureAst(source: Source): Root {
  let ast = source.ast;
  if (ast === undefined) {
    ast =
      source.interpolations.length > 0
        ? parse(source._css, source.kinds as number[])
        : parse(source._css);
    source.ast = ast;
  }
  return ast;
}

/**
 * Parse a CSS string into a parser AST using the shared push-grammar scanner.
 * Comments are expected to be gone already (`normalize` in `scan.ts`).
 */
export function parse(css: string, slotKinds: number[]): Root<string | TemplateValue>;
export function parse(css: string): Root<string>;
export function parse(css: string, slotKinds?: number[]): Root<string | TemplateValue> {
  const kinds = slotKinds || null;
  const slotCount = kinds ? kinds.length : 0;
  let dyns = 0;

  const templateOrString = (s: string): string | TemplateValue => {
    if (slotCount === 0 || s.indexOf('\0') === -1) return s;
    const chunks: string[] = [];
    const slots: number[] = [];
    let last = 0;
    SENTINEL_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SENTINEL_RE.exec(s)) !== null) {
      const slot = +m[1];
      if (slot >= slotCount) continue;
      chunks.push(s.substring(last, m.index));
      slots.push(slot);
      last = m.index + m[0].length;
    }
    if (slots.length === 0) return s;
    chunks.push(s.substring(last));
    dyns++;
    return { chunks, slots };
  };

  const makeVisitor = (out: Node[]): BlockVisitor => ({
    onAtRule(ns, ne, ps, pe, hasBody, c) {
      const dynsBefore = dyns;
      const nameField = templateOrString(c._css.substring(ns, ne));
      const preludeField = templateOrString(trimRange(c._css, ps, pe));
      let children: Node[] | null = null;
      if (hasBody) {
        children = [];
        enterBlock(c, makeVisitor(children));
      }
      const node: AtRuleNode = {
        children,
        kind: NodeKind.AtRule,
        name: nameField,
        prelude: preludeField,
      };
      if (dyns !== dynsBefore) node.dyn = true;
      out.push(node);
    },
    onDecl(ps, pe, vs, ve, c) {
      const prop = trimRange(c._css, ps, pe);
      if (!prop) return;
      const mayBeCustom =
        isCustomProperty(prop) ||
        (slotCount > 0 &&
          (prop.charCodeAt(0) === NUL ||
            (prop.charCodeAt(0) === HYPHEN && prop.indexOf('\0') !== -1)));
      const value = trimRange(c._css, vs, ve);
      if (!value && !mayBeCustom) return;
      const dynsBefore = dyns;
      const propField = templateOrString(prop);
      const valueField = templateOrString(value);
      out.push(
        dyns === dynsBefore
          ? { kind: NodeKind.Decl, prop: propField, value: valueField }
          : { kind: NodeKind.Decl, prop: propField, value: valueField, dyn: true }
      );
    },
    onRule(ss, se, c) {
      const selectorText = trimRange(c._css, ss, se);
      const selectors =
        selectorText.indexOf(',') === -1 ? [selectorText] : splitTopLevelCommas(selectorText, true);
      const dynsBefore = dyns;
      const children: Node[] = [];
      enterBlock(c, makeVisitor(children));
      const fields = slotCount > 0 ? selectors.map(templateOrString) : selectors;
      const rule: RuleNode = { children, kind: NodeKind.Rule, selectors: fields };
      if (dyns !== dynsBefore) rule.dyn = true;
      out.push(rule);
    },
    onSlot(index, ended) {
      if (kinds) kinds[index] |= InterpolationKind.Standalone;
      const node: InterpolationNode = { dyn: true, index, kind: NodeKind.Interpolation };
      if (ended) node.ended = true;
      dyns++;
      out.push(node);
    },
  });

  const root: Node[] = [];
  readBlock(makeCtx(css, slotCount), makeVisitor(root));
  return root;
}
