import { act, render } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import React from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import ServerStyleSheet from '../../models/ServerStyleSheet';
import WebGlobalStyle, {
  deleteInstance,
  getInstance,
  liveInstanceCount,
  writeInstance,
} from '../../models/WebGlobalStyle';
import { mainCompiler, mainSheet, StyleSheetManager } from '../../models/StyleSheetManager';
import ThemeProvider from '../../models/ThemeProvider';
import StyleSheet from '../../sheet';
import { getGroup } from '../../sheet/GroupedTag';
import { groupForId } from '../../sheet/GroupIDAllocator';
import { resetWarnOnce } from '../../utils/warnOnce';
import { getRenderedCSS, rehydrateTestStyles, resetStyled } from '../../test/utils';
import createGlobalStyle from '../createGlobalStyle';
import css from '../css';
import keyframes from '../keyframes';
import styled from '../styled';

/** A render pass and its commit, on the model alone. */
const renderInto = (gs: WebGlobalStyle<any>, instance: string, ctx: any, sheet: StyleSheet) =>
  gs.renderStyles(instance, gs.computeRules(instance, ctx, mainCompiler), sheet);

describe(`createGlobalStyle`, () => {
  beforeEach(() => {
    resetStyled();
  });

  it(`injects global <style> when rendered`, () => {
    const Component = createGlobalStyle`[data-test-inject]{color:red;} `;
    render(<Component />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-test-inject] {
        color: red;
      }"
    `);
  });

  describe('a slot at the start of a statement', () => {
    const body = css`
      body {
        margin: 0;
      }
    `;

    it.each<[string, unknown, string]>([
      ['a css fragment', body, 'html'],
      ['a css fragment', body, '.foo'],
      ['a function returning a css fragment', () => body, 'html'],
      ['a function returning a css fragment', () => body, '.foo'],
      ['a function returning a string', () => 'body { margin: 0; }', 'html'],
      ['a function returning a string', () => 'body { margin: 0; }', '.foo'],
    ])('keeps %s with no semicolon before `%s`', (_title, mixin, selector) => {
      const strings = Object.assign(['', `\n${selector} { top: 0; }`], {
        raw: ['', `\n${selector} { top: 0; }`],
      });
      const Component = createGlobalStyle(strings, mixin as string);
      render(<Component />);
      expect(getRenderedCSS()).toEqual(`body {\n  margin: 0;\n}\n${selector} {\n  top: 0;\n}`);
    });

    it('keeps a component before a type selector', () => {
      const Child = resetStyled().span``;
      const Component = createGlobalStyle`${Child} h2 { top: 0; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(`.${Child.styledComponentId} h2 {\n  top: 0;\n}`);
    });

    it.each<[string, unknown]>([
      ['a string', 'body { margin: 0; }'],
      ['a function returning a string', () => 'body { margin: 0; }'],
      ['a css fragment', body],
    ])('keeps a mixin held by %s beside a component selector', (_title, mixin) => {
      const Child = resetStyled().span``;
      const Component = createGlobalStyle`${mixin as string} ${Child} h2 { top: 0; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(
        `body {\n  margin: 0;\n}\n.${Child.styledComponentId} h2 {\n  top: 0;\n}`
      );
    });

    it.each<[string, unknown]>([
      ['a string', 'body { margin: 0; }'],
      ['a css fragment', body],
    ])('keeps a mixin held by %s beside a selector list', (_title, mixin) => {
      const Component = createGlobalStyle`${mixin as string} ${'h1, h2'} { top: 0; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual('body {\n  margin: 0;\n}\nh1, h2 {\n  top: 0;\n}');
    });

    it('writes keyframes used after a mixin with no semicolon', () => {
      const spin = keyframes`
        to {
          top: 0;
        }
      `;
      const Component = createGlobalStyle`
        ${body}
        .foo {
          animation: ${spin} 1s;
        }
      `;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(
        `@keyframes ${spin.id.replace('sc-keyframes-', '')} {\n  to {\n    top: 0;\n  }\n}\nbody {\n  margin: 0;\n}\n.foo {\n  animation: ${spin.id.replace('sc-keyframes-', '')} 1s;\n}`
      );
    });

    it('keeps a value with no semicolon of its own as a declaration before a rule', () => {
      const Component = createGlobalStyle`
        body {
          ${() => 'color: red'}
          h2 {
            top: 0;
          }
        }
      `;
      render(<Component />);
      expect(getRenderedCSS()).toEqual('body {\n  color: red;\n}\nbody h2 {\n  top: 0;\n}');
    });

    it('drops the first selector of a list when its slot is empty', () => {
      const Component = createGlobalStyle`${false}, h2 { top: 0; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual('h2 {\n  top: 0;\n}');
    });
  });

  it('drops the statement around a stray `}` and keeps the rule on the next line', () => {
    const Component = createGlobalStyle`body { color: red; } }
      html { margin: 0; }`;
    render(<Component />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: red;
      }
      html {
        margin: 0;
      }"
    `);
  });

  it('drops a statement whose template leaves a paren open for a value to close', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    resetWarnOnce();
    const Component = createGlobalStyle`body { color: red; } a { width: calc(${'1px)'}; top: 0; }`;
    render(<Component />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: red;
      }"
    `);
    expect(warn.mock.calls).toEqual([
      [
        '[sc] `width: calc(${...}; top: 0; }` holds a `(`, a `[`, or a quote that never closes, so it and everything after it in that text are dropped. Close it, and keep a string on one line.',
      ],
    ]);
    warn.mockRestore();
  });

  it('keeps its rules when an interpolated value holds a `;`', () => {
    const Component = createGlobalStyle`body { color: ${'red; top: 0'}; }`;
    render(<Component />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: red;
        top: 0;
      }"
    `);
  });

  describe('a value holds only declarations and whole rules', () => {
    const after = 'a {\n  top: 0;\n}';
    const redBody = 'body {\n  color: red;\n}';

    beforeEach(() => {
      jest.spyOn(console, 'warn').mockImplementation(() => {});
    });

    it.each<[string, string, string]>([
      ['a `}` after a semicolon', 'red; } html { display: none', redBody + '\n' + after],
      ['a `}` with no semicolon', 'red } html { display: none }', after],
      [
        'a `}` before an @import',
        'red; } @import url(//x/y.css); .x { top: 0',
        redBody + '\n' + after,
      ],
      ['a bare `}`', 'red; }', redBody + '\n' + after],
    ])(
      'drops %s, its statement, and what follows it in a declaration value',
      (_title, value, expected) => {
        const Component = createGlobalStyle`body { color: ${value}; } a { top: 0; }`;
        render(<Component />);
        expect(getRenderedCSS()).toEqual(expected);
      }
    );

    it.each<[string, () => React.ComponentType]>([
      [
        'a style object',
        () => createGlobalStyle({ body: { color: 'red; } html { display: none' } }),
      ],
      [
        'a style object from css',
        () => createGlobalStyle`${css({ body: { color: 'red; } html { display: none' } })}`,
      ],
      [
        'a style object returned by a function',
        () => createGlobalStyle`${() => ({ body: { color: 'red; } html { display: none' } })}`,
      ],
    ])('keeps a value in %s inside its rule', (_title, build) => {
      const Component = build();
      render(<Component />);
      expect(getRenderedCSS()).toEqual(redBody);
    });

    it.each<[string, () => React.ComponentType]>([
      ['a style object', () => createGlobalStyle({ a: { color: '"', top: '"} x"', left: '0' } })],
      [
        'a style object returned by a function',
        () => createGlobalStyle`${() => ({ a: { color: '"', top: '"} x"', left: '0' } })}`,
      ],
    ])('does not let two values in %s pair up across their keys', (_title, build) => {
      const Component = build();
      render(<Component />);
      expect(getRenderedCSS()).toEqual('a {\n  top: "} x";\n  left: 0;\n}');
    });

    it.each<[string, () => React.ComponentType]>([
      ['a style object', () => createGlobalStyle({ body: { color: 'red; top: 0' } })],
      [
        'a style object returned by a function',
        () => createGlobalStyle`${() => ({ body: { color: 'red; top: 0' } })}`,
      ],
    ])('keeps a `;` in a value in %s', (_title, build) => {
      const Component = build();
      render(<Component />);
      expect(getRenderedCSS()).toEqual('body {\n  color: red;\n  top: 0;\n}');
    });

    it('drops a `}` returned by a function', () => {
      const Component = createGlobalStyle`body { color: ${() => 'red; } html { display: none'}; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(redBody);
    });

    it('keeps a `}` from leaving a nested block in an at-rule', () => {
      const Component = createGlobalStyle`@media print { a { top: ${'0; } } html { display: none'}; } b { top: 1; } }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(
        '@media print {\n  a {\n    top: 0;\n  }\n  b {\n    top: 1;\n  }\n}'
      );
    });

    it('drops a `}` in a value in a block slot', () => {
      const Component = createGlobalStyle`body { ${'color: red; } html { display: none }'} } a { top: 0; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(redBody + '\n' + after);
    });

    it('drops a `}` in a selector value', () => {
      const Component = createGlobalStyle`${'a } html'} { top: 0; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual('');
    });

    it.each<[string, () => React.ComponentType, string]>([
      [
        'a quote the template opened',
        () =>
          createGlobalStyle`a { content: "${'"; } html { display: none } b { content: "'}"; top: 0; }`,
        'a {\n  content: "";\n  top: 0;\n}',
      ],
      [
        'a paren the template opened',
        () =>
          createGlobalStyle`a { width: calc(${'1px); } html { display: none } b { width: calc(1px'}); top: 0; }`,
        'a {\n  width: calc(1px);\n  top: 0;\n}',
      ],
      [
        'a comment the template opened',
        () => createGlobalStyle`a { /* ${'*/ } html { display: none } /*'} */ top: 0; }`,
        'a {\n  top: 0;\n}',
      ],
      [
        'a raw newline ending a string the value opened',
        () => createGlobalStyle`a { color: ${'"\n } html { display: none }'}; top: 0; }`,
        'a {\n  top: 0;\n}',
      ],
      [
        'an object value',
        () =>
          createGlobalStyle`a { ${{ color: 'red; } html { display: none' } as unknown as string} }`,
        'a {\n  color: red;\n}',
      ],
      [
        'a css fragment',
        () => createGlobalStyle`a { color: ${css`${'red; } html { display: none'}`}; }`,
        'a {\n  color: red;\n}',
      ],
    ])('drops a `}` past %s', (_title, make, expected) => {
      const Component = make();
      render(<Component />);
      expect(getRenderedCSS()).toEqual(expected);
    });

    it('drops a `}` past a string the template left open on an earlier line', () => {
      const Component = createGlobalStyle`a { content: "x
        ; color: ${'red; } html { display: none }'}; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual('');
    });

    it.each<[string, string, string]>([
      ['at the root', 'body { color: red', ''],
      ['after whole statements', 'a { top: 0; } body { color: red', after],
      ['with its block left open in a string', 'a { top: 0; } body { content: "x', after],
    ])('drops a statement with an unclosed `{` %s', (_title, value, expected) => {
      const Component = createGlobalStyle`${value}`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(expected);
    });

    it('drops an unclosed `{` in a block slot without taking the declaration after it', () => {
      const Component = createGlobalStyle`a { ${'b { top: 1'} top: 0; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(after);
    });

    it('drops an unclosed `{` in a declaration value without changing the template around it', () => {
      const Component = createGlobalStyle`body { color: ${'red; a { top: 1'}; margin: 0; } html { top: 2; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(
        'body {\n  color: red;\n  margin: 0;\n}\nhtml {\n  top: 2;\n}'
      );
    });

    it('drops a value that opens a block for the template to close', () => {
      const Component = createGlobalStyle`${'body {'} color: red; }
        a { top: 0; }`;
      render(<Component />);
      expect(getRenderedCSS()).toEqual(after);
    });

    it.each<[string, () => React.ComponentType, string]>([
      [
        'declarations',
        () => createGlobalStyle`body { color: ${'red; top: 0'}; }`,
        'body {\n  color: red;\n  top: 0;\n}',
      ],
      ['a whole rule', () => createGlobalStyle`${'body { color: red }'}`, redBody],
      [
        'several whole rules',
        () => createGlobalStyle`${'a { top: 0 } body { color: red }'}`,
        after + '\n' + redBody,
      ],
      [
        'a function returning whole rules',
        () => createGlobalStyle`${() => 'a { top: 0 } body { color: red }'}`,
        after + '\n' + redBody,
      ],
      [
        'declarations then a nested whole rule in a declaration value',
        () => createGlobalStyle`body { color: ${'red; a { top: 0 }'}; }`,
        redBody + '\nbody a {\n  top: 0;\n}',
      ],
      [
        'a `}` in a string the value holds',
        () => createGlobalStyle`${'a::before { content: "}" }'}`,
        'a::before {\n  content: "}";\n}',
      ],
      [
        'a `}` in a string the template holds, beside a value that takes the joined text',
        () => createGlobalStyle`a { content: "${'}'}"; color: ${'red; top: 0'}; }`,
        'a {\n  content: "}";\n  color: red;\n  top: 0;\n}',
      ],
    ])('keeps %s', (_title, make, expected) => {
      const Component = make();
      render(<Component />);
      expect(getRenderedCSS()).toEqual(expected);
    });

    describe('the template blocks come from authored text alone', () => {
      const EVIL = 'html { display: none }';

      it.each<[string, () => React.ComponentType, string]>([
        [
          'a comment formed across a slot',
          () => createGlobalStyle`a { font: 12px/${'*x*/} ' + EVIL} serif; }`,
          '',
        ],
        [
          'a comment formed across a slot from the other side',
          () => createGlobalStyle`a { *${'/} ' + EVIL + ' /* z'} x: y; }`,
          '',
        ],
        [
          'a stray comment close in an earlier value',
          () => createGlobalStyle`a { x: ${'*/'}; y: ${'} ' + EVIL + ' //'}; }`,
          'a {\n  x: */;\n}',
        ],
        [
          'a comment opened by an earlier value',
          () => createGlobalStyle`a { x: ${'/*'}; y: ${'{ */ } ' + EVIL + ' /*'}; } b { c: d; }`,
          'a html {\n  display: none;\n}\nb {\n  c: d;\n}',
        ],
        [
          'a slot inside an authored comment',
          () => createGlobalStyle`a { /* ${'{ */ } ' + EVIL + ' /*'} */ x: ${'y; z: 1'}; }`,
          'a {\n  x: y;\n  z: 1;\n}',
        ],
        [
          'a quote opened by an earlier value, read from a fragment',
          () => createGlobalStyle`a { color: ${'"'}; ${css`b: ${'"; } ' + EVIL + ' x { y: "'};`} }`,
          // One string value. The formatter behind `getRenderedCSS` collapses spaces inside it.
          'a {\n  b: "; } html{ display:none } x{ y:";\n}',
        ],
      ])('writes nothing outside its block through %s', (_title, make, expected) => {
        const Component = make();
        render(<Component />);
        expect(getRenderedCSS()).toEqual(expected);
      });

      it('keeps an authored block when two values hold quotes around its brace', () => {
        const Component = createGlobalStyle`a { x: ${'"'} b { ${'"'} top: 0; } ${EVIL} }`;
        render(<Component />);
        expect(getRenderedCSS()).toEqual('a html {\n  display: none;\n}');
      });

      it('keeps an authored rule inside its at-rule when a value ends in a backslash', () => {
        const Component = createGlobalStyle`@media print { a${'\\'}{ top: 0; } .secret { color: red; } }`;
        render(<Component />);
        expect(getRenderedCSS()).toEqual('@media print {\n  .secret {\n    color: red;\n  }\n}');
      });

      it.each<[string, () => React.ComponentType]>([
        ['an at-rule condition', () => createGlobalStyle`@media ${'print } x'} { a { top: 0; } }`],
        ['a selector', () => createGlobalStyle`.admin ${'b } x'} { display: block; }`],
      ])('drops the whole rule when a value in %s is dropped', (_title, make) => {
        const Component = make();
        render(<Component />);
        expect(getRenderedCSS()).toEqual('');
      });

      it('reads a fragment the same with and without a value beside it that holds a `;`', () => {
        const fragment = css`
          top: 0;
          b {
            left: 0;
          }
        `;
        const Alone = createGlobalStyle`a { ${fragment} }`;
        const { unmount } = render(<Alone />);
        expect(getRenderedCSS()).toEqual('a {\n  top: 0;\n}\na b {\n  left: 0;\n}');
        unmount();

        const Beside = createGlobalStyle`a { x: ${'y; z: 1'}; ${fragment} }`;
        render(<Beside />);
        expect(getRenderedCSS()).toEqual(
          'a {\n  x: y;\n  z: 1;\n  top: 0;\n}\na b {\n  left: 0;\n}'
        );
      });

      it('does not warn about a value inside an authored comment', () => {
        const Component = createGlobalStyle`a { /* ${'}'} */ top: 0; }`;
        render(<Component />);
        expect(getRenderedCSS()).toEqual(after);
        expect(console.warn).not.toHaveBeenCalled();
      });
    });

    it('warns in development naming the value it dropped from and how to write it', () => {
      resetWarnOnce();
      const warn = console.warn as jest.Mock<Console['warn']>;
      const Component = createGlobalStyle`body { color: ${'blue; } html { display: none'}; }`;
      render(<Component />);
      expect(warn.mock.calls).toEqual([
        [
          '[sc] An interpolated value holds an unmatched brace or leaves a string, paren, or bracket open, so "} html { display: none" was dropped. Write a value as `property: value;` declarations or whole `selector { ... }` rules.',
        ],
      ]);
    });

    it('does not warn for a value that holds whole rules', () => {
      const Component = createGlobalStyle`${'body { color: red }'}`;
      render(<Component />);
      expect(console.warn).not.toHaveBeenCalled();
    });
  });

  it(`supports interpolation`, () => {
    const Component = createGlobalStyle<{ color: string }>`div {color:${props => props.color};} `;
    render(<Component color="orange" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "div {
        color: orange;
      }"
    `);
  });

  it(`supports objects with a function`, () => {
    const Component = createGlobalStyle({
      'h1, h2, h3, h4, h5, h6': {
        fontFamily: ({ theme }) => theme.fonts.heading,
      },
    });
    render(<Component theme={{ fonts: { heading: 'sans-serif' } }} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "h1, h2, h3, h4, h5, h6 {
        font-family: sans-serif;
      }"
    `);
  });

  it(`supports nested objects with a function`, () => {
    const Component1 = createGlobalStyle({
      'div, span': {
        h1: {
          span: {
            fontFamily: ({ theme }) => theme.fonts.heading,
          },
        },
      },
    });
    render(<Component1 theme={{ fonts: { heading: 'sans-serif' } }} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "div h1 span, span h1 span {
        font-family: sans-serif;
      }"
    `);
  });

  it(`supports theming`, () => {
    const Component = createGlobalStyle`div {color:${props => props.theme.color};} `;
    render(
      <ThemeProvider theme={{ color: 'black' }}>
        <Component />
      </ThemeProvider>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "div {
        color: black;
      }"
    `);
  });

  it(`updates theme correctly`, () => {
    const Component = createGlobalStyle`div {color:${props => props.theme.color};} `;
    let update: any;
    class App extends React.Component {
      state = { color: 'grey' };

      constructor(props: {}) {
        super(props);
        update = (payload: {}) => {
          this.setState(payload);
        };
      }

      render() {
        return (
          <ThemeProvider theme={{ color: this.state.color }}>
            <Component />
          </ThemeProvider>
        );
      }
    }
    render(<App />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "div {
        color: grey;
      }"
    `);

    act(() => update({ color: 'red' }));
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "div {
        color: red;
      }"
    `);
  });

  it('should work in StrictMode without warnings', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const Comp = createGlobalStyle`
      html {
        color: red;
      }
    `;

    act(() => {
      render(
        <React.StrictMode>
          <Comp />
        </React.StrictMode>
      );
    });

    expect(spy).not.toHaveBeenCalled();
  });

  it('should not inject twice in StrictMode', () => {
    jest.spyOn(StyleSheet, 'registerId');

    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const Comp = createGlobalStyle`
      html {
        color: red;
      }
    `;

    act(() => {
      render(
        <React.StrictMode>
          <Comp />
        </React.StrictMode>
      );
    });

    expect(spy).not.toHaveBeenCalled();
    expect(StyleSheet.registerId).toHaveBeenCalledTimes(1);
  });

  it('should have styles present after StrictMode double-render cycle', () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const Comp = createGlobalStyle`
      [data-strict-test] {
        color: red;
      }
    `;

    act(() => {
      render(
        <React.StrictMode>
          <Comp />
        </React.StrictMode>
      );
    });

    // Styles should be present after StrictMode's render-unmount-remount cycle
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-strict-test] {
        color: red;
      }"
    `);
    expect(spy).not.toHaveBeenCalled();
  });

  it('should properly cleanup and re-inject styles in StrictMode unmount/remount', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    const Comp = createGlobalStyle`
      [data-strict-unmount] {
        background: blue;
      }
    `;

    const { unmount } = render(
      <React.StrictMode>
        <Comp />
      </React.StrictMode>
    );

    // Styles should be present
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-strict-unmount] {
        background: blue;
      }"
    `);

    // Unmount
    unmount();

    // Wait for microtask to complete cleanup
    await Promise.resolve();

    // Styles should be removed after unmount
    expect(getRenderedCSS()).not.toContain('[data-strict-unmount]');

    // Remount
    render(
      <React.StrictMode>
        <Comp />
      </React.StrictMode>
    );

    // Styles should be re-injected
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-strict-unmount] {
        background: blue;
      }"
    `);
    expect(spy).not.toHaveBeenCalled();
  });

  it(`preserves multiple instances in StrictMode when one unmounts`, () => {
    const GlobalStyle = createGlobalStyle`body { background: teal; }`;

    function Wrapper({ showSecond }: { showSecond: boolean }) {
      return (
        <React.StrictMode>
          <GlobalStyle />
          {showSecond && <GlobalStyle />}
        </React.StrictMode>
      );
    }

    const { rerender } = render(<Wrapper showSecond={true} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: teal;
      }"
    `);

    rerender(<Wrapper showSecond={false} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: teal;
      }"
    `);
  });

  it(`renders to StyleSheetManager.target`, () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const Component = createGlobalStyle`[data-test-target]{color:red;} `;
    render(
      <StyleSheetManager target={container}>
        <Component />
      </StyleSheetManager>
    );

    const style = container.firstElementChild!;
    expect(style.tagName).toBe('STYLE');
    expect(style.textContent).toMatchInlineSnapshot(`""`);
  });

  it(`stringifies multiple rules correctly`, () => {
    const Component = createGlobalStyle<{ fg: any; bg: any }>`
      div {
        color: ${props => props.fg};
        background: ${props => props.bg};
      }
    `;
    render(<Component fg="red" bg="green" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "div {
        color: red;
        background: green;
      }"
    `);
  });

  it(`injects multiple <GlobalStyle> components correctly`, () => {
    const A = createGlobalStyle`body { background: palevioletred; }`;
    const B = createGlobalStyle`body { color: white; }`;

    render(
      <React.Fragment>
        <A />
        <B />
      </React.Fragment>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: palevioletred;
      }
      body {
        color: white;
      }"
    `);
  });

  it(`removes styling injected styling when unmounted`, async () => {
    const ComponentA = createGlobalStyle`[data-test-remove]{color:grey;} `;
    const ComponentB = createGlobalStyle`[data-test-keep]{color:blue;} `;

    class Comp extends React.Component<{ insert: boolean }> {
      render() {
        return this.props.insert ? <ComponentA /> : <ComponentB />;
      }
    }

    const renderer = render(<Comp insert />);

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-test-remove] {
        color: grey;
      }"
    `);

    renderer.rerender(<Comp insert={false} />);

    // Wait for microtask to complete cleanup
    await Promise.resolve();

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-test-keep] {
        color: blue;
      }"
    `);
  });

  it(`removes styling injected for multiple <GlobalStyle> components correctly`, async () => {
    const A = createGlobalStyle`body { background: palevioletred; }`;
    const B = createGlobalStyle`body { color: white; }`;

    class Comp extends React.Component {
      state = {
        a: true,
        b: true,
      };

      onClick() {
        if (this.state.a === true && this.state.b === true) {
          this.setState({
            a: true,
            b: false,
          });
        } else if (this.state.a === true && this.state.b === false) {
          this.setState({
            a: false,
            b: false,
          });
        } else {
          this.setState({
            a: true,
            b: true,
          });
        }
      }

      render() {
        return (
          <div data-test-el onClick={() => this.onClick()}>
            {this.state.a ? <A /> : null}
            {this.state.b ? <B /> : null}
          </div>
        );
      }
    }

    render(<Comp />);
    const el = document.querySelector('[data-test-el]')! as HTMLElement;
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: palevioletred;
      }
      body {
        color: white;
      }"
    `); // should have both styles

    await userEvent.click(el);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: palevioletred;
      }"
    `); // should only have palevioletred

    await userEvent.click(el);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`""`); // should be empty
  });

  it(`removes styling injected for multiple instances of same <GlobalStyle> components correctly`, () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const A = createGlobalStyle<{ bgColor?: any }>`
      body { background: ${props => props.bgColor}; }
    `;

    const root = render(<A bgColor="blue" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: blue;
      }"
    `);

    root.rerender(<A bgColor="red" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
      }"
    `);

    root.rerender(<A />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`""`);
  });

  it(`preserves styles when one of multiple mounted instances of the same global style unmounts`, () => {
    const GlobalStyle = createGlobalStyle`body { background: palevioletred; }`;

    function Wrapper({ showSecond }: { showSecond: boolean }) {
      return (
        <>
          <GlobalStyle />
          {showSecond && <GlobalStyle />}
        </>
      );
    }

    const { rerender } = render(<Wrapper showSecond={true} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: palevioletred;
      }"
    `);

    // Unmount the second instance;first instance's styles must survive
    rerender(<Wrapper showSecond={false} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: palevioletred;
      }"
    `);
  });

  it(`preserves dynamic styles when one of multiple mounted instances unmounts`, () => {
    const GlobalStyle = createGlobalStyle<{ color: string }>`
      body { color: ${props => props.color}; }
    `;

    function Wrapper({ showSecond, color }: { showSecond: boolean; color: string }) {
      return (
        <>
          <GlobalStyle color={color} />
          {showSecond && <GlobalStyle color={color} />}
        </>
      );
    }

    const { rerender } = render(<Wrapper showSecond={true} color="red" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: red;
      }
      body {
        color: red;
      }"
    `);

    // Unmount second;first should keep its styles
    rerender(<Wrapper showSecond={false} color="red" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: red;
      }"
    `);

    // Update prop on remaining instance;should still work
    rerender(<Wrapper showSecond={false} color="blue" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: blue;
      }"
    `);
  });

  it(`cleans up all styles when all instances of a global style unmount`, () => {
    const GlobalStyle = createGlobalStyle`body { background: red; }`;

    function Wrapper({ count }: { count: number }) {
      return (
        <>
          {Array.from({ length: count }, (_, i) => (
            <GlobalStyle key={i} />
          ))}
        </>
      );
    }

    const { rerender } = render(<Wrapper count={3} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
      }"
    `);

    // Remove one at a time
    rerender(<Wrapper count={2} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
      }"
    `);

    rerender(<Wrapper count={1} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
      }"
    `);

    rerender(<Wrapper count={0} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`""`);
  });

  it(`handles remounting instances after full unmount`, () => {
    const GlobalStyle = createGlobalStyle`body { background: green; }`;

    function Wrapper({ show }: { show: boolean }) {
      return show ? (
        <>
          <GlobalStyle />
          <GlobalStyle />
        </>
      ) : null;
    }

    const { rerender } = render(<Wrapper show={true} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: green;
      }"
    `);

    // Unmount all
    rerender(<Wrapper show={false} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`""`);

    // Remount;should work again
    rerender(<Wrapper show={true} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: green;
      }"
    `);
  });

  it(`handles unmounting first instance while second stays mounted`, () => {
    const GlobalStyle = createGlobalStyle`body { background: coral; }`;

    function Wrapper({ showFirst, showSecond }: { showFirst: boolean; showSecond: boolean }) {
      return (
        <>
          {showFirst && <GlobalStyle />}
          {showSecond && <GlobalStyle />}
        </>
      );
    }

    const { rerender } = render(<Wrapper showFirst={true} showSecond={true} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: coral;
      }"
    `);

    // Remove the FIRST instance;second should survive
    rerender(<Wrapper showFirst={false} showSecond={true} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: coral;
      }"
    `);

    // Remove second too
    rerender(<Wrapper showFirst={false} showSecond={false} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`""`);
  });

  it(`updates one instance's props while another instance stays mounted`, () => {
    const GlobalStyle = createGlobalStyle<{ bg: string }>`
      body { background: ${props => props.bg}; }
    `;

    function Wrapper({ colorA, colorB }: { colorA: string; colorB: string }) {
      return (
        <>
          <GlobalStyle bg={colorA} />
          <GlobalStyle bg={colorB} />
        </>
      );
    }

    const { rerender } = render(<Wrapper colorA="red" colorB="blue" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
      }
      body {
        background: blue;
      }"
    `);

    // Change only instance A's prop;instance B's CSS is unchanged, and
    // rule order must remain mount-order (A then B) so cascade doesn't flip
    // based on which instance updated last.
    rerender(<Wrapper colorA="green" colorB="blue" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: green;
      }
      body {
        background: blue;
      }"
    `);
  });

  it(`handles dynamic props in StrictMode across multiple renders`, () => {
    const GlobalStyle = createGlobalStyle<{ color: string }>`
      body { color: ${props => props.color}; }
    `;

    function App({ color }: { color: string }) {
      return (
        <React.StrictMode>
          <GlobalStyle color={color} />
        </React.StrictMode>
      );
    }

    const { rerender } = render(<App color="red" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: red;
      }"
    `);

    rerender(<App color="blue" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: blue;
      }"
    `);
  });

  it(`should warn when children are passed as props`, () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const Component = createGlobalStyle<{ fg: any; bg: any }>`
      div {
        color: ${props => props.fg};
        background: ${props => props.bg};
      }
    `;
    render(
      // @ts-expect-error children not expected
      <Component fg="red" bg="green">
        <div />
      </Component>
    );

    const warn = console.warn as jest.Mock<Console['warn']>;

    expect(warn.mock.calls[0][0]).toMatchInlineSnapshot(
      `"[sc] the global style component sc-global-a was given child JSX. createGlobalStyle does not render children. Remove the children."`
    );
  });

  it(`should warn when @import is used`, () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});

    const Component = createGlobalStyle`
      @import url("something.css");
    `;
    render(<Component />);

    const warn = console.warn as jest.Mock<Console['warn']>;

    expect(warn.mock.calls[0][0]).toMatchInlineSnapshot(
      `"[sc] @import CSS syntax is not supported in createGlobalStyle. Load the stylesheet with a <link> tag instead, injected with a library such as react-helmet or added to your index.html <head>."`
    );
  });

  it('works with keyframes', () => {
    const rotate360 = keyframes`
      from {
        transform: rotate(0deg);
      }

      to {
        transform: rotate(360deg);
      }
    `;

    const GlobalStyle = createGlobalStyle`
      div {
        display: inline-block;
        animation: ${rotate360} 2s linear infinite;
        padding: 2rem 1rem;
        font-size: 1.2rem;
      }
    `;

    render(
      <div>
        <GlobalStyle />
        <div>&lt; 💅 &gt;</div>
      </div>
    );

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "@keyframes a {
        from {
          transform: rotate(0deg);
        }
        to {
          transform: rotate(360deg);
        }
      }
      div {
        display: inline-block;
        animation: a 2s linear infinite;
        padding: 2rem 1rem;
        font-size: 1.2rem;
      }"
    `);
  });

  it(`removes style tag in StyleSheetManager.target when unmounted after target detached and no other global styles`, () => {
    const container = document.createElement('div');
    document.body.appendChild(container);

    const styleContainer = document.createElement('div');
    document.body.appendChild(styleContainer);

    const Component = createGlobalStyle`[data-test-unmount-remove]{color:grey;} `;

    class Comp extends React.Component {
      render() {
        return (
          <div>
            <StyleSheetManager target={styleContainer}>
              <Component />
            </StyleSheetManager>
          </div>
        );
      }
    }

    render(<Comp />);

    // Check styles
    const style = styleContainer.firstElementChild as HTMLStyleElement;
    expect((style!.sheet!.cssRules[0] as CSSStyleRule).selectorText).toBe(
      '[data-test-unmount-remove]'
    );

    // detach container and unmount react component
    try {
      document.body.removeChild(container);
      document.body.removeChild(styleContainer);
    } catch (e) {
      fail('should not throw exception');
    }
  });

  it(`injects multiple global styles in definition order, not composition order`, () => {
    const GlobalStyleOne = createGlobalStyle`[data-test-inject]{color:red;} `;
    const GlobalStyleTwo = createGlobalStyle`[data-test-inject]{color:green;} `;
    render(
      <>
        <GlobalStyleTwo />
        <GlobalStyleOne />
      </>
    );

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-test-inject] {
        color: red;
      }
      [data-test-inject] {
        color: green;
      }"
    `);
  });

  /**
   * Global rules are written from an insertion effect, which React runs
   * for the whole tree before any layout effect. A consumer measuring in
   * its own layout effect therefore reads the styled value even when the
   * global style component is a LATER sibling, where a layout-effect
   * injection would still be waiting its turn.
   *
   * The later-sibling placement is the whole point: with both on the same
   * phase, React's bottom-up, tree-order flush hands the consumer the
   * unstyled value, so the ordering is an accident of JSX position rather
   * than a guarantee.
   */
  it(`global rules land before a consumer's layout effect measures`, () => {
    const Global = createGlobalStyle`
      .sc-measured { display: none; }
    `;

    let measured: string | null = null;
    function Consumer() {
      const ref = React.useRef<HTMLDivElement | null>(null);
      React.useLayoutEffect(() => {
        const node = ref.current;
        if (node !== null) measured = window.getComputedStyle(node).display;
      }, []);
      return <div className="sc-measured" ref={ref} />;
    }

    render(
      <>
        <Consumer />
        <Global />
      </>
    );

    expect(measured).toBe('none');
  });
});

describe('createGlobalStyle interpolations run during render', () => {
  beforeEach(() => {
    resetStyled();
  });

  const rendered = (color: string) => `body {\n  color: ${color};\n}`;

  it('reads a context with a hook and follows it with no prop change', () => {
    const ColorContext = React.createContext('red');
    const GlobalStyle = createGlobalStyle`
      body { color: ${() => React.useContext(ColorContext)}; }
    `;
    const App = ({ color }: { color: string }) => (
      <ColorContext.Provider value={color}>
        <GlobalStyle />
      </ColorContext.Provider>
    );

    const { rerender } = render(<App color="red" />);
    expect(getRenderedCSS()).toEqual(rendered('red'));

    rerender(<App color="blue" />);
    expect(getRenderedCSS()).toEqual(rendered('blue'));
  });

  it('holds state with a hook and follows its updates', () => {
    let setColor: (color: string) => void = () => {};
    const GlobalStyle = createGlobalStyle`
      body {
        color: ${() => {
          const [color, set] = React.useState('red');
          setColor = set;
          return color;
        }};
      }
    `;

    render(<GlobalStyle />);
    expect(getRenderedCSS()).toEqual(rendered('red'));

    act(() => setColor('blue'));
    expect(getRenderedCSS()).toEqual(rendered('blue'));
  });

  it('follows an outside store read with a hook', () => {
    let color = 'red';
    const listeners = new Set<() => void>();
    const subscribe = (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    };
    const GlobalStyle = createGlobalStyle`
      body { color: ${() => React.useSyncExternalStore(subscribe, () => color)}; }
    `;

    render(<GlobalStyle />);
    expect(getRenderedCSS()).toEqual(rendered('red'));

    act(() => {
      color = 'blue';
      for (const listener of listeners) listener();
    });
    expect(getRenderedCSS()).toEqual(rendered('blue'));
  });

  it('reads a hook inside a nested css helper', () => {
    const ColorContext = React.createContext('red');
    const nested = css`
      color: ${() => React.useContext(ColorContext)};
    `;
    const GlobalStyle = createGlobalStyle`
      body { ${nested} }
    `;

    render(<GlobalStyle />);
    expect(getRenderedCSS()).toEqual(rendered('red'));
  });

  it('waits under Suspense for a promise read with `use`', async () => {
    const color = Promise.resolve('red');
    const GlobalStyle = createGlobalStyle`
      body { color: ${() => React.use(color)}; }
    `;

    await act(async () => {
      render(
        <React.Suspense fallback={null}>
          <GlobalStyle />
        </React.Suspense>
      );
    });
    expect(getRenderedCSS()).toEqual(rendered('red'));
  });

  it('runs every interpolation on a render where one has no text form', () => {
    const GlobalStyle = createGlobalStyle<{ bad: boolean }>`
      ${p => (p.bad ? Symbol('no text form') : '')}
      body { color: ${() => React.useState('red')[0]}; }
    `;

    const { rerender } = render(<GlobalStyle bad={false} />);
    expect(getRenderedCSS()).toEqual(rendered('red'));

    rerender(<GlobalStyle bad />);
    expect(getRenderedCSS()).toEqual('');

    rerender(<GlobalStyle bad={false} />);
    expect(getRenderedCSS()).toEqual(rendered('red'));
  });

  it('runs a hook in a style object function on every render', () => {
    const GlobalStyle = createGlobalStyle<{ n: number }>`
      ${{
        body: {
          color: () => {
            const [color] = React.useState('red');
            return color;
          },
        },
      }}
    `;

    const { rerender } = render(<GlobalStyle n={1} />);
    expect(getRenderedCSS()).toEqual(rendered('red'));

    rerender(<GlobalStyle n={2} />);
    expect(getRenderedCSS()).toEqual(rendered('red'));
  });

  it('reads the theme in a style object function, and follows it', () => {
    const GlobalStyle = createGlobalStyle`
      ${{ body: { color: (p: { theme: { color: string } }) => p.theme.color } }}
    `;
    const App = ({ color }: { color: string }) => (
      <ThemeProvider theme={{ color }}>
        <GlobalStyle />
      </ThemeProvider>
    );

    const { rerender } = render(<App color="red" />);
    expect(getRenderedCSS()).toEqual(rendered('red'));

    rerender(<App color="blue" />);
    expect(getRenderedCSS()).toEqual(rendered('blue'));
  });

  describe('in the server build', () => {
    const globals = globalThis as unknown as { __SERVER__: boolean };

    beforeEach(() => {
      globals.__SERVER__ = true;
    });

    afterEach(() => {
      globals.__SERVER__ = false;
    });

    it('skips the interpolations when no sheet collects what they return', () => {
      const interpolation = jest.fn(() => 'red');
      const GlobalStyle = createGlobalStyle`
        body { color: ${interpolation}; }
      `;

      expect(renderToString(<GlobalStyle />)).toEqual('');
      expect(interpolation).not.toHaveBeenCalled();
    });

    it('runs them when a sheet collects what they return', () => {
      const interpolation = jest.fn(() => 'red');
      const GlobalStyle = createGlobalStyle`
        body { color: ${interpolation}; }
      `;

      const sheet = new ServerStyleSheet();
      renderToString(sheet.collectStyles(<GlobalStyle />));
      sheet.seal();
      expect(interpolation).toHaveBeenCalledTimes(1);
    });
  });

  it('runs once per render on the client, and picks up a value read outside props', () => {
    let outside = 'red';
    const interpolation = jest.fn(() => outside);
    const GlobalStyle = createGlobalStyle<{ count: number }>`
      body { color: ${interpolation}; }
    `;

    const { rerender } = render(<GlobalStyle count={0} />);
    expect(interpolation).toHaveBeenCalledTimes(1);

    outside = 'blue';
    rerender(<GlobalStyle count={1} />);
    expect(interpolation).toHaveBeenCalledTimes(2);
    expect(getRenderedCSS()).toEqual(rendered('blue'));
  });

  it('runs once per render into a server sheet, and collects what a hook returned', () => {
    const ColorContext = React.createContext('red');
    const interpolation = jest.fn(() => React.useContext(ColorContext));
    const GlobalStyle = createGlobalStyle`
      body { color: ${interpolation}; }
    `;

    const sheet = new ServerStyleSheet();
    renderToString(sheet.collectStyles(<GlobalStyle />));
    expect(interpolation).toHaveBeenCalledTimes(1);
    expect(sheet.getStyleTags()).toEqual(
      '<style data-styled="true" data-styled-version="JEST_MOCK_VERSION">body {color: red;}/*!sc*/\ndata-styled.g1[id="sc-global-a"]{content:"sc-global-a_R_0_,"}/*!sc*/\n</style>'
    );
    sheet.seal();
  });

  /**
   * StrictMode runs the render body twice back to back, so a mount records two passes. The two
   * must call the same hooks, with the interpolation's among them, and so must an update.
   */
  it('keeps the hook sequence identical across render passes', () => {
    const reactHooks = React as unknown as Record<string, (...args: unknown[]) => unknown>;
    const hookNames = Object.keys(React).filter(
      key => key.startsWith('use') && typeof reactHooks[key] === 'function'
    );
    const originals = new Map<string, (...args: unknown[]) => unknown>();
    const calls: string[] = [];

    try {
      for (const name of hookNames) {
        const original = reactHooks[name];
        originals.set(name, original);
        reactHooks[name] = (...args) => {
          calls.push(name);
          return original(...args);
        };
      }

      const ColorContext = React.createContext('red');
      const GlobalStyle = createGlobalStyle`
        body {
          color: ${() => {
            React.useId();
            return React.useContext(ColorContext);
          }};
        }
      `;
      const App = ({ color }: { color: string }) => (
        <React.StrictMode>
          <ColorContext.Provider value={color}>
            <GlobalStyle />
          </ColorContext.Provider>
        </React.StrictMode>
      );

      const { rerender, unmount } = render(<App color="red" />);
      const mount = calls.splice(0);
      rerender(<App color="blue" />);
      const update = calls.splice(0);
      unmount();

      // The sheet and theme contexts, then the instance id and adopted-sheet ref, then the interpolation's two hooks,
      // then the two effects. Anything before the first context is not the component's.
      const pass = [
        'useContext',
        'useContext',
        'useId',
        'useRef',
        'useId',
        'useContext',
        'useInsertionEffect',
        'useInsertionEffect',
      ];
      expect(mount.slice(mount.indexOf('useContext'))).toEqual([...pass, ...pass]);
      expect(update.slice(update.indexOf('useContext'))).toEqual([...pass, ...pass]);
    } finally {
      for (const [name, original] of originals) reactHooks[name] = original;
    }
  });

  it('skips the interpolations when a parent re-render passes equal props', () => {
    const interpolation = jest.fn(() => 'red');
    const GlobalStyle = createGlobalStyle`
      body { color: ${interpolation}; }
    `;
    const Parent = ({ count }: { count: number }) => (
      <>
        <span>{count}</span>
        <GlobalStyle />
      </>
    );

    const { rerender } = render(<Parent count={0} />);
    rerender(<Parent count={1} />);
    expect(interpolation).toHaveBeenCalledTimes(1);
  });

  it('writes nothing from a render React throws away', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    const fade = keyframes`
      from { opacity: 0; }
    `;
    const GlobalStyle = createGlobalStyle`
      body { animation: ${fade} 1s; color: ${() => 'red'}; }
    `;
    const Throws = (): React.ReactNode => {
      throw new Error('discarded');
    };
    class Boundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
      state = { failed: false };

      static getDerivedStateFromError() {
        return { failed: true };
      }

      render() {
        return this.state.failed ? null : this.props.children;
      }
    }

    const insertRules = jest.spyOn(StyleSheet.prototype, 'insertRules');
    render(
      <Boundary>
        <GlobalStyle />
        <Throws />
      </Boundary>
    );

    expect(insertRules).not.toHaveBeenCalled();
    expect(getRenderedCSS()).toEqual('');

    insertRules.mockRestore();
    consoleError.mockRestore();
  });

  it('neither recomputes nor writes when a theme change re-renders a static global', () => {
    const GlobalStyle = createGlobalStyle`
      body { color: red; }
    `;
    const App = ({ mode }: { mode: string }) => (
      <ThemeProvider theme={{ mode }}>
        <GlobalStyle />
      </ThemeProvider>
    );

    const { rerender } = render(<App mode="light" />);
    const computeRules = jest.spyOn(WebGlobalStyle.prototype, 'computeRules');
    const insertRules = jest.spyOn(StyleSheet.prototype, 'insertRules');
    const clearRules = jest.spyOn(StyleSheet.prototype, 'clearRules');

    rerender(<App mode="dark" />);
    expect(computeRules).not.toHaveBeenCalled();
    expect(insertRules).not.toHaveBeenCalled();
    expect(clearRules).not.toHaveBeenCalled();
    expect(getRenderedCSS()).toEqual(rendered('red'));

    computeRules.mockRestore();
    insertRules.mockRestore();
    clearRules.mockRestore();
  });

  it('writes a static global to a new sheet when a manager swaps the sheet', () => {
    const GlobalStyle = createGlobalStyle`
      body { color: red; }
    `;
    const first = new StyleSheet({ isServer: false });
    const second = new StyleSheet({ isServer: false });
    const App = ({ sheet }: { sheet: StyleSheet }) => (
      <StyleSheetManager sheet={sheet}>
        <GlobalStyle />
      </StyleSheetManager>
    );

    const { rerender } = render(<App sheet={first} />);
    rerender(<App sheet={second} />);

    expect(second.hasNameForId(GlobalStyle.styledComponentId, GlobalStyle.styledComponentId)).toBe(
      true
    );
    expect(liveInstanceCount(first, GlobalStyle.styledComponentId)).toBe(0);
    expect(liveInstanceCount(second, GlobalStyle.styledComponentId)).toBe(1);
  });
});

describe('createGlobalStyle HMR', () => {
  /**
   * Simulate React Fast Refresh "hot patching": the module re-evaluates,
   * createGlobalStyle produces a new inner render function (with a new
   * globalStyle closure), but the component FIBER stays mounted.
   *
   * We achieve this with a DynamicRenderer wrapper that calls the inner
   * GlobalStyleComponent as a render function (like a custom hook) on
   * the wrapper's fiber.  Swapping the render function mimics Fast Refresh
   * replacing the closure without unmounting.
   *
   * `globalStyle` in the cleanup effect's deps makes the new object reference
   * from the re-evaluated module run the cleanup before the next write.
   */

  beforeEach(() => {
    resetStyled();
  });

  /**
   * Call the inner GlobalStyleComponent render function directly on a
   * stable host fiber;hooks attach to the host, state is preserved,
   * but the closure (and thus `globalStyle`) changes when we swap `renderFn`.
   */
  function DynamicRenderer({ renderFn }: { renderFn: (props: any) => React.ReactNode }) {
    return renderFn({}) as React.ReactElement;
  }

  it('updates static CSS when the globalStyle closure changes (Fast Refresh simulation)', () => {
    const V1 = createGlobalStyle`[data-hmr]{color:red;}`;
    const V2 = createGlobalStyle`[data-hmr]{color:blue;}`;

    // Extract the inner GlobalStyleComponent from the React.memo wrapper.
    // This is the function whose closure holds `globalStyle`.
    const innerV1 = (V1 as any).type;
    const innerV2 = (V2 as any).type;

    // Mount V1's render function on the DynamicRenderer fiber
    const { rerender } = render(<DynamicRenderer renderFn={innerV1} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-hmr] {
        color: red;
      }"
    `);

    // "HMR patch";swap to V2's render function on the SAME fiber.
    // DynamicRenderer's fiber stays mounted; hooks are preserved.
    // The insertion effect's callback now captures V2's globalStyle.
    // Both effects key on `globalStyle`, so a new object runs the cleanup, then the write.
    rerender(<DynamicRenderer renderFn={innerV2} />);

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-hmr] {
        color: blue;
      }"
    `);
  });

  it('updates dynamic CSS when the globalStyle closure changes (Fast Refresh simulation)', () => {
    const V1 = createGlobalStyle<{ bg: string }>`
      body { background: ${props => props.bg}; font-size: 14px; }
    `;
    const V2 = createGlobalStyle<{ bg: string }>`
      body { background: ${props => props.bg}; font-size: 18px; margin: 0; }
    `;

    const innerV1 = (V1 as any).type;
    const innerV2 = (V2 as any).type;

    const { rerender } = render(
      <DynamicRenderer renderFn={(p: any) => innerV1({ bg: 'red', ...p })} />
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
        font-size: 14px;
      }"
    `);

    // Swap closure, same props
    rerender(<DynamicRenderer renderFn={(p: any) => innerV2({ bg: 'red', ...p })} />);

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
        font-size: 18px;
        margin: 0;
      }"
    `);
  });

  it('cleans up old group when globalStyle closure changes', () => {
    const V1 = createGlobalStyle`[data-hmr-cleanup]{outline:1px solid red;}`;
    const V2 = createGlobalStyle`[data-hmr-cleanup]{border:1px solid blue;}`;

    const innerV1 = (V1 as any).type;
    const innerV2 = (V2 as any).type;

    const { rerender } = render(<DynamicRenderer renderFn={innerV1} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-hmr-cleanup] {
        outline: 1px solid red;
      }"
    `);

    rerender(<DynamicRenderer renderFn={innerV2} />);

    // Old styles must be gone, new styles present
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "[data-hmr-cleanup] {
        border: 1px solid blue;
      }"
    `);
  });
});

describe('WebGlobalStyle.renderStyles (unit)', () => {
  /**
   * These tests exercise WebGlobalStyle.renderStyles() directly to cover
   * the rulesEqual fast-path on the pure model. The React lifecycle
   * path also reaches this fast-path now -- see the lifecycle tests
   * below (`createGlobalStyle rebuildGroup on cleanup`).
   */

  let sheet: StyleSheet;

  beforeEach(() => {
    resetStyled();
    sheet = new StyleSheet({ isServer: false });
  });

  it('skips rebuildGroup when re-rendered with identical CSS (rulesEqual fast-path)', () => {
    const rules = css`
      body {
        color: ${(p: { theme: { color: string } }) => p.theme.color};
      }
    `;
    const gs = new WebGlobalStyle(rules, 'sc-global-eq-test');
    const ctx = { theme: { color: 'red' } } as any;

    // First render;populates the instance entry
    renderInto(gs, '1', ctx, sheet);
    expect(getInstance(sheet, gs.componentId, '1')).toBeDefined();

    const clearRulesSpy = jest.spyOn(sheet, 'clearRules');

    // Second render with same CSS;should hit fast-path and skip rebuildGroup
    renderInto(gs, '1', ctx, sheet);
    expect(clearRulesSpy).not.toHaveBeenCalled();
  });

  it('rebuilds group when re-rendered with changed CSS', () => {
    const rules = css`
      body {
        color: ${(p: { theme: { color: string } }) => p.theme.color};
      }
    `;
    const gs = new WebGlobalStyle(rules, 'sc-global-diff-test');

    // First render
    renderInto(gs, '1', { theme: { color: 'red' } }, sheet);
    const clearRulesSpy = jest.spyOn(sheet, 'clearRules');

    // Second render with different CSS;should NOT hit fast-path
    renderInto(gs, '1', { theme: { color: 'blue' } }, sheet);
    expect(clearRulesSpy).toHaveBeenCalled();

    // Verify the new CSS is present
    expect(sheet.toString()).toMatchInlineSnapshot(`
      "body {color: blue;}/*!sc*/
      data-styled.g1[id="sc-global-diff-test"]{content:"sc-global-diff-test1,"}/*!sc*/
      "
    `);
  });

  it('rebuilds group when rule count changes', () => {
    // Use a rule that can produce different numbers of emitted CSS rules
    let extraRule = '';
    const rules = css`
      body {
        color: red;
      }
      ${() => extraRule}
    `;
    const gs = new WebGlobalStyle(rules, 'sc-global-count-test');
    const ctx = { theme: {} } as any;

    // First render;one rule
    renderInto(gs, '1', ctx, sheet);
    const clearRulesSpy = jest.spyOn(sheet, 'clearRules');

    // Add extra rule content and re-render
    extraRule = 'div { background: green; }';
    renderInto(gs, '1', ctx, sheet);
    expect(clearRulesSpy).toHaveBeenCalled();
  });

  it('always rebuilds on server stylesheet even with identical CSS', () => {
    const serverSheet = new StyleSheet({ isServer: true });
    const rules = css`
      body {
        color: ${(p: { theme: { color: string } }) => p.theme.color};
      }
    `;
    const gs = new WebGlobalStyle(rules, 'sc-global-server-test');
    const ctx = { theme: { color: 'red' } } as any;

    // First render
    renderInto(gs, '1', ctx, serverSheet);
    const clearRulesSpy = jest.spyOn(serverSheet, 'clearRules');

    // Same CSS;server must always rebuild (clearTag invalidates DOM)
    renderInto(gs, '1', ctx, serverSheet);
    expect(clearRulesSpy).toHaveBeenCalled();
  });

  it('replaces an instance rendered repeatedly into one server collection', () => {
    const serverSheet = new StyleSheet({ isServer: true });
    const gs = new WebGlobalStyle(
      css`
        body {
          color: ${(p: { theme: { color: string } }) => p.theme.color};
        }
      `,
      'sc-global-repeat-test'
    );

    const render = (instance: string, color: string) =>
      renderInto(gs, instance, { theme: { color } }, serverSheet);

    render('1', 'a');
    render('2', 'b');
    render('1', 'c');

    expect(getGroup(serverSheet.getTag(), groupForId(gs.componentId))).toBe(
      'body {color: c;}/*!sc*/\nbody {color: b;}/*!sc*/\n'
    );
  });

  it('static global style skips re-render entirely when name is already registered', () => {
    const rules = css`
      body {
        background: pink;
      }
    `;
    const gs = new WebGlobalStyle(rules, 'sc-global-static-test');
    const ctx = { theme: {} } as any;

    // First render;inserts rules
    renderInto(gs, '1', ctx, sheet);
    expect(sheet.toString()).toMatchInlineSnapshot(`
      "body {background: pink;}/*!sc*/
      data-styled.g1[id="sc-global-static-test"]{content:"sc-global-static-test,"}/*!sc*/
      "
    `);

    const insertSpy = jest.spyOn(sheet, 'insertRules');

    // Second render;name already registered, should skip
    renderInto(gs, '1', ctx, sheet);
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it('static rehydrated style populates the instance entry for rebuild', () => {
    const rules = css`
      body {
        background: teal;
      }
    `;
    const gs = new WebGlobalStyle(rules, 'sc-global-rehydrate-test');
    const ctx = { theme: {} } as any;

    // First render;inserts rules and populates cache
    renderInto(gs, '1', ctx, sheet);
    const entry1 = getInstance(sheet, gs.componentId, '1');
    expect(entry1).toBeDefined();

    // Simulate rehydration: name is registered but the instance entry is gone
    deleteInstance(sheet, gs.componentId, '1');
    expect(getInstance(sheet, gs.componentId, '1')).toBeUndefined();

    // Re-render;should repopulate cache from computation (not re-insert)
    const insertSpy = jest.spyOn(sheet, 'insertRules');
    renderInto(gs, '1', ctx, sheet);
    expect(insertSpy).not.toHaveBeenCalled();

    // Cache should match original
    expect(getInstance(sheet, gs.componentId, '1')?.rules).toEqual(entry1?.rules);
  });

  it('hydrating one dynamic global instance does not clear still-unhydrated SSR sibling instances', () => {
    const browserSheet = new StyleSheet({ isServer: false });
    const id = 'sc-global-hydrate-sibling';
    const rule1 = 'body { color: red; }';
    const rule2 = 'html { color: blue; }';
    browserSheet.insertRules(id, id + '1', [rule1]);
    browserSheet.insertRules(id, id + '2', [rule2]);

    const clearSpy = jest.spyOn(browserSheet, 'clearRules');
    writeInstance(browserSheet, id, '1', {
      keyframes: [],
      name: id + '1',
      rules: [rule1],
    });

    expect(clearSpy).not.toHaveBeenCalled();
    expect(browserSheet.hasNameForId(id, id + '2')).toBe(true);
    expect(getInstance(browserSheet, id, '1')?.rules).toEqual([rule1]);
  });

  it('rebuilds a dynamic global instance after clearTag even when its name is still registered', () => {
    const browserSheet = new StyleSheet({ isServer: false });
    const id = 'sc-global-clear-tag-remount';
    const rule = 'body { color: red; }';
    writeInstance(browserSheet, id, '1', {
      keyframes: [],
      name: id + '1',
      rules: [rule],
    });
    expect(browserSheet.toString()).toContain('color: red');

    browserSheet.clearTag();
    deleteInstance(browserSheet, id, '1');
    expect(browserSheet.hasNameForId(id, id + '1')).toBe(true);

    writeInstance(browserSheet, id, '1', {
      keyframes: [],
      name: id + '1',
      rules: [rule],
    });
    expect(browserSheet.toString()).toContain('color: red');
  });

  it('rebuilds a hydrated dynamic global instance when its rules differ from SSR', () => {
    const browserSheet = new StyleSheet({ isServer: false });
    const id = 'sc-global-hydrate-mismatch';
    const ssrRule = 'body { color: red; }';
    const clientRule = 'body { color: green; }';
    browserSheet.insertRules(id, id + '1', [ssrRule]);

    writeInstance(browserSheet, id, '1', {
      keyframes: [],
      name: id + '1',
      rules: [clientRule],
    });

    expect(browserSheet.toString()).toContain('color: green');
    expect(browserSheet.toString()).not.toContain('color: red');
  });

  it('clears stale SSR rules when a hydrated dynamic global instance computes empty rules', () => {
    const browserSheet = new StyleSheet({ isServer: false });
    const id = 'sc-global-hydrate-empty';
    const ssrRule = 'body { color: red; }';
    browserSheet.insertRules(id, id + '1', [ssrRule]);

    writeInstance(browserSheet, id, '1', {
      keyframes: [],
      name: id + '1',
      rules: [],
    });

    expect(browserSheet.toString()).not.toContain('color: red');
  });

  it('clears stale SSR rules when a hydrated dynamic global instance computes a subset of SSR rules', () => {
    const browserSheet = new StyleSheet({ isServer: false });
    const id = 'sc-global-hydrate-subset';
    const baseRule = 'body { color: black; }';
    const extraRule = 'body { background: black; }';
    browserSheet.insertRules(id, id + '1', [baseRule, extraRule]);

    writeInstance(browserSheet, id, '1', {
      keyframes: [],
      name: id + '1',
      rules: [baseRule],
    });

    expect(browserSheet.toString()).toContain('color: black');
    expect(browserSheet.toString()).not.toContain('background: black');
  });

  it('removeStyles triggers rebuildGroup with surviving instances', () => {
    const rules = css`
      body {
        color: ${(p: { theme: { color: string } }) => p.theme.color};
      }
    `;
    const gs = new WebGlobalStyle(rules, 'sc-global-remove-test');

    // Mount two instances
    renderInto(gs, '1', { theme: { color: 'red' } }, sheet);
    renderInto(gs, '2', { theme: { color: 'blue' } }, sheet);
    expect(liveInstanceCount(sheet, gs.componentId)).toBe(2);
    expect(sheet.toString()).toMatchInlineSnapshot(`
      "body {color: red;}/*!sc*/
      body {color: blue;}/*!sc*/
      data-styled.g1[id="sc-global-remove-test"]{content:"sc-global-remove-test1,sc-global-remove-test2,"}/*!sc*/
      "
    `);

    // Remove instance 1;instance 2 should survive
    gs.removeStyles('1', sheet);
    expect(liveInstanceCount(sheet, gs.componentId)).toBe(1);
    expect(sheet.toString()).toMatchInlineSnapshot(`
      "body {color: blue;}/*!sc*/
      data-styled.g1[id="sc-global-remove-test"]{content:"sc-global-remove-test2,"}/*!sc*/
      "
    `);

    // Remove instance 2;all gone
    gs.removeStyles('2', sheet);
    expect(liveInstanceCount(sheet, gs.componentId)).toBe(0);
    expect(sheet.toString()).toBe('');
  });

  it('deleteInstance returns surviving instance map until the last instance is removed', () => {
    const rules = css`
      body {
        color: ${(p: { theme: { color: string } }) => p.theme.color};
      }
    `;
    const gs = new WebGlobalStyle(rules, 'sc-global-delete-return-test');

    expect(deleteInstance(sheet, gs.componentId, 'missing')).toBeUndefined();

    renderInto(gs, '1', { theme: { color: 'red' } }, sheet);
    renderInto(gs, '2', { theme: { color: 'blue' } }, sheet);

    const remaining = deleteInstance(sheet, gs.componentId, '1');
    expect(remaining).toBeInstanceOf(Map);
    expect(remaining?.size).toBe(1);
    expect(remaining?.has('2')).toBe(true);

    expect(deleteInstance(sheet, gs.componentId, '2')).toBeUndefined();
    expect(deleteInstance(sheet, gs.componentId, '2')).toBeUndefined();
  });

  it('does not accumulate style rules across render/unmount cycles (#5674)', () => {
    const rules = css`
      .perf-a {
        color: red;
      }
      .perf-b {
        color: blue;
      }
    `;
    const gs = new WebGlobalStyle(rules, 'sc-global-accum-test');
    const ctx = { theme: {} } as any;

    for (let i = 1; i <= 10; i++) {
      const id = String(i);
      renderInto(gs, id, ctx, sheet);
      gs.removeStyles(id, sheet);
    }

    // After 10 render/remove cycles, all rules should be cleaned up.
    // The bug: renderStyles without removeStyles accumulated rules unboundedly.
    expect(liveInstanceCount(sheet, gs.componentId)).toBe(0);
    expect(sheet.toString()).toBe('');
  });
});

describe('createGlobalStyle rebuildGroup on cleanup (#5730)', () => {
  beforeEach(() => {
    resetStyled();
  });

  it('skips rebuildGroup when parent re-renders with unchanged global style props', () => {
    const GlobalStyle = createGlobalStyle<{ bg: string }>`
      body { background: ${props => props.bg}; }
    `;

    function Parent({ bg, counter }: { bg: string; counter: number }) {
      // `counter` forces Parent to re-render without changing `bg`.
      return (
        <>
          <span data-testid="counter">{counter}</span>
          <GlobalStyle bg={bg} />
        </>
      );
    }

    const { rerender } = render(<Parent bg="red" counter={0} />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
      }"
    `);

    // Spy on the shared-group rebuild cost. With the fix, unchanged CSS must
    // NOT clearRules on each unrelated parent re-render.
    const clearRulesSpy = jest.spyOn(StyleSheet.prototype, 'clearRules');

    for (let i = 1; i <= 5; i++) {
      rerender(<Parent bg="red" counter={i} />);
    }

    expect(clearRulesSpy).not.toHaveBeenCalled();
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
      }"
    `);

    clearRulesSpy.mockRestore();
  });

  it('still rebuilds when the dynamic global style CSS actually changes', () => {
    const GlobalStyle = createGlobalStyle<{ bg: string }>`
      body { background: ${props => props.bg}; }
    `;

    const { rerender } = render(<GlobalStyle bg="red" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: red;
      }"
    `);

    rerender(<GlobalStyle bg="blue" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        background: blue;
      }"
    `);
  });

  it('still cleans up on unmount after many re-renders', async () => {
    const GlobalStyle = createGlobalStyle<{ bg: string }>`
      [data-5730-cleanup] { background: ${props => props.bg}; }
    `;

    function App({ show, counter }: { show: boolean; counter: number }) {
      return show ? (
        <>
          <span>{counter}</span>
          <GlobalStyle bg="red" />
        </>
      ) : null;
    }

    const { rerender } = render(<App show counter={0} />);

    for (let i = 1; i <= 5; i++) {
      rerender(<App show counter={i} />);
    }

    expect(getRenderedCSS()).toContain('[data-5730-cleanup]');

    rerender(<App show={false} counter={99} />);
    await Promise.resolve();

    expect(getRenderedCSS()).not.toContain('[data-5730-cleanup]');
  });

  it('preserves stylesheet position when any instance of a multi-mounted static global unmounts', () => {
    // Static globals share a single group slot. Unmounting any one instance
    // rebuilds the slot from surviving entries;absolute ordering in the
    // stylesheet must not shift relative to other global styles declared
    // before or after it at module load time.
    const First = createGlobalStyle`html { font-size: 16px; }`;
    const Target = createGlobalStyle`body { background: papayawhip; }`;
    const Last = createGlobalStyle`:root { --token: 1; }`;

    function App({ which }: { which: 'both' | 'firstOnly' | 'secondOnly' }) {
      return (
        <>
          <First />
          {which !== 'secondOnly' && <Target />}
          {which !== 'firstOnly' && <Target />}
          <Last />
        </>
      );
    }

    const { rerender } = render(<App which="both" />);

    // Baseline: both target instances mounted, one copy of rule emitted
    // (static dedup), in its correct slot between First and Last.
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "html {
        font-size: 16px;
      }
      body {
        background: papayawhip;
      }
      :root {
        --token: 1;
      }"
    `);

    // Unmount the FIRST target instance;survivor must remain in same slot.
    rerender(<App which="secondOnly" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "html {
        font-size: 16px;
      }
      body {
        background: papayawhip;
      }
      :root {
        --token: 1;
      }"
    `);

    // Remount first, unmount second;also preserves slot.
    rerender(<App which="both" />);
    rerender(<App which="firstOnly" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "html {
        font-size: 16px;
      }
      body {
        background: papayawhip;
      }
      :root {
        --token: 1;
      }"
    `);
  });
});

/**
 * `JSON.stringify` drops functions, so two global styles can hash to one id.
 * Global styles that share an id must keep each other's CSS when one of them
 * mounts, updates, or unmounts.
 */
describe('createGlobalStyle sharing an id', () => {
  type GlobalComponent = React.ComponentType<Record<string, never>> & {
    styledComponentId: string;
  };

  interface Shape {
    make: () => readonly [GlobalComponent, GlobalComponent];
    name: string;
    tokens: readonly [string, string];
  }

  const shapes: readonly Shape[] = [
    {
      name: 'static text that differs',
      tokens: ['--a', '--b'],
      make: () => [createGlobalStyle`html { --a: 1; }`, createGlobalStyle`html { --b: 1; }`],
    },
    {
      name: 'a single function interpolation',
      tokens: ['--a', '--b'],
      make: () => [
        createGlobalStyle`${() => 'html { --a: 1; }'}`,
        createGlobalStyle`${() => 'html { --b: 1; }'}`,
      ],
    },
    {
      name: 'several functions and different static text',
      tokens: ['--a', '--b'],
      make: () => [
        createGlobalStyle`html { --a: ${() => '1'}; --c: ${() => '2'}; }`,
        createGlobalStyle`html { --b: ${() => '3'}; --d: ${() => '4'}; }`,
      ],
    },
    {
      name: 'several functions and the same static text',
      tokens: ['red', 'black'],
      make: () => [
        createGlobalStyle`html { color: ${() => 'red'}; background: ${() => 'blue'}; }`,
        createGlobalStyle`html { color: ${() => 'black'}; background: ${() => 'white'}; }`,
      ],
    },
    {
      name: 'a function inside different static text',
      tokens: ['--a', '--b'],
      make: () => [
        createGlobalStyle`html { --a: ${() => 1}; }`,
        createGlobalStyle`html { --b: ${() => 1}; }`,
      ],
    },
    {
      name: 'a function inside the same static text',
      tokens: ['red', 'blue'],
      make: () => [
        createGlobalStyle`html { color: ${() => 'red'}; }`,
        createGlobalStyle`html { color: ${() => 'blue'}; }`,
      ],
    },
    {
      name: 'a nested css helper that is only a function',
      tokens: ['--a', '--b'],
      make: () => [
        createGlobalStyle`${css`${() => 'html { --a: 1; }'}`}`,
        createGlobalStyle`${css`${() => 'html { --b: 1; }'}`}`,
      ],
    },
    {
      name: 'a nested css helper with different static text',
      tokens: ['--a', '--b'],
      make: () => [
        createGlobalStyle`${css`html { --a: 1; }`}`,
        createGlobalStyle`${css`html { --b: 1; }`}`,
      ],
    },
    {
      name: 'a nested css helper with the same static text',
      tokens: ['red', 'blue'],
      make: () => [
        createGlobalStyle`${css`html { color: ${() => 'red'}; }`}`,
        createGlobalStyle`${css`html { color: ${() => 'blue'}; }`}`,
      ],
    },
    {
      name: 'the function argument form',
      tokens: ['--a', '--b'],
      make: () => [
        createGlobalStyle(() => 'html { --a: 1; }'),
        createGlobalStyle(() => 'html { --b: 1; }'),
      ],
    },
    {
      name: 'object styles with different custom properties',
      tokens: ['--a', '--b'],
      make: () => [
        createGlobalStyle({ html: { '--a': () => '1' } }),
        createGlobalStyle({ html: { '--b': () => '1' } }),
      ],
    },
    {
      name: 'object styles with the same static text',
      tokens: ['red', 'blue'],
      make: () => [
        createGlobalStyle({ html: { color: () => 'red' } }),
        createGlobalStyle({ html: { color: () => 'blue' } }),
      ],
    },
    {
      name: 'the same function passed to two calls',
      tokens: ['--shared', '--shared'],
      make: () => {
        const fn = () => 'html { --shared: 1; }';
        return [createGlobalStyle`${fn}`, createGlobalStyle`${fn}`];
      },
    },
    {
      name: 'a factory that closes over different values',
      tokens: ['--fact-a', '--fact-b'],
      make: () => {
        const make = (token: string) => createGlobalStyle`${() => `html { ${token}: 1; }`}`;
        return [make('--fact-a'), make('--fact-b')];
      },
    },
    {
      name: 'styled component selectors',
      tokens: ['--a', '--b'],
      make: () => {
        const Button = styled.button`color: red;`;
        const Link = styled.a`color: blue;`;
        return [createGlobalStyle`${Button} { --a: 1; }`, createGlobalStyle`${Link} { --b: 1; }`];
      },
    },
    {
      name: 'keyframes interpolations',
      tokens: ['--a', '--b'],
      make: () => {
        const fade = keyframes`from { opacity: 0; }`;
        const rise = keyframes`from { opacity: 1; }`;
        return [
          createGlobalStyle`html { animation-name: ${fade}; --a: 1; }`,
          createGlobalStyle`html { animation-name: ${rise}; --b: 1; }`,
        ];
      },
    },
  ];

  beforeEach(() => {
    resetStyled();
  });

  it.each(shapes)('$name keeps both rules on the client', ({ make, tokens }) => {
    const [First, Second] = make();

    function App({ showFirst, showSecond }: { showFirst: boolean; showSecond: boolean }) {
      return (
        <>
          {showFirst ? <First /> : null}
          {showSecond ? <Second /> : null}
        </>
      );
    }

    const view = render(<App showFirst showSecond />);
    expect(getRenderedCSS()).toContain(tokens[0]);
    expect(getRenderedCSS()).toContain(tokens[1]);

    view.rerender(<App showFirst showSecond={false} />);
    expect(getRenderedCSS()).toContain(tokens[0]);
    if (tokens[0] !== tokens[1]) {
      expect(getRenderedCSS()).not.toContain(tokens[1]);
    }

    view.rerender(<App showFirst={false} showSecond />);
    expect(getRenderedCSS()).toContain(tokens[1]);
    if (tokens[0] !== tokens[1]) {
      expect(getRenderedCSS()).not.toContain(tokens[0]);
    }

    view.unmount();
    expect(getRenderedCSS()).not.toContain(tokens[0]);
    expect(getRenderedCSS()).not.toContain(tokens[1]);
  });

  it.each(shapes)('$name keeps both rules in SSR', ({ make, tokens }) => {
    const [First, Second] = make();
    const sheet = new ServerStyleSheet();
    renderToString(
      sheet.collectStyles(
        <>
          <First />
          <Second />
        </>
      )
    );
    const tags = sheet.getStyleTags();

    expect(tags).toContain(tokens[0]);
    expect(tags).toContain(tokens[1]);
  });

  it('dedupes two calls that have the same static text, and dedupes two mounts of one component', () => {
    const First = createGlobalStyle`html { --a: 1; }`;
    const Second = createGlobalStyle`html { --a: 1; }`;
    expect(First.styledComponentId).toBe(Second.styledComponentId);

    const { rerender, unmount } = render(
      <>
        <First />
        <Second />
      </>
    );
    expect(getRenderedCSS().match(/--a/g)).toHaveLength(1);

    const One = createGlobalStyle`html { --once: 1; }`;
    function Mounts({ count }: { count: number }) {
      return (
        <>
          {count > 0 ? <One /> : null}
          {count > 1 ? <One /> : null}
        </>
      );
    }
    rerender(<Mounts count={2} />);
    expect(getRenderedCSS()).toContain('--once');
    expect(getRenderedCSS().match(/--once/g)).toHaveLength(1);
    rerender(<Mounts count={1} />);
    expect(getRenderedCSS()).toContain('--once');
    rerender(<Mounts count={0} />);
    expect(getRenderedCSS()).not.toContain('--once');
    unmount();
  });

  it('keeps each mount of one dynamic global style when the other unmounts', () => {
    const GlobalStyle = createGlobalStyle<{ token: string }>`
      html { ${props => props.token}: 1; }
    `;

    function App({ showFirst, showSecond }: { showFirst: boolean; showSecond: boolean }) {
      return (
        <>
          {showFirst ? <GlobalStyle token="--dyn-a" /> : null}
          {showSecond ? <GlobalStyle token="--dyn-b" /> : null}
        </>
      );
    }

    const view = render(<App showFirst showSecond />);
    expect(getRenderedCSS()).toContain('--dyn-a');
    expect(getRenderedCSS()).toContain('--dyn-b');
    view.rerender(<App showFirst showSecond={false} />);
    expect(getRenderedCSS()).toContain('--dyn-a');
    expect(getRenderedCSS()).not.toContain('--dyn-b');
    view.rerender(<App showFirst={false} showSecond />);
    expect(getRenderedCSS()).toContain('--dyn-b');
    expect(getRenderedCSS()).not.toContain('--dyn-a');
    view.unmount();
    expect(getRenderedCSS()).not.toContain('--dyn-a');
  });

  it('dedupes two calls that interpolate the same styled component', () => {
    const Button = styled.button`color: red;`;
    const First = createGlobalStyle`${Button} { --btn: 1; }`;
    const Second = createGlobalStyle`${Button} { --btn: 1; }`;

    expect(First.styledComponentId).toBe(Second.styledComponentId);

    render(
      <>
        <First />
        <Second />
      </>
    );
    expect(getRenderedCSS().match(/--btn/g)).toHaveLength(1);
  });

  it('dedupes two calls that interpolate the same keyframes value', () => {
    const fade = keyframes`from { opacity: 0; }`;
    const First = createGlobalStyle`html { animation-name: ${fade}; --k: 1; }`;
    const Second = createGlobalStyle`html { animation-name: ${fade}; --k: 1; }`;

    expect(First.styledComponentId).toBe(Second.styledComponentId);

    render(
      <>
        <First />
        <Second />
      </>
    );
    expect(getRenderedCSS().match(/--k/g)).toHaveLength(1);
  });

  it.each(['Infinity', 'NaN'] as const)(
    'keeps a static %s slot when a function body stringifies the same way',
    slotName => {
      const slot = slotName === 'Infinity' ? Infinity : NaN;
      const Static = createGlobalStyle`html { color: red; z-index: ${slot}; }`;
      const Dynamic = createGlobalStyle`html { color: red; z-index: ${() => 1}; }`;

      function App({ showDynamic }: { showDynamic: boolean }) {
        return (
          <>
            <Static />
            {showDynamic ? <Dynamic /> : null}
          </>
        );
      }

      const view = render(<App showDynamic />);
      expect(getRenderedCSS()).toContain('red');

      view.rerender(<App showDynamic={false} />);
      expect(getRenderedCSS()).toContain('red');

      view.unmount();
      expect(getRenderedCSS()).not.toContain('red');
    }
  );

  it('paints the later mounted global style on top', () => {
    const Red = createGlobalStyle`${() => 'html { color: red; }'}`;
    const Blue = createGlobalStyle`${() => 'html { color: blue; }'}`;
    const view = render(
      <>
        <Red />
        <Blue />
      </>
    );
    const redThenBlue = getRenderedCSS();
    expect(redThenBlue.indexOf('red')).toBeLessThan(redThenBlue.indexOf('blue'));
    view.unmount();

    render(
      <>
        <Blue />
        <Red />
      </>
    );
    const blueThenRed = getRenderedCSS();
    expect(blueThenRed.indexOf('blue')).toBeLessThan(blueThenRed.indexOf('red'));
  });

  it('the most recently mounted same-id global wins after a remount', () => {
    const First = createGlobalStyle<{ v: string }>(p => `body { color: ${p.v}; }`);
    const Second = createGlobalStyle<{ v: string }>(p => `body { color: ${p.v}x; }`);
    expect(First.styledComponentId).toBe(Second.styledComponentId);

    function App({ show }: { show: boolean }) {
      return (
        <>
          {show && <First v="first" />}
          <Second v="second" />
        </>
      );
    }

    const view = render(<App show />);
    const before = getRenderedCSS();
    expect(before.indexOf('first')).toBeGreaterThanOrEqual(0);
    expect(before.indexOf('first')).toBeLessThan(before.indexOf('second'));

    view.rerender(<App show={false} />);
    view.rerender(<App show />);

    const after = getRenderedCSS();
    expect(after.indexOf('second')).toBeGreaterThanOrEqual(0);
    expect(after.indexOf('second')).toBeLessThan(after.indexOf('first'));
  });

  it('keeps a same-id global in place when its props change', () => {
    const First = createGlobalStyle<{ v: string }>(p => `body { color: ${p.v}; }`);
    const Second = createGlobalStyle<{ v: string }>(p => `body { color: ${p.v}x; }`);

    function App({ v }: { v: string }) {
      return (
        <>
          <First v={v} />
          <Second v="second" />
        </>
      );
    }

    const view = render(<App v="first" />);
    view.rerender(<App v="updated" />);

    const css = getRenderedCSS();
    expect(css).not.toContain('first');
    expect(css.indexOf('updated')).toBeGreaterThanOrEqual(0);
    expect(css.indexOf('updated')).toBeLessThan(css.indexOf('second'));
  });

  it('collects every mount of one dynamic global through a ServerStyleSheet', () => {
    const GlobalStyle = createGlobalStyle<{ token: string }>`
      html { ${props => props.token}: 1; }
    `;
    const sheet = new ServerStyleSheet();
    renderToString(
      sheet.collectStyles(
        <>
          <GlobalStyle token="--mount-a" />
          <GlobalStyle token="--mount-b" />
        </>
      )
    );
    const tags = sheet.getStyleTags();
    sheet.seal();

    expect(tags).toContain('--mount-a');
    expect(tags).toContain('--mount-b');
  });

  it('keeps the unchanged mount when one mount re-renders against a server sheet', () => {
    const GlobalStyle = createGlobalStyle<{ token: string }>`
      html { ${props => props.token}: 1; }
    `;
    const serverSheet = new ServerStyleSheet().instance;

    function App({ first }: { first: string }) {
      return (
        <StyleSheetManager sheet={serverSheet}>
          <GlobalStyle token={first} />
          <GlobalStyle token="--second" />
        </StyleSheetManager>
      );
    }

    const view = render(<App first="--old" />);
    view.rerender(<App first="--new" />);

    expect(getGroup(serverSheet.getTag(), groupForId(GlobalStyle.styledComponentId))).toBe(
      'html {--new: 1;}/*!sc*/\nhtml {--second: 1;}/*!sc*/\n'
    );
  });

  it('keeps the shared static rule when one of two identical static calls unmounts', () => {
    const First = createGlobalStyle`html { --keep: 1; }`;
    const Second = createGlobalStyle`html { --keep: 1; }`;
    expect(First.styledComponentId).toBe(Second.styledComponentId);

    function App({ showFirst, showSecond }: { showFirst: boolean; showSecond: boolean }) {
      return (
        <>
          {showFirst ? <First /> : null}
          {showSecond ? <Second /> : null}
        </>
      );
    }

    const view = render(<App showFirst showSecond />);
    expect(getRenderedCSS()).toContain('--keep');

    view.rerender(<App showFirst={false} showSecond />);
    expect(getRenderedCSS()).toContain('--keep');

    view.rerender(<App showFirst={false} showSecond={false} />);
    expect(getRenderedCSS()).not.toContain('--keep');
  });

  it('injects once per mounted instance of one function-bodied global', () => {
    const GlobalStyle = createGlobalStyle`html { --dup: ${() => 1}; }`;

    render(
      <>
        <GlobalStyle />
        <GlobalStyle />
      </>
    );

    expect(getRenderedCSS().match(/--dup/g)).toHaveLength(2);
  });

  it('releases the shared entries once the last instance unmounts', () => {
    const First = createGlobalStyle`${() => 'html { --a: 1; }'}`;
    const Second = createGlobalStyle`${() => 'html { --b: 1; }'}`;
    expect(First.styledComponentId).toBe(Second.styledComponentId);

    const view = render(
      <>
        <First />
        <Second />
      </>
    );
    expect(liveInstanceCount(mainSheet, First.styledComponentId)).toBe(2);

    view.unmount();
    expect(liveInstanceCount(mainSheet, First.styledComponentId)).toBe(0);
  });

  it('keeps same-id globals on different sheets out of each other', () => {
    const one = new WebGlobalStyle(css`${() => 'html { --one: 1; }'}`, 'sc-global-two-sheets');
    const two = new WebGlobalStyle(
      css`${(p: { v: string }) => `html { --two: ${p.v}; }`}`,
      'sc-global-two-sheets'
    );
    const sheetA = new StyleSheet({ isServer: false });
    const sheetB = new StyleSheet({ isServer: false });
    const group = groupForId('sc-global-two-sheets');
    const ctx = (v: string) => ({ theme: {}, v }) as any;

    // Both globals mount instance '1', each on its own sheet.
    renderInto(one, '1', ctx('a'), sheetA);
    renderInto(two, '1', ctx('a'), sheetB);
    expect(getGroup(sheetA.getTag(), group)).toBe('html {--one: 1;}/*!sc*/\n');
    expect(getGroup(sheetB.getTag(), group)).toBe('html {--two: a;}/*!sc*/\n');

    // Removing A's instance '1' leaves B's instance '1' registered, so the
    // rebuild that a second instance on B triggers restores both.
    one.removeStyles('1', sheetA);
    expect(getGroup(sheetA.getTag(), group)).toBe('');
    expect(getGroup(sheetB.getTag(), group)).toBe('html {--two: a;}/*!sc*/\n');

    renderInto(two, '2', ctx('b'), sheetB);
    expect(getGroup(sheetB.getTag(), group)).toBe(
      'html {--two: a;}/*!sc*/\nhtml {--two: b;}/*!sc*/\n'
    );

    two.removeStyles('1', sheetB);
    two.removeStyles('2', sheetB);
    expect(getGroup(sheetB.getTag(), group)).toBe('');
  });

  it('updates a global whose only function sits in a nested css helper when its props change', () => {
    const GlobalStyle = createGlobalStyle<{ $c: string }>`${css`body { color: ${p => p.$c}; }`}`;

    const view = render(<GlobalStyle $c="red" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: red;
      }"
    `);

    view.rerender(<GlobalStyle $c="blue" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      "body {
        color: blue;
      }"
    `);
  });

  it('applies two nested-helper globals that share an id and read their own props', () => {
    const First = createGlobalStyle<{ $a: string }>`${css`body { color: ${p => p.$a}; }`}`;
    const Second = createGlobalStyle<{ $b: string }>`${css`body { color: ${p => p.$b}; }`}`;
    expect(First.styledComponentId).toBe(Second.styledComponentId);

    const view = render(
      <>
        <First $a="red" />
        <Second $b="blue" />
      </>
    );
    expect(getRenderedCSS()).toContain('red');
    expect(getRenderedCSS()).toContain('blue');

    view.rerender(
      <>
        <First $a="green" />
        <Second $b="blue" />
      </>
    );
    expect(getRenderedCSS()).toContain('green');
    expect(getRenderedCSS()).toContain('blue');
    expect(getRenderedCSS()).not.toContain('red');
  });

  it('hydrates server markup without duplicating rules when globals are created in the opposite order', () => {
    const body = (name: string) => () => `html { --${name}: 1; }`;

    // Server module evaluation order: alpha, then beta.
    const serverAlpha = createGlobalStyle`${body('alpha')}`;
    const serverBeta = createGlobalStyle`${body('beta')}`;
    const sheet = new ServerStyleSheet();
    renderToString(
      sheet.collectStyles(
        <>
          {React.createElement(serverAlpha)}
          {React.createElement(serverBeta)}
        </>
      )
    );
    const serverTags = sheet.getStyleTags();
    expect(serverTags).toContain('--alpha');
    expect(serverTags).toContain('--beta');
    const [serverStyle] = sheet.getStyleElement();
    sheet.seal();

    resetStyled();
    const { dangerouslySetInnerHTML, ...serverAttributes } = serverStyle.props;
    const serverTag = document.createElement('style');
    Object.entries<string>(serverAttributes).forEach(([name, value]) => {
      serverTag.setAttribute(name, value);
    });
    serverTag.textContent = dangerouslySetInnerHTML.__html;
    document.head.appendChild(serverTag);
    rehydrateTestStyles();

    // Client module evaluation order is reversed.
    const clientBeta = createGlobalStyle`${body('beta')}`;
    const clientAlpha = createGlobalStyle`${body('alpha')}`;
    const container = document.createElement('div');
    document.body.appendChild(container);

    let root: ReturnType<typeof hydrateRoot> | undefined;
    act(() => {
      root = hydrateRoot(
        container,
        <>
          {React.createElement(clientAlpha)}
          {React.createElement(clientBeta)}
        </>
      );
    });

    const rendered = getRenderedCSS();
    expect(rendered.match(/--alpha/g)).toHaveLength(1);
    expect(rendered.match(/--beta/g)).toHaveLength(1);
    expect(rendered.indexOf('--alpha')).toBeLessThan(rendered.indexOf('--beta'));

    act(() => root?.unmount());
    container.remove();
  });

  it('supports bigint interpolations without throwing during id generation', () => {
    const Component = createGlobalStyle`body { z-index: ${10n as unknown as number}; }`;
    render(<Component />);
    expect(getRenderedCSS()).toBe('body {\n  z-index: 10;\n}');
  });
});

describe('WebGlobalStyle.isStatic', () => {
  const Button = styled.button`color: red;`;
  const fade = keyframes`from { opacity: 0; }`;

  it.each([
    ['plain text', css`html { color: red; }`, true],
    ['a top-level function', css`html { color: ${() => 'red'}; }`, false],
    ['a function in a nested css helper', css`${css`html { color: ${() => 'red'}; }`}`, false],
    [
      'a function in a doubly nested css helper',
      css`${css`${css`html { color: ${() => 'red'}; }`}`}`,
      false,
    ],
    ['a nested css helper with only text', css`${css`html { color: red; }`}`, true],
    ['a styled component interpolation', css`${Button} { color: red; }`, true],
    ['a styled component in a nested css helper', css`${css`${Button} { color: red; }`}`, true],
    ['a keyframes interpolation', css`html { animation-name: ${fade}; }`, true],
    ['a style object with only text', css`${{ html: { color: 'red' } }}`, true],
    ['a function in a style object', css`${{ color: () => 'red' }}`, false],
    ['a function deep in a style object', css`${{ html: { color: () => 'red' } }}`, false],
    ['a top-level object with a function', css({ html: { color: () => 'red' } }), false],
    ['a plain array with only strings', css`${['html { color: red; }']}`, true],
    ['a plain array with a function', css`${['html { color: ', () => 'red', '; }']}`, false],
  ])('classifies %s', (_name, rules, expected) => {
    expect(new WebGlobalStyle(rules, 'sc-global-static-classify').isStatic).toBe(expected);
  });
});
