import React from 'react';
import styled from 'styled-components/native';
import { darkChip } from '@/components/captionStyles';
import { theme as t } from '@/theme/tokens';

const Stack = styled.View`
  gap: ${t.space.xl}px;
`;

const Row = styled.View`
  flex-direction: row;
  gap: ${t.space.lg}px;
  flex-wrap: wrap;
`;

const Card = styled.View`
  flex: 1 1 30%;
  min-width: 90px;
  height: 90px;
  background-color: ${t.colors.bg};
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  align-items: center;
  justify-content: center;
`;

const Caption = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  letter-spacing: 0.6px;
  color: ${t.colors.ink};
  text-transform: uppercase;
  text-align: center;
  ${darkChip}
`;

const Soft = styled(Card)`
  box-shadow: 0 6px 18px light-dark(rgba(14, 14, 16, 0.18), rgba(245, 243, 238, 0.08));
`;

const Layered = styled(Card)`
  box-shadow:
    0 1px 1px light-dark(rgba(14, 14, 16, 0.12), rgba(245, 243, 238, 0.05)),
    0 4px 8px light-dark(rgba(14, 14, 16, 0.1), rgba(245, 243, 238, 0.06)),
    0 16px 28px light-dark(rgba(14, 14, 16, 0.14), rgba(245, 243, 238, 0.08));
`;

const Inset = styled(Card)`
  box-shadow: inset 0 0 0 4px ${t.colors.ink};
  padding: ${t.space.xs}px;
`;

const Spread = styled(Card)`
  box-shadow: 0 0 0 6px ${t.colors.fail};
`;

const Themed = styled(Card)`
  box-shadow: 0 4px 14px ${t.colors.fail};
`;

const Multi = styled(Card)`
  box-shadow:
    inset 0 0 0 2px light-dark(rgba(14, 14, 16, 0.4), rgba(245, 243, 238, 0.3)),
    0 14px 30px light-dark(rgba(14, 14, 16, 0.4), rgba(245, 243, 238, 0.18));
  padding: ${t.space.xxs}px;
`;

const LonghandCast = styled(Card)`
  box-shadow-offset: 8px 10px;
  box-shadow-blur: 14px;
  box-shadow-spread: 2px;
  box-shadow-color: light-dark(rgba(15, 23, 42, 0.42), rgba(56, 189, 248, 0.5));
`;

const LonghandRing = styled(Card)`
  box-shadow-offset: 0px 0px;
  box-shadow-blur: 0px;
  box-shadow-spread: 6px;
  box-shadow-color: ${t.colors.fail};
`;

/** Demonstrates `box-shadow` shorthand layers and `box-shadow-*` longhands. */
export function ShadowComposer() {
  return (
    <Stack>
      <Row>
        <Soft>
          <Caption>soft</Caption>
        </Soft>
        <Layered>
          <Caption>layered · 3</Caption>
        </Layered>
        <Inset>
          <Caption>inset</Caption>
        </Inset>
      </Row>
      <Row>
        <Spread>
          <Caption>spread</Caption>
        </Spread>
        <Themed>
          <Caption>theme color</Caption>
        </Themed>
        <Multi>
          <Caption>inset + outer</Caption>
        </Multi>
      </Row>
      <Row>
        <LonghandCast>
          <Caption>longhands · cast</Caption>
        </LonghandCast>
        <LonghandRing>
          <Caption>longhands · ring</Caption>
        </LonghandRing>
      </Row>
    </Stack>
  );
}
