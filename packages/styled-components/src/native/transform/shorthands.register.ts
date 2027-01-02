import {
  backgroundAttachmentLonghand,
  backgroundClipLonghand,
  backgroundOriginLonghand,
  backgroundPositionBlockLonghand,
  backgroundPositionInlineLonghand,
  backgroundPositionXLonghand,
  backgroundPositionYLonghand,
  backgroundRepeatBlockLonghand,
  backgroundRepeatInlineLonghand,
  backgroundRepeatXLonghand,
  backgroundRepeatYLonghand,
  backgroundShorthand,
} from './handlers/background';
import {
  borderBottomShorthand,
  borderColorShorthand,
  borderLeftShorthand,
  borderRightShorthand,
  borderShorthand,
  borderStyleShorthand,
  borderTopShorthand,
  boxShadowBlurLonghand,
  boxShadowColorLonghand,
  boxShadowOffsetLonghand,
  boxShadowPositionLonghand,
  boxShadowSpreadLonghand,
  outlineShorthand,
} from './handlers/border';
import {
  aspectRatioShorthand,
  fontFamilyShorthand,
  fontShorthand,
  fontSizeHandler,
  fontStyleHandler,
  fontVariantCapsHandler,
  fontVariantNumericHandler,
  fontVariantShorthand,
  letterSpacingHandler,
  lineHeightHandler,
} from './handlers/font';
import {
  flexFlowShorthand,
  flexShorthand,
  placeContentShorthand,
  placeItemsShorthand,
  placeSelfShorthand,
} from './handlers/flex';
import {
  borderBlockEndRadiusShorthand,
  borderBlockStartRadiusShorthand,
  borderBottomRadiusShorthand,
  borderInlineEndRadiusShorthand,
  borderInlineStartRadiusShorthand,
  borderLeftRadiusShorthand,
  borderRadiusShorthand,
  borderRightRadiusShorthand,
  borderTopRadiusShorthand,
  borderWidthShorthand,
  gapShorthand,
  gridColumnGapAlias,
  gridRowGapAlias,
  marginShorthand,
  paddingShorthand,
} from './handlers/spacing';
import {
  shadowOffsetShorthand,
  textAlignHandler,
  textDecorationLineShorthand,
  textDecorationShorthand,
  textDecorationThicknessHandler,
  textShadowOffsetShorthand,
  textShadowShorthand,
  textUnderlineOffsetHandler,
  textUnderlinePositionHandler,
} from './handlers/text';
import { register } from './shorthands';

register('margin', marginShorthand);
register('padding', paddingShorthand);
register('gap', gapShorthand);
register('gridGap', gapShorthand);
register('gridRowGap', gridRowGapAlias);
register('gridColumnGap', gridColumnGapAlias);
register('borderWidth', borderWidthShorthand);
register('borderRadius', borderRadiusShorthand);
register('borderTopRadius', borderTopRadiusShorthand);
register('borderRightRadius', borderRightRadiusShorthand);
register('borderBottomRadius', borderBottomRadiusShorthand);
register('borderLeftRadius', borderLeftRadiusShorthand);
register('borderBlockStartRadius', borderBlockStartRadiusShorthand);
register('borderBlockEndRadius', borderBlockEndRadiusShorthand);
register('borderInlineStartRadius', borderInlineStartRadiusShorthand);
register('borderInlineEndRadius', borderInlineEndRadiusShorthand);
register('borderColor', borderColorShorthand);
register('borderStyle', borderStyleShorthand);
register('border', borderShorthand);
register('borderTop', borderTopShorthand);
register('borderRight', borderRightShorthand);
register('borderBottom', borderBottomShorthand);
register('borderLeft', borderLeftShorthand);
register('boxShadowOffset', boxShadowOffsetLonghand);
register('boxShadowBlur', boxShadowBlurLonghand);
register('boxShadowSpread', boxShadowSpreadLonghand);
register('boxShadowColor', boxShadowColorLonghand);
register('boxShadowPosition', boxShadowPositionLonghand);
register('outline', outlineShorthand);
register('flex', flexShorthand);
register('flexFlow', flexFlowShorthand);
register('placeContent', placeContentShorthand);
register('placeItems', placeItemsShorthand);
register('placeSelf', placeSelfShorthand);
register('font', fontShorthand);
register('fontFamily', fontFamilyShorthand);
register('fontSize', fontSizeHandler);
register('fontStyle', fontStyleHandler);
register('fontVariant', fontVariantShorthand);
register('fontVariantNumeric', fontVariantNumericHandler);
register('fontVariantCaps', fontVariantCapsHandler);
register('lineHeight', lineHeightHandler);
register('letterSpacing', letterSpacingHandler);
register('aspectRatio', aspectRatioShorthand);
register('textAlign', textAlignHandler);
register('textAlignAll', textAlignHandler);
register('textDecoration', textDecorationShorthand);
register('textDecorationLine', textDecorationLineShorthand);
register('textDecorationThickness', textDecorationThicknessHandler);
register('textUnderlineOffset', textUnderlineOffsetHandler);
register('textUnderlinePosition', textUnderlinePositionHandler);
register('textShadow', textShadowShorthand);
register('textShadowOffset', textShadowOffsetShorthand);
register('shadowOffset', shadowOffsetShorthand);

register('background', backgroundShorthand);
register('backgroundAttachment', backgroundAttachmentLonghand);
register('backgroundOrigin', backgroundOriginLonghand);
register('backgroundClip', backgroundClipLonghand);
register('backgroundPositionX', backgroundPositionXLonghand);
register('backgroundPositionY', backgroundPositionYLonghand);
register('backgroundPositionInline', backgroundPositionInlineLonghand);
register('backgroundPositionBlock', backgroundPositionBlockLonghand);
register('backgroundRepeatX', backgroundRepeatXLonghand);
register('backgroundRepeatY', backgroundRepeatYLonghand);
register('backgroundRepeatInline', backgroundRepeatInlineLonghand);
register('backgroundRepeatBlock', backgroundRepeatBlockLonghand);

// Side-effect imports register core polyfill handlers.
import './polyfills/logicalShorthand';
import './polyfills/logicalBorder';
import './polyfills/interactivity';
import './polyfills/accentColor';
import './polyfills/lineClamp';
import './polyfills/textOverflow';
import './polyfills/textWrap';
import './polyfills/hyphens';
import './polyfills/caretColor';
import './polyfills/standaloneTransform';
import './polyfills/fieldSizing';
import './polyfills/inputSecurity';
import './polyfills/containerShorthand';
import './polyfills/overflowAxis';
