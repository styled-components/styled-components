import {
  IS_BROWSER,
  SC_ATTR,
  SC_ATTR_ACTIVE,
  SC_ATTR_VERSION,
  SC_VERSION,
  SPLITTER,
} from '../constants';
import { InsertionTarget } from '../types';
import { warnOnce } from '../utils/warnOnce';
import { isCSSStyleSheet } from './dom';
import { makeBrowserGroupedTag } from './GroupedTag';
import { adoptGroupForId, idForGroup } from './GroupIDAllocator';
import { adoptGroup, growUint32, keyFor, keyOf, kindOfId, noteLayers, serverSeqOf } from './Order';
import { Sheet } from './types';

/** Set on a server tag that was adopted but left in the page, so no later pass adopts it again. */
const SC_ATTR_ADOPTED = 'data-sc-adopted';

const SELECTOR = `style[${SC_ATTR}][${SC_ATTR_VERSION}="${SC_VERSION}"]:not([${SC_ATTR}="${SC_ATTR_ACTIVE}"]):not([${SC_ATTR_ADOPTED}])`;
const SERVER_TAG_SELECTOR = `style[${SC_ATTR}]`;

/**
 * A group marker: `data-styled.g<number>[id="<id>"]`, then `.s<seq>` (server groups) and `.f` (a
 * full block), then `{content:"<names>"`. Captures: number, id, seq, full flag, names.
 */
export const MARKER_RE =
  /^data-styled\.g(\d+)\[id="([\w-]+)"\](?:\.s(\d+))?(\.f)?\{content:\s*"([^"]*)/;

/** A shadow root is a document fragment (nodeType 11) with a `host`. */
const isShadowRoot = (node: Node): node is ShadowRoot => 'host' in node && node.nodeType === 11;

/** The document owning `target`, handling a Document passed directly (`ownerDocument === null`). */
export const getTargetDocument = (target?: InsertionTarget | undefined): Document =>
  !target || isCSSStyleSheet(target)
    ? document
    : target.nodeType === 9
      ? (target as unknown as Document)
      : (target.ownerDocument ?? document);

/**
 * The document or shadow root holding `target`'s server-rendered tags. A
 * shadow root is its own root node, so one `getRootNode()` covers both a
 * shadow root target and an element inside one.
 */
export const getRehydrationContainer = (
  target?: InsertionTarget | undefined
): Document | ShadowRoot => {
  if (!target || isCSSStyleSheet(target)) return document;
  const root = target.getRootNode?.() ?? target;
  return root && (isShadowRoot(root) || root.nodeType === 9)
    ? (root as Document | ShadowRoot)
    : getTargetDocument(target);
};

/**
 * The sheet's CSS in position order. A server sheet that has flushed also re-emits, as full blocks,
 * the flushed groups a new rule or edge could put out of order on an element already in the page.
 */
export const outputSheet = (sheet: Sheet) => {
  const tag = sheet.getTag();
  const order = sheet._order;
  const streamFlush = __SERVER__ ? order.streamFlush : undefined;
  const reemit = __SERVER__ ? streamFlush?.reemitFor(tag.groupSizes) : undefined;

  let css = '';
  for (const group of order.posList) {
    const full = __SERVER__ && !!reemit?.has(group);
    if (!full && !tag.groupSizes[group]) continue;

    const id = idForGroup(group);
    const names = id ? sheet.names.get(id) : undefined;
    if (!names?.size) continue;

    const rules =
      (full ? (__SERVER__ && streamFlush?.flushed.get(group)) || '' : '') + tag.getGroup(group);
    if (!rules) continue;

    const seq = serverSeqOf(keyOf(order, group));
    let content = '';
    for (const name of names) {
      if (name) content += name + ',';
    }

    // The marker follows the rules so rehydration can collect them first.
    css += `${rules}${SC_ATTR}.g${group}[id="${id}"]${seq === undefined ? '' : '.s' + seq}${full ? '.f' : ''}{content:"${content}"}${SPLITTER}`;
  }

  return css;
};

const BASE_GROUP_SIZES = 1 << 9;

/**
 * Takes every marker block from one server tag into the sheet. When `allowInPlace` is true and
 * the tag's live `CSSStyleSheet` matches its text 1:1 with unique, non-full groups, promotes the
 * `<style>` element directly as the active browser sheet instead of re-inserting its rules.
 * Returns `true` when the tag was promoted in place (and must stay in the DOM).
 */
const adoptTag = (sheet: Sheet, style: HTMLStyleElement, allowInPlace: boolean): boolean => {
  const late = sheet._order.rehydrated;
  type Block = [
    rules: string[],
    raw: number,
    id: string,
    seq: string | undefined,
    full: boolean,
    names: string,
    markerIdx: number,
  ];

  let cssSheet = allowInPlace ? style.sheet : null;
  let cssRules: CSSRuleList | null = null;
  if (cssSheet) {
    const parent = sheet.options.target || getTargetDocument(sheet.options.target).head;
    try {
      cssRules = style.parentNode === parent ? cssSheet.cssRules : null;
    } catch {
      cssRules = null;
    }
    if (!cssRules) cssSheet = null;
  }

  const blocks: Block[] = [];
  const seenIds = cssSheet ? new Set<string>() : null;
  let rules: string[] = [];
  let total = 0;

  for (const rawPart of (style.textContent ?? '').split(SPLITTER)) {
    const part = rawPart.trim();
    if (!part) continue;

    const marker = part.match(MARKER_RE);
    if (!marker) {
      rules.push(part);
      total++;
      continue;
    }

    const raw = +marker[1];
    if (raw > 0) {
      const id = marker[2];
      const full = marker[4] !== undefined;
      if (seenIds && (full || seenIds.has(id) || sheet.names.has(id))) {
        cssSheet = null;
      } else {
        seenIds?.add(id);
      }
      blocks.push([rules, raw, id, marker[3], full, marker[5], total]);
    } else {
      cssSheet = null;
    }
    rules = [];
    total++;
  }

  let sizes: Uint32Array | undefined;
  if (
    cssSheet &&
    cssRules &&
    !rules.length &&
    blocks.length &&
    cssRules.length === total &&
    blocks.every(b => (cssRules[b[6]] as CSSStyleRule).selectorText?.startsWith(SC_ATTR + '.g'))
  ) {
    for (let i = blocks.length - 1; i >= 0; i--) cssSheet.deleteRule(blocks[i][6]);
    style.setAttribute(SC_ATTR, SC_ATTR_ACTIVE);
    sizes = new Uint32Array(BASE_GROUP_SIZES);
  }

  for (let i = 0; i < blocks.length; i++) {
    const [blockRules, raw, id, seq, full, names] = blocks[i];
    const kind = kindOfId(id);
    const group = adoptGroupForId(id, raw);
    const s = +(seq ?? '');
    const key = keyFor(
      kind,
      raw >>> 0 === raw ? raw : group,
      seq ? { seq: s >>> 0 === s ? s : group, server: true } : undefined
    );

    adoptGroup(sheet._order, group, key, kind, full, late);

    // looks like: data-styled.g11[id="idA"]{content:"nameA,"}
    // 0: no names listed, 1: all listed names already known, 2: at least one new name registered.
    let state = 0;
    for (const name of names.split(',')) {
      if (!name) continue;
      if (sheet.hasNameForId(id, name)) {
        state ||= 1;
      } else {
        state = 2;
        sheet.registerName(id, name);
      }
    }

    // A block lists names, not which rule came from which, so one new name inserts the whole block.
    if (sizes || state !== 1) {
      if (__DEV__) {
        for (let j = 0; j < blockRules.length; j++) {
          if (blockRules[j].charCodeAt(0) === 64) noteLayers(sheet._order, group, blockRules[j]);
        }
      }
      if (sizes) {
        if (group >= sizes.length) sizes = growUint32(sizes, group);
        sizes[group] = blockRules.length;
      } else {
        sheet.getTag().insertRules(group, blockRules);
      }
    }
  }

  if (sizes) {
    sheet.tag = makeBrowserGroupedTag(sheet.options, sheet._order, style, sizes);
    return true;
  }
  return false;
};

/**
 * A `<style>` that opts into React's `precedence` hoisting reaches the DOM
 * under React's own attributes, without the ones {@link SELECTOR} keys on, so
 * the rules it carries can never be adopted and get injected a second time on
 * the client. The group markers survive inside the CSS text, which is what
 * distinguishes our stripped styles from another library's hoisted ones.
 */
const warnOnUnadoptableStyles = (container: Document | ShadowRoot) => {
  const nodes = container.querySelectorAll<HTMLStyleElement>('style[data-precedence]');

  for (let i = 0, l = nodes.length; i < l; i++) {
    if ((nodes[i].textContent ?? '').indexOf(SC_ATTR + '.g') > -1) {
      warnOnce(
        'rehydration-precedence-style',
        'server-rendered styles were found in a <style> tag with a `precedence` prop, so every rule is injected again on the client. Render the tag from `ServerStyleSheet#getStyleElement()` with no `precedence` or `href` prop.'
      );
      return;
    }
  }
};

/**
 * {@link SELECTOR} only matches the running version, so a server-rendered tag
 * from another version is skipped without a trace and its class names go stale.
 * Browser-created "active" tags carry a version stamp too; a second client copy
 * at another version is the base.ts multiple-instances warning's case, not this one.
 */
const warnOnVersionMismatch = (container: Document | ShadowRoot) => {
  const tags = container.querySelectorAll(`style[${SC_ATTR}]`);

  for (let i = 0, l = tags.length; i < l; i++) {
    if (tags[i].getAttribute(SC_ATTR) === SC_ATTR_ACTIVE) continue;

    const serverVersion = tags[i].getAttribute(SC_ATTR_VERSION);

    if (serverVersion !== null && serverVersion !== SC_VERSION) {
      warnOnce(
        'rehydration-version-mismatch',
        `found server-rendered styles from styled-components ${serverVersion}, but this copy is ${SC_VERSION}. If both come from the same app, class names will not match and hydration will fail: make sure the server and the browser load the same version (run \`npm ls styled-components\` to find duplicates). Pages that intentionally host separate apps on different versions can ignore this.`
      );
      return;
    }
  }
};

/** True when the page holds a server tag `sheet` has not adopted yet (adoption happens on its next write). */
export const hasUnadoptedServerTags = (sheet: Sheet): boolean =>
  IS_BROWSER &&
  !isCSSStyleSheet(sheet.options.target) &&
  getRehydrationContainer(sheet.options.target).querySelector(SELECTOR) !== null;

/**
 * Adopts every server tag not yet adopted, in document order. The first pass appends each group; a
 * later pass (late adoption) places a global or keyframes group by key and appends a component.
 */
export const adoptServerTags = (sheet: Sheet) => {
  const nodes = getRehydrationContainer(sheet.options.target).querySelectorAll<HTMLStyleElement>(
    SELECTOR
  );
  let canPromoteFirst =
    !sheet._order.rehydrated &&
    !sheet.tag &&
    !sheet.options.isServer &&
    !sheet._order.posList.length;
  if (canPromoteFirst) {
    for (let k = 1; k < nodes.length; k++) {
      if (nodes[k - 1].nextElementSibling !== nodes[k]) {
        canPromoteFirst = false;
        break;
      }
    }
  }

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (adoptTag(sheet, node, i === 0 && canPromoteFirst)) {
      continue;
    }

    // Removing a tag that precedes a page element breaks hydration, so only remove when in head,
    // a shadow root, or followed solely by server tags to the end of its parent.
    const parent = node.parentNode;
    let next =
      !parent || parent === node.ownerDocument?.head || isShadowRoot(parent)
        ? null
        : node.nextElementSibling;
    while (next?.matches(SERVER_TAG_SELECTOR)) next = next.nextElementSibling;

    if (!next) {
      node.remove();
    } else {
      // The sheet holds these rules now; a live copy later in the page would outrank the sheet's later rules.
      node.textContent = '';
      node.setAttribute(SC_ATTR_ADOPTED, '');
    }
  }

  sheet._order.rehydrated = true;
};

export const rehydrateSheet = (sheet: Sheet) => {
  if (isCSSStyleSheet(sheet.options.target)) return;

  const firstPass = !sheet._order.rehydrated;

  if (__DEV__) {
    const container = getRehydrationContainer(sheet.options.target);
    warnOnVersionMismatch(container);
    adoptServerTags(sheet);
    warnOnUnadoptableStyles(container);
  } else {
    adoptServerTags(sheet);
  }

  // Tags that stream in after the bundle runs are adopted when the sheet is next written,
  // and once more when parsing ends.
  if (firstPass && !sheet.options.isServer) {
    const doc = getTargetDocument(sheet.options.target);
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', () => adoptServerTags(sheet), { once: true });
    }
  }
};
