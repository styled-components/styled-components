import * as React from 'react';
import { ThemeContext } from '../models/ThemeProvider';
import { useComposedRef } from './composeRef';
import {
  NativeStyleContext,
  type NativeStyleContextValue,
  useNativeStyleContext,
} from './NativeStyleContext';

/** Store backing a {@link FixedPortalHost} overlay. */
export interface FixedPortalHostStore {
  getSnapshot: () => number;
  remove: (id: number) => void;
  set: (id: number, node: React.ReactNode) => void;
  subscribe: (listener: () => void) => () => void;
}

interface InternalPortalStore extends FixedPortalHostStore {
  entries: Map<number, React.ReactNode>;
}

interface ViewLikeProps {
  children?: React.ReactNode;
  pointerEvents?: 'box-none' | 'none' | 'auto' | 'box-only';
  ref?: React.Ref<unknown>;
  style?: Record<string, unknown>;
}

let cachedView: React.ComponentType<ViewLikeProps> | null | undefined;
function getView(): React.ComponentType<ViewLikeProps> | null {
  if (cachedView === undefined) {
    try {
      const rn: { View?: React.ComponentType<ViewLikeProps> } = require('react-native');
      cachedView = rn.View ?? null;
    } catch {
      cachedView = null;
    }
  }
  return cachedView;
}

function createPortalStore(): InternalPortalStore {
  const entries = new Map<number, React.ReactNode>();
  const listeners = new Set<() => void>();
  let version = 0;

  const notify = () => {
    version++;
    for (const l of listeners) l();
  };

  return {
    entries,
    getSnapshot: () => version,
    remove: (id: number) => {
      if (entries.delete(id)) notify();
    },
    set: (id: number, node: React.ReactNode) => {
      if (entries.get(id) === node) return;
      entries.set(id, node);
      notify();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

let nextPortalId = 1;

const OVERLAY_STYLE: Record<string, unknown> = {
  bottom: 0,
  left: 0,
  position: 'absolute',
  right: 0,
  top: 0,
};

const MARKER_STYLE: Record<string, unknown> = {
  height: 0,
  position: 'absolute',
  width: 0,
};

/** Returns the nearest {@link FixedPortalHost} store, or `null` when none is mounted. */
export function useFixedPortalHost(): FixedPortalHostStore | null {
  return useNativeStyleContext().fixedPortal;
}

function FixedPortalOverlay({ store }: { store: InternalPortalStore }): React.ReactElement | null {
  React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);

  if (store.entries.size === 0) return null;

  const View = getView();
  const portalElements: React.ReactElement[] = [];
  store.entries.forEach((node, id) => {
    portalElements.push(React.createElement(React.Fragment, { key: id }, node));
  });

  if (View !== null) {
    return React.createElement(
      View,
      { pointerEvents: 'box-none', style: OVERLAY_STYLE },
      portalElements
    );
  }
  return React.createElement(React.Fragment, null, portalElements);
}

/**
 * Provides an overlay container at the end of its subtree where
 * {@link FixedPortal} children mount.
 */
export function FixedPortalHost({ children }: { children?: React.ReactNode }): React.ReactElement {
  const outer = useNativeStyleContext();
  const storeRef = React.useRef<InternalPortalStore | null>(null);
  if (storeRef.current === null) {
    storeRef.current = createPortalStore();
  }
  const store = storeRef.current;
  const nextValue = React.useMemo<NativeStyleContextValue>(
    () => ({ ...outer, fixedPortal: store }),
    [outer, store]
  );

  return React.createElement(
    NativeStyleContext.Provider,
    { value: nextValue },
    children,
    React.createElement(FixedPortalOverlay, { store })
  );
}

const noopCleanup = () => {};

/**
 * Mounts `children` into the nearest {@link FixedPortalHost} overlay without
 * using effects. Falls back to inline rendering when no host is mounted.
 */
export function FixedPortal({
  children,
}: {
  children?: React.ReactNode;
}): React.ReactElement | null {
  const nativeStyle = useNativeStyleContext();
  const store = nativeStyle.fixedPortal;
  const theme = React.useContext(ThemeContext);
  const idRef = React.useRef<number | null>(null);
  if (idRef.current === null) {
    idRef.current = nextPortalId++;
  }
  const id = idRef.current;
  const withNativeStyle = React.createElement(
    NativeStyleContext.Provider,
    { value: nativeStyle },
    children
  );
  const portalNode =
    theme !== undefined
      ? React.createElement(ThemeContext.Provider, { value: theme }, withNativeStyle)
      : withNativeStyle;
  const childrenRef = React.useRef<React.ReactNode>(portalNode);
  childrenRef.current = portalNode;

  const mountRef = useComposedRef<unknown>(
    () => {
      if (store === null) return noopCleanup;
      store.set(id, childrenRef.current);
      return () => {
        store.remove(id);
      };
    },
    undefined,
    [store, id]
  );

  const updateRef = useComposedRef<unknown>(
    () => {
      if (store !== null) store.set(id, childrenRef.current);
      return noopCleanup;
    },
    undefined,
    [store, id, children, nativeStyle, theme]
  );

  if (store === null) {
    return React.createElement(React.Fragment, null, children);
  }

  const View = getView();
  if (View === null) return null;
  return React.createElement(
    View,
    { pointerEvents: 'none', ref: mountRef, style: MARKER_STYLE },
    React.createElement(View, { pointerEvents: 'none', ref: updateRef, style: MARKER_STYLE })
  );
}
