import React, { useState } from 'react';
import { Pressable } from 'react-native';
import styled from 'styled-components/native';
import { theme as t } from '@/theme/tokens';

const Stack = styled.View`
  gap: ${t.space.sm}px;
`;

const Caption = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.monoSm}px;
  color: ${t.colors.fgMuted};
`;

const Field = styled.View`
  container-type: size;
  height: 220px;
  border-width: ${t.borderWidth.hairline}px;
  border-color: ${t.colors.border};
  border-radius: ${t.radius.md}px;
`;

const SaveButton = styled.View<{ $shift: boolean }>`
  anchor-name: --save;
  position: absolute;
  top: ${p => (p.$shift ? 124 : 64)}px;
  left: ${p => (p.$shift ? 96 : 20)}px;
  padding: ${t.space.xs}px ${t.space.md}px;
  border-radius: ${t.radius.sm}px;
  background-color: light-dark(#3451b2, #8da2f0);
`;

const SaveLabel = styled.Text`
  color: light-dark(#ffffff, #10131c);
  font-family: ${t.fontFamily.heading};
  font-size: ${t.fontSize.brief}px;
`;

const TipBelow = styled.View`
  position: absolute;
  top: calc(anchor(--save bottom) + 6px);
  left: anchor(--save left);
  width: anchor-size(--save width);
  padding: ${t.space.xs}px;
  border-radius: ${t.radius.sm}px;
  background-color: ${t.colors.ink};
`;

const TipAboveRight = styled.View`
  position: absolute;
  bottom: calc(anchor(--save top) + 6px);
  right: anchor(--save right);
  padding: 4px 8px;
  border-radius: ${t.radius.sm}px;
  background-color: light-dark(#e11d48, #fb7185);
`;

const TipRightArea = styled.View`
  position: absolute;
  position-anchor: --save;
  position-area: right center;
  margin-left: 6px;
  padding: 4px 8px;
  border-radius: ${t.radius.sm}px;
  justify-content: center;
  background-color: light-dark(#0d9488, #2dd4bf);
`;

const TipLabel = styled.Text`
  color: light-dark(#ffffff, #10131c);
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.monoSm}px;
  text-align: center;
`;

/** Demonstrates `anchor-name`, `anchor()` on `top`/`left`/`bottom`/`right`, `anchor-size()`, and `position-anchor` + `position-area`. */
export function AnchoredTooltip() {
  const [shift, setShift] = useState(false);

  return (
    <Stack>
      <Caption>
        top/left + anchor-size() (below) · bottom/right (above) · position-area (right)
      </Caption>
      <Field>
        <Pressable onPress={() => setShift(s => !s)}>
          <SaveButton $shift={shift}>
            <SaveLabel>Save (tap me)</SaveLabel>
          </SaveButton>
        </Pressable>
        <TipAboveRight>
          <TipLabel>bottom/right</TipLabel>
        </TipAboveRight>
        <TipBelow>
          <TipLabel>top/left + width</TipLabel>
        </TipBelow>
        <TipRightArea>
          <TipLabel>position-area</TipLabel>
        </TipRightArea>
      </Field>
    </Stack>
  );
}
