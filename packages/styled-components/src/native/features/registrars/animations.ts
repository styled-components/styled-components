import { animatedAdapter, setAnimationDebug } from '../../animation';
export { setAnimationDebug };
import { registerAnimationShorthands } from '../../animation/parse-shorthand';
import { getAnimationAdapter, setAnimationAdapter } from '../../animation/types';

/**
 * Register the Hermes `Animated` adapter and all animation, scroll-timeline,
 * and transition shorthand handlers. Safe to call multiple times.
 */
export function registerAnimations(): void {
  if (getAnimationAdapter() === undefined) {
    setAnimationAdapter(animatedAdapter);
  }
  registerAnimationShorthands();
}
