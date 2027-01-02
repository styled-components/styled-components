/**
 * scroll-snap-align via measured children: aligned children of a styled
 * scroll container register their layout; the scroller derives
 * `snapToOffsets` and passes them to React Native's snap engine.
 *
 * css-scroll-snap-1 §5.2 (editor's draft, fetched 2026-06-10):
 *   "start: Start alignment of this box's scroll snap area within the
 *    scroll container's snapport is a snap position in the specified
 *    axis."
 *   (end / center analogous; "none: This box does not define a snap
 *    position in the specified axis.")
 */

import React from 'react';
import { ScrollView, View } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import styled from '../';
import { resetNativeStyleCache } from '../../models/compileNative';
import { resetResponsiveCache } from '../responsive';
import { resetWarningsForTest } from '../transform/dev';

let renderers: TestRenderer.ReactTestRenderer[] = [];
function track(r: TestRenderer.ReactTestRenderer) {
  renderers.push(r);
  return r;
}

beforeEach(() => {
  resetResponsiveCache();
  resetNativeStyleCache();
  resetWarningsForTest();
});

afterEach(() => {
  for (const r of renderers) {
    try {
      act(() => r.unmount());
    } catch {}
  }
  renderers = [];
});

const Snapper = styled.ScrollView`
  scroll-snap-type: x mandatory;
  height: 160px;
`;

const Card = styled.View<{ $align?: string }>`
  width: 200px;
  height: 160px;
  scroll-snap-align: ${p => p.$align ?? 'start'};
`;

function scrollerLayout(host: any, width = 300, height = 160) {
  act(() => {
    host.props.onLayout({ nativeEvent: { layout: { height, width, x: 0, y: 0 } } });
    host.props.onContentSizeChange(900, height);
  });
}

function cardLayout(node: any, x: number, width = 200, height = 160) {
  act(() => {
    node.props.onLayout({ nativeEvent: { layout: { height, width, x, y: 0 } } });
  });
}

function findCards(tree: TestRenderer.ReactTestRenderer) {
  return tree.root.findAllByType(View).filter(n => n.props.testID === 'card');
}

/**
 * css-scroll-snap-1 §2: `scroll-snap-type`'s initial `none` makes the
 * element a non-snapping container, where a descendant's
 * `scroll-snap-align` "has no effect". A scroller that never declared the
 * property must therefore drift freely even when its children are
 * aligned, which is exactly what happens when two scrollers share one
 * card component and only one of them opts in.
 */
describe('a scroller that declares no scroll-snap-type never snaps', () => {
  const FreeScroller = styled.ScrollView`
    height: 160px;
  `;

  it('leaves snapToOffsets unset despite aligned children', () => {
    const tree = track(
      TestRenderer.create(
        <FreeScroller horizontal>
          <Card testID="card" />
          <Card testID="card" />
          <Card testID="card" />
        </FreeScroller>
      )
    );
    const host = tree.root.findByType(ScrollView);
    scrollerLayout(host);
    const cards = findCards(tree);
    cardLayout(cards[0], 0);
    cardLayout(cards[1], 200);
    cardLayout(cards[2], 400);

    const props = tree.root.findByType(ScrollView).props;
    expect(props.snapToOffsets).toBeUndefined();
    // The paging approximation must stay off too, or Android snaps by a
    // different route than snapToOffsets.
    expect(props.pagingEnabled).not.toBe(true);
  });

  it('still snaps a sibling scroller that does declare it', () => {
    const tree = track(
      TestRenderer.create(
        <Snapper horizontal>
          <Card testID="card" />
          <Card testID="card" />
        </Snapper>
      )
    );
    const host = tree.root.findByType(ScrollView);
    scrollerLayout(host);
    const cards = findCards(tree);
    cardLayout(cards[0], 0);
    cardLayout(cards[1], 200);
    // Control: without this the assertion above could pass because snap
    // derivation broke everywhere rather than only where it should.
    expect(tree.root.findByType(ScrollView).props.snapToOffsets).toEqual([0, 200]);
  });
});

describe('scroll-snap-align derives snapToOffsets on the scroll container', () => {
  it('start-aligned children produce their content x positions', () => {
    const tree = track(
      TestRenderer.create(
        <Snapper horizontal>
          <Card testID="card" />
          <Card testID="card" />
          <Card testID="card" />
        </Snapper>
      )
    );
    const host = tree.root.findByType(ScrollView);
    scrollerLayout(host);
    const cards = findCards(tree);
    cardLayout(cards[0], 0);
    cardLayout(cards[1], 200);
    cardLayout(cards[2], 400);
    expect(tree.root.findByType(ScrollView).props.snapToOffsets).toEqual([0, 200, 400]);
  });

  it('center alignment centers the snap area in the snapport', () => {
    const tree = track(
      TestRenderer.create(
        <Snapper horizontal>
          <Card testID="card" $align="center" />
        </Snapper>
      )
    );
    const host = tree.root.findByType(ScrollView);
    scrollerLayout(host);
    // center of a 200-wide card at x=300 is 400; viewport 300 → offset 250.
    cardLayout(findCards(tree)[0], 300);
    expect(tree.root.findByType(ScrollView).props.snapToOffsets).toEqual([250]);
  });

  it('end alignment aligns the trailing edge; offsets clamp to the extent', () => {
    const tree = track(
      TestRenderer.create(
        <Snapper horizontal>
          <Card testID="card" $align="end" />
        </Snapper>
      )
    );
    const host = tree.root.findByType(ScrollView);
    scrollerLayout(host);
    // end of a 200-wide card at x=700 is 900; viewport 300 → offset 600,
    // which is exactly the scrollable extent (content 900 - viewport 300).
    cardLayout(findCards(tree)[0], 700);
    expect(tree.root.findByType(ScrollView).props.snapToOffsets).toEqual([600]);
  });

  it('scroll-snap-stop: always sets disableIntervalMomentum on the scroller', () => {
    const Stopper = styled.View`
      width: 200px;
      scroll-snap-align: start;
      scroll-snap-stop: always;
    `;
    const tree = track(
      TestRenderer.create(
        <Snapper horizontal>
          <Stopper testID="card" />
        </Snapper>
      )
    );
    const host = tree.root.findByType(ScrollView);
    scrollerLayout(host);
    cardLayout(findCards(tree)[0], 0);
    const props = tree.root.findByType(ScrollView).props;
    expect(props.snapToOffsets).toEqual([0]);
    expect(props.disableIntervalMomentum).toBe(true);
  });

  it('user-supplied snapToOffsets win over derived ones', () => {
    const tree = track(
      TestRenderer.create(
        <Snapper horizontal snapToOffsets={[0, 123]}>
          <Card testID="card" />
        </Snapper>
      )
    );
    const host = tree.root.findByType(ScrollView);
    scrollerLayout(host);
    cardLayout(findCards(tree)[0], 200);
    expect(tree.root.findByType(ScrollView).props.snapToOffsets).toEqual([0, 123]);
  });

  it('no aligned children leaves the paging approximation untouched', () => {
    const Plain = styled.View`
      width: 200px;
    `;
    const tree = track(
      TestRenderer.create(
        <Snapper horizontal>
          <Plain testID="card" />
        </Snapper>
      )
    );
    const host = tree.root.findByType(ScrollView);
    scrollerLayout(host);
    // The plain child composes no layout listener; nothing registers.
    expect(findCards(tree)[0].props.onLayout).toBeUndefined();
    const props = tree.root.findByType(ScrollView).props;
    expect(props.snapToOffsets).toBeUndefined();
    expect(props.pagingEnabled).toBe(true);
  });

  it('an unmounting child drops its offset', () => {
    function Demo({ count }: { count: number }) {
      return (
        <Snapper horizontal>
          {Array.from({ length: count }, (_, i) => (
            <Card key={i} testID="card" />
          ))}
        </Snapper>
      );
    }
    const tree = track(TestRenderer.create(<Demo count={2} />));
    const host = tree.root.findByType(ScrollView);
    scrollerLayout(host);
    const cards = findCards(tree);
    cardLayout(cards[0], 0);
    cardLayout(cards[1], 200);
    expect(tree.root.findByType(ScrollView).props.snapToOffsets).toEqual([0, 200]);
    act(() => {
      tree.update(<Demo count={1} />);
    });
    expect(tree.root.findByType(ScrollView).props.snapToOffsets).toEqual([0]);
  });

  it('detaches from previous scroller and re-registers on new scroller when scrollTimeline swaps', () => {
    const { DEFAULT_NATIVE_STYLE, NativeStyleContext } =
      require('../NativeStyleContext') as typeof import('../NativeStyleContext');
    const { createScrollTimelineEntry, useSnapTargetRegistration } =
      require('../scrollTimeline') as typeof import('../scrollTimeline');
    const first = createScrollTimelineEntry('x')!;
    const second = createScrollTimelineEntry('x')!;
    const target = { align: 'start', childId: 'c1', stop: false };

    function Child() {
      const props = useSnapTargetRegistration(target, { testID: 'snap-child' });
      return React.createElement(View, props);
    }

    const tree = track(
      TestRenderer.create(
        React.createElement(
          NativeStyleContext.Provider,
          { value: { ...DEFAULT_NATIVE_STYLE, scrollTimeline: { named: {}, nearest: first } } },
          React.createElement(Child)
        )
      )
    );
    const child = tree.root.findByProps({ testID: 'snap-child' });
    cardLayout(child, 100);
    expect(first.snapTargets.targets.size).toBe(1);
    expect(second.snapTargets.targets.size).toBe(0);

    act(() => {
      tree.update(
        React.createElement(
          NativeStyleContext.Provider,
          { value: { ...DEFAULT_NATIVE_STYLE, scrollTimeline: { named: {}, nearest: second } } },
          React.createElement(Child)
        )
      );
    });
    expect(first.snapTargets.targets.size).toBe(0);
    expect(second.snapTargets.targets.size).toBe(1);
  });

  it('clears inactive-axis snapped state in commit phase when horizontal flips without updating during render', () => {
    const BothSnapper = styled.ScrollView`
      scroll-snap-type: both mandatory;
    `;
    const SnappedCard = styled.View`
      width: 200px;
      height: 100px;
      scroll-snap-align: start;
      opacity: 1;
      &:snapped {
        opacity: 0.5;
      }
    `;

    function Demo({ horizontal }: { horizontal: boolean }) {
      return (
        <BothSnapper horizontal={horizontal}>
          <SnappedCard testID="card" />
        </BothSnapper>
      );
    }

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const tree = track(TestRenderer.create(<Demo horizontal={false} />));
      const host = tree.root.findByType(ScrollView);
      act(() => {
        host.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 300, height: 300 } } });
        host.props.onContentSizeChange(900, 900);
        findCards(tree)[0].props.onLayout({
          nativeEvent: { layout: { x: 0, y: 0, width: 200, height: 100 } },
        });
        host.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: 0, y: 0 } } });
      });

      const flatBefore = Object.assign(
        {},
        ...(Array.isArray(findCards(tree)[0].props.style)
          ? findCards(tree)[0].props.style.flat(Infinity).filter(Boolean)
          : [findCards(tree)[0].props.style])
      );
      expect(flatBefore.opacity).toBe(0.5);

      errorSpy.mockClear();
      act(() => {
        tree.update(<Demo horizontal={true} />);
      });

      const renderUpdateWarnings = errorSpy.mock.calls.filter(args =>
        args.some(a => typeof a === 'string' && a.includes('Cannot update a component'))
      );
      expect(renderUpdateWarnings).toEqual([]);
    } finally {
      errorSpy.mockRestore();
    }
  });
});
