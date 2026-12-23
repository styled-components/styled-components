import type { PseudoState } from '../parser/ast';

/**
 * One bit per pseudo-class a native rule can read. A compiled style ORs the bits of every
 * pseudo-class it reads into `pseudoReads`, so the render path pays for a state only when a rule asks.
 * Kept apart from the matching code, which imports the compiler that imports these bits.
 */
export const PSEUDO_BIT = {
  checked: 1024,
  dirLtr: 256,
  dirRtl: 512,
  disabled: 8,
  empty: 128,
  enabled: 16,
  focus: 2,
  focusWithin: 16384,
  hover: 1,
  indeterminate: 4096,
  placeholderShown: 8192,
  pressed: 4,
  readOnly: 32,
  readWrite: 64,
  root: 32768,
  snapped: 65536,
  snappedX: 131072,
  snappedY: 262144,
  unchecked: 2048,
} as const satisfies Record<PseudoState, number>;

/** Each pseudo-class as an author writes it, for messages. */
export const PSEUDO_TO_SELECTOR = {
  checked: ':checked',
  dirLtr: ':dir(ltr)',
  dirRtl: ':dir(rtl)',
  disabled: ':disabled',
  empty: ':empty',
  enabled: ':enabled',
  focus: ':focus',
  focusWithin: ':focus-within',
  hover: ':hover',
  indeterminate: ':indeterminate',
  placeholderShown: ':placeholder-shown',
  pressed: ':active',
  readOnly: ':read-only',
  readWrite: ':read-write',
  root: ':root',
  snapped: ':snapped',
  snappedX: ':snapped-x',
  snappedY: ':snapped-y',
  unchecked: ':unchecked',
} as const satisfies Record<PseudoState, string>;

/** A Map, so an inherited name such as `constructor` is never a pseudo-class. */
export const KNOWN_PSEUDOS = /* @__PURE__ */ new Map<string, PseudoState>([
  ['active', 'pressed'],
  ['checked', 'checked'],
  ['disabled', 'disabled'],
  ['empty', 'empty'],
  ['enabled', 'enabled'],
  ['focus', 'focus'],
  ['focus-visible', 'focus'],
  ['focus-within', 'focusWithin'],
  ['hover', 'hover'],
  ['indeterminate', 'indeterminate'],
  ['placeholder-shown', 'placeholderShown'],
  ['read-only', 'readOnly'],
  ['read-write', 'readWrite'],
  ['root', 'root'],
  ['snapped', 'snapped'],
  ['snapped-x', 'snappedX'],
  ['snapped-y', 'snappedY'],
  ['unchecked', 'unchecked'],
]);

/** Pseudo-classes whose state comes from press, hover and focus events. */
export const INTERACTION_BITS = PSEUDO_BIT.hover | PSEUDO_BIT.focus | PSEUDO_BIT.pressed;

/** Pseudo-classes whose state comes from the element's props (core set checked in elementStates). */
export const ELEMENT_STATE_BITS =
  PSEUDO_BIT.disabled | PSEUDO_BIT.enabled | PSEUDO_BIT.readOnly | PSEUDO_BIT.readWrite;

/** Extended pseudo-classes evaluated only when a rule reads them. */
export const EXTENDED_PSEUDO_BITS =
  PSEUDO_BIT.empty |
  PSEUDO_BIT.dirLtr |
  PSEUDO_BIT.dirRtl |
  PSEUDO_BIT.checked |
  PSEUDO_BIT.unchecked |
  PSEUDO_BIT.indeterminate |
  PSEUDO_BIT.placeholderShown |
  PSEUDO_BIT.focusWithin |
  PSEUDO_BIT.root |
  PSEUDO_BIT.snapped |
  PSEUDO_BIT.snappedX |
  PSEUDO_BIT.snappedY;

/** Scroll-snap settled state pseudo-classes. */
export const SNAPPED_BITS = PSEUDO_BIT.snapped | PSEUDO_BIT.snappedX | PSEUDO_BIT.snappedY;
