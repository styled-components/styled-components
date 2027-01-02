const fs = require('fs');
const path = require('path');

const NATIVE_CODES = new Set(['1', '7', '8', '14', '18']);

const md = fs.readFileSync(path.join(__dirname, '../src/utils/errors.md'), 'utf8');

const nativeErrors = {};
const webErrors = {};

for (const str of md.split(/^#/gm).slice(1)) {
  const [, code, message] = str.split(/^.*?(\d+)\s*\n/);
  if (message.trimStart().startsWith('_This code is retired')) continue;

  if (NATIVE_CODES.has(code)) {
    nativeErrors[code] = message;
  } else {
    webErrors[code] = message;
  }
}

const nativeEntries = JSON.stringify(nativeErrors).slice(1, -1);

fs.writeFileSync(
  path.join(__dirname, '../src/utils/errors.ts'),
  `import type { Dict } from '../types';

const errors: Dict<string> = {
  ${nativeEntries},
  ...(!__NATIVE__ ? ${JSON.stringify(webErrors)} : {}),
};

export default errors;
`,
  'utf8'
);
