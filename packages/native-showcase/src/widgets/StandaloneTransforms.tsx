import React from 'react';
import styled from 'styled-components/native';
import { theme as t } from '@/theme/tokens';

const Stack = styled.View`
  gap: ${t.space.md}px;

  @media (min-aspect-ratio: 1/1) {
    flex-direction: row;
    flex-wrap: wrap;
  }
`;

const Row = styled.View`
  flex-direction: row;
  align-items: center;
  gap: ${t.space.sm}px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  background-color: ${t.colors.bg};
  padding: ${t.space.xs}px ${t.space.sm}px;

  @media (min-aspect-ratio: 1/1) {
    flex: 1 1 45%;
    min-width: 300px;
  }
  @media (min-aspect-ratio: 4/3) {
    flex: 1 1 30%;
    min-width: 260px;
  }
`;

const RowLabel = styled.Text`
  flex: 1;
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  letter-spacing: 0.6px;
  text-transform: uppercase;
  color: ${t.colors.ink};
`;

const Idle = styled.View`
  width: 24px;
  height: 24px;
  background-color: ${t.colors.signalSoft};
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
`;

const Cell = styled.View`
  width: 24px;
  height: 24px;
  background-color: ${t.colors.ink};
`;

const TranslateX = styled(Cell)`
  translate: 20px;
`;

const TranslateXY = styled(Cell)`
  translate: 16px 10px;
`;

const Rotate = styled(Cell)`
  rotate: 30deg;
`;

const RotateNeg = styled(Cell)`
  rotate: -45deg;
`;

const ScaleUniform = styled(Cell)`
  scale: 1.4;
`;

const ScaleDown = styled(Cell)`
  scale: 0.7;
`;

const ScaleTwoAxis = styled(Cell)`
  scale: 1.6 0.7;
`;

const Combined = styled(Cell)`
  translate: 12px -6px;
  rotate: 20deg;
  scale: 1.2;
`;

const ComposedWithTransform = styled(Cell)`
  translate: 12px -4px;
  rotate: 15deg;
  scale: 1.15;
  transform: skewX(-14deg);
`;

const Matrix3d = styled(Cell)`
  transform: matrix3d(1.04, 0.49, 0, 0, -0.49, 1.04, 0, 0, 0, 0, 1, 0, 16, -6, 0, 1);
`;

const Perspective = styled(Cell)`
  perspective: 200px;
  transform: rotateY(35deg);
`;

const SwatchPair = styled.View`
  flex-direction: row;
  align-items: center;
  gap: ${t.space.xs}px;
  padding-right: ${t.space.md}px;
`;

interface DemoRowProps {
  children: React.ReactNode;
  label: string;
}

function DemoRow({ children, label }: DemoRowProps) {
  return (
    <Row>
      <RowLabel>{label}</RowLabel>
      <SwatchPair>
        <Idle />
        {children}
      </SwatchPair>
    </Row>
  );
}

/** Demonstrates standalone `translate`, `rotate`, `scale`, spec-order composition with `transform`, and `matrix3d()`. */
export function StandaloneTransforms() {
  return (
    <Stack>
      <DemoRow label="translate: 20px">
        <TranslateX />
      </DemoRow>
      <DemoRow label="translate: 16px 10px">
        <TranslateXY />
      </DemoRow>
      <DemoRow label="rotate: 30deg">
        <Rotate />
      </DemoRow>
      <DemoRow label="rotate: -45deg">
        <RotateNeg />
      </DemoRow>
      <DemoRow label="scale: 1.4">
        <ScaleUniform />
      </DemoRow>
      <DemoRow label="scale: 0.7">
        <ScaleDown />
      </DemoRow>
      <DemoRow label="scale: 1.6 0.7 (two-axis)">
        <ScaleTwoAxis />
      </DemoRow>
      <DemoRow label="translate + rotate + scale">
        <Combined />
      </DemoRow>
      <DemoRow label="translate + rotate + scale + transform">
        <ComposedWithTransform />
      </DemoRow>
      <DemoRow label="transform: matrix3d(...)">
        <Matrix3d />
      </DemoRow>
      <DemoRow label="perspective: 200px + rotateY(35deg)">
        <Perspective />
      </DemoRow>
    </Stack>
  );
}
