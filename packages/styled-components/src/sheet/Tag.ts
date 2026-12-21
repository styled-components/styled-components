import { SPLITTER } from '../constants';
import { InsertionTarget } from '../types';
import { getSheet, makeStyleTag } from './dom';
import { indexOfGroup, type InternalGroupedTag } from './GroupedTag';
import { GROUP_KIND, growUint32, hasGroup, keyOf, type Order, placeGroup } from './Order';
import { SheetOptions, Tag } from './types';

declare const __SERVER__: boolean;

const BASE_SIZE = 1 << 9;

/** CSSOM tag for browser builds, virtual rule list for server builds. Tools
 * needing CSS as text call `extractCSS()`. */
export const makeTag = ({ isServer, target, nonce }: SheetOptions): Tag => {
  if (__SERVER__ && isServer) {
    return new VirtualTag(target);
  }
  return new CSSOMTag(target as HTMLElement | ShadowRoot | undefined, nonce);
};

export const CSSOMTag = class CSSOMTag implements Tag {
  element: HTMLStyleElement;

  sheet: CSSStyleSheet;

  length: number;

  constructor(target?: HTMLElement | ShadowRoot | undefined, nonce?: string | undefined) {
    this.element = makeStyleTag(target, nonce);
    this.element.appendChild(document.createTextNode(''));
    this.sheet = getSheet(this.element);
    this.length = 0;
  }

  insertRule(index: number, rule: string): boolean {
    try {
      this.sheet.insertRule(rule, index);
      this.length++;
      return true;
    } catch (_error) {
      return false;
    }
  }

  deleteRule(index: number): void {
    this.sheet.deleteRule(index);
    this.length--;
  }

  getRule(index: number): string {
    const rule = this.sheet.cssRules[index];
    return rule && rule.cssText ? rule.cssText : '';
  }
};

/** Per-group storage backing a server-side `VirtualTag`, avoiding O(N^2) flat-array splices. */
class VirtualGroupedTag implements InternalGroupedTag {
  /** @internal */
  _cGroup: number;
  /** @internal */
  _cIndex: number;
  /** @internal */
  _groups: (string[] | undefined)[];
  /** @internal */
  groupSizes: Uint32Array;
  length: number;
  /** @internal */
  _order: Order;
  tag: Tag;

  constructor(tag: Tag, order: Order, groups: (string[] | undefined)[]) {
    this._cGroup = -1;
    this._cIndex = 0;
    this._groups = groups;
    this._order = order;
    this.groupSizes = new Uint32Array(BASE_SIZE);
    this.length = BASE_SIZE;
    this.tag = tag;
  }

  /** @internal */
  attachGroups(_groups: readonly number[]): void {
    this._cGroup = -1;
  }

  /** @internal */
  clearGroup(group: number): void {
    if (group < this.length && this.groupSizes[group] > 0) {
      this.tag.length -= this.groupSizes[group];
      this.groupSizes[group] = 0;
      this._groups[group] = undefined;
      this._cGroup = -1;
    }
  }

  /** @internal */
  detachGroups(_groups: readonly number[]): void {
    this._cGroup = -1;
  }

  /** @internal */
  getGroup(group: number): string {
    if (group >= this.length || this.groupSizes[group] === 0) {
      return '';
    }

    const bucket = this._groups[group];
    if (bucket === undefined || bucket.length === 0) return '';
    if (bucket.length === 1) return bucket[0] + SPLITTER;
    return bucket.join(SPLITTER) + SPLITTER;
  }

  /** The index of the group's first rule; a group with no place starts after every rule. @internal */
  indexOfGroup(group: number): number {
    return indexOfGroup(this, group);
  }

  insertRules(group: number, rules: string[]): void {
    if (group >= this.groupSizes.length) {
      this.length = (this.groupSizes = growUint32(this.groupSizes, group)).length;
    }

    if (!hasGroup(this._order, group)) {
      placeGroup(this._order, group, keyOf(this._order, group), GROUP_KIND.component);
    }

    const count = rules.length;
    if (count === 0) return;

    const bucket = this._groups[group];
    if (bucket === undefined) {
      this._groups[group] = rules.slice();
    } else {
      for (let i = 0; i < count; i++) bucket.push(rules[i]);
    }

    this.groupSizes[group] += count;
    this.tag.length += count;
    this._cGroup = -1;
  }
}

/** A completely virtual (server-side) Tag that doesn't manipulate the DOM */
export class VirtualTag implements Tag {
  /** @internal */
  _groups: (string[] | undefined)[] | undefined;

  /** @internal */
  _order: Order | undefined;

  /** @internal */
  _vg: VirtualGroupedTag | undefined;

  length: number;

  rules: string[];

  constructor(_target?: InsertionTarget | undefined) {
    this._groups = undefined;
    this._order = undefined;
    this._vg = undefined;
    this.length = 0;
    this.rules = [];
  }

  /** Bind per-group rule storage when attached to an un-spied `GroupedTag`. @internal */
  _grouped(order: Order): InternalGroupedTag | undefined {
    if (
      this.length !== 0 ||
      this._groups !== undefined ||
      this.insertRule !== VirtualTag.prototype.insertRule ||
      this.deleteRule !== VirtualTag.prototype.deleteRule
    ) {
      return undefined;
    }
    const groups: (string[] | undefined)[] = [];
    const vg = new VirtualGroupedTag(this, order, groups);
    this._groups = groups;
    this._order = order;
    this._vg = vg;
    return vg;
  }

  insertRule(index: number, rule: string): boolean {
    if (index < 0 || index > this.length) return false;
    const groups = this._groups;
    const order = this._order;
    const vg = this._vg;
    if (groups !== undefined && order !== undefined && vg !== undefined) {
      let offset = index;
      const { posList } = order;
      for (let i = 0; i < posList.length; i++) {
        const group = posList[i];
        const bucket = groups[group];
        if (bucket === undefined) continue;
        if (offset <= bucket.length) {
          bucket.splice(offset, 0, rule);
          this.length++;
          vg.groupSizes[group]++;
          vg._cGroup = -1;
          return true;
        }
        offset -= bucket.length;
      }
      if (posList.length > 0 && offset === 0) {
        const group = posList[0];
        if (group >= vg.groupSizes.length) {
          vg.length = (vg.groupSizes = growUint32(vg.groupSizes, group)).length;
        }
        groups[group] = [rule];
        this.length++;
        vg.groupSizes[group]++;
        vg._cGroup = -1;
        return true;
      }
      return false;
    }
    if (index === this.length) {
      this.rules.push(rule);
    } else {
      this.rules.splice(index, 0, rule);
    }
    this.length++;
    return true;
  }

  deleteRule(index: number): void {
    if (index < 0 || index >= this.length) return;
    const groups = this._groups;
    const order = this._order;
    const vg = this._vg;
    if (groups !== undefined && order !== undefined && vg !== undefined) {
      let offset = index;
      const { posList } = order;
      for (let i = 0; i < posList.length; i++) {
        const group = posList[i];
        const bucket = groups[group];
        if (bucket === undefined) continue;
        if (offset < bucket.length) {
          bucket.splice(offset, 1);
          if (bucket.length === 0) groups[group] = undefined;
          this.length--;
          vg.groupSizes[group]--;
          vg._cGroup = -1;
          return;
        }
        offset -= bucket.length;
      }
      return;
    }
    this.rules.splice(index, 1);
    this.length--;
  }

  getRule(index: number): string {
    if (index < 0 || index >= this.length) return '';
    const groups = this._groups;
    const order = this._order;
    if (groups !== undefined && order !== undefined) {
      let offset = index;
      const { posList } = order;
      for (let i = 0; i < posList.length; i++) {
        const bucket = groups[posList[i]];
        if (bucket === undefined) continue;
        if (offset < bucket.length) return bucket[offset];
        offset -= bucket.length;
      }
      return '';
    }
    return this.rules[index];
  }
}
