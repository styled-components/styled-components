import React, { useState } from 'react';
import styled from 'styled-components/native';
import { theme as t } from '@/theme/tokens';
import { InlineMarkdown, Markdown } from '../components/Markdown';

const Stack = styled.View`
  gap: ${t.space.md}px;
`;

const ToggleRow = styled.View`
  flex-direction: row;
  flex-wrap: wrap;
  gap: ${t.space.xs}px;
`;

const Toggle = styled.Pressable`
  padding: 6px 12px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  background-color: ${t.colors.bg};
  &[aria-pressed='true'] {
    background-color: ${t.colors.ink};
  }
`;

const ToggleLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  letter-spacing: 0.6px;
  text-transform: uppercase;
  color: ${t.colors.ink};
  &[aria-pressed='true'] {
    color: ${t.colors.bg};
  }
`;

const ControlBlock = styled.View`
  gap: ${t.space.xs}px;
`;

const ControlLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  letter-spacing: 0.6px;
  text-transform: uppercase;
  color: ${t.colors.fgFaint};
`;

const ScrollFrame = styled.View`
  height: 220px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  background-color: ${t.colors.surface};
`;

const ScrollAA = styled.ScrollView`
  overscroll-behavior: auto;
  scrollbar-width: auto;
`;
const ScrollAN = styled.ScrollView`
  overscroll-behavior: auto;
  scrollbar-width: none;
`;
const ScrollCA = styled.ScrollView`
  overscroll-behavior: contain;
  scrollbar-width: auto;
`;
const ScrollCN = styled.ScrollView`
  overscroll-behavior: contain;
  scrollbar-width: none;
`;
const ScrollNA = styled.ScrollView`
  overscroll-behavior: none;
  scrollbar-width: auto;
`;
const ScrollNN = styled.ScrollView`
  overscroll-behavior: none;
  scrollbar-width: none;
`;

const Item = styled.View`
  padding: ${t.space.md}px ${t.space.sm}px;
  border-bottom-width: ${t.borderWidth.hairline}px;
  border-bottom-color: ${t.colors.rule};
`;

const ItemLabel = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.ink};
`;

const OverflowCompareRow = styled.View`
  flex-direction: row;
  flex-wrap: wrap;
  gap: 36px;
  padding-bottom: 18px;
`;

const OverflowBoxBase = styled.View`
  width: 132px;
  height: 52px;
  border-radius: 6px;
  border: 2px solid ${t.colors.border};
  background-color: light-dark(#e2e8f0, #1e293b);
  justify-content: center;
  padding: 0 8px;
`;

const OverflowClippedBox = styled(OverflowBoxBase)`
  overflow-x: hidden;
  overflow-y: hidden;
`;

const OverflowVisibleBox = styled(OverflowBoxBase)`
  overflow-x: visible;
  overflow-y: visible;
`;

const OverflowXBar = styled.View`
  width: 164px;
  height: 22px;
  border-radius: 4px;
  background-color: light-dark(#0284c7, #38bdf8);
  justify-content: center;
  padding: 0 6px;
`;

const OverflowYTag = styled.View`
  position: absolute;
  right: 8px;
  bottom: -14px;
  height: 22px;
  padding: 0 6px;
  border-radius: 4px;
  background-color: light-dark(#e11d48, #fb7185);
  justify-content: center;
`;

const OverflowPillText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: #ffffff;
`;

const ROWS = Array.from({ length: 24 }, (_, i) => `Row ${i + 1}`);

type OverscrollMode = 'auto' | 'contain' | 'none';
type ScrollbarMode = 'auto' | 'none';

function ScrollVariant({
  children,
  overscroll,
  scrollbar,
}: {
  children: React.ReactNode;
  overscroll: OverscrollMode;
  scrollbar: ScrollbarMode;
}) {
  if (overscroll === 'auto' && scrollbar === 'auto')
    return <ScrollAA nestedScrollEnabled>{children}</ScrollAA>;
  if (overscroll === 'auto') return <ScrollAN nestedScrollEnabled>{children}</ScrollAN>;
  if (overscroll === 'contain' && scrollbar === 'auto')
    return <ScrollCA nestedScrollEnabled>{children}</ScrollCA>;
  if (overscroll === 'contain') return <ScrollCN nestedScrollEnabled>{children}</ScrollCN>;
  if (scrollbar === 'auto') return <ScrollNA nestedScrollEnabled>{children}</ScrollNA>;
  return <ScrollNN nestedScrollEnabled>{children}</ScrollNN>;
}

interface SegmentedProps<T extends string> {
  onChange: (next: T) => void;
  value: T;
  values: ReadonlyArray<T>;
}

function Segmented<T extends string>({ onChange, value, values }: SegmentedProps<T>) {
  return (
    <ToggleRow>
      {values.map(v => {
        const pressed = v === value;
        return (
          <Toggle key={v} aria-pressed={pressed} onPress={() => onChange(v)}>
            <ToggleLabel aria-pressed={pressed}>{v}</ToggleLabel>
          </Toggle>
        );
      })}
    </ToggleRow>
  );
}

/** Demonstrates `overscroll-behavior`, `scrollbar-width`, and `overflow-x` / `overflow-y` clipping. */
export function ScrollSurfacesBoard() {
  const [overscroll, setOverscroll] = useState<OverscrollMode>('auto');
  const [scrollbar, setScrollbar] = useState<ScrollbarMode>('auto');
  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`Drag the list past its top or bottom edge - the bounce / over-scroll glow follows the active \`overscroll-behavior\`. Indicator visibility tracks \`scrollbar-width\`.`}
      </InlineMarkdown>
      <ControlBlock>
        <ControlLabel>overscroll-behavior</ControlLabel>
        <Segmented
          values={['auto', 'contain', 'none'] as const}
          value={overscroll}
          onChange={setOverscroll}
        />
      </ControlBlock>
      <ControlBlock>
        <ControlLabel>scrollbar-width</ControlLabel>
        <Segmented values={['auto', 'none'] as const} value={scrollbar} onChange={setScrollbar} />
      </ControlBlock>
      <ScrollFrame>
        <ScrollVariant overscroll={overscroll} scrollbar={scrollbar}>
          {ROWS.map(label => (
            <Item key={label}>
              <ItemLabel>{label}</ItemLabel>
            </Item>
          ))}
        </ScrollVariant>
      </ScrollFrame>
      <ControlBlock>
        <ControlLabel>overflow-x / overflow-y: hidden vs visible</ControlLabel>
        <OverflowCompareRow>
          <OverflowClippedBox>
            <OverflowXBar>
              <OverflowPillText>clipped x + y</OverflowPillText>
            </OverflowXBar>
            <OverflowYTag>
              <OverflowPillText>y</OverflowPillText>
            </OverflowYTag>
          </OverflowClippedBox>
          <OverflowVisibleBox>
            <OverflowXBar>
              <OverflowPillText>visible spill</OverflowPillText>
            </OverflowXBar>
            <OverflowYTag>
              <OverflowPillText>y</OverflowPillText>
            </OverflowYTag>
          </OverflowVisibleBox>
        </OverflowCompareRow>
      </ControlBlock>
      <Markdown variant="hint">
        {`The left box clips both the wide blue bar and the bottom pink tag via \`overflow-x: hidden; overflow-y: hidden\`; the right reference box leaves both axes \`visible\`.`}
      </Markdown>
    </Stack>
  );
}
