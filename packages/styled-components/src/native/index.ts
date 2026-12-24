import coreDefault from './core';
import { ensureFeatureLoaded, registerFeatureLoader } from './features/registry';
import { registerLazy } from './transform/shorthands';

registerFeatureLoader('anchor', () => {
  require('./features/anchor');
});
registerFeatureLoader('animations', () => {
  require('./features/animations');
});
registerFeatureLoader('color-math', () => {
  require('./features/color-math');
});
registerFeatureLoader('grid', () => {
  require('./features/grid');
});
registerFeatureLoader('paint', () => {
  require('./features/paint');
});
registerFeatureLoader('scroll', () => {
  require('./features/scroll');
});

const loadAnchor = () => ensureFeatureLoaded('anchor');
const loadAnimations = () => ensureFeatureLoaded('animations');
const loadGrid = () => ensureFeatureLoaded('grid');
const loadPaint = () => ensureFeatureLoaded('paint');
const loadScroll = () => ensureFeatureLoaded('scroll');

const LAZY_SHORTHANDS: ReadonlyArray<readonly [string, () => void]> = [
  ['positionArea', loadAnchor],
  ['animation', loadAnimations],
  ['animationComposition', loadAnimations],
  ['animationDelay', loadAnimations],
  ['animationDirection', loadAnimations],
  ['animationDuration', loadAnimations],
  ['animationFillMode', loadAnimations],
  ['animationIterationCount', loadAnimations],
  ['animationName', loadAnimations],
  ['animationPlayState', loadAnimations],
  ['animationRange', loadAnimations],
  ['animationRangeEnd', loadAnimations],
  ['animationRangeStart', loadAnimations],
  ['animationTimeline', loadAnimations],
  ['animationTimingFunction', loadAnimations],
  ['scrollTimeline', loadAnimations],
  ['scrollTimelineAxis', loadAnimations],
  ['scrollTimelineName', loadAnimations],
  ['transition', loadAnimations],
  ['transitionBehavior', loadAnimations],
  ['transitionDelay', loadAnimations],
  ['transitionDuration', loadAnimations],
  ['transitionProperty', loadAnimations],
  ['transitionTimingFunction', loadAnimations],
  ['gridArea', loadGrid],
  ['gridAutoFlow', loadGrid],
  ['gridColumn', loadGrid],
  ['gridColumnEnd', loadGrid],
  ['gridColumnStart', loadGrid],
  ['gridRow', loadGrid],
  ['gridTemplateColumns', loadGrid],
  ['gridTemplateRows', loadGrid],
  ['cornerShape', loadPaint],
  ['visibility', loadPaint],
  ['overscrollBehavior', loadScroll],
  ['overscrollBehaviorBlock', loadScroll],
  ['overscrollBehaviorInline', loadScroll],
  ['overscrollBehaviorX', loadScroll],
  ['overscrollBehaviorY', loadScroll],
  ['scrollbarWidth', loadScroll],
  ['scrollMargin', loadScroll],
  ['scrollMarginBlock', loadScroll],
  ['scrollMarginBlockEnd', loadScroll],
  ['scrollMarginBlockStart', loadScroll],
  ['scrollMarginBottom', loadScroll],
  ['scrollMarginInline', loadScroll],
  ['scrollMarginInlineEnd', loadScroll],
  ['scrollMarginInlineStart', loadScroll],
  ['scrollMarginLeft', loadScroll],
  ['scrollMarginRight', loadScroll],
  ['scrollMarginTop', loadScroll],
  ['scrollPadding', loadScroll],
  ['scrollPaddingBlock', loadScroll],
  ['scrollPaddingBlockEnd', loadScroll],
  ['scrollPaddingBlockStart', loadScroll],
  ['scrollPaddingBottom', loadScroll],
  ['scrollPaddingInline', loadScroll],
  ['scrollPaddingInlineEnd', loadScroll],
  ['scrollPaddingInlineStart', loadScroll],
  ['scrollPaddingLeft', loadScroll],
  ['scrollPaddingRight', loadScroll],
  ['scrollPaddingTop', loadScroll],
  ['scrollSnapAlign', loadScroll],
  ['scrollSnapStop', loadScroll],
  ['scrollSnapType', loadScroll],
  ['viewTimeline', loadScroll],
  ['viewTimelineAxis', loadScroll],
  ['viewTimelineInset', loadScroll],
  ['viewTimelineName', loadScroll],
];

for (let i = 0; i < LAZY_SHORTHANDS.length; i++) {
  const [prop, loader] = LAZY_SHORTHANDS[i];
  registerLazy(prop, loader);
}

/**
 * Toggle verbose animation debug logging. Loads the animations feature pack
 * on demand if it has not yet been evaluated.
 */
export function setAnimationDebug(on: boolean | 'timeline'): void {
  ensureFeatureLoaded('animations');
  const mod = require('./features/animations') as {
    setAnimationDebug?: (value: boolean | 'timeline') => void;
  };
  mod.setAnimationDebug?.(on);
}

export * from './core';
export default coreDefault;
