import { buildAnchorResolver, positionAreaHandler } from '../../transform/polyfills/anchorFns';
import { register } from '../../transform/shorthands';
import { registerAnchorPack } from '../registry';

const ANCHOR_PACK = {
  buildAnchorResolver,
  positionAreaHandler,
};

/**
 * Register anchor positioning (`anchor()`, `anchor-size()`, and
 * `position-area`). Idempotent.
 */
export function registerAnchor(): void {
  registerAnchorPack(ANCHOR_PACK);
  register('positionArea', positionAreaHandler);
}
