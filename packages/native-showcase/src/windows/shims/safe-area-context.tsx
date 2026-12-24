import React from 'react';
import { useWindowDimensions } from 'react-native';

const ZERO_INSETS = { bottom: 0, left: 0, right: 0, top: 0 };

export function SafeAreaProvider({ children }: { children?: React.ReactNode }) {
  return <>{children}</>;
}

export function useSafeAreaInsets() {
  return ZERO_INSETS;
}

export function useSafeAreaFrame() {
  const { height, width } = useWindowDimensions();
  return { height, width, x: 0, y: 0 };
}
