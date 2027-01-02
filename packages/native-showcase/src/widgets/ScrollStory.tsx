import React from 'react';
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

const Stage = styled.ScrollView`
  height: 280px;
  border-width: ${t.borderWidth.hairline}px;
  border-color: ${t.colors.border};
  border-radius: ${t.radius.md}px;
`;

const Content = styled.View`
  padding: ${t.space.md}px;
  gap: ${t.space.lg}px;
`;

const ProgressBar = styled.View`
  height: 10px;
  border-radius: 5px;
  background-color: light-dark(#3451b2, #8da2f0);
  transform-origin: left;
  animation: story-progress linear both;
  animation-timeline: scroll();
  @keyframes story-progress {
    from {
      transform: scaleX(0.04);
    }
    to {
      transform: scaleX(1);
    }
  }
`;

const HueDial = styled.View`
  height: 56px;
  border-radius: ${t.radius.md}px;
  animation: story-hue linear both;
  animation-timeline: scroll();
  @keyframes story-hue {
    from {
      background-color: #d4763c;
    }
    to {
      background-color: #3c7bd4;
    }
  }
`;

const Balloon = styled.View`
  width: 72px;
  height: 72px;
  align-self: center;
  border-radius: 36px;
  background-color: light-dark(#2f7d4f, #79c89a);
  animation: story-balloon linear both;
  animation-timeline: scroll();
  animation-range: 25% 75%;
  @keyframes story-balloon {
    from {
      transform: scale(0.45);
    }
    to {
      transform: scale(1.35);
    }
  }
`;

const Band = styled.View`
  height: 48px;
  border-radius: ${t.radius.sm}px;
  background-color: ${t.colors.ink};
`;
const BandEarly = styled(Band)`
  animation: story-reveal linear both;
  animation-timeline: scroll();
  animation-range: 5% 35%;
  @keyframes story-reveal {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
`;
const BandMid = styled(Band)`
  animation: story-reveal linear both;
  animation-timeline: scroll();
  animation-range: 35% 65%;
  @keyframes story-reveal {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
`;
const BandLate = styled(Band)`
  animation: story-reveal linear both;
  animation-timeline: scroll();
  animation-range: 65% 95%;
  @keyframes story-reveal {
    from {
      opacity: 0;
    }
    to {
      opacity: 1;
    }
  }
`;

const StickyHeader = styled.View`
  position: sticky;
  top: 0;
  z-index: 1;
  padding: ${t.space.xs}px ${t.space.sm}px;
  background-color: light-dark(#eef1f8, #232838);
  border-radius: ${t.radius.sm}px;
`;

const StickyLabel = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.monoSm}px;
  color: ${t.colors.ink};
`;

const Spacer = styled.View`
  height: 120px;
`;

const ViewCard = styled.View`
  height: 64px;
  margin: 0 ${t.space.md}px ${t.space.lg}px;
  border-radius: ${t.radius.md}px;
  align-items: center;
  justify-content: center;
  background-color: light-dark(#3451b2, #8da2f0);
  animation: view-reveal linear both;
  animation-timeline: view();
  animation-range: entry;
  @keyframes view-reveal {
    from {
      opacity: 0;
      transform: translateX(-48px) scale(0.9);
    }
    to {
      opacity: 1;
      transform: translateX(0px) scale(1);
    }
  }
`;

const ViewCardLabel = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#f5f3ee, #10131c);
`;

const NamedTimelineSubject = styled.View`
  margin: 0 ${t.space.md}px ${t.space.lg}px;
  padding: ${t.space.sm}px;
  gap: ${t.space.xs}px;
  border-radius: ${t.radius.md}px;
  border: ${t.borderWidth.hairline}px solid ${t.colors.border};
  background-color: light-dark(#f5f3ff, #1e1b4b);
  view-timeline: --story-chapter block;
  view-timeline-inset: 40px;
`;

const NamedTimelineFill = styled.View`
  height: 36px;
  border-radius: ${t.radius.sm}px;
  background-color: light-dark(#7c3aed, #a78bfa);
  align-items: center;
  justify-content: center;
  transform-origin: left;
  animation: named-chapter-fill linear both;
  animation-timeline: --story-chapter;
  animation-range: entry 0% cover 100%;
  @keyframes named-chapter-fill {
    from {
      opacity: 0.2;
      transform: scaleX(0.12);
    }
    to {
      opacity: 1;
      transform: scaleX(1);
    }
  }
`;

const NamedTimelineCaption = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#3b0764, #e9d5ff);
`;

const Footnote = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: ${t.fontSize.brief}px;
  color: ${t.colors.fgMuted};
  text-align: center;
`;

/** Demonstrates `animation-timeline: scroll()`, anonymous `view()`, named `view-timeline` with `view-timeline-inset`, and `animation-range`. */
export function ScrollStory() {
  return (
    <Stack>
      <Caption>
        scroll() / view() + named view-timeline (--story-chapter) + view-timeline-inset
      </Caption>
      <Stage nestedScrollEnabled>
        <StickyHeader>
          <StickyLabel>position: sticky (stays while the story scrolls)</StickyLabel>
        </StickyHeader>
        <Content>
          <ProgressBar />
          <HueDial />
          <BandEarly />
          <Balloon />
          <BandMid />
          <Spacer />
          <BandLate />
          <Footnote>release mid-scroll: the scene freezes with your finger</Footnote>
        </Content>
        <ViewCard>
          <ViewCardLabel>view() · slides in as it enters</ViewCardLabel>
        </ViewCard>
        <ViewCard>
          <ViewCardLabel>each card tracks its own visibility</ViewCardLabel>
        </ViewCard>
        <NamedTimelineSubject>
          <NamedTimelineCaption>
            view-timeline: --story-chapter · view-timeline-inset: 40px
          </NamedTimelineCaption>
          <NamedTimelineFill>
            <ViewCardLabel>animation-timeline: --story-chapter</ViewCardLabel>
          </NamedTimelineFill>
        </NamedTimelineSubject>
        <ViewCard>
          <ViewCardLabel>animation-range: entry</ViewCardLabel>
        </ViewCard>
        <Content>
          <Spacer />
        </Content>
      </Stage>
    </Stack>
  );
}
