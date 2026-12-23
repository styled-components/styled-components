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
  gap: ${t.space.sm}px;
  align-items: center;
`;

const EmptyProbe = styled.View`
  flex: 1;
  min-height: 44px;
  padding: 8px;
  border-radius: 6px;
  border: 2px dashed ${t.colors.border};
  background-color: light-dark(#e0f2fe, #0c4a6e);
  justify-content: center;

  &:empty {
    background-color: light-dark(#fecaca, #7f1d1d);
    border-color: light-dark(#dc2626, #f87171);
  }
`;

const DirBox = styled.View<{ $rtl: boolean }>`
  flex: 1;
  direction: ${p => (p.$rtl ? 'rtl' : 'ltr')};
  padding: 8px;
  border-radius: 6px;
  border: 1px solid ${t.colors.border};

  &:dir(rtl) {
    background-color: light-dark(#fef3c7, #78350f);
  }

  &:dir(ltr) {
    background-color: light-dark(#dbeafe, #1e3a8a);
  }
`;

const StyledSwitch = styled.Switch`
  padding: 4px;
  border-radius: 20px;

  &:checked {
    background-color: light-dark(#dcfce7, #14532d);
  }

  &:unchecked {
    background-color: light-dark(#fee2e2, #7f1d1d);
  }

  &:indeterminate {
    background-color: light-dark(#fef3c7, #78350f);
  }
`;

const FocusWrapper = styled.View`
  padding: 8px;
  border-radius: 8px;
  border: 2px solid ${t.colors.border};
  background-color: light-dark(#f8fafc, #0f172a);

  &:focus-within {
    border-color: light-dark(#7c3aed, #a78bfa);
    background-color: light-dark(#f5f3ff, #2e1065);
  }
`;

const StyledInput = styled.TextInput`
  border: 2px solid ${t.colors.border};
  border-radius: 6px;
  padding: 8px 10px;
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.mono}px;
  color: ${t.colors.ink};

  &:placeholder-shown {
    border-color: light-dark(#f59e0b, #fbbf24);
  }

  &::placeholder {
    color: light-dark(#64748b, #94a3b8);
  }

  &::selection {
    color: light-dark(#1d4ed8, #93c5fd);
  }
`;

const RootBox = styled.View`
  padding: 6px 10px;
  border-radius: 6px;
  background-color: light-dark(#f1f5f9, #1e293b);

  :root & {
    border-left: 4px solid light-dark(#0ea5e9, #38bdf8);
  }
`;

const HasChildMark = styled.View`
  padding: 4px 8px;
  border-radius: 4px;
  background-color: light-dark(#10b981, #059669);
`;

const HasHost = styled.View`
  padding: 8px;
  border-radius: 6px;
  border: 2px solid ${t.colors.border};
  background-color: light-dark(#f8fafc, #0f172a);
  gap: 6px;

  &:has(> ${HasChildMark}) {
    border-color: light-dark(#16a34a, #4ade80);
  }

  &:has([data-flag][data-active]) {
    background-color: light-dark(#dcfce7, #14532d);
  }
`;

const Grand = styled.View`
  padding: 8px;
  border-radius: 6px;
  border: 1px solid ${t.colors.border};
`;

const Mid = styled.View`
  padding: 6px;
  border-radius: 4px;
`;

const DeepTarget = styled.View`
  padding: 6px 10px;
  border-radius: 4px;
  background-color: light-dark(#e2e8f0, #1e293b);

  ${Grand} ${Mid} > & {
    background-color: light-dark(#6366f1, #818cf8);
  }
`;

const StarLabel = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: ${t.colors.ink};

  &::before {
    content: "★ ";
    color: light-dark(#d97706, #fbbf24);
  }

  &::after {
    content: " ★";
    color: light-dark(#d97706, #fbbf24);
  }
`;

const BadgeText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: light-dark(#0f172a, #f8fafc);
`;

const LightText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: #ffffff;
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

/**
 * Verifies :empty, :dir(), :checked/:unchecked/:indeterminate,
 * :placeholder-shown, ::placeholder, ::selection, :focus-within, :root,
 * compound :has(), multi-hop combinators, and ::before/::after content.
 */
export function SelectorsPseudoElementsWidget() {
  const [empty, setEmpty] = useState(true);
  const [checked, setChecked] = useState(false);
  const [flagActive, setFlagActive] = useState(true);

  return (
    <Stack>
      <InlineMarkdown variant="brief">
        {`\`:empty\`, \`:dir()\`, \`:checked\`, \`:placeholder-shown\`, \`:focus-within\`, compound \`:has()\`, multi-hop combinators, and \`::before\`/\`::after\`.`}
      </InlineMarkdown>

      <Section>
        <SectionLabel>:empty + :dir(rtl) / :dir(ltr)</SectionLabel>
        <Row>
          <EmptyProbe>{empty ? null : <BadgeText>Not empty</BadgeText>}</EmptyProbe>
          <ToggleBtn onPress={() => setEmpty(v => !v)}>
            <ToggleBtnText>{empty ? 'Fill' : 'Empty'}</ToggleBtnText>
          </ToggleBtn>
        </Row>
        <Row>
          <DirBox $rtl={false}>
            <BadgeText>:dir(ltr)</BadgeText>
          </DirBox>
          <DirBox $rtl>
            <BadgeText>:dir(rtl)</BadgeText>
          </DirBox>
        </Row>
      </Section>

      <Section>
        <SectionLabel>:checked / :unchecked / :indeterminate on Switch</SectionLabel>
        <Row>
          <StyledSwitch value={checked} onValueChange={setChecked} />
          <BadgeText>{checked ? ':checked' : ':unchecked'}</BadgeText>
        </Row>
      </Section>

      <Section>
        <SectionLabel>
          :focus-within + :placeholder-shown + ::placeholder + ::selection
        </SectionLabel>
        <FocusWrapper>
          <StyledInput placeholder="Type or select text here" />
        </FocusWrapper>
      </Section>

      <Section>
        <SectionLabel>:root + compound :has(&gt; Child) / :has([a][b])</SectionLabel>
        <RootBox>
          <BadgeText>:root matched</BadgeText>
        </RootBox>
        <HasHost>
          <HasChildMark>
            <LightText>direct child</LightText>
          </HasChildMark>
          {flagActive ? (
            <BadgeText data-flag="true" data-active="true">
              [data-flag][data-active] present
            </BadgeText>
          ) : null}
          <ToggleBtn onPress={() => setFlagActive(v => !v)}>
            <ToggleBtnText>{flagActive ? 'Remove flag' : 'Add flag'}</ToggleBtnText>
          </ToggleBtn>
        </HasHost>
      </Section>

      <Section>
        <SectionLabel>multi-hop combinator + ::before / ::after</SectionLabel>
        <Grand>
          <Mid>
            <DeepTarget>
              <LightText>Grand Mid &gt; DeepTarget</LightText>
            </DeepTarget>
          </Mid>
        </Grand>
        <StarLabel>pseudo-element stars</StarLabel>
      </Section>

      <Markdown variant="hint">
        {`Focus the input to trigger \`:focus-within\` on the outer frame and flip the amber \`:placeholder-shown\` border when typing.`}
      </Markdown>
    </Stack>
  );
}
