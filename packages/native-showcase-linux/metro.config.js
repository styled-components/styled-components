const path = require('path');
const { getDefaultConfig } = require('@react-native/metro-config');
const { withGtk } = require('@react-native-gtk/gtk/metro-config');
const { pinSingletonsToApp } = require('../../scripts/metro-workspace.cjs');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');
const showcaseRoot = path.resolve(workspaceRoot, 'packages/native-showcase');
const styledRoot = path.resolve(workspaceRoot, 'packages/styled-components');
const styledNativeSource = path.resolve(styledRoot, 'src/native/index.ts');

const desktopShims = {
  '@expo/vector-icons/Feather': path.resolve(showcaseRoot, 'src/desktop/shims/vector-icons.tsx'),
  '@expo/vector-icons/MaterialIcons': path.resolve(
    showcaseRoot,
    'src/desktop/shims/vector-icons.tsx'
  ),
  '@react-native-async-storage/async-storage': path.resolve(
    showcaseRoot,
    'src/desktop/shims/async-storage.ts'
  ),
  'expo-asset': path.resolve(showcaseRoot, 'src/desktop/shims/expo-asset.ts'),
  'react-native-safe-area-context': path.resolve(
    showcaseRoot,
    'src/desktop/shims/safe-area-context.tsx'
  ),
};

const config = getDefaultConfig(projectRoot);
config.watchFolders = [showcaseRoot, styledRoot, path.resolve(workspaceRoot, 'scripts')];
config.resolver.nodeModulesPaths = [path.resolve(projectRoot, 'node_modules')];
config.resolver.disableHierarchicalLookup = true;

const defaultResolveRequest = config.resolver.resolveRequest;
const baseResolveRequest = pinSingletonsToApp({
  libraryRoot: styledRoot,
  projectRoot,
  resolveRequest: (context, moduleName, platform) =>
    defaultResolveRequest
      ? defaultResolveRequest(context, moduleName, platform)
      : context.resolveRequest(context, moduleName, platform),
});

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName.startsWith('@/')) {
    const aliased = path.resolve(showcaseRoot, 'src', moduleName.slice(2));
    return baseResolveRequest(context, aliased, platform);
  }
  if (moduleName === 'styled-components' || moduleName === 'styled-components/native') {
    return { type: 'sourceFile', filePath: styledNativeSource };
  }
  const shimPath = desktopShims[moduleName];
  if (shimPath) {
    return { type: 'sourceFile', filePath: shimPath };
  }
  return baseResolveRequest(context, moduleName, platform);
};

module.exports = withGtk(config);
