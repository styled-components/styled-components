import { Image } from 'react-native';

export const Asset = {
  fromModule(moduleId: number): { uri: string } {
    const resolved = Image.resolveAssetSource(moduleId);
    return { uri: resolved?.uri ?? '' };
  },
};
