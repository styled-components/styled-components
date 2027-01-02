import { render } from '@testing-library/react';
import React from 'react';
import { StyleSheetManager } from '../../models/StyleSheetManager';
import { getRenderedCSS, resetStyled } from '../../test/utils';
import rtl from '../rtl';

let styled: ReturnType<typeof resetStyled>;

describe('rtl plugin', () => {
  beforeEach(() => {
    styled = resetStyled();
  });

  const renderWithRtl = (Comp: React.ComponentType) => {
    render(
      <StyleSheetManager plugins={[rtl]}>
        <Comp />
      </StyleSheetManager>
    );
  };

  describe('property swaps', () => {
    it('swaps padding-left to padding-right', () => {
      const Comp = styled.div`
        padding-left: 5px;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          padding-right: 5px;
        }"
      `);
    });

    it('swaps margin-right to margin-left', () => {
      const Comp = styled.div`
        margin-right: 10px;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          margin-left: 10px;
        }"
      `);
    });

    it('swaps border-left-color to border-right-color', () => {
      const Comp = styled.div`
        border-left-color: red;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          border-right-color: red;
        }"
      `);
    });

    it('swaps border-top-left-radius', () => {
      const Comp = styled.div`
        border-top-left-radius: 4px;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          border-top-right-radius: 4px;
        }"
      `);
    });

    it('swaps physical `left` positional property', () => {
      const Comp = styled.div`
        position: absolute;
        left: 0;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          position: absolute;
          right: 0;
        }"
      `);
    });

    it('leaves logical properties alone', () => {
      const Comp = styled.div`
        margin-inline-start: 8px;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          margin-inline-start: 8px;
        }"
      `);
    });
  });

  describe('directional value keywords', () => {
    it('flips float: left', () => {
      const Comp = styled.div`
        float: left;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          float: right;
        }"
      `);
    });

    it('flips text-align: right', () => {
      const Comp = styled.div`
        text-align: right;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          text-align: left;
        }"
      `);
    });

    it('leaves text-align: center alone', () => {
      const Comp = styled.div`
        text-align: center;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          text-align: center;
        }"
      `);
    });

    it('does NOT flip `left` inside an unrelated property value', () => {
      // Custom property names shouldn't be interpreted as direction keywords.
      const Comp = styled.div`
        content: 'left';
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          content: 'left';
        }"
      `);
    });
  });

  describe('4-value shorthand swap', () => {
    it('swaps position 1 and 3 of padding: t r b l', () => {
      const Comp = styled.div`
        padding: 1px 2px 3px 4px;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          padding: 1px 4px 3px 2px;
        }"
      `);
    });

    it('swaps 4-value margin', () => {
      const Comp = styled.div`
        margin: 0 8px 0 16px;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          margin: 0 16px 0 8px;
        }"
      `);
    });

    it('leaves 2-value shorthand alone (symmetric)', () => {
      const Comp = styled.div`
        padding: 8px 16px;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          padding: 8px 16px;
        }"
      `);
    });

    it('leaves 1-value shorthand alone', () => {
      const Comp = styled.div`
        margin: 4px;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          margin: 4px;
        }"
      `);
    });

    it('preserves parens when tokenizing 4-value shorthand', () => {
      const Comp = styled.div`
        padding: calc(1px + 2px) 2px 3px 4px;
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          padding: calc(1px + 2px) 4px 3px 2px;
        }"
      `);
    });
  });

  describe('4-value shorthand tokens', () => {
    it.each([
      ['a string holding spaces', '"x }html{display:none} y z"', undefined],
      ['a url holding spaces', 'url(a b c d)', undefined],
      ['a string as one of four', '"a b" 1px 2px 3px', undefined],
      ['a hex escape that swapping could join to another token', '\\75 b c rl(a)', undefined],
      ['tabs between values', '1px\t2px\t3px\t4px', { prop: 'margin', value: '1px 4px 3px 2px' }],
      [
        'line feeds between values',
        '1px\n2px\n3px\n4px',
        { prop: 'margin', value: '1px 4px 3px 2px' },
      ],
      ['3-value shorthand with !important', '10px 20px 30px !important', undefined],
      [
        '4-value shorthand with !important',
        '1px 2px 3px 4px !important',
        { prop: 'margin', value: '1px 4px 3px 2px !important' },
      ],
      [
        '4-value shorthand with no space before !important',
        '1px 2px 3px 4px!important',
        { prop: 'margin', value: '1px 4px 3px 2px!important' },
      ],
      [
        '4-value shorthand with space after !',
        '1px 2px 3px 4px ! important',
        { prop: 'margin', value: '1px 4px 3px 2px ! important' },
      ],
      [
        'form feeds between values',
        '1px\f2px\f3px\f4px',
        { prop: 'margin', value: '1px 4px 3px 2px' },
      ],
      [
        '4-value shorthand with form feed before !important',
        '1px 2px 3px 4px\f!important',
        { prop: 'margin', value: '1px 4px 3px 2px\f!important' },
      ],
      [
        '4-value shorthand with form feed after !',
        '1px 2px 3px 4px !\fimportant',
        { prop: 'margin', value: '1px 4px 3px 2px !\fimportant' },
      ],
      [
        '4-value shorthand with trailing form feed after !important',
        '1px 2px 3px 4px !important\f',
        { prop: 'margin', value: '1px 4px 3px 2px !important\f' },
      ],
      [
        '4-value shorthand with trailing space after !important',
        '1px 2px 3px 4px !important ',
        { prop: 'margin', value: '1px 4px 3px 2px !important ' },
      ],
      [
        '4-value shorthand with trailing token after !important',
        '1px 2px 3px 4px !important extra',
        undefined,
      ],
      [
        'var() fallback holding !important as a single value',
        'var(--x, 4px !important)',
        undefined,
      ],
      [
        '4-value shorthand with var() fallback holding !important',
        '1px 2px 3px var(--x, 4px !important)',
        { prop: 'margin', value: '1px var(--x, 4px !important) 3px 2px' },
      ],
    ])('leaves or swaps %s without changing what a token means', (_label, value, expected) => {
      expect(rtl.decl?.('margin', value)).toEqual(expected);
    });

    it('preserves uppercase !IMPORTANT casing when swapping 4-value padding', () => {
      expect(rtl.decl?.('padding', '1px 2px 3px 4px !IMPORTANT')).toEqual({
        prop: 'padding',
        value: '1px 4px 3px 2px !IMPORTANT',
      });
    });
  });

  describe('shorthands of the swapped longhands', () => {
    // css-position-3 #inset-shorthands: "assigning values to the longhands representing each
    // side exactly as the margin property does for its longhands."
    // css-scroll-snap-1 #scroll-margin uses the same words, and #scroll-padding says the same
    // with "exactly as the padding property does".
    it.each(['inset', 'scroll-margin', 'scroll-padding'])('swaps right and left in %s', prop => {
      expect(rtl.decl?.(prop, '1px 2px 3px 4px')).toEqual({ prop, value: '1px 4px 3px 2px' });
      expect(rtl.decl?.(prop, '1px 2px 3px')).toBeUndefined();
      expect(rtl.decl?.(prop, '1px 2px')).toBeUndefined();
      expect(rtl.decl?.(prop, '1px')).toBeUndefined();
    });

    // css-borders-4 #border-radius: "The four values for each radii are given in the order
    // top-left, top-right, bottom-right, bottom-left. If bottom-left is omitted it is the same
    // as top-right. If bottom-right is omitted it is the same as top-left. If top-right is
    // omitted it is the same as top-left."
    // "If values are given before and after the slash, then the values before the slash set the
    // horizontal radii and the values after the slash set the vertical radii."
    it.each([
      ['1px 2px 3px 4px', '2px 1px 4px 3px'],
      ['1px 2px 3px', '2px 1px 2px 3px'],
      ['1px 2px', '2px 1px'],
      ['8px 0 0 8px !important', '0 8px 8px 0 !important'],
      ['1px 2px 3px 4px / 5px 6px 7px 8px', '2px 1px 4px 3px / 6px 5px 8px 7px'],
      ['1px 2px/3px', '2px 1px / 3px'],
      ['1px / 2px 3px', '1px / 3px 2px'],
      ['calc(8px / 2) var(--r, 1px 2px)', 'var(--r, 1px 2px) calc(8px / 2)'],
    ])('swaps the left and right corners of border-radius: %s', (value, expected) => {
      expect(rtl.decl?.('border-radius', value)).toEqual({
        prop: 'border-radius',
        value: expected,
      });
    });

    it.each([
      ['one radius', '4px'],
      ['one elliptical radius', '10px/5px'],
      ['matching corners', '4px 4px 0 0'],
      ['a slash inside a function', 'calc(8px / 2)'],
      ['a quote', '"a b" 1px'],
    ])('leaves border-radius with %s as written', (_label, value) => {
      expect(rtl.decl?.('border-radius', value)).toBeUndefined();
    });

    it('matches the longhands in a rendered component', () => {
      const Comp = styled.div`
        inset: 0 auto 0 8px;
        border-radius: 0 4px 4px 0;
        @media (min-width: 1px) {
          left: 8px;
          border-top-right-radius: 4px;
        }
      `;
      renderWithRtl(Comp);
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          inset: 0 8px 0 auto;
          border-radius: 4px 0 0 4px;
        }
        @media (min-width:1px) {
          .b {
            right: 8px;
            border-top-left-radius: 4px;
          }
        }"
      `);
    });
  });

  describe('scoping', () => {
    it('is opt-in per StyleSheetManager subtree', () => {
      const A = styled.div`
        padding-left: 5px;
      `;
      const B = styled.div`
        padding-left: 10px;
      `;
      render(
        <>
          <StyleSheetManager plugins={[rtl]}>
            <A />
          </StyleSheetManager>
          <B />
        </>
      );
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".c {
          padding-right: 5px;
        }
        .d {
          padding-left: 10px;
        }"
      `);
    });
  });
});
