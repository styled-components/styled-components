/**
 * @jest-environment node
 */

jest.mock('../../utils/isRsc', () => ({ IS_RSC: true }));

import { groupForId } from '../../sheet/GroupIDAllocator';
import styled from '../../index';
import { LIMIT as TOO_MANY_CLASSES_LIMIT } from '../../utils/createWarnTooManyClasses';
import { fifoSet } from '../../utils/fifoMap';
import { phash } from '../../utils/hash';
import { mainCompiler, mainSheet } from '../StyleSheetManager';
import { rscChain, rscFlush, rscKeyframes } from '../rscStyle';
import { scopeChildren } from '../serverScope';

const optionsFor = (webStyle: ReturnType<typeof styled.div>['webStyle']) => {
  const context = { theme: {} };

  return {
    context,
    generated: rscFlush(webStyle, context, mainSheet, mainCompiler),
    ssc: { compiler: mainCompiler, styleSheet: mainSheet },
    webStyle,
  };
};

describe('rscChain', () => {
  const Base = styled.div`
    display: flex;
  `;
  const Extended = styled(Base)`
    color: red;
  `;

  it('lists the base level before the extension, each with its component and definition order', () => {
    const options = optionsFor(Extended.webStyle);
    const [base, extension] = options.generated.levels;

    expect(rscChain(options)).toEqual([
      [
        Base.webStyle.componentId,
        base.name,
        ['.' + base.name + '{display:flex;}'],
        groupForId(Base.webStyle.componentId),
      ],
      [
        Extended.webStyle.componentId,
        extension.name,
        ['.' + extension.name + '{color:red;}'],
        groupForId(Extended.webStyle.componentId),
      ],
    ]);
  });

  it('carries the rules of a name an earlier instance claimed, recalled from the RSC cache', () => {
    const first = rscChain(optionsFor(Extended.webStyle));
    const second = optionsFor(Extended.webStyle);

    expect(second.generated.levels.map(level => level.rules)).toEqual([
      ['.' + second.generated.levels[0].name + '{display:flex;}'],
      ['.' + second.generated.levels[1].name + '{color:red;}'],
    ]);
    expect(rscChain(second)).toEqual(first);
  });

  it('re-emits evicted RSC rules without re-evaluating interpolations', () => {
    let baseCalls = 0;
    let extCalls = 0;
    const DynamicBase = styled.div<{ $d?: string }>`
      display: ${p => {
        baseCalls++;
        return p.$d ?? 'flex';
      }};
    `;
    const DynamicExt = styled(DynamicBase)<{ $c?: string }>`
      color: ${p => {
        extCalls++;
        return p.$c ?? 'red';
      }};
    `;

    const first = rscChain(optionsFor(DynamicExt.webStyle));
    expect(baseCalls).toBe(1);
    expect(extCalls).toBe(1);

    for (let i = 0; i < TOO_MANY_CLASSES_LIMIT + 5; i++) {
      rscFlush(
        DynamicExt.webStyle,
        { $c: 'color' + i, $d: 'display' + i, theme: {} },
        mainSheet,
        mainCompiler
      );
    }

    expect(DynamicBase.webStyle.tupleCache?.size).toBeLessThanOrEqual(TOO_MANY_CLASSES_LIMIT);
    expect(DynamicExt.webStyle.tupleCache?.size).toBeLessThanOrEqual(TOO_MANY_CLASSES_LIMIT);

    const beforeBase = baseCalls;
    const beforeExt = extCalls;
    const second = rscChain(optionsFor(DynamicExt.webStyle));

    expect(second).toEqual(first);
    expect(baseCalls).toBe(beforeBase + 1);
    expect(extCalls).toBe(beforeExt + 1);
  });

  it('leaves out a trailing level with no rules', () => {
    const Empty = styled(Base)``;
    const chain = rscChain(optionsFor(Empty.webStyle));

    expect(chain.map(level => level[0])).toEqual([Base.webStyle.componentId]);
  });

  it('keeps empty preceding and intermediate levels so every inheritance pin stays intact', () => {
    const EmptyBase = styled.div``;
    const OverEmptyBase = styled(EmptyBase)`
      color: red;
    `;
    const EmptyMiddle = styled(Base)``;
    const OverEmptyMiddle = styled(EmptyMiddle)`
      color: blue;
    `;

    const twoLevel = rscChain(optionsFor(OverEmptyBase.webStyle));
    expect(twoLevel.map(([id, , rules]) => [id, rules.length > 0])).toEqual([
      [EmptyBase.webStyle.componentId, false],
      [OverEmptyBase.webStyle.componentId, true],
    ]);

    const threeLevel = rscChain(optionsFor(OverEmptyMiddle.webStyle));
    expect(threeLevel.map(([id, , rules]) => [id, rules.length > 0])).toEqual([
      [Base.webStyle.componentId, true],
      [EmptyMiddle.webStyle.componentId, false],
      [OverEmptyMiddle.webStyle.componentId, true],
    ]);
  });

  it('does not poison rules when two distinct inputs collide in 32-bit djb2', () => {
    const Dyn = styled.div<{ $v: string }>`color: ${p => p.$v};`;
    // Find two distinct values that hash to the exact same 32-bit djb2 value
    // for Dyn's baseHash and trailing `;` chunk.
    const hSuffix = phash(Dyn.webStyle.baseHash, ';');
    const seen = new Map<number, string>();
    let firstVal = '';
    let secondVal = '';
    for (let i = 0; i < 300_000; i++) {
      const candidate = 'v' + i.toString(36);
      const h = phash(hSuffix, candidate) >>> 0;
      const prior = seen.get(h);
      if (prior !== undefined) {
        firstVal = prior;
        secondVal = candidate;
        break;
      }
      seen.set(h, candidate);
    }
    expect(firstVal).not.toBe('');
    expect(secondVal).not.toBe('');

    const firstGen = rscFlush(Dyn.webStyle, { $v: firstVal, theme: {} }, mainSheet, mainCompiler);
    const secondGen = rscFlush(Dyn.webStyle, { $v: secondVal, theme: {} }, mainSheet, mainCompiler);

    expect(secondGen.className).toBe(firstGen.className);
    const firstChain = rscChain({ generated: firstGen, webStyle: Dyn.webStyle });
    const secondChain = rscChain({ generated: secondGen, webStyle: Dyn.webStyle });

    expect(firstChain[0][2]).toEqual([`.${firstGen.className}{color:${firstVal};}`]);
    expect(secondChain[0][2]).toEqual([`.${secondGen.className}{color:${secondVal};}`]);
  });

  it('does not mutate mainSheet.names during rscFlush', () => {
    mainSheet.names.clear();
    const Isolated = styled.div`
      color: teal;
    `;

    rscFlush(Isolated.webStyle, { theme: {} }, mainSheet, mainCompiler);

    expect(mainSheet.names.size).toBe(0);
  });
});

describe('fifoSet', () => {
  it('updates an existing key at capacity without evicting an unrelated entry', () => {
    const map = new Map<string, number>();
    fifoSet(map, 'a', 1, 2);
    fifoSet(map, 'b', 2, 2);
    fifoSet(map, 'b', 20, 2);

    expect(Array.from(map.entries())).toEqual([
      ['a', 1],
      ['b', 20],
    ]);
  });
});

describe('serverScope copyValidation', () => {
  it('does not throw when a cloned element has a frozen _store', () => {
    const React = require('react') as typeof import('react');
    const Child = () => null;
    const childEl = React.createElement(Child);
    const origCreate = React.createElement;
    const createSpy = jest.spyOn(React, 'createElement').mockImplementation(((
      ...args: Parameters<typeof origCreate>
    ) => {
      const el = origCreate(...args);
      const store = (el as { _store?: object })._store;
      if (store && typeof store === 'object') Object.freeze(store);
      return el;
    }) as typeof origCreate);

    try {
      expect(() =>
        scopeChildren(childEl, {
          compiler: mainCompiler,
          namespace: undefined,
          plugins: undefined,
          shouldForwardProp: undefined,
          styleSheet: mainSheet,
        })
      ).not.toThrow();
    } finally {
      createSpy.mockRestore();
    }
  });
});

describe('rscKeyframes', () => {
  it('lists each keyframes name once, in order of first use', () => {
    expect(
      rscKeyframes([
        { id: 'a', name: 'spin', rules: ['@keyframes spin{}'] },
        { id: 'b', name: 'fade', rules: ['@keyframes fade{}'] },
        { id: 'a', name: 'spin', rules: ['@keyframes spin{}'] },
      ])
    ).toEqual([
      ['a', 'spin', ['@keyframes spin{}']],
      ['b', 'fade', ['@keyframes fade{}']],
    ]);
  });
});
