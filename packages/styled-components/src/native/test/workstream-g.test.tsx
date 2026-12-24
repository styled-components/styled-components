/**
 * Workstream G tests: scroll-padding / scroll-margin, sticky top inset
 * & consecutive push-off, named view timelines + view-timeline-inset,
 * and :snapped / :snapped-x / :snapped-y state tracking.
 *
 * Spec sources (W3C webref ed/css snapshot):
 * - css-scroll-snap-1: scroll-padding, scroll-margin
 * - css-scroll-snap-2: :snapped, :snapped-x, :snapped-y
 * - css-position-3: position: sticky top inset & sibling push-off
 * - scroll-animations-1: view-timeline, view-timeline-name,
 *   view-timeline-axis, view-timeline-inset
 */
import React from 'react';
import { Animated, ScrollView, View } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { resetNativeStyleCache, toNativeStyles } from '../../models/compileNative';
import {
  viewTimelineAxisLonghand,
  viewTimelineInsetLonghand,
  viewTimelineNameLonghand,
  viewTimelineShorthand,
} from '../animation/parse-shorthand';
import type { AnimationDescriptor } from '../animation/types';
import { resetResponsiveCache } from '../responsive';
import { FixedPortal, FixedPortalHost } from '../fixedPortal';
import { DEFAULT_NATIVE_STYLE, NativeStyleContext } from '../NativeStyleContext';
import {
  buildScrollProgressNode,
  createScrollTimelineEntry,
  registerViewTimeline,
  resolveTimelineEntry,
  type ScrollTimelineEntry,
  scrollTimelineKey,
  setSnappedChild,
  unregisterViewTimeline,
  updateSnappedState,
  useIsSnapped,
  useScrollTimelinePublisher,
  useSnapOffsets,
  useSnapTargetRegistration,
  useStickyPosition,
} from '../scrollTimeline';
import { resetWarningsForTest } from '../transform/dev';
import { transformDecl } from '../transform/index';
import '../transform/shorthands.register';
import { tokenize } from '../transform/tokenize';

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

function scrollEvent(y: number, contentH = 2000, viewportH = 500) {
  return {
    nativeEvent: {
      contentOffset: { x: 0, y },
      contentSize: { height: contentH, width: 300 },
      layoutMeasurement: { height: viewportH, width: 300 },
    },
  };
}

function layoutEvent(y: number, height = 40, x = 0, width = 300) {
  return { nativeEvent: { layout: { height, width, x, y } } };
}

function flatStyle(node: any): any[] {
  const style = node.props.style;
  return (Array.isArray(style) ? style.flat(Infinity) : [style]).filter(Boolean);
}

function valueOf(node: any): number | null {
  if (typeof node === 'number') return node;
  if (node !== null && typeof node === 'object' && typeof node.__getValue === 'function') {
    return node.__getValue();
  }
  return null;
}

function opacityOf(node: any): number | null {
  for (const layer of flatStyle(node)) {
    const v = valueOf(layer.opacity);
    if (v !== null) return v;
  }
  return null;
}

function translateYOf(node: any): number | null {
  for (const layer of flatStyle(node)) {
    if (Array.isArray(layer.transform)) {
      for (const t of layer.transform) {
        if (t && typeof t === 'object' && 'translateY' in t) {
          return valueOf(t.translateY);
        }
      }
    }
  }
  return null;
}

function makeViewDescriptor(over: Partial<AnimationDescriptor> = {}): AnimationDescriptor {
  return {
    composition: 'replace',
    delayMs: 0,
    direction: 'normal',
    durationMs: 0,
    fillMode: 'both',
    iterationCount: 1,
    name: 'reveal',
    playState: 'running',
    rangeEnd: 'normal',
    rangeStart: 'normal',
    timeline: { axis: 'block', inset: null, kind: 'view' },
    timingFunction: { kind: 'keyword', name: 'linear' } as any,
    ...over,
  } as AnimationDescriptor;
}

describe('scroll-padding and scroll-margin (CSS Scroll Snap 1)', () => {
  it('parses 1/2/3/4-value scroll-padding shorthands into __scScrollPadding', () => {
    expect(transformDecl('scroll-padding', '12px')).toEqual({
      __scScrollPadding: { bottom: 12, left: 12, right: 12, top: 12 },
    });
    expect(transformDecl('scroll-padding', '10px 20px')).toEqual({
      __scScrollPadding: { bottom: 10, left: 20, right: 20, top: 10 },
    });
    expect(transformDecl('scroll-padding', '10px 20px 30px')).toEqual({
      __scScrollPadding: { bottom: 30, left: 20, right: 20, top: 10 },
    });
    expect(transformDecl('scroll-padding', '1px 2px 3px 4px')).toEqual({
      __scScrollPadding: { bottom: 3, left: 4, right: 2, top: 1 },
    });
    expect(transformDecl('scroll-padding', 'auto')).toEqual({
      __scScrollPadding: { bottom: 0, left: 0, right: 0, top: 0 },
    });
    expect(transformDecl('scroll-padding', '0')).toEqual({
      __scScrollPadding: { bottom: 0, left: 0, right: 0, top: 0 },
    });
  });

  it('rejects negative values on scroll-padding', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(transformDecl('scroll-padding', '-10px')).toEqual({});
    expect(transformDecl('scroll-padding-top', '-5px')).toEqual({});
    expect(warnSpy).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });

  it('parses physical and logical scroll-padding longhands', () => {
    expect(transformDecl('scroll-padding-top', '16px')).toEqual({
      __scScrollPadding: { top: 16 },
    });
    expect(transformDecl('scroll-padding-right', '12px')).toEqual({
      __scScrollPadding: { right: 12 },
    });
    expect(transformDecl('scroll-padding-bottom', '8px')).toEqual({
      __scScrollPadding: { bottom: 8 },
    });
    expect(transformDecl('scroll-padding-left', '4px')).toEqual({
      __scScrollPadding: { left: 4 },
    });
    expect(transformDecl('scroll-padding-block', '10px 20px')).toEqual({
      __scScrollPadding: { bottom: 20, top: 10 },
    });
    expect(transformDecl('scroll-padding-inline', '5px 15px')).toEqual({
      __scScrollPadding: { left: 5, right: 15 },
    });
    expect(transformDecl('scroll-padding-block-start', '11px')).toEqual({
      __scScrollPadding: { top: 11 },
    });
    expect(transformDecl('scroll-padding-block-end', '13px')).toEqual({
      __scScrollPadding: { bottom: 13 },
    });
    expect(transformDecl('scroll-padding-inline-start', '17px')).toEqual({
      __scScrollPadding: { left: 17 },
    });
    expect(transformDecl('scroll-padding-inline-end', '19px')).toEqual({
      __scScrollPadding: { right: 19 },
    });
  });

  it('parses scroll-margin shorthands and longhands including negative lengths', () => {
    expect(transformDecl('scroll-margin', '8px')).toEqual({
      __scScrollMargin: { bottom: 8, left: 8, right: 8, top: 8 },
    });
    expect(transformDecl('scroll-margin', '-4px 12px')).toEqual({
      __scScrollMargin: { bottom: -4, left: 12, right: 12, top: -4 },
    });
    expect(transformDecl('scroll-margin-top', '6px')).toEqual({
      __scScrollMargin: { top: 6 },
    });
    expect(transformDecl('scroll-margin-right', '7px')).toEqual({
      __scScrollMargin: { right: 7 },
    });
    expect(transformDecl('scroll-margin-bottom', '9px')).toEqual({
      __scScrollMargin: { bottom: 9 },
    });
    expect(transformDecl('scroll-margin-left', '10px')).toEqual({
      __scScrollMargin: { left: 10 },
    });
    expect(transformDecl('scroll-margin-block', '5px 15px')).toEqual({
      __scScrollMargin: { bottom: 15, top: 5 },
    });
    expect(transformDecl('scroll-margin-inline', '3px 9px')).toEqual({
      __scScrollMargin: { left: 3, right: 9 },
    });
    expect(transformDecl('scroll-margin-block-start', '2px')).toEqual({
      __scScrollMargin: { top: 2 },
    });
    expect(transformDecl('scroll-margin-block-end', '4px')).toEqual({
      __scScrollMargin: { bottom: 4 },
    });
    expect(transformDecl('scroll-margin-inline-start', '6px')).toEqual({
      __scScrollMargin: { left: 6 },
    });
    expect(transformDecl('scroll-margin-inline-end', '8px')).toEqual({
      __scScrollMargin: { right: 8 },
    });
  });

  it('applies scroller scrollPadding and child scrollMargin to snapToOffsets (start, end, center)', () => {
    const entry = createScrollTimelineEntry('inline')!;
    entry.viewportW = 300;
    entry.extentX = 900;

    let capturedProps: Record<string, unknown> = {};

    function Child({
      align,
      margin,
      x,
    }: {
      align: string;
      margin: { bottom: number; left: number; right: number; top: number };
      x: number;
    }) {
      const props = useSnapTargetRegistration(
        { align, margin, stop: false },
        { testID: `child-${align}` }
      );
      return <View {...props} />;
    }

    function Scroller({
      children,
      padding,
    }: {
      children: React.ReactNode;
      padding: { bottom: number; left: number; right: number; top: number };
    }) {
      const props = useSnapOffsets(true, entry, { horizontal: true }, padding);
      capturedProps = props;
      return (
        <NativeStyleContext.Provider
          value={{ ...DEFAULT_NATIVE_STYLE, scrollTimeline: { named: {}, nearest: entry } }}
        >
          <ScrollView {...props}>{children}</ScrollView>
        </NativeStyleContext.Provider>
      );
    }

    const padding = { bottom: 0, left: 20, right: 10, top: 0 };
    const tree = track(
      TestRenderer.create(
        <Scroller padding={padding}>
          <Child align="start" margin={{ bottom: 0, left: 15, right: 5, top: 0 }} x={200} />
          <Child align="center" margin={{ bottom: 0, left: 10, right: 30, top: 0 }} x={400} />
          <Child align="end" margin={{ bottom: 0, left: 5, right: 25, top: 0 }} x={600} />
        </Scroller>
      )
    );

    const startNode = tree.root.findByProps({ testID: 'child-start' });
    const centerNode = tree.root.findByProps({ testID: 'child-center' });
    const endNode = tree.root.findByProps({ testID: 'child-end' });

    act(() => {
      startNode.props.onLayout(layoutEvent(0, 100, 200, 100));
      centerNode.props.onLayout(layoutEvent(0, 100, 400, 100));
      endNode.props.onLayout(layoutEvent(0, 100, 600, 100));
    });

    // start: pos(200) - marginStart(15) - paddingStart(20) = 165
    // center: pos(400) + size/2(50) - viewport/2(150) + (marginEnd(30) - marginStart(10))/2 + (paddingEnd(10) - paddingStart(20))/2
    //       = 300 + 10 - 5 = 305
    // end: pos(600) + size(100) - viewport(300) + marginEnd(25) + paddingEnd(10) = 435
    expect(capturedProps.snapToOffsets).toEqual([165, 305, 435]);
  });

  it('updates entry.scrollPadding on non-snapping scrollers and resets to zero when removed', () => {
    const entry = createScrollTimelineEntry('block')!;
    entry.viewportH = 500;
    entry.extentY = 1500;

    function Scroller({
      padding,
    }: {
      padding?: { bottom: number; left: number; right: number; top: number };
    }) {
      useSnapOffsets(false, entry, {}, padding);
      return null;
    }

    const tree = track(
      TestRenderer.create(<Scroller padding={{ bottom: 10, left: 0, right: 0, top: 40 }} />)
    );
    expect(entry.scrollPadding).toEqual({ bottom: 10, left: 0, right: 0, top: 40 });

    const desc = makeViewDescriptor({
      timeline: { axis: 'block', inset: 'auto', kind: 'view' },
    });
    const subject = { height: 100, width: 300, x: 0, y: 600 };
    const node = buildScrollProgressNode(desc, entry, 'block', subject);
    expect(node).not.toBeNull();
    // autoStart = top(40), autoEnd = bottom(10) -> coverStart = 600 - 500 + 10 = 110
    (entry.offsetY as Animated.Value).setValue(110);
    expect(valueOf(node)).toBeCloseTo(0);

    act(() => {
      tree.update(<Scroller padding={undefined} />);
    });
    expect(entry.scrollPadding).toEqual({ bottom: 0, left: 0, right: 0, top: 0 });
  });

  it('removes stale snap offset immediately when scroll-snap-align is removed', () => {
    const entry = createScrollTimelineEntry('inline')!;
    entry.viewportW = 300;
    entry.extentX = 900;

    let capturedProps: Record<string, unknown> = {};

    function Child({ align }: { align?: string }) {
      const target = align !== undefined ? { align, stop: false } : undefined;
      const props = useSnapTargetRegistration(target, { testID: 'snap-child' });
      return <View {...props} />;
    }

    function Scroller({ align }: { align?: string }) {
      const props = useSnapOffsets(true, entry, { horizontal: true });
      capturedProps = props;
      return (
        <NativeStyleContext.Provider
          value={{ ...DEFAULT_NATIVE_STYLE, scrollTimeline: { named: {}, nearest: entry } }}
        >
          <ScrollView {...props}>
            <Child align={align} />
          </ScrollView>
        </NativeStyleContext.Provider>
      );
    }

    const tree = track(TestRenderer.create(<Scroller align="start" />));
    act(() => {
      tree.root.findByProps({ testID: 'snap-child' }).props.onLayout(layoutEvent(0, 100, 200, 100));
    });
    expect(capturedProps.snapToOffsets).toEqual([200]);

    act(() => {
      tree.update(<Scroller align={undefined} />);
    });
    expect(capturedProps.snapToOffsets).toBeUndefined();
    expect(entry.snapTargets.targets.size).toBe(0);
  });
});

describe('position: sticky top inset and consecutive push-off (CSS Position 3)', () => {
  function mountStickyHarness(
    items: Array<{ id: string; height: number; top: number; y: number }>
  ) {
    const entry = createScrollTimelineEntry('block')!;
    entry.viewportH = 500;
    entry.extentY = 1500;
    const clones = new Map<string, any>();
    const inFlow = new Map<string, any>();

    function StickyItem({ height, id, top }: { height: number; id: string; top: number }) {
      const sticky = useStickyPosition(true, top);
      const composed = sticky.compose({ testID: id });
      const baseStyle = { height };
      sticky.register(View, composed, baseStyle, null as any);
      return <View {...composed} style={sticky.layer ? [baseStyle, sticky.layer] : baseStyle} />;
    }

    function OverlayProbe() {
      const [, force] = React.useState(0);
      React.useEffect(() => {
        const listener = () => force(n => n + 1);
        entry.stickyClones.listeners.add(listener);
        return () => {
          entry.stickyClones.listeners.delete(listener);
        };
      }, []);
      return <View testID="overlay">{Array.from(entry.stickyClones.clones.values())}</View>;
    }

    const tree = track(
      TestRenderer.create(
        <NativeStyleContext.Provider
          value={{ ...DEFAULT_NATIVE_STYLE, scrollTimeline: { named: {}, nearest: entry } }}
        >
          <View>
            {items.map(it => (
              <StickyItem height={it.height} id={it.id} key={it.id} top={it.top} />
            ))}
          </View>
          <OverlayProbe />
        </NativeStyleContext.Provider>
      )
    );

    for (const it of items) {
      const nodes = tree.root.findAllByProps({ testID: it.id });
      const flowNode = nodes.find(n => typeof n.props.onLayout === 'function');
      act(() => {
        flowNode!.props.onLayout(layoutEvent(it.y, it.height, 0, 300));
      });
    }

    const overlay = tree.root.findByProps({ testID: 'overlay' });
    for (const it of items) {
      const nodes = overlay.findAllByProps({ testID: it.id });
      clones.set(it.id, nodes[0] ?? null);
      const flowNodes = tree.root.findAllByProps({ testID: it.id });
      inFlow.set(
        it.id,
        flowNodes.find(n => typeof n.props.onLayout === 'function')
      );
    }

    return { clones, entry, inFlow, tree };
  }

  it('honors sticky top inset for crossover threshold and pinned clone position', () => {
    const { clones, entry, inFlow } = mountStickyHarness([
      { height: 40, id: 'header', top: 20, y: 100 },
    ]);

    const clone = clones.get('header');
    expect(clone).not.toBeNull();
    const pin = flatStyle(clone).find((l: any) => l.position === 'absolute');
    expect(pin).toMatchObject({ position: 'absolute', top: 20 });

    // Crossover threshold is layoutY(100) - stickyTop(20) = 80.
    act(() => {
      (entry.offsetY as Animated.Value).setValue(70);
      (entry.offsetYNative as Animated.Value).setValue(70);
    });
    expect(opacityOf(inFlow.get('header'))).toBe(1);
    expect(opacityOf(clone)).toBe(0);

    act(() => {
      (entry.offsetY as Animated.Value).setValue(85);
      (entry.offsetYNative as Animated.Value).setValue(85);
    });
    expect(opacityOf(inFlow.get('header'))).toBe(0);
    expect(opacityOf(clone)).toBe(1);
  });

  it('pushes header i up smoothly via translateY when header i+1 approaches', () => {
    // Header A at y=100 height=40 top=10; Header B at y=300 height=40 top=10.
    // Push range for A: [300 - 40 - 10, 300 - 10] = [250, 290].
    const { entry, tree } = mountStickyHarness([
      { height: 40, id: 'a', top: 10, y: 100 },
      { height: 40, id: 'b', top: 10, y: 300 },
    ]);

    const getCloneA = () =>
      tree.root.findByProps({ testID: 'overlay' }).findAllByProps({ testID: 'a' })[0];
    const getCloneB = () =>
      tree.root.findByProps({ testID: 'overlay' }).findAllByProps({ testID: 'b' })[0];

    act(() => {
      (entry.offsetYNative as Animated.Value).setValue(200);
    });
    expect(translateYOf(getCloneA())).toBe(0);

    act(() => {
      (entry.offsetYNative as Animated.Value).setValue(270);
    });
    expect(translateYOf(getCloneA())).toBeCloseTo(-20);

    act(() => {
      (entry.offsetYNative as Animated.Value).setValue(290);
    });
    expect(translateYOf(getCloneA())).toBeCloseTo(-40);

    // Last header has no sibling pushing it off.
    expect(translateYOf(getCloneB())).toBeNull();
  });
});

describe('named view-timeline and view-timeline-inset (Scroll-driven Animations L1)', () => {
  it('parses view-timeline-name, -axis, -inset, and view-timeline shorthand', () => {
    expect(viewTimelineNameLonghand(tokenize('--card-reveal'))).toEqual({
      viewTimelineName: '--card-reveal',
    });
    expect(viewTimelineNameLonghand(tokenize('none'))).toEqual({
      viewTimelineName: 'none',
    });
    expect(viewTimelineNameLonghand(tokenize('--a, --b'))).toEqual({
      viewTimelineName: ['--a', '--b'],
    });

    expect(viewTimelineAxisLonghand(tokenize('inline'))).toEqual({
      viewTimelineAxis: 'inline',
    });
    expect(viewTimelineAxisLonghand(tokenize('x, y'))).toEqual({
      viewTimelineAxis: ['x', 'y'],
    });

    expect(viewTimelineInsetLonghand(tokenize('20px'))).toEqual({
      viewTimelineInset: '20px',
    });
    expect(viewTimelineInsetLonghand(tokenize('10px 30px'))).toEqual({
      viewTimelineInset: '10px 30px',
    });
    expect(viewTimelineInsetLonghand(tokenize('auto 10%'))).toEqual({
      viewTimelineInset: 'auto 10%',
    });

    expect(viewTimelineShorthand(tokenize('--hero'))).toEqual({
      viewTimelineAxis: 'block',
      viewTimelineInset: 'auto',
      viewTimelineName: '--hero',
    });
    expect(viewTimelineShorthand(tokenize('--hero x 20px 10%'))).toEqual({
      viewTimelineAxis: 'x',
      viewTimelineInset: '20px 10%',
      viewTimelineName: '--hero',
    });
    expect(viewTimelineShorthand(tokenize('--hero 20px y'))).toEqual({
      viewTimelineAxis: 'y',
      viewTimelineInset: '20px',
      viewTimelineName: '--hero',
    });
  });

  it('registers viewTimeline* through transformDecl', () => {
    expect(transformDecl('view-timeline', '--card x 10px')).toEqual({
      viewTimelineAxis: 'x',
      viewTimelineInset: '10px',
      viewTimelineName: '--card',
    });
    expect(transformDecl('view-timeline-name', '--card')).toEqual({
      viewTimelineName: '--card',
    });
    expect(transformDecl('view-timeline-axis', 'y')).toEqual({
      viewTimelineAxis: 'y',
    });
    expect(transformDecl('view-timeline-inset', '15px 25px')).toEqual({
      viewTimelineInset: '15px 25px',
    });
  });

  it('applies view-timeline-inset to shrink/expand scrollport visibility bounds without warning', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    const entry = createScrollTimelineEntry('block')!;
    entry.extentY = 1500;
    entry.viewportH = 500;
    const subject = { height: 100, width: 300, x: 0, y: 600 };

    // inset: 50px shrinks visibility range from [0, 500] to [50, 450].
    // Cover start = 600 - 500 + 50 = 150.
    // Cover end = 600 + 100 - 50 = 650.
    const desc = makeViewDescriptor({
      timeline: { axis: 'block', inset: '50px', kind: 'view' },
    });
    const resolved = resolveTimelineEntry(desc, { named: {}, nearest: entry });
    expect(resolved).not.toBeNull();
    expect(warnSpy).not.toHaveBeenCalled();

    const node = buildScrollProgressNode(desc, entry, 'block', subject);
    expect(node).not.toBeNull();

    (entry.offsetY as Animated.Value).setValue(150);
    expect(valueOf(node)).toBeCloseTo(0);
    (entry.offsetY as Animated.Value).setValue(400);
    expect(valueOf(node)).toBeCloseTo(0.5);
    (entry.offsetY as Animated.Value).setValue(650);
    expect(valueOf(node)).toBeCloseTo(1);

    // Percent inset: 10% 20% of 500 = start 50, end 100.
    // Cover start = 600 - 500 + 100 = 200; cover end = 600 + 100 - 50 = 650.
    const pctDesc = makeViewDescriptor({
      timeline: { axis: 'block', inset: '10% 20%', kind: 'view' },
    });
    const pctNode = buildScrollProgressNode(pctDesc, entry, 'block', subject);
    (entry.offsetY as Animated.Value).setValue(200);
    expect(valueOf(pctNode)).toBeCloseTo(0);
    (entry.offsetY as Animated.Value).setValue(650);
    expect(valueOf(pctNode)).toBeCloseTo(1);

    // Key includes inset so changing inset rebuilds the progress node.
    expect(scrollTimelineKey(desc, entry, 'block', subject)).not.toBe(
      scrollTimelineKey(makeViewDescriptor(), entry, 'block', subject)
    );

    warnSpy.mockRestore();
  });

  it('resolves animation-timeline: --my-view against named view timelines on the scroller entry', () => {
    const entry = createScrollTimelineEntry('block')!;
    entry.extentY = 1500;
    entry.viewportH = 500;
    const subject = { height: 100, width: 300, x: 0, y: 600 };

    registerViewTimeline(entry, '--my-view', {
      axis: 'block',
      inset: '50px',
      subject,
    });

    const desc = makeViewDescriptor({
      timeline: { kind: 'named', name: '--my-view' },
    });
    const resolved = resolveTimelineEntry(desc, { named: {}, nearest: entry });
    expect(resolved).toEqual({ axis: 'block', entry });

    const node = buildScrollProgressNode(desc, entry, 'block');
    expect(node).not.toBeNull();
    (entry.offsetY as Animated.Value).setValue(150);
    expect(valueOf(node)).toBeCloseTo(0);
    (entry.offsetY as Animated.Value).setValue(400);
    expect(valueOf(node)).toBeCloseTo(0.5);
    (entry.offsetY as Animated.Value).setValue(650);
    expect(valueOf(node)).toBeCloseTo(1);

    unregisterViewTimeline(entry, '--my-view');
    expect(resolveTimelineEntry(desc, { named: {}, nearest: entry })).toBeNull();
  });

  it('notifies subscribers when named view timelines register, change, or unregister', () => {
    let entryRef: ScrollTimelineEntry | null = null;
    const desc = makeViewDescriptor({
      timeline: { kind: 'named', name: '--late-view' },
    });
    let resolvedEntry: ReturnType<typeof resolveTimelineEntry> = null;
    let followerRenders = 0;

    function Follower() {
      followerRenders++;
      const timelines = React.useContext(NativeStyleContext).scrollTimeline;
      resolvedEntry = resolveTimelineEntry(desc, timelines);
      return null;
    }

    function Publisher({ children }: { children: React.ReactNode }) {
      const outer = React.useContext(NativeStyleContext);
      const [props, scrollTimeline, entry] = useScrollTimelinePublisher(true, undefined, {});
      entryRef = entry;
      const nextValue = React.useMemo(
        () => (scrollTimeline !== null ? { ...outer, scrollTimeline } : outer),
        [outer, scrollTimeline]
      );
      return (
        <NativeStyleContext.Provider value={nextValue}>
          <ScrollView {...props}>{children}</ScrollView>
        </NativeStyleContext.Provider>
      );
    }

    track(
      TestRenderer.create(
        <Publisher>
          <Follower />
        </Publisher>
      )
    );

    expect(entryRef).not.toBeNull();
    expect(resolvedEntry).toBeNull();
    const initialRenders = followerRenders;

    const subject = { height: 100, width: 300, x: 0, y: 600 };
    act(() => {
      registerViewTimeline(entryRef!, '--late-view', {
        axis: 'block',
        inset: null,
        subject,
      });
    });
    expect(followerRenders).toBeGreaterThan(initialRenders);
    expect(resolvedEntry).toEqual({ axis: 'block', entry: entryRef });

    // Re-registering an identical spec does not bump listeners again.
    const afterRegister = followerRenders;
    act(() => {
      registerViewTimeline(entryRef!, '--late-view', {
        axis: 'block',
        inset: null,
        subject: { ...subject },
      });
    });
    expect(followerRenders).toBe(afterRegister);

    act(() => {
      unregisterViewTimeline(entryRef!, '--late-view');
    });
    expect(followerRenders).toBeGreaterThan(afterRegister);
    expect(resolvedEntry).toBeNull();
  });
});

describe(':snapped / :snapped-x / :snapped-y state tracking (CSS Scroll Snap 2)', () => {
  it('tracks settled snap child key per axis and notifies useIsSnapped subscribers', () => {
    const entry = createScrollTimelineEntry('inline')!;
    entry.viewportW = 300;
    entry.extentX = 900;
    entry.viewportH = 400;
    entry.extentY = 800;

    entry.snapTargets.targets.set(
      {},
      {
        align: 'start',
        childId: 'card-a',
        h: 200,
        stop: false,
        w: 200,
        x: 0,
        y: 0,
      }
    );
    entry.snapTargets.targets.set(
      {},
      {
        align: 'start',
        childId: 'card-b',
        h: 200,
        stop: false,
        w: 200,
        x: 200,
        y: 250,
      }
    );

    const results: Record<string, boolean> = {};
    function Probe({ axis, id, name }: { axis?: 'x' | 'y' | 'both'; id: string; name: string }) {
      results[name] = useIsSnapped(id, axis);
      return null;
    }

    track(
      TestRenderer.create(
        <NativeStyleContext.Provider
          value={{ ...DEFAULT_NATIVE_STYLE, scrollTimeline: { named: {}, nearest: entry } }}
        >
          <Probe axis="x" id="card-a" name="ax" />
          <Probe axis="x" id="card-b" name="bx" />
          <Probe axis="y" id="card-b" name="by" />
          <Probe id="card-b" name="bboth" />
        </NativeStyleContext.Provider>
      )
    );

    expect(results).toEqual({ ax: false, bboth: false, bx: false, by: false });

    act(() => {
      updateSnappedState(entry, 'x', 200, 300, 900);
    });
    expect(results).toEqual({ ax: false, bboth: true, bx: true, by: false });

    act(() => {
      updateSnappedState(entry, 'x', 0, 300, 900);
    });
    expect(results).toEqual({ ax: true, bboth: false, bx: false, by: false });

    act(() => {
      setSnappedChild(entry, 'y', 'card-b');
    });
    expect(results).toEqual({ ax: true, bboth: true, bx: false, by: true });

    act(() => {
      setSnappedChild(entry, 'y', null);
    });
    expect(results).toEqual({ ax: true, bboth: false, bx: false, by: false });
  });

  it('merges partial scroll-padding and scroll-margin edge longhands', () => {
    const compiled = toNativeStyles(
      `
        scroll-padding-top: 12px;
        scroll-padding-left: 8px;
        scroll-margin-right: 6px;
        scroll-margin-bottom: 10px;
      `,
      {} as any
    );
    expect(compiled.scrollPadding).toEqual({ bottom: 0, left: 8, right: 0, top: 12 });
    expect(compiled.scrollMargin).toEqual({ bottom: 10, left: 0, right: 6, top: 0 });
  });

  it('shares NativeStyleContext via globalThis Symbol.for key', () => {
    const sym = Symbol.for('styled-components.native.styleContext');
    expect((globalThis as Record<symbol, unknown>)[sym]).toBe(NativeStyleContext);
  });

  it('exposes useSnappedMask returning bitmask for x (1), y (2), both (3)', () => {
    const { useSnappedMask } = require('../scrollTimeline') as {
      useSnappedMask: (childId: string) => number;
    };
    const entry = createScrollTimelineEntry('inline')!;
    let mask = -1;
    function Probe() {
      mask = useSnappedMask('c1');
      return null;
    }
    track(
      TestRenderer.create(
        <NativeStyleContext.Provider
          value={{ ...DEFAULT_NATIVE_STYLE, scrollTimeline: { named: {}, nearest: entry } }}
        >
          <Probe />
        </NativeStyleContext.Provider>
      )
    );
    expect(mask).toBe(0);
    act(() => setSnappedChild(entry, 'x', 'c1'));
    expect(mask).toBe(1);
    act(() => setSnappedChild(entry, 'y', 'c1'));
    expect(mask).toBe(3);
    act(() => setSnappedChild(entry, 'x', null));
    expect(mask).toBe(2);
  });
});

describe('FixedPortalHost overlay render isolation', () => {
  it('does not re-render FixedPortalHost or siblings when a FixedPortal mounts, updates, or unmounts', () => {
    let siblingRenders = 0;
    const Sibling = React.memo(function Sibling() {
      siblingRenders++;
      return <View testID="sibling" />;
    });

    function PortalDriver() {
      const [label, setLabel] = React.useState<string | null>(null);
      driverSetLabel = setLabel;
      return label !== null ? (
        <FixedPortal>
          <View testID={`portal-${label}`} />
        </FixedPortal>
      ) : null;
    }

    let driverSetLabel: React.Dispatch<React.SetStateAction<string | null>> = () => {};
    const tree = track(
      TestRenderer.create(
        <FixedPortalHost>
          <Sibling />
          <PortalDriver />
        </FixedPortalHost>
      )
    );

    const siblingAfterMount = siblingRenders;
    expect(
      tree.root.findAll(node => node.type === View && node.props.pointerEvents === 'box-none')
    ).toHaveLength(0);

    act(() => driverSetLabel('first'));
    const overlay = tree.root.find(
      node => node.type === View && node.props.pointerEvents === 'box-none'
    );
    expect(overlay.parent?.type).not.toBe(FixedPortalHost);
    expect((overlay.parent?.type as { name?: string }).name).toBe('FixedPortalOverlay');
    expect(tree.root.findAllByProps({ testID: 'portal-first' }).length).toBeGreaterThan(0);

    act(() => driverSetLabel('second'));
    expect(tree.root.findAllByProps({ testID: 'portal-second' }).length).toBeGreaterThan(0);

    act(() => driverSetLabel(null));
    expect(tree.root.findAllByProps({ testID: 'portal-second' })).toHaveLength(0);
    expect(
      tree.root.findAll(node => node.type === View && node.props.pointerEvents === 'box-none')
    ).toHaveLength(0);

    expect(siblingRenders).toBe(siblingAfterMount);
  });
});
