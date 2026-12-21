import { SC_ATTR, SC_ATTR_ACTIVE, SC_ATTR_VERSION, SC_VERSION } from '../constants';
import { InsertionTarget } from '../types';
import styledError from '../utils/error';
import getNonce from '../utils/nonce';

/** Cross-realm check for a Constructable `CSSStyleSheet` target without referencing DOM globals. */
export const isCSSStyleSheet = (target?: InsertionTarget | undefined): target is CSSStyleSheet =>
  typeof target === 'object' && target !== null && 'insertRule' in target && 'cssRules' in target;

export const makeStyleTag = (
  target?: HTMLElement | ShadowRoot | undefined,
  nonce?: string | undefined
): HTMLStyleElement => {
  if (typeof document === 'undefined') throw styledError(20);

  const parent = target || document.head;
  const style = (parent.ownerDocument ?? document).createElement('style');
  const list = parent.querySelectorAll<HTMLStyleElement>(`style[${SC_ATTR}]`);
  const prevStyle = list[list.length - 1];

  style.setAttribute(SC_ATTR, SC_ATTR_ACTIVE);
  style.setAttribute(SC_ATTR_VERSION, SC_VERSION);

  const resolvedNonce = nonce || getNonce();
  if (resolvedNonce) style.setAttribute('nonce', resolvedNonce);

  parent.insertBefore(style, prevStyle ? prevStyle.nextSibling : null);

  return style;
};

export const getSheet = (tag: HTMLStyleElement): CSSStyleSheet => {
  if (tag.sheet) return tag.sheet;
  throw styledError(17);
};
