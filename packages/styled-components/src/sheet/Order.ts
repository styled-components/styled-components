import { GLOBAL_ID_PREFIX, KEYFRAMES_ID_PREFIX } from '../constants';
import styledError from '../utils/error';
import { warnOnce } from '../utils/warnOnce';
import {
  baseGroupOf,
  extGroupsOf,
  hasExtensions,
  idForGroup,
  labelForGroup,
} from './GroupIDAllocator';
import type { StreamFlush } from './serverOrder';

/** Sort tier of a group: a lower value sorts first. */
export const TIER = {
  client: 3,
  clientGlobal: 1,
  server: 2,
  serverGlobal: 0,
} as const;

export type Tier = (typeof TIER)[keyof typeof TIER];

/** What a group holds: a component's rules, a global style's, or keyframes. */
export const GROUP_KIND = {
  component: 0,
  global: 1,
  keyframes: 2,
} as const;

export type GroupKind = (typeof GROUP_KIND)[keyof typeof GROUP_KIND];

/**
 * Overrides a group's default key (client tier, its group number as seq): `server` puts it in the
 * server component graph's tier, `seq` is its definition order in that graph.
 */
export type Placement = { seq?: number | undefined; server?: boolean | undefined };

/** The placement of a group with no definition order of its own in the server graph. */
export const SERVER_PLACEMENT: Placement = { server: true };

/** What `learn` did with an edge: stored it, or left it out because the pair is settled or refused. */
export type LearnResult = 'refused' | 'settled' | 'stored';

/** Bitmask flags stored per directed entry in `Order.edges`. @internal */
export const enum EdgeBit {
  Learned = 1,
  Pinned = 2,
  Outer = 3,
  Refused = 4,
}

/**
 * Called around every move so the tag can take rules out of their old offsets and put them back at the new ones.
 * @internal
 */
export interface MoveListener {
  /** @internal */
  afterMove(groups: readonly number[]): void;
  /** @internal */
  beforeMove(groups: readonly number[]): void;
}

const KEY_STRIDE = 2 ** 32;
const EMPTY_POS = new Uint32Array(0);

/** One number sorting by tier, then seq. */
export const makeKey = (tier: Tier, seq: number): number => tier * KEY_STRIDE + seq;

/** The definition order a server-tier key carries, or undefined for a client-tier key. */
export const serverSeqOf = (key: number): number | undefined =>
  (key / KEY_STRIDE) & 1 ? undefined : key >>> 0;

/** The kind of group an id names. */
export const kindOfId = (id: string): GroupKind =>
  id.startsWith(GLOBAL_ID_PREFIX)
    ? GROUP_KIND.global
    : id.startsWith(KEYFRAMES_ID_PREFIX)
      ? GROUP_KIND.keyframes
      : GROUP_KIND.component;

/** The sort key of a group of `kind`: globals and keyframes take their graph's global tier. */
export const keyFor = (kind: GroupKind, group: number, placement?: Placement): number =>
  makeKey(((kind ? 0 : 2) + (placement?.server ? 0 : 1)) as Tier, placement?.seq ?? group);

/**
 * One sheet's output order: the groups in position order, the key each sorts by, and the edges
 * ("outer after inner") that override keys. Group numbers are local identifiers; only positions
 * decide output order.
 * @internal
 */
export interface Order {
  /** Unified directed adjacency graph mapping `inner -> outer -> EdgeBit` mask. @internal */
  readonly edges: Map<number, Map<number, number>>;
  /** Dense sort keys indexed by group number (`undefined` when unset). @internal */
  keyOfArr: number[];
  /** @internal */
  layerGroups?: Map<string, Set<number>> | undefined;
  /** Told about every move so a tag can follow it. @internal */
  moveListener?: MoveListener | undefined;
  /** The groups in output order. @internal */
  posList: number[];
  /** Dense 1-based position indices into `posList` indexed by group number (`0` when unpositioned). @internal */
  posOf: Uint32Array;
  /** True once the first rehydration ran, so later adoption is late adoption. @internal */
  rehydrated: boolean;
  /** True while `posList` is non-decreasing by key, enabling binary search in `insertByKey`. @internal */
  sortedByKey: boolean;
  /** Server sheets: streaming flush bookkeeping, undefined for browser sheets. @internal */
  streamFlush?: StreamFlush | undefined;
}

/** Create an empty sheet order. @internal */
export const createOrder = (): Order => ({
  edges: new Map(),
  keyOfArr: [],
  posList: [],
  posOf: EMPTY_POS,
  rehydrated: false,
  sortedByKey: true,
});

/** True when `edges[inner][outer]` has any bit in `mask` set. @internal */
export const hasEdge = (order: Order, inner: number, outer: number, mask: number): boolean =>
  ((order.edges.get(inner)?.get(outer) ?? 0) & mask) !== 0;

/** True when `group` has a place in the output. @internal */
export const hasGroup = (order: Order, group: number): boolean => !!order.posOf[group];

/** True once a key arrived with the group's rules. @internal */
export const hasKey = (order: Order, group: number): boolean => order.keyOfArr[group] !== undefined;

/** The group's key, or the client-tier key of its number until one arrived. @internal */
export const keyOf = (order: Order, group: number): number =>
  order.keyOfArr[group] ?? makeKey(TIER.client, group);

/** The group's index in `posList`, or -1. @internal */
export const positionOf = (order: Order, group: number): number => (order.posOf[group] | 0) - 1;

/** True when the edge is stored or refused: nothing is left to learn. @internal */
export const isSettled = (order: Order, outer: number, inner: number): boolean =>
  hasEdge(order, inner, outer, EdgeBit.Outer | EdgeBit.Refused);

/** Forgets every group, edge and flush; the listener stays. @internal */
export const resetOrder = (order: Order): void => {
  if (__SERVER__) order.streamFlush?.reset();
  order.edges.clear();
  order.keyOfArr.length = 0;
  if (__DEV__) order.layerGroups = undefined;
  order.posList.length = 0;
  order.posOf = EMPTY_POS;
  order.rehydrated = false;
  order.sortedByKey = true;
};

const nameOf = (group: number) => labelForGroup(group) ?? idForGroup(group) ?? String(group);

/** The names of the cascade layers a top-level rule declares, or none when it is not an `@layer` rule. */
const layerNamesOf = (rule: string): string[] => {
  if (!/^@layer(?![\w\\-]|[^\x00-\x7f])/i.test(rule)) return [];

  let end = rule.length;
  const block = rule.indexOf('{');
  const statement = rule.indexOf(';');
  if (block !== -1) end = block;
  if (statement !== -1 && statement < end) end = statement;

  const names: string[] = [];
  const parts = rule.slice(6, end).split(',');
  for (let i = 0; i < parts.length; i++) {
    const name = parts[i].trim();
    if (name !== '') names.push(name);
  }
  return names;
};

/** Development only: remember the layer names a rule declares, to warn when a move reorders them. @internal */
export const noteLayers = (order: Order, group: number, rule: string): void => {
  if (!__DEV__) return;

  const names = layerNamesOf(rule);
  if (names.length === 0) return;

  const layers = order.layerGroups ?? (order.layerGroups = new Map());
  for (const name of names) {
    const groups = layers.get(name);
    if (groups) groups.add(group);
    else layers.set(name, new Set([group]));
  }
};

/** Development only: layer names by the position of the first group naming each. */
const layerOrder = (order: Order): string[] | undefined => {
  const layers = order.layerGroups;
  if (layers === undefined || layers.size < 2) return undefined;

  const firstAt: Array<[name: string, at: number]> = [];
  for (const [name, groups] of layers) {
    let first = Infinity;
    for (const group of groups) {
      const at = positionOf(order, group);
      if (at !== -1 && at < first) first = at;
    }
    firstAt.push([name, first]);
  }

  return firstAt.sort((a, b) => a[1] - b[1]).map(entry => entry[0]);
};

const reindex = (order: Order, from: number): void => {
  const { posList, posOf } = order;
  for (let i = from; i < posList.length; i++) posOf[posList[i]] = i + 1;
};

const recordKey = (order: Order, group: number, key: number, kind: GroupKind): void => {
  if (hasKey(order, group)) return;
  order.keyOfArr[group] = key;
  if (__SERVER__) order.streamFlush?.recordKind(group, kind);
  if (hasGroup(order, group) && key !== makeKey(TIER.client, group)) order.sortedByKey = false;
};

/** Grow a `Uint32Array` by powers of two until `index` is in range. @internal */
export const growUint32 = (buf: Uint32Array, index: number): Uint32Array => {
  let next = buf.length || 16;
  while (index >= next) {
    if ((next <<= 1) >= 1 << 30) throw styledError(16, `${index}`);
  }
  const grown = new Uint32Array(next);
  grown.set(buf);
  return grown;
};

/**
 * Right after the positioned group with the greatest position among those whose key is not larger
 * (a tie keeps arrival order), floored by `minAt` and any flushed server sheet floor; `forceFloor`
 * skips the key search and places directly at the floor.
 */
const insertByKey = (order: Order, group: number, minAt = 0, forceFloor = false): number => {
  const { posList } = order;
  let at = -1;

  if (!forceFloor) {
    const key = keyOf(order, group);
    at = posList.length;
    if (at && keyOf(order, posList[at - 1]) > key) {
      if (order.sortedByKey) {
        let lo = 0;
        while (lo < at) {
          const mid = (lo + at) >>> 1;
          if (keyOf(order, posList[mid]) <= key) lo = mid + 1;
          else at = mid;
        }
      } else {
        while (--at && keyOf(order, posList[at - 1]) > key);
      }
    }
  }

  const base = at > minAt ? at : minAt;
  const target = __SERVER__ && order.streamFlush ? order.streamFlush.floorAfter(base, group) : base;
  if (target !== at) order.sortedByKey = false;

  if (group >= order.posOf.length) order.posOf = growUint32(order.posOf, group);
  if (target === posList.length) posList.push(group);
  else posList.splice(target, 0, group);
  reindex(order, target);
  return target;
};

const setEdge = (order: Order, from: number, to: number, bit: number): void => {
  let adj = order.edges.get(from);
  if (!adj) order.edges.set(from, (adj = new Map()));
  adj.set(to, bit);
};

/**
 * DFS from `start` along edges matching `mask` up to position `limit`.
 * Stops early when `target` is reached; when `pin` is true, also walks registered extensions and
 * materializes pins for positioned ones.
 * @internal
 */
export const collectReachable = (
  order: Order,
  start: number,
  mask: number,
  limit = Infinity,
  target = -1,
  pin = false
): Set<number> => {
  const visited = new Set([start]);

  for (const curr of visited) {
    if (pin) {
      const exts = extGroupsOf(curr);
      if (exts) {
        for (const ext of exts) {
          if (hasGroup(order, ext) && !hasEdge(order, curr, ext, EdgeBit.Pinned)) {
            pinGroup(order, ext);
          }
          visited.add(ext);
        }
      }
    }

    const adj = order.edges.get(curr);
    if (adj) {
      for (const [next, bits] of adj) {
        if (bits & mask && positionOf(order, next) <= limit) {
          visited.add(next);
          if (next === target) return visited;
        }
      }
    }
  }

  return visited;
};

/** True when `to` is `from` or reachable from `from` along edges matching `mask`. */
const reaches = (order: Order, from: number, to: number, mask: number): boolean => {
  if (from === to) return true;
  const adj = order.edges.get(from);
  return (
    !!adj &&
    (!!((adj.get(to) ?? 0) & mask) || collectReachable(order, from, mask, Infinity, to).has(to))
  );
};

/** Moves `moving` (kept in their current relative order) to just after `target`, or to the end when `target` is null. */
const moveAfter = (order: Order, moving: Set<number>, target: number | null): void => {
  const { moveListener, posList } = order;
  const groups: number[] = [];
  const rest: number[] = [];

  for (let i = 0; i < posList.length; i++) {
    const candidate = posList[i];
    (moving.has(candidate) ? groups : rest).push(candidate);
  }

  const layersBefore = __DEV__ ? layerOrder(order) : undefined;

  moveListener?.beforeMove(groups);

  rest.splice(target === null ? rest.length : rest.indexOf(target) + 1, 0, ...groups);
  order.posList = rest;
  order.sortedByKey = false;
  reindex(order, 0);

  moveListener?.afterMove(groups);

  if (__DEV__ && layersBefore !== undefined) {
    const layersAfter = layerOrder(order);
    if (layersAfter !== undefined && layersAfter.join() !== layersBefore.join()) {
      warnOnce(
        'order-layer-moved',
        `Reordering components changed the order of the cascade layers ${layersAfter.map(name => `"${name}"`).join(', ')}. Declare the order up front in a global style, for example "@layer ${layersAfter.join(', ')};", so it does not depend on component order.`
      );
    }
  }
};

/** True when `(outer, inner)` is already settled, upgrading an existing learned edge when `pinned` is true. */
const alreadySettled = (order: Order, outer: number, inner: number, pinned: boolean): boolean => {
  const adj = order.edges.get(inner);
  const bits = adj?.get(outer) ?? 0;
  if (!(bits & (pinned ? EdgeBit.Outer : EdgeBit.Outer | EdgeBit.Refused))) return false;
  if (pinned && bits === EdgeBit.Learned) adj?.set(outer, EdgeBit.Pinned);
  return true;
};

const learnEdge = (order: Order, outer: number, inner: number, pinned: boolean): LearnResult => {
  if (outer === inner || alreadySettled(order, outer, inner, pinned)) return 'settled';

  pinExtensions(order, outer);
  if (alreadySettled(order, outer, inner, pinned)) return 'settled';

  if (reaches(order, outer, inner, EdgeBit.Outer)) {
    if (!pinned || reaches(order, outer, inner, EdgeBit.Pinned)) {
      setEdge(order, inner, outer, EdgeBit.Refused);
      if (__DEV__) {
        warnOnce(
          'order-refused-edge',
          `"${nameOf(outer)}" wraps "${nameOf(inner)}" here, but their order is already fixed, so "${nameOf(outer)}" stays where it is. Raise the specificity of the one that should win.`,
          outer + '>' + inner
        );
      }
      return 'refused';
    }

    const members = new Set([inner]);
    for (const group of collectReachable(order, outer, EdgeBit.Outer)) {
      if (reaches(order, group, inner, EdgeBit.Outer)) members.add(group);
    }
    for (const group of members) {
      const adj = order.edges.get(group);
      if (!adj) continue;
      for (const [other, bits] of adj) {
        if (bits === EdgeBit.Learned && members.has(other)) adj.delete(other);
      }
      if (!adj.size) order.edges.delete(group);
    }
  }

  let innerPos = positionOf(order, inner);
  if (innerPos === -1) innerPos = insertByKey(order, inner);

  const outerPos = positionOf(order, outer);
  if (outerPos === -1) {
    insertByKey(order, outer, innerPos + 1, pinned);
  } else if (outerPos < innerPos) {
    moveAfter(order, collectReachable(order, outer, EdgeBit.Outer, innerPos), inner);
  }

  setEdge(order, inner, outer, pinned ? EdgeBit.Pinned : EdgeBit.Learned);
  if (__SERVER__) order.streamFlush?.onEdge(inner);

  return 'stored';
};

/** Groups currently mid-pin on the call stack, preventing re-entry from `pinExtensions` or cyclic `registerBase`. */
const pinning = new Set<number>();

/** Materialize a chain level's pin to its base in `order`, base first, before any other edge touches the level. @internal */
export const pinGroup = (order: Order, group: number): void => {
  const base = baseGroupOf(group);
  if (base === undefined || hasEdge(order, base, group, EdgeBit.Pinned) || pinning.has(group)) {
    return;
  }

  pinning.add(group);
  try {
    pinGroup(order, base);
    learnEdge(order, group, base, true);
  } finally {
    pinning.delete(group);
  }
};

/** Materialize pinned edges for every positioned extension reachable from `root` before checking or moving `root`. */
const pinExtensions = (order: Order, root: number): void => {
  if (hasExtensions() && (extGroupsOf(root) || order.edges.has(root))) {
    collectReachable(order, root, EdgeBit.Outer, Infinity, -1, true);
  }
};

/**
 * A group's rules arrive. Records the key when none is known yet (a shared id keeps its first),
 * and positions the group by key unless an edge already did. A chain level's pin to its base is
 * learned first, so the group sits right after the base whatever its key.
 * @internal
 */
export const placeGroup = (order: Order, group: number, key: number, kind: GroupKind): void => {
  recordKey(order, group, key, kind);
  if (hasGroup(order, group)) return;
  pinGroup(order, group);
  if (!hasGroup(order, group)) insertByKey(order, group);
};

/**
 * Adopt a group from a server tag block. An unpositioned group is appended (first rehydration, or
 * a component in late adoption) or placed by key (a global or keyframes group in late adoption); a
 * full block moves a positioned component group, with its carry set, to the end.
 * @internal
 */
export const adoptGroup = (
  order: Order,
  group: number,
  key: number,
  kind: GroupKind,
  full: boolean,
  late: boolean
): void => {
  recordKey(order, group, key, kind);

  if (!hasGroup(order, group)) {
    if (late && kind !== GROUP_KIND.component) insertByKey(order, group);
    else insertByKey(order, group, order.posList.length, !order.sortedByKey);
  } else if (full && kind === GROUP_KIND.component) {
    pinExtensions(order, group);
    moveAfter(order, collectReachable(order, group, EdgeBit.Outer), null);
  }
};

/**
 * Learn that `outer` must sit after `inner` (a wrapper after the component it wraps). Settled pairs
 * change nothing. A cycle refuses the closing edge so first-seen order stays.
 * @internal
 */
export const learnOrder = (order: Order, outer: number, inner: number): LearnResult => {
  if (outer === inner) return 'settled';
  pinGroup(order, outer);
  pinGroup(order, inner);
  return learnEdge(order, outer, inner, false);
};

/** Moves the group and its carry set to the end of the positions, or appends an unpositioned group. @internal */
export const moveToEnd = (order: Order, group: number): void => {
  if (hasGroup(order, group)) {
    pinExtensions(order, group);
    moveAfter(order, collectReachable(order, group, EdgeBit.Outer), null);
  } else {
    insertByKey(order, group, order.posList.length, !order.sortedByKey);
  }
};

/** A copy that shares no state with `order`; listener, streaming, and rehydration state are not copied. @internal */
export const cloneOrder = (order: Order): Order => {
  const edges = new Map<number, Map<number, number>>();
  for (const [from, adj] of order.edges) edges.set(from, new Map(adj));

  const copy: Order = {
    edges,
    keyOfArr: order.keyOfArr.slice(),
    posList: order.posList.slice(),
    posOf: order.posOf.length ? order.posOf.slice() : EMPTY_POS,
    rehydrated: false,
    sortedByKey: order.sortedByKey,
  };

  if (__DEV__ && order.layerGroups) {
    copy.layerGroups = new Map();
    for (const [name, groups] of order.layerGroups) copy.layerGroups.set(name, new Set(groups));
  }

  return copy;
};
