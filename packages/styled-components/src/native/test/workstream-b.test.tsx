import React from 'react';
import { Appearance, Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';
import TestRenderer from 'react-test-renderer';
import styled, { useNativeStyleContext } from '..';
import { resetNativeStyleCache } from '../../models/compileNative';
import { resetKeyboardInsetsForTest } from '../keyboardInsets';
import { resetCustomMediaForTest, resetResponsiveCache } from '../responsive';
import { resetWarningsForTest } from '../transform/dev';

function flatOf(
  El: React.ComponentType<any>,
  props: object = {},
  hostType: React.ComponentType<any> = View
): Record<string, any> {
  const tree = TestRenderer.create(React.createElement(El, props));
  const nodes = tree.root.findAllByType(hostType);
  return StyleSheet.flatten(nodes[nodes.length - 1].props.style) ?? {};
}

describe('Workstream B: Cascade, Scoped Color-Scheme, Inheritance, CSS-Wide Keywords & Wave 1 Glue', () => {
  let warnSpy: jest.SpyInstance;
  let schemeSpy: jest.SpyInstance;
  let kbListeners: Record<string, Array<(event?: any) => void>>;
  let kbAddSpy: jest.SpyInstance;

  beforeEach(() => {
    resetResponsiveCache();
    resetNativeStyleCache();
    resetCustomMediaForTest();
    resetKeyboardInsetsForTest();
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    schemeSpy = jest.spyOn(Appearance, 'getColorScheme').mockReturnValue('light');
    kbListeners = {};
    kbAddSpy = jest.spyOn(Keyboard, 'addListener').mockImplementation((name, cb) => {
      (kbListeners[name] ??= []).push(cb);
      return {
        remove: () => {
          const list = kbListeners[name];
          if (!list) return;
          const idx = list.indexOf(cb);
          if (idx !== -1) list.splice(idx, 1);
        },
      } as any;
    });
  });

  afterEach(() => {
    warnSpy.mockRestore();
    schemeSpy.mockRestore();
    kbAddSpy.mockRestore();
  });

  describe('1. Scoped color-scheme (CSS Color Adjust 1 §2.2)', () => {
    it('overrides OS light scheme with color-scheme: dark for self and subtree light-dark()', () => {
      schemeSpy.mockReturnValue('light');
      const DarkZone = styled(View)`
        color-scheme: dark;
        background-color: light-dark(#ffffff, #111111);
      `;
      const Child = styled(View)`
        background-color: light-dark(#eeeeee, #222222);
      `;
      const tree = TestRenderer.create(
        <DarkZone>
          <Child />
        </DarkZone>
      );
      const views = tree.root.findAllByType(View);
      expect(StyleSheet.flatten(views[0].props.style).backgroundColor).toBe('#111111');
      expect(StyleSheet.flatten(views[0].props.style).colorScheme).toBeUndefined();
      expect(StyleSheet.flatten(views[1].props.style).backgroundColor).toBe('#222222');
    });

    it('overrides OS dark scheme with color-scheme: light in a subtree', () => {
      schemeSpy.mockReturnValue('dark');
      const LightCard = styled(View)`
        color-scheme: light;
        background-color: light-dark(#fafafa, #0a0a0a);
      `;
      expect(flatOf(LightCard).backgroundColor).toBe('#fafafa');
    });

    it('resets back to OS scheme on color-scheme: light dark and color-scheme: normal', () => {
      schemeSpy.mockReturnValue('dark');
      const LightParent = styled(View)`
        color-scheme: light;
      `;
      const DualChild = styled(View)`
        color-scheme: light dark;
        background-color: light-dark(#ffffff, #121212);
      `;
      const NormalChild = styled(View)`
        color-scheme: normal;
        background-color: light-dark(#ffffff, #343434);
      `;
      const tree = TestRenderer.create(
        <LightParent>
          <DualChild />
          <NormalChild />
        </LightParent>
      );
      const views = tree.root.findAllByType(View);
      expect(StyleSheet.flatten(views[1].props.style).backgroundColor).toBe('#121212');
      expect(StyleSheet.flatten(views[2].props.style).backgroundColor).toBe('#343434');
    });

    it('publishes colorScheme on NativeStyleContext', () => {
      let seen: 'light' | 'dark' | null | undefined;
      function Probe() {
        seen = useNativeStyleContext().cascade.colorScheme;
        return null;
      }
      const Dark = styled(View)`
        color-scheme: dark;
      `;
      TestRenderer.create(
        <Dark>
          <Probe />
        </Dark>
      );
      expect(seen).toBe('dark');
    });
  });

  describe('2. currentColor cascade (CSS Color 4 §6.4)', () => {
    it('resolves border-color and background-color from own color', () => {
      const Box = styled(View)`
        color: #ff0000;
        border-color: currentColor;
        background-color: currentcolor;
      `;
      const style = flatOf(Box);
      expect(style.borderColor).toBe('#ff0000');
      expect(style.backgroundColor).toBe('#ff0000');
    });

    it('resolves currentColor from parent cascaded color when self does not set color', () => {
      const Parent = styled(View)`
        color: #00aa00;
      `;
      const Child = styled(View)`
        border-color: currentColor;
      `;
      const tree = TestRenderer.create(
        <Parent>
          <Child />
        </Parent>
      );
      const views = tree.root.findAllByType(View);
      expect(StyleSheet.flatten(views[1].props.style).borderColor).toBe('#00aa00');
    });

    it('falls back to platform default (#000000 in light, #ffffff in dark) when no color is cascaded', () => {
      const Box = styled(View)`
        border-color: currentColor;
      `;
      schemeSpy.mockReturnValue('light');
      expect(flatOf(Box).borderColor).toBe('#000000');

      resetResponsiveCache();
      schemeSpy.mockReturnValue('dark');
      expect(flatOf(Box).borderColor).toBe('#ffffff');
    });

    it('resolves currentColor inside box-shadow, color-mix(), and relative color syntax', () => {
      const Box = styled(View)`
        color: #ff0000;
        box-shadow: 0 2px 4px currentColor;
        background-color: color-mix(in srgb, currentColor 50%, #0000ff);
        border-color: oklch(from currentColor l c h);
      `;
      const style = flatOf(Box);
      expect(style.boxShadow).toBe('0 2px 4px #ff0000');
      expect(typeof style.backgroundColor).toBe('string');
      expect(style.backgroundColor).toMatch(/^#[0-9a-f]{6}$/i);
      expect(typeof style.borderColor).toBe('string');
      expect(style.borderColor).toMatch(/^#[0-9a-f]{6}$/i);
    });
  });

  describe('3. Inheritable text style cascade (View -> Text / TextInput)', () => {
    it('propagates inheritable text styles from View to Text and strips RN-invalid text keys from View', () => {
      const Card = styled(View)`
        font-family: Georgia;
        font-style: italic;
        font-weight: 600;
        letter-spacing: 1.5px;
        text-align: center;
        text-transform: uppercase;
        color: #112233;
        font-size: 18px;
        line-height: 26px;
      `;
      const Label = styled(Text)``;
      const tree = TestRenderer.create(
        <Card>
          <Label>Hello</Label>
        </Card>
      );
      const viewStyle = StyleSheet.flatten(tree.root.findByType(View).props.style) ?? {};
      const textStyle = StyleSheet.flatten(tree.root.findByType(Text).props.style) ?? {};

      expect(viewStyle.fontFamily).toBeUndefined();
      expect(viewStyle.fontStyle).toBeUndefined();
      expect(viewStyle.fontWeight).toBeUndefined();
      expect(viewStyle.letterSpacing).toBeUndefined();
      expect(viewStyle.textAlign).toBeUndefined();
      expect(viewStyle.textTransform).toBeUndefined();

      expect(textStyle.fontFamily).toBe('Georgia');
      expect(textStyle.fontStyle).toBe('italic');
      expect(textStyle.fontWeight).toBe(600);
      expect(textStyle.letterSpacing).toBe(1.5);
      expect(textStyle.textAlign).toBe('center');
      expect(textStyle.textTransform).toBe('uppercase');
      expect(textStyle.color).toBe('#112233');
      expect(textStyle.fontSize).toBe(18);
      expect(textStyle.lineHeight).toBe(26);
    });

    it('propagates inheritable text styles to TextInput while letting own declarations win', () => {
      const Wrapper = styled(View)`
        color: #334455;
        font-family: Inter;
        font-weight: bold;
      `;
      const Field = styled(TextInput)`
        font-weight: 400;
      `;
      const tree = TestRenderer.create(
        <Wrapper>
          <Field />
        </Wrapper>
      );
      const inputStyle = StyleSheet.flatten(tree.root.findByType(TextInput).props.style) ?? {};
      expect(inputStyle.color).toBe('#334455');
      expect(inputStyle.fontFamily).toBe('Inter');
      expect(inputStyle.fontWeight).toBe(400);
    });
  });

  describe('4. font-weight: bolder | lighter (CSS Fonts 4 §2.2.1)', () => {
    it.each([
      ['100', '400', '100'],
      ['300', '400', '100'],
      ['400', '700', '100'],
      ['500', '700', '100'],
      ['600', '900', '400'],
      ['700', '900', '400'],
      ['800', '900', '700'],
      ['900', '900', '700'],
    ])(
      'resolves from inherited %s -> bolder: %s, lighter: %s',
      (parentW, expBolder, expLighter) => {
        const Parent = styled(View)`
        font-weight: ${parentW};
      `;
        const Bolder = styled(Text)`
        font-weight: bolder;
      `;
        const Lighter = styled(Text)`
        font-weight: lighter;
      `;
        const tree = TestRenderer.create(
          <Parent>
            <Bolder>B</Bolder>
            <Lighter>L</Lighter>
          </Parent>
        );
        const texts = tree.root.findAllByType(Text);
        expect(StyleSheet.flatten(texts[0].props.style).fontWeight).toBe(expBolder);
        expect(StyleSheet.flatten(texts[1].props.style).fontWeight).toBe(expLighter);
      }
    );
  });

  describe('5. CSS-wide keywords (initial / inherit / unset) & all shorthand (CSS Cascade 5)', () => {
    it('resolves initial values for RN-expressible properties', () => {
      const Box = styled(View)`
        opacity: initial;
        flex-direction: initial;
        flex-wrap: initial;
        flex-grow: initial;
        flex-shrink: initial;
        flex-basis: initial;
        position: initial;
        background-color: initial;
        margin-top: initial;
        padding-left: initial;
        border-width: initial;
        border-radius: initial;
        overflow: initial;
        transform: initial;
        box-shadow: initial;
        filter: initial;
        mix-blend-mode: initial;
        isolation: initial;
        pointer-events: initial;
        z-index: initial;
      `;
      const tree = TestRenderer.create(<Box />);
      const view = tree.root.findByType(View);
      const style = StyleSheet.flatten(view.props.style) ?? {};
      expect(style.opacity).toBe(1);
      expect(style.flexDirection).toBe('row');
      expect(style.flexWrap).toBe('nowrap');
      expect(style.flexGrow).toBe(0);
      expect(style.flexShrink).toBe(1);
      expect(style.flexBasis).toBe('auto');
      expect(style.position).toBe('static');
      expect(style.backgroundColor).toBe('transparent');
      expect(style.marginTop).toBe(0);
      expect(style.paddingLeft).toBe(0);
      expect(style.borderWidth).toBe(0);
      expect(style.borderRadius).toBe(0);
      expect(style.overflow).toBe('visible');
      expect(style.transform).toBe('none');
      expect(style.boxShadow).toBe('none');
      expect(style.filter).toBe('none');
      expect(style.mixBlendMode).toBe('normal');
      expect(style.isolation).toBe('auto');
      expect(view.props.pointerEvents).toBe('auto');
      expect(style.zIndex).toBeUndefined();
    });

    it('resolves inherit for inherited properties from NativeStyleContext.cascade', () => {
      const Parent = styled(View)`
        color: #123456;
        font-weight: 700;
        text-transform: uppercase;
      `;
      const Child = styled(Text)`
        color: inherit;
        font-weight: inherit;
        text-transform: inherit;
      `;
      const tree = TestRenderer.create(
        <Parent>
          <Child>Hi</Child>
        </Parent>
      );
      const style = StyleSheet.flatten(tree.root.findByType(Text).props.style);
      expect(style.color).toBe('#123456');
      expect(style.fontWeight).toBe('700');
      expect(style.textTransform).toBe('uppercase');
    });

    it('warns and drops inherit on non-inherited properties', () => {
      const Box = styled(View)`
        padding-top: inherit;
      `;
      expect(flatOf(Box).paddingTop).toBeUndefined();
      expect(warnSpy).toHaveBeenCalled();
    });

    it('resolves unset to inherit for inherited properties and initial for non-inherited properties', () => {
      const Parent = styled(View)`
        color: #654321;
      `;
      const Child = styled(Text)`
        color: unset;
        opacity: unset;
        margin-top: unset;
      `;
      const tree = TestRenderer.create(
        <Parent>
          <Child>Hi</Child>
        </Parent>
      );
      const style = StyleSheet.flatten(tree.root.findByType(Text).props.style);
      expect(style.color).toBe('#654321');
      expect(style.opacity).toBe(1);
      expect(style.marginTop).toBe(0);
    });

    it('expands all: initial, all: unset, and all: inherit', () => {
      const InitBox = styled(View)`
        opacity: 0.2;
        flex-direction: column;
        all: initial;
      `;
      const initStyle = flatOf(InitBox);
      expect(initStyle.opacity).toBe(1);
      expect(initStyle.flexDirection).toBe('row');

      const Parent = styled(View)`
        color: #abcdef;
      `;
      const UnsetText = styled(Text)`
        opacity: 0.3;
        all: unset;
      `;
      const tree = TestRenderer.create(
        <Parent>
          <UnsetText>Hi</UnsetText>
        </Parent>
      );
      const unsetStyle = StyleSheet.flatten(tree.root.findByType(Text).props.style);
      expect(unsetStyle.opacity).toBe(1);
      expect(unsetStyle.color).toBe('#abcdef');
    });
  });

  describe('6. Conditional prop lifting (SPECIAL_CASE_PROPS)', () => {
    it('lifts numberOfLines from matched @media and &[attr] buckets onto Text host props', () => {
      const ClampText = styled(Text)<{ compact?: boolean }>`
        @media (min-width: 0px) {
          -webkit-line-clamp: 3;
        }
        &[compact] {
          -webkit-line-clamp: 1;
        }
      `;
      const normalTree = TestRenderer.create(<ClampText>Body</ClampText>);
      expect(normalTree.root.findByType(Text).props.numberOfLines).toBe(3);

      const compactTree = TestRenderer.create(<ClampText compact>Body</ClampText>);
      expect(compactTree.root.findByType(Text).props.numberOfLines).toBe(1);
    });

    it('lets explicit user props win over conditional special-case lifts', () => {
      const ClampText = styled(Text)`
        @media (min-width: 0px) {
          -webkit-line-clamp: 3;
        }
      `;
      const tree = TestRenderer.create(<ClampText numberOfLines={5}>Body</ClampText>);
      expect(tree.root.findByType(Text).props.numberOfLines).toBe(5);
    });
  });

  describe('7. @layer ordering within a component (CSS Cascade 5 §6.4.3)', () => {
    it('orders layers by declared @layer statement and lets unlayered rules beat layered rules', () => {
      const Box = styled(View)`
        @layer base, theme;

        @layer theme {
          background-color: #222222;
        }
        @layer base {
          background-color: #111111;
          padding-top: 8px;
        }
      `;
      const layeredStyle = flatOf(Box);
      expect(layeredStyle.backgroundColor).toBe('#222222');
      expect(layeredStyle.paddingTop).toBe(8);

      const UnlayeredWins = styled(View)`
        @layer base, theme;

        background-color: #999999;
        @layer theme {
          background-color: #222222;
        }
      `;
      expect(flatOf(UnlayeredWins).backgroundColor).toBe('#999999');
    });
  });

  describe('8. Wave 1 integration glue', () => {
    it('subscribes to Keyboard only for components referencing keyboard-inset-*', () => {
      const Plain = styled(View)`
        padding-bottom: 10px;
      `;
      const Dynamic = styled(View)<{ $bg: string }>`
        background-color: ${p => p.$bg};
      `;
      TestRenderer.create(<Plain />);
      TestRenderer.create(<Dynamic $bg="#112233" />);
      expect(kbAddSpy).not.toHaveBeenCalled();

      const KbAware = styled(View)`
        padding-bottom: env(keyboard-inset-height);
      `;
      let tree!: TestRenderer.ReactTestRenderer;
      TestRenderer.act(() => {
        tree = TestRenderer.create(<KbAware />);
      });
      expect(kbAddSpy).toHaveBeenCalled();
      expect(StyleSheet.flatten(tree.root.findByType(View).props.style).paddingBottom).toBe(0);

      TestRenderer.act(() => {
        for (const cb of kbListeners.keyboardDidShow ?? []) {
          cb({ endCoordinates: { height: 280, screenX: 0, screenY: 564, width: 390 } });
        }
      });
      expect(StyleSheet.flatten(tree.root.findByType(View).props.style).paddingBottom).toBe(280);
    });

    it('passes parentCustomProperties to ResolveEnv for inherit(--prop)', () => {
      const Outer = styled(View)`
        --accent: #11aa22;
      `;
      const Inner = styled(View)`
        --accent: #cc0000;
        background-color: inherit(--accent);
      `;
      const tree = TestRenderer.create(
        <Outer>
          <Inner />
        </Outer>
      );
      const views = tree.root.findAllByType(View);
      expect(StyleSheet.flatten(views[1].props.style).backgroundColor).toBe('#11aa22');
    });

    it('strips text-only keys from Pressable function styles', () => {
      const { Pressable } = require('react-native');
      const Btn = styled(Pressable)`
        font-weight: 700;
        text-align: center;
      `;
      const tree = TestRenderer.create(
        <Btn style={() => ({ fontFamily: 'Inter', paddingTop: 4 })} />
      );
      const node = tree.root.findByType(View);
      const resolved = StyleSheet.flatten(node.props.style) ?? {};
      expect(resolved.fontWeight).toBeUndefined();
      expect(resolved.textAlign).toBeUndefined();
      expect(resolved.fontFamily).toBeUndefined();
      expect(resolved.paddingTop).toBe(4);
    });

    it('resolves currentColor against own dynamic light-dark() and theme color', () => {
      schemeSpy.mockReturnValue('dark');
      const Box = styled(View)`
        color: light-dark(#111111, #eeeeee);
        border-color: currentColor;
      `;
      expect(flatOf(Box).borderColor).toBe('#eeeeee');

      resetResponsiveCache();
      schemeSpy.mockReturnValue('light');
      expect(flatOf(Box).borderColor).toBe('#111111');
    });

    it('lifts special-case props from matched element-state pseudo buckets', () => {
      const EmptyClamp = styled(Text)`
        &:empty {
          -webkit-line-clamp: 2;
        }
      `;
      const emptyTree = TestRenderer.create(<EmptyClamp />);
      expect(emptyTree.root.findByType(Text).props.numberOfLines).toBe(2);

      const filledTree = TestRenderer.create(<EmptyClamp>Has text</EmptyClamp>);
      expect(filledTree.root.findByType(Text).props.numberOfLines).toBeUndefined();
    });

    it('reverses @layer order for !important declarations and nests outer.inner before outer', () => {
      const ImportantLayers = styled(View)`
        @layer base, theme;

        background-color: #999999 !important;
        @layer theme {
          background-color: #222222 !important;
        }
        @layer base {
          background-color: #111111 !important;
        }
      `;
      expect(flatOf(ImportantLayers).backgroundColor).toBe('#111111');

      const NestedLayers = styled(View)`
        @layer outer {
          @layer inner {
            background-color: #111111;
          }
          background-color: #222222;
        }
      `;
      expect(flatOf(NestedLayers).backgroundColor).toBe('#222222');
    });

    it('wires @custom-media, @when, and @else rules', () => {
      const Panel = styled(View)`
        @custom-media --wide (min-width: 100px);

        @when media((--wide)) {
          background-color: #112233;
        }
        @else {
          background-color: #aa0000;
        }
      `;
      expect(flatOf(Panel).backgroundColor).toBe('#112233');

      const NarrowPanel = styled(View)`
        @when media((min-width: 9999px)) {
          background-color: #112233;
        }
        @else supports((display: flex)) {
          background-color: #00aa55;
        }
        @else {
          background-color: #aa0000;
        }
      `;
      expect(flatOf(NarrowPanel).backgroundColor).toBe('#00aa55');
    });

    it('resets sizing and positioning properties via all: initial', () => {
      const ResetBox = styled.View`
        width: 100px;
        height: 80px;
        top: 20px;
        all: initial;
      `;
      const s = flatOf(ResetBox);
      expect(s.width).toBe('auto');
      expect(s.height).toBe('auto');
      expect(s.top).toBe('auto');
    });

    it('lifts special-case props from :enabled, :read-only, and :not(:read-only) pseudo buckets', () => {
      const EnabledClamp = styled(Text)`
        &:enabled {
          -webkit-line-clamp: 2;
        }
      `;
      const enabledTree = TestRenderer.create(<EnabledClamp>Hi</EnabledClamp>);
      expect(enabledTree.root.findByType(Text).props.numberOfLines).toBe(2);

      const disabledTree = TestRenderer.create(<EnabledClamp disabled>Hi</EnabledClamp>);
      expect(disabledTree.root.findByType(Text).props.numberOfLines).toBeUndefined();

      const ReadOnlyClamp = styled(Text)`
        &:read-only {
          -webkit-line-clamp: 3;
        }
      `;
      const roTree = TestRenderer.create(<ReadOnlyClamp>Hi</ReadOnlyClamp>);
      expect(roTree.root.findByType(Text).props.numberOfLines).toBe(3);

      const NotReadOnlyClamp = styled(Text)`
        &:not(:read-only) {
          -webkit-line-clamp: 4;
        }
      `;
      const nroTree = TestRenderer.create(<NotReadOnlyClamp>Hi</NotReadOnlyClamp>);
      expect(nroTree.root.findByType(Text).props.numberOfLines).toBeUndefined();
    });

    it('layers normal @when styles before user style and @when !important after user style', () => {
      const Box = styled(View)`
        @when media((min-width: 1px)) {
          background-color: #112233;
          border-color: #445566 !important;
        }
      `;
      const style = flatOf(Box, {
        style: { backgroundColor: '#eeeeee', borderColor: '#000000' },
      });
      expect(style.backgroundColor).toBe('#eeeeee');
      expect(style.borderColor).toBe('#445566');
    });

    it('backs NativeStyleContext with a globalThis Symbol.for key', () => {
      const { NativeStyleContext } = require('../NativeStyleContext');
      const key = Symbol.for('styled-components.native.styleContext');
      expect((globalThis as Record<symbol, unknown>)[key]).toBe(NativeStyleContext);
    });
  });
});
