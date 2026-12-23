import { Platform } from 'react-native';
import {
  resetNativeStyleCache,
  SPECIAL_CASE_PROPS,
  toNativeStyles,
} from '../../../models/compileNative';
import { resetWarningsForTest } from '../dev';
import { transformDecl } from '../index';

const fakeStyleSheet = {
  create: <T extends Record<string, unknown>>(styles: T): T => styles,
};

function compile(css: string) {
  resetNativeStyleCache();
  return toNativeStyles(css, fakeStyleSheet);
}

function captureWarnings<T>(fn: () => T): { result: T; warnings: string[] } {
  resetWarningsForTest();
  const spy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  try {
    const result = fn();
    const warnings = spy.mock.calls.map(c => String(c[0]).split('\n')[0]);
    return { result, warnings };
  } finally {
    spy.mockRestore();
  }
}

// https://drafts.csswg.org/css-backgrounds-3/#border-shorthands (editor's draft)
describe('physical per-side border shorthands spec compliance (CSS Backgrounds 3 §3.4)', () => {
  // "Name: border-top, border-right, border-bottom, border-left
  //  Value: <line-width> || <line-style> || <color>"
  it('expands border-top, border-right, border-bottom, border-left width and color', () => {
    expect(captureWarnings(() => transformDecl('border-top', '1px solid red')).result).toEqual({
      borderTopWidth: 1,
      borderTopColor: 'red',
    });
    expect(captureWarnings(() => transformDecl('border-right', '2px dashed #abc')).result).toEqual({
      borderRightWidth: 2,
      borderRightColor: '#abc',
    });
    expect(captureWarnings(() => transformDecl('border-bottom', '3px dotted blue')).result).toEqual(
      {
        borderBottomWidth: 3,
        borderBottomColor: 'blue',
      }
    );
    expect(captureWarnings(() => transformDecl('border-left', '4px solid green')).result).toEqual({
      borderLeftWidth: 4,
      borderLeftColor: 'green',
    });
  });

  // "Canonical order: per grammar" (order-agnostic components)
  it('accepts width, style, and color in any order', () => {
    expect(captureWarnings(() => transformDecl('border-top', 'red solid 2px')).result).toEqual({
      borderTopWidth: 2,
      borderTopColor: 'red',
    });
    expect(captureWarnings(() => transformDecl('border-left', 'dashed 3px #123')).result).toEqual({
      borderLeftWidth: 3,
      borderLeftColor: '#123',
    });
  });

  it('handles border-top: none by zeroing borderTopWidth', () => {
    expect(captureWarnings(() => transformDecl('border-top', 'none')).result).toEqual({
      borderTopWidth: 0,
    });
  });

  it('warns in dev when a per-edge border-style is supplied', () => {
    const { result, warnings } = captureWarnings(() =>
      transformDecl('border-top', '2px dashed red')
    );
    expect(result).toEqual({ borderTopWidth: 2, borderTopColor: 'red' });
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toMatch(/border-top-style/);
  });

  it('drops invalid tokens', () => {
    expect(captureWarnings(() => transformDecl('border-top', '1px 2px solid red')).result).toEqual(
      {}
    );
  });
});

// https://drafts.csswg.org/css-logical-1/#dimension-properties (editor's draft)
describe('logical sizing properties spec compliance (CSS Logical 1 §4.1)', () => {
  // "Name: block-size, inline-size | Value: <'width'>"
  // "Name: min-block-size, min-inline-size | Value: <'min-width'>"
  // "Name: max-block-size, max-inline-size | Value: <'max-width'>"
  it('maps inline-size and block-size to width and height', () => {
    expect(transformDecl('inline-size', '120px')).toEqual({ width: 120 });
    expect(transformDecl('block-size', '80px')).toEqual({ height: 80 });
    expect(transformDecl('inline-size', '50%')).toEqual({ width: '50%' });
    expect(transformDecl('block-size', 'auto')).toEqual({ height: 'auto' });
  });

  it('maps min/max logical sizing properties to physical equivalents', () => {
    expect(transformDecl('min-inline-size', '100px')).toEqual({ minWidth: 100 });
    expect(transformDecl('max-inline-size', '300px')).toEqual({ maxWidth: 300 });
    expect(transformDecl('min-block-size', '40px')).toEqual({ minHeight: 40 });
    expect(transformDecl('max-block-size', '200px')).toEqual({ maxHeight: 200 });
    expect(transformDecl('max-inline-size', 'none')).toEqual({ maxWidth: 'none' });
  });

  it('folds absolute length units and static math, and defers viewport/dynamic math', () => {
    expect(transformDecl('inline-size', '1in')).toEqual({ width: 96 });
    expect(transformDecl('block-size', '50vh')).toEqual({ height: '50vh' });
    expect(transformDecl('inline-size', 'calc(100px + 20px)')).toEqual({ width: 120 });
    expect(transformDecl('inline-size', 'calc(2px - 10px)')).toEqual({ width: 0 });
    expect(transformDecl('inline-size', 'calc(50vw + 10px)')).toEqual({
      width: 'calc(50vw + 10px)',
    });
  });

  it('rejects negative logical dimensions', () => {
    expect(captureWarnings(() => transformDecl('inline-size', '-10px')).result).toEqual({});
  });
});

// https://drafts.csswg.org/css-borders-4/#propdef-border-top-radius (editor's draft)
describe('2-corner border-radius shorthands spec compliance (CSS Borders 4 §3.6)', () => {
  // "The border-*-radius shorthands set the two border-*-*-radius longhand properties
  //  of the related side... The two values for the radii are given in the order
  //  top-left, top-right for border-top-radius, top-right, bottom-right for
  //  border-right-radius, bottom-left, bottom-right for border-bottom-radius,
  //  top-left, bottom-left for border-left-radius, start-start, start-end for
  //  border-block-start-radius, end-start, end-end for border-block-end-radius,
  //  start-start, end-start for border-inline-start-radius, and start-end, end-end
  //  for border-inline-end-radius. If the second value is omitted it is copied from
  //  the first."
  it('expands physical 2-corner radius shorthands (1 and 2 values)', () => {
    expect(transformDecl('border-top-radius', '8px')).toEqual({
      borderTopLeftRadius: 8,
      borderTopRightRadius: 8,
    });
    expect(transformDecl('border-top-radius', '4px 12px')).toEqual({
      borderTopLeftRadius: 4,
      borderTopRightRadius: 12,
    });
    expect(transformDecl('border-right-radius', '4px 12px')).toEqual({
      borderTopRightRadius: 4,
      borderBottomRightRadius: 12,
    });
    expect(transformDecl('border-bottom-radius', '4px 12px')).toEqual({
      borderBottomLeftRadius: 4,
      borderBottomRightRadius: 12,
    });
    expect(transformDecl('border-left-radius', '4px 12px')).toEqual({
      borderTopLeftRadius: 4,
      borderBottomLeftRadius: 12,
    });
  });

  it('expands logical 2-corner radius shorthands (1 and 2 values)', () => {
    expect(transformDecl('border-block-start-radius', '6px 10px')).toEqual({
      borderStartStartRadius: 6,
      borderStartEndRadius: 10,
    });
    expect(transformDecl('border-block-end-radius', '6px 10px')).toEqual({
      borderEndStartRadius: 6,
      borderEndEndRadius: 10,
    });
    expect(transformDecl('border-inline-start-radius', '6px 10px')).toEqual({
      borderStartStartRadius: 6,
      borderEndStartRadius: 10,
    });
    expect(transformDecl('border-inline-end-radius', '6px 10px')).toEqual({
      borderStartEndRadius: 6,
      borderEndEndRadius: 10,
    });
  });

  it('collapses equal circular slash radii and warns on elliptical slash radii', () => {
    expect(transformDecl('border-top-radius', '8px 12px / 8px 12px')).toEqual({
      borderTopLeftRadius: 8,
      borderTopRightRadius: 12,
    });
    const { result, warnings } = captureWarnings(() =>
      transformDecl('border-top-radius', '8px / 16px')
    );
    expect(result).toEqual({});
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toMatch(/border-top-radius/);
  });
});

// https://drafts.csswg.org/css-borders-4/#box-shadow-offset (editor's draft)
describe('box-shadow-* longhands spec compliance (CSS Borders 4 §6)', () => {
  // "The box-shadow-offset property defines one or more drop shadow offsets...
  //  If only one <length> value is specified, it sets both the horizontal and
  //  vertical offsets to that value."
  it('folds box-shadow-* longhands into boxShadow', () => {
    const compiled = compile(`
      box-shadow-offset: 2px 4px;
      box-shadow-blur: 6px;
      box-shadow-spread: 1px;
      box-shadow-color: rgba(0, 0, 0, 0.25);
      box-shadow-position: inset;
    `);
    expect(compiled.base).toEqual({
      boxShadow: 'inset 2px 4px 6px 1px rgba(0, 0, 0, 0.25)',
    });
  });

  it('duplicates single-value box-shadow-offset to both horizontal and vertical offsets', () => {
    const compiled = compile(`
      box-shadow-offset: 4px;
      box-shadow-color: red;
    `);
    expect(compiled.base).toEqual({
      boxShadow: '4px 4px 0 0 red',
    });
  });

  it('supports multi-layer coordinating lists and none', () => {
    const compiled = compile(`
      box-shadow-offset: 1px 2px, 4px 6px;
      box-shadow-blur: 3px;
      box-shadow-color: red, blue;
    `);
    expect(compiled.base).toEqual({
      boxShadow: '1px 2px 3px 0 red, 4px 6px 3px 0 blue',
    });

    const noneCompiled = compile(`box-shadow-offset: none;`);
    expect(noneCompiled.base).toEqual({ boxShadow: 'none' });
  });

  it('rejects negative box-shadow-blur and invalid box-shadow-position', () => {
    expect(captureWarnings(() => transformDecl('box-shadow-blur', '-4px')).result).toEqual({});
    expect(captureWarnings(() => transformDecl('box-shadow-position', 'middle')).result).toEqual(
      {}
    );
  });
});

// https://drafts.csswg.org/css-backgrounds-4/#background-position-longhands (editor's draft)
describe('background-position-* and background-repeat-* longhands (CSS Backgrounds 4 §2.3, §2.6)', () => {
  // "Name: background-position-x | Value: [ center | [ [ left | right | x-start | x-end ]? <length-percentage>? ]! ]#"
  it('folds background-position-x/y and logical inline/block into backgroundPosition + experimental_backgroundPosition', () => {
    const physical = compile(`
      background-position-x: right 10px;
      background-position-y: bottom 20px;
    `);
    expect(physical.base).toEqual({
      backgroundPosition: 'right 10px bottom 20px',
      experimental_backgroundPosition: 'right 10px bottom 20px',
    });

    const logical = compile(`
      background-position-inline: end;
      background-position-block: start;
    `);
    expect(logical.base).toEqual({
      backgroundPosition: 'right top',
      experimental_backgroundPosition: 'right top',
    });

    const singleAxis = compile(`background-position-x: 25%;`);
    expect(singleAxis.base).toEqual({
      backgroundPosition: '25% 0%',
      experimental_backgroundPosition: '25% 0%',
    });
  });

  // "Name: background-repeat-x, background-repeat-y, background-repeat-block, background-repeat-inline
  //  Value: <repetition># | <repetition> = repeat | space | round | no-repeat"
  it('folds background-repeat-x/y and logical inline/block into backgroundRepeat + experimental_backgroundRepeat', () => {
    const physical = compile(`
      background-repeat-x: repeat;
      background-repeat-y: no-repeat;
    `);
    expect(physical.base).toEqual({
      backgroundRepeat: 'repeat no-repeat',
      experimental_backgroundRepeat: 'repeat no-repeat',
    });

    const logical = compile(`
      background-repeat-inline: space;
      background-repeat-block: space;
    `);
    expect(logical.base).toEqual({
      backgroundRepeat: 'space',
      experimental_backgroundRepeat: 'space',
    });

    const singleAxis = compile(`background-repeat-y: round;`);
    expect(singleAxis.base).toEqual({
      backgroundRepeat: 'repeat round',
      experimental_backgroundRepeat: 'repeat round',
    });
  });
});

describe('spec aliases & shorthands', () => {
  // https://drafts.csswg.org/css-conditional-5/#container-shorthand (editor's draft)
  // "Value: <'container-name'> [ / <'container-type'> ]?"
  describe('container shorthand (CSS Conditional 5 §5.3)', () => {
    it('parses <name> / <type> and bare <type>', () => {
      expect(transformDecl('container', 'sidebar / inline-size')).toEqual({
        containerName: 'sidebar',
        containerType: 'inline-size',
      });
      expect(transformDecl('container', 'inline-size')).toEqual({
        containerType: 'inline-size',
      });
      expect(transformDecl('container', 'size')).toEqual({
        containerType: 'size',
      });
      expect(transformDecl('container', 'card')).toEqual({
        containerName: 'card',
        containerType: 'normal',
      });
    });

    it('populates containerInfo when compiled', () => {
      const compiled = compile(`container: sidebar / inline-size;`);
      expect(compiled.containerInfo).toEqual({
        explicitName: 'sidebar',
        type: 'inline-size',
      });
    });
  });

  // CSS Box Alignment 3 / CSS Gaps 1 legacy aliases
  describe('grid-gap, grid-row-gap, grid-column-gap aliases', () => {
    it('maps grid-gap, grid-row-gap, grid-column-gap to gap, rowGap, columnGap', () => {
      expect(transformDecl('grid-gap', '12px')).toEqual({ gap: 12 });
      expect(transformDecl('grid-gap', '8px 16px')).toEqual({ rowGap: 8, columnGap: 16 });
      expect(transformDecl('grid-row-gap', '10px')).toEqual({ rowGap: 10 });
      expect(transformDecl('grid-column-gap', '20px')).toEqual({ columnGap: 20 });
    });
  });

  // https://drafts.csswg.org/css-overflow-4/#propdef--webkit-line-clamp (editor's draft)
  // "Value: none | <integer [1,∞]>"
  describe('-webkit-line-clamp alias (CSS Overflow 4)', () => {
    it('maps -webkit-line-clamp identically to line-clamp', () => {
      expect(transformDecl('-webkit-line-clamp', '3')).toEqual({
        numberOfLines: 3,
        overflow: 'hidden',
      });
      expect(transformDecl('-webkit-line-clamp', 'none')).toEqual({ numberOfLines: 0 });
      expect(transformDecl('webkitLineClamp', '2')).toEqual({
        numberOfLines: 2,
        overflow: 'hidden',
      });
    });
  });

  // https://drafts.csswg.org/css-overscroll-1/#overscroll-behavior-longhands-physical (editor's draft)
  describe('overscroll-behavior-* axis longhands (CSS Overscroll 1 §4.3)', () => {
    it.each([
      'overscroll-behavior-x',
      'overscroll-behavior-y',
      'overscroll-behavior-inline',
      'overscroll-behavior-block',
    ])('%s maps contain/none and auto/chain to RN scroll props', prop => {
      expect(transformDecl(prop, 'contain')).toEqual({
        bounces: false,
        overScrollMode: 'never',
      });
      expect(transformDecl(prop, 'none')).toEqual({
        bounces: false,
        overScrollMode: 'never',
      });
      expect(transformDecl(prop, 'auto')).toEqual({
        bounces: true,
        overScrollMode: 'auto',
      });
    });
  });

  // https://drafts.csswg.org/css-fonts-4/#font-variant-numeric-prop (editor's draft)
  // https://drafts.csswg.org/css-fonts-4/#font-variant-caps-prop (editor's draft)
  describe('font-variant-numeric and font-variant-caps (CSS Fonts 4 §6.6, §6.7)', () => {
    it('emits RN fontVariant array for font-variant-numeric', () => {
      expect(transformDecl('font-variant-numeric', 'tabular-nums')).toEqual({
        fontVariant: ['tabular-nums'],
      });
      expect(transformDecl('font-variant-numeric', 'lining-nums tabular-nums')).toEqual({
        fontVariant: ['lining-nums', 'tabular-nums'],
      });
      expect(transformDecl('font-variant-numeric', 'oldstyle-nums proportional-nums')).toEqual({
        fontVariant: ['oldstyle-nums', 'proportional-nums'],
      });
      expect(transformDecl('font-variant-numeric', 'normal')).toEqual({
        fontVariant: [],
      });
    });

    it('rejects conflicting figure or spacing keywords in font-variant-numeric', () => {
      expect(
        captureWarnings(() => transformDecl('font-variant-numeric', 'lining-nums oldstyle-nums'))
          .result
      ).toEqual({});
      expect(
        captureWarnings(() =>
          transformDecl('font-variant-numeric', 'tabular-nums proportional-nums')
        ).result
      ).toEqual({});
    });

    it('emits RN fontVariant array for font-variant-caps', () => {
      expect(transformDecl('font-variant-caps', 'small-caps')).toEqual({
        fontVariant: ['small-caps'],
      });
      expect(transformDecl('font-variant-caps', 'normal')).toEqual({
        fontVariant: [],
      });
    });
  });

  // CSS UI 4 input-security
  describe('input-security (CSS UI 4)', () => {
    it('maps input-security to secureTextEntry and lifts it in SPECIAL_CASE_PROPS', () => {
      expect(transformDecl('input-security', 'auto')).toEqual({ secureTextEntry: true });
      expect(transformDecl('input-security', 'none')).toEqual({ secureTextEntry: false });
      expect(SPECIAL_CASE_PROPS.secureTextEntry).toEqual({
        source: 'input-security',
        validOn: ['TextInput'],
      });

      const compiled = compile(`input-security: auto;`);
      expect(compiled.specialCases).toEqual({ secureTextEntry: true });
      expect(compiled.base).toEqual({});
    });
  });

  // https://drafts.csswg.org/css-ui-4/#caret (editor's draft)
  // "Value: <'caret-color'> || <'caret-animation'> || <'caret-shape'>"
  describe('caret shorthand (CSS UI 4 §5.2.4)', () => {
    const realOS = Platform.OS;
    afterEach(() => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: realOS });
    });

    it('extracts caret-color and warns on unsupported caret-shape', () => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      const { result, warnings } = captureWarnings(() => transformDecl('caret', '#00aacc bar'));
      expect(result).toEqual({ caretColor: '#00aacc', cursorColor: '#00aacc' });
      expect(warnings.length).toBe(1);
      expect(warnings[0]).toMatch(/caret-shape/);
    });

    it('accepts caret-shape before caret-color and bare caret-color', () => {
      Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
      expect(captureWarnings(() => transformDecl('caret', 'block red')).result).toEqual({
        caretColor: 'red',
        cursorColor: 'red',
      });
      expect(captureWarnings(() => transformDecl('caret', 'auto')).result).toEqual({
        caretColor: 'auto',
      });
    });
  });

  // https://drafts.csswg.org/css-overflow-3/#overflow-control (editor's draft)
  describe('overflow-x, overflow-y, overflow-inline, overflow-block (CSS Overflow 3 §3.1)', () => {
    it('emits overflow when single axis is set or both axes match', () => {
      expect(compile(`overflow-x: hidden;`).base).toEqual({ overflow: 'hidden' });
      expect(compile(`overflow-y: scroll;`).base).toEqual({ overflow: 'scroll' });
      expect(compile(`overflow-inline: hidden; overflow-block: hidden;`).base).toEqual({
        overflow: 'hidden',
      });
      expect(compile(`overflow-x: clip;`).base).toEqual({ overflow: 'hidden' });
    });

    it('warns in dev when overflow axes conflict', () => {
      const { result, warnings } = captureWarnings(() =>
        compile(`overflow-x: hidden; overflow-y: scroll;`)
      );
      expect(result.base).toEqual({ overflow: 'scroll' });
      expect(warnings.length).toBe(1);
      expect(warnings[0]).toMatch(/overflow/i);
    });
  });

  // https://drafts.csswg.org/css-text-4/#white-space-property (editor's draft)
  describe('white-space (CSS Text 4 §3)', () => {
    it('maps nowrap to numberOfLines: 1 + ellipsizeMode: clip and normal to no-op', () => {
      expect(transformDecl('white-space', 'nowrap')).toEqual({
        ellipsizeMode: 'clip',
        numberOfLines: 1,
      });
      expect(transformDecl('white-space', 'normal')).toEqual({});
    });

    it.each(['pre', 'pre-wrap', 'break-spaces'])('warns and drops white-space: %s', value => {
      const { result, warnings } = captureWarnings(() => transformDecl('white-space', value));
      expect(result).toEqual({});
      expect(warnings.length).toBe(1);
      expect(warnings[0]).toMatch(new RegExp(value));
    });
  });
});

// https://drafts.csswg.org/css-values-4/#absolute-lengths (editor's draft)
describe('universal absolute length units (CSS Values 4 §6.2)', () => {
  // "1in = 2.54cm = 25.4mm = 101.6Q = 72pt = 6pc = 96px"
  it('folds pt, pc, in, cm, mm, Q in coerceRawValue', () => {
    expect(transformDecl('width', '1in')).toEqual({ width: 96 });
    expect(transformDecl('width', '1pc')).toEqual({ width: 16 });
    expect(transformDecl('width', '72pt')).toEqual({ width: 96 });
    expect(transformDecl('width', '2.54cm').width).toBeCloseTo(96, 6);
    expect(transformDecl('width', '25.4mm').width).toBeCloseTo(96, 6);
    expect(transformDecl('width', '101.6Q').width).toBeCloseTo(96, 6);
  });

  it('folds absolute length units inside directional shorthands', () => {
    expect(transformDecl('padding', '1pc 12pt')).toEqual({
      paddingTop: 16,
      paddingRight: 16,
      paddingBottom: 16,
      paddingLeft: 16,
    });
    expect(transformDecl('margin', '1in')).toEqual({ margin: 96 });
  });
});

// https://drafts.csswg.org/css-transforms-2/#ctm (editor's draft)
describe('transform parity (CSS Transforms 2 §6)', () => {
  // "The transformation matrix is computed from the transform, transform-origin,
  //  translate, rotate, scale, and offset properties as follows: ...
  //  Translate by the computed X, Y, and Z values of translate.
  //  Rotate by the computed <angle> about the specified axis of rotate.
  //  Scale by the computed X, Y, and Z values of scale. ...
  //  Multiply by each of the transform functions in transform from left to right."
  it('composes perspective, translate, rotate, scale, and transform in CSS Transforms 2 order', () => {
    const compiled = compile(`
      transform: skewX(10deg);
      scale: 2;
      rotate: 45deg;
      translate: 10px 20px;
      perspective: 800px;
    `);
    expect(compiled.base).toEqual({
      transform: 'perspective(800px) translate(10px, 20px) rotate(45deg) scale(2) skewX(10deg)',
    });
  });

  it('composes standalone translate/rotate/scale without losing transform regardless of declaration order', () => {
    const compiled = compile(`
      translate: 12px;
      transform: scale(1.5);
    `);
    expect(compiled.base).toEqual({
      transform: 'translateX(12px) scale(1.5)',
    });
  });

  it('normalizes a single transform: matrix3d(...) call to RN array form', () => {
    const compiled = compile(`
      transform: matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 0, 1);
    `);
    expect(compiled.base).toEqual({
      transform: [{ matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 10, 20, 0, 1] }],
    });
  });
});

describe('wave 2/4 shorthand, scroll, grid, and keyword regressions', () => {
  it('folds contrast-color() and oklch() inside border shorthands', () => {
    expect(transformDecl('border', '1px solid contrast-color(#000000)')).toEqual({
      borderColor: '#ffffff',
      borderStyle: 'solid',
      borderWidth: 1,
    });
    const oklchBorder = transformDecl('border', '1px solid oklch(0.62 0.25 29)');
    expect(oklchBorder.borderWidth).toBe(1);
    expect(oklchBorder.borderColor).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it('emits partial edge objects for scroll-padding and scroll-margin side/pair longhands', () => {
    expect(transformDecl('scroll-padding-top', '16px')).toEqual({
      __scScrollPadding: { top: 16 },
    });
    expect(transformDecl('scroll-padding-block', '10px 20px')).toEqual({
      __scScrollPadding: { bottom: 20, top: 10 },
    });
    expect(transformDecl('scroll-margin-left', '8px')).toEqual({
      __scScrollMargin: { left: 8 },
    });
    expect(transformDecl('scroll-margin-inline', '4px 12px')).toEqual({
      __scScrollMargin: { left: 4, right: 12 },
    });
  });

  it('rejects negative lengths in grid-template-rows repeat()', () => {
    expect(
      captureWarnings(() => transformDecl('grid-template-rows', 'repeat(2, -10px)')).result
    ).toEqual({});
  });

  it('recognizes CSS-wide keywords with leading whitespace', () => {
    expect(transformDecl('color', ' inherit')).toEqual(transformDecl('color', 'inherit'));
  });
});
