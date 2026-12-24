import { animatedAdapter, setAnimationDebug } from '../../animation';
export { setAnimationDebug };
import {
  animationCompositionLonghand,
  animationDelayLonghand,
  animationDirectionLonghand,
  animationDurationLonghand,
  animationFillModeLonghand,
  animationIterationCountLonghand,
  animationNameLonghand,
  animationPlayStateLonghand,
  animationRangeEndLonghand,
  animationRangeShorthand,
  animationRangeStartLonghand,
  animationShorthand,
  animationTimelineLonghand,
  animationTimingFunctionLonghand,
  scrollTimelineAxisLonghand,
  scrollTimelineNameLonghand,
  scrollTimelineShorthand,
  transitionBehaviorLonghand,
  transitionDelayLonghand,
  transitionDurationLonghand,
  transitionPropertyLonghand,
  transitionShorthand,
  transitionTimingFunctionLonghand,
} from '../../animation/parse-shorthand';
import { getAnimationAdapter, setAnimationAdapter } from '../../animation/types';
import { register } from '../../transform/shorthands';

const SHORTHANDS = [
  ['animation', animationShorthand],
  ['animationComposition', animationCompositionLonghand],
  ['animationDelay', animationDelayLonghand],
  ['animationDirection', animationDirectionLonghand],
  ['animationDuration', animationDurationLonghand],
  ['animationFillMode', animationFillModeLonghand],
  ['animationIterationCount', animationIterationCountLonghand],
  ['animationName', animationNameLonghand],
  ['animationPlayState', animationPlayStateLonghand],
  ['animationRange', animationRangeShorthand],
  ['animationRangeEnd', animationRangeEndLonghand],
  ['animationRangeStart', animationRangeStartLonghand],
  ['animationTimeline', animationTimelineLonghand],
  ['animationTimingFunction', animationTimingFunctionLonghand],
  ['scrollTimeline', scrollTimelineShorthand],
  ['scrollTimelineAxis', scrollTimelineAxisLonghand],
  ['scrollTimelineName', scrollTimelineNameLonghand],
  ['transition', transitionShorthand],
  ['transitionBehavior', transitionBehaviorLonghand],
  ['transitionDelay', transitionDelayLonghand],
  ['transitionDuration', transitionDurationLonghand],
  ['transitionProperty', transitionPropertyLonghand],
  ['transitionTimingFunction', transitionTimingFunctionLonghand],
] as const;

/**
 * Register the Hermes `Animated` adapter and all animation, scroll-timeline,
 * and transition shorthand handlers. Safe to call multiple times.
 */
export function registerAnimations(): void {
  if (getAnimationAdapter() === undefined) {
    setAnimationAdapter(animatedAdapter);
  }
  for (let i = 0; i < SHORTHANDS.length; i++) {
    const [prop, handler] = SHORTHANDS[i];
    register(prop, handler);
  }
}
