import React from 'react';

const ZERO_INSETS = { bottom: 0, left: 0, right: 0, top: 0 };

/** Zeroed safe-area insets context for rectangular Windows app windows. */
export const SafeAreaInsetsContext = React.createContext<typeof ZERO_INSETS | null>(ZERO_INSETS);

/** Windows safe-area provider supplying zeroed edge insets. */
export function SafeAreaProvider({ children }: { children?: React.ReactNode }) {
  return (
    <SafeAreaInsetsContext.Provider value={ZERO_INSETS}>{children}</SafeAreaInsetsContext.Provider>
  );
}

/** Returns the Windows safe-area insets. */
export function useSafeAreaInsets() {
  return React.useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
}
