import { InsertionTarget } from '../types';
import type { Order, Placement } from './Order';

/** Group-aware Tag that lays rules out in the order's position order */
export interface GroupedTag {
  /** @internal */
  _order: Order;
  /** @internal */
  attachGroups(groups: readonly number[]): void;
  /** @internal */
  clearGroup(group: number): void;
  /** @internal */
  detachGroups(groups: readonly number[]): void;
  /** @internal */
  getGroup?: ((group: number) => string) | undefined;
  /** @internal */
  groupSizes: number[];
  /** @internal */
  indexOfGroup(group: number): number;
  insertRules(group: number, rules: string[]): void;
  tag: { readonly length: number };
}

export type SheetOptions = {
  isServer: boolean;
  nonce?: string | undefined;
  target?: InsertionTarget | undefined;
};

export interface Sheet {
  /** @internal */
  _order: Order;
  /** @internal */
  clearNames(id: string): void;
  /** @internal */
  clearRules(id: string): void;
  clearTag(): void;
  /** @internal */
  getTag(): GroupedTag;
  /** @internal */
  hasNameForId(id: string, name: string): boolean;
  /** @internal */
  insertRules(id: string, name: string, rules: string[], placement?: Placement): void;
  /** True when the order already holds, or refuses, `outerId` after `innerId`, so there is nothing to learn. @internal */
  isSettled(outerId: string, innerId: string): boolean;
  /** Learn that `outerId` wraps `innerId`: places the outer after the inner in the sheet's output. @internal */
  learn(outerId: string, innerId: string): void;
  names: Map<string, Set<string>>;
  options: SheetOptions;
  /** @internal */
  registerName(id: string, name: string): number;
  /** @internal */
  rehydrate(): void;
  tag?: GroupedTag | undefined;
  toString(): string;
}
