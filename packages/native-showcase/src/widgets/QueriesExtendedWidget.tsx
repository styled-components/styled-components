import React, { useState } from 'react';
import styled from 'styled-components/native';
import { theme as t } from '@/theme/tokens';
import { InlineMarkdown, Markdown } from '../components/Markdown';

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

const BadgeGrid = styled.View`
  flex-direction: row;
  flex-wrap: wrap;
  gap: ${t.space.xs}px;
`;

const Badge = styled.View`
  padding: 6px 10px;
  border-radius: 6px;
  border: 1px solid ${t.colors.border};
  background-color: light-dark(#f1f5f9, #1e293b);
`;

const BadgeText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#0f172a, #f8fafc);
`;

const MqLogicBadge = styled(Badge)`
  @media (width >= 1px) or (prefers-color-scheme: dark) {
    background-color: light-dark(#dcfce7, #14532d);
    border-color: light-dark(#16a34a, #4ade80);
  }
`;

const MqNotBadge = styled(Badge)`
  @media not (width >= 99999px) {
    background-color: light-dark(#dbeafe, #1e3a8a);
    border-color: light-dark(#2563eb, #60a5fa);
  }
`;

const ResolutionBadge = styled(Badge)`
  @media (resolution >= 1dppx) {
    background-color: light-dark(#fef3c7, #78350f);
    border-color: light-dark(#d97706, #fbbf24);
  }
`;

const ContrastBadge = styled(Badge)`
  @media (prefers-contrast: more) {
    background-color: light-dark(#000000, #ffffff);
  }
`;

const TransparencyBadge = styled(Badge)`
  @media (prefers-reduced-transparency: reduce) {
    background-color: light-dark(#cbd5e1, #475569);
  }
`;

const InvertedBadge = styled(Badge)`
  @media (inverted-colors: inverted) {
    background-color: light-dark(#fae8ff, #701a75);
  }
`;

const HoverBadge = styled(Badge)`
  @media (hover: hover) {
    background-color: light-dark(#ccfbf1, #134e4a);
  }
`;

const PointerBadge = styled(Badge)`
  @media (pointer: coarse) {
    background-color: light-dark(#ede9fe, #4c1d95);
  }
`;

const ContainerHost = styled.View<{ $featured: boolean }>`
  container-type: inline-size;
  --variant: ${p => (p.$featured ? 'featured' : 'standard')};
  padding: ${t.space.sm}px;
  border-radius: 8px;
  border: 1px solid ${t.colors.border};
  gap: ${t.space.xs}px;
`;

const ContainerCard = styled.View`
  padding: ${t.space.sm}px;
  border-radius: 6px;
  background-color: light-dark(#e2e8f0, #1e293b);

  @container (inline-size >= 200px) and style(--variant: featured) {
    background-color: light-dark(#f59e0b, #d97706);
  }
`;

const SupportsBadge = styled(Badge)`
  @supports selector(:has([data-badge])) {
    background-color: light-dark(#dcfce7, #14532d);
    border-color: light-dark(#16a34a, #4ade80);
  }
`;

const CustomMediaBadge = styled(Badge)`
  @custom-media --sc-any (width >= 1px);
  @media (--sc-any) {
    background-color: light-dark(#e0e7ff, #312e81);
    border-color: light-dark(#4f46e5, #818cf8);
  }
`;

const WhenElseBadge = styled(Badge)`
  @when media(width >= 1px) {
    background-color: light-dark(#d1fae5, #064e3b);
    border-color: light-dark(#059669, #34d399);
  }
  @else {
    background-color: light-dark(#fee2e2, #7f1d1d);
  }
`;

const ToggleBtn = styled.Pressable`
  align-self: flex-start;
  padding: 6px 12px;
  border-radius: 6px;
  background-color: ${t.colors.ink};
`;

const ToggleBtnText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: ${t.colors.bg};
`;

/**
 * Verifies MQ4 boolean logic (not/or), resolution, accessibility and pointer
 * queries, @container inline-size + style(), @supports selector(),
 * @custom-media, and @when/@else.
 */
export function QueriesExtendedWidget() {
  const [featured, setFeatured] = useState(true);

  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`MQ4 \`not\`/\`or\`, \`resolution\`, preference/input features, \`@container style()\`, \`@supports selector()\`, \`@custom-media\`, and \`@when\`/\`@else\`.`}
      </InlineMarkdown>

      <Section>
        <SectionLabel>MQ4 logic, resolution, accessibility &amp; input features</SectionLabel>
        <BadgeGrid>
          <MqLogicBadge>
            <BadgeText>or</BadgeText>
          </MqLogicBadge>
          <MqNotBadge>
            <BadgeText>not</BadgeText>
          </MqNotBadge>
          <ResolutionBadge>
            <BadgeText>res &gt;= 1dppx</BadgeText>
          </ResolutionBadge>
          <ContrastBadge>
            <BadgeText>prefers-contrast</BadgeText>
          </ContrastBadge>
          <TransparencyBadge>
            <BadgeText>reduced-transp.</BadgeText>
          </TransparencyBadge>
          <InvertedBadge>
            <BadgeText>inverted-colors</BadgeText>
          </InvertedBadge>
          <HoverBadge>
            <BadgeText>hover: hover</BadgeText>
          </HoverBadge>
          <PointerBadge>
            <BadgeText>pointer: coarse</BadgeText>
          </PointerBadge>
        </BadgeGrid>
      </Section>

      <Section>
        <SectionLabel>
          @container (inline-size &gt;= 200px) and style(--variant: featured)
        </SectionLabel>
        <ContainerHost $featured={featured}>
          <ContainerCard>
            <BadgeText>
              {featured ? 'Amber = inline-size + style() matched' : 'Neutral = --variant: standard'}
            </BadgeText>
          </ContainerCard>
          <ToggleBtn onPress={() => setFeatured(v => !v)}>
            <ToggleBtnText>{featured ? 'Set standard' : 'Set featured'}</ToggleBtnText>
          </ToggleBtn>
        </ContainerHost>
      </Section>

      <Section>
        <SectionLabel>@supports selector(), @custom-media, @when / @else</SectionLabel>
        <BadgeGrid>
          <SupportsBadge>
            <BadgeText>@supports selector(:has)</BadgeText>
          </SupportsBadge>
          <CustomMediaBadge>
            <BadgeText>@custom-media</BadgeText>
          </CustomMediaBadge>
          <WhenElseBadge>
            <BadgeText>@when / @else</BadgeText>
          </WhenElseBadge>
        </BadgeGrid>
      </Section>

      <Markdown variant="hint">
        {`Colored badges indicate the matching query fired in the current device environment.`}
      </Markdown>
    </Stack>
  );
}
