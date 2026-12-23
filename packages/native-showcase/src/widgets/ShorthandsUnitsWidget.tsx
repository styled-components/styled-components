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

const ShadowLonghandCard = styled.View`
  padding: ${t.space.sm}px;
  background-color: light-dark(#ffffff, #1e293b);
  border-radius: 10px;
  box-shadow-offset: 6px 8px;
  box-shadow-blur: 14px;
  box-shadow-spread: 2px;
  box-shadow-color: light-dark(rgba(15, 23, 42, 0.35), rgba(56, 189, 248, 0.45));
`;

const BgPositionBox = styled.View`
  inline-size: 100%;
  block-size: 64px;
  border: 1px solid ${t.colors.border};
  border-radius: 8px;
  background-color: light-dark(#f1f5f9, #0f172a);
  background-image: radial-gradient(circle, #ef4444 0%, #ef4444 42%, transparent 46%);
  background-size: 56px 56px;
  background-position-x: 82%;
  background-position-y: 50%;
  background-repeat: no-repeat;
  justify-content: center;
  padding: ${t.space.sm}px;
`;

const NoWrapText = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.mono}px;
  color: ${t.colors.ink};
  white-space: nowrap;
`;

const ClampedText = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: ${t.fontSize.brief}px;
  color: ${t.colors.ink};
  -webkit-line-clamp: 2;
`;

const TabularNum = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: 20px;
  font-variant-numeric: tabular-nums;
  color: light-dark(#0f172a, #f8fafc);
  background-color: light-dark(#e2e8f0, #1e293b);
  padding: 4px 10px;
  border-radius: 6px;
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

const TransformStage = styled.View`
  height: 88px;
  border: 1px solid ${t.colors.border};
  border-radius: 8px;
  background-color: light-dark(#f8fafc, #0f172a);
  flex-direction: row;
  align-items: center;
  justify-content: space-around;
`;

const ComposedTile = styled.View`
  width: 48px;
  height: 48px;
  border-radius: 8px;
  background-color: light-dark(#f97316, #fb923c);
  align-items: center;
  justify-content: center;
  translate: 12px 0px;
  rotate: 12deg;
  scale: 1.1;
  transform: skewX(-6deg);
`;

const Matrix3dTile = styled.View`
  width: 56px;
  height: 48px;
  border-radius: 8px;
  background-color: light-dark(#14b8a6, #2dd4bf);
  align-items: center;
  justify-content: center;
  transform: matrix3d(1, 0, 0, 0, 0, 0.92, 0.39, 0, 0, -0.39, 0.92, 0, 0, 0, 0, 1);
`;

/**
 * Verifies per-side borders, logical sizing, 2-corner radii, box-shadow
 * longhands, background-position-x/y, white-space, -webkit-line-clamp,
 * tabular-nums, input-security, absolute length units, and transform parity.
 */
export function ShorthandsUnitsWidget() {
  const [masked, setMasked] = useState(true);
  const [wideNum, setWideNum] = useState(false);

  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`Per-side borders, logical \`inline-size\`/\`block-size\`, 2-corner radii, \`box-shadow-*\` longhands, absolute units, and spec-order transforms.`}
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
        <SectionLabel>box-shadow-* longhands + background-position-x/y</SectionLabel>
        <ShadowLonghandCard>
          <BoxLabel>offset 6px 8px, blur 14px, spread 2px</BoxLabel>
        </ShadowLonghandCard>
        <BgPositionBox>
          <BoxLabel>background-position-x: 82%; y: 50%</BoxLabel>
        </BgPositionBox>
      </Section>

      <Section>
        <SectionLabel>white-space: nowrap + -webkit-line-clamp: 2</SectionLabel>
        <NoWrapText>
          This long single line declares white-space: nowrap and clips instead of wrapping across
          lines.
        </NoWrapText>
        <ClampedText>
          Line one of a clamped paragraph. Line two stays visible with an ellipsis at the end. Line
          three and line four are truncated by -webkit-line-clamp: 2 without needing a JS prop.
        </ClampedText>
      </Section>

      <Section>
        <SectionLabel>font-variant-numeric: tabular-nums + input-security</SectionLabel>
        <Row>
          <TabularNum>{wideNum ? '888,888.88' : '111,111.11'}</TabularNum>
          <ToggleBtn onPress={() => setWideNum(v => !v)}>
            <ToggleBtnText>Swap digits</ToggleBtnText>
          </ToggleBtn>
        </Row>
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

      <Section>
        <SectionLabel>translate + rotate + scale + transform &amp; matrix3d()</SectionLabel>
        <TransformStage>
          <ComposedTile>
            <LightOnAccent>TRS</LightOnAccent>
          </ComposedTile>
          <Matrix3dTile>
            <LightOnAccent>M3D</LightOnAccent>
          </Matrix3dTile>
        </TransformStage>
      </Section>

      <Markdown variant="hint">
        {`Toggle the switch to flip \`input-security\` between \`disc\` and \`none\`. The \`72pt\` and \`1in\` bars should render at the exact same width.`}
      </Markdown>
    </Stack>
  );
}
