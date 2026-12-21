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

interface GroupBackedTag extends Tag {
  /** @internal */
  _grouped?: ((order: Order) => InternalGroupedTag | undefined) | undefined;
}

/** @internal */
export const makeGroupedTag = (tag: Tag, order: Order): InternalGroupedTag =>
  (__SERVER__ ? (tag as GroupBackedTag)._grouped?.(order) : undefined) ??
  new DefaultGroupedTag(tag, order);

const BASE_SIZE = 1 << 9;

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

const removeGroup = (groupedTag: DefaultGroupedTag, group: number, collect?: string[]) => {
  const size = groupedTag.groupSizes[group];
  const start = groupedTag.indexOfGroup(group);

  for (let i = 0; i < size; i++) {
    if (collect) collect.push(groupedTag.tag.getRule(start));
    groupedTag.tag.deleteRule(start);
  }

  groupedTag.groupSizes[group] = 0;
};

/**
 * The index of `group`'s first rule, updating `groupedTag`'s offset cache;
 * an unpositioned group starts after every rule.
 * @internal
 */
export const indexOfGroup = (
  groupedTag: {
    _cGroup: number;
    _cIndex: number;
    _order: Order;
    groupSizes: Uint32Array;
    tag: { readonly length: number };
  },
  group: number
): number => {
  const { _cGroup, _cIndex, _order, groupSizes, tag } = groupedTag;
  const target = positionOf(_order, group);
  if (target === -1) return tag.length;
  if (group === _cGroup) return _cIndex;

  const { posList } = _order;
  let at = _cGroup === -1 ? -1 : positionOf(_order, _cGroup);
  let index = _cIndex;

  if (at === -1) {
    at = 0;
    index = 0;
  }

  if (target > at) {
    for (let i = at; i < target; i++) index += groupSizes[posList[i]] | 0;
  } else {
    for (let i = at - 1; i >= target; i--) index -= groupSizes[posList[i]] | 0;
  }

  groupedTag._cGroup = group;
  groupedTag._cIndex = index;
  return index;
};

/** @internal */
class DefaultGroupedTag implements InternalGroupedTag {
  // Offset lookup cache: the group last asked about and the index of its first rule (-1: empty).
  /** @internal */
  _cGroup: number;
  /** @internal */
  _cIndex: number;
  /** @internal */
  _order: Order;

  /** Rule texts of groups taken out for a move, until `attachGroups` puts them back. @internal */
  private detachedRules: Map<number, string[]> = new Map();

  /** @internal */
  groupSizes: Uint32Array;
  length: number;
  tag: Tag;

  constructor(tag: Tag, order: Order) {
    this._cGroup = -1;
    this._cIndex = 0;
    this._order = order;
    this.groupSizes = new Uint32Array(BASE_SIZE);
    this.length = BASE_SIZE;
    this.tag = tag;
  }

  /** @internal */
  attachGroups(groups: readonly number[]) {
    this._cGroup = -1;

    for (let i = 0; i < groups.length; i++) {
      const rules = this.detachedRules.get(groups[i]);
      if (rules !== undefined) this.insertRules(groups[i], rules);
    }

    this.detachedRules.clear();
  }

  /** @internal */
  detachGroups(groups: readonly number[]) {
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i];
      if (!this.groupSizes[group]) continue;

      const rules: string[] = [];
      removeGroup(this, group, rules);
      this.detachedRules.set(group, rules);
    }
  }

  /** The index of the group's first rule; a group with no place starts after every rule. @internal */
  indexOfGroup(group: number) {
    return indexOfGroup(this, group);
  }

  insertRules(group: number, rules: string[]) {
    let { _order, groupSizes, tag } = this;
    if (group >= groupSizes.length) {
      this.length = (groupSizes = this.groupSizes = growUint32(groupSizes, group)).length;
    }

    // A group no caller positioned sorts by its number, as the allocator numbered it.
    if (!hasGroup(_order, group)) {
      placeGroup(_order, group, keyOf(_order, group), GROUP_KIND.component);
    }

    let ruleIndex = this.indexOfGroup(group) + groupSizes[group];

    for (let i = 0, l = rules.length; i < l; i++) {
      if (tag.insertRule(ruleIndex, rules[i])) {
        groupSizes[group]++;
        ruleIndex++;
      }
    }
  }

  /** @internal */
  clearGroup(group: number) {
    if (this.groupSizes[group]) {
      removeGroup(this, group);
    }
  }

  /** @internal */
  getGroup(group: number) {
    let css = '';
    const length = this.groupSizes[group];
    if (!length) return css;

    const startIndex = this.indexOfGroup(group);
    const endIndex = startIndex + length;

    for (let i = startIndex; i < endIndex; i++) {
      css += this.tag.getRule(i) + SPLITTER;
    }

    return css;
  }
}
