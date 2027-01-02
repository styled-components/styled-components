module.exports = {
  presets: ['../../babel-preset.cjs'],
  plugins: [
    'babel-plugin-react-native-web',
    [
      'module-resolver',
      {
        alias: {
          '^react-native$': 'react-native-web',
        },
      },
    ],
  ],
};
