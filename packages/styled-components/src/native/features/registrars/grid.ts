import { computeGridItemWidth, type GridTemplate } from '../../transform/polyfills/grid';
import { registerGridPack } from '../registry';

const GRID_PACK = {
  computeGridItemWidth: (
    template: unknown,
    containerWidth: number,
    colGap: number,
    itemIndex: number,
    span = 1
  ) => computeGridItemWidth(template as GridTemplate, containerWidth, colGap, itemIndex, span),
};

/**
 * Register `display: grid` shorthand handlers and layout width calculation.
 * Idempotent.
 */
export function registerGrid(): void {
  registerGridPack(GRID_PACK);
}
