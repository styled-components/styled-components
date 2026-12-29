import { SPLITTER } from '../constants';
import styledError from '../utils/error';
import { getSheet, isCSSStyleSheet, makeStyleTag } from './dom';
import { GROUP_KIND, hasGroup, keyOf, type Order, placeGroup, positionOf } from './Order';
import { GroupedTag, SheetOptions } from './types';

/** @internal */
export interface InternalGroupedTag extends GroupedTag {
  /** @internal */
  getGroup(group: number): string;
}

/** Reads the rules of `group` from `gt`, joined with the block splitter. @internal */
export const getGroup = (gt: GroupedTag, group: number): string => {
  if (gt.getGroup) return gt.getGroup(group);
  const size = gt.groupSizes[group] | 0;
  if (!size) return '';
  const rules = gt.tag as CSSRuleList;
  let css = '';
  for (let i = gt.indexOfGroup(group), end = i + size; i < end; i++) {
    css += (rules[i]?.cssText || '') + SPLITTER;
  }
  return css;
};

/** Per-group server GroupedTag, avoiding O(N^2) flat-array splices. @internal */
export const makeServerGroupedTag = (order: Order): InternalGroupedTag => {
  const groupSizes: number[] = [];
  const groups: (string[] | undefined)[] = [];
  let cGroup = -1;
  let cIndex = 0;
  const tag = { length: 0 };

  const gt: InternalGroupedTag = {
    _order: order,
    attachGroups() {
      cGroup = -1;
    },
    clearGroup(group) {
      const size = groupSizes[group] | 0;
      if (size > 0) {
        tag.length -= size;
        groupSizes[group] = 0;
        groups[group] = undefined;
        cGroup = -1;
      }
    },
    detachGroups() {
      cGroup = -1;
    },
    getGroup(group) {
      const bucket = groups[group];
      if (!bucket?.length) return '';
      return bucket.length === 1 ? bucket[0] + SPLITTER : bucket.join(SPLITTER) + SPLITTER;
    },
    groupSizes,
    indexOfGroup(group) {
      const target = positionOf(order, group);
      if (target === -1) return tag.length;
      if (group === cGroup) return cIndex;

      const { posList } = order;
      let at = cGroup === -1 ? -1 : positionOf(order, cGroup);
      let index = cIndex;
      if (at === -1) {
        at = 0;
        index = 0;
      }

      while (at < target) index += groupSizes[posList[at++]] | 0;
      while (at > target) index -= groupSizes[posList[--at]] | 0;

      cGroup = group;
      return (cIndex = index);
    },
    insertRules(group, rules) {
      if (group >= 1 << 30) throw styledError(16, `${group}`);
      if (!hasGroup(order, group)) {
        placeGroup(order, group, keyOf(order, group), GROUP_KIND.component);
      }

      const count = rules.length;
      if (count === 0) return;

      const bucket = groups[group];
      if (bucket === undefined) {
        groups[group] = rules.slice();
      } else {
        for (let i = 0; i < count; i++) bucket.push(rules[i]);
      }

      groupSizes[group] = (groupSizes[group] | 0) + count;
      tag.length += count;
      cGroup = -1;
    },
    tag,
  };

  return gt;
};

/** Flat browser GroupedTag backed directly by a CSSStyleSheet. @internal */
export const makeBrowserGroupedTag = (
  options: SheetOptions,
  order: Order,
  existingElement?: HTMLStyleElement,
  initialSizes?: number[]
): GroupedTag => {
  let sheet: CSSStyleSheet;
  let baseOffset = 0;
  if (existingElement) {
    sheet = getSheet(existingElement);
  } else if (isCSSStyleSheet(options.target)) {
    sheet = options.target;
    baseOffset = sheet.cssRules.length;
  } else {
    const element = makeStyleTag(options.target, options.nonce);
    element.appendChild(document.createTextNode(''));
    sheet = getSheet(element);
  }
  const tag = sheet.cssRules;
  const groupSizes: number[] = initialSizes || [];
  let cGroup = -1;
  let cIndex = 0;
  let detachedRules: Map<number, string[]> | undefined;

  const indexOfGroup = (group: number): number => {
    const target = positionOf(order, group);
    if (target === -1) return tag.length;
    if (group === cGroup) return cIndex;

    const { posList } = order;
    let at = cGroup === -1 ? -1 : positionOf(order, cGroup);
    let index = cIndex;
    if (at === -1) {
      at = 0;
      index = baseOffset;
    }

    while (at < target) index += groupSizes[posList[at++]] | 0;
    while (at > target) index -= groupSizes[posList[--at]] | 0;

    cGroup = group;
    return (cIndex = index);
  };

  const remove = (group: number, collect?: string[]) => {
    const size = groupSizes[group] | 0;
    if (!size) return;
    const start = indexOfGroup(group);
    for (let i = 0; i < size; i++) {
      collect?.push(tag[start]?.cssText || '');
      sheet.deleteRule(start);
    }
    groupSizes[group] = 0;
  };

  const insertRules = (group: number, rules: string[]) => {
    if (group >= 1 << 30) throw styledError(16, `${group}`);
    if (!hasGroup(order, group)) {
      placeGroup(order, group, keyOf(order, group), GROUP_KIND.component);
    }

    let size = groupSizes[group] | 0;
    let ruleIndex = indexOfGroup(group) + size;
    for (let i = 0; i < rules.length; i++) {
      try {
        sheet.insertRule(rules[i], ruleIndex);
        size++;
        ruleIndex++;
      } catch {}
    }
    groupSizes[group] = size;
  };

  return {
    _order: order,
    attachGroups() {
      cGroup = -1;
      if (!detachedRules) return;
      for (const [group, rules] of detachedRules) insertRules(group, rules);
      detachedRules.clear();
    },
    clearGroup: remove,
    detachGroups(groups) {
      for (const group of groups) {
        if (!groupSizes[group]) continue;
        const rules: string[] = [];
        remove(group, rules);
        (detachedRules || (detachedRules = new Map())).set(group, rules);
      }
    },
    groupSizes,
    indexOfGroup,
    insertRules,
    tag,
  };
};
