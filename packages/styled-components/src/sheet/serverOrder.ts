import { getGroup } from './GroupedTag';
import {
  collectReachable,
  EdgeBit,
  GROUP_KIND,
  type GroupKind,
  type Order,
  positionOf,
} from './Order';
import type { GroupedTag, Sheet } from './types';

/**
 * Server-side streaming flush bookkeeping attached to a server sheet's `Order`.
 * @internal
 */
export class StreamFlush {
  /** Server sheets: groups an edge touched after a flush. Emptied on every flush. @internal */
  edgeSeeds = new Set<number>();
  /** Server sheets: the rule text each group already sent in an earlier tag. @internal */
  flushed = new Map<number, string>();
  private globals = new Set<number>();
  private keyframes = new Set<number>();
  private _order: Order;

  constructor(order: Order) {
    this._order = order;
  }

  /** @internal */
  clearGroup(group: number): void {
    this.flushed.delete(group);
  }

  /** @internal */
  floorAfter(at: number, group: number): number {
    if (this.flushed.size > 0 && !this.globals.has(group) && !this.keyframes.has(group)) {
      const { posList } = this._order;
      for (let i = posList.length - 1; i >= at; i--) {
        if (this.flushed.has(posList[i])) return i + 1;
      }
    }
    return at;
  }

  /** @internal */
  onEdge(seed: number): void {
    if (this.flushed.size > 0) this.edgeSeeds.add(seed);
  }

  /** @internal */
  recordFlush(tag: GroupedTag | undefined): void {
    if (tag !== undefined) {
      const { posList } = this._order;
      for (let i = 0; i < posList.length; i++) {
        const group = posList[i];
        const text = getGroup(tag, group);
        if (text !== '') this.flushed.set(group, (this.flushed.get(group) ?? '') + text);
      }
    }

    this.edgeSeeds.clear();
  }

  /** @internal */
  recordKind(group: number, kind: GroupKind): void {
    if (kind === GROUP_KIND.global) this.globals.add(group);
    else if (kind === GROUP_KIND.keyframes) this.keyframes.add(group);
  }

  /**
   * The flushed groups a tag must re-emit in full so every pair on an already visible element keeps
   * position order in the HTML: for each seed, the flushed groups after it that are related to it or
   * are globals, and everything after the earliest global in play.
   * @internal
   */
  reemitFor(groupSizes: number[]): Set<number> | undefined {
    if (this.flushed.size === 0) return undefined;

    const { _order: order, flushed, globals, keyframes } = this;
    const { posList } = order;
    const result = new Set<number>();
    const queue: number[] = [];
    const seen = new Set<number>();
    let earliestGlobal = Infinity;

    for (const seed of this.edgeSeeds) {
      if (!keyframes.has(seed)) queue.push(seed);
    }
    for (let i = 0; i < posList.length; i++) {
      const group = posList[i];
      if (groupSizes[group] && !keyframes.has(group)) queue.push(group);
    }

    let group: number | undefined;
    while ((group = queue.pop()) !== undefined) {
      if (seen.has(group)) continue;
      seen.add(group);

      const at = positionOf(order, group);
      if (globals.has(group) && at < earliestGlobal) earliestGlobal = at;

      if (order.edges.has(group)) {
        for (const candidate of collectReachable(order, group, EdgeBit.Outer)) {
          if (
            flushed.has(candidate) &&
            !keyframes.has(candidate) &&
            positionOf(order, candidate) > at &&
            !result.has(candidate)
          ) {
            result.add(candidate);
            queue.push(candidate);
          }
        }
      }

      for (const candidate of globals) {
        if (flushed.has(candidate) && positionOf(order, candidate) > at && !result.has(candidate)) {
          result.add(candidate);
          queue.push(candidate);
        }
      }
    }

    if (earliestGlobal !== Infinity) {
      for (const candidate of flushed.keys()) {
        if (!keyframes.has(candidate) && positionOf(order, candidate) > earliestGlobal) {
          result.add(candidate);
        }
      }
    }

    return result;
  }

  /** @internal */
  reset(): void {
    this.edgeSeeds.clear();
    this.flushed.clear();
    this.globals.clear();
    this.keyframes.clear();
  }
}

/** Creates streaming flush bookkeeping bound to `order`. @internal */
export const createStreamFlush = (order: Order): StreamFlush => new StreamFlush(order);

/** Idempotently attaches streaming flush bookkeeping to a server sheet's `Order`. @internal */
export const attachStreamFlush = (sheet: Sheet): StreamFlush =>
  sheet._order.streamFlush || (sheet._order.streamFlush = new StreamFlush(sheet._order));
