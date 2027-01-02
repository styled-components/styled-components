/**
 * @jest-environment node
 */

jest.mock('../isRsc', () => ({ IS_RSC: true }));

import styled from '../../index';
import { mainCompiler, mainSheet } from '../../models/StyleSheetManager';
import { LIMIT as TOO_MANY_CLASSES_LIMIT } from '../createWarnTooManyClasses';
import { getRscRequestState } from '../rscCache';

describe('rscCache', () => {
  it('exposes getRscRequestState backed by React.cache under IS_RSC', () => {
    expect(getRscRequestState).not.toBeNull();
    const state = getRscRequestState!();
    expect(state.styleElements).toBeInstanceOf(Map);
  });

  it('bounds WebStyle.tupleCache to one warning-threshold of entries per component (FIFO)', () => {
    const Box = styled.div<{ $c: string }>`
      color: ${p => p.$c};
    `;
    const limit = TOO_MANY_CLASSES_LIMIT;

    for (let i = 0; i < limit + 5; i++) {
      Box.webStyle.generate({ $c: 'color' + i, theme: {} }, mainSheet, mainCompiler);
    }

    const cache = Box.webStyle.tupleCache;
    expect(cache?.size).toBe(limit);
    expect(cache?.has('color0')).toBe(false);
    expect(cache?.has('color4')).toBe(false);
    expect(cache?.has('color5')).toBe(true);
    expect(cache?.has('color' + (limit + 4))).toBe(true);
  });
});
