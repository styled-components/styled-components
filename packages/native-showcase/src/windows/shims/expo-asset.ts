import { Image, ImageSourcePropType } from 'react-native';

/** Minimal `expo-asset` resolver backed by React Native's `Image.resolveAssetSource`. */
export const Asset = {
  fromModule(moduleId: ImageSourcePropType): { uri: string } {
    const resolved = Image.resolveAssetSource(moduleId);
    if (!resolved?.uri) {
      throw new Error(
        `expo-asset shim could not resolve asset module "${String(moduleId)}". Pass a static require() asset registered with Metro.`
      );
    }
    return { uri: resolved.uri };
  },
};
