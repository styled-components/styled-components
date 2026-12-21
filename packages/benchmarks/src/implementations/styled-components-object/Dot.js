import styled from 'styled-components';
import View from './View';

export default styled(View).attrs(p => ({ style: { borderBottomColor: p.color } }))(p => ({
  borderBottomWidth: `${p.size / 2}px`,
  borderColor: 'transparent',
  borderLeftWidth: `${p.size / 2}px`,
  borderRightWidth: `${p.size / 2}px`,
  borderStyle: 'solid',
  borderTopWidth: 0,
  cursor: 'pointer',
  height: 0,
  marginLeft: `${p.x}px`,
  marginTop: `${p.y}px`,
  position: 'absolute',
  transform: 'translate(50%, 50%)',
  width: 0,
}));
