import { SPLITTER } from '../constants';
import { getSheet, isCSSStyleSheet, makeStyleTag } from './dom';
import {
  GROUP_KIND,
  growUint32,
  hasGroup,
  keyOf,
  type Order,
  placeGroup,
  positionOf,
} from './Order';
import { GroupedTag, SheetOptions, Tag } from './types';

/** @internal */
export interface InternalGroupedTag extends GroupedTag {
  /** @internal */
  indexOfGroup(group: number): number;
}

const BASE_SIZE = 1 << 9;

/** Per-group server GroupedTag, avoiding O(N^2) flat-array splices. @internal */
export const makeServerGroupedTag = (order: Order): InternalGroupedTag => {
  let groupSizes: Uint32Array = new Uint32Array(BASE_SIZE);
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
      if (group < gt.length && groupSizes[group] > 0) {
        tag.length -= groupSizes[group];
        groupSizes[group] = 0;
        groups[group] = undefined;
        cGroup = -1;
      }
    },
    detachGroups() {
      cGroup = -1;
    },
    getGroup(group) {
      if (group >= gt.length || groupSizes[group] === 0) return '';
      const bucket = groups[group];
      if (bucket === undefined || bucket.length === 0) return '';
      if (bucket.length === 1) return bucket[0] + SPLITTER;
      return bucket.join(SPLITTER) + SPLITTER;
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
      if (group >= groupSizes.length) {
        gt.length = (groupSizes = gt.groupSizes = growUint32(groupSizes, group)).length;
      }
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

      groupSizes[group] += count;
      tag.length += count;
      cGroup = -1;
    },
    length: groupSizes.length,
    tag,
  };

  return gt;
};

/** @internal */
export const makeGroupedTag = (_tag: Tag, order: Order): InternalGroupedTag =>
  makeServerGroupedTag(order);

/** Flat browser GroupedTag backed directly by a CSSStyleSheet. @internal */
export const makeBrowserGroupedTag = (
  options: SheetOptions,
  order: Order,
  existingElement?: HTMLStyleElement,
  initialSizes?: Uint32Array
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
  let groupSizes: Uint32Array = initialSizes || new Uint32Array(BASE_SIZE);
  let cGroup = -1;
  let cIndex = 0;
  let detachedRules: Map<number, string[]> | undefined;

  const indexOf = (group: number): number => {
    const target = positionOf(order, group);
    if (target === -1) return tag.length;
    if (group === cGroup) return cIndex;

    const { posList } = order;
    let at = positionOf(order, cGroup);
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

  const ruleText = (i: number) => tag[i]?.cssText || '';

  const remove = (group: number, collect?: string[]) => {
    const size = groupSizes[group];
    if (!size) return;
    const start = indexOf(group);
    for (let i = 0; i < size; i++) {
      if (collect) collect.push(ruleText(start));
      sheet.deleteRule(start);
    }
    groupSizes[group] = 0;
  };

  const insertRules = (group: number, rules: string[]) => {
    if (group >= groupSizes.length) {
      gt.length = (groupSizes = gt.groupSizes = growUint32(groupSizes, group)).length;
    }
    if (!hasGroup(order, group)) {
      placeGroup(order, group, keyOf(order, group), GROUP_KIND.component);
    }

    let ruleIndex = indexOf(group) + groupSizes[group];
    for (let i = 0; i < rules.length; i++) {
      try {
        sheet.insertRule(rules[i], ruleIndex);
        groupSizes[group]++;
        ruleIndex++;
      } catch {}
    }
  };

  const gt: GroupedTag = {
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
    getGroup(group) {
      if (!__SERVER__ && !__DEV__) return '';
      let css = '';
      for (let i = indexOf(group), end = i + groupSizes[group]; i < end; i++) {
        css += ruleText(i) + SPLITTER;
      }
      return css;
    },
    groupSizes,
    insertRules,
    length: groupSizes.length,
    tag,
  };

  return gt;
};
