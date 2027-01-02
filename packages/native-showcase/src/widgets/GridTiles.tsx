import React from 'react';
import styled from 'styled-components/native';
import { theme as t } from '@/theme/tokens';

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
  color: ${t.colors.fgFaint};
`;

const Grid = styled.View`
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: ${t.space.xs}px;
  padding: ${t.space.xs}px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
`;

const AutoFillGrid = styled.View`
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(100px, 1fr));
  gap: ${t.space.xs}px;
  padding: ${t.space.xs}px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
`;

const RatioGrid = styled.View`
  display: grid;
  grid-template-columns: 1fr 2fr;
  gap: ${t.space.xs}px;
  padding: ${t.space.xs}px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
`;

const Tile = styled.View`
  height: 56px;
  align-items: center;
  justify-content: center;
  background-color: light-dark(#dfe6f5, #2a3350);
`;

const Wide = styled(Tile)`
  grid-column: span 2;
  background-color: light-dark(#0e0e10, #f5f3ee);
`;

const DarkTile = styled(Tile)`
  background-color: light-dark(#0e0e10, #f5f3ee);
`;

const Num = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.title}px;
  color: light-dark(#0e0e10, #f5f3ee);
`;

const WideNum = styled(Num)`
  color: light-dark(#f5f3ee, #0e0e10);
`;

const Label = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.mono}px;
  color: light-dark(#f5f3ee, #0e0e10);
`;

/** Demonstrates `display: grid` with `repeat(3, 1fr)` + `grid-column: span 2`, `repeat(auto-fill, minmax(100px, 1fr))`, and `1fr 2fr` tracks. */
export function GridTiles() {
  return (
    <Stack>
      <Section>
        <SectionLabel>repeat(3, 1fr) + grid-column: span 2</SectionLabel>
        <Grid>
          <Tile>
            <Num>1</Num>
          </Tile>
          <Wide>
            <WideNum>2</WideNum>
            <Label>span 2</Label>
          </Wide>
          <Tile>
            <Num>3</Num>
          </Tile>
          <Tile>
            <Num>4</Num>
          </Tile>
          <Tile>
            <Num>5</Num>
          </Tile>
          <Tile>
            <Num>6</Num>
          </Tile>
          <Tile>
            <Num>7</Num>
          </Tile>
          <Tile>
            <Num>8</Num>
          </Tile>
        </Grid>
      </Section>

      <Section>
        <SectionLabel>repeat(auto-fill, minmax(100px, 1fr))</SectionLabel>
        <AutoFillGrid>
          <Tile>
            <Num>A</Num>
          </Tile>
          <Tile>
            <Num>B</Num>
          </Tile>
          <Tile>
            <Num>C</Num>
          </Tile>
          <Tile>
            <Num>D</Num>
          </Tile>
        </AutoFillGrid>
      </Section>

      <Section>
        <SectionLabel>grid-template-columns: 1fr 2fr</SectionLabel>
        <RatioGrid>
          <Tile>
            <Num>1fr</Num>
          </Tile>
          <DarkTile>
            <WideNum>2fr</WideNum>
          </DarkTile>
        </RatioGrid>
      </Section>
    </Stack>
  );
}
