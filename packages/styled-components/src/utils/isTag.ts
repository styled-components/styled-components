import type { StyledTarget } from '../types';

export default function isTag(target: StyledTarget<'web'>): target is string {
  if (typeof target !== 'string') return false;
  if (!__DEV__) return true;
  return target.charAt(0) === target.charAt(0).toLowerCase();
}
