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

const Row = styled.View`
  flex-direction: row;
  gap: ${t.space.sm}px;
`;

const DarkSchemeCard = styled.View`
  flex: 1;
  color-scheme: dark;
  padding: ${t.space.sm}px;
  border-radius: 8px;
  border: 2px solid light-dark(#cbd5e1, #475569);
  background-color: light-dark(#f8fafc, #0f172a);
`;

const LightSchemeCard = styled.View`
  flex: 1;
  color-scheme: light;
  padding: ${t.space.sm}px;
  border-radius: 8px;
  border: 2px solid light-dark(#cbd5e1, #475569);
  background-color: light-dark(#f8fafc, #0f172a);
`;

const SchemeText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#0f172a, #f8fafc);
`;

const CurrentColorParent = styled.View<{ $alt: boolean }>`
  padding: ${t.space.sm}px;
  border-radius: 8px;
  border: 3px solid currentColor;
  color: ${p => (p.$alt ? '#7c3aed' : '#e11d48')};
  background-color: color-mix(in oklch, currentColor 20%, white);
  gap: 6px;
`;

const InheritedTypographyBox = styled.View`
  color: light-dark(#0369a1, #38bdf8);
  font-weight: 600;
  letter-spacing: 1.5px;
  text-transform: uppercase;
  padding: ${t.space.xs}px;
  border-left: 4px solid light-dark(#0369a1, #38bdf8);
`;

const InheritedChildText = styled.Text`
  font-size: ${t.fontSize.brief}px;
`;

const BolderText = styled.Text`
  font-weight: bolder;
  font-size: ${t.fontSize.brief}px;
  color: ${t.colors.ink};
`;

const LighterText = styled.Text`
  font-weight: lighter;
  font-size: ${t.fontSize.brief}px;
  color: ${t.colors.ink};
`;

const KeywordBox = styled.View`
  flex: 1;
  padding: 8px;
  border-radius: 6px;
  border: 1px solid ${t.colors.border};
  background-color: light-dark(#dbeafe, #1e3a8a);
`;

const InitialBox = styled(KeywordBox)`
  opacity: initial;
  background-color: light-dark(#fee2e2, #7f1d1d);
`;

const UnsetText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: unset;
  text-align: center;
`;

const InheritText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: inherit;
  text-align: center;
`;

const AllResetBox = styled.View`
  opacity: 0.25;
  flex-direction: column;
  all: initial;
  padding: 6px 10px;
  border-radius: 6px;
  background-color: light-dark(#e0f2fe, #0c4a6e);
`;

const LayerDemo = styled.View`
  @layer base, override;

  padding: ${t.space.sm}px;
  border-radius: 8px;

  @layer override {
    background-color: light-dark(#15803d, #22c55e);
  }

  @layer base {
    background-color: light-dark(#b91c1c, #ef4444);
  }
`;

const LayerLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: #ffffff;
  text-align: center;
`;

const ConditionalClamp = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: ${t.fontSize.brief}px;
  color: ${t.colors.ink};

  &[data-compact='true'] {
    line-clamp: 1;
  }

  @media (min-width: 1px) {
    color: light-dark(#1e293b, #e2e8f0);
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
 * Verifies scoped color-scheme overrides, currentColor cascade with color-mix,
 * View-to-Text inheritable typography, bolder/lighter, CSS-wide keywords,
 * @layer precedence, and conditional line-clamp lifting.
 */
export function CascadeInheritanceWidget() {
  const [altColor, setAltColor] = useState(false);
  const [compact, setCompact] = useState(true);

  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`Scoped \`color-scheme\`, \`currentColor\` + \`color-mix()\`, \`View\` to \`Text\` inheritance, CSS-wide keywords, \`@layer\`, and conditional \`line-clamp\`.`}
      </InlineMarkdown>

      <Section>
        <SectionLabel>scoped color-scheme (independent of OS theme)</SectionLabel>
        <Row>
          <DarkSchemeCard>
            <SchemeText>color-scheme: dark</SchemeText>
          </DarkSchemeCard>
          <LightSchemeCard>
            <SchemeText>color-scheme: light</SchemeText>
          </LightSchemeCard>
        </Row>
      </Section>

      <Section>
        <SectionLabel>currentColor + color-mix(in oklch, currentColor 20%, white)</SectionLabel>
        <CurrentColorParent $alt={altColor}>
          <InheritedChildText>
            Inherited color cascades to border-color, tint mix, and Text.
          </InheritedChildText>
          <ToggleBtn onPress={() => setAltColor(v => !v)}>
            <ToggleBtnText>{altColor ? 'Use crimson' : 'Use violet'}</ToggleBtnText>
          </ToggleBtn>
        </CurrentColorParent>
      </Section>

      <Section>
        <SectionLabel>View -&gt; Text inheritance + font-weight: bolder | lighter</SectionLabel>
        <InheritedTypographyBox>
          <InheritedChildText>inherited weight, spacing, uppercase</InheritedChildText>
          <Row>
            <BolderText>bolder</BolderText>
            <LighterText>lighter</LighterText>
          </Row>
        </InheritedTypographyBox>
      </Section>

      <Section>
        <SectionLabel>CSS-wide keywords: initial / inherit / unset / all: initial</SectionLabel>
        <Row>
          <InitialBox>
            <InheritText>inherit</InheritText>
          </InitialBox>
          <KeywordBox>
            <UnsetText>unset</UnsetText>
          </KeywordBox>
        </Row>
        <AllResetBox>
          <SchemeText>all: initial resets opacity back to 1</SchemeText>
        </AllResetBox>
      </Section>

      <Section>
        <SectionLabel>@layer base, override (override declared before base)</SectionLabel>
        <LayerDemo>
          <LayerLabel>Green means @layer override beat @layer base</LayerLabel>
        </LayerDemo>
      </Section>

      <Section>
        <SectionLabel>conditional line-clamp inside &amp;[data-compact]</SectionLabel>
        <ConditionalClamp data-compact={String(compact)}>
          When compact is enabled this sentence clamps to one line. Toggle the button below to
          expand it back to multiple wrapped lines.
        </ConditionalClamp>
        <ToggleBtn onPress={() => setCompact(v => !v)}>
          <ToggleBtnText>{compact ? 'Expand text' : 'Clamp to 1 line'}</ToggleBtnText>
        </ToggleBtn>
      </Section>

      <Markdown variant="hint">
        {`Both \`color-scheme\` cards keep their own contrast regardless of the device theme.`}
      </Markdown>
    </Stack>
  );
}
