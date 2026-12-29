import '@testing-library/jest-dom';
import { render } from '@testing-library/react';
import React, { Component } from 'react';
import withTheme from '../hoc/withTheme';
import ThemeProvider, { DefaultTheme, useTheme } from '../models/ThemeProvider';
import { DataAttributes } from '../types';
import { getRenderedCSS, resetStyled } from './utils';

let styled: ReturnType<typeof resetStyled>;

describe('theming', () => {
  beforeEach(() => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    styled = resetStyled();
  });

  it('should inject props.theme into a styled component', () => {
    const Comp = styled.div`
      color: ${props => props.theme.color};
    `;
    const theme = { color: 'black' };
    render(
      <ThemeProvider theme={theme}>
        <Comp />
      </ThemeProvider>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: black;
      }"
    `);
  });

  it('should inject props.theme into a styled component multiple levels deep', () => {
    const Comp = styled.div`
      color: ${props => props.theme.color};
    `;
    const theme = { color: 'black' };
    render(
      <ThemeProvider theme={theme}>
        <div>
          <div>
            <Comp />
          </div>
        </div>
      </ThemeProvider>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: black;
      }"
    `);
  });

  it('should properly allow a component to fall back to a theme set via attrs when a ThemeProvider is not used', () => {
    const Comp1 = styled.div.attrs({
      theme: {
        test: {
          color: 'purple',
        },
      },
    })`
      color: ${props => props.theme.test!.color};
    `;

    render(
      <div>
        <Comp1 />
      </div>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: purple;
      }"
    `);
  });

  // https://github.com/styled-components/styled-components/issues/344
  it('should use ThemeProvider theme instead of a fallback theme set via function attrs', () => {
    const Comp1 = styled.div.attrs(p => ({
      theme: p.theme || { test: { color: 'purple' } },
    }))`
      color: ${props => props.theme.test?.color};
    `;

    const theme = { test: { color: 'green' } };

    render(
      <ThemeProvider theme={theme}>
        <Comp1 />
      </ThemeProvider>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: green;
      }"
    `);
  });

  it('should properly allow a component to override the theme with a prop', () => {
    const Comp = styled.div`
      color: ${props => props.theme.color};
    `;

    const theme = {
      color: 'purple',
    };

    render(
      <div>
        <ThemeProvider theme={theme}>
          <Comp theme={{ color: 'red' }} />
        </ThemeProvider>
      </div>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: red;
      }"
    `);
  });

  it('should only inject props.theme into styled components within its child component tree', () => {
    const Comp1 = styled.div`
      color: ${props => props.theme?.color || 'red'};
    `;
    const Comp2 = styled.div`
      color: ${props => props.theme?.color || 'red'};
    `;

    const theme = { color: 'black' };
    render(
      <div>
        <ThemeProvider theme={theme}>
          <div>
            <Comp1 />
          </div>
        </ThemeProvider>
        <Comp2 />
      </div>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".c {
        color: black;
      }
      .d {
        color: red;
      }"
    `);
  });

  it('should inject props.theme into all styled components within the child component tree', () => {
    const Comp1 = styled.div`
      color: ${props => props.theme.color};
    `;
    const Comp2 = styled.div`
      background: ${props => props.theme.color};
    `;
    const theme = { color: 'black' };
    render(
      <ThemeProvider theme={theme}>
        <div>
          <div>
            <Comp1 />
          </div>
          <Comp2 />
        </div>
      </ThemeProvider>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".c {
        color: black;
      }
      .d {
        background: black;
      }"
    `);
  });

  it('should inject new CSS when the theme changes', () => {
    const Comp = styled.div`
      color: ${props => props.theme.color};
    `;
    const originalTheme = { color: 'black' };
    const newTheme = { color: 'blue' };
    let theme = originalTheme;
    // Force render the component
    const renderComp = () => {
      render(
        <ThemeProvider theme={theme}>
          <Comp />
        </ThemeProvider>
      );
    };
    renderComp();
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: black;
      }"
    `);
    // Change the theme
    theme = newTheme;
    renderComp();
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: black;
      }
      .c {
        color: blue;
      }"
    `);
  });

  it('should properly render with the same theme from attrs on re-render', () => {
    const Comp1 = styled.div.attrs({
      theme: {
        color: 'purple',
      },
    })`
      color: ${props => props.theme.color};
    `;

    const jsx = <Comp1 />;

    const wrapper = render(jsx);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: purple;
      }"
    `);

    wrapper.rerender(jsx);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: purple;
      }"
    `);
  });

  it('should properly update style if theme is changed', () => {
    const Comp1 = styled.div`
      color: ${props => props.theme.color};
    `;

    const wrapper = render(
      <ThemeProvider
        theme={{
          color: 'purple',
        }}
      >
        <Comp1 />
      </ThemeProvider>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: purple;
      }"
    `);

    wrapper.rerender(
      <ThemeProvider
        theme={{
          color: 'pink',
        }}
      >
        <Comp1 />
      </ThemeProvider>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: purple;
      }
      .c {
        color: pink;
      }"
    `);
  });

  it('should properly update style if props used in styles is changed', () => {
    const Comp1 = styled.div.attrs<{ zIndex?: number }>(p => ({
      zIndex: p.zIndex ?? 0,
    }))`
      color: ${props => props.theme.color};
      z-index: ${props => props.zIndex};
    `;

    const wrapper = render(
      <ThemeProvider
        theme={{
          color: 'purple',
        }}
      >
        <Comp1 />
      </ThemeProvider>
    );

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: purple;
        z-index: 0;
      }"
    `);

    wrapper.rerender(
      <ThemeProvider
        theme={{
          color: 'pink',
        }}
      >
        <Comp1 />
      </ThemeProvider>
    );

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: purple;
        z-index: 0;
      }
      .c {
        color: pink;
        z-index: 0;
      }"
    `);

    wrapper.rerender(
      <ThemeProvider
        theme={{
          color: 'pink',
        }}
      >
        <Comp1 zIndex={1} />
      </ThemeProvider>
    );
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: purple;
        z-index: 0;
      }
      .c {
        color: pink;
        z-index: 0;
      }
      .d {
        color: pink;
        z-index: 1;
      }"
    `);
  });

  it('should change the classnames when the theme changes', () => {
    const Comp = styled.div`
      color: ${props => props.theme.color};
    `;

    const originalTheme = { color: 'black' };
    const newTheme = { color: 'blue' };

    const Theme = ({ theme }: any) => (
      <ThemeProvider theme={theme}>
        <Comp data-testid="subject" />
      </ThemeProvider>
    );

    const wrapper = render(<Theme theme={originalTheme} />);

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: black;
      }"
    `);
    expect(wrapper.getByTestId('subject')).toHaveAttribute('class', 'sc-a b');

    // Change theme
    wrapper.rerender(Theme({ theme: newTheme }));

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: black;
      }
      .c {
        color: blue;
      }"
    `);

    expect(wrapper.getByTestId('subject')).toHaveAttribute('class', 'sc-a c');
  });

  it('should inject props.theme into a component that uses withTheme hoc', () => {
    const originalTheme = { color: 'black' };

    const MyDiv = ({ theme }: any) => <div>{theme.color}</div>;
    const MyDivWithTheme = withTheme(MyDiv);

    const wrapper = render(
      <ThemeProvider theme={originalTheme}>
        <MyDivWithTheme />
      </ThemeProvider>
    );

    expect(wrapper.getByText('black')).toBeDefined();
  });

  it('should properly update theme prop on hoc component when theme is changed', () => {
    const MyDiv = ({ theme }: any) => <div>{theme.color}</div>;
    const MyDivWithTheme = withTheme(MyDiv);

    const originalTheme = { color: 'black' };
    const newTheme = { color: 'blue' };

    const Theme = ({ theme }: any) => (
      <ThemeProvider theme={theme}>
        <MyDivWithTheme />
      </ThemeProvider>
    );

    const wrapper = render(<Theme key="a" theme={originalTheme} />);
    expect(wrapper.getByText('black')).toBeDefined();

    // Change theme
    wrapper.rerender(<Theme key="a" theme={newTheme} />);

    expect(wrapper.getByText('blue')).toBeDefined();
  });

  // https://github.com/styled-components/styled-components/issues/445
  it('should use ThemeProvider theme instead of a fallback theme set via function attrs after initial render', () => {
    const Text = styled.div.attrs(p => ({
      theme: p.theme || { color: 'purple' },
    }))`
      color: ${props => props.theme.color};
    `;

    const Theme = (props: React.ComponentProps<typeof Text>) => (
      <ThemeProvider theme={{ color: 'green' }}>
        <Text {...props} />
      </ThemeProvider>
    );

    const wrapper = render(<Theme key="a" data-prop="foo" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: green;
      }"
    `);

    wrapper.rerender(<Theme key="a" data-prop="bar" />);
    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        color: green;
      }"
    `);
  });

  // https://github.com/styled-components/styled-components/issues/596
  it('should hoist static properties when using withTheme', () => {
    class MyComponent extends Component<any, any> {
      static myStaticProperty = true;
    }

    const MyComponentWithTheme = withTheme(MyComponent);

    expect(MyComponentWithTheme.myStaticProperty).toBe(true);
  });

  it('should only pass the theme prop', () => {
    class Comp extends Component<any, any> {
      render() {
        return <div data-testid="subject" />;
      }
    }

    let ref = React.createRef<InstanceType<typeof Comp>>();

    const CompWithTheme = withTheme(Comp);

    render(
      <ThemeProvider theme={{}}>
        <CompWithTheme ref={ref} />
      </ThemeProvider>
    );

    expect(Object.keys(ref.current!.props).length).toEqual(1);
    expect(ref.current!.props).toEqual({ theme: {} });
  });

  it('should forward refs', () => {
    class Comp extends Component<any, any> {
      render() {
        return <div {...this.props} />;
      }
    }

    const CompWithTheme = withTheme(Comp);
    const ref = React.createRef<InstanceType<typeof Comp>>();

    render(
      <ThemeProvider theme={{}}>
        <CompWithTheme ref={ref} />
      </ThemeProvider>
    );

    expect(ref.current).toBeInstanceOf(Comp);
  });

  // https://github.com/styled-components/styled-components/issues/1130
  it('should not break without a ThemeProvider when a theme prop is passed directly', () => {
    const MyDiv: React.FunctionComponent<{ theme: DefaultTheme }> = ({ theme }) => (
      <div>{theme.color}</div>
    );
    const MyDivWithTheme = withTheme(MyDiv);
    const theme = { color: 'red' };
    const newTheme = { color: 'blue' };

    const wrapper = render(<MyDivWithTheme theme={theme} />);

    expect(wrapper.getByText('red')).toBeDefined();

    // Change theme
    wrapper.rerender(<MyDivWithTheme theme={newTheme} />);

    expect(wrapper.getByText('blue')).toBeDefined();
  });

  // https://github.com/styled-components/styled-components/issues/1776
  it('should allow module objects to be passed as themes', () => {
    const theme = {
      borderRadius: '2px',
      palette: {
        black: '#000',
        white: '#fff',
        [Symbol.toStringTag]: 'Module',
      },
      [Symbol.toStringTag]: 'Module',
    };

    const Comp1 = styled.div`
      background-color: ${({ theme }) => theme.palette!.white};
      color: ${({ theme }) => theme.palette!.black};
    `;

    expect(() => {
      render(
        <ThemeProvider theme={theme}>
          <Comp1 />
        </ThemeProvider>
      );
    }).not.toThrow('plain object');

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        background-color: #fff;
        color: #000;
      }"
    `);
  });

  it('should allow other complex objects to be passed as themes', () => {
    class Theme {
      borderRadius: string;

      constructor(borderRadius: string) {
        this.borderRadius = borderRadius;
      }
    }

    const theme = new Theme('2px');

    const Comp1 = styled.div`
      border-radius: ${({ theme }) => theme.borderRadius};
    `;

    render(
      <ThemeProvider theme={theme}>
        <Comp1 />
      </ThemeProvider>
    );

    expect(getRenderedCSS()).toMatchInlineSnapshot(`
      ".b {
        border-radius: 2px;
      }"
    `);
  });

  it('should not allow the theme to be null', () => {
    expect(() => {
      // Suppress React error boundary console noise during expected throws
      const mock = jest.spyOn(console, 'error').mockImplementation(() => {});
      render(
        // @ts-expect-error properly catching null theme
        <ThemeProvider theme={null}>
          <div />
        </ThemeProvider>
      );
      expect(mock).toHaveBeenCalledTimes(1);
    }).toThrowErrorMatchingSnapshot();
  });

  it('should not allow the theme to be an array', () => {
    expect(() => {
      // Suppress React error boundary console noise during expected throws
      const mock = jest.spyOn(console, 'error').mockImplementation(() => {});
      render(
        // @ts-expect-error invalid theme input
        <ThemeProvider theme={['a', 'b', 'c']}>
          <div />
        </ThemeProvider>
      );
      expect(mock).toHaveBeenCalledTimes(1);
    }).toThrowErrorMatchingSnapshot();
  });

  it('should not allow the theme to be a non-object', () => {
    expect(() => {
      // Suppress React error boundary console noise during expected throws
      const mock = jest.spyOn(console, 'error').mockImplementation(() => {});
      render(
        // @ts-expect-error invalid input
        <ThemeProvider theme={42}>
          <div />
        </ThemeProvider>
      );
      expect(mock).toHaveBeenCalledTimes(1);
    }).toThrowErrorMatchingSnapshot();
  });

  describe('ThemeProvider rendering', () => {
    it('should not throw an error when no children are passed', () => {
      render(<ThemeProvider theme={{}} />);
    });

    it("should accept a theme prop that's a plain object", () => {
      render(<ThemeProvider theme={{ main: 'black' }} />);
    });

    it('should render its child', () => {
      const child = <p>Child!</p>;
      const wrapper = render(<ThemeProvider theme={{ main: 'black' }}>{child}</ThemeProvider>);

      expect(wrapper.asFragment()).toMatchInlineSnapshot(`
        <DocumentFragment>
          <p>
            Child!
          </p>
        </DocumentFragment>
      `);
    });

    it('should merge its theme with an outer theme', () => {
      const outerTheme = { main: 'black' };
      const innerTheme = { secondary: 'black' };

      const MyDiv = styled.div.attrs<DataAttributes>(p => ({
        'data-theme': JSON.stringify(p.theme),
      }))``;
      const MyDivWithTheme = withTheme(MyDiv);

      const wrapper = render(
        <ThemeProvider theme={outerTheme}>
          <ThemeProvider theme={innerTheme}>
            <MyDivWithTheme data-testid="subject" />
          </ThemeProvider>
        </ThemeProvider>
      );

      expect(wrapper.getByTestId('subject')).toHaveAttribute(
        'data-theme',
        JSON.stringify({
          ...outerTheme,
          ...innerTheme,
        })
      );
    });

    it('should merge its theme with multiple outer themes', () => {
      const outerestTheme = { main: 'black' };
      const outerTheme = { main: 'blue' };
      const innerTheme = { secondary: 'black' };

      const MyDiv = styled.div.attrs<DataAttributes>(p => ({
        'data-theme': JSON.stringify(p.theme),
      }))``;
      const MyDivWithTheme = withTheme(MyDiv);

      const wrapper = render(
        <ThemeProvider theme={outerestTheme}>
          <ThemeProvider theme={outerTheme}>
            <ThemeProvider theme={innerTheme}>
              <MyDivWithTheme data-testid="subject" />
            </ThemeProvider>
          </ThemeProvider>
        </ThemeProvider>
      );

      expect(wrapper.getByTestId('subject')).toHaveAttribute(
        'data-theme',
        JSON.stringify({
          ...outerestTheme,
          ...outerTheme,
          ...innerTheme,
        })
      );
    });

    it('should be able to render two independent themes', () => {
      const themes = {
        one: { main: 'black', secondary: 'red' },
        two: { main: 'blue', other: 'green' },
      };

      const MyDivOne =
        withTheme(
          styled.div.attrs<DataAttributes>(p => ({ 'data-theme': JSON.stringify(p.theme) }))``
        );
      const MyDivWithThemeOne = withTheme(MyDivOne);
      const MyDivTwo =
        withTheme(
          styled.div.attrs<DataAttributes>(p => ({ 'data-theme': JSON.stringify(p.theme) }))``
        );
      const MyDivWithThemeTwo = withTheme(MyDivTwo);

      const wrapper = render(
        <div>
          <ThemeProvider theme={themes.one}>
            <MyDivWithThemeOne data-testid="subject-one" />
          </ThemeProvider>
          <ThemeProvider theme={themes.two}>
            <MyDivWithThemeTwo data-testid="subject-two" />
          </ThemeProvider>
        </div>
      );

      expect(wrapper.getByTestId('subject-one')).toHaveAttribute(
        'data-theme',
        JSON.stringify(themes.one)
      );
      expect(wrapper.getByTestId('subject-two')).toHaveAttribute(
        'data-theme',
        JSON.stringify(themes.two)
      );
    });

    it('ThemeProvider propagates theme updates through nested ThemeProviders', () => {
      const theme = { themed: true };
      const augment = (outerTheme: typeof theme) =>
        Object.assign({}, outerTheme, { augmented: true });
      const update = { updated: true };
      const expected = { themed: true, updated: true, augmented: true };

      const MyDiv = styled.div.attrs<DataAttributes>(p => ({
        'data-theme': JSON.stringify(p.theme),
      }))``;
      const MyDivWithTheme = withTheme(MyDiv);

      const getJSX = (givenTheme = theme) => (
        <ThemeProvider theme={givenTheme}>
          <ThemeProvider theme={augment}>
            <MyDivWithTheme data-testid="subject" />
          </ThemeProvider>
        </ThemeProvider>
      );

      const wrapper = render(getJSX());

      wrapper.rerender(getJSX(Object.assign({}, theme, update)));

      expect(wrapper.getByTestId('subject')).toHaveAttribute(
        'data-theme',
        JSON.stringify(expected)
      );
    });
  });

  describe('useTheme', () => {
    it('useTheme should get the same theme that is serving ThemeProvider', () => {
      const mainTheme = { main: 'black' };

      const MyDivOne =
        withTheme(
          styled.div.attrs<DataAttributes>(p => ({ 'data-theme': JSON.stringify(p.theme) }))``
        );
      const MyDivWithThemeOne = withTheme(MyDivOne);
      const MyDivWithThemeContext = (props: React.PropsWithChildren) => {
        const theme = useTheme();
        return <div data-theme={JSON.stringify(theme)} {...props} />;
      };

      const wrapper = render(
        <div>
          <ThemeProvider theme={mainTheme}>
            <React.Fragment>
              <MyDivWithThemeOne data-testid="subject-one" />
              <MyDivWithThemeContext data-testid="subject-context" />
            </React.Fragment>
          </ThemeProvider>
        </div>
      );

      expect(wrapper.getByTestId('subject-one')).toHaveAttribute(
        'data-theme',
        JSON.stringify(mainTheme)
      );
      expect(wrapper.getByTestId('subject-context')).toHaveAttribute(
        'data-theme',
        JSON.stringify(mainTheme)
      );
    });

    it('does not deep-merge React elements when __NATIVE__ is true', () => {
      const nativeGlobal = globalThis as { __NATIVE__?: boolean };
      const priorNative = nativeGlobal.__NATIVE__;
      nativeGlobal.__NATIVE__ = true;
      try {
        const outerNode = <div id="outer" />;
        const innerNode = <span id="inner" />;
        let received: DefaultTheme | undefined;
        const Reader = () => {
          received = useTheme();
          return null;
        };
        render(
          <ThemeProvider theme={{ node: outerNode }}>
            <ThemeProvider theme={{ node: innerNode }}>
              <Reader />
            </ThemeProvider>
          </ThemeProvider>
        );
        expect(received?.node).toBe(innerNode);
      } finally {
        nativeGlobal.__NATIVE__ = priorNative;
      }
    });

    it('handles cyclic theme objects without throwing when __NATIVE__ is true', () => {
      const nativeGlobal = globalThis as { __NATIVE__?: boolean };
      const priorNative = nativeGlobal.__NATIVE__;
      nativeGlobal.__NATIVE__ = true;
      try {
        const outer: Record<string, unknown> = { a: 1 };
        outer.self = outer;
        const inner: Record<string, unknown> = { b: 2 };
        inner.self = inner;
        let received: DefaultTheme | undefined;
        const Reader = () => {
          received = useTheme();
          return null;
        };
        render(
          <ThemeProvider theme={outer}>
            <ThemeProvider theme={inner}>
              <Reader />
            </ThemeProvider>
          </ThemeProvider>
        );
        expect(received?.a).toBe(1);
        expect(received?.b).toBe(2);
      } finally {
        nativeGlobal.__NATIVE__ = priorNative;
      }
    });

    it('preserves outer keys when an inner theme shares a plain object across sibling keys', () => {
      const nativeGlobal = globalThis as { __NATIVE__?: boolean };
      const priorNative = nativeGlobal.__NATIVE__;
      nativeGlobal.__NATIVE__ = true;
      try {
        const shared = { accent: 'blue' };
        const outer = {
          primary: { base: 'white', accent: 'red' },
          secondary: { base: 'black', accent: 'green' },
        };
        const inner = { primary: shared, secondary: shared };
        let received: DefaultTheme | undefined;
        const Reader = () => {
          received = useTheme();
          return null;
        };
        render(
          <ThemeProvider theme={outer}>
            <ThemeProvider theme={inner}>
              <Reader />
            </ThemeProvider>
          </ThemeProvider>
        );
        expect(received).toEqual({
          primary: { base: 'white', accent: 'blue' },
          secondary: { base: 'black', accent: 'blue' },
        });
      } finally {
        nativeGlobal.__NATIVE__ = priorNative;
      }
    });
  });
});
