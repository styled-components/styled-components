import React, { useState } from 'react';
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

const BadgeText = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.monoSm}px;
  color: ${t.colors.ink};
`;

/**
 * Verifies standalone background-image url()/image-set(), visibility,
 * sticky top inset with push-off, and FixedPortalHost + position: fixed.
 */
export function LayoutPaintScrollWidget() {
  const [hidden, setHidden] = useState(false);

  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`Standalone \`url()\`/\`image-set()\`, \`visibility\`, \`position: sticky\` inset/push-off, and \`FixedPortalHost\` + \`position: fixed\`.`}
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

      <Markdown variant="hint">
        {`Hiding the purple box keeps the button fixed in place because \`visibility: hidden\` preserves layout space.`}
      </Markdown>
    </Stack>
  );
}
