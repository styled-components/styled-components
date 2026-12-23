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
  flex-wrap: wrap;
  gap: ${t.space.xs}px;
  align-items: center;
`;

const ContrastChip = styled.View<{ $bg: string }>`
  flex: 1;
  min-width: 72px;
  padding: 10px 6px;
  border-radius: 6px;
  background-color: ${p => p.$bg};
  align-items: center;
`;

const ContrastText = styled.Text<{ $bg: string }>`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: ${p => `contrast-color(${p.$bg})`};
`;

const MathBar = styled.View<{ $w: number }>`
  height: 24px;
  border-radius: 4px;
  justify-content: center;
  padding-left: 8px;
  background-color: light-dark(#6366f1, #818cf8);
  width: ${p => `abs(${p.$w}px)`};
`;

const RoundBar = styled.View<{ $w: number }>`
  height: 24px;
  border-radius: 4px;
  justify-content: center;
  padding-left: 8px;
  background-color: light-dark(#0ea5e9, #38bdf8);
  width: ${p => `round(nearest, ${p.$w}px, 40px)`};
`;

const HypotBar = styled.View<{ $w: number }>`
  height: 24px;
  border-radius: 4px;
  justify-content: center;
  padding-left: 8px;
  background-color: light-dark(#10b981, #34d399);
  width: ${p => `hypot(${p.$w}px, 60px)`};
`;

const BarText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: #ffffff;
`;

const ProgressTrack = styled.View`
  height: 16px;
  border-radius: 8px;
  overflow: hidden;
  background-color: light-dark(#e2e8f0, #334155);
`;

const ProgressFill = styled.View<{ $step: number }>`
  height: 100%;
  border-radius: 8px;
  background-color: light-dark(#f97316, #fb923c);
  width: ${p => `calc(progress(${p.$step}px, 0px, 4px) * 100%)`};
`;

const ToneHost = styled.View<{ $warm: boolean }>`
  --tone: ${p => (p.$warm ? 'warm' : 'cool')};
  --accent: ${p => (p.$warm ? '#ea580c' : '#2563eb')};
  padding: ${t.space.sm}px;
  border-radius: 8px;
  gap: 6px;
`;

const IfCard = styled.View`
  padding: ${t.space.sm}px;
  border-radius: 6px;
  background-color: if(
    style(--tone: warm): light-dark(#ffedd5, #7c2d12);
    media(width >= 1px): light-dark(#dbeafe, #1e3a8a);
    else: #64748b
  );
  border: 2px solid inherit(--accent, #64748b);
`;

const IfLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#0f172a, #f8fafc);
`;

const FirstValidBox = styled.View`
  padding: 8px 10px;
  border-radius: 6px;
  background-color: first-valid(not-a-color; light-dark(#fef08a, #713f12));
`;

const RandomTile = styled.View`
  width: 44px;
  height: 36px;
  border-radius: 6px;
  align-items: center;
  justify-content: center;
  background-color: random-item(--tile, #ef4444, #3b82f6, #10b981, #a855f7);
`;

const RandomWidthBar = styled.View`
  height: 18px;
  border-radius: 4px;
  background-color: light-dark(#475569, #94a3b8);
  width: random(80px, 220px, by 10px);
`;

const TextScaleBadge = styled.View`
  padding: 6px 10px;
  border-radius: 6px;
  background-color: light-dark(#e0f2fe, #0c4a6e);
  border-left-width: calc(env(preferred-text-scale, 1) * 4px);
  border-left-color: light-dark(#0284c7, #38bdf8);
`;

const KeyboardBox = styled.View`
  padding: 8px;
  border-radius: 6px;
  border: 1px solid ${t.colors.border};
  background-color: light-dark(#f8fafc, #0f172a);
  padding-bottom: calc(8px + env(keyboard-inset-height, 0px) * 0.1);
`;

const KbdInput = styled.TextInput`
  border: 1px solid ${t.colors.border};
  border-radius: 6px;
  padding: 8px 10px;
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.mono}px;
  color: ${t.colors.ink};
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

const SWATCHES = ['#0f172a', '#1d4ed8', '#fef08a', '#f8fafc'] as const;

/**
 * Verifies contrast-color(), dynamic Values 4 math, progress(), if(),
 * inherit(--prop), first-valid(), random()/random-item(), and env() insets.
 */
export function Values5FunctionsWidget() {
  const [step, setStep] = useState(2);
  const [warm, setWarm] = useState(true);

  const absArg = step % 2 === 0 ? -140 : 200;
  const roundArg = 140 + step * 18;
  const hypotArg = 100 + step * 25;

  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`\`contrast-color()\`, dynamic \`abs()\`/\`round()\`/\`hypot()\`, \`progress()\`, \`if()\`, \`inherit(--prop)\`, \`first-valid()\`, \`random()\`, and \`env()\`.`}
      </InlineMarkdown>

      <Section>
        <SectionLabel>contrast-color()</SectionLabel>
        <Row>
          {SWATCHES.map(hex => (
            <ContrastChip key={hex} $bg={hex}>
              <ContrastText $bg={hex}>{hex}</ContrastText>
            </ContrastChip>
          ))}
        </Row>
      </Section>

      <Section>
        <SectionLabel>dynamic abs() / round() / hypot() + progress()</SectionLabel>
        <MathBar $w={absArg}>
          <BarText>abs({absArg}px)</BarText>
        </MathBar>
        <RoundBar $w={roundArg}>
          <BarText>round({roundArg}px, 40px)</BarText>
        </RoundBar>
        <HypotBar $w={hypotArg}>
          <BarText>hypot({hypotArg}px, 60px)</BarText>
        </HypotBar>
        <ProgressTrack>
          <ProgressFill $step={step} />
        </ProgressTrack>
        <Row>
          <ToggleBtn onPress={() => setStep(s => (s + 1) % 5)}>
            <ToggleBtnText>Step {step}/4</ToggleBtnText>
          </ToggleBtn>
        </Row>
      </Section>

      <Section>
        <SectionLabel>if(style() / media() / else) + inherit(--accent)</SectionLabel>
        <ToneHost $warm={warm}>
          <IfCard>
            <IfLabel>Active branch: {warm ? 'style(--tone: warm)' : 'media(width >= 1px)'}</IfLabel>
          </IfCard>
          <ToggleBtn onPress={() => setWarm(w => !w)}>
            <ToggleBtnText>{warm ? 'Switch to cool' : 'Switch to warm'}</ToggleBtnText>
          </ToggleBtn>
        </ToneHost>
      </Section>

      <Section>
        <SectionLabel>first-valid() + random-item() + random()</SectionLabel>
        <FirstValidBox>
          <IfLabel>first-valid() fell back to valid yellow</IfLabel>
        </FirstValidBox>
        <Row>
          <RandomTile>
            <BarText>A</BarText>
          </RandomTile>
          <RandomTile>
            <BarText>B</BarText>
          </RandomTile>
          <RandomWidthBar />
        </Row>
      </Section>

      <Section>
        <SectionLabel>env(preferred-text-scale) + env(keyboard-inset-height)</SectionLabel>
        <TextScaleBadge>
          <IfLabel>Left border scales with preferred-text-scale</IfLabel>
        </TextScaleBadge>
        <KeyboardBox>
          <KbdInput placeholder="Focus to trigger keyboard inset on device" />
        </KeyboardBox>
      </Section>

      <Markdown variant="hint">
        {`Focus the input on a mobile device to grow the bottom padding via \`env(keyboard-inset-height)\`.`}
      </Markdown>
    </Stack>
  );
}
