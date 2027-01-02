/**
 * Workstream E: Selectors, Pseudo-Elements & Wave 2 Runtime Glue.
 *
 * Normative quotes extracted from the current CSSWG editor's drafts
 * (`https://drafts.csswg.org/selectors-4/` and `https://drafts.csswg.org/css-pseudo-4/`):
 *
 * - :empty: "The :empty pseudo-class represents an element that has no children except, optionally, document white space characters."
 * - :dir(): "The :dir() pseudo-class allows the author to write selectors that represent an element based on its directionality as determined by the document language."
 * - :placeholder-shown: "The :placeholder-shown pseudo-class matches an input element that is showing such placeholder text, whether that text is given by an attribute or a real element, or is otherwise implied by the UA."
 * - :focus-within: "The :focus-within pseudo-class applies to any element (or pseudo-element) for which the :focus pseudo-class applies, as well as to an element (or pseudo-element) whose descendant in the flat tree (including non-element nodes, such as text nodes) matches the conditions for matching :focus."
 * - :root: "The :root pseudo-class represents an element that is the root of the document."
 * - :has(): "The relational pseudo-class, :has(), is a functional pseudo-class taking a <relative-selector-list> as an argument. It represents an element if any of the relative selectors would match at least one element when anchored against this element."
 * - ::placeholder: "The ::placeholder pseudo-element represents placeholder text in an input field: text that represents the input and provides a hint to the user on how to fill out the form."
 * - ::before / ::after: "When their computed content value is not none, these pseudo-elements generate boxes as if they were immediate children of their originating element, with content as specified by content."
 */

import React from 'react';
import {
  I18nManager,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableHighlight,
  View,
} from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeStyleCache, toNativeStyles } from '../../models/compileNative';
import { classifyRuleNow } from '../../parser/nativePlan';
import styled, { FixedPortalHost, NativeStyleContext, useFixedPortalHost } from '../';
import { DEFAULT_CASCADE, DEFAULT_NATIVE_STYLE } from '../NativeStyleContext';
import { isPlaceholderShown } from '../conditionMatching';
import { resetResponsiveCache } from '../responsive';
import { createScrollTimelineEntry, setSnappedChild } from '../scrollTimeline';
import { resetWarningsForTest } from '../transform/dev';
import { pseudoStylesForState, warnInertPseudoStates } from '../pseudoState';

const stubStyleSheet = {
  create: <T extends Record<string, unknown>>(obj: T): T => obj,
};

const flatOf = (style: unknown): Record<string, unknown> =>
  Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<string, unknown>;

const hostOf = (element: React.ReactElement) =>
  TestRenderer.create(element).root.findAll(
    node =>
      node.props.style !== undefined &&
      !String((node.type as { displayName?: string }).displayName).startsWith('Styled(')
  )[0];

const styleOf = (element: React.ReactElement) => hostOf(element).props.style;

const renderWithHost = (element: React.ReactElement) => TestRenderer.create(element);

describe('Workstream E: Selectors, Pseudo-Elements & Wave 2 Runtime Glue', () => {
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    resetResponsiveCache();
    resetNativeStyleCache();
    resetWarningsForTest();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  // ---------------------------------------------------------------------------
  // 1. New pseudo-classes
  // ---------------------------------------------------------------------------

  describe(':empty', () => {
    // "The :empty pseudo-class represents an element that has no children except, optionally, document white space characters."
    it('matches when children are absent, null, undefined, booleans, empty strings, or empty arrays/Fragments', () => {
      const Box = styled.View`
        opacity: 1;
        &:empty {
          opacity: 0.25;
        }
      `;
      expect(flatOf(styleOf(<Box />)).opacity).toBe(0.25);
      expect(flatOf(styleOf(<Box>{null}</Box>)).opacity).toBe(0.25);
      expect(flatOf(styleOf(<Box>{undefined}</Box>)).opacity).toBe(0.25);
      expect(flatOf(styleOf(<Box>{false}</Box>)).opacity).toBe(0.25);
      expect(flatOf(styleOf(<Box>{true}</Box>)).opacity).toBe(0.25);
      expect(flatOf(styleOf(<Box>{''}</Box>)).opacity).toBe(0.25);
      expect(flatOf(styleOf(<Box>{[]}</Box>)).opacity).toBe(0.25);
      expect(
        flatOf(
          styleOf(
            <Box>
              <React.Fragment />
            </Box>
          )
        ).opacity
      ).toBe(0.25);
      expect(
        flatOf(
          styleOf(
            <Box>
              <React.Fragment>{[null, false, '']}</React.Fragment>
            </Box>
          )
        ).opacity
      ).toBe(0.25);
    });

    it('does not match when children contain a React element or non-empty text', () => {
      const Box = styled.View`
        opacity: 1;
        &:empty {
          opacity: 0.25;
        }
      `;
      expect(
        flatOf(
          styleOf(
            <Box>
              <View />
            </Box>
          )
        ).opacity
      ).toBe(1);
      expect(flatOf(styleOf(<Box>hello</Box>)).opacity).toBe(1);
      expect(
        flatOf(
          styleOf(
            <Box>
              <React.Fragment>text</React.Fragment>
            </Box>
          )
        ).opacity
      ).toBe(1);
    });

    it('supports &:not(:empty)', () => {
      const Box = styled.View`
        opacity: 1;
        &:not(:empty) {
          opacity: 0.5;
        }
      `;
      expect(flatOf(styleOf(<Box />)).opacity).toBe(1);
      expect(
        flatOf(
          styleOf(
            <Box>
              <View />
            </Box>
          )
        ).opacity
      ).toBe(0.5);
    });
  });

  describe(':dir(ltr) / :dir(rtl)', () => {
    // "The :dir() pseudo-class allows the author to write selectors that represent an element based on its directionality as determined by the document language."
    it('matches against NativeStyleContext.cascade.direction', () => {
      const Box = styled.View`
        padding-left: 0px;
        &:dir(ltr) {
          padding-left: 8px;
        }
        &:dir(rtl) {
          padding-left: 24px;
        }
      `;
      const ltrStyle = styleOf(
        <NativeStyleContext.Provider
          value={{
            ...DEFAULT_NATIVE_STYLE,
            cascade: { ...DEFAULT_CASCADE, direction: 'ltr' },
          }}
        >
          <Box />
        </NativeStyleContext.Provider>
      );
      expect(flatOf(ltrStyle).paddingLeft).toBe(8);

      const rtlStyle = styleOf(
        <NativeStyleContext.Provider
          value={{
            ...DEFAULT_NATIVE_STYLE,
            cascade: { ...DEFAULT_CASCADE, direction: 'rtl' },
          }}
        >
          <Box />
        </NativeStyleContext.Provider>
      );
      expect(flatOf(rtlStyle).paddingLeft).toBe(24);
    });

    it('falls back to I18nManager.isRTL when no explicit direction context is provided', () => {
      const origRTL = I18nManager.isRTL;
      try {
        (I18nManager as { isRTL: boolean }).isRTL = true;
        const Box = styled.View`
          margin-left: 0px;
          &:dir(rtl) {
            margin-left: 16px;
          }
        `;
        expect(flatOf(styleOf(<Box />)).marginLeft).toBe(16);
      } finally {
        (I18nManager as { isRTL: boolean }).isRTL = origRTL;
      }
    });
  });

  describe(':checked / :unchecked / :indeterminate', () => {
    it('matches Switch value, aria-checked, and accessibilityState.checked', () => {
      const Toggle = styled(Switch)`
        opacity: 0.4;
        &:checked {
          opacity: 1;
        }
        &:unchecked {
          opacity: 0.2;
        }
        &:indeterminate {
          opacity: 0.6;
        }
      `;
      expect(flatOf(styleOf(<Toggle value={true} />)).opacity).toBe(1);
      expect(flatOf(styleOf(<Toggle value={false} />)).opacity).toBe(0.2);
      expect(flatOf(styleOf(<Toggle />)).opacity).toBe(0.2);
      expect(flatOf(styleOf(<Toggle aria-checked="mixed" />)).opacity).toBe(0.6);

      const CheckBox = styled.Pressable`
        opacity: 0.1;
        &:checked {
          opacity: 1;
        }
        &:unchecked {
          opacity: 0.3;
        }
        &:indeterminate {
          opacity: 0.7;
        }
      `;
      const resolve = (el: React.ReactElement) => {
        const s = styleOf(el);
        return flatOf(typeof s === 'function' ? s({}) : s);
      };
      expect(resolve(<CheckBox />).opacity).toBe(0.1);
      expect(resolve(<CheckBox aria-checked={true} />).opacity).toBe(1);
      expect(resolve(<CheckBox aria-checked={false} />).opacity).toBe(0.3);
      expect(resolve(<CheckBox aria-checked="mixed" />).opacity).toBe(0.7);
      expect(resolve(<CheckBox accessibilityState={{ checked: true }} />).opacity).toBe(1);
      expect(resolve(<CheckBox accessibilityState={{ checked: false }} />).opacity).toBe(0.3);
      expect(resolve(<CheckBox accessibilityState={{ checked: 'mixed' }} />).opacity).toBe(0.7);
    });
  });

  describe(':placeholder-shown', () => {
    // "The :placeholder-shown pseudo-class matches an input element that is showing such placeholder text, whether that text is given by an attribute or a real element, or is otherwise implied by the UA."
    it('matches TextInput when placeholder is non-empty and value is empty/undefined/null', () => {
      const Input = styled(TextInput)`
        opacity: 1;
        &:placeholder-shown {
          opacity: 0.5;
        }
      `;
      expect(flatOf(styleOf(<Input placeholder="Enter name" />)).opacity).toBe(0.5);
      expect(flatOf(styleOf(<Input placeholder="Enter name" value="" />)).opacity).toBe(0.5);
      expect(flatOf(styleOf(<Input placeholder="Enter name" value={undefined} />)).opacity).toBe(
        0.5
      );
      expect(
        flatOf(styleOf(<Input placeholder="Enter name" value={null as unknown as string} />))
          .opacity
      ).toBe(0.5);
      expect(flatOf(styleOf(<Input placeholder="Enter name" value="Alice" />)).opacity).toBe(1);
      expect(flatOf(styleOf(<Input placeholder="" value="" />)).opacity).toBe(1);
      expect(flatOf(styleOf(<Input value="" />)).opacity).toBe(1);
    });
  });

  describe(':focus-within', () => {
    // "The :focus-within pseudo-class applies to any element (or pseudo-element) for which the :focus pseudo-class applies, as well as to an element (or pseudo-element) whose descendant in the flat tree (including non-element nodes, such as text nodes) matches the conditions for matching :focus."
    it('activates when a styled focusable descendant receives onFocus and clears on onBlur', () => {
      const Field = styled.View`
        border-color: gray;
        &:focus-within {
          border-color: blue;
        }
      `;
      const Input = styled(TextInput)``;
      const renderer = renderWithHost(
        <Field>
          <Input testID="inner-input" />
        </Field>
      );
      const getFieldStyle = () => flatOf(renderer.root.findByType(View).props.style);
      const input = renderer.root.findByType(TextInput);

      expect(getFieldStyle().borderColor).toBe('gray');

      act(() => {
        input.props.onFocus({});
      });
      expect(getFieldStyle().borderColor).toBe('blue');

      act(() => {
        input.props.onBlur({});
      });
      expect(getFieldStyle().borderColor).toBe('gray');
    });

    it('invokes user onFocus and onBlur handlers on descendants', () => {
      const onFocus = jest.fn();
      const onBlur = jest.fn();
      const Field = styled.View`
        border-color: gray;
        &:focus-within {
          border-color: blue;
        }
      `;
      const Input = styled(TextInput)``;
      const renderer = renderWithHost(
        <Field>
          <Input onFocus={onFocus} onBlur={onBlur} />
        </Field>
      );
      const input = renderer.root.findByType(TextInput);
      act(() => {
        input.props.onFocus({ target: 1 });
        input.props.onBlur({ target: 1 });
      });
      expect(onFocus).toHaveBeenCalledTimes(1);
      expect(onBlur).toHaveBeenCalledTimes(1);
    });
  });

  describe(':root', () => {
    // "The :root pseudo-class represents an element that is the root of the document."
    it('matches when there is no styled ancestor', () => {
      const Box = styled.View`
        opacity: 1;
        &:root {
          opacity: 0.7;
        }
      `;
      const Parent = styled.View``;
      expect(flatOf(styleOf(<Box />)).opacity).toBe(0.7);
      const nested = renderWithHost(
        <Parent>
          <Box />
        </Parent>
      );
      const views = nested.root.findAllByType(View);
      expect(flatOf(views[1].props.style).opacity).toBe(1);
    });
  });

  describe(':matches(...)', () => {
    it('acts as a legacy alias for :is(...)', () => {
      const cls = classifyRuleNow(['&:matches(:hover, :active)']);
      expect(cls).toEqual({
        kind: 'pseudoFanOut',
        pseudos: ['hover', 'pressed'],
      });
      const Btn = styled(Pressable)`
        opacity: 1;
        &:matches(:hover, :active) {
          opacity: 0.6;
        }
      `;
      const style = styleOf(<Btn />);
      expect(typeof style).toBe('function');
      expect(flatOf(style({ hovered: true })).opacity).toBe(0.6);
      expect(flatOf(style({ pressed: true })).opacity).toBe(0.6);
      expect(flatOf(style({})).opacity).toBe(1);
    });
  });

  describe(':snapped / :snapped-x / :snapped-y', () => {
    it('matches when useIsSnapped reports the child as settled on the requested axis', () => {
      const entry = createScrollTimelineEntry('both');
      if (entry === null) throw new Error('Animated unavailable');

      const Card = styled.View`
        opacity: 0.5;
        &:snapped {
          opacity: 1;
        }
        &:snapped-x {
          border-width: 2px;
        }
        &:snapped-y {
          border-width: 4px;
        }
      `;
      const renderer = renderWithHost(
        <NativeStyleContext.Provider
          value={{ ...DEFAULT_NATIVE_STYLE, scrollTimeline: { named: {}, nearest: entry } }}
        >
          <Card testID="card-1" />
        </NativeStyleContext.Provider>
      );
      const getStyle = () => flatOf(renderer.root.findByType(View).props.style);
      expect(getStyle().opacity).toBe(0.5);

      act(() => {
        setSnappedChild(entry, 'x', 'card-1');
      });
      expect(getStyle().opacity).toBe(1);
      expect(getStyle().borderWidth).toBe(2);

      act(() => {
        setSnappedChild(entry, 'x', null);
        setSnappedChild(entry, 'y', 'card-1');
      });
      expect(getStyle().opacity).toBe(1);
      expect(getStyle().borderWidth).toBe(4);
    });
  });

  // ---------------------------------------------------------------------------
  // 2. Richer selector matching
  // ---------------------------------------------------------------------------

  describe('richer :has() matching', () => {
    // "The relational pseudo-class, :has(), is a functional pseudo-class taking a <relative-selector-list> as an argument. It represents an element if any of the relative selectors would match at least one element when anchored against this element."
    it('supports &:has(> Child) matching direct children only', () => {
      const Icon = styled.View.withConfig({ componentId: 'sc-ws-e-icon' })``;
      const Wrapper = styled.View.withConfig({ componentId: 'sc-ws-e-wrapper' })``;
      const Card = styled.View`
        opacity: 1;
        &:has(> ${Icon}) {
          opacity: 0.5;
        }
      `;
      expect(
        flatOf(
          styleOf(
            <Card>
              <Icon />
            </Card>
          )
        ).opacity
      ).toBe(0.5);
      expect(
        flatOf(
          styleOf(
            <Card>
              <Wrapper>
                <Icon />
              </Wrapper>
            </Card>
          )
        ).opacity
      ).toBe(1);
    });

    it('unwraps React.Fragment inside &:has(Component) and &:has([attr])', () => {
      const Icon = styled.View.withConfig({ componentId: 'sc-ws-e-frag-icon' })``;
      const CompCard = styled.View`
        opacity: 1;
        &:has(${Icon}) {
          opacity: 0.4;
        }
      `;
      const AttrCard = styled.View`
        opacity: 1;
        &:has([data-hit]) {
          opacity: 0.3;
        }
      `;
      expect(
        flatOf(
          styleOf(
            <CompCard>
              <>
                <Icon />
              </>
            </CompCard>
          )
        ).opacity
      ).toBe(0.4);
      expect(
        flatOf(
          styleOf(
            <AttrCard>
              <>
                <Icon data-hit="1" />
              </>
            </AttrCard>
          )
        ).opacity
      ).toBe(0.3);
    });

    it('supports &:has(A B) ancestor-descendant chains inside children', () => {
      const Group = styled.View.withConfig({ componentId: 'sc-ws-e-group' })``;
      const Badge = styled.View.withConfig({ componentId: 'sc-ws-e-badge' })``;
      const Card = styled.View`
        opacity: 1;
        &:has(${Group} ${Badge}) {
          opacity: 0.4;
        }
      `;
      expect(
        flatOf(
          styleOf(
            <Card>
              <Group>
                <Badge />
              </Group>
            </Card>
          )
        ).opacity
      ).toBe(0.4);
      expect(
        flatOf(
          styleOf(
            <Card>
              <Badge />
            </Card>
          )
        ).opacity
      ).toBe(1);
    });

    it('supports &:has([a][b]) compound attribute matching', () => {
      const Card = styled.View`
        opacity: 1;
        &:has([data-a][data-b='yes']) {
          opacity: 0.3;
        }
      `;
      expect(
        flatOf(
          styleOf(
            <Card>
              <View {...({ 'data-a': '1', 'data-b': 'yes' } as object)} />
            </Card>
          )
        ).opacity
      ).toBe(0.3);
      expect(
        flatOf(
          styleOf(
            <Card>
              <View {...({ 'data-a': '1', 'data-b': 'no' } as object)} />
            </Card>
          )
        ).opacity
      ).toBe(1);
    });

    it('supports &:has(:checked) and &:has(:disabled)', () => {
      const Row = styled.View`
        opacity: 1;
        &:has(:checked) {
          opacity: 0.8;
        }
        &:has(:disabled) {
          opacity: 0.2;
        }
      `;
      expect(
        flatOf(
          styleOf(
            <Row>
              <Switch value={true} />
            </Row>
          )
        ).opacity
      ).toBe(0.8);
      expect(
        flatOf(
          styleOf(
            <Row>
              <Switch value={false} />
            </Row>
          )
        ).opacity
      ).toBe(1);
      expect(
        flatOf(
          styleOf(
            <Row>
              <Pressable disabled={true} />
            </Row>
          )
        ).opacity
      ).toBe(0.2);
    });
  });

  describe('multi-hop ancestor combinators', () => {
    it('matches ${A} ${B} & against ancestor chains', () => {
      const A = styled.View.withConfig({ componentId: 'sc-ws-e-a' })``;
      const B = styled.View.withConfig({ componentId: 'sc-ws-e-b' })``;
      const Other = styled.View.withConfig({ componentId: 'sc-ws-e-other' })``;
      const Target = styled.View.withConfig({ componentId: 'sc-ws-e-target' })`
        opacity: 1;
        ${A} ${B} & {
          opacity: 0.5;
        }
      `;
      const matched = renderWithHost(
        <A>
          <Other>
            <B>
              <Other>
                <Target />
              </Other>
            </B>
          </Other>
        </A>
      );
      const views = matched.root.findAllByType(View);
      expect(flatOf(views[views.length - 1].props.style).opacity).toBe(0.5);

      const wrongOrder = renderWithHost(
        <B>
          <A>
            <Target />
          </A>
        </B>
      );
      const wrongViews = wrongOrder.root.findAllByType(View);
      expect(flatOf(wrongViews[wrongViews.length - 1].props.style).opacity).toBe(1);
    });

    it('matches ${A} > ${B} > & requiring immediate parent-child hops', () => {
      const A = styled.View.withConfig({ componentId: 'sc-ws-e-a2' })``;
      const B = styled.View.withConfig({ componentId: 'sc-ws-e-b2' })``;
      const Mid = styled.View.withConfig({ componentId: 'sc-ws-e-mid' })``;
      const Target = styled.View.withConfig({ componentId: 'sc-ws-e-target2' })`
        opacity: 1;
        ${A} > ${B} > & {
          opacity: 0.2;
        }
      `;
      const direct = renderWithHost(
        <A>
          <B>
            <Target />
          </B>
        </A>
      );
      const directViews = direct.root.findAllByType(View);
      expect(flatOf(directViews[directViews.length - 1].props.style).opacity).toBe(0.2);

      const skipped = renderWithHost(
        <A>
          <Mid>
            <B>
              <Target />
            </B>
          </Mid>
        </A>
      );
      const skippedViews = skipped.root.findAllByType(View);
      expect(flatOf(skippedViews[skippedViews.length - 1].props.style).opacity).toBe(1);
    });

    it('distinguishes ${A} > ${B} & from ${A} ${B} > & on A -> X -> B -> self', () => {
      const A = styled.View.withConfig({ componentId: 'sc-ws-e-a3' })``;
      const B = styled.View.withConfig({ componentId: 'sc-ws-e-b3' })``;
      const X = styled.View.withConfig({ componentId: 'sc-ws-e-x3' })``;
      const Target = styled.View.withConfig({ componentId: 'sc-ws-e-target3' })`
        opacity: 1;
        ${A} > ${B} & {
          opacity: 0.25;
        }
        ${A} ${B} > & {
          border-width: 3px;
        }
      `;
      const tree = renderWithHost(
        <A>
          <X>
            <B>
              <Target />
            </B>
          </X>
        </A>
      );
      const views = tree.root.findAllByType(View);
      const targetStyle = flatOf(views[views.length - 1].props.style);
      expect(targetStyle.opacity).toBe(1);
      expect(targetStyle.borderWidth).toBe(3);
    });
  });

  describe('negated attributes after structural selectors', () => {
    it('supports &:first-child:hover:not([data-x])', () => {
      const List = styled.View.withConfig({ componentId: 'sc-ws-e-list' })``;
      const Item = styled(Pressable).withConfig({ componentId: 'sc-ws-e-item' })`
        opacity: 1;
        &:first-child:hover:not([data-x]) {
          opacity: 0.5;
        }
      `;
      const r1 = renderWithHost(
        <List>
          <Item />
          <Item />
        </List>
      );
      const p1 = r1.root.findAll(n => typeof n.props.style === 'function');
      expect(flatOf(p1[0].props.style({ hovered: true })).opacity).toBe(0.5);
      expect(flatOf(p1[1].props.style({ hovered: true })).opacity).toBe(1);

      const r2 = renderWithHost(
        <List>
          <Item {...({ 'data-x': '1' } as object)} />
          <Item />
        </List>
      );
      const p2 = r2.root.findAll(n => typeof n.props.style === 'function');
      expect(flatOf(p2[0].props.style({ hovered: true })).opacity).toBe(1);
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Pseudo-elements
  // ---------------------------------------------------------------------------

  describe('pseudo-elements', () => {
    // "The ::placeholder pseudo-element represents placeholder text in an input field: text that represents the input and provides a hint to the user on how to fill out the form."
    it('lifts &::placeholder and &::-webkit-input-placeholder color to placeholderTextColor (user prop wins)', () => {
      const Input = styled(TextInput)`
        &::placeholder {
          color: red;
        }
      `;
      expect(hostOf(<Input />).props.placeholderTextColor).toBe('red');
      expect(hostOf(<Input placeholderTextColor="green" />).props.placeholderTextColor).toBe(
        'green'
      );

      const WebkitInput = styled(TextInput)`
        &::-webkit-input-placeholder {
          color: purple;
        }
      `;
      expect(hostOf(<WebkitInput />).props.placeholderTextColor).toBe('purple');
    });

    it('lifts &::selection backgroundColor (or color) to selectionColor on TextInput and Text', () => {
      const InputBg = styled(TextInput)`
        &::selection {
          background-color: yellow;
          color: black;
        }
      `;
      expect(hostOf(<InputBg />).props.selectionColor).toBe('yellow');
      expect(hostOf(<InputBg selectionColor="pink" />).props.selectionColor).toBe('pink');

      const SelText = styled(Text)`
        &::selection {
          color: cyan;
        }
      `;
      expect(hostOf(<SelText>hello</SelText>).props.selectionColor).toBe('cyan');
    });

    // "When their computed content value is not none, these pseudo-elements generate boxes as if they were immediate children of their originating element, with content as specified by content."
    it('synthesizes keyed Text/View children for &::before and &::after string and empty content', () => {
      const Badge = styled.View`
        &::before {
          content: "★";
          color: gold;
        }
        &::after {
          content: "";
          width: 4px;
          height: 4px;
        }
      `;
      const renderer = renderWithHost(
        <Badge>
          <Text>Label</Text>
        </Badge>
      );
      const view = renderer.root.findByType(View);
      const kids = React.Children.toArray(view.props.children) as React.ReactElement[];
      expect(kids).toHaveLength(3);
      expect(kids[0].type).toBe(Text);
      expect(kids[0].props.children).toBe('★');
      expect(flatOf(kids[0].props.style).color).toBe('gold');
      expect(kids[1].type).toBe(Text);
      expect(kids[1].props.children).toBe('Label');
      expect(kids[2].type).toBe(View);
      expect(flatOf(kids[2].props.style)).toMatchObject({ height: 4, width: 4 });
    });

    it('supports content: attr(data-badge) on &::after', () => {
      const Label = styled.View`
        &::after {
          content: attr(data-badge);
        }
      `;
      const renderer = renderWithHost(<Label {...({ 'data-badge': 'NEW' } as object)} />);
      const view = renderer.root.findByType(View);
      const kids = React.Children.toArray(view.props.children) as React.ReactElement[];
      expect(kids).toHaveLength(1);
      expect(kids[0].type).toBe(Text);
      expect(kids[0].props.children).toBe('NEW');
    });

    it('warns in dev and skips injecting ::before/::after on single-child RN primitives', () => {
      const TH = styled(TouchableHighlight)`
        &::before {
          content: "x";
        }
      `;
      renderWithHost(
        <TH>
          <View />
        </TH>
      );
      expect(warnSpy.mock.calls.some(c => String(c[0]).includes('::before'))).toBe(true);
    });
  });

  // ---------------------------------------------------------------------------
  // 4. Wave 2 runtime glue
  // ---------------------------------------------------------------------------

  describe('Wave 2 runtime glue', () => {
    it('re-exports FixedPortalHost, FixedPortal, and useFixedPortalHost from native/index', () => {
      expect(typeof FixedPortalHost).toBe('function');
      expect(typeof useFixedPortalHost).toBe('function');
    });

    it('lifts __scGridTemplate, __scGridRows, __scGridColumnStart, __scGridColumnEnd and computes item widths', () => {
      const gridCompiled = toNativeStyles(
        'display: grid; grid-template-columns: 100px 1fr 2fr; grid-template-rows: 40px 80px;',
        stubStyleSheet
      );
      expect(gridCompiled.gridInfo).toBeDefined();
      expect(gridCompiled.gridInfo?.columns).toBe(3);

      const Grid = styled.View`
        display: grid;
        grid-template-columns: 100px 1fr 2fr;
        gap: 10px;
      `;
      const Item = styled.View``;
      const SpanItem = styled.View`
        grid-column: 2 / 4;
      `;
      const renderer = renderWithHost(
        <Grid>
          <Item />
          <SpanItem />
        </Grid>
      );
      const views = renderer.root.findAllByType(View);
      act(() => {
        views[0].props.onLayout({
          nativeEvent: { layout: { width: 420, height: 100, x: 0, y: 0 } },
        });
      });
      const updated = renderer.root.findAllByType(View);
      // 420 - 2*10 (gaps) - 100 (fixed) = 300 leftover across 3fr -> col0=100, col1=100, col2=200
      // Item 0: 100px; SpanItem (2 / 4 => start col 1, span 2): 100 + 10 + 200 = 310px
      expect(flatOf(updated[1].props.style).width).toBe(100);
      expect(flatOf(updated[2].props.style).width).toBe(310);
    });

    it('lifts __scScrollPadding, __scScrollMargin, stickyTop, and viewTimeline*', () => {
      const scroller = toNativeStyles('scroll-padding: 12px 24px;', stubStyleSheet);
      expect(scroller.scrollPadding).toEqual({ top: 12, right: 24, bottom: 12, left: 24 });

      const target = toNativeStyles(
        'scroll-margin: 8px; scroll-snap-align: start;',
        stubStyleSheet
      );
      expect(target.scrollMargin).toEqual({ top: 8, right: 8, bottom: 8, left: 8 });

      const sticky = toNativeStyles('position: sticky; top: 20px;', stubStyleSheet);
      expect(sticky.sticky).toBe(true);
      expect(sticky.stickyTop).toBe(20);

      const vt = toNativeStyles(
        'view-timeline-name: --hero; view-timeline-axis: x; view-timeline-inset: 10px 20px;',
        stubStyleSheet
      );
      expect(vt.viewTimeline).toEqual({ name: '--hero', axis: 'x', inset: '10px 20px' });
    });

    it('wraps position: fixed inside FixedPortalHost and dev-warns when rendered without a host', () => {
      const Floating = styled.View`
        position: fixed;
        top: 10px;
        left: 10px;
      `;
      renderWithHost(<Floating />);
      expect(warnSpy.mock.calls.some(c => String(c[0]).includes('FixedPortalHost'))).toBe(true);

      warnSpy.mockClear();
      const tree = renderWithHost(
        <FixedPortalHost>
          <View>
            <Floating testID="floating" />
          </View>
        </FixedPortalHost>
      );
      expect(warnSpy).not.toHaveBeenCalled();
      const floatingNodes = tree.root.findAll(n => n.props.testID === 'floating');
      expect(floatingNodes.length).toBeGreaterThan(0);
    });

    it('forwards resolveEnv.customProperties to conditionMatches in pseudoStylesForState', () => {
      const customProperties = new Map<string, string>([['--mode', 'compact']]);
      const matched = pseudoStylesForState(
        [
          {
            type: 'container',
            condition: 'style(--mode: compact)',
            pseudo: 'hover',
            styles: { opacity: 0.4 },
          },
        ],
        { hovered: true },
        0,
        {
          colorScheme: undefined,
          fontScale: 1,
          height: 800,
          pixelRatio: 2,
          reduceMotion: false,
          width: 400,
        },
        { named: {}, nearest: null },
        {},
        {
          container: null,
          customProperties,
          direction: 'ltr',
          fontSize: 16,
          insets: { bottom: 0, left: 0, right: 0, top: 0 },
          lineHeight: 24,
          media: {
            colorScheme: undefined,
            fontScale: 1,
            height: 800,
            pixelRatio: 2,
            reduceMotion: false,
            width: 400,
          },
          props: {},
          rootFontSize: 16,
          siblingCount: 1,
          siblingIndex: 1,
          theme: {},
        },
        {
          ancestors: [],
          parentId: null,
          parentTarget: null,
          prevSiblingId: null,
          prevSiblingTarget: null,
          prevSiblings: [],
          prevSiblingsCount: 0,
          siblingIndex: -1,
          siblingIndexOfType: -1,
          siblings: { entries: [] },
          totalSiblings: 0,
          totalSiblingsOfType: 0,
        }
      );
      expect(matched.normal).toEqual([{ opacity: 0.4 }]);
    });
  });

  describe('Wave 3/4 selector, element-state, and parser regression tests', () => {
    it('treats non-empty defaultValue as hiding placeholder in isPlaceholderShown', () => {
      expect(isPlaceholderShown('TextInput', { placeholder: 'Hint' })).toBe(true);
      expect(isPlaceholderShown('TextInput', { defaultValue: '', placeholder: 'Hint' })).toBe(true);
      expect(isPlaceholderShown('TextInput', { defaultValue: 'Hi', placeholder: 'Hint' })).toBe(
        false
      );
      expect(
        isPlaceholderShown('TextInput', { defaultValue: 'Hi', placeholder: 'Hint', value: '' })
      ).toBe(true);
    });

    it('unwraps nested styled wrappers and ignores fake components named TextInput/Switch in :has()', () => {
      const NestedInput = styled(styled(TextInput)``)``;
      const FakeInput = Object.assign((props: Record<string, unknown>) => <View {...props} />, {
        displayName: 'TextInput',
      });
      const Row = styled.View`
        opacity: 1;
        &:has(:placeholder-shown) {
          opacity: 0.4;
        }
      `;
      expect(
        flatOf(
          styleOf(
            <Row>
              <NestedInput placeholder="Search" />
            </Row>
          )
        ).opacity
      ).toBe(0.4);
      expect(
        flatOf(
          styleOf(
            <Row>
              <FakeInput placeholder="Search" />
            </Row>
          )
        ).opacity
      ).toBe(1);
    });

    it('delegates :read-write, :read-only, and :disabled in :has() to elementStates', () => {
      const ReadWriteRow = styled.View`
        opacity: 1;
        &:has(:read-write) {
          opacity: 0.5;
        }
      `;
      const ReadOnlyRow = styled.View`
        opacity: 1;
        &:has(:read-only) {
          opacity: 0.6;
        }
      `;
      const DisabledRow = styled.View`
        opacity: 1;
        &:has(:disabled) {
          opacity: 0.2;
        }
      `;
      expect(
        flatOf(
          styleOf(
            <ReadWriteRow>
              <TextInput />
            </ReadWriteRow>
          )
        ).opacity
      ).toBe(0.5);
      expect(
        flatOf(
          styleOf(
            <ReadOnlyRow>
              <View />
            </ReadOnlyRow>
          )
        ).opacity
      ).toBe(0.6);
      expect(
        flatOf(
          styleOf(
            <DisabledRow>
              <View {...({ disabled: true } as object)} />
            </DisabledRow>
          )
        ).opacity
      ).toBe(1);
      expect(
        flatOf(
          styleOf(
            <DisabledRow>
              <Pressable disabled={true} />
            </DisabledRow>
          )
        ).opacity
      ).toBe(0.2);
    });

    it('warns with a TextInput-specific message for inert :placeholder-shown', () => {
      warnInertPseudoStates(
        [{ condition: 'placeholderShown', styles: {}, type: 'pseudo' }],
        {
          colorScheme: 'light',
          fontScale: 1,
          height: 800,
          pixelRatio: 2,
          reduceMotion: false,
          width: 400,
        },
        DEFAULT_NATIVE_STYLE.container,
        'View'
      );
      expect(warnSpy.mock.calls.length).toBe(1);
      const msg = String(warnSpy.mock.calls[0][0]);
      expect(msg).toContain('TextInput');
      expect(msg).not.toContain('Pressable');
    });

    it('forwards customProperties to conditionMatches in warnInertPseudoStates', () => {
      const env = {
        colorScheme: 'light' as const,
        fontScale: 1,
        height: 800,
        pixelRatio: 2,
        reduceMotion: false,
        width: 400,
      };
      const entry = {
        condition: 'style(--hover-capable: yes)',
        pseudo: 'hover' as const,
        styles: {},
        type: 'container' as const,
      };
      warnInertPseudoStates(
        [entry],
        env,
        DEFAULT_NATIVE_STYLE.container,
        'View',
        new Map([['--hover-capable', 'no']])
      );
      expect(warnSpy).not.toHaveBeenCalled();

      warnInertPseudoStates(
        [entry],
        env,
        DEFAULT_NATIVE_STYLE.container,
        'View',
        new Map([['--hover-capable', 'yes']])
      );
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('parses space-free child and sibling combinators', () => {
      expect(classifyRuleNow(['.sc-a>&'])).toEqual({
        ancestorId: 'sc-a',
        combinator: 'child',
        kind: 'combinator',
      });
      expect(classifyRuleNow(['.sc-a+&'])).toEqual({
        ancestorId: 'sc-a',
        combinator: 'adjacent-sibling',
        kind: 'combinator',
      });
      expect(classifyRuleNow(['.sc-a~&'])).toEqual({
        ancestorId: 'sc-a',
        combinator: 'general-sibling',
        kind: 'combinator',
      });
      expect(classifyRuleNow(['.sc-a&'])).toEqual({ kind: 'unsupported' });
    });

    it('parses pseudo-classes case-insensitively', () => {
      expect(classifyRuleNow(['&:HOVER'])).toEqual({ kind: 'pseudo', pseudo: 'hover' });
      expect(classifyRuleNow(['&:NOT(:disabled)'])).toEqual({
        kind: 'pseudo',
        negate: true,
        pseudo: 'disabled',
      });
      expect(classifyRuleNow(['&:IS(:hover, :FOCUS)'])).toEqual({
        kind: 'pseudoFanOut',
        pseudos: ['hover', 'focus'],
      });
      expect(classifyRuleNow(['&:DIR(RTL)'])).toEqual({ kind: 'pseudo', pseudo: 'dirRtl' });
    });

    it('rejects unsupported pseudo-classes inside :has() so they fall through to unsupported', () => {
      expect(classifyRuleNow(['&:has(:hover)'])).toEqual({ kind: 'unsupported' });
      expect(classifyRuleNow(['&:has(:dir(ltr))'])).toEqual({ kind: 'unsupported' });
      expect(classifyRuleNow(['&:has(:not(:hover))'])).toEqual({ kind: 'unsupported' });
      expect(classifyRuleNow(['&:has(:checked)'])).toEqual({
        inner: { kind: 'chain', steps: [{ pseudos: [{ negate: false, pseudo: 'checked' }] }] },
        kind: 'has',
      });
    });

    it('gives sibling :snapped components distinct fallback ids when id and testID are absent', () => {
      const entry = createScrollTimelineEntry('both');
      if (entry === null) throw new Error('Animated unavailable');

      const Card = styled.View`
        opacity: 0.5;
        &:snapped {
          opacity: 1;
        }
      `;
      const renderer = renderWithHost(
        <NativeStyleContext.Provider
          value={{ ...DEFAULT_NATIVE_STYLE, scrollTimeline: { named: {}, nearest: entry } }}
        >
          <Card />
          <Card />
        </NativeStyleContext.Provider>
      );
      const getOpacities = () =>
        renderer.root.findAllByType(View).map(v => flatOf(v.props.style).opacity);
      expect(getOpacities()).toEqual([0.5, 0.5]);

      act(() => {
        setSnappedChild(entry, 'x', Card.styledComponentId);
      });
      expect(getOpacities()).toEqual([0.5, 0.5]);
    });
  });
});
