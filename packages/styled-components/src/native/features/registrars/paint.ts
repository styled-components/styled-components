import {
  applyStylePolyfills,
  hasBackgroundBlendMode,
  withoutBackgroundBlendMode,
} from '../../polyfills';
import '../../transform/polyfills/cornerShape';
import '../../transform/polyfills/visibility';
import { registerElementPolyfill } from '../registry';

const PAINT_PACK = {
  applyStylePolyfills,
  hasBackgroundBlendMode,
  withoutBackgroundBlendMode,
};

/**
 * Register element-level paint polyfills (`background-blend-mode`, standalone
 * `url()` / `image-set()`), `corner-shape`, and `visibility`. Idempotent.
 */
export function registerPaint(): void {
  registerElementPolyfill(PAINT_PACK);
}
