import React from 'react';
import { fifoSet } from './fifoMap';
import { IS_RSC } from './isRsc';

const invalidHookCallRe = /invalid hook call/i;
const SEEN_LIMIT = 200;
const seen: Map<string, true> = /* @__PURE__ */ new Map();

function warnDynamicCreation(
  displayName: string,
  componentId: string | undefined,
  key: string
): void {
  if (seen.has(key)) return;
  const parsedIdString = componentId ? ` with the id of "${componentId}"` : '';
  console.warn(
    `[sc] the component ${displayName}${parsedIdString} has been created dynamically. You may see this warning because you've called styled inside another component. To resolve this only create new StyledComponents outside of any render method and function component. See https://styled-components.com/docs/basics#define-styled-components-outside-of-the-render-method for more info.`
  );
  fifoSet(seen, key, true, SEEN_LIMIT);
}

export const checkDynamicCreation = (displayName: string, componentId?: string | undefined) => {
  // RSC: components are module-level by construction and hook-detection is
  // unreliable across the server-component eval boundary.
  if (IS_RSC) return;
  // rn-web bridge: route files are imported lazily by Expo Router during
  // a parent render, so module-top-level `styled` calls run with React's
  // dispatcher set up and the `useState(null)` probe can't distinguish
  // them from real in-render creation. The warning is a permanent false
  // alarm in this environment; suppress it.
  if (__NATIVE_WEB__) return;

  const key = componentId ? displayName + '|' + componentId : displayName;

  // React 19 exposes the active hook dispatcher on `internals.H`. When idle,
  // `H` is null (before first render) or ContextOnlyDispatcher, which assigns
  // the same throw helper to every hook (`useState === useEffect`, safe under
  // minification). Reading it avoids calling `useState(null)` during an active
  // render, which would add a hook slot to the caller's fiber and crash later
  // renders when creation is memoized or conditional.
  const internals = (
    React as {
      __CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE?: { H?: unknown };
    }
  ).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  if (internals && 'H' in internals) {
    const dispatcher = internals.H as
      | { useEffect?: unknown; useState?: unknown }
      | null
      | undefined;
    if (dispatcher == null || dispatcher.useState === dispatcher.useEffect) return;
    warnDynamicCreation(displayName, componentId, key);
    return;
  }

  // Fallback when `internals.H` is unavailable: probe by calling a hook and
  // intercepting React's invalid-hook-call message on console.error.
  const originalConsoleError = console.error;
  try {
    let didNotCallInvalidHook = true;
    console.error = (consoleErrorMessage, ...consoleErrorArgs) => {
      if (invalidHookCallRe.test(consoleErrorMessage)) {
        didNotCallInvalidHook = false;
        seen.delete(key);
      } else {
        originalConsoleError(consoleErrorMessage, ...consoleErrorArgs);
      }
    };
    if (typeof React.useState === 'function') {
      // biome-ignore lint/correctness/useHookAtTopLevel: calling a hook outside a component is the fallback probe when React 19 internals.H is absent. It provokes React's invalid-hook-call warning, which the console.error patch above captures to detect a styled component built during a render. The typeof guard is because RSC builds ship no useState to call.
      React.useState(null);
    }

    if (didNotCallInvalidHook) {
      warnDynamicCreation(displayName, componentId, key);
    }
  } catch (error) {
    if (invalidHookCallRe.test((error as Error).message)) {
      seen.delete(key);
    }
  } finally {
    console.error = originalConsoleError;
  }
};
