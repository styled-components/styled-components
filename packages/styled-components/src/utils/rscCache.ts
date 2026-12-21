import React from 'react';
import { IS_RSC } from './isRsc';

/** What the server-component render remembers for one request. */
export type RscRequestState = {
  /** Shared `ScStyle` elements; see docs/react.md "Server component styles". */
  styleElements: Map<string, React.ReactElement>;
};

/** One request-scoped record behind a single `React.cache` lookup; null outside a server bundle. */
export const getRscRequestState: (() => RscRequestState) | null =
  IS_RSC && React.cache ? React.cache((): RscRequestState => ({ styleElements: new Map() })) : null;
