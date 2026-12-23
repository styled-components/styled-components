import type React from 'react';
import type { PseudoBearingConditionalStyle } from '../models/compileNative';
import type { PseudoState, PseudoTerm } from '../parser/ast';
import type { Dict } from '../types';
import { warnOnce } from '../utils/warnOnce';
import {
  attrMatches,
  checkableStateBits,
  combinatorMatches,
  conditionMatches,
  elementStates,
  hasMatches,
  isChildrenEmpty,
  isPlaceholderShown,
  type MatchedLayers,
  nthChildMatches,
  pushMatched,
  STATELESS_PSEUDO_MASKS,
  textInputDisabled,
} from './conditionMatching';
import type { ContainerContextValue } from './NativeStyleContext';
import type { ParentContextValue } from './ParentContext';
import { PSEUDO_BIT, PSEUDO_TO_SELECTOR } from './pseudoBits';
import type { InteractionState } from './publishCascade';
import type { MediaQueryEnv } from './responsive';
import type { ResolveEnv } from './transform/polyfills/resolvers';

export { elementStates, STATELESS_PSEUDO_MASKS };

/**
 * Translates the props that mean "disabled" or "read-only" into the ones React Native's TextInput reads,
 * in place on the forwarded-props bag. A no-op for every other target.
 */
export function normalizeDisabledProps(host: string | undefined, forwarded: Dict<unknown>): void {
  if (host !== 'TextInput') return;
  if (textInputDisabled(forwarded)) {
    // `readOnly` alone decides editability in React Native; `editable` stays for an `Animated` wrapper
    // whose inner input reads `editable` only.
    forwarded.readOnly = true;
    forwarded.editable = false;
    forwarded.focusable = false;
    forwarded['aria-disabled'] = true;
    // `tabIndex` overrides `focusable`.
    delete forwarded.tabIndex;
  } else if (forwarded['aria-readonly'] === true) {
    forwarded.readOnly = true;
  }
}

/** Why a stateless target never matches a pseudo-class, and what to use instead. */
function inertReason(pseudo: PseudoState, targetName: string, supported: number): string {
  if (supported === 0) {
    return (
      'it never applies the `style` it is given. ' +
      (targetName === 'Button'
        ? 'Use `styled.Pressable` around a `Text` instead.'
        : 'Style its child instead.')
    );
  }
  if (pseudo === 'disabled') {
    return (
      targetName +
      ' cannot be disabled. Use `styled.Pressable`, `styled.Switch`, `styled.Text`, `styled.TouchableOpacity`, `styled.TouchableHighlight`, `styled.TextInput`, or a custom component given `disabled`.'
    );
  }
  if (pseudo === 'readWrite') {
    return (
      targetName +
      ' cannot be edited. Use `styled.TextInput`, or a custom component given `readOnly={false}` or `editable={true}`.'
    );
  }
  if (pseudo === 'placeholderShown') {
    return (
      targetName +
      ' cannot show placeholder text. Use `styled.TextInput` with a `placeholder` prop.'
    );
  }
  return (
    targetName +
    ' has no press, hover or focus state. Use `styled.Pressable` for press / hover / focus styling, or fence a web-only rule behind `@media (hover: hover)`.'
  );
}

/** Warns once for a pseudo-class a stateless target cannot match. */
function warnInertPseudo(pseudo: PseudoState, targetName: string, supported: number): void {
  const selector = PSEUDO_TO_SELECTOR[pseudo];
  warnOnce(
    'native-pseudo-state-inert',
    '`' +
      selector +
      '` styles on a styled ' +
      targetName +
      ' never apply on React Native: ' +
      inertReason(pseudo, targetName, supported),
    targetName + ':' + selector
  );
}

/**
 * Dev warning for pseudo-class rules a stateless target can never match: each term of an entry is
 * tested against what the target supports (`STATELESS_PSEUDOS`), and a negated term never warns.
 * Skips buckets whose environmental gate (media / container / supports) does not currently
 * match, so a web-only rule fenced behind `@media (hover: hover)` stays silent on touch platforms.
 */
export function warnInertPseudoStates(
  entries: PseudoBearingConditionalStyle[],
  env: MediaQueryEnv,
  containerCtx: Pick<ContainerContextValue, 'named' | 'nearest'>,
  targetName: string,
  customProperties?: ReadonlyMap<string, string> | null
): void {
  const supported = STATELESS_PSEUDO_MASKS.get(targetName) ?? 0;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const pseudo = entry.type === 'pseudo' ? entry.condition : entry.pseudo;
    if (
      entry.type !== 'pseudo' &&
      entry.type !== 'attr' &&
      entry.type !== 'combinator' &&
      entry.type !== 'nthChild' &&
      entry.type !== 'has' &&
      !conditionMatches(entry, env, containerCtx, customProperties)
    ) {
      continue;
    }

    // `negate` on a compound entry negates its structural gate, not the pseudo-class.
    const negated = (entry.type === 'pseudo' ? entry.negate : entry.pseudoNegate) === true;
    if (!negated && (supported & PSEUDO_BIT[pseudo]) === 0) {
      warnInertPseudo(pseudo, targetName, supported);
    }

    if (entry.and === undefined) continue;
    for (let j = 0; j < entry.and.length; j++) {
      const term = entry.and[j];
      if (!term.negate && (supported & PSEUDO_BIT[term.pseudo]) === 0) {
        warnInertPseudo(term.pseudo, targetName, supported);
      }
    }
  }
}

/** Optional runtime context for computing extended pseudo-state bits. */
export interface ExtendedPseudoStateInput {
  direction: 'ltr' | 'rtl';
  focusWithin: boolean;
  isRoot: boolean;
  snapped: boolean;
  snappedX: boolean;
  snappedY: boolean;
}

/**
 * Computes extended pseudo-class bits (`:empty`, `:dir()`, `:checked`,
 * `:unchecked`, `:indeterminate`, `:placeholder-shown`, `:focus-within`,
 * `:root`, `:snapped*`). Called only when a compiled style reads one of
 * {@link EXTENDED_PSEUDO_BITS}.
 */
export function extendedElementStates(
  host: string | undefined,
  forwarded: Dict<unknown>,
  reads: number,
  extra: ExtendedPseudoStateInput
): number {
  let bits = 0;
  if ((reads & PSEUDO_BIT.empty) !== 0 && isChildrenEmpty(forwarded.children as React.ReactNode)) {
    bits |= PSEUDO_BIT.empty;
  }
  if ((reads & (PSEUDO_BIT.dirLtr | PSEUDO_BIT.dirRtl)) !== 0) {
    bits |= extra.direction === 'rtl' ? PSEUDO_BIT.dirRtl : PSEUDO_BIT.dirLtr;
  }
  if ((reads & (PSEUDO_BIT.checked | PSEUDO_BIT.unchecked | PSEUDO_BIT.indeterminate)) !== 0) {
    bits |= checkableStateBits(host, forwarded);
  }
  if ((reads & PSEUDO_BIT.placeholderShown) !== 0 && isPlaceholderShown(host, forwarded)) {
    bits |= PSEUDO_BIT.placeholderShown;
  }
  if ((reads & PSEUDO_BIT.focusWithin) !== 0 && extra.focusWithin) {
    bits |= PSEUDO_BIT.focusWithin;
  }
  if ((reads & PSEUDO_BIT.root) !== 0 && extra.isRoot) {
    bits |= PSEUDO_BIT.root;
  }
  if ((reads & PSEUDO_BIT.snapped) !== 0 && extra.snapped) {
    bits |= PSEUDO_BIT.snapped;
  }
  if ((reads & PSEUDO_BIT.snappedX) !== 0 && extra.snappedX) {
    bits |= PSEUDO_BIT.snappedX;
  }
  if ((reads & PSEUDO_BIT.snappedY) !== 0 && extra.snappedY) {
    bits |= PSEUDO_BIT.snappedY;
  }
  return bits;
}

/** Whether a pseudo-class holds: interaction ones from the press `state`, element ones from `states`. */
export function pseudoActive(
  pseudo: PseudoState,
  state: InteractionState,
  states: number
): boolean {
  switch (pseudo) {
    case 'checked':
      return (states & PSEUDO_BIT.checked) !== 0;
    case 'dirLtr':
      return (states & PSEUDO_BIT.dirLtr) !== 0;
    case 'dirRtl':
      return (states & PSEUDO_BIT.dirRtl) !== 0;
    case 'disabled':
      return (states & PSEUDO_BIT.disabled) !== 0;
    case 'empty':
      return (states & PSEUDO_BIT.empty) !== 0;
    case 'enabled':
      return (states & PSEUDO_BIT.disabled) === 0;
    case 'focus':
      return !!state.focused;
    case 'focusWithin':
      return (states & PSEUDO_BIT.focusWithin) !== 0 || !!state.focused;
    case 'hover':
      return !!state.hovered;
    case 'indeterminate':
      return (states & PSEUDO_BIT.indeterminate) !== 0;
    case 'placeholderShown':
      return (states & PSEUDO_BIT.placeholderShown) !== 0;
    case 'pressed':
      return !!state.pressed;
    case 'readOnly':
      return (states & PSEUDO_BIT.readWrite) === 0;
    case 'readWrite':
      return (states & PSEUDO_BIT.readWrite) !== 0;
    case 'root':
      return (states & PSEUDO_BIT.root) !== 0;
    case 'snapped':
      return (states & PSEUDO_BIT.snapped) !== 0;
    case 'snappedX':
      return (states & PSEUDO_BIT.snappedX) !== 0;
    case 'snappedY':
      return (states & PSEUDO_BIT.snappedY) !== 0;
    case 'unchecked':
      return (states & PSEUDO_BIT.unchecked) !== 0;
  }
}

/** Whether every further term of a pseudo-class compound holds. */
function andTermsHold(and: PseudoTerm[], state: InteractionState, states: number): boolean {
  for (let i = 0; i < and.length; i++) {
    if (pseudoActive(and[i].pseudo, state, states) === and[i].negate) return false;
  }
  return true;
}

/** The layers of every pseudo-bearing entry whose pseudo-class and other gates hold now. */
export function pseudoStylesForState(
  entries: PseudoBearingConditionalStyle[],
  state: InteractionState,
  states: number,
  env: MediaQueryEnv,
  containerCtx: Pick<ContainerContextValue, 'named' | 'nearest'>,
  props: Record<string, unknown>,
  resolveEnv: ResolveEnv,
  parentCtx: ParentContextValue
): MatchedLayers {
  // Caller passes the precomputed `pseudoEntries` subset; every entry
  // is guaranteed pseudo-bearing (either `type==='pseudo'` or a
  // compound carrying `entry.pseudo`), so the inner branches skip the
  // membership re-check.
  const out: MatchedLayers = { normal: [], important: null };
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (entry.type === 'pseudo') {
      const active = pseudoActive(entry.condition, state, states);
      if (
        (entry.negate ? !active : active) &&
        (entry.and === undefined || andTermsHold(entry.and, state, states))
      ) {
        pushMatched(out, entry, resolveEnv);
      }
      continue;
    }
    // Compound: every non-`pseudo` entry in this slice carries `entry.pseudo`.
    if (pseudoActive(entry.pseudo, state, states) === (entry.pseudoNegate === true)) continue;
    if (entry.and !== undefined && !andTermsHold(entry.and, state, states)) continue;
    // Attrs AND-gate for compound forms like `&[disabled]:hover`.
    if (entry.attrs && !attrMatches(entry, props)) continue;
    // Structural AND-gate for Tier 2 combinations like
    // `&:nth-child(2):hover` or `${Foo} > &:active`.
    if (entry.type === 'combinator') {
      if (!combinatorMatches(entry, parentCtx)) continue;
    } else if (entry.type === 'nthChild') {
      const matches = nthChildMatches(entry, parentCtx);
      if (entry.negate ? matches : !matches) continue;
    } else if (entry.type === 'has') {
      const matches = hasMatches(entry, props.children as React.ReactNode);
      if (entry.negate ? matches : !matches) continue;
    } else if (
      entry.type !== 'attr' &&
      !conditionMatches(
        entry,
        env,
        containerCtx,
        resolveEnv.parentCustomProperties !== undefined
          ? resolveEnv.parentCustomProperties
          : resolveEnv.customProperties
      )
    ) {
      // media / container / supports environmental gate.
      continue;
    }
    pushMatched(out, entry, resolveEnv);
  }
  return out;
}
