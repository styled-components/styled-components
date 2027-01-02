import React from 'react';
import type { EmitterSubscription, KeyboardEvent } from 'react-native';
import type { ReactNativeModule } from './animation/animatedTypes';
import type { KeyboardInsets } from './resolverTypes';

const ZERO_KEYBOARD_INSETS: KeyboardInsets = Object.freeze({
  bottom: 0,
  height: 0,
  left: 0,
  right: 0,
  top: 0,
  width: 0,
});

type KeyboardApi = ReactNativeModule['Keyboard'] | undefined;

let cachedKeyboard: KeyboardApi | null = null;

function getKeyboard(): KeyboardApi {
  if (cachedKeyboard === null) {
    try {
      const rn: ReactNativeModule = require('react-native');
      cachedKeyboard = rn.Keyboard;
    } catch {
      cachedKeyboard = undefined;
    }
  }
  return cachedKeyboard;
}

let snapshot: KeyboardInsets = ZERO_KEYBOARD_INSETS;
const listeners = new Set<() => void>();
let initialized = false;
let subs: Array<EmitterSubscription | null | undefined> = [];

function insetsEqual(a: KeyboardInsets, b: KeyboardInsets): boolean {
  return (
    a.bottom === b.bottom &&
    a.height === b.height &&
    a.left === b.left &&
    a.right === b.right &&
    a.top === b.top &&
    a.width === b.width
  );
}

function setInsets(next: KeyboardInsets): void {
  if (insetsEqual(snapshot, next)) return;
  snapshot = next;
  for (const listener of listeners) listener();
}

function handleShow(event: KeyboardEvent | undefined): void {
  const coords = event?.endCoordinates;
  if (!coords) {
    setInsets(ZERO_KEYBOARD_INSETS);
    return;
  }
  const top = coords.screenY ?? 0;
  const left = coords.screenX ?? 0;
  const width = coords.width ?? 0;
  const height = coords.height ?? 0;
  if (width === 0 && height === 0) {
    setInsets(ZERO_KEYBOARD_INSETS);
    return;
  }
  setInsets(
    Object.freeze({
      bottom: top + height,
      height,
      left,
      right: left + width,
      top,
      width,
    })
  );
}

function handleHide(): void {
  setInsets(ZERO_KEYBOARD_INSETS);
}

function ensureSubscriptions(): void {
  if (initialized) return;
  initialized = true;
  const Keyboard = getKeyboard();
  if (!Keyboard || typeof Keyboard.addListener !== 'function') return;
  try {
    subs = [
      Keyboard.addListener('keyboardWillShow', handleShow),
      Keyboard.addListener('keyboardDidShow', handleShow),
      Keyboard.addListener('keyboardWillHide', handleHide),
      Keyboard.addListener('keyboardDidHide', handleHide),
    ];
  } catch {
    subs = [];
  }
}

function teardownSubscriptions(): void {
  for (let i = 0; i < subs.length; i++) {
    subs[i]?.remove?.();
  }
  subs = [];
  initialized = false;
}

function subscribe(listener: () => void): () => void {
  ensureSubscriptions();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) teardownSubscriptions();
  };
}

/** Current virtual-keyboard insets snapshot. */
export function getKeyboardInsetsSnapshot(): KeyboardInsets {
  return snapshot;
}

/** Subscribe to virtual-keyboard inset changes via React's external store hook. */
export function useKeyboardInsets(): KeyboardInsets {
  return React.useSyncExternalStore(
    subscribe,
    getKeyboardInsetsSnapshot,
    getKeyboardInsetsSnapshot
  );
}

/** Test utility: detach listeners and reset cached virtual-keyboard insets. */
export function resetKeyboardInsetsForTest(): void {
  listeners.clear();
  teardownSubscriptions();
  cachedKeyboard = null;
  snapshot = ZERO_KEYBOARD_INSETS;
}
