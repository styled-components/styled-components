const { getDefaultConfig } = require('expo/metro-config');
const fs = require('fs');
const path = require('path');
const { pinSingletonsToApp, storeWatchFolders } = require('../../scripts/metro-workspace.cjs');

const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

function normalizePathDrive(p) {
  if (process.platform === 'win32' && p.length >= 2 && p[1] === ':') {
    return process.cwd()[0] + p.slice(1);
  }
  return p;
}

const rnwPath = normalizePathDrive(
  fs.realpathSync(path.resolve(require.resolve('react-native-windows/package.json'), '..'))
);
const assetsRegistryPath = normalizePathDrive(
  fs.realpathSync(
    require.resolve('@react-native/assets-registry/registry', { paths: [rnwPath, projectRoot] })
  )
);

// Skip the rollup `dist/` build for native dev. The babel plugin in
// `babel.config.js` substitutes the same `__SERVER__` / `__NATIVE__` /
// `__NATIVE_WEB__` constants rollup-plugin-replace handles for production
// bundles, so Metro can compile the TS source verbatim. `__NATIVE_WEB__`
// flips to `true` on the web platform only.
const styledNativeSource = path.resolve(
  workspaceRoot,
  'packages/styled-components/src/native/index.ts'
);
// On web, route `styled-components/native` imports through the bridge
// entry instead of the native engine. The bridge re-exports the same
// surface as the native entry but maps to rn-web primitives via the
// web pipeline + styleq `$$css` escape hatch.
const styledWebBridgeSource = path.resolve(
  workspaceRoot,
  'packages/styled-components/src/native/web-bridge/index.tsx'
);

const windowsShims = {
  '@expo/vector-icons/Feather': path.resolve(projectRoot, 'src/windows/shims/vector-icons.tsx'),
  '@expo/vector-icons/MaterialIcons': path.resolve(
    projectRoot,
    'src/windows/shims/vector-icons.tsx'
  ),
  '@react-native-async-storage/async-storage': path.resolve(
    projectRoot,
    'src/windows/shims/async-storage.ts'
  ),
  'expo-asset': path.resolve(projectRoot, 'src/windows/shims/expo-asset.ts'),
  'react-native-safe-area-context': path.resolve(
    projectRoot,
    'src/windows/shims/safe-area-context.tsx'
  ),
};

const config = getDefaultConfig(projectRoot);

config.watchFolders = [workspaceRoot, rnwPath, ...storeWatchFolders(projectRoot)];

const existingPlatforms = config.resolver.platforms || ['ios', 'android', 'web'];
if (!existingPlatforms.includes('windows')) {
  config.resolver.platforms = [...existingPlatforms, 'windows'];
}

const escapeForRegex = p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rnwBlockPatterns = [
  new RegExp(`${escapeForRegex(path.resolve(projectRoot, 'windows').replace(/[/\\]/g, '/'))}.*`),
  new RegExp(`${escapeForRegex(rnwPath.replace(/[/\\]/g, '/'))}/build/.*`),
  new RegExp(`${escapeForRegex(rnwPath.replace(/[/\\]/g, '/'))}/target/.*`),
  /.*\.ProjectImports\.zip/,
];
const existingBlockList = config.resolver.blockList;
config.resolver.blockList = Array.isArray(existingBlockList)
  ? [...existingBlockList, ...rnwBlockPatterns]
  : existingBlockList
    ? [existingBlockList, ...rnwBlockPatterns]
    : rnwBlockPatterns;

const defaultResolveRequest = config.resolver.resolveRequest;
const baseResolveRequest = pinSingletonsToApp({
  libraryRoot: path.resolve(workspaceRoot, 'packages/styled-components'),
  projectRoot,
  resolveRequest: (context, moduleName, platform) =>
    defaultResolveRequest
      ? defaultResolveRequest(context, moduleName, platform)
      : context.resolveRequest(context, moduleName, platform),
});
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (moduleName === '@react-native/assets-registry/registry') {
    return { type: 'sourceFile', filePath: assetsRegistryPath };
  }
  if (moduleName.startsWith('@/')) {
    const aliased = path.resolve(projectRoot, 'src', moduleName.slice(2));
    return baseResolveRequest(context, aliased, platform);
  }
  if (moduleName === 'styled-components' || moduleName === 'styled-components/native') {
    const filePath = platform === 'web' ? styledWebBridgeSource : styledNativeSource;
    return { type: 'sourceFile', filePath };
  }
  if (platform === 'windows') {
    const shimPath = windowsShims[moduleName];
    if (shimPath) {
      return { type: 'sourceFile', filePath: shimPath };
    }
    if (moduleName === 'react-native' || moduleName.startsWith('react-native/')) {
      const redirected = moduleName.replace(/^react-native/, 'react-native-windows');
      return baseResolveRequest(context, redirected, platform);
    }
  }
  return baseResolveRequest(context, moduleName, platform);
};

module.exports = config;
