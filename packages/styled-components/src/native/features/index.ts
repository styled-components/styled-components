import { registerAnchor } from './registrars/anchor';
import { registerAnimations } from './registrars/animations';
import { registerColorMath } from './registrars/color-math';
import { registerGrid } from './registrars/grid';
import { registerPaint } from './registrars/paint';
import { registerScroll } from './registrars/scroll';

/**
 * Register every optional React Native feature pack eagerly.
 * Idempotent and safe to call multiple times.
 */
export function registerAllFeatures(): void {
  registerAnimations();
  registerColorMath();
  registerGrid();
  registerAnchor();
  registerScroll();
  registerPaint();
}

export {
  getAnchorPack,
  getColorMathPack,
  getElementPolyfill,
  getElementPolyfillPack,
  getGridPack,
  registerAnchorPack,
  registerColorMathPack,
  registerElementPolyfill,
  registerGridPack,
  runElementPolyfill,
} from './registry';
export type {
  AnchorPack,
  ColorMathPack,
  ElementPolyfillFn,
  ElementPolyfillPack,
  GridPack,
} from './registry';
