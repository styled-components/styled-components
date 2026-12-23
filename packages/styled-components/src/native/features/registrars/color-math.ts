import {
  hasRelativeFromPrefix,
  isStaticColorToken,
  staticColorFunctionToHex,
} from '../../transform/polyfills/colorMath';
import { registerColorMathPack } from '../registry';

const COLOR_MATH_PACK = {
  hasRelativeFromPrefix,
  isStaticColorToken,
  staticColorFunctionToHex,
};

/**
 * Register modern CSS color math (`oklch`, `oklab`, `lab`, `lch`, `color()`,
 * `color-mix()`, relative colors, and `contrast-color()`). Idempotent.
 */
export function registerColorMath(): void {
  registerColorMathPack(COLOR_MATH_PACK);
}
