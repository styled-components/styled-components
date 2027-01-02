import styled from './constructors/styled';
import type { LibraryStyled, Styled, StyledInstance } from './constructors/styled';

export * from './base';

/** @internal */
export { ScGlobalStyle, ScStyle } from './models/ScStyle';
export {
  CompiledAst,
  CSSKeyframes,
  CSSObject,
  CSSProp,
  CSSProperties,
  CSSPseudos,
  CustomStyle,
  DataAttributes,
  DefaultTheme,
  ExecutionContext,
  ExecutionProps,
  FastOmit,
  Interpolation,
  IStyledComponent,
  IStyledComponentFactory,
  IStyledStatics,
  PolymorphicComponent,
  PolymorphicComponentProps,
  RuleSet,
  Runtime,
  StyledComponent,
  StyledObject,
  StyledOptions,
  StyleFunction,
  SupportedHTMLElements,
  WebTarget,
} from './types';
export { styled as default, styled };
export type { LibraryStyled, Styled, StyledInstance };
