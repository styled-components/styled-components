import { expectLinearGrowth, expectQuadraticGrowth } from '../../test/growth';
import { resetWarnOnce } from '../../utils/warnOnce';
import {
  baseGroupOf,
  extGroupsOf,
  groupForId,
  registerBase,
  registerLabel,
  resetGroupIds,
} from '../GroupIDAllocator';
import {
  adoptGroup,
  cloneOrder,
  createOrder,
  EdgeBit,
  GROUP_KIND,
  type GroupKind,
  growUint32,
  hasEdge,
  hasGroup,
  hasKey,
  isSettled,
  keyOf,
  learnOrder,
  makeKey,
  moveToEnd,
  noteLayers,
  type Order,
  pinGroup,
  placeGroup,
  positionOf,
  resetOrder,
  serverSeqOf,
  TIER,
  type Tier,
} from '../Order';
import { createStreamFlush } from '../serverOrder';

const client = (group: number) => makeKey(TIER.client, group);

/** An order with every group placed by its own number, client tier, in the given arrival order. */
const orderOf = (...groups: number[]) => {
  const order = createOrder();
  for (const group of groups) placeGroup(order, group, client(group), GROUP_KIND.component);
  return order;
};

/** Count directed adjacency entries in `order.edges` matching `mask`. */
const countEdges = (order: Order, mask: number): number => {
  let count = 0;
  for (const adj of order.edges.values()) {
    for (const bits of adj.values()) {
      if ((bits & mask) !== 0) count++;
    }
  }
  return count;
};

const withServer = <T>(fn: () => T): T => {
  const globals = globalThis as unknown as { __SERVER__: boolean };
  const previous = globals.__SERVER__;
  globals.__SERVER__ = true;
  try {
    return fn();
  } finally {
    globals.__SERVER__ = previous;
  }
};

/**
 * I4: every stored edge holds in position order and the stored graph is acyclic.
 * Returns what is broken; empty when I4 holds.
 */
const violations = (order: Order) => {
  const broken: string[] = [];
  const at = (group: number) => positionOf(order, group);

  for (const [inner, adj] of order.edges) {
    for (const [outer, bits] of adj) {
      if (
        (bits & EdgeBit.Outer) !== 0 &&
        at(outer) >= 0 &&
        at(inner) >= 0 &&
        at(outer) < at(inner)
      ) {
        broken.push(`edge ${outer} after ${inner} broken`);
      }
    }
  }

  return broken;
};

let warn: jest.SpyInstance;

beforeEach(() => {
  resetGroupIds();
  resetWarnOnce();
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('serverSeqOf', () => {
  test.each<[string, number, number | undefined]>([
    ['a server key', makeKey(TIER.server, 7), 7],
    ['a server global key', makeKey(TIER.serverGlobal, 3), 3],
    ['a server key with seq 0', makeKey(TIER.server, 0), 0],
    ['a client key', makeKey(TIER.client, 7), undefined],
    ['a client global key', makeKey(TIER.clientGlobal, 7), undefined],
  ])('reads the seq of %s', (_title, key, expected) => {
    expect(serverSeqOf(key)).toBe(expected);
  });
});

describe('default placement', () => {
  type Arrival = [group: number, tier: Tier, seq: number, kind?: GroupKind];

  test.each<[string, Arrival[], number[]]>([
    [
      'sorts the four tiers server global, client global, server, client',
      [
        [1, TIER.client, 1],
        [2, TIER.server, 1],
        [3, TIER.clientGlobal, 1],
        [4, TIER.serverGlobal, 1],
      ],
      [4, 3, 2, 1],
    ],
    [
      'orders a tier by seq whatever the arrival order',
      [
        [1, TIER.client, 30],
        [2, TIER.client, 10],
        [3, TIER.client, 20],
      ],
      [2, 3, 1],
    ],
    [
      'puts keyframes in their graph global tier',
      [
        [1, TIER.client, 1],
        [2, TIER.clientGlobal, 9, GROUP_KIND.keyframes],
        [3, TIER.serverGlobal, 9, GROUP_KIND.keyframes],
        [4, TIER.clientGlobal, 5, GROUP_KIND.global],
      ],
      [3, 4, 2, 1],
    ],
    [
      'keeps arrival order for the same key',
      [
        [1, TIER.client, 7],
        [2, TIER.client, 7],
      ],
      [1, 2],
    ],
  ])('%s', (_title, arrivals, expected) => {
    const order = createOrder();
    for (const [group, tier, seq, kind = GROUP_KIND.component] of arrivals) {
      placeGroup(order, group, makeKey(tier, seq), kind);
    }

    expect(order.posList).toEqual(expected);
  });

  it('places by the greatest position among smaller keys when positions are not sorted by key', () => {
    const order = createOrder();
    placeGroup(order, 1, makeKey(TIER.client, 10), GROUP_KIND.component);
    placeGroup(order, 2, makeKey(TIER.client, 20), GROUP_KIND.component);
    learnOrder(order, 1, 2);
    expect(order.posList).toEqual([2, 1]);

    placeGroup(order, 3, makeKey(TIER.client, 15), GROUP_KIND.component);

    // Group 1 (key 10) is the last position among the smaller keys, so 3 follows it.
    expect(order.posList).toEqual([2, 1, 3]);
  });

  it('falls back from key-sorted placement after unsorted first-rehydration adoption', () => {
    const order = createOrder();
    adoptGroup(order, 2, makeKey(TIER.client, 20), GROUP_KIND.component, false, false);
    adoptGroup(order, 1, makeKey(TIER.client, 10), GROUP_KIND.component, false, false);
    expect(order.posList).toEqual([2, 1]);

    placeGroup(order, 3, makeKey(TIER.client, 15), GROUP_KIND.component);

    expect(order.posList).toEqual([2, 1, 3]);
  });

  it('falls back from key-sorted placement after streamFlush floorAfter breaks key order', () => {
    withServer(() => {
      const order = orderOf(5, 6);
      const stream = (order.streamFlush = createStreamFlush(order));
      stream.flushed.set(6, 'rules');

      placeGroup(order, 1, client(1), GROUP_KIND.component);
      expect(order.posList).toEqual([5, 6, 1]);

      placeGroup(order, 3, client(3), GROUP_KIND.component);

      expect(order.posList).toEqual([5, 6, 1, 3]);
    });
  });

  it('falls back from key-sorted placement after moveToEnd breaks key order', () => {
    const order = orderOf(10, 20, 30);
    moveToEnd(order, 10);
    expect(order.posList).toEqual([20, 30, 10]);

    placeGroup(order, 15, client(15), GROUP_KIND.component);

    expect(order.posList).toEqual([20, 30, 10, 15]);
  });

  it('places 3,000 reverse-ordered and interleaved groups accurately', () => {
    const count = 3000;
    const order = createOrder();
    for (let g = count; g >= 1; g--) {
      const tier = g % 2 === 0 ? TIER.clientGlobal : TIER.client;
      const kind = g % 2 === 0 ? GROUP_KIND.global : GROUP_KIND.component;
      placeGroup(order, g, makeKey(tier, g), kind);
    }

    expect(order.posList).toHaveLength(count);
    expect(order.posList[0]).toBe(2);
    expect(order.posList[count / 2 - 1]).toBe(count);
    expect(order.posList[count / 2]).toBe(1);
    expect(order.posList[count - 1]).toBe(count - 1);
    for (let i = 0; i < count; i++) {
      expect(positionOf(order, order.posList[i])).toBe(i);
    }
  });

  it('places groups arriving in order in linear time', () => {
    expectLinearGrowth(
      100_000,
      groups => groups,
      groups => {
        const order = createOrder();
        for (let g = 1; g <= groups; g++) {
          placeGroup(order, g, client(g), GROUP_KIND.component);
        }
      }
    );
  });

  it('places groups arriving in reverse order in quadratic time at worst', () => {
    expectQuadraticGrowth(
      3000,
      groups => groups,
      groups => {
        const order = createOrder();
        for (let g = groups; g >= 1; g--) {
          placeGroup(order, g, client(g), GROUP_KIND.component);
        }
      }
    );
  });

  it('keeps the first key a group arrives with, and its place', () => {
    const order = createOrder();
    placeGroup(order, 1, makeKey(TIER.server, 5), GROUP_KIND.component);
    placeGroup(order, 2, makeKey(TIER.client, 1), GROUP_KIND.component);

    placeGroup(order, 1, makeKey(TIER.client, 99), GROUP_KIND.component);

    expect(keyOf(order, 1)).toBe(makeKey(TIER.server, 5));
    expect(order.posList).toEqual([1, 2]);
  });

  it('reports a key only once one arrived', () => {
    const order = orderOf(1);

    expect(hasKey(order, 1)).toBe(true);
    expect(hasKey(order, 2)).toBe(false);
  });

  describe('on a server sheet that has flushed', () => {
    let previousServer: boolean;

    beforeEach(() => {
      const globals = globalThis as unknown as { __SERVER__: boolean };
      previousServer = globals.__SERVER__;
      globals.__SERVER__ = true;
    });

    afterEach(() => {
      (globalThis as unknown as { __SERVER__: boolean }).__SERVER__ = previousServer;
    });

    it('puts a component after the last flushed group whatever its key', () => {
      const order = orderOf(5, 6);
      const stream = (order.streamFlush = createStreamFlush(order));
      stream.flushed.set(6, 'rules');

      placeGroup(order, 1, client(1), GROUP_KIND.component);

      expect(order.posList).toEqual([5, 6, 1]);
    });

    it('still puts a component by its key when that is after the last flushed group', () => {
      const order = orderOf(1, 2, 6);
      const stream = (order.streamFlush = createStreamFlush(order));
      stream.flushed.set(2, 'rules');

      placeGroup(order, 4, client(4), GROUP_KIND.component);

      expect(order.posList).toEqual([1, 2, 4, 6]);
    });

    it.each([
      ['a global', GROUP_KIND.global],
      ['keyframes', GROUP_KIND.keyframes],
    ])('keeps key placement for %s', (_title, kind) => {
      const order = orderOf(5, 6);
      const stream = (order.streamFlush = createStreamFlush(order));
      stream.flushed.set(6, 'rules');

      placeGroup(order, 1, makeKey(TIER.clientGlobal, 1), kind);

      expect(order.posList).toEqual([1, 5, 6]);
    });

    it('clears attached stream state on reset', () => {
      const order = createOrder();
      const stream = (order.streamFlush = createStreamFlush(order));
      placeGroup(order, 1, makeKey(TIER.clientGlobal, 1), GROUP_KIND.global);
      placeGroup(order, 2, makeKey(TIER.clientGlobal, 2), GROUP_KIND.keyframes);
      stream.flushed.set(1, 'g');
      stream.edgeSeeds.add(1);

      resetOrder(order);

      expect(stream.flushed.size).toBe(0);
      expect(stream.edgeSeeds.size).toBe(0);

      placeGroup(order, 5, client(5), GROUP_KIND.component);
      stream.flushed.set(5, 'rules');
      placeGroup(order, 1, client(1), GROUP_KIND.component);
      placeGroup(order, 2, client(2), GROUP_KIND.component);

      expect(order.posList).toEqual([5, 1, 2]);
    });

    it('places a pinned extension after the last flushed group instead of right after its base', () => {
      const base = groupForId('Base');
      const unrelated = groupForId('Unrelated');
      const ext = groupForId('Ext');
      registerBase('Ext', 'Base');

      const order = createOrder();
      const stream = (order.streamFlush = createStreamFlush(order));
      placeGroup(order, base, client(base), GROUP_KIND.component);
      placeGroup(order, unrelated, client(unrelated), GROUP_KIND.component);
      stream.flushed.set(base, '.base {}');
      stream.flushed.set(unrelated, '.unrelated {}');

      placeGroup(order, ext, client(ext), GROUP_KIND.component);

      expect(order.posList).toEqual([base, unrelated, ext]);
    });

    it('places an unpositioned outer after the last flushed group when learning an edge', () => {
      const order = orderOf(1, 2);
      const stream = (order.streamFlush = createStreamFlush(order));
      stream.flushed.set(1, '.a {}');
      stream.flushed.set(2, '.b {}');

      learnOrder(order, 3, 1);

      expect(order.posList).toEqual([1, 2, 3]);
    });
  });
});

describe('learn', () => {
  it('moves the outer after the inner and stores the edge', () => {
    const order = orderOf(1, 2);

    expect(learnOrder(order, 1, 2)).toBe('stored');

    expect(order.posList).toEqual([2, 1]);
    expect(isSettled(order, 1, 2)).toBe(true);
  });

  it('moves nothing when the edge already holds', () => {
    const order = orderOf(1, 2);

    expect(learnOrder(order, 2, 1)).toBe('stored');

    expect(order.posList).toEqual([1, 2]);
  });

  it('skips a self edge', () => {
    const order = orderOf(1, 2);

    expect(learnOrder(order, 1, 1)).toBe('settled');

    expect(order.posList).toEqual([1, 2]);
    expect(countEdges(order, EdgeBit.Outer)).toBe(0);
  });

  it('skips an edge it already stores', () => {
    const order = orderOf(1, 2, 3);
    learnOrder(order, 1, 2);
    const positions = [...order.posList];

    expect(learnOrder(order, 1, 2)).toBe('settled');

    expect(order.posList).toEqual(positions);
  });

  it('moves the outer with every transitive outer positioned at or before the inner, keeping their order', () => {
    const order = orderOf(1, 2, 3, 4);
    learnOrder(order, 2, 1);

    // Group 2 is an outer of 1, so it goes along when 1 goes after 4.
    learnOrder(order, 1, 4);

    expect(order.posList).toEqual([3, 4, 1, 2]);
  });

  it('leaves an outer positioned after the inner where it is, with its own outers', () => {
    const order = orderOf(1, 2, 3, 4);
    learnOrder(order, 4, 1);
    learnOrder(order, 3, 1);

    learnOrder(order, 1, 2);

    // 1 passes 2, and 3 and 4 (outers of 1) sit after 2 already, so only 1 moves.
    expect(order.posList).toEqual([2, 1, 3, 4]);
  });

  it('positions an unpositioned outer right after the inner when its key precedes the inner', () => {
    const order = orderOf(2, 3);

    learnOrder(order, 1, 2);

    expect(order.posList).toEqual([2, 1, 3]);
  });

  it('positions an unpositioned outer by key when its key falls after the inner', () => {
    const inner = 1;
    const unrelated = 2;
    const outer = 3;
    const order = createOrder();
    placeGroup(order, unrelated, client(unrelated), GROUP_KIND.component);
    placeGroup(order, inner, client(inner), GROUP_KIND.component);

    learnOrder(order, outer, inner);
    placeGroup(order, outer, client(outer), GROUP_KIND.component);

    expect(order.posList).toEqual([inner, unrelated, outer]);
  });

  it('keeps a client outer after rehydrated server components instead of ahead of them', () => {
    const inner = 1;
    const card = 2;
    const clientOuter = 3;
    const order = createOrder();
    adoptGroup(order, inner, makeKey(TIER.server, 1), GROUP_KIND.component, false, false);
    adoptGroup(order, card, makeKey(TIER.server, 2), GROUP_KIND.component, false, false);

    learnOrder(order, clientOuter, inner);
    placeGroup(order, clientOuter, client(clientOuter), GROUP_KIND.component);

    expect(order.posList).toEqual([inner, card, clientOuter]);
  });

  it('keeps streamFlush floorAfter ordering when a bottom-up outer is pushed out of key order', () => {
    withServer(() => {
      const order = orderOf(1, 5, 6);
      const stream = (order.streamFlush = createStreamFlush(order));
      stream.flushed.set(6, '.f {}');

      learnOrder(order, 3, 1);

      expect(order.posList).toEqual([1, 5, 6, 3]);

      placeGroup(order, 4, client(4), GROUP_KIND.component);
      expect(order.posList).toEqual([1, 5, 6, 3, 4]);
    });
  });

  it('gives an unpositioned inner default placement, then moves the outer after it', () => {
    const order = orderOf(1);

    learnOrder(order, 1, 7);

    expect(order.posList).toEqual([7, 1]);
  });

  it('gives an edge-positioned group its key when its rules arrive, without moving it', () => {
    const order = orderOf(1, 2);
    learnOrder(order, 7, 1);
    expect(hasKey(order, 7)).toBe(false);

    placeGroup(order, 7, makeKey(TIER.serverGlobal, 1), GROUP_KIND.component);

    expect(keyOf(order, 7)).toBe(makeKey(TIER.serverGlobal, 1));
    expect(order.posList).toEqual([1, 2, 7]);
  });

  describe('edge seeds', () => {
    let previousServer: boolean;

    beforeEach(() => {
      const globals = globalThis as unknown as { __SERVER__: boolean };
      previousServer = globals.__SERVER__;
      globals.__SERVER__ = true;
    });

    afterEach(() => {
      (globalThis as unknown as { __SERVER__: boolean }).__SERVER__ = previousServer;
    });

    it.each([
      ['both endpoints flushed', [1, 2]],
      ['only the outer flushed', [2]],
      ['only the inner flushed', [1]],
      ['another group flushed', [3]],
    ])('collects the inner after a flush when %s', (_title, flushed) => {
      const order = orderOf(1, 2, 3);
      const stream = (order.streamFlush = createStreamFlush(order));
      for (const group of flushed) stream.flushed.set(group, 'x');

      learnOrder(order, 2, 1);

      expect([...stream.edgeSeeds]).toEqual([1]);
    });

    it('collects nothing before the first flush', () => {
      const order = orderOf(1, 2, 3);
      const stream = (order.streamFlush = createStreamFlush(order));

      learnOrder(order, 2, 1);

      expect([...stream.edgeSeeds]).toEqual([]);
    });
  });
});

describe('cycle rule', () => {
  it('refuses a cycle when a learned path closes it, keeping first-seen order and stored edges', () => {
    const order = orderOf(1, 2);
    learnOrder(order, 2, 1);

    expect(learnOrder(order, 1, 2)).toBe('refused');

    expect(hasEdge(order, 1, 2, EdgeBit.Learned)).toBe(true);
    expect(hasEdge(order, 2, 1, EdgeBit.Refused)).toBe(true);
    expect(order.posList).toEqual([1, 2]);
    expect(isSettled(order, 1, 2)).toBe(true);
    expect(isSettled(order, 2, 1)).toBe(true);
    expect(violations(order)).toEqual([]);
  });

  it('keeps first-seen order even when the first edge ran against key order', () => {
    const order = orderOf(1, 2);
    learnOrder(order, 1, 2);
    expect(order.posList).toEqual([2, 1]);

    expect(learnOrder(order, 2, 1)).toBe('refused');

    expect(order.posList).toEqual([2, 1]);
    expect(violations(order)).toEqual([]);
  });

  it('refuses a cycle through a pinned-only path', () => {
    const base = groupForId('Base');
    const extension = groupForId('Extension');
    registerBase('Extension', 'Base');
    const order = createOrder();
    placeGroup(order, base, client(base), GROUP_KIND.component);
    placeGroup(order, extension, client(extension), GROUP_KIND.component);
    expect(hasEdge(order, base, extension, EdgeBit.Pinned)).toBe(true);

    expect(learnOrder(order, base, extension)).toBe('refused');

    expect(order.posList).toEqual([base, extension]);
    expect(isSettled(order, base, extension)).toBe(true);
    expect(violations(order)).toEqual([]);
  });

  it('settles a later learn in either direction after a refused cycle and moves nothing', () => {
    const order = orderOf(1, 2, 3);
    learnOrder(order, 2, 1);
    learnOrder(order, 1, 2);

    expect(learnOrder(order, 2, 1)).toBe('settled');
    expect(learnOrder(order, 1, 2)).toBe('settled');
    expect(order.posList).toEqual([1, 2, 3]);
  });

  describe('a 3-cycle', () => {
    // The closing edge is the one learned last; the first two edges stay in place.
    test.each<[string, Array<[number, number]>, number[]]>([
      [
        '1 after 3 closes it',
        [
          [2, 1],
          [3, 2],
          [1, 3],
        ],
        [1, 2, 3],
      ],
      [
        '3 after 2 closes it',
        [
          [1, 3],
          [2, 1],
          [3, 2],
        ],
        [3, 1, 2],
      ],
      [
        '2 after 1 closes it',
        [
          [3, 2],
          [1, 3],
          [2, 1],
        ],
        [2, 3, 1],
      ],
    ])(
      'refuses the closing edge and preserves the first two when %s',
      (_title, edges, expected) => {
        const order = orderOf(1, 2, 3);

        const results = edges.map(([outer, inner]) => learnOrder(order, outer, inner));

        expect(results).toEqual(['stored', 'stored', 'refused']);
        expect(order.posList).toEqual(expected);
        expect(violations(order)).toEqual([]);
      }
    );
  });

  describe('carry sets', () => {
    it('moves a group with its stored outers in moveToEnd', () => {
      const order = orderOf(1, 2, 3);
      learnOrder(order, 2, 1);

      moveToEnd(order, 1);

      expect(order.posList).toEqual([3, 1, 2]);
      expect(violations(order)).toEqual([]);
    });

    it('moves only the outer when it has no further outers', () => {
      const order = orderOf(1, 2, 3);
      learnOrder(order, 2, 1);

      moveToEnd(order, 2);

      expect(order.posList).toEqual([1, 3, 2]);
    });

    it('appends an unpositioned group', () => {
      const order = orderOf(1, 2);

      moveToEnd(order, 9);

      expect(order.posList).toEqual([1, 2, 9]);
    });
  });

  describe('refused edges settle', () => {
    it('settles an edge refused by a learned cycle, and a second learn changes nothing', () => {
      const order = orderOf(1, 2, 3);
      learnOrder(order, 2, 1);
      expect(isSettled(order, 1, 2)).toBe(false);

      expect(learnOrder(order, 1, 2)).toBe('refused');
      const positions = [...order.posList];

      expect(isSettled(order, 1, 2)).toBe(true);
      expect(learnOrder(order, 1, 2)).toBe('settled');
      expect(order.posList).toEqual(positions);
    });

    it('settles an edge refused by a pinned-only cycle', () => {
      const base = groupForId('Base');
      const extension = groupForId('Extension');
      registerBase('Extension', 'Base');
      const order = createOrder();
      placeGroup(order, base, client(base), GROUP_KIND.component);
      placeGroup(order, extension, client(extension), GROUP_KIND.component);

      expect(learnOrder(order, base, extension)).toBe('refused');
      expect(learnOrder(order, base, extension)).toBe('settled');
      expect(isSettled(order, base, extension)).toBe(true);
    });

    it('settles stored and refused edges, and nothing else', () => {
      const order = orderOf(1, 2, 3, 4);
      learnOrder(order, 1, 2);
      learnOrder(order, 2, 3);
      learnOrder(order, 3, 2);

      expect(isSettled(order, 1, 2)).toBe(true);
      expect(isSettled(order, 3, 2)).toBe(true);
      expect(isSettled(order, 2, 3)).toBe(true);
      expect(isSettled(order, 4, 1)).toBe(false);
      expect(isSettled(order, 1, 4)).toBe(false);
    });
  });

  describe('warnings', () => {
    it('warns once for a refused learned cycle, naming both components', () => {
      const alpha = groupForId('Alpha');
      const beta = groupForId('Beta');
      const order = createOrder();
      placeGroup(order, alpha, client(alpha), GROUP_KIND.component);
      placeGroup(order, beta, client(beta), GROUP_KIND.component);
      learnOrder(order, beta, alpha);

      learnOrder(order, alpha, beta);
      learnOrder(order, alpha, beta);

      expect(warn.mock.calls.map(call => call[0])).toEqual([
        '[sc] "Alpha" wraps "Beta" here, but their order is already fixed, so "Alpha" stays where it is. Raise the specificity of the one that should win.',
      ]);
    });

    it('warns once for a refused pinned cycle, naming both components', () => {
      const base = groupForId('Base');
      const extension = groupForId('Extension');
      registerBase('Extension', 'Base');
      const order = createOrder();
      placeGroup(order, base, client(base), GROUP_KIND.component);
      placeGroup(order, extension, client(extension), GROUP_KIND.component);

      learnOrder(order, base, extension);
      learnOrder(order, base, extension);

      expect(warn.mock.calls.map(call => call[0])).toEqual([
        '[sc] "Base" wraps "Extension" here, but their order is already fixed, so "Base" stays where it is. Raise the specificity of the one that should win.',
      ]);
    });

    it('names a component by its label when it has one, and by its id when it has none', () => {
      const card = groupForId('sc-card');
      const button = groupForId('sc-button');
      const plain = groupForId('sc-plain');
      registerLabel('sc-card', 'Card');
      registerLabel('sc-button', 'Button');
      const order = createOrder();
      for (const group of [card, button, plain]) {
        placeGroup(order, group, client(group), GROUP_KIND.component);
      }
      learnOrder(order, button, card);
      learnOrder(order, card, button);
      registerBase('sc-plain', 'sc-card');
      learnOrder(order, card, plain);
      learnOrder(order, card, plain);

      expect(warn.mock.calls.map(call => call[0])).toEqual([
        '[sc] "Card" wraps "Button" here, but their order is already fixed, so "Card" stays where it is. Raise the specificity of the one that should win.',
        '[sc] "Card" wraps "sc-plain" here, but their order is already fixed, so "Card" stays where it is. Raise the specificity of the one that should win.',
      ]);
    });

    it('stays silent in a production build', () => {
      const alpha = groupForId('Alpha');
      const beta = groupForId('Beta');
      const order = createOrder();
      placeGroup(order, alpha, client(alpha), GROUP_KIND.component);
      placeGroup(order, beta, client(beta), GROUP_KIND.component);
      learnOrder(order, beta, alpha);
      (global as { __DEV__: boolean }).__DEV__ = false;

      try {
        learnOrder(order, alpha, beta);
      } finally {
        (global as { __DEV__: boolean }).__DEV__ = true;
      }

      expect(warn).not.toHaveBeenCalled();
    });
  });
});

describe('pins first', () => {
  it('learns a chain level pin to its base before any other edge touches it', () => {
    const base = groupForId('Base');
    const middle = groupForId('Middle');
    const top = groupForId('Top');
    const other = groupForId('Other');
    registerBase('Middle', 'Base');
    registerBase('Top', 'Middle');
    const order = createOrder();
    placeGroup(order, other, client(other), GROUP_KIND.component);

    // `Other` wraps `Top`, which is not positioned yet: the chain's pins come first, base first.
    learnOrder(order, other, top);

    expect(order.posList).toEqual([base, middle, top, other]);
    expect(hasEdge(order, base, middle, EdgeBit.Pinned)).toBe(true);
    expect(hasEdge(order, middle, top, EdgeBit.Pinned)).toBe(true);
    expect(hasEdge(order, top, other, EdgeBit.Learned)).toBe(true);
    expect(hasEdge(order, top, other, EdgeBit.Pinned)).toBe(false);
  });

  it('positions a chain extension right after its base when its rules arrive first', () => {
    const base = groupForId('Base');
    const extension = groupForId('Extension');
    const other = groupForId('Other');
    registerBase('Extension', 'Base');
    const order = createOrder();
    placeGroup(order, base, client(base), GROUP_KIND.component);
    placeGroup(order, other, client(other), GROUP_KIND.component);

    placeGroup(order, extension, makeKey(TIER.serverGlobal, 1), GROUP_KIND.component);

    // The pin beats the extension's own key.
    expect(order.posList).toEqual([base, extension, other]);
  });

  it('keeps a pin that runs against keys when a dynamic learn closes a cycle through it', () => {
    const base = groupForId('Base');
    const extension = groupForId('Extension');
    const other = groupForId('Other');
    registerBase('Extension', 'Base');
    const order = createOrder();
    placeGroup(order, base, makeKey(TIER.client, 10), GROUP_KIND.component);
    placeGroup(order, extension, makeKey(TIER.server, 5), GROUP_KIND.component);
    placeGroup(order, other, makeKey(TIER.server, 7), GROUP_KIND.component);
    expect(order.posList).toEqual([base, extension, other]);
    learnOrder(order, other, extension);

    expect(learnOrder(order, base, other)).toBe('refused');

    expect(order.posList).toEqual([base, extension, other]);
    expect(hasEdge(order, base, extension, EdgeBit.Pinned)).toBe(true);
    expect(violations(order)).toEqual([]);
  });

  it('carries rehydrated extensions when their base moves in learn', () => {
    const base = groupForId('Base');
    const sub = groupForId('Sub');
    const other = groupForId('Other');
    const order = createOrder();
    adoptGroup(order, base, client(base), GROUP_KIND.component, false, false);
    adoptGroup(order, sub, client(sub), GROUP_KIND.component, false, false);
    adoptGroup(order, other, client(other), GROUP_KIND.component, false, false);
    registerBase('Sub', 'Base');

    learnOrder(order, base, other);

    expect(order.posList).toEqual([other, base, sub]);
    expect(violations(order)).toEqual([]);
  });

  it('carries rehydrated extensions when their base moves in moveToEnd', () => {
    const base = groupForId('Base');
    const sub = groupForId('Sub');
    const other = groupForId('Other');
    const order = createOrder();
    adoptGroup(order, base, client(base), GROUP_KIND.component, false, false);
    adoptGroup(order, sub, client(sub), GROUP_KIND.component, false, false);
    adoptGroup(order, other, client(other), GROUP_KIND.component, false, false);
    registerBase('Sub', 'Base');

    moveToEnd(order, base);

    expect(order.posList).toEqual([other, base, sub]);
    expect(violations(order)).toEqual([]);
  });

  it('carries rehydrated extensions of a moved outer transitively', () => {
    const other = groupForId('Other');
    const base = groupForId('Base');
    const sub = groupForId('Sub');
    const late = groupForId('Late');
    const order = createOrder();
    adoptGroup(order, other, client(other), GROUP_KIND.component, false, false);
    adoptGroup(order, base, client(base), GROUP_KIND.component, false, false);
    adoptGroup(order, sub, client(sub), GROUP_KIND.component, false, false);
    adoptGroup(order, late, client(late), GROUP_KIND.component, false, false);
    registerBase('Sub', 'Base');
    learnOrder(order, base, other);

    learnOrder(order, other, late);

    expect(order.posList).toEqual([late, other, base, sub]);
    expect(violations(order)).toEqual([]);
  });

  it('updates extension lookup and repins via pinGroup when registerBase changes a base', () => {
    const base1 = groupForId('Base1');
    const base2 = groupForId('Base2');
    const sub = groupForId('Sub');
    const order = orderOf(base1, base2, sub);
    registerBase('Sub', 'Base1');
    pinGroup(order, sub);
    expect(extGroupsOf(base1)?.has(sub)).toBe(true);
    expect(hasEdge(order, base1, sub, EdgeBit.Pinned)).toBe(true);

    registerBase('Sub', 'Base2');
    pinGroup(order, sub);

    expect(extGroupsOf(base1)).toBeUndefined();
    expect(extGroupsOf(base2)?.has(sub)).toBe(true);
    expect(hasEdge(order, base2, sub, EdgeBit.Pinned)).toBe(true);
  });

  it('catches a cycle through a late-registered rehydrated extension without displacing globals', () => {
    const globalGroup = groupForId('sc-global-g');
    const outer = groupForId('Outer');
    const sub = groupForId('Sub');
    const inner = groupForId('Inner');
    const order = createOrder();
    adoptGroup(
      order,
      globalGroup,
      makeKey(TIER.clientGlobal, globalGroup),
      GROUP_KIND.global,
      false,
      false
    );
    adoptGroup(order, outer, client(outer), GROUP_KIND.component, false, false);
    adoptGroup(order, sub, client(sub), GROUP_KIND.component, false, false);
    adoptGroup(order, inner, client(inner), GROUP_KIND.component, false, false);
    expect(learnOrder(order, inner, sub)).toBe('stored');

    registerBase('Sub', 'Outer');

    expect(learnOrder(order, outer, inner)).toBe('refused');
    expect(order.posList[0]).toBe(globalGroup);
    expect(hasEdge(order, inner, outer, EdgeBit.Outer)).toBe(false);
    expect(violations(order)).toEqual([]);
  });

  it('materializes an unpositioned empty base with a positioned extension before checking cycles (Case A)', () => {
    const sub = groupForId('Sub');
    const inner = groupForId('Inner');
    const base = groupForId('Base');
    const order = createOrder();
    adoptGroup(order, sub, client(sub), GROUP_KIND.component, false, false);
    adoptGroup(order, inner, client(inner), GROUP_KIND.component, false, false);
    expect(learnOrder(order, inner, sub)).toBe('stored');

    registerBase('Sub', 'Base');

    expect(learnOrder(order, base, inner)).toBe('refused');
    expect(hasEdge(order, base, sub, EdgeBit.Pinned)).toBe(true);
    expect(violations(order)).toEqual([]);
  });

  it('honors a late pin over a pre-existing learned cycle and keeps pinned in sync (Case D)', () => {
    const subB = groupForId('SubB');
    const a = groupForId('A');
    const b = groupForId('B');
    const order = createOrder();
    adoptGroup(order, subB, makeKey(TIER.server, 1), GROUP_KIND.component, false, false);
    adoptGroup(order, a, makeKey(TIER.client, 2), GROUP_KIND.component, false, false);
    adoptGroup(order, b, makeKey(TIER.client, 3), GROUP_KIND.component, false, false);
    expect(learnOrder(order, a, subB)).toBe('stored');
    expect(learnOrder(order, b, a)).toBe('stored');

    registerBase('SubB', 'B');
    pinGroup(order, subB);

    expect(hasEdge(order, b, subB, EdgeBit.Pinned)).toBe(true);
    expect(order.posList).toEqual([a, b, subB]);
    expect(violations(order)).toEqual([]);
  });

  it('honors a late pin even after an earlier dynamic learn in the same direction was refused', () => {
    const subB = groupForId('SubB');
    const a = groupForId('A');
    const b = groupForId('B');
    const order = orderOf(subB, a, b);
    expect(learnOrder(order, a, subB)).toBe('stored');
    expect(learnOrder(order, b, a)).toBe('stored');
    expect(learnOrder(order, subB, b)).toBe('refused');

    registerBase('SubB', 'B');
    pinGroup(order, subB);

    expect(hasEdge(order, b, subB, EdgeBit.Pinned)).toBe(true);
    expect(order.posList).toEqual([a, b, subB]);
    expect(violations(order)).toEqual([]);
  });

  it('ignores self-extension in registerBase and never inserts a self-loop in edges (Case E)', () => {
    const same = groupForId('Same');
    const order = orderOf(same);

    registerBase('Same', 'Same');
    pinGroup(order, same);

    expect(baseGroupOf(same)).toBeUndefined();
    expect(extGroupsOf(same)).toBeUndefined();
    expect(hasEdge(order, same, same, EdgeBit.Outer)).toBe(false);
    expect(hasEdge(order, same, same, EdgeBit.Pinned)).toBe(false);
    expect(violations(order)).toEqual([]);
  });

  it('upgrades a pre-existing learned edge to pinned on late registerBase', () => {
    const b = groupForId('B');
    const subB = groupForId('SubB');
    const order = createOrder();
    adoptGroup(order, b, client(b), GROUP_KIND.component, false, false);
    adoptGroup(order, subB, client(subB), GROUP_KIND.component, false, false);
    expect(learnOrder(order, subB, b)).toBe('stored');
    expect(hasEdge(order, b, subB, EdgeBit.Learned)).toBe(true);
    expect(hasEdge(order, b, subB, EdgeBit.Pinned)).toBe(false);

    registerBase('SubB', 'B');
    pinGroup(order, subB);

    expect(hasEdge(order, b, subB, EdgeBit.Pinned)).toBe(true);
    expect(hasEdge(order, b, subB, EdgeBit.Learned)).toBe(false);
    expect(violations(order)).toEqual([]);
  });

  it('detects uppercase @LAYER rules in noteLayers when reordering changes layer order', () => {
    const second = groupForId('Second');
    const first = groupForId('First');
    const order = orderOf(second, first);
    noteLayers(order, second, '@LAYER b { .b { color: red; } }');
    noteLayers(order, first, '@Layer a { .a { color: blue; } }');
    noteLayers(order, first, '@layer-custom ignored { .c {} }');

    learnOrder(order, second, first);

    expect(warn.mock.calls.map(call => call[0])).toEqual([
      '[sc] Reordering components changed the order of the cascade layers "a", "b". Declare the order up front in a global style, for example "@layer a, b;", so it does not depend on component order.',
    ]);
  });
});

describe('adoptGroup', () => {
  it('keeps a late full-block global before client components while moving full-block components', () => {
    const g1 = groupForId('sc-global-1');
    const g2 = groupForId('sc-global-2');
    const c1 = groupForId('C1');
    const clientD = groupForId('ClientD');
    const order = createOrder();
    adoptGroup(order, g2, makeKey(TIER.clientGlobal, 2), GROUP_KIND.global, false, false);
    adoptGroup(order, c1, makeKey(TIER.server, 1), GROUP_KIND.component, false, false);
    placeGroup(order, clientD, makeKey(TIER.client, 1), GROUP_KIND.component);

    adoptGroup(order, g1, makeKey(TIER.serverGlobal, 1), GROUP_KIND.global, false, true);
    adoptGroup(order, g2, makeKey(TIER.clientGlobal, 2), GROUP_KIND.global, true, true);
    adoptGroup(order, c1, makeKey(TIER.server, 1), GROUP_KIND.component, true, true);

    expect(order.posList).toEqual([g1, g2, clientD, c1]);
  });
});

describe('enumeration gate', () => {
  type Op = ['K', number] | ['F', number] | ['L', number, number];

  const learnOps = (groups: number) => {
    const ops: Op[] = [];
    for (let outer = 1; outer <= groups; outer++) {
      for (let inner = 1; inner <= groups; inner++) {
        if (outer !== inner) ops.push(['L', outer, inner]);
      }
    }
    return ops;
  };
  const groupOps = (groups: number, kind: 'F' | 'K') =>
    Array.from({ length: groups }, (_, index): Op => [kind, index + 1]);

  const apply = (order: Order, op: Op) => {
    if (op[0] === 'L') learnOrder(order, op[1], op[2]);
    else if (op[0] === 'F') moveToEnd(order, op[1]);
    else if (!hasGroup(order, op[1])) placeGroup(order, op[1], client(op[1]), GROUP_KIND.component);
  };

  /** Runs one sequence and returns the sequence whole with the broken invariants after the first failing operation. */
  const run = (sequence: readonly Op[], groups: number, prePlace: boolean) => {
    const order = createOrder();
    if (prePlace) {
      for (let group = 1; group <= groups; group++) {
        placeGroup(order, group, client(group), GROUP_KIND.component);
      }
    }

    for (let step = 0; step < sequence.length; step++) {
      apply(order, sequence[step]);
      const broken = violations(order);
      if (broken.length > 0) {
        return `${sequence.map(op => op.join('')).join(' ')} broke at step ${step + 1}: ${broken.join('; ')} (positions ${order.posList.join(',')})`;
      }
    }

    return undefined;
  };

  const everySequence = function* (ops: readonly Op[], depth: number): Generator<Op[]> {
    const counters = new Array<number>(depth).fill(0);
    for (;;) {
      yield counters.map(index => ops[index]);
      let digit = depth - 1;
      while (digit >= 0 && ++counters[digit] === ops.length) counters[digit--] = 0;
      if (digit < 0) return;
    }
  };

  /** mulberry32: a fixed seed gives the same sample every run. */
  const seeded = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const sampleOf = function* (ops: readonly Op[], depth: number, count: number, seed: number) {
    const random = seeded(seed);
    for (let n = 0; n < count; n++) {
      yield Array.from({ length: depth }, () => ops[Math.floor(random() * ops.length)]);
    }
  };

  it('holds I4 after every operation of every E1 and E2 sequence and a fixed sample of E4 and E5', () => {
    const counts: Record<string, number> = {};
    const failures: string[] = [];
    const gate = (label: string, sequences: Iterable<Op[]>, groups: number, prePlace: boolean) => {
      counts[label] = 0;
      for (const sequence of sequences) {
        counts[label]++;
        const failure = run(sequence, groups, prePlace);
        if (failure !== undefined) {
          failures.push(`${label}: ${failure}`);
          return;
        }
      }
    };

    gate('E1', everySequence(learnOps(4), 4), 4, true);
    gate('E2', everySequence(learnOps(3), 6), 3, true);
    gate('E4', sampleOf([...learnOps(4), ...groupOps(4, 'K')], 5, 50000, 4), 4, false);
    gate('E5', sampleOf([...learnOps(4), ...groupOps(4, 'F')], 5, 50000, 5), 4, true);

    expect(failures).toEqual([]);
    expect(counts).toEqual({ E1: 20736, E2: 46656, E4: 50000, E5: 50000 });
  });

  it('holds I4, bijection, and pinned sync across 500 randomized upfront and late registerBase trials', () => {
    const random = seeded(0x5c07de2);
    const trials = 500;
    const failures: string[] = [];

    const checkInvariants = (order: Order): string[] => {
      const broken = violations(order);
      let positionedCount = 0;
      for (let g = 0; g < order.posOf.length; g++) {
        if (order.posOf[g] !== 0) positionedCount++;
      }
      if (order.posList.length !== positionedCount) {
        broken.push(`posList/posOf size mismatch (${order.posList.length} vs ${positionedCount})`);
      }
      for (let i = 0; i < order.posList.length; i++) {
        if (positionOf(order, order.posList[i]) !== i) {
          broken.push(`posOf mismatch at index ${i}`);
        }
      }
      for (const [inner, adj] of order.edges) {
        for (const [outer, bits] of adj) {
          if ((bits & EdgeBit.Outer) !== 0) {
            if (outer === inner) broken.push(`self-edge on ${outer}`);
            if (positionOf(order, outer) < 0 || positionOf(order, inner) < 0) {
              broken.push(`unpositioned edge ${outer} after ${inner}`);
            }
          }
        }
      }
      return broken;
    };

    const ids = ['sc-global-g', 'C1', 'C2', 'C3', 'C4', 'C5'];
    for (let trial = 0; trial < trials; trial++) {
      resetGroupIds();
      const groups = ids.map(id => groupForId(id));
      const keys = groups.map((g, i) => {
        if (i === 0) {
          return makeKey(random() < 0.5 ? TIER.serverGlobal : TIER.clientGlobal, 1);
        }
        return makeKey(random() < 0.5 ? TIER.server : TIER.client, Math.floor(random() * 6) + 1);
      });
      const order = createOrder();
      const log: string[] = [];

      // Half of the trials register 1-2 upfront extensions before any order ops.
      if (trial % 2 === 0) {
        const count = 1 + Math.floor(random() * 2);
        for (let k = 0; k < count; k++) {
          const child = 1 + Math.floor(random() * 5);
          const parent = 1 + Math.floor(random() * 5);
          registerBase(ids[child], ids[parent]);
          log.push(`reg(${child},${parent})`);
        }
      }

      for (let step = 0; step < 24; step++) {
        const roll = random();
        if (roll < 0.2) {
          const idx = Math.floor(random() * ids.length);
          const kind = idx === 0 ? GROUP_KIND.global : GROUP_KIND.component;
          const full = random() < 0.3;
          const late = random() < 0.4;
          adoptGroup(order, groups[idx], keys[idx], kind, full, late);
          log.push(`adopt(${idx},${full ? 'f' : ''}${late ? 'l' : ''})`);
        } else if (roll < 0.35) {
          const idx = Math.floor(random() * ids.length);
          const kind = idx === 0 ? GROUP_KIND.global : GROUP_KIND.component;
          placeGroup(order, groups[idx], keys[idx], kind);
          log.push(`place(${idx})`);
        } else if (roll < 0.72) {
          const outer = 1 + Math.floor(random() * 5);
          const inner = 1 + Math.floor(random() * 5);
          learnOrder(order, groups[outer], groups[inner]);
          log.push(`learn(${outer},${inner})`);
        } else if (roll < 0.84) {
          const child = 1 + Math.floor(random() * 5);
          const parent = 1 + Math.floor(random() * 5);
          registerBase(ids[child], ids[parent]);
          log.push(`reg(${child},${parent})`);
        } else if (roll < 0.93) {
          const idx = 1 + Math.floor(random() * 5);
          pinGroup(order, groups[idx]);
          log.push(`pin(${idx})`);
        } else {
          const idx = 1 + Math.floor(random() * 5);
          moveToEnd(order, groups[idx]);
          log.push(`end(${idx})`);
        }

        const broken = checkInvariants(order);
        if (broken.length > 0) {
          failures.push(`trial ${trial} step ${step + 1} [${log.join(' ')}]: ${broken.join('; ')}`);
          break;
        }
      }

      if (failures.length >= 5) break;
    }

    expect(failures).toEqual([]);
  });
});

describe('the review sequences', () => {
  // Sequences that broke I4 under the earlier rules; each ends I4-clean under cycle refusal.
  test.each<[string, Array<[outer: number, inner: number]>, number[]]>([
    [
      'review sequence 1: 1 after 2 twice, 2 after 1, 1 after 3',
      [
        [1, 2],
        [1, 2],
        [2, 1],
        [1, 3],
      ],
      [2, 3, 1, 4],
    ],
    [
      'review sequence 2: 1 after 2 twice, 2 after 1, 1 after 4',
      [
        [1, 2],
        [1, 2],
        [2, 1],
        [1, 4],
      ],
      [2, 3, 4, 1],
    ],
    [
      'review sequence 3: 1 after 2, 1 after 3, 2 after 1, 1 after 4',
      [
        [1, 2],
        [1, 3],
        [2, 1],
        [1, 4],
      ],
      [2, 3, 4, 1],
    ],
    [
      'review sequence 4: 1 after 2 three times, 1 after 3, 3 after 2, 2 after 1',
      [
        [1, 2],
        [1, 2],
        [1, 2],
        [1, 3],
        [3, 2],
        [2, 1],
      ],
      [2, 3, 1, 4],
    ],
  ])('%s', (_title, edges, expected) => {
    const order = orderOf(1, 2, 3, 4);

    for (const [outer, inner] of edges) {
      learnOrder(order, outer, inner);
      expect(violations(order)).toEqual([]);
    }

    expect(order.posList).toEqual(expected);
  });
});

describe('cloneOrder', () => {
  it('deep-copies dense arrays, edges, and layerGroups independently', () => {
    const base = groupForId('Base');
    const ext = groupForId('Ext');
    const a = groupForId('A');
    const b = groupForId('B');
    const c = groupForId('C');
    registerBase('Ext', 'Base');
    const order = createOrder();
    placeGroup(order, base, client(base), GROUP_KIND.component);
    placeGroup(order, ext, client(ext), GROUP_KIND.component);
    placeGroup(order, a, client(a), GROUP_KIND.component);
    placeGroup(order, b, client(b), GROUP_KIND.component);
    learnOrder(order, b, a);
    learnOrder(order, a, b);
    learnOrder(order, base, ext);
    noteLayers(order, a, '@layer alpha { .a {} }');

    const copy = cloneOrder(order);

    expect(copy.posList).toEqual(order.posList);
    expect(countEdges(copy, EdgeBit.Learned)).toBe(1);
    expect(countEdges(copy, EdgeBit.Pinned)).toBe(1);
    expect(countEdges(copy, EdgeBit.Refused)).toBe(2);
    expect(hasEdge(copy, base, ext, EdgeBit.Pinned)).toBe(true);
    expect(hasEdge(copy, ext, base, EdgeBit.Refused)).toBe(true);
    expect(hasEdge(copy, b, a, EdgeBit.Refused)).toBe(true);
    expect(copy.layerGroups?.has('alpha')).toBe(true);

    placeGroup(copy, c, makeKey(TIER.serverGlobal, 1), GROUP_KIND.global);
    learnOrder(copy, a, c);
    noteLayers(copy, c, '@layer beta { .c {} }');

    expect(hasGroup(order, c)).toBe(false);
    expect(hasKey(order, c)).toBe(false);
    expect(isSettled(order, a, c)).toBe(false);
    expect(order.layerGroups?.has('beta')).toBe(false);
    expect(hasGroup(copy, c)).toBe(true);
    expect(isSettled(copy, a, c)).toBe(true);
  });

  it('reuses the empty posOf backing buffer when cloning an empty order', () => {
    const empty = createOrder();
    const copy = cloneOrder(empty);

    expect(copy.posOf).toBe(empty.posOf);
    expect(copy.posOf.length).toBe(0);
  });
});

describe('growUint32', () => {
  it('throws styled error 16 before growing past 0x3fffffff', () => {
    expect(() => growUint32(new Uint32Array(16), 1 << 29)).toThrow(/Reached the limit/);
  });
});
