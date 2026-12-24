import React from 'react';

const ZERO_INSETS = { bottom: 0, left: 0, right: 0, top: 0 };

/** Zeroed safe-area insets context for rectangular desktop windows. */
export const SafeAreaInsetsContext = React.createContext<typeof ZERO_INSETS | null>(ZERO_INSETS);

/** Desktop safe-area provider supplying zeroed edge insets. */
export function SafeAreaProvider({ children }: { children?: React.ReactNode }) {
  return (
    <SafeAreaInsetsContext.Provider value={ZERO_INSETS}>{children}</SafeAreaInsetsContext.Provider>
  );
}

/** Returns the desktop safe-area insets. */
export function useSafeAreaInsets() {
  return React.useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
}
