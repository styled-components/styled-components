import { render } from '@testing-library/react';
import React from 'react';
import { StyleSheetManager } from '../../models/StyleSheetManager';
import { getRenderedCSS, resetStyled } from '../../test/utils';
import createCompiler from '../../utils/compiler';
import prefixPlugin from '../prefix';

let styled: ReturnType<typeof resetStyled>;

/**
 * Browser floor = React 19 / ES2020: Chrome 80+ / Edge 80+ / Safari 13.1+ /
 * Firefox 74+. Prefix only when CanIUse still shows prefixed support
 * (`y x` / `a x`) in at least one floor browser.
 */
describe('prefixPlugin', () => {
  beforeEach(() => {
    styled = resetStyled();
  });

  const renderWithPrefix = (Comp: React.ComponentType) => {
    render(
      <StyleSheetManager plugins={[prefixPlugin]}>
        <Comp />
      </StyleSheetManager>
    );
  };

  // caniuse: css-appearance. At floor Chrome/Firefox/Safari `a x`.
  // Unprefixed from Chrome 84 / Firefox 80 / Safari 15.4.
  it('prefixes appearance', () => {
    const Comp = styled.div`
      appearance: none;
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -webkit-appearance: none;
        -moz-appearance: none;
        appearance: none;
      }"
    `);
  });

  // caniuse: user-select-none. Safari keeps the webkit form at the ES2020 floor.
  it('prefixes user-select', () => {
    const Comp = styled.div`
      user-select: none;
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -webkit-user-select: none;
        user-select: none;
      }"
    `);
  });

  // caniuse: css-backdrop-filter. At floor Safari/iOS `y x`.
  // Unprefixed Safari only from 18.
  it('prefixes backdrop-filter', () => {
    const Comp = styled.div`
      backdrop-filter: blur(4px);
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -webkit-backdrop-filter: blur(4px);
        backdrop-filter: blur(4px);
      }"
    `);
  });

  // caniuse: css-masks. At floor Chrome/Safari `a x`.
  // Unprefixed Chrome 120 / Safari 15.4.
  it('prefixes mask-image', () => {
    const Comp = styled.div`
      mask-image: url(mask.png);
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -webkit-mask-image: url(mask.png);
        mask-image: url(mask.png);
      }"
    `);
  });

  // caniuse: css3-tabsize. At floor Firefox `a x`. Unprefixed Firefox 91.
  it('prefixes tab-size', () => {
    const Comp = styled.div`
      tab-size: 4;
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -moz-tab-size: 4;
        tab-size: 4;
      }"
    `);
  });

  // caniuse: :read-only / :read-write moz forms needed for Firefox 74-77.
  it('expands :read-only selectors', () => {
    const Comp = styled.input`
      &:read-only {
        opacity: 0.5;
      }
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b:-moz-read-only {
        opacity: 0.5;
      }
      .b:read-only {
        opacity: 0.5;
      }"
    `);
  });

  // caniuse: css-hyphens. Safari unprefixed from 17.
  it('prefixes hyphens', () => {
    const Comp = styled.div`
      hyphens: auto;
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -webkit-hyphens: auto;
        hyphens: auto;
      }"
    `);
  });

  // caniuse: css-image-set. At floor Chrome/Safari `a x`.
  it('prefixes image-set() in values', () => {
    const Comp = styled.div`
      background-image: image-set(url(a.png) 1x, url(a-2x.png) 2x);
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        background-image: image-set(url(a.png) 1x, url(a-2x.png) 2x);
      }"
    `);
  });

  // caniuse: css-line-clamp. At floor Chrome/Safari `y x` (webkit-prefixed form).
  it('prefixes line-clamp', () => {
    const Comp = styled.div`
      line-clamp: 3;
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -webkit-line-clamp: 3;
        line-clamp: 3;
      }"
    `);
  });

  // caniuse: css-boxdecorationbreak. At floor Chrome/Safari `a x`.
  it('prefixes box-decoration-break', () => {
    const Comp = styled.div`
      box-decoration-break: clone;
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -webkit-box-decoration-break: clone;
        box-decoration-break: clone;
      }"
    `);
  });

  // caniuse: text-size-adjust. At floor iOS `y x`.
  it('prefixes text-size-adjust', () => {
    const Comp = styled.div`
      text-size-adjust: 100%;
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -webkit-text-size-adjust: 100%;
        text-size-adjust: 100%;
      }"
    `);
  });

  it('does not prefix properties or selectors unprefixed at the React 19 / ES2020 floor', () => {
    const Comp = styled.input`
      display: flex;
      transform: translateX(1px);
      transition: opacity 200ms;
      position: sticky;
      filter: blur(2px);
      clip-path: circle(50%);
      writing-mode: vertical-rl;
      column-count: 3;
      font-feature-settings: 'smcp';
      margin-inline-start: 8px;
      padding-inline-end: 4px;
      scroll-snap-type: x mandatory;
      &::placeholder {
        color: gray;
      }
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        display: flex;
        transform: translateX(1px);
        transition: opacity 200ms;
        position: sticky;
        filter: blur(2px);
        clip-path: circle(50%);
        writing-mode: vertical-rl;
        column-count: 3;
        font-feature-settings: 'smcp';
        margin-inline-start: 8px;
        padding-inline-end: 4px;
        scroll-snap-type: x mandatory;
      }
      .b::placeholder {
        color: gray;
      }"
    `);
  });

  it('leaves already-prefixed declarations alone', () => {
    const Comp = styled.div`
      -webkit-appearance: none;
    `;
    renderWithPrefix(Comp);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        -webkit-appearance: none;
      }"
    `);
  });

  describe('plugin gate', () => {
    let warnSpy: jest.SpyInstance;

    beforeEach(() => {
      warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    afterEach(() => {
      warnSpy.mockRestore();
    });

    it('does not warn for a well-formed custom plugin composed with prefixPlugin', () => {
      const projectPrefixes = {
        name: 'project-prefixes',
        decl: (prop: string, value: string) =>
          prop === 'transform-style'
            ? [
                { prop: '-webkit-transform-style', value },
                { prop, value },
              ]
            : undefined,
      };
      const Comp = styled.div`
        transform-style: preserve-3d;
        appearance: none;
      `;
      render(
        <StyleSheetManager plugins={[prefixPlugin, projectPrefixes]}>
          <Comp />
        </StyleSheetManager>
      );
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('warns when a stylis middleware function is passed', () => {
      // A named function reads as `{ name: string }`, which is how a legacy
      // stylis middleware structurally satisfies the SCPlugin type.
      function stylisPrefixer() {}
      const Comp = styled.div`
        appearance: none;
      `;
      render(
        <StyleSheetManager plugins={[stylisPrefixer]}>
          <Comp />
        </StyleSheetManager>
      );
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('stylis'));
    });

    it('warns when a plugin has neither rw nor decl', () => {
      const noop = { name: 'noop-plugin' };
      const Comp = styled.div`
        appearance: none;
      `;
      render(
        <StyleSheetManager plugins={[noop]}>
          <Comp />
        </StyleSheetManager>
      );
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('noop-plugin'));
    });
  });

  describe('composition', () => {
    const projectPrefixes = {
      name: 'project-prefixes',
      decl: (prop: string, value: string) =>
        prop === 'transform-style'
          ? [
              { prop: '-webkit-transform-style', value },
              { prop, value },
            ]
          : undefined,
    };

    it('composes a custom prefix plugin after prefixPlugin', () => {
      const Comp = styled.div`
        transform-style: preserve-3d;
        appearance: none;
      `;
      render(
        <StyleSheetManager plugins={[prefixPlugin, projectPrefixes]}>
          <Comp />
        </StyleSheetManager>
      );
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          -webkit-transform-style: preserve-3d;
          transform-style: preserve-3d;
          -webkit-appearance: none;
          -moz-appearance: none;
          appearance: none;
        }"
      `);
    });

    it('does not double-prefix the custom output in reverse order', () => {
      const Comp = styled.div`
        transform-style: preserve-3d;
      `;
      render(
        <StyleSheetManager plugins={[projectPrefixes, prefixPlugin]}>
          <Comp />
        </StyleSheetManager>
      );
      // projectPrefixes emits `-webkit-transform-style` first; prefixPlugin's
      // leading-dash passthrough must not re-prefix it.
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          -webkit-transform-style: preserve-3d;
          transform-style: preserve-3d;
        }"
      `);
    });

    it('maps later plugins over every result an earlier plugin emitted', () => {
      // Reacts only to a form prefixPlugin produces, so the rewrite lands only
      // when it runs after prefixPlugin.
      const doubleWebkitBlur = {
        name: 'double-webkit-blur',
        decl: (prop: string, value: string) =>
          prop === '-webkit-backdrop-filter' ? { prop, value: 'blur(8px)' } : undefined,
      };
      const Comp = styled.div`
        backdrop-filter: blur(4px);
      `;
      render(
        <>
          <StyleSheetManager plugins={[prefixPlugin, doubleWebkitBlur]}>
            <Comp />
          </StyleSheetManager>
          <StyleSheetManager plugins={[doubleWebkitBlur, prefixPlugin]}>
            <Comp />
          </StyleSheetManager>
        </>
      );
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".b {
          -webkit-backdrop-filter: blur(8px);
          backdrop-filter: blur(4px);
        }
        .c {
          -webkit-backdrop-filter: blur(4px);
          backdrop-filter: blur(4px);
        }"
      `);
    });
  });

  describe('scoping', () => {
    it('is opt-in per StyleSheetManager subtree', () => {
      const A = styled.div`
        appearance: none;
      `;
      const B = styled.div`
        appearance: auto;
      `;
      render(
        <>
          <StyleSheetManager plugins={[prefixPlugin]}>
            <A />
          </StyleSheetManager>
          <B />
        </>
      );
      expect(getRenderedCSS()).toMatchInlineSnapshot(`
        ".c {
          -webkit-appearance: none;
          -moz-appearance: none;
          appearance: none;
        }
        .d {
          appearance: auto;
        }"
      `);
    });
  });

  describe('composed property+value prefixing and selector lists', () => {
    const compile = (css: string, selector = '.a') =>
      createCompiler({ plugins: [prefixPlugin] }).compile(css, selector);

    it('prefixes both mask-image and image-set() together', () => {
      expect(compile('mask-image: image-set(url(a.png) 1x, url(a-2x.png) 2x);')).toEqual([
        '.a{-webkit-mask-image:-webkit-image-set(url(a.png) 1x, url(a-2x.png) 2x);mask-image:-webkit-image-set(url(a.png) 1x, url(a-2x.png) 2x);mask-image:image-set(url(a.png) 1x, url(a-2x.png) 2x);}',
      ]);
    });

    it('does not double-prefix mask-image when -webkit-image-set() is already authored', () => {
      expect(compile('mask-image: -webkit-image-set(url(a.png) 1x);')).toEqual([
        '.a{-webkit-mask-image:-webkit-image-set(url(a.png) 1x);mask-image:-webkit-image-set(url(a.png) 1x);}',
      ]);
    });

    it('rewrites each selector independently in a comma-joined :read-only and :read-write list', () => {
      expect(compile('.a::placeholder, .b:read-only { color: gray; }', '')).toEqual([
        '.a::placeholder{color:gray;}',
        '.b:-moz-read-only{color:gray;}',
        '.b:read-only{color:gray;}',
      ]);
      expect(prefixPlugin.rw?.('.a:read-only, .b:read-write')).toEqual([
        '.a:-moz-read-only',
        '.a:read-only',
        '.b:-moz-read-write',
        '.b:read-write',
      ]);
    });

    it('leaves ::placeholder untouched', () => {
      expect(prefixPlugin.rw?.('.a::placeholder')).toBe('.a::placeholder');
    });

    it('leaves :read-only and :read-write untouched inside attribute strings, brackets, and longer names', () => {
      expect(prefixPlugin.rw?.('[data-x=":read-only"]')).toBe('[data-x=":read-only"]');
      expect(prefixPlugin.rw?.('[data-x=":read-write"]')).toBe('[data-x=":read-write"]');
      expect(prefixPlugin.rw?.('.a:read-only-mode')).toBe('.a:read-only-mode');
      expect(prefixPlugin.rw?.('.a:read-write-mode')).toBe('.a:read-write-mode');
    });

    it('does not split commas inside functional pseudo-classes', () => {
      expect(prefixPlugin.rw?.(':is(.a, .b):read-only')).toEqual([
        ':is(.a, .b):-moz-read-only',
        ':is(.a, .b):read-only',
      ]);
    });

    it('preserves trailing escaped spaces in comma-separated selector lists', () => {
      expect(prefixPlugin.rw?.('.a\\ , .b:read-only')).toEqual([
        '.a\\ ',
        '.b:-moz-read-only',
        '.b:read-only',
      ]);
    });

    it('skips empty segments in comma-separated selector lists', () => {
      expect(prefixPlugin.rw?.('.a:read-write, , .b:read-only')).toEqual([
        '.a:-moz-read-write',
        '.a:read-write',
        '.b:-moz-read-only',
        '.b:read-only',
      ]);
    });

    it('ends unclosed strings on raw newlines when splitting selector lists', () => {
      expect(prefixPlugin.rw?.('[a="x\n], .b:read-only')).toEqual([
        '[a="x\n]',
        '.b:-moz-read-only',
        '.b:read-only',
      ]);
      expect(prefixPlugin.rw?.('[a="x\\\r\n,"], .b:read-only')).toEqual([
        '[a="x\\\r\n,"]',
        '.b:-moz-read-only',
        '.b:read-only',
      ]);
    });

    it('matches nested block closers with a stack when splitting selector lists', () => {
      expect(prefixPlugin.rw?.(':is([a)], .b):read-only')).toEqual([
        ':is([a)], .b):-moz-read-only',
        ':is([a)], .b):read-only',
      ]);
      expect(prefixPlugin.rw?.('{a, b}, .c:read-only')).toEqual([
        '{a, b}',
        '.c:-moz-read-only',
        '.c:read-only',
      ]);
    });

    it('leaves -moz-image-set() and quoted image-set() inside url() untouched', () => {
      expect(
        prefixPlugin.decl?.('background-image', '-moz-image-set(url(a.png) 1x)')
      ).toBeUndefined();
      expect(prefixPlugin.decl?.('background-image', 'url("image-set(a)")')).toBeUndefined();
      expect(prefixPlugin.decl?.('background-image', 'url(image-set(a))')).toBeUndefined();
      expect(compile('mask-image: -moz-image-set(url(a.png) 1x);')).toEqual([
        '.a{-webkit-mask-image:-moz-image-set(url(a.png) 1x);mask-image:-moz-image-set(url(a.png) 1x);}',
      ]);
      expect(compile('mask-image: url("image-set(a)");')).toEqual([
        '.a{-webkit-mask-image:url("image-set(a)");mask-image:url("image-set(a)");}',
      ]);
      expect(compile('mask-image: image-set(url(a.png) 1x);')).toEqual([
        '.a{-webkit-mask-image:-webkit-image-set(url(a.png) 1x);mask-image:-webkit-image-set(url(a.png) 1x);mask-image:image-set(url(a.png) 1x);}',
      ]);
    });

    it('keeps strings open across hex escapes followed by a newline in selectors and image-set values', () => {
      expect(prefixPlugin.rw?.('[a="\\31\n],"], .b:read-only')).toEqual([
        '[a="\\31\n],"]',
        '.b:-moz-read-only',
        '.b:read-only',
      ]);
      expect(
        prefixPlugin.decl?.('background-image', 'url("a\\31\n x image-set(b)")')
      ).toBeUndefined();
      expect(
        prefixPlugin.decl?.(
          'background-image',
          'cross-fade(url("a\\31\nx"), image-set(url(b.png) 1x))'
        )
      ).toEqual([
        {
          prop: 'background-image',
          value: 'cross-fade(url("a\\31\nx"), -webkit-image-set(url(b.png) 1x))',
        },
        {
          prop: 'background-image',
          value: 'cross-fade(url("a\\31\nx"), image-set(url(b.png) 1x))',
        },
      ]);
    });
  });
});
