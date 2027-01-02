import React, { useState } from 'react';
import styled from 'styled-components/native';
import { theme as t } from '@/theme/tokens';
import { InlineMarkdown } from '../components/Markdown';

const Stack = styled.View`
  gap: ${t.space.md}px;

  @media (min-aspect-ratio: 1/1) {
    flex-direction: row;
    flex-wrap: wrap;
  }
`;

const Row = styled.View`
  gap: ${t.space.xs}px;

  @media (min-aspect-ratio: 1/1) {
    flex: 1 1 45%;
    min-width: 280px;
  }
  @media (min-aspect-ratio: 4/3) {
    flex: 1 1 30%;
    min-width: 240px;
  }
`;

const Tag = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  letter-spacing: 0.6px;
  text-transform: uppercase;
  color: ${t.colors.fgFaint};
`;

const ToggleRow = styled.View`
  flex-direction: row;
  gap: ${t.space.sm}px;
`;

const Toggle = styled.Pressable`
  align-self: flex-start;
  padding: 5px 12px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  background-color: ${t.colors.bg};

  &[aria-pressed='true'] {
    background-color: ${t.colors.ink};
  }
`;

const ToggleLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  letter-spacing: 0.8px;
  color: ${t.colors.ink};
  text-transform: uppercase;

  &[aria-pressed='true'] {
    color: ${t.colors.bg};
  }
`;

const DirectionalFrame = styled.View`
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  padding: ${t.space.sm}px;
  background-color: ${t.colors.surface};
  gap: ${t.space.xs}px;

  &[data-dir='ltr'] {
    direction: ltr;
  }
  &[data-dir='rtl'] {
    direction: rtl;
  }
`;

const InlineStartBox = styled.View`
  align-self: flex-start;
  margin-inline-start: ${t.space.lg}px;
  background-color: ${t.colors.ink};
  padding: ${t.space.xs}px ${t.space.sm}px;
`;

const InlineStartLabel = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.mono}px;
  color: ${t.colors.bg};
`;

const DirPair = styled.View`
  flex-direction: row;
  gap: ${t.space.xs}px;
`;

const DirProbe = styled.View`
  flex: 1;
  padding: ${t.space.xs}px ${t.space.sm}px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  background-color: ${t.colors.surfaceMuted};

  &:dir(ltr) {
    background-color: light-dark(#dbeafe, #1e3a8a);
    border-left-width: 6px;
    border-left-color: light-dark(#1d4ed8, #60a5fa);
  }

  &:dir(rtl) {
    background-color: light-dark(#fef3c7, #78350f);
    border-right-width: 6px;
    border-right-color: light-dark(#d97706, #fbbf24);
  }
`;

const DirExplicitLtr = styled(DirProbe)`
  direction: ltr;
`;

const DirExplicitRtl = styled(DirProbe)`
  direction: rtl;
`;

const DirProbeLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#0f172a, #f8fafc);
`;

const ContentsFrame = styled.View`
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  padding: ${t.space.xs}px;
  background-color: ${t.colors.surface};
  gap: ${t.space.xs}px;
`;

const ContentsWrapper = styled.View`
  display: contents;
  background-color: ${t.colors.fail};
  border: ${t.borderWidth.heavy}px solid ${t.colors.fail};
  padding: ${t.space.lg}px;
  gap: ${t.space.lg}px;
`;

const ContentsChild = styled.View`
  background-color: ${t.colors.ink};
  padding: ${t.space.xs}px ${t.space.sm}px;
`;

const ContentsChildLabel = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.mono}px;
  color: ${t.colors.bg};
`;

const Anchor = styled.View`
  position: relative;
  height: 96px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  background-color: ${t.colors.surface};
`;

const StaticInner = styled.View`
  position: static;
  margin: ${t.space.lg}px;
  height: 40px;
  background-color: ${t.colors.surfaceMuted};
  justify-content: center;
  padding: 0 ${t.space.sm}px;
`;

const StaticLabel = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.mono}px;
  color: ${t.colors.ink};
`;

const PinnedDot = styled.View`
  position: absolute;
  top: ${t.space.xs}px;
  right: ${t.space.xs}px;
  width: 14px;
  height: 14px;
  background-color: ${t.colors.ink};
`;

const AlignFrame = styled.View`
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  padding: ${t.space.xs}px;
  background-color: ${t.colors.surface};
  gap: ${t.space.xs}px;
`;

const AlignText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.ink};
  padding: ${t.space.xs}px ${t.space.sm}px;
  background-color: ${t.colors.surfaceMuted};
`;

const AlignStart = styled(AlignText)`
  text-align: start;
`;

const AlignEnd = styled(AlignText)`
  text-align: end;
`;

const AlignLeft = styled(AlignText)`
  text-align: left;
`;

const AlignRight = styled(AlignText)`
  text-align: right;
`;

/** Demonstrates `direction`, `:dir(ltr | rtl)`, `display: contents`, `position: static`, and `text-align: start | end`. */
export function DirectionBoard() {
  const [dir, setDir] = useState<'ltr' | 'rtl'>('ltr');
  return (
    <Stack>
      <Row>
        <Tag>direction + :dir(ltr | rtl)</Tag>
        <ToggleRow>
          {(['ltr', 'rtl'] as const).map(value => {
            const pressed = dir === value;
            return (
              <Toggle key={value} aria-pressed={pressed} onPress={() => setDir(value)}>
                <ToggleLabel aria-pressed={pressed}>{value.toUpperCase()}</ToggleLabel>
              </Toggle>
            );
          })}
        </ToggleRow>
        <DirectionalFrame data-dir={dir}>
          <InlineStartBox>
            <InlineStartLabel>margin-inline-start: lg</InlineStartLabel>
          </InlineStartBox>
          <DirProbe>
            <DirProbeLabel>{`inherited :dir(${dir})`}</DirProbeLabel>
          </DirProbe>
        </DirectionalFrame>
        <DirPair>
          <DirExplicitLtr>
            <DirProbeLabel>:dir(ltr)</DirProbeLabel>
          </DirExplicitLtr>
          <DirExplicitRtl>
            <DirProbeLabel>:dir(rtl)</DirProbeLabel>
          </DirExplicitRtl>
        </DirPair>
        <InlineMarkdown variant="brief">
          {`The dark box flips edges under \`direction: rtl\`, while \`:dir(ltr)\` (blue, left bar) and \`:dir(rtl)\` (amber, right bar) match both inherited and explicit directionality.`}
        </InlineMarkdown>
      </Row>

      <Row>
        <Tag>display: contents</Tag>
        <ContentsFrame>
          <ContentsWrapper>
            <ContentsChild>
              <ContentsChildLabel>child A</ContentsChildLabel>
            </ContentsChild>
            <ContentsChild>
              <ContentsChildLabel>child B</ContentsChildLabel>
            </ContentsChild>
          </ContentsWrapper>
        </ContentsFrame>
        <InlineMarkdown variant="brief">
          {`The wrapper carries loud red padding + border, but \`display: contents\` strips its principal box; children pack flush with no red around them. Red flashing through would mean the wrapper kept its box.`}
        </InlineMarkdown>
      </Row>

      <Row>
        <Tag>position: static</Tag>
        <Anchor>
          <StaticInner>
            <StaticLabel>static parent (no containing block)</StaticLabel>
          </StaticInner>
          <PinnedDot />
        </Anchor>
        <InlineMarkdown variant="brief">
          {`The pinned dot lives inside the static box but anchors to the outer relative frame's top-right edge. \`position: static\` doesn't establish a containing block.`}
        </InlineMarkdown>
      </Row>

      <Row>
        <Tag>text-align: start | end</Tag>
        <AlignFrame>
          <AlignStart>start</AlignStart>
          <AlignEnd>end</AlignEnd>
          <AlignLeft>left (reference)</AlignLeft>
          <AlignRight>right (reference)</AlignRight>
        </AlignFrame>
        <InlineMarkdown variant="brief">
          {`\`start\` and \`end\` resolve against the inherited writing direction on every platform, so they match \`left\` / \`right\` under LTR and swap under \`direction: rtl\`.`}
        </InlineMarkdown>
      </Row>
    </Stack>
  );
}
