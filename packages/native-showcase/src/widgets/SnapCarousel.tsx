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
  color: light-dark(#6b6862, #9a968d);
`;

const Frame = styled.View`
  height: 160px;
  border: ${t.borderWidth.hairline}px solid light-dark(#0e0e10, #f5f3ee);
  background-color: light-dark(#ebe7df, #1a1a1d);
`;

const SnapScroller = styled.ScrollView`
  scroll-snap-type: x mandatory;
`;

const FreeScroller = styled.ScrollView``;

const Card = styled.View<{ $bg: string; $fg: string; $w: number }>`
  width: ${p => p.$w}px;
  height: 160px;
  align-items: center;
  justify-content: center;
  background-color: ${p => p.$bg};
  scroll-snap-align: start;
`;

const CardLabel = styled.Text<{ $fg: string }>`
  font-family: ${t.fontFamily.heading};
  font-size: ${t.fontSize.display}px;
  color: ${p => p.$fg};
`;

const CardSub = styled.Text<{ $fg: string }>`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.monoSm}px;
  letter-spacing: 0.6px;
  text-transform: uppercase;
  color: ${p => p.$fg};
  opacity: 0.8;
`;

const PeekFrame = styled.View`
  position: relative;
  height: 88px;
  border: ${t.borderWidth.hairline}px solid light-dark(#0e0e10, #f5f3ee);
  background-color: light-dark(#ebe7df, #1a1a1d);
`;

const PeekSnapGuide = styled.View`
  position: absolute;
  top: 0;
  bottom: 0;
  left: 28px;
  width: 2px;
  z-index: 2;
  background-color: light-dark(#0e0e10, #f5f3ee);
`;

const PaddedSnapScroller = styled.ScrollView`
  scroll-snap-type: x mandatory;
  scroll-padding: 0px 20px;
`;

const PeekCard = styled.View<{ $bg: string }>`
  width: 148px;
  height: 86px;
  margin-right: 12px;
  scroll-snap-align: start;
  scroll-margin: 0px 8px;
  background-color: ${p => p.$bg};
  align-items: center;
  justify-content: center;
`;

const PeekCardLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.mono}px;
  color: #f5f3ee;
`;

const CARDS = [
  { bg: '#e4572e', label: 'One' },
  { bg: '#2e86ab', label: 'Two' },
  { bg: '#3a7d44', label: 'Three' },
] as const;

const PEEK_CARDS = [
  { bg: '#e4572e', label: 'Slide 1' },
  { bg: '#2e86ab', label: 'Slide 2' },
  { bg: '#3a7d44', label: 'Slide 3' },
  { bg: '#7c3aed', label: 'Slide 4' },
  { bg: '#d97706', label: 'Slide 5' },
  { bg: '#db2777', label: 'Slide 6' },
] as const;

function Carousel({ Scroller }: { Scroller: typeof SnapScroller }) {
  const [width, setWidth] = useState(0);
  return (
    <Scroller
      horizontal
      showsHorizontalScrollIndicator={false}
      onLayout={e => setWidth(e.nativeEvent.layout.width)}
    >
      {width > 0
        ? CARDS.map(card => (
            <Card key={card.label} $bg={card.bg} $fg="#f5f3ee" $w={width}>
              <CardLabel $fg="#f5f3ee">{card.label}</CardLabel>
              <CardSub $fg="#f5f3ee">flick me</CardSub>
            </Card>
          ))
        : null}
    </Scroller>
  );
}

/** Demonstrates `scroll-snap-type`, `scroll-snap-align`, `scroll-padding`, and `scroll-margin`. */
export function SnapCarousel() {
  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`Flick each carousel sideways. The first snaps to full cards, the second drifts freely, and the third offsets every snapped slide 28px inward via \`scroll-padding: 0 20px\` + \`scroll-margin: 0 8px\`.`}
      </InlineMarkdown>
      <Section>
        <SectionLabel>scroll-snap-type: x mandatory</SectionLabel>
        <Frame>
          <Carousel Scroller={SnapScroller} />
        </Frame>
      </Section>
      <Section>
        <SectionLabel>no scroll-snap (free drift)</SectionLabel>
        <Frame>
          <Carousel Scroller={FreeScroller} />
        </Frame>
      </Section>
      <Section>
        <SectionLabel>scroll-padding: 0 20px + scroll-margin: 0 8px (28px snap line)</SectionLabel>
        <PeekFrame>
          <PeekSnapGuide pointerEvents="none" />
          <PaddedSnapScroller horizontal showsHorizontalScrollIndicator={false}>
            {PEEK_CARDS.map(card => (
              <PeekCard key={card.label} $bg={card.bg}>
                <PeekCardLabel>{card.label}</PeekCardLabel>
              </PeekCard>
            ))}
          </PaddedSnapScroller>
        </PeekFrame>
      </Section>
      <Markdown variant="hint">
        {`Flick the third strip to Slide 2 or Slide 3: its left edge parks on the vertical 28px marker line, leaving a 28px peek of the previous slide.`}
      </Markdown>
    </Stack>
  );
}
