/**
 * Workstream F: Layout, Paint & Positioning Depth tests.
 *
 * Covers:
 * 1. Standalone background-image: url(...) and image-set(...) layers in polyfills.ts
 * 2. display: grid extensions (auto-fill/auto-fit minmax, unequal fr, mixed px+fr,
 *    grid-column start/end, grid-template-rows, computeGridItemWidth)
 * 3. Anchor positioning extensions (parentWidth/parentHeight bottom/right insets,
 *    logical sides, center, percentage, anchor-size logical + omitted keyword,
 *    position-area shorthand)
 * 4. visibility: hidden | visible | collapse polyfill
 * 5. FixedPortalHost / FixedPortal / useFixedPortalHost opt-in portal
 */
import React from 'react';
import { Image, PixelRatio, Text, View } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import styled from '../';
import {
  getAnchorRect,
  publishAnchorRect,
  resetAnchorsForTest,
  setAnchorRect,
} from '../anchorRegistry';
import { FixedPortal, FixedPortalHost, useFixedPortalHost } from '../fixedPortal';
import { applyBackgroundBlendModePolyfill, applyStylePolyfills } from '../polyfills';
import { resetResponsiveCache } from '../responsive';
import { transformDecl } from '../transform';
import { resetWarningsForTest } from '../transform/dev';
import { computeGridItemWidth, type GridTemplate } from '../transform/polyfills/grid';
import { buildResolver } from '../transform/polyfills/resolvers';

const baseEnv: any = {
  container: null,
  customProperties: null,
  direction: 'ltr',
  fontSize: 16,
  insets: { bottom: 0, left: 0, right: 0, top: 0 },
  lineHeight: 24,
  media: {
    colorScheme: 'light',
    fontScale: 1,
    height: 800,
    pixelRatio: 1,
    reduceMotion: false,
    width: 400,
  },
  rootFontSize: 16,
  theme: {},
};

let renderers: TestRenderer.ReactTestRenderer[] = [];
function track(r: TestRenderer.ReactTestRenderer) {
  renderers.push(r);
  return r;
}

beforeEach(() => {
  resetResponsiveCache();
  resetWarningsForTest();
  resetAnchorsForTest();
});

afterEach(() => {
  for (const r of renderers) {
    try {
      act(() => r.unmount());
    } catch {}
  }
  renderers = [];
});

// ──────────────────────────────────────────────────────────────────
//  1. Standalone background-image: url(...) and image-set(...)
// ──────────────────────────────────────────────────────────────────

describe('standalone background-image url() and image-set() (CSS Backgrounds & Values)', () => {
  it('renders an absolutely-positioned Image for standalone url() without background-blend-mode', () => {
    const props = {
      children: React.createElement(Text, { key: 'label' }, 'hello'),
      style: {
        backgroundColor: '#112233',
        backgroundImage: 'url("https://example.com/bg.png")',
        backgroundSize: 'contain',
        height: 200,
        width: 300,
      },
    };
    const out = applyStylePolyfills(props);
    expect(out).not.toBe(props);

    const wrapperStyle = out.style as Record<string, unknown>;
    expect(wrapperStyle.isolation).toBeUndefined();
    expect(wrapperStyle.backgroundColor).toBe('#112233');
    expect(wrapperStyle.backgroundImage).toBeUndefined();
    expect(wrapperStyle.experimental_backgroundImage).toBeUndefined();

    const [layers] = out.children as [React.ReactElement[], React.ReactNode];
    expect(layers).toHaveLength(1);
    const img = layers[0];
    expect(img.type).toBe(Image);
    expect((img.props as Record<string, unknown>).pointerEvents).toBe('none');
    expect((img.props as Record<string, unknown>).resizeMode).toBe('contain');
    expect((img.props as Record<string, unknown>).source).toEqual({
      uri: 'https://example.com/bg.png',
    });
    const imgStyle = (img.props as { style: Record<string, unknown> }).style;
    expect(imgStyle.position).toBe('absolute');
    expect(imgStyle.mixBlendMode).toBeUndefined();
  });

  it('returns input reference unchanged for standalone gradient-only backgroundImage', () => {
    const props = {
      children: null,
      style: {
        backgroundImage: 'linear-gradient(red, blue)',
        experimental_backgroundImage: 'linear-gradient(red, blue)',
      },
    };
    expect(applyStylePolyfills(props)).toBe(props);
  });

  it('selects the best image-set() candidate for PixelRatio.get() (x, dppx, dpi)', () => {
    const spy = jest.spyOn(PixelRatio, 'get').mockReturnValue(2);
    try {
      const props = {
        children: null,
        style: {
          backgroundImage:
            'image-set(url("https://example.com/1x.png") 1x, url("https://example.com/2x.png") 2x, url("https://example.com/3x.png") 3x)',
        },
      };
      const out = applyStylePolyfills(props);
      const [layers] = out.children as [React.ReactElement[], React.ReactNode];
      expect(layers).toHaveLength(1);
      expect((layers[0].props as { source: { uri: string } }).source.uri).toBe(
        'https://example.com/2x.png'
      );

      // dppx and dpi descriptors.
      const dppxOut = applyStylePolyfills({
        children: null,
        style: {
          backgroundImage:
            '-webkit-image-set("https://example.com/low.png" 96dpi, "https://example.com/hi.png" 2dppx)',
        },
      });
      const [dppxLayers] = dppxOut.children as [React.ReactElement[], React.ReactNode];
      expect((dppxLayers[0].props as { source: { uri: string } }).source.uri).toBe(
        'https://example.com/hi.png'
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('picks nearest higher density when no exact match exists in image-set()', () => {
    const spy = jest.spyOn(PixelRatio, 'get').mockReturnValue(2.5);
    try {
      const props = {
        children: null,
        style: {
          backgroundImage:
            'image-set("https://example.com/1x.png" 1x, "https://example.com/3x.png" 3x)',
        },
      };
      const out = applyStylePolyfills(props);
      const [layers] = out.children as [React.ReactElement[], React.ReactNode];
      expect((layers[0].props as { source: { uri: string } }).source.uri).toBe(
        'https://example.com/3x.png'
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('preserves blend behavior when backgroundBlendMode is present alongside image-set()', () => {
    const spy = jest.spyOn(PixelRatio, 'get').mockReturnValue(2);
    try {
      const props = {
        children: null,
        style: {
          backgroundBlendMode: 'multiply',
          backgroundColor: 'red',
          experimental_backgroundImage:
            'image-set("https://example.com/1x.png" 1x, "https://example.com/2x.png" 2x)',
        },
      };
      const out = applyBackgroundBlendModePolyfill(props);
      expect((out.style as Record<string, unknown>).isolation).toBe('isolate');
      const [layers] = out.children as [React.ReactElement[], React.ReactNode];
      expect(layers).toHaveLength(2);
      expect(layers[0].key).toBe('__sc_bg_blend_color');
      const blendWrapper = layers[1];
      expect((blendWrapper.props as { style: Record<string, unknown> }).style.mixBlendMode).toBe(
        'multiply'
      );
      const innerImg = (blendWrapper.props as { children: React.ReactElement }).children;
      expect((innerImg.props as { source: { uri: string } }).source.uri).toBe(
        'https://example.com/2x.png'
      );
    } finally {
      spy.mockRestore();
    }
  });
});

// ──────────────────────────────────────────────────────────────────
//  2. display: grid extensions
// ──────────────────────────────────────────────────────────────────

describe('display: grid extensions (CSS Grid 2)', () => {
  it('emits __scGridTemplate alongside __scGridColumns for static equal fr tracks', () => {
    expect(transformDecl('grid-template-columns', 'repeat(3, 1fr)')).toEqual({
      __scGridColumns: 3,
      __scGridTemplate: {
        kind: 'tracks',
        tracks: [
          { kind: 'fr', value: 1 },
          { kind: 'fr', value: 1 },
          { kind: 'fr', value: 1 },
        ],
      },
    });
  });

  it('parses repeat(auto-fill/auto-fit, minmax(<px>, 1fr))', () => {
    expect(transformDecl('grid-template-columns', 'repeat(auto-fill, minmax(120px, 1fr))')).toEqual(
      {
        __scGridTemplate: { kind: 'auto', minPx: 120, mode: 'auto-fill' },
      }
    );
    expect(transformDecl('grid-template-columns', 'repeat(auto-fit, minmax(100px, 1fr))')).toEqual({
      __scGridTemplate: { kind: 'auto', minPx: 100, mode: 'auto-fit' },
    });
  });

  it('parses unequal fr and mixed fixed px + fr tracks', () => {
    expect(transformDecl('grid-template-columns', '1fr 2fr')).toEqual({
      __scGridTemplate: {
        kind: 'tracks',
        tracks: [
          { kind: 'fr', value: 1 },
          { kind: 'fr', value: 2 },
        ],
      },
    });
    expect(transformDecl('grid-template-columns', '200px 1fr 2fr')).toEqual({
      __scGridTemplate: {
        kind: 'tracks',
        tracks: [
          { kind: 'px', value: 200 },
          { kind: 'fr', value: 1 },
          { kind: 'fr', value: 2 },
        ],
      },
    });
  });

  it('parses explicit grid-column: <start> / <end>, grid-column-start, and grid-column-end', () => {
    expect(transformDecl('grid-column', '1 / 3')).toEqual({
      __scGridColumnEnd: 3,
      __scGridColumnStart: 1,
      __scGridSpan: 2,
    });
    expect(transformDecl('grid-column', '2 / span 2')).toEqual({
      __scGridColumnStart: 2,
      __scGridSpan: 2,
    });
    expect(transformDecl('grid-column-start', '2')).toEqual({ __scGridColumnStart: 2 });
    expect(transformDecl('grid-column-end', '4')).toEqual({ __scGridColumnEnd: 4 });
    expect(transformDecl('grid-column-start', 'span 2')).toEqual({ __scGridSpan: 2 });
    expect(transformDecl('grid-column-end', 'span 3')).toEqual({ __scGridSpan: 3 });
  });

  it('parses fixed-px grid-template-rows and warns on unsupported row tracks', () => {
    expect(transformDecl('grid-template-rows', '40px 80px')).toEqual({ __scGridRows: [40, 80] });
    expect(transformDecl('grid-template-rows', 'repeat(2, 50px)')).toEqual({
      __scGridRows: [50, 50],
    });
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(transformDecl('grid-template-rows', 'auto 1fr')).toEqual({});
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  describe('computeGridItemWidth', () => {
    it('computes widths for auto-fill/auto-fit minmax templates', () => {
      const tpl: GridTemplate = { kind: 'auto', minPx: 100, mode: 'auto-fill' };
      // container 340, gap 10 -> floor((340+10)/(100+10)) = floor(3.18) = 3 cols.
      // single = (340 - 20) / 3 = 106.67.
      expect(computeGridItemWidth(tpl, 340, 10, 0, 1)).toBeCloseTo(106.67, 2);
      // span 2 = 2 * (320/3) + 10 = 223.33.
      expect(computeGridItemWidth(tpl, 340, 10, 0, 2)).toBeCloseTo(223.33, 2);
    });

    it('computes widths for unequal fr tracks', () => {
      const tpl: GridTemplate = {
        kind: 'tracks',
        tracks: [
          { kind: 'fr', value: 1 },
          { kind: 'fr', value: 2 },
        ],
      };
      // container 310, gap 10 -> leftover 300 -> col0 = 100, col1 = 200.
      expect(computeGridItemWidth(tpl, 310, 10, 0, 1)).toBe(100);
      expect(computeGridItemWidth(tpl, 310, 10, 1, 1)).toBe(200);
      expect(computeGridItemWidth(tpl, 310, 10, 0, 2)).toBe(310);
    });

    it('computes widths for mixed fixed px + fr tracks', () => {
      const tpl: GridTemplate = {
        kind: 'tracks',
        tracks: [
          { kind: 'px', value: 200 },
          { kind: 'fr', value: 1 },
          { kind: 'fr', value: 2 },
        ],
      };
      // container 520, gap 10 -> gutters 20, fixed 200 -> leftover 300.
      // col0 = 200, col1 = 100, col2 = 200.
      expect(computeGridItemWidth(tpl, 520, 10, 0, 1)).toBe(200);
      expect(computeGridItemWidth(tpl, 520, 10, 1, 1)).toBe(100);
      expect(computeGridItemWidth(tpl, 520, 10, 2, 1)).toBe(200);
      // span 2 starting at col 0: 200 + 10 + 100 = 310.
      expect(computeGridItemWidth(tpl, 520, 10, 0, 2)).toBe(310);
    });
  });
});

// ──────────────────────────────────────────────────────────────────
//  3. Anchor positioning extensions
// ──────────────────────────────────────────────────────────────────

describe('anchor positioning extensions (CSS Anchor Positioning L1)', () => {
  it('publishAnchorRect stores optional parentWidth and parentHeight', () => {
    publishAnchorRect('--card', {
      height: 40,
      parentHeight: 500,
      parentWidth: 400,
      width: 100,
      x: 50,
      y: 80,
    });
    expect(getAnchorRect('--card')).toEqual({
      height: 40,
      parentHeight: 500,
      parentWidth: 400,
      width: 100,
      x: 50,
      y: 80,
    });
  });

  it('resolves bottom and right insets when parentHeight/parentWidth are available', () => {
    publishAnchorRect('--card', {
      height: 40,
      parentHeight: 500,
      parentWidth: 400,
      width: 100,
      x: 50,
      y: 80,
    });
    // anchor top = 80 => bottom inset = 500 - 80 = 420.
    expect(buildResolver('anchor(--card top)', 'bottom')!(baseEnv)).toBe(420);
    // anchor bottom = 120 => bottom inset = 500 - 120 = 380.
    expect(buildResolver('anchor(--card bottom)', 'bottom')!(baseEnv)).toBe(380);
    // anchor left = 50 => right inset = 400 - 50 = 350.
    expect(buildResolver('anchor(--card left)', 'right')!(baseEnv)).toBe(350);
    // anchor right = 150 => right inset = 400 - 150 = 250.
    expect(buildResolver('anchor(--card right)', 'right')!(baseEnv)).toBe(250);
  });

  it('falls back to env.container dimensions for bottom/right insets when rect omits parent size', () => {
    setAnchorRect('--in-container', { height: 40, width: 100, x: 50, y: 80 });
    const containerEnv = { ...baseEnv, container: { height: 500, width: 400 } };
    expect(buildResolver('anchor(--in-container top)', 'bottom')!(containerEnv)).toBe(420);
    expect(buildResolver('anchor(--in-container right)', 'right')!(containerEnv)).toBe(250);
  });

  it('warns and falls back for bottom/right insets when parent size is unknown', () => {
    setAnchorRect('--noparent', { height: 40, width: 100, x: 50, y: 80 });
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(buildResolver('anchor(--noparent top, 12px)', 'bottom')!(baseEnv)).toBe(12);
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('resolves logical sides (start, end, self-start, self-end) using env.direction', () => {
    setAnchorRect('--btn', { height: 40, width: 100, x: 20, y: 30 });
    expect(buildResolver('anchor(--btn start)', 'left')!(baseEnv)).toBe(20);
    expect(buildResolver('anchor(--btn end)', 'left')!(baseEnv)).toBe(120);
    expect(buildResolver('anchor(--btn self-start)', 'top')!(baseEnv)).toBe(30);
    expect(buildResolver('anchor(--btn self-end)', 'top')!(baseEnv)).toBe(70);

    const rtlEnv = { ...baseEnv, direction: 'rtl' as const };
    expect(buildResolver('anchor(--btn start)', 'left')!(rtlEnv)).toBe(120);
    expect(buildResolver('anchor(--btn end)', 'left')!(rtlEnv)).toBe(20);
  });

  it('resolves center and <percentage> along the anchor box', () => {
    setAnchorRect('--btn', { height: 40, width: 100, x: 20, y: 30 });
    expect(buildResolver('anchor(--btn center)', 'left')!(baseEnv)).toBe(70);
    expect(buildResolver('anchor(--btn center)', 'top')!(baseEnv)).toBe(50);
    expect(buildResolver('anchor(--btn 25%)', 'left')!(baseEnv)).toBe(45);
    expect(buildResolver('anchor(--btn 50%)', 'top')!(baseEnv)).toBe(50);
    expect(buildResolver('anchor(--btn 100%)', 'left')!(baseEnv)).toBe(120);
  });

  it('resolves anchor-size() logical keywords and omitted keyword', () => {
    setAnchorRect('--btn', { height: 40, width: 100, x: 20, y: 30 });
    expect(buildResolver('anchor-size(--btn inline)', 'width')!(baseEnv)).toBe(100);
    expect(buildResolver('anchor-size(--btn block)', 'height')!(baseEnv)).toBe(40);
    expect(buildResolver('anchor-size(--btn self-inline)', 'width')!(baseEnv)).toBe(100);
    expect(buildResolver('anchor-size(--btn self-block)', 'height')!(baseEnv)).toBe(40);
    // Omitted keyword defaults to destination property axis.
    expect(buildResolver('anchor-size(--btn)', 'width')!(baseEnv)).toBe(100);
    expect(buildResolver('anchor-size(--btn)', 'height')!(baseEnv)).toBe(40);
    expect(buildResolver('anchor-size()', 'width')!({ ...baseEnv, positionAnchor: '--btn' })).toBe(
      100
    );
  });

  it('lowers position-area shorthand to anchor() inset expressions', () => {
    expect(transformDecl('position-area', 'top center')).toEqual({
      bottom: 'anchor(top)',
      left: 'anchor(left)',
      right: 'anchor(right)',
    });
    expect(transformDecl('position-area', 'bottom left')).toEqual({
      right: 'anchor(left)',
      top: 'anchor(bottom)',
    });
    expect(transformDecl('position-area', 'bottom')).toEqual({
      left: 0,
      right: 0,
      top: 'anchor(bottom)',
    });
    expect(transformDecl('position-area', 'center span-all')).toEqual({
      bottom: 'anchor(bottom)',
      left: 0,
      right: 0,
      top: 'anchor(top)',
    });
    expect(transformDecl('position-area', 'span-all')).toEqual({
      bottom: 0,
      left: 0,
      right: 0,
      top: 0,
    });
  });
});

// ──────────────────────────────────────────────────────────────────
//  4. visibility: hidden | visible | collapse
// ──────────────────────────────────────────────────────────────────

describe('visibility polyfill (CSS Display / Basic Box)', () => {
  it('maps visibility: hidden to opacity 0, pointerEvents none, and a11y hiding', () => {
    expect(transformDecl('visibility', 'hidden')).toEqual({
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
      opacity: 0,
      pointerEvents: 'none',
    });
  });

  it('maps visibility: visible to opacity 1, pointerEvents auto, and resets a11y hiding', () => {
    expect(transformDecl('visibility', 'visible')).toEqual({
      accessibilityElementsHidden: false,
      importantForAccessibility: 'auto',
      opacity: 1,
      pointerEvents: 'auto',
    });
  });

  it('warns and treats visibility: collapse as hidden', () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(transformDecl('visibility', 'collapse')).toEqual({
        accessibilityElementsHidden: true,
        importantForAccessibility: 'no-hide-descendants',
        opacity: 0,
        pointerEvents: 'none',
      });
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });
});

// ──────────────────────────────────────────────────────────────────
//  5. FixedPortalHost / FixedPortal / useFixedPortalHost
// ──────────────────────────────────────────────────────────────────

describe('FixedPortalHost and FixedPortal', () => {
  it('returns null from useFixedPortalHost outside a host', () => {
    let seen: unknown = 'unset';
    function Probe() {
      seen = useFixedPortalHost();
      return null;
    }
    track(TestRenderer.create(<Probe />));
    expect(seen).toBeNull();
  });

  it('falls back to inline rendering when no FixedPortalHost is mounted', () => {
    const tree = track(
      TestRenderer.create(
        <FixedPortal>
          <Text testID="inline">inline content</Text>
        </FixedPortal>
      )
    );
    expect(tree.root.findByProps({ testID: 'inline' }).props.children).toBe('inline content');
  });

  it('mounts FixedPortal children into the host box-none overlay and cleans up on unmount', () => {
    function App({ show }: { show: boolean }) {
      return (
        <FixedPortalHost>
          <View testID="body">
            {show ? (
              <FixedPortal>
                <Text testID="modal">floating</Text>
              </FixedPortal>
            ) : null}
          </View>
        </FixedPortalHost>
      );
    }

    const tree = track(TestRenderer.create(<App show={true} />));
    const overlay = tree.root.find(
      node => node.type === View && node.props.pointerEvents === 'box-none'
    );
    expect(overlay).toBeDefined();
    expect(overlay.findByProps({ testID: 'modal' }).props.children).toBe('floating');

    act(() => {
      tree.update(<App show={false} />);
    });
    expect(tree.root.findAllByProps({ testID: 'modal' })).toHaveLength(0);
    expect(
      tree.root.findAll(node => node.type === View && node.props.pointerEvents === 'box-none')
    ).toHaveLength(0);
  });

  it('updates portal content when FixedPortal children change', () => {
    function App({ label }: { label: string }) {
      return (
        <FixedPortalHost>
          <FixedPortal>
            <Text testID="banner">{label}</Text>
          </FixedPortal>
        </FixedPortalHost>
      );
    }

    const tree = track(TestRenderer.create(<App label="first" />));
    expect(tree.root.findByProps({ testID: 'banner' }).props.children).toBe('first');
    act(() => {
      tree.update(<App label="second" />);
    });
    expect(tree.root.findByProps({ testID: 'banner' }).props.children).toBe('second');
  });

  it('styled component inside FixedPortal works end-to-end', () => {
    const Overlay = styled.View.withConfig({ displayName: 'FixedOverlay' })`
      width: 100px;
    `;
    const tree = track(
      TestRenderer.create(
        <FixedPortalHost>
          <View testID="main">
            <FixedPortal>
              <Overlay testID="fixed" />
            </FixedPortal>
          </View>
        </FixedPortalHost>
      )
    );
    const overlay = tree.root.find(
      node => node.type === View && node.props.pointerEvents === 'box-none'
    );
    expect(overlay.findAllByProps({ testID: 'fixed' }).length).toBeGreaterThan(0);
  });

  it('preserves FixedPortal z-order when an earlier portal updates children', () => {
    function App({ first }: { first: string }) {
      return (
        <FixedPortalHost>
          <FixedPortal>
            <Text testID="first">{first}</Text>
          </FixedPortal>
          <FixedPortal>
            <Text testID="second">second</Text>
          </FixedPortal>
        </FixedPortalHost>
      );
    }
    const tree = track(TestRenderer.create(<App first="v1" />));
    const overlay = tree.root.find(
      node => node.type === View && node.props.pointerEvents === 'box-none'
    );
    expect(overlay.findAllByType(Text).map(n => n.props.testID)).toEqual(['first', 'second']);

    act(() => {
      tree.update(<App first="v2" />);
    });
    expect(overlay.findAllByType(Text).map(n => n.props.testID)).toEqual(['first', 'second']);
    expect(overlay.findByProps({ testID: 'first' }).props.children).toBe('v2');
  });

  it('preserves ParentContext inside portaled position: fixed styled components', () => {
    const Parent = styled.View`
      padding: 4px;
    `;
    const FixedChild = styled.View`
      position: fixed;
      top: 0px;
    `;
    const { useParentContext } = require('../ParentContext');
    let seenParentId: string | null = null;
    function Probe() {
      const ctx = useParentContext() as { parentId: string | null };
      seenParentId = ctx.parentId;
      return null;
    }
    track(
      TestRenderer.create(
        <FixedPortalHost>
          <Parent>
            <FixedChild>
              <Probe />
            </FixedChild>
          </Parent>
        </FixedPortalHost>
      )
    );
    expect(seenParentId).toBeTruthy();
  });

  it('computes grid item span from grid-column-start and grid-column-end', () => {
    const Grid = styled.View`
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 0px;
    `;
    const Item = styled.View`
      grid-column-start: 1;
      grid-column-end: 3;
    `;
    const tree = track(
      TestRenderer.create(
        <Grid>
          <Item testID="span-item" />
        </Grid>
      )
    );
    const gridView = tree.root.findAllByType(View)[0];
    act(() => {
      gridView.props.onLayout({ nativeEvent: { layout: { height: 100, width: 400, x: 0, y: 0 } } });
    });
    const itemView = tree.root.find(
      node => node.type === View && node.props.testID === 'span-item'
    );
    const flat = Object.assign(
      {},
      ...(Array.isArray(itemView.props.style)
        ? itemView.props.style.flat(Infinity).filter(Boolean)
        : [itemView.props.style])
    );
    expect(flat.width).toBe(200);
  });

  it('handles quoted ) inside url() and case-insensitive url()/image-set()', () => {
    const spy = jest.spyOn(PixelRatio, 'get').mockReturnValue(2);
    try {
      const out = applyStylePolyfills({
        children: null,
        style: {
          backgroundImage:
            'IMAGE-SET(URL("https://example.com/a)1x.png") 1x, -WebKit-Image-Set("x") 0x, url("https://example.com/b)2x.png") 2x)',
        },
      });
      const [layers] = out.children as [React.ReactElement[], React.ReactNode];
      expect(layers).toHaveLength(1);
      expect((layers[0].props as { source: { uri: string } }).source.uri).toBe(
        'https://example.com/b)2x.png'
      );

      const single = applyStylePolyfills({
        children: null,
        style: { backgroundImage: 'URL("https://example.com/hero.png")' },
      });
      const [singleLayers] = single.children as [React.ReactElement[], React.ReactNode];
      expect((singleLayers[0].props as { source: { uri: string } }).source.uri).toBe(
        'https://example.com/hero.png'
      );
    } finally {
      spy.mockRestore();
    }
  });

  it('clamps repeat(auto-fill, minmax(px, 1fr)) track width to minPx when container is narrower', () => {
    const tpl: GridTemplate = { kind: 'auto', minPx: 200, mode: 'auto-fill' };
    expect(computeGridItemWidth(tpl, 100, 10, 0, 1)).toBe(200);
  });
});
