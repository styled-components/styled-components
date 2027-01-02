import React, { useState } from 'react';
import styled from 'styled-components/native';
import { theme as t } from '@/theme/tokens';

const Stack = styled.View`
  gap: ${t.space.md}px;
`;

const Row = styled.View`
  flex-direction: row;
  align-items: baseline;
  justify-content: space-between;
  border-bottom-width: ${t.borderWidth.hairline}px;
  border-bottom-color: ${t.colors.border};
  padding-bottom: ${t.space.xs}px;
`;

const Tag = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  letter-spacing: 0.6px;
  text-transform: uppercase;
  color: ${t.colors.fgFaint};
`;

const TabularRow = styled(Row)`
  flex-direction: row;
  gap: ${t.space.md}px;
`;

const Numbers = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.ink};
  font-variant: tabular-nums;
`;

const ProportionalNumbers = styled.Text`
  font-family: ${t.fontFamily.mono};
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.ink};
  font-variant: proportional-nums;
`;

const NumericCompareRow = styled.View`
  flex-direction: row;
  flex-wrap: wrap;
  gap: ${t.space.sm}px;
  align-items: center;
`;

const NumericStack = styled.View`
  gap: 4px;
  align-items: flex-start;
`;

const TabularLonghandPill = styled.Text`
  font-family: system-ui;
  font-size: 20px;
  font-variant-numeric: tabular-nums;
  color: light-dark(#0f172a, #f8fafc);
  background-color: light-dark(#dbeafe, #1e3a8a);
  padding: 4px 10px;
  border-radius: 6px;
`;

const ProportionalLonghandPill = styled.Text`
  font-family: system-ui;
  font-size: 20px;
  font-variant-numeric: proportional-nums;
  color: light-dark(#0f172a, #f8fafc);
  background-color: light-dark(#e2e8f0, #1e293b);
  padding: 4px 10px;
  border-radius: 6px;
`;

const Clamped = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.fg};
  line-clamp: 2;
`;

const WebkitClamped = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.fg};
  -webkit-line-clamp: 2;
`;

const ConditionalClamp = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.ink};

  &[data-compact='true'] {
    line-clamp: 1;
  }
`;

const ToggleBtn = styled.Pressable`
  align-self: flex-start;
  padding: 6px 12px;
  border-radius: 6px;
  background-color: ${t.colors.ink};
`;

const ToggleBtnText = styled.Text`
  font-family: ${t.fontFamily.monoStrong};
  font-size: ${t.fontSize.monoSm}px;
  color: ${t.colors.bg};
`;

const Tracked = styled.Text`
  font-family: ${t.fontFamily.heading};
  font-size: ${t.fontSize.title}px;
  letter-spacing: 4px;
  color: ${t.colors.ink};
  text-transform: uppercase;
`;

const Decorated = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.ink};
  text-decoration: underline #ff00aa;
`;

const Struck = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.ink};
  text-decoration: line-through #ff00aa;
`;

const DecoratedDouble = styled(Decorated)`
  text-decoration: underline double #ff00aa;
`;

const DecoratedDotted = styled(Decorated)`
  text-decoration: underline dotted #ff00aa;
`;

const DecoratedDashed = styled(Decorated)`
  text-decoration: underline dashed #ff00aa;
`;

const DecoratedWavy = styled(Decorated)`
  text-decoration: underline wavy #ff00aa;
`;

const GenericSerif = styled.Text`
  font-family: serif;
  font-size: ${t.fontSize.title}px;
  color: ${t.colors.ink};
`;

const GenericSansSerif = styled.Text`
  font-family: sans-serif;
  font-size: ${t.fontSize.title}px;
  color: ${t.colors.ink};
`;

const GenericMonospace = styled.Text`
  font-family: monospace;
  font-size: ${t.fontSize.title}px;
  color: ${t.colors.ink};
`;

const GenericSystemUI = styled.Text`
  font-family: system-ui;
  font-size: ${t.fontSize.title}px;
  color: ${t.colors.ink};
`;

const GenericUIRounded = styled.Text`
  font-family: ui-rounded;
  font-size: ${t.fontSize.title}px;
  color: ${t.colors.ink};
`;

const GenericCursive = styled.Text`
  font-family: cursive;
  font-size: ${t.fontSize.title}px;
  color: ${t.colors.ink};
`;

const Oblique = styled.Text`
  font-family: system-ui;
  font-size: ${t.fontSize.body}px;
  color: ${t.colors.ink};
  font-style: oblique;
`;

const SizeBase = styled.Text`
  font-family: ${t.fontFamily.body};
  color: ${t.colors.ink};
`;
const SizeXXSmall = styled(SizeBase)`
  font-size: xx-small;
`;
const SizeXSmall = styled(SizeBase)`
  font-size: x-small;
`;
const SizeSmall = styled(SizeBase)`
  font-size: small;
`;
const SizeMedium = styled(SizeBase)`
  font-size: medium;
`;
const SizeLarge = styled(SizeBase)`
  font-size: large;
`;
const SizeXLarge = styled(SizeBase)`
  font-size: x-large;
`;
const SizeXXLarge = styled(SizeBase)`
  font-size: xx-large;
`;
const SizeXXXLarge = styled(SizeBase)`
  font-size: xxx-large;
`;

const RelativeScope = styled.View`
  font-size: medium;
  gap: ${t.space.xxs}px;
`;
const RelativeBase = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: 1em;
  color: ${t.colors.ink};
`;
const RelativeLarger = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: larger;
  color: ${t.colors.ink};
`;
const RelativeSmaller = styled.Text`
  font-family: ${t.fontFamily.body};
  font-size: smaller;
  color: ${t.colors.ink};
`;

const LONG = `Line clamp truncates to N visible lines and adds an ellipsis on overflow. The text-input here is intentionally long so the clamp can do its job and prove that the polyfill maps to numberOfLines.`;

/** Demonstrates OpenType numeric variants, `line-clamp` / `-webkit-line-clamp` (static and selector-conditional), `letter-spacing`, `text-decoration`, font-size keywords, and generic font families. */
export function TypeFeaturesShelf() {
  const [wideDigits, setWideDigits] = useState(false);
  const [compact, setCompact] = useState(true);

  return (
    <Stack>
      <TabularRow>
        <Tag>font-variant: tabular-nums</Tag>
        <Numbers>1,234.56 · 7,890.12</Numbers>
      </TabularRow>
      <TabularRow>
        <Tag>font-variant: proportional-nums</Tag>
        <ProportionalNumbers>1,234.56 · 7,890.12</ProportionalNumbers>
      </TabularRow>
      <Row>
        <Tag>font-variant-numeric: tabular-nums vs proportional-nums</Tag>
      </Row>
      <NumericCompareRow>
        <NumericStack>
          <TabularLonghandPill>{wideDigits ? '888,888.88' : '111,111.11'}</TabularLonghandPill>
          <TabularLonghandPill>888,888.88</TabularLonghandPill>
        </NumericStack>
        <NumericStack>
          <ProportionalLonghandPill>
            {wideDigits ? '888,888.88' : '111,111.11'}
          </ProportionalLonghandPill>
          <ProportionalLonghandPill>888,888.88</ProportionalLonghandPill>
        </NumericStack>
        <ToggleBtn onPress={() => setWideDigits(v => !v)}>
          <ToggleBtnText>Swap digits</ToggleBtnText>
        </ToggleBtn>
      </NumericCompareRow>
      <Row>
        <Tag>line-clamp · 2</Tag>
      </Row>
      <Clamped>{LONG}</Clamped>
      <Row>
        <Tag>-webkit-line-clamp · 2</Tag>
      </Row>
      <WebkitClamped>{LONG}</WebkitClamped>
      <Row>
        <Tag>conditional line-clamp · &amp;[data-compact=&apos;true&apos;]</Tag>
      </Row>
      <ConditionalClamp data-compact={String(compact)}>
        When compact mode is active this paragraph clamps to a single line with an ellipsis; toggle
        below to expand all wrapped lines.
      </ConditionalClamp>
      <ToggleBtn onPress={() => setCompact(v => !v)}>
        <ToggleBtnText>{compact ? 'Expand text' : 'Clamp to 1 line'}</ToggleBtnText>
      </ToggleBtn>
      <Row>
        <Tag>letter-spacing</Tag>
      </Row>
      <Tracked>Tracked heading</Tracked>
      <Row>
        <Tag>text-decoration</Tag>
      </Row>
      <Decorated>Underline keyed to a theme color.</Decorated>
      <Decorated>
        Multi-line underline check: this sentence is long on purpose so the layout wraps it across
        two or three visual lines, letting us verify that each wrapped segment receives its own
        colored underline that starts and ends at the line&apos;s content boundaries.
      </Decorated>
      <Struck>Strikethrough keyed to a theme color.</Struck>
      <Struck>
        Multi-line strikethrough check: another deliberately long sentence so we can confirm each
        wrapped line gets its own colored strike positioned around the x-height midline.
      </Struck>
      <DecoratedDouble>Double-stroke underline.</DecoratedDouble>
      <DecoratedDotted>Dotted underline.</DecoratedDotted>
      <DecoratedDashed>Dashed underline.</DecoratedDashed>
      <DecoratedWavy>Wavy underline.</DecoratedWavy>
      <Row>
        <Tag>font-size · absolute-size keywords</Tag>
      </Row>
      <SizeXXSmall>xx-small · 9px</SizeXXSmall>
      <SizeXSmall>x-small · 10px</SizeXSmall>
      <SizeSmall>small · 13px</SizeSmall>
      <SizeMedium>medium · 16px</SizeMedium>
      <SizeLarge>large · 18px</SizeLarge>
      <SizeXLarge>x-large · 24px</SizeXLarge>
      <SizeXXLarge>xx-large · 32px</SizeXXLarge>
      <SizeXXXLarge>xxx-large · 48px</SizeXXXLarge>
      <Row>
        <Tag>font-size · relative-size keywords</Tag>
      </Row>
      <RelativeScope>
        <RelativeBase>medium (anchor)</RelativeBase>
        <RelativeLarger>larger · steps up the ramp</RelativeLarger>
        <RelativeSmaller>smaller · steps down the ramp</RelativeSmaller>
      </RelativeScope>
      <Row>
        <Tag>generic font families</Tag>
      </Row>
      <GenericSerif>serif · Times New Roman / serif</GenericSerif>
      <GenericSansSerif>sans-serif · System / sans-serif</GenericSansSerif>
      <GenericMonospace>monospace · Menlo / monospace</GenericMonospace>
      <GenericSystemUI>system-ui · System / sans-serif</GenericSystemUI>
      <GenericUIRounded>ui-rounded · SF Pro Rounded / sans-serif</GenericUIRounded>
      <GenericCursive>cursive · Snell Roundhand / cursive</GenericCursive>
      <Row>
        <Tag>font-style: oblique</Tag>
      </Row>
      <Oblique>Oblique (maps to italic on native; rn-web uses the italic face).</Oblique>
    </Stack>
  );
}
