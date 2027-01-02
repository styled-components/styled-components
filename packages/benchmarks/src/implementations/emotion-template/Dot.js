import styled from '@emotion/styled';
import React from 'react';
import View from './View';

const StyledDot = styled(View)`
  position: absolute;
  cursor: pointer;
  width: 0;
  height: 0;
  border-color: transparent;
  border-style: solid;
  border-top-width: 0;
  transform: translate(50%, 50%);
  margin-left: ${props => `${props.x}px`};
  margin-top: ${props => `${props.y}px`};
  border-right-width: ${props => `${props.size / 2}px`};
  border-bottom-width: ${props => `${props.size / 2}px`};
  border-left-width: ${props => `${props.size / 2}px`};
`;

export default function Dot({ color, ...props }) {
  return <StyledDot {...props} style={{ borderBottomColor: color }} />;
}
