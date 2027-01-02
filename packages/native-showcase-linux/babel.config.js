const sgPkg = require('../styled-components/package.json');
const sgVersion = sgPkg.version;

function makeReplaceBuildConstants() {
  const isDev = process.env.NODE_ENV !== 'production';
  return ({ types: t }) => ({
    name: 'styled-components-native-build-constants',
    visitor: {
      ReferencedIdentifier(path) {
        if (path.node.name === '__SERVER__') {
          path.replaceWith(t.booleanLiteral(false));
        } else if (path.node.name === '__NATIVE__') {
          path.replaceWith(t.booleanLiteral(true));
        } else if (path.node.name === '__NATIVE_WEB__') {
          path.replaceWith(t.booleanLiteral(false));
        } else if (path.node.name === '__DEV__') {
          path.replaceWith(t.booleanLiteral(isDev));
        } else if (path.node.name === '__VERSION__') {
          path.replaceWith(t.stringLiteral(sgVersion));
        }
      },
    },
  });
}

module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [
    makeReplaceBuildConstants(),
    [
      'babel-plugin-styled-components',
      {
        displayName: true,
        fileName: false,
        topLevelImportPaths: ['styled-components/native', 'styled-components'],
      },
    ],
  ],
};
