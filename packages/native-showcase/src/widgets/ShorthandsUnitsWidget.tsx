import React, { useState } from 'react';
import { Switch } from 'react-native';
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
  flex-wrap: wrap;
  align-items: center;
  gap: ${t.space.sm}px;
`;

const FourSidedBox = styled.View`
  inline-size: 160px;
  block-size: 72px;
  border-top: 6px solid light-dark(#dc2626, #f87171);
  border-right: 4px solid light-dark(#2563eb, #60a5fa);
  border-bottom: 8px solid light-dark(#16a34a, #4ade80);
  border-left: 3px solid light-dark(#d97706, #fbbf24);
  background-color: light-dark(#f8fafc, #18181b);
  align-items: center;
  justify-content: center;
`;

const RoundedPairBox = styled.View`
  inline-size: 140px;
  block-size: 72px;
  border-top-radius: 24px;
  border-bottom-radius: 4px;
  background-color: light-dark(#3b82f6, #60a5fa);
  align-items: center;
  justify-content: center;
`;

const BoxLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#0f172a, #f8fafc);
  text-align: center;
`;

const LightOnAccent = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#ffffff, #0b1120);
  text-align: center;
`;

const SecureInput = styled.TextInput<{ $masked: boolean }>`
  flex: 1;
  min-width: 140px;
  border: 1px solid ${t.colors.border};
  border-radius: 6px;
  padding: 8px 10px;
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.mono}px;
  color: ${t.colors.ink};
  background-color: light-dark(#ffffff, #111827);
  input-security: ${p => (p.$masked ? 'disc' : 'none')};
`;

const UnitBar = styled.View`
  height: 22px;
  border-radius: 4px;
  justify-content: center;
  padding-left: 8px;
`;

const PtBar = styled(UnitBar)`
  width: 72pt;
  background-color: light-dark(#0ea5e9, #38bdf8);
`;

const CmBar = styled(UnitBar)`
  width: 3cm;
  background-color: light-dark(#8b5cf6, #a78bfa);
`;

const InBar = styled(UnitBar)`
  width: 1in;
  background-color: light-dark(#ec4899, #f472b6);
`;

const UnitText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#0f172a, #0b1120);
`;

/**
 * Verifies per-side borders, logical sizing, 2-corner radii, input-security,
 * and absolute length units (pt, in, cm).
 */
export function ShorthandsUnitsWidget() {
  const [masked, setMasked] = useState(true);

  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`Per-side borders, logical \`inline-size\`/\`block-size\`, 2-corner radii, \`input-security\`, and absolute length units.`}
      </InlineMarkdown>

      <Section>
        <SectionLabel>border-top/right/bottom/left + inline-size / 2-corner radius</SectionLabel>
        <Row>
          <FourSidedBox>
            <BoxLabel>4-side border</BoxLabel>
          </FourSidedBox>
          <RoundedPairBox>
            <LightOnAccent>top 24 / bot 4</LightOnAccent>
          </RoundedPairBox>
        </Row>
      </Section>

      <Section>
        <SectionLabel>input-security</SectionLabel>
        <Row>
          <SecureInput
            $masked={masked}
            defaultValue="secret-7.0"
            placeholder="input-security"
            accessibilityLabel="Input security demo"
          />
          <Switch value={masked} onValueChange={setMasked} />
        </Row>
      </Section>

      <Section>
        <SectionLabel>absolute length units: 72pt = 1in = 96px, 3cm ≈ 113px</SectionLabel>
        <PtBar>
          <UnitText>72pt</UnitText>
        </PtBar>
        <InBar>
          <UnitText>1in</UnitText>
        </InBar>
        <CmBar>
          <UnitText>3cm</UnitText>
        </CmBar>
      </Section>

      <Markdown variant="hint">
        {`Toggle the switch to flip \`input-security\` between \`disc\` and \`none\`. The \`72pt\` and \`1in\` bars should render at the exact same width.`}
      </Markdown>
    </Stack>
  );
}
