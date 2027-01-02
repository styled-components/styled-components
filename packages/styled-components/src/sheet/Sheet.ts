import { IS_BROWSER } from '../constants';
import { InsertionTarget } from '../types';
import { AT } from '../utils/charCodes';
import { EMPTY_OBJECT } from '../utils/empties';
import { makeBrowserGroupedTag, makeServerGroupedTag } from './GroupedTag';
import { groupForId, lookupGroup, registerBase } from './GroupIDAllocator';
import {
  createOrder,
  EdgeBit,
  hasEdge,
  hasKey,
  keyFor,
  kindOfId,
  learnOrder,
  noteLayers,
  type Order,
  type Placement,
  placeGroup,
  resetOrder,
} from './Order';
import { adoptServerTags, getTargetDocument, outputSheet, rehydrateSheet } from './Rehydration';
import { attachStreamFlush } from './serverOrder';
import { GroupedTag, Sheet, SheetOptions } from './types';

let SHOULD_REHYDRATE = IS_BROWSER;

export type SheetConstructorArgs = {
  isServer?: boolean;
  nonce?: string | undefined;
  target?: InsertionTarget | undefined;
};

type NamesAllocationMap = Map<string, Set<string>>;

/** While the document still parses, the first write of each microtask adopts server tags that arrived since. */
const tryAdopt = (sheet: StyleSheet, id?: string, name?: string): boolean => {
  if (
    !sheet._order.rehydrated ||
    sheet.server ||
    sheet.adoptedThisTurn ||
    getTargetDocument(sheet.options.target).readyState !== 'loading'
  ) {
    return false;
  }

  const check = id !== undefined && name !== undefined;
  const had = check && sheet.hasNameForId(id, name);
  sheet.adoptedThisTurn = true;
  queueMicrotask(() => {
    sheet.adoptedThisTurn = false;
  });

  adoptServerTags(sheet);
  return check && !had && sheet.hasNameForId(id, name);
};

/** Contains the main stylesheet logic for stringification and caching */
export default class StyleSheet implements Sheet {
  /** Where each group sits in the output: positions, keys, and edges. @internal */
  _order: Order;
  /** True from the first write of a microtask until it ends, so a burst of writes adopts server tags once. @internal */
  adoptedThisTurn?: boolean | undefined;
  names: NamesAllocationMap;
  options: SheetOptions;
  server: boolean;
  tag?: GroupedTag | undefined;

  /**
   * Register a group ID to give it an index. `baseId` is the component a chain level extends: the
   * sheet places the pair before any other edge touches the level.
   * @internal
   */
  static registerId(id: string, baseId?: string): number {
    if (baseId !== undefined) registerBase(id, baseId);
    return groupForId(id);
  }

  constructor(
    options: SheetConstructorArgs = EMPTY_OBJECT,
    names?: NamesAllocationMap | undefined
  ) {
    this.options = {
      isServer: !IS_BROWSER,
      ...options,
    };

    this.names = new Map();
    if (names) {
      for (const [k, v] of names) this.names.set(k, new Set(v));
    }
    this.server = !!options.isServer;
    (this._order = createOrder()).moveListener = this;
    if (__SERVER__ && this.server) attachStreamFlush(this);

    if (!this.server && SHOULD_REHYDRATE) {
      SHOULD_REHYDRATE = false;
      this.rehydrate();
    }
  }

  /**
   * The sheet's CSS. A prototype method rather than an own property:
   * assigning an own `toString` throws when the built-ins are frozen.
   */
  toString(): string {
    return __SERVER__ || __DEV__ ? outputSheet(this) : '';
  }

  /** @internal */
  rehydrate(): void {
    if (!this.server && IS_BROWSER) rehydrateSheet(this);
  }

  /** Lazily initialises a GroupedTag for when it's actually needed @internal */
  getTag() {
    return (
      this.tag ||
      (this.tag =
        __SERVER__ && this.options.isServer
          ? makeServerGroupedTag(this._order)
          : makeBrowserGroupedTag(this.options, this._order))
    );
  }

  /** Check whether a name is permanently registered, meaning its rules have already been emitted for this sheet. @internal */
  hasNameForId(id: string, name: string): boolean {
    return !!this.names.get(id)?.has(name);
  }

  /** Mark a group's name as known for caching; returns the group id. @internal */
  registerName(id: string, name: string): number {
    const group = groupForId(id);
    let existing = this.names.get(id);
    if (!existing) this.names.set(id, (existing = new Set()));
    existing.add(name);
    return group;
  }

  /**
   * Insert new rules which also marks the name as known. The first insert into a group places it
   * by key: client tier and its group number unless `placement` says it belongs to the server
   * component graph (`server`) with definition order `seq` there. A global or keyframes id takes
   * its graph's global tier.
   * @internal
   */
  insertRules(id: string, name: string, rules: string[], placement?: Placement) {
    if (tryAdopt(this, id, name)) return;

    const { _order } = this;
    const group = this.registerName(id, name);

    if (!hasKey(_order, group)) {
      const kind = kindOfId(id);
      placeGroup(_order, group, keyFor(kind, group, placement), kind);
    }

    if (__DEV__) {
      for (let i = 0; i < rules.length; i++) {
        if (rules[i].charCodeAt(0) === AT) noteLayers(_order, group, rules[i]);
      }
    }

    this.getTag().insertRules(group, rules);
  }

  /** True when the order holds, or refuses, `outerId` after `innerId`: nothing is left to learn. @internal */
  isSettled(outerId: string, innerId: string): boolean {
    const outer = lookupGroup(outerId);
    const inner = lookupGroup(innerId);
    return (
      outer !== undefined &&
      inner !== undefined &&
      hasEdge(this._order, inner, outer, EdgeBit.Outer | EdgeBit.Refused)
    );
  }

  /** Learn that `outerId` wraps `innerId`: the outer's group moves after the inner's when it sat before it. @internal */
  learn(outerId: string, innerId: string): void {
    learnOrder(this._order, groupForId(outerId), groupForId(innerId));
  }

  /** Clears all cached names for a given group ID @internal */
  clearNames(id: string) {
    this.names.get(id)?.clear();
  }

  /** Clears all rules for a given group ID @internal */
  clearRules(id: string) {
    tryAdopt(this);

    const group = groupForId(id);

    this.getTag().clearGroup(group);
    if (__SERVER__) this._order.streamFlush?.clearGroup(group);
    this.clearNames(id);
  }

  /**
   * Clears the tag, which deletes its rules but not its names. A server sheet keeps its order and
   * the rules the tag held, so the next flush can re-emit related groups; a browser sheet starts over.
   */
  clearTag() {
    if (__SERVER__ && this.server) this._order.streamFlush?.recordFlush(this.tag);
    else if (!this.server) resetOrder(this._order);

    this.tag = undefined;
  }
}
