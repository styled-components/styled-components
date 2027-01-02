import {
  IS_BROWSER,
  SC_ATTR,
  SC_ATTR_ACTIVE,
  SC_ATTR_VERSION,
  SC_VERSION,
  SPLITTER,
} from '../constants';
import { InsertionTarget } from '../types';
import { AT } from '../utils/charCodes';
import { warnOnce } from '../utils/warnOnce';
import { isCSSStyleSheet } from './dom';
import { getGroup, makeBrowserGroupedTag } from './GroupedTag';
import { adoptGroupForId, idForGroup } from './GroupIDAllocator';
import { adoptGroup, keyFor, keyOf, kindOfId, noteLayers, serverSeqOf } from './Order';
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
  !target || isCSSStyleSheet(target) ? document : ((target.ownerDocument || target) as Document);

export const getRehydrationContainer = (
  target?: InsertionTarget | undefined
): Document | ShadowRoot => {
  if (!target || isCSSStyleSheet(target)) return document;
  const root = target.getRootNode?.() ?? target;
  return isShadowRoot(root) || root.nodeType === 9
    ? (root as Document | ShadowRoot)
    : ((target.ownerDocument || document) as Document);
};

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
      (full ? (__SERVER__ && streamFlush?.flushed.get(group)) || '' : '') + getGroup(tag, group);
    if (!rules) continue;
    const seq = serverSeqOf(keyOf(order, group));
    let content = '';
    for (const name of names) if (name) content += name + ',';
    css += `${rules}${SC_ATTR}.g${group}[id="${id}"]${seq === undefined ? '' : '.s' + seq}${full ? '.f' : ''}{content:"${content}"}${SPLITTER}`;
  }
  return css;
};

const adoptTag = (sheet: Sheet, style: HTMLStyleElement, allowInPlace: boolean): boolean => {
  const { _order: order, names: sheetNames, options } = sheet;
  const late = order.rehydrated;
  let cssSheet = allowInPlace ? style.sheet : null;
  let cssRules: CSSRuleList | null = null;
  if (cssSheet) {
    try {
      cssRules =
        style.parentNode === (options.target || getTargetDocument(options.target).head)
          ? cssSheet.cssRules
          : null;
    } catch {}
  }

  const blocks: [string[], RegExpMatchArray, number][] = [];
  const seenIds = cssSheet && cssRules ? new Set<string>() : null;
  if (!seenIds) cssSheet = null;
  let rules: string[] = [];
  let total = 0;

  for (const rawPart of (style.textContent ?? '').split(SPLITTER)) {
    const part = rawPart.trim();
    if (!part) continue;
    const marker = part.match(MARKER_RE);
    if (!marker) {
      rules.push(part);
    } else {
      if (+marker[1] > 0) {
        const id = marker[2];
        if (seenIds && (marker[4] || seenIds.has(id) || sheetNames.has(id))) cssRules = null;
        else seenIds?.add(id);
        blocks.push([rules, marker, total]);
      } else {
        cssRules = null;
      }
      rules = [];
    }
    total++;
  }

  let sizes: number[] | undefined;
  if (
    cssSheet &&
    cssRules &&
    !rules.length &&
    blocks.length &&
    cssRules.length === total &&
    blocks.every(b => (cssRules[b[2]] as CSSStyleRule).selectorText?.startsWith(SC_ATTR + '.g'))
  ) {
    for (let i = blocks.length; i--; ) cssSheet.deleteRule(blocks[i][2]);
    style.setAttribute(SC_ATTR, SC_ATTR_ACTIVE);
    sizes = [];
  }

  for (const [blockRules, marker] of blocks) {
    const raw = +marker[1];
    const id = marker[2];
    const seq = marker[3];
    const kind = kindOfId(id);
    const group = adoptGroupForId(id, raw);
    const s = +(seq ?? '');
    adoptGroup(
      order,
      group,
      keyFor(
        kind,
        raw >>> 0 === raw ? raw : group,
        seq ? { seq: s >>> 0 === s ? s : group, server: true } : undefined
      ),
      kind,
      !!marker[4],
      late
    );

    let state = 0;
    for (const name of marker[5].split(',')) {
      if (!name) continue;
      if (sheet.hasNameForId(id, name)) state ||= 1;
      else {
        state = 2;
        sheet.registerName(id, name);
      }
    }

    if (sizes || state !== 1) {
      if (__DEV__) {
        for (const r of blockRules) {
          if (r.charCodeAt(0) === AT) noteLayers(order, group, r);
        }
      }
      if (sizes) sizes[group] = blockRules.length;
      else sheet.getTag().insertRules(group, blockRules);
    }
  }

  if (sizes) {
    sheet.tag = makeBrowserGroupedTag(options, order, style, sizes);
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

export const adoptServerTags = (sheet: Sheet) => {
  const order = sheet._order;
  const nodes = getRehydrationContainer(sheet.options.target).querySelectorAll<HTMLStyleElement>(
    SELECTOR
  );
  let canPromoteFirst =
    !order.rehydrated && !sheet.tag && !sheet.options.isServer && !order.posList.length;
  for (let k = 1; canPromoteFirst && k < nodes.length; k++) {
    canPromoteFirst = nodes[k - 1].nextElementSibling === nodes[k];
  }

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    if (adoptTag(sheet, node, !i && canPromoteFirst)) continue;
    const parent = node.parentNode;
    let next =
      !parent || parent === node.ownerDocument?.head || isShadowRoot(parent)
        ? null
        : node.nextElementSibling;
    while (next?.matches(SERVER_TAG_SELECTOR)) next = next.nextElementSibling;
    if (next) {
      node.textContent = '';
      node.setAttribute(SC_ATTR_ADOPTED, '');
    } else node.remove();
  }

  order.rehydrated = true;
};

export const rehydrateSheet = (sheet: Sheet) => {
  const { target } = sheet.options;
  if (isCSSStyleSheet(target)) return;
  const firstPass = !sheet._order.rehydrated;
  if (__DEV__) {
    const container = getRehydrationContainer(target);
    warnOnVersionMismatch(container);
    adoptServerTags(sheet);
    warnOnUnadoptableStyles(container);
  } else {
    adoptServerTags(sheet);
  }
  if (firstPass && !sheet.options.isServer) {
    const doc = getTargetDocument(target);
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', () => adoptServerTags(sheet), { once: true });
    }
  }
};
