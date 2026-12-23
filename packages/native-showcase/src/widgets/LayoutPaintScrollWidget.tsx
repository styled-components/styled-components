import React, { useState } from 'react';
import { Pressable } from 'react-native';
import styled, { FixedPortalHost } from 'styled-components/native';
import { theme as t } from '@/theme/tokens';
import { InlineMarkdown, Markdown } from '../components/Markdown';

const TINY_BLUE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const TINY_CORAL_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const TINY_EMERALD_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPj/HwADBwIAMCbHYQAAAABJRU5ErkJggg==';

const Stack = styled.View`
  gap: ${t.space.md}px;
`;

const Section = styled.View`
  gap: ${t.space.xs}px;
`;

const SectionLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  letter-spacing: 0.6px;
  text-transform: uppercase;
  color: ${t.colors.fgMuted};
`;

const Row = styled.View`
  flex-direction: row;
  gap: ${t.space.sm}px;
  align-items: center;
`;

const BgUrlBox = styled.View`
  flex: 1;
  height: 52px;
  border-radius: 8px;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  background-image: url("${TINY_CORAL_PNG}");
`;

const BgImageSetBox = styled.View`
  flex: 1;
  height: 52px;
  border-radius: 8px;
  overflow: hidden;
  align-items: center;
  justify-content: center;
  background-image: image-set(
    url("${TINY_BLUE_PNG}") 1x,
    url("${TINY_CORAL_PNG}") 2x,
    url("${TINY_EMERALD_PNG}") 3x
  );
`;

const LightText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: #ffffff;
`;

const AutoFillGrid = styled.View`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  gap: 6px;
  padding: 6px;
  border: 1px solid ${t.colors.border};
  border-radius: 8px;
`;

const MixedGrid = styled.View`
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: 6px;
  padding: 6px;
  border: 1px solid ${t.colors.border};
  border-radius: 8px;
`;

const GridCell = styled.View`
  height: 36px;
  border-radius: 6px;
  background-color: light-dark(#3b82f6, #2563eb);
  align-items: center;
  justify-content: center;
`;

const AnchorField = styled.View`
  container-type: size;
  height: 150px;
  border: 1px solid ${t.colors.border};
  border-radius: 8px;
  background-color: light-dark(#f8fafc, #0f172a);
`;

const AnchorSource = styled.View<{ $shifted: boolean }>`
  anchor-name: --demo;
  position: absolute;
  top: ${p => (p.$shifted ? 20 : 60)}px;
  left: ${p => (p.$shifted ? 160 : 20)}px;
  padding: 8px 12px;
  border-radius: 6px;
  background-color: light-dark(#0f172a, #f8fafc);
`;

const AnchorSourceText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#ffffff, #0f172a);
`;

const AnchorTipBottom = styled.View`
  position: absolute;
  bottom: anchor(--demo top);
  right: anchor(--demo right);
  padding: 4px 8px;
  border-radius: 4px;
  background-color: light-dark(#e11d48, #fb7185);
`;

const AnchorAreaTip = styled.View`
  position: absolute;
  position-anchor: --demo;
  position-area: bottom center;
  padding: 4px 8px;
  border-radius: 4px;
  background-color: light-dark(#0d9488, #2dd4bf);
`;

const VisBox = styled.View<{ $hidden: boolean }>`
  flex: 1;
  height: 38px;
  border-radius: 6px;
  background-color: light-dark(#7c3aed, #8b5cf6);
  align-items: center;
  justify-content: center;
  visibility: ${p => (p.$hidden ? 'hidden' : 'visible')};
`;

const StickyScroller = styled.ScrollView`
  height: 150px;
  border: 1px solid ${t.colors.border};
  border-radius: 8px;
  background-color: light-dark(#f8fafc, #0f172a);
`;

const StickyHeader = styled.View<{ $bg: string }>`
  position: sticky;
  top: 12px;
  z-index: 1;
  padding: 8px 12px;
  background-color: ${p => p.$bg};
`;

const StickySpacer = styled.View`
  height: 100px;
  padding: 8px 12px;
  justify-content: center;
`;

const SnapRow = styled.ScrollView`
  height: 64px;
  border: 1px solid ${t.colors.border};
  border-radius: 8px;
  scroll-snap-type: x mandatory;
  scroll-padding: 0px 16px;
`;

const SnapCard = styled.View<{ $bg: string }>`
  width: 140px;
  height: 62px;
  scroll-snap-align: start;
  scroll-margin: 0px 8px;
  background-color: ${p => p.$bg};
  align-items: center;
  justify-content: center;
`;

const ToggleBtn = styled.Pressable`
  padding: 6px 12px;
  border-radius: 6px;
  background-color: ${t.colors.ink};
`;

const ToggleBtnText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: ${t.colors.bg};
`;

const OverflowClipBox = styled.View`
  flex: 1;
  height: 44px;
  border-radius: 6px;
  border: 1px solid ${t.colors.border};
  background-color: light-dark(#e2e8f0, #1e293b);
  overflow-x: hidden;
  overflow-y: hidden;
  justify-content: center;
  padding: 0 8px;
`;

const OverflowPill = styled.View`
  width: 240px;
  height: 24px;
  border-radius: 4px;
  background-color: light-dark(#0284c7, #38bdf8);
  justify-content: center;
  padding: 0 8px;
`;

const FixedDemoFrame = styled.View`
  height: 76px;
  border-radius: 8px;
  border: 1px solid ${t.colors.border};
  background-color: light-dark(#f8fafc, #0f172a);
  justify-content: center;
  padding: 8px;
`;

const FixedBadge = styled.View`
  position: fixed;
  top: 8px;
  right: 8px;
  padding: 4px 10px;
  border-radius: 999px;
  background-color: light-dark(#15803d, #22c55e);
`;

const ViewTimelineScroller = styled.ScrollView`
  height: 96px;
  border-radius: 8px;
  border: 1px solid ${t.colors.border};
  background-color: light-dark(#f8fafc, #0f172a);
`;

const ViewTimelineSubject = styled.View`
  @keyframes revealBar {
    from {
      opacity: 0.25;
      transform: scaleX(0.4);
    }
    to {
      opacity: 1;
      transform: scaleX(1);
    }
  }
  margin: 16px 12px;
  height: 36px;
  border-radius: 6px;
  background-color: light-dark(#7c3aed, #a78bfa);
  align-items: center;
  justify-content: center;
  view-timeline: --vt-demo block 12px;
  animation-name: revealBar;
  animation-timeline: --vt-demo;
  animation-range: entry 0% cover 100%;
`;

const CaretInput = styled.TextInput`
  flex: 1;
  border-radius: 6px;
  border: 1px solid ${t.colors.border};
  padding: 6px 10px;
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.monoSm}px;
  color: ${t.colors.ink};
  background-color: light-dark(#ffffff, #111827);
  caret-color: light-dark(#e11d48, #fb7185);
`;

const BadgeText = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.monoSm}px;
  color: ${t.colors.ink};
`;

/**
 * Verifies standalone background-image url()/image-set(), responsive grid
 * tracks, anchor() bottom/right + position-area, visibility, sticky top inset
 * with push-off, and scroll-padding/scroll-margin snap carousel.
 */
export function LayoutPaintScrollWidget() {
  const [shifted, setShifted] = useState(false);
  const [hidden, setHidden] = useState(false);

  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`Standalone \`url()\`/\`image-set()\`, \`auto-fill\` and \`1fr 2fr\` grids, \`anchor()\` \`bottom\`/\`right\` + \`position-area\`, \`visibility\`, sticky inset/push-off, and \`scroll-padding\`.`}
      </InlineMarkdown>

      <Section>
        <SectionLabel>background-image: url() &amp; image-set()</SectionLabel>
        <Row>
          <BgUrlBox>
            <LightText>url()</LightText>
          </BgUrlBox>
          <BgImageSetBox>
            <LightText>image-set()</LightText>
          </BgImageSetBox>
        </Row>
      </Section>

      <Section>
        <SectionLabel>grid repeat(auto-fill, minmax(100px, 1fr)) &amp; 1fr 2fr</SectionLabel>
        <AutoFillGrid>
          <GridCell>
            <LightText>1</LightText>
          </GridCell>
          <GridCell>
            <LightText>2</LightText>
          </GridCell>
          <GridCell>
            <LightText>3</LightText>
          </GridCell>
        </AutoFillGrid>
        <MixedGrid>
          <GridCell>
            <LightText>1fr</LightText>
          </GridCell>
          <GridCell>
            <LightText>2fr</LightText>
          </GridCell>
        </MixedGrid>
      </Section>

      <Section>
        <SectionLabel>anchor() bottom/right + position-area: bottom center</SectionLabel>
        <AnchorField>
          <Pressable onPress={() => setShifted(v => !v)}>
            <AnchorSource $shifted={shifted}>
              <AnchorSourceText>Anchor (tap)</AnchorSourceText>
            </AnchorSource>
          </Pressable>
          <AnchorTipBottom>
            <LightText>bottom/right</LightText>
          </AnchorTipBottom>
          <AnchorAreaTip>
            <LightText>position-area</LightText>
          </AnchorAreaTip>
        </AnchorField>
      </Section>

      <Section>
        <SectionLabel>visibility: hidden | visible (preserves layout slot)</SectionLabel>
        <Row>
          <VisBox $hidden={hidden}>
            <LightText>Visible</LightText>
          </VisBox>
          <ToggleBtn onPress={() => setHidden(v => !v)}>
            <ToggleBtnText>{hidden ? 'Show' : 'Hide'}</ToggleBtnText>
          </ToggleBtn>
        </Row>
      </Section>

      <Section>
        <SectionLabel>position: sticky (top: 12px) + push-off</SectionLabel>
        <StickyScroller>
          <StickyHeader $bg="#2563eb">
            <LightText>Section A (top: 12px)</LightText>
          </StickyHeader>
          <StickySpacer>
            <BadgeText>Scroll down to see B push A off</BadgeText>
          </StickySpacer>
          <StickyHeader $bg="#e11d48">
            <LightText>Section B (pushes A)</LightText>
          </StickyHeader>
          <StickySpacer>
            <BadgeText>Keep scrolling...</BadgeText>
          </StickySpacer>
          <StickySpacer>
            <BadgeText>End of sticky list</BadgeText>
          </StickySpacer>
        </StickyScroller>
      </Section>

      <Section>
        <SectionLabel>scroll-padding / scroll-margin snap carousel</SectionLabel>
        <SnapRow horizontal showsHorizontalScrollIndicator={false}>
          <SnapCard $bg="#ef4444">
            <LightText>Slide 1</LightText>
          </SnapCard>
          <SnapCard $bg="#3b82f6">
            <LightText>Slide 2</LightText>
          </SnapCard>
          <SnapCard $bg="#10b981">
            <LightText>Slide 3</LightText>
          </SnapCard>
          <SnapCard $bg="#a855f7">
            <LightText>Slide 4</LightText>
          </SnapCard>
          <SnapCard $bg="#f59e0b">
            <LightText>Slide 5</LightText>
          </SnapCard>
          <SnapCard $bg="#ec4899">
            <LightText>Slide 6</LightText>
          </SnapCard>
          <SnapCard $bg="#06b6d4">
            <LightText>Slide 7</LightText>
          </SnapCard>
          <SnapCard $bg="#6366f1">
            <LightText>Slide 8</LightText>
          </SnapCard>
        </SnapRow>
      </Section>

      <Section>
        <SectionLabel>overflow-x / overflow-y + caret-color</SectionLabel>
        <Row>
          <OverflowClipBox>
            <OverflowPill>
              <LightText>Clipped horizontal pill</LightText>
            </OverflowPill>
          </OverflowClipBox>
          <CaretInput defaultValue="Edit caret" placeholder="Type..." />
        </Row>
      </Section>

      <Section>
        <SectionLabel>FixedPortalHost + position: fixed</SectionLabel>
        <FixedPortalHost>
          <FixedDemoFrame>
            <BadgeText>Body content inside portal host</BadgeText>
            <FixedBadge>
              <LightText>fixed</LightText>
            </FixedBadge>
          </FixedDemoFrame>
        </FixedPortalHost>
      </Section>

      <Section>
        <SectionLabel>view-timeline + view-timeline-inset: 12px</SectionLabel>
        <ViewTimelineScroller>
          <StickySpacer>
            <BadgeText>Scroll to reveal subject</BadgeText>
          </StickySpacer>
          <ViewTimelineSubject>
            <LightText>view-timeline: --vt-demo</LightText>
          </ViewTimelineSubject>
          <StickySpacer>
            <BadgeText>Past subject</BadgeText>
          </StickySpacer>
        </ViewTimelineScroller>
      </Section>

      <Markdown variant="hint">
        {`Hiding the purple box keeps the button fixed in place because \`visibility: hidden\` preserves layout space.`}
      </Markdown>
    </Stack>
  );
}
