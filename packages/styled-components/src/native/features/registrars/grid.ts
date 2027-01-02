import { computeGridItemWidth } from '../../transform/polyfills/grid';
import { registerGridPack } from '../registry';

const GRID_PACK = {
  computeGridItemWidth,
};

/**
 * Register `display: grid` shorthand handlers and layout width calculation.
 * Idempotent.
 */
export function registerGrid(): void {
  registerGridPack(GRID_PACK);
}
