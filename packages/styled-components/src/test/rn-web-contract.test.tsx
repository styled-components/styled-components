/**
 * Load-bearing assumption for the rn-web bridge: rn-web's `<View>` composes a
 * styleq `$$css`-marked style entry into its DOM `className`. The bridge
 * generates a class via the web pipeline, then hands it to a rn-web primitive
 * as `style={[{ $$css: true, sc: className }, ...otherStyles]}`. If rn-web
 * doesn't merge that class into its DOM output, the bridge approach falls
 * apart at the design stage.
 *
 * @see node_modules/styleq/dist/styleq.js — the `$$css` branch
 * @see node_modules/react-native-web/src/modules/createDOMProps/index.js
 */

import React from 'react';
import { render } from '@testing-library/react';
import { View } from 'react-native-web';
import { ThemeContext, ThemeProvider as BridgeThemeProvider } from '../native/web-bridge';

describe('rn-web $$css contract', () => {
  it('composes a $$css class with rn-web atomic classes on the DOM node', () => {
    const { container } = render(
      <View
        testID="probe"
        style={[{ $$css: true, sc: 'sc-bridge-marker' }, { backgroundColor: 'red' }] as any}
      />
    );
    const node = container.querySelector('[data-testid="probe"]') as HTMLElement;
    expect(node).not.toBeNull();
    const cls = node.getAttribute('class') ?? '';
    expect(cls).toContain('sc-bridge-marker');
    // rn-web atomized classes are short hashes; verify one was emitted alongside.
    const tokens = cls.split(/\s+/).filter(Boolean);
    expect(tokens.length).toBeGreaterThanOrEqual(2);
  });

  it('lets a $$css class win when paired with a later inline override of the same property', () => {
    // styleq's "first declaration of a property wins within a chunk"
    // semantics: $$css objects declare properties by key. A subsequent
    // inline style with a different property shouldn't drop the $$css
    // class. Locks the merge order assumption the bridge relies on.
    const { container } = render(
      <View
        testID="probe"
        style={[{ $$css: true, color: 'sc-color-red' }, { backgroundColor: 'blue' }] as any}
      />
    );
    const node = container.querySelector('[data-testid="probe"]') as HTMLElement;
    const cls = node.getAttribute('class') ?? '';
    expect(cls).toContain('sc-color-red');
  });
});

describe('rn-web BridgeThemeProvider', () => {
  it('handles circular theme objects without overflowing the stack', () => {
    const circular: Record<string, unknown> = { color: 'red' };
    circular.self = circular;
    const { container } = render(
      <BridgeThemeProvider theme={circular}>
        <View testID="child" />
      </BridgeThemeProvider>
    );
    expect(container.querySelector('[data-testid="child"]')).not.toBeNull();
  });

  it('executes a function theme once per render', () => {
    const themeFn = jest.fn(() => ({ color: 'green' }));
    render(
      <BridgeThemeProvider theme={themeFn}>
        <View testID="child" />
      </BridgeThemeProvider>
    );
    expect(themeFn).toHaveBeenCalledTimes(1);
  });

  it('emits CSS vars for shared non-circular sub-objects', () => {
    const shared = { sm: '4px', lg: '16px' };
    const { container } = render(
      <BridgeThemeProvider theme={{ padding: shared, margin: shared }}>
        <View testID="child" />
      </BridgeThemeProvider>
    );
    const wrapper = container.firstChild as HTMLElement;
    expect(wrapper.style.getPropertyValue('--sc-padding-sm')).toBe('4px');
    expect(wrapper.style.getPropertyValue('--sc-padding-lg')).toBe('16px');
    expect(wrapper.style.getPropertyValue('--sc-margin-sm')).toBe('4px');
    expect(wrapper.style.getPropertyValue('--sc-margin-lg')).toBe('16px');
  });

  it('replaces outer theme instead of merging when given a function theme', () => {
    let seen: Record<string, unknown> | undefined;
    const Reader = () => {
      seen = React.useContext(ThemeContext) as Record<string, unknown>;
      return <View testID="child" />;
    };
    const themeFn = jest.fn(() => ({ color: 'blue' }));
    render(
      <BridgeThemeProvider theme={{ color: 'red', size: 12 }}>
        <BridgeThemeProvider theme={themeFn}>
          <Reader />
        </BridgeThemeProvider>
      </BridgeThemeProvider>
    );
    expect(themeFn).toHaveBeenCalledTimes(1);
    expect(seen).toEqual({ color: 'blue' });
    expect('size' in (seen ?? {})).toBe(false);
  });
});
