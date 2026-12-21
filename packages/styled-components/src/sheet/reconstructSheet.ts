import { IS_BROWSER } from '../constants';
import { isCSSStyleSheet } from './dom';
import { cloneOrder } from './Order';
import { getRehydrationContainer, rehydrateSheet } from './Rehydration';
import StyleSheet, { type SheetConstructorArgs, withTagFollowing } from './Sheet';

/** Shares one StyleSheet per Constructable CSSStyleSheet target across ShadowRoot managers. */
let adoptedSheets: WeakMap<CSSStyleSheet, StyleSheet> | undefined;

/**
 * Reconstructs `sheet` with merged options (such as a new target or nonce), optionally copying its
 * registered names. Browser sheets inherit a copy of the parent's group order within the same
 * container, or start a fresh order and rehydrate when switching containers (Document or ShadowRoot).
 * @internal
 */
export const reconstructSheet = (
  sheet: StyleSheet,
  options: SheetConstructorArgs,
  withNames = true
): StyleSheet => {
  const target = 'target' in options ? options.target : sheet.options.target;
  if (!sheet.server && !options.isServer && IS_BROWSER && isCSSStyleSheet(target)) {
    const map = adoptedSheets || (adoptedSheets = new WeakMap());
    let adopted = map.get(target);
    if (!adopted) {
      adopted = new StyleSheet({ isServer: false, target });
      map.set(target, adopted);
    }
    return adopted;
  }

  const newSheet = new StyleSheet(
    { ...sheet.options, ...options },
    (withNames && sheet.names) || undefined
  );

  const switchedContainer =
    !newSheet.server &&
    IS_BROWSER &&
    (isCSSStyleSheet(sheet.options.target) ||
      (newSheet.options.target !== sheet.options.target &&
        getRehydrationContainer(sheet.options.target) !==
          getRehydrationContainer(newSheet.options.target)));

  if (switchedContainer) {
    rehydrateSheet(newSheet);
  } else if (!sheet.server && !newSheet.server) {
    // A browser sheet in the same container lays its groups out as its parent does.
    newSheet._order = withTagFollowing(newSheet, cloneOrder(sheet._order));
  }

  return newSheet;
};
