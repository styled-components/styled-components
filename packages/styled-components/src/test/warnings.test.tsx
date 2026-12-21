import React from 'react';
import { render } from '@testing-library/react';
import { LIMIT } from '../utils/createWarnTooManyClasses';
import { resetStyled } from './utils';

describe('dynamic creation warnings', () => {
  let warn: ReturnType<typeof jest.spyOn>;
  let styled: ReturnType<typeof resetStyled>;

  beforeEach(() => {
    warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    styled = resetStyled();
  });

  afterEach(() => {
    warn.mockReset();
  });

  it('should warn when a component was created dynamically', () => {
    const Outer = () => {
      const Inner = styled.div`
        color: palevioletred;
      `;

      return <Inner />;
    };

    render(<Outer />);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/has been created dynamically/i);
  });

  it('should warn only once for a given ID', () => {
    const Outer = () => {
      const Inner = styled.div.withConfig({
        displayName: 'Inner',
        componentId: 'Inner',
      })`
        color: palevioletred;
      `;

      return <Inner />;
    };

    render(<Outer />);
    render(<Outer />);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('warns without corrupting hooks when created inside useMemo and re-rendered', () => {
    const Outer = ({ label }: { label: string }) => {
      const Inner = React.useMemo(
        () => styled.div.withConfig({ componentId: 'MemoInner', displayName: 'MemoInner' })`
          color: palevioletred;
        `,
        []
      );

      return <Inner>{label}</Inner>;
    };

    const { container, rerender } = render(<Outer label="first" />);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/has been created dynamically/i);
    expect(container.textContent).toBe('first');

    expect(() => rerender(<Outer label="second" />)).not.toThrow();
    expect(container.textContent).toBe('second');
  });

  it('warns without corrupting hooks when created conditionally during render and toggled off', () => {
    const Outer = ({ dynamic }: { dynamic: boolean }) => {
      const [label] = React.useState('static');
      if (dynamic) {
        const Dynamic = styled.div.withConfig({
          componentId: 'ConditionalInner',
          displayName: 'ConditionalInner',
        })`
          color: palevioletred;
        `;

        return <Dynamic>dynamic</Dynamic>;
      }

      return <div>{label}</div>;
    };

    const { container, rerender } = render(<Outer dynamic={true} />);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toMatch(/has been created dynamically/i);
    expect(container.textContent).toBe('dynamic');

    expect(() => rerender(<Outer dynamic={false} />)).not.toThrow();
    expect(container.textContent).toBe('static');
  });

  it('skips warning and probe when an idle dispatcher shares one minified throw handler across hooks', () => {
    const internals = (
      React as {
        __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
      }
    ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const savedH = internals?.H;

    try {
      const minifiedThrow = jest.fn(() => {
        throw new Error('Invalid hook call.');
      });
      if (internals && 'H' in internals) {
        internals.H = { useEffect: minifiedThrow, useState: minifiedThrow };
      }

      const Box = styled.div.withConfig({
        componentId: 'MinifiedIdle',
        displayName: 'MinifiedIdle',
      })`
        color: palevioletred;
      `;

      expect(Box).toBeDefined();
      expect(minifiedThrow).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(0);
    } finally {
      if (internals && 'H' in internals) internals.H = savedH;
    }
  });

  it('should not warn in any other case', () => {
    const Inner = styled.div`
      color: palevioletred;
    `;

    const Outer = () => <Inner />;
    render(<Outer />);

    expect(warn).toHaveBeenCalledTimes(0);
  });

  it('does not touch console.error when creating a component outside render', () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(console, 'error');
    const internals = (
      React as {
        __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
      }
    ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
    const savedH = internals?.H;
    let current = console.error;
    let writes = 0;

    Object.defineProperty(console, 'error', {
      configurable: true,
      enumerable: true,
      get: () => current,
      set: next => {
        writes += 1;
        current = next;
      },
    });

    try {
      // Between renders (ContextOnlyDispatcher in React 19).
      const BetweenRenders = styled.div`
        color: palevioletred;
      `;

      // Startup state (null dispatcher before the first render).
      if (internals && 'H' in internals) internals.H = null;
      const AtStartup = styled.div`
        color: papayawhip;
      `;

      expect(writes).toBe(0);
      expect(warn).toHaveBeenCalledTimes(0);

      const Outer = () => (
        <>
          <BetweenRenders />
          <AtStartup />
        </>
      );
      render(<Outer />);
      expect(warn).toHaveBeenCalledTimes(0);
    } finally {
      if (internals && 'H' in internals) internals.H = savedH;
      if (originalDescriptor) Object.defineProperty(console, 'error', originalDescriptor);
    }
  });

  it('should not warn in RSC environment even when called in what would be a render context', () => {
    jest.resetModules();

    const originalCreateContext = React.createContext;

    try {
      // @ts-expect-error mocking for RSC test
      delete React.createContext;

      const { checkDynamicCreation } = require('../utils/checkDynamicCreation');

      checkDynamicCreation('TestComponent', 'test-id');

      expect(warn).not.toHaveBeenCalled();
    } finally {
      React.createContext = originalCreateContext;
    }
  });

  describe('RSC mode', () => {
    it('does not warn when a styled component is created inside a render function', () => {
      jest.resetModules();

      jest.doMock('../utils/isRsc', () => ({ IS_RSC: true }));

      jest.isolateModules(() => {
        const ReactDOMServer = require('react-dom/server');
        const styledFn = require('../constructors/styled');
        const { mainSheet } = require('../models/StyleSheetManager');
        const { resetGroupIds } = require('../sheet/GroupIDAllocator');

        resetGroupIds();
        mainSheet.names = new Map();
        mainSheet.clearTag();

        function App() {
          const DynamicBox = styledFn.div`
            color: red;
          `;

          return React.createElement(DynamicBox);
        }

        ReactDOMServer.renderToString(React.createElement(App));

        expect(warn).not.toHaveBeenCalled();
      });
    });
  });
});

describe('too many classes warnings', () => {
  let styled: ReturnType<typeof resetStyled>;

  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    styled = resetStyled();
  });

  it('should warn once', () => {
    const Comp = styled.div<{ size: number }>`
      width: ${props => props.size};
    `;

    for (let i = 0; i < LIMIT + 1; i++) {
      render(<Comp size={i} />);
    }

    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it(`should warn if number of classes is ${LIMIT}`, () => {
    const Comp = styled.div<{ size: number }>`
      width: ${props => props.size};
    `;

    for (let i = 0; i < LIMIT; i++) {
      render(<Comp size={i} />);
    }

    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it(`should not warn if number of classes is below ${LIMIT}`, () => {
    const Comp = styled.div<{ size: number }>`
      width: ${props => props.size};
    `;

    for (let i = 0; i < LIMIT - 1; i++) {
      render(<Comp size={i} />);
    }

    expect(console.warn).toHaveBeenCalledTimes(0);
  });
});
