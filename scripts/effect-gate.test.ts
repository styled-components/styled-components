/**
 * The `useInsertionEffect` allowlist has to agree with the source.
 *
 * `.biome/no-insertion-effect.grit` bans the hook everywhere the linter
 * looks, and `biome.jsonc` carves out the files that write to the
 * stylesheet. Biome enforces one direction: a file that uses the hook
 * without being carved out fails the build. It cannot enforce the other,
 * because a glob that matches nothing is not an error, so a renamed file
 * or a moved injection leaves a carve-out standing that now sanctions a
 * file with no business using the hook.
 *
 * This is the other direction. The set of files that write to the sheet
 * is one fact; the allowlist is a second copy of it, and this is what
 * keeps the copy honest.
 *
 * It also runs `.biome/no-wall-clock.grit` on fixtures, since a plugin
 * that matches nothing is not an error either.
 */

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import test from 'node:test';

const ROOT = resolve(import.meta.dirname, '..');
const SRC = join(ROOT, 'packages/styled-components/src');

/**
 * Blank out `//` line comments so `JSON.parse` accepts biome.jsonc.
 * A character loop rather than a pattern because `"$schema"`'s value
 * contains `//` inside a string, which is exactly what a naive pattern
 * gets wrong. Only line comments are handled; the config uses no block
 * comments, and one would fail loudly at `JSON.parse` rather than
 * quietly changing the parsed result.
 */
function stripLineComments(text: string): string {
  let out = '';
  let inString = false;
  let inComment = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inComment) {
      if (c === '\n') {
        inComment = false;
        out += c;
      }
      continue;
    }
    if (inString) {
      out += c;
      if (c === '\\') {
        out += text[++i] ?? '';
      } else if (c === '"') {
        inString = false;
      }
      continue;
    }
    if (c === '"') {
      inString = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      inComment = true;
      i++;
    } else {
      out += c;
    }
  }
  return out;
}

/** Source files the linter sees, i.e. excluding the test carve-out that
 *  both plugin entries already make. */
function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'test') continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(path, found);
    else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) found.push(path);
  }
  return found;
}

function pluginReports(fixtures: Record<string, string>): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'lint-gate-'));
  try {
    cpSync(join(ROOT, 'biome.jsonc'), join(dir, 'biome.jsonc'));
    cpSync(join(ROOT, '.biome'), join(dir, '.biome'), { recursive: true });
    for (const [path, source] of Object.entries(fixtures)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), source);
    }

    const { stdout } = spawnSync(
      join(ROOT, 'node_modules/.bin/biome'),
      ['lint', '--vcs-enabled=false', '--reporter=json', '.'],
      { cwd: dir, encoding: 'utf8' }
    );
    const { diagnostics } = JSON.parse(stdout) as {
      diagnostics: { category: string; location: { path: string; start: { line: number } } }[];
    };

    return diagnostics
      .filter(d => d.category === 'plugin')
      .map(d => `${d.location.path}:${d.location.start.line}`)
      .sort();
  } finally {
    rmSync(dir, { force: true, recursive: true });
  }
}

test('a test file under src may not read the clock, and a bench may', () => {
  const reads = [
    'export const a = Date.now();',
    'export const b = performance.now();',
    'export const c = process.hrtime();',
    'export const d = process.hrtime.bigint();',
    'export const e = process.cpuUsage();',
    'export const f = globalThis.performance.now();',
    'export const g = new Date().getTime();',
    'export const h = globalThis.Date.now();',
    'export const i = global.process.hrtime();',
    'export const j = +new Date;',
    "export const k = jest.spyOn(performance, 'now');",
    'export const l = new Date(0);',
    '',
  ].join('\n');
  const src = 'packages/styled-components/src';

  assert.deepEqual(
    pluginReports({
      [`${src}/bench/clock.test.ts`]: reads,
      [`${src}/models/clock.ts`]: reads,
      [`${src}/parser/clock.test.tsx`]: reads,
      [`${src}/test/clock.test.js`]: reads,
      [`${src}/utils/test/clock.test.ts`]: reads,
    }),
    ['parser/clock.test.tsx', 'test/clock.test.js', 'utils/test/clock.test.ts']
      .flatMap(file => [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(line => `${src}/${file}:${line}`))
      .sort()
  );
});

test('the useInsertionEffect allowlist names exactly the files that write to the stylesheet', () => {
  const users = sourceFiles(SRC)
    .filter(path => readFileSync(path, 'utf8').includes('useInsertionEffect('))
    .map(path => relative(ROOT, path))
    .sort();

  const config = JSON.parse(stripLineComments(readFileSync(join(ROOT, 'biome.jsonc'), 'utf8')));
  const entry = config.plugins.find((p: { path: string }) =>
    p.path.endsWith('no-insertion-effect.grit')
  );
  assert.ok(entry, 'biome.jsonc has no plugin entry for no-insertion-effect.grit');

  const allowed: string[] = entry.includes
    .filter((glob: string) => glob.startsWith('!**/') && !glob.includes('test'))
    .map((glob: string) => glob.slice('!**/'.length));

  // Control: an empty comparison on either side would pass vacuously, and
  // both sides are derived, so both can go empty at once.
  assert.ok(users.length > 0, 'found no file using useInsertionEffect; the scan is broken');

  assert.deepEqual(
    allowed
      .map(suffix => users.find(path => path.endsWith(suffix)) ?? `UNMATCHED: ${suffix}`)
      .sort(),
    users,
    'biome.jsonc’s useInsertionEffect carve-outs and the files actually using the hook have drifted apart'
  );
});
