import React from 'react';
import { renderToString } from 'react-dom/server';
import { act, render } from '@testing-library/react';
import keyframes from '../../constructors/keyframes';
import { resetStyled, getCSS } from '../../test/utils';
import StyleSheet from '../../sheet/Sheet';
import createCompiler, { mainCompiler } from '../../utils/compiler';
import ServerStyleSheet from '../ServerStyleSheet';
import { StyleSheetManager, useStyleSheetContext } from '../StyleSheetManager';

let styled: ReturnType<typeof resetStyled>;

describe('buffered style injection (useInsertionEffect)', () => {
  beforeEach(() => {
    styled = resetStyled();
  });

  it('still produces the class name on the render path', () => {
    const Box = styled.div`
      color: red;
    `;
    const { container } = render(<Box />);
    const el = container.firstChild as HTMLElement;
    expect(el.className).toMatch(/sc-/);
    expect(el.className.split(' ').length).toBeGreaterThanOrEqual(2);
  });

  it('applies the emitted CSS after the insertion effect commits', () => {
    const Box = styled.div`
      color: rgb(1, 2, 3);
    `;
    render(<Box />);
    expect(getCSS(document)).toContain('rgb(1, 2, 3)');
  });

  it('applies styles for blocking updates without startTransition', () => {
    // Concurrent features off: a plain setState commit must still inject
    // before paint via useInsertionEffect.
    const Box = styled.div<{ $c: string }>`
      color: ${p => p.$c};
    `;
    const { rerender } = render(<Box $c="rgb(2, 2, 2)" />);
    expect(getCSS(document)).toContain('rgb(2, 2, 2)');
    rerender(<Box $c="rgb(3, 3, 3)" />);
    expect(getCSS(document)).toContain('rgb(3, 3, 3)');
  });

  it('ServerStyleSheet SSR still flushes synchronously (no insertion effects)', () => {
    // renderToString never runs useInsertionEffect; styles must land during
    // render when styleSheet.server is set.
    const sheet = new ServerStyleSheet();
    const Box = styled.div`
      color: rgb(12, 12, 12);
    `;
    try {
      renderToString(sheet.collectStyles(<Box />));
      expect(sheet.getStyleTags()).toContain('rgb(12, 12, 12)');
    } finally {
      sheet.seal();
    }
  });

  it('injects via an insertion effect, not synchronously during render', () => {
    // Probe inside the render body, after the styled component has rendered:
    // if the rule is already in the CSSOM at that point, the flush was
    // synchronous; the buffered path must still have an empty sheet here.
    let duringRenderCss = '';
    const Probe = () => {
      duringRenderCss = getCSS(document) || '';
      return null;
    };

    const Box = styled.div`
      color: rgb(9, 9, 9);
    `;

    render(
      <React.Fragment>
        <Box />
        <Probe />
      </React.Fragment>
    );

    expect(duringRenderCss).not.toContain('rgb(9, 9, 9)');
    expect(getCSS(document)).toContain('rgb(9, 9, 9)');
  });

  it('does not inject for a render that is discarded before commit', () => {
    class Boundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? null : this.props.children;
      }
    }

    const Box = styled.div`
      color: rgb(11, 11, 11);
    `;
    const Thrower = () => {
      throw new Error('boom');
    };
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(
        <Boundary>
          <Box />
          <Thrower />
        </Boundary>
      );
      expect(getCSS(document)).not.toContain('rgb(11, 11, 11)');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('injects keyframes before the component rule that references them', () => {
    const pulse = keyframes`
      from { opacity: 0; }
      to { opacity: 1; }
    `;
    const Box = styled.div`
      animation: ${pulse} 2s linear infinite;
      color: blue;
    `;
    render(<Box />);

    const css = getCSS(document);
    expect(css).toContain('@keyframes');
    expect(css).toContain('animation:');
    expect(css.indexOf('@keyframes')).toBeLessThan(css.indexOf('animation:'));
  });

  it('dedupes same-class siblings within one commit', () => {
    // All instances generate before any effect runs. Provisional name claims
    // make only the first compile; inject-time hasNameForId still guards
    // against duplicate CSSOM writes.
    const insertRuleSpy = jest.spyOn(CSSStyleSheet.prototype, 'insertRule');

    try {
      const Box = styled.div`
        color: rgb(4, 4, 4);
      `;
      render(
        <React.Fragment>
          <Box />
          <Box />
          <Box />
        </React.Fragment>
      );

      const forOurRule = insertRuleSpy.mock.calls.filter(([rule]) =>
        String(rule).includes('rgb(4, 4, 4)')
      );
      expect(forOurRule).toHaveLength(1);
    } finally {
      insertRuleSpy.mockRestore();
    }
  });

  it('compiles a shared class only once among same-class siblings via tupleCache', () => {
    const Box = styled.div`
      color: rgb(6, 6, 6);
    `;
    const DynBox = styled.div<{ $c: string }>`
      @media screen {
        color: ${p => p.$c};
      }
    `;
    const emitSpy = jest.spyOn(mainCompiler, 'emit');
    try {
      render(
        <React.Fragment>
          <Box />
          <Box />
          <Box />
          <DynBox $c="rgb(6, 6, 6)" />
          <DynBox $c="rgb(6, 6, 6)" />
          <DynBox $c="rgb(6, 6, 6)" />
        </React.Fragment>
      );
      expect(emitSpy).toHaveBeenCalledTimes(2);
    } finally {
      emitSpy.mockRestore();
    }
  });

  it('still writes once when every same-class sibling schedules an insertion effect', () => {
    // Followers carry the winner's rules so a discarded claimer cannot leave
    // a committed sibling with an empty payload. Sheet registration still
    // dedupes the CSSOM write.
    const insertRuleSpy = jest.spyOn(CSSStyleSheet.prototype, 'insertRule');
    try {
      const Box = styled.div`
        color: rgb(7, 7, 7);
      `;
      render(
        <React.Fragment>
          <Box />
          <Box />
          <Box />
        </React.Fragment>
      );
      const forOurRule = insertRuleSpy.mock.calls.filter(([rule]) =>
        String(rule).includes('rgb(7, 7, 7)')
      );
      expect(forOurRule).toHaveLength(1);
      expect(getCSS(document)).toContain('rgb(7, 7, 7)');
    } finally {
      insertRuleSpy.mockRestore();
    }
  });

  it('injects when the claimer is discarded and a same-class sibling commits', () => {
    class Boundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? null : this.props.children;
      }
    }

    const Box = styled.div`
      color: rgb(8, 8, 8);
    `;
    const Thrower = () => {
      throw new Error('boom');
    };
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(
        <React.Fragment>
          <Boundary>
            <Box />
            <Thrower />
          </Boundary>
          <Box />
        </React.Fragment>
      );
      expect(getCSS(document)).toContain('rgb(8, 8, 8)');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('injects after a discarded concurrent attempt whose className was already claimed', async () => {
    // A transition update that suspends mid-tree claims the new class name on
    // the sheet but never runs its insertion effect, so the rules go unwritten.
    // The retry re-generates, detects the claimed-but-unwritten name, and writes
    // the rules that attempt never committed.
    let resolve: (() => void) | undefined;
    const promise = new Promise<void>(r => {
      resolve = r;
    });
    let shouldSuspend = false;

    const Box = styled.div<{ $c: string }>`
      color: ${p => p.$c};
    `;

    function Suspender() {
      if (shouldSuspend) throw promise;
      return null;
    }

    function App({ color }: { color: string }) {
      return (
        <React.Suspense fallback={null}>
          <Box $c={color} />
          <Suspender />
        </React.Suspense>
      );
    }

    const { rerender } = render(<App color="rgb(1, 1, 1)" />);
    expect(getCSS(document)).toContain('rgb(1, 1, 1)');

    shouldSuspend = true;
    React.startTransition(() => {
      rerender(<App color="rgb(14, 14, 14)" />);
    });

    // Discarded attempt generated the new class; sheet must not have it yet.
    expect(getCSS(document)).not.toContain('rgb(14, 14, 14)');

    shouldSuspend = false;
    await act(async () => {
      resolve!();
    });

    expect(getCSS(document)).toContain('rgb(14, 14, 14)');
  });

  it('dedupes a later commit whose class was already written', () => {
    const insertRuleSpy = jest.spyOn(CSSStyleSheet.prototype, 'insertRule');

    try {
      const Box = styled.div<{ $n?: number }>`
        color: rgb(5, 5, ${props => props.$n ?? 5});
      `;
      const { rerender } = render(<Box $n={5} />);
      rerender(<Box $n={5} />);

      const forOurRule = insertRuleSpy.mock.calls.filter(([rule]) =>
        String(rule).includes('rgb(5, 5, 5)')
      );
      expect(forOurRule).toHaveLength(1);
    } finally {
      insertRuleSpy.mockRestore();
    }
  });

  it('writes base rules when a discarded claimer held the base of an inheritance chain', () => {
    // Base wins the claim inside a throwing boundary; the extension outside
    // commits. inject walks every level, so the extension's insertion effect
    // writes the base rules it carried as a follower.
    class Boundary extends React.Component<{ children: React.ReactNode }, { failed: boolean }> {
      state = { failed: false };
      static getDerivedStateFromError() {
        return { failed: true };
      }
      render() {
        return this.state.failed ? null : this.props.children;
      }
    }

    const Base = styled.div`
      color: rgb(20, 20, 20);
    `;
    const Extended = styled(Base)`
      font-weight: 700;
    `;
    const Thrower = () => {
      throw new Error('boom');
    };
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      render(
        <React.Fragment>
          <Boundary>
            <Base />
            <Thrower />
          </Boundary>
          <Extended />
        </React.Fragment>
      );
      const css = getCSS(document);
      expect(css).toContain('rgb(20, 20, 20)');
      expect(css).toMatch(/font-weight:\s*700/);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('jsdom renderToString without ServerStyleSheet writes no CSS and warns', () => {
    // jsdom makes IS_BROWSER true, so the default sheet has server=false and
    // the buffered path schedules useInsertionEffect. renderToString never
    // runs those effects, so styles are silent without collectStyles.
    const { resetWarnOnce } = require('../../utils/warnOnce');
    resetWarnOnce();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const Box = styled.div`
        color: rgb(21, 21, 21);
      `;
      renderToString(<Box />);
      expect(getCSS(document)).not.toContain('rgb(21, 21, 21)');
      expect(warnSpy.mock.calls.some(args => String(args[0]).includes('ServerStyleSheet'))).toBe(
        true
      );
    } finally {
      warnSpy.mockRestore();
      resetWarnOnce();
    }
  });

  it('hydrating server-rendered styles does not warn about ServerStyleSheet', () => {
    const { resetWarnOnce } = require('../../utils/warnOnce');
    resetWarnOnce();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const Box = styled.div`
        color: rgb(23, 23, 23);
      `;
      const serverSheet = new ServerStyleSheet();
      const html = renderToString(serverSheet.collectStyles(<Box />));
      const tags = serverSheet.getStyleTags();
      serverSheet.seal();

      const container = document.createElement('div');
      document.body.appendChild(container);
      container.innerHTML = html;
      document.head.insertAdjacentHTML('beforeend', tags);

      render(<Box />, { container, hydrate: true });

      expect(warnSpy.mock.calls.map(args => args[0])).toEqual([]);
    } finally {
      warnSpy.mockRestore();
      resetWarnOnce();
    }
  });

  it('createRoot mount does not warn about ServerStyleSheet', () => {
    const { resetWarnOnce } = require('../../utils/warnOnce');
    resetWarnOnce();
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const Box = styled.div`
        color: rgb(22, 22, 22);
      `;
      render(<Box />);
      expect(getCSS(document)).toContain('rgb(22, 22, 22)');
      expect(warnSpy.mock.calls.some(args => String(args[0]).includes('ServerStyleSheet'))).toBe(
        false
      );
    } finally {
      warnSpy.mockRestore();
      resetWarnOnce();
    }
  });

  it('returns the cached GeneratedStyle by reference for warm static chains across sheets and re-injects after resets', () => {
    const Base = styled.div`
      display: flex;
    `;
    const Box = styled(Base)`
      color: rgb(31, 32, 33);
    `;
    const sheet = new StyleSheet({ isServer: true });
    const first = Box.webStyle.generate({ theme: {} }, sheet, mainCompiler);
    Box.webStyle.inject(sheet, first);
    const second = Box.webStyle.generate({ theme: {} }, sheet, mainCompiler);
    expect(second).toBe(first);

    // clearRules() clears both tag and names; cached GeneratedStyle still carries compiled rules for re-injection
    sheet.clearRules(Box.webStyle.componentId);
    const afterClearRules = Box.webStyle.generate({ theme: {} }, sheet, mainCompiler);
    expect(afterClearRules).toBe(first);
    Box.webStyle.inject(sheet, afterClearRules);
    expect(sheet.toString()).toContain('rgb(31, 32, 33)');

    // Replacing sheet.names (jest-styled-components pattern) -> cached result still re-injects
    sheet.clearTag();
    sheet.names = new Map();
    const afterNamesReset = Box.webStyle.generate({ theme: {} }, sheet, mainCompiler);
    expect(afterNamesReset).toBe(first);
    Box.webStyle.inject(sheet, afterNamesReset);
    expect(sheet.toString()).toContain('rgb(31, 32, 33)');
    expect(afterNamesReset.levels[1].rules).toEqual([
      `.${afterNamesReset.levels[1].name}{color:rgb(31, 32, 33);}`,
    ]);

    // Fresh SSR sheet with same compiler reuses staticResult directly
    const freshSheet = new StyleSheet({ isServer: true });
    const onFreshSheet = Box.webStyle.generate({ theme: {} }, freshSheet, mainCompiler);
    expect(onFreshSheet).toBe(first);
    Box.webStyle.inject(freshSheet, onFreshSheet);
    expect(freshSheet.toString()).toContain('rgb(31, 32, 33)');

    // Different compiler -> invalidates cached result
    const nsCompiler = createCompiler({ options: { namespace: '#app' } });
    const withNs = Box.webStyle.generate({ theme: {} }, sheet, nsCompiler);
    expect(withNs).not.toBe(first);
    expect(withNs.className).not.toBe(first.className);
  });

  it('emits AUTO_PROPS, self-reference combinators, and namespaces through compiler.emit', () => {
    const ContainerBox = styled.div<{ $t: string }>`
      container-type: ${p => p.$t};
    `;
    const SelfRefBox = styled.div<{ $c: string }>`
      & + & {
        color: ${p => p.$c};
      }
    `;
    const sheet = new StyleSheet({ isServer: true });
    const containerGen = ContainerBox.webStyle.generate(
      { $t: 'inline-size', theme: {} },
      sheet,
      mainCompiler
    );
    expect(containerGen.levels[0].rules[0]).toContain(
      `container-name:${ContainerBox.webStyle.ids};`
    );

    const selfRefGen = SelfRefBox.webStyle.generate({ $c: 'red', theme: {} }, sheet, mainCompiler);
    expect(selfRefGen.levels[0].rules).toEqual([
      `.${SelfRefBox.webStyle.componentId} + .${SelfRefBox.webStyle.componentId}{color:red;}`,
    ]);

    const Simple = styled.div<{ $c: string }>`
      color: ${p => p.$c};
    `;
    const nsCompiler = createCompiler({ options: { namespace: '#root' } });
    const nsGen = Simple.webStyle.generate({ $c: 'green', theme: {} }, sheet, nsCompiler);
    expect(nsGen.levels[0].rules).toEqual([`#root .${nsGen.className}{color:green;}`]);
  });

  it('reuses compiled rules across fresh ServerStyleSheets via tupleCache', () => {
    const Box = styled.div<{ $c: string }>`
      @media screen {
        color: ${p => p.$c};
      }
    `;
    const emitSpy = jest.spyOn(mainCompiler, 'emit');
    try {
      const sheet1 = new ServerStyleSheet();
      const sheet2 = new ServerStyleSheet();
      try {
        renderToString(sheet1.collectStyles(<Box $c="navy" />));
        renderToString(sheet2.collectStyles(<Box $c="navy" />));
        expect(sheet1.getStyleTags()).toMatch(/color:\s*navy/);
        expect(sheet2.getStyleTags()).toMatch(/color:\s*navy/);
        expect(emitSpy).toHaveBeenCalledTimes(1);
      } finally {
        sheet1.seal();
        sheet2.seal();
      }
    } finally {
      emitSpy.mockRestore();
    }
  });

  it('reuses one Compiler across repeated StyleSheetManagers with identical namespace and plugins', () => {
    const compilers: unknown[] = [];
    const Probe = () => {
      compilers.push(useStyleSheetContext().compiler);
      return null;
    };

    const sheet1 = new ServerStyleSheet();
    const sheet2 = new ServerStyleSheet();
    try {
      renderToString(
        sheet1.collectStyles(
          <StyleSheetManager namespace="#app">
            <Probe />
          </StyleSheetManager>
        )
      );
      renderToString(
        sheet2.collectStyles(
          <StyleSheetManager namespace="#app">
            <Probe />
          </StyleSheetManager>
        )
      );
    } finally {
      sheet1.seal();
      sheet2.seal();
    }

    expect(compilers).toHaveLength(2);
    expect(compilers[1]).toBe(compilers[0]);
  });

  it('hits tupleCache when a static component alternates across two compilers', () => {
    const Box = styled.div`
      color: rgb(31, 32, 33);
    `;
    const sheet = new StyleSheet({ isServer: true });
    const nsCompiler = createCompiler({ options: { namespace: '#app' } });
    const mainEmitSpy = jest.spyOn(mainCompiler, 'emit');
    const nsEmitSpy = jest.spyOn(nsCompiler, 'emit');

    try {
      for (let i = 0; i < 4; i++) {
        Box.webStyle.generate({ theme: {} }, sheet, mainCompiler);
        Box.webStyle.generate({ theme: {} }, sheet, nsCompiler);
      }

      expect(nsEmitSpy).toHaveBeenCalledTimes(1);
      expect(mainEmitSpy).toHaveBeenCalledTimes(2);
    } finally {
      mainEmitSpy.mockRestore();
      nsEmitSpy.mockRestore();
    }
  });
});
