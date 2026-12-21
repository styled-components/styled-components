/** @jest-environment node */
import { makeGroupedTag } from '../GroupedTag';
import {
  createOrder,
  GROUP_KIND,
  learnOrder,
  makeKey,
  type Order,
  placeGroup,
  TIER,
} from '../Order';
import { VirtualTag } from '../Tag';

let tag: VirtualTag;
let order: Order;
let groupedTag: ReturnType<typeof makeGroupedTag>;

const followMoves = () => {
  order.moveListener = {
    afterMove: groups => groupedTag.attachGroups(groups),
    beforeMove: groups => groupedTag.detachGroups(groups),
  };
};

const placeAll = (...groups: number[]) => {
  for (const group of groups)
    placeGroup(order, group, makeKey(TIER.client, group), GROUP_KIND.component);
};

const rulesInTag = () => Array.from({ length: tag.length }, (_, index) => tag.getRule(index));

beforeEach(() => {
  tag = new VirtualTag();
  order = createOrder();
  groupedTag = makeGroupedTag(tag, order);
});

describe('VirtualGroupedTag (server / node environment)', () => {
  it('instantiates VirtualGroupedTag when __SERVER__ is true', () => {
    expect(__SERVER__).toBe(true);
    expect(groupedTag.constructor.name).toBe('VirtualGroupedTag');
  });

  it('falls back to DefaultGroupedTag when VirtualTag is spied or non-empty', () => {
    const spiedInsert = new VirtualTag();
    jest.spyOn(spiedInsert, 'insertRule').mockImplementationOnce(() => false);
    expect(makeGroupedTag(spiedInsert, createOrder()).constructor.name).toBe('DefaultGroupedTag');

    const spiedDelete = new VirtualTag();
    jest.spyOn(spiedDelete, 'deleteRule');
    expect(makeGroupedTag(spiedDelete, createOrder()).constructor.name).toBe('DefaultGroupedTag');

    const prePopulated = new VirtualTag();
    prePopulated.insertRule(0, '.pre {}');
    expect(makeGroupedTag(prePopulated, createOrder()).constructor.name).toBe('DefaultGroupedTag');
  });

  it('inserts, reads, indexes, and clears groups accurately', () => {
    const input = ['.g2-a {}', '.g2-b {}'];
    groupedTag.insertRules(2, input);
    input.length = 0;

    groupedTag.insertRules(1, ['.g1-a {}', '.g1-b {}']);
    groupedTag.insertRules(2, ['.g2-c {}']);
    groupedTag.insertRules(3, []);

    expect(tag.length).toBe(5);
    expect(groupedTag.groupSizes[1]).toBe(2);
    expect(groupedTag.groupSizes[2]).toBe(3);
    expect(groupedTag.groupSizes[3]).toBe(0);
    expect(groupedTag.getGroup(0)).toBe('');
    expect(groupedTag.getGroup(1)).toBe('.g1-a {}/*!sc*/\n.g1-b {}/*!sc*/\n');
    expect(groupedTag.getGroup(2)).toBe('.g2-a {}/*!sc*/\n.g2-b {}/*!sc*/\n.g2-c {}/*!sc*/\n');
    expect(groupedTag.getGroup(3)).toBe('');
    expect(groupedTag.getGroup(9999)).toBe('');

    expect(groupedTag.indexOfGroup(1)).toBe(0);
    expect(groupedTag.indexOfGroup(2)).toBe(2);
    expect(groupedTag.indexOfGroup(3)).toBe(5);
    expect(groupedTag.indexOfGroup(99)).toBe(5);
    // Walk backward across the cache from group 3 to group 1
    expect(groupedTag.indexOfGroup(1)).toBe(0);
    // Repeat cached hit
    expect(groupedTag.indexOfGroup(1)).toBe(0);

    groupedTag.clearGroup(1);
    expect(tag.length).toBe(3);
    expect(groupedTag.groupSizes[1]).toBe(0);
    expect(groupedTag.getGroup(1)).toBe('');
    expect(groupedTag.indexOfGroup(2)).toBe(0);
    expect(rulesInTag()).toEqual(['.g2-a {}', '.g2-b {}', '.g2-c {}']);

    // Clearing an empty or out-of-range group is a no-op
    groupedTag.clearGroup(1);
    groupedTag.clearGroup(9999);
    expect(tag.length).toBe(3);
  });

  it('grows groupSizes for large group numbers and throws past the limit', () => {
    const group = 1 << 10;
    groupedTag.insertRules(group, ['.big {}']);
    expect(groupedTag.length).toBeGreaterThan(group);
    expect(groupedTag.getGroup(group)).toBe('.big {}/*!sc*/\n');

    expect(() => groupedTag.insertRules(Math.pow(2, 31) + 1, ['.x {}'])).toThrow(
      /Reached the limit/
    );
  });

  it('keeps groupSizes, tag.length, getGroup, and indexOfGroup in sync on direct tag.insertRule and tag.deleteRule', () => {
    placeAll(1, 2);
    groupedTag.insertRules(1, ['.1a {}']);
    groupedTag.insertRules(2, ['.2a {}']);

    // Prime the indexOfGroup cache on group 2 (currently at offset 1)
    expect(groupedTag.indexOfGroup(2)).toBe(1);

    expect(tag.insertRule(0, '.1-before {}')).toBe(true);
    expect(tag.length).toBe(3);
    expect(groupedTag.groupSizes[1]).toBe(2);
    expect(groupedTag.groupSizes[2]).toBe(1);
    expect(groupedTag.indexOfGroup(2)).toBe(2);
    expect(groupedTag.getGroup(1)).toBe('.1-before {}/*!sc*/\n.1a {}/*!sc*/\n');
    expect(rulesInTag()).toEqual(['.1-before {}', '.1a {}', '.2a {}']);

    // Delete from group 1 and verify cache invalidation + clearGroup safety
    tag.deleteRule(0);
    expect(tag.length).toBe(2);
    expect(groupedTag.groupSizes[1]).toBe(1);
    expect(groupedTag.indexOfGroup(2)).toBe(1);
    expect(rulesInTag()).toEqual(['.1a {}', '.2a {}']);

    // Delete the final remaining rule in group 1
    tag.deleteRule(0);
    expect(tag.length).toBe(1);
    expect(groupedTag.groupSizes[1]).toBe(0);
    expect(groupedTag.getGroup(1)).toBe('');
    expect(groupedTag.indexOfGroup(2)).toBe(0);
    expect(tag.getRule(0)).toBe('.2a {}');

    // clearGroup on a group emptied via deleteRule must not underflow tag.length
    groupedTag.clearGroup(1);
    expect(tag.length).toBe(1);
    expect(rulesInTag()).toEqual(['.2a {}']);

    // Out-of-range direct calls are ignored cleanly
    expect(tag.insertRule(-1, '.bad {}')).toBe(false);
    expect(tag.insertRule(99, '.bad {}')).toBe(false);
    tag.deleteRule(-1);
    tag.deleteRule(99);
    expect(tag.getRule(-1)).toBe('');
    expect(tag.getRule(99)).toBe('');
    expect(tag.length).toBe(1);
  });

  it('handles direct tag.insertRule(0, rule) cleanly on an empty bound VirtualTag', () => {
    // No groups placed at all: returns false without corrupting length or order
    expect(tag.insertRule(0, '.orphan {}')).toBe(false);
    expect(tag.length).toBe(0);
    expect(tag.getRule(0)).toBe('');
    expect(order.posList).toEqual([]);

    // Placed group with no bucket yet (or after clearGroup): creates bucket and syncs groupSizes
    placeAll(1);
    expect(tag.insertRule(0, '.first {}')).toBe(true);
    expect(tag.length).toBe(1);
    expect(groupedTag.groupSizes[1]).toBe(1);
    expect(groupedTag.getGroup(1)).toBe('.first {}/*!sc*/\n');
    expect(tag.getRule(0)).toBe('.first {}');
  });

  it('follows order moves via beforeMove/afterMove and invalidates cached offsets', () => {
    followMoves();
    placeAll(1, 2, 3);
    groupedTag.insertRules(1, ['.1a {}', '.1b {}']);
    groupedTag.insertRules(2, ['.2a {}']);
    groupedTag.insertRules(3, ['.3a {}', '.3b {}']);

    expect(groupedTag.indexOfGroup(3)).toBe(3);

    learnOrder(order, 1, 3);

    expect(order.posList).toEqual([2, 3, 1]);
    expect(tag.length).toBe(5);
    expect(rulesInTag()).toEqual(['.2a {}', '.3a {}', '.3b {}', '.1a {}', '.1b {}']);
    expect(groupedTag.indexOfGroup(2)).toBe(0);
    expect(groupedTag.indexOfGroup(3)).toBe(1);
    expect(groupedTag.indexOfGroup(1)).toBe(3);
    expect(groupedTag.getGroup(1)).toBe('.1a {}/*!sc*/\n.1b {}/*!sc*/\n');
  });

  it('scales linearly for 3,000 reverse-ordered group inserts and reads', () => {
    const count = 3000;
    const started = performance.now();
    for (let g = count; g >= 1; g--) {
      groupedTag.insertRules(g, [`.g${g}{color:red;}`]);
    }
    let total = 0;
    for (let i = 0; i < order.posList.length; i++) {
      total += groupedTag.getGroup(order.posList[i]).length;
    }
    const elapsed = performance.now() - started;

    expect(tag.length).toBe(count);
    expect(tag.rules).toHaveLength(0);
    expect(order.posList[0]).toBe(1);
    expect(order.posList[count - 1]).toBe(count);
    expect(groupedTag.getGroup(1)).toBe('.g1{color:red;}/*!sc*/\n');
    expect(groupedTag.getGroup(count)).toBe(`.g${count}{color:red;}/*!sc*/\n`);
    expect(total).toBeGreaterThan(count * 15);
    expect(elapsed).toBeLessThan(500);
  });
});
