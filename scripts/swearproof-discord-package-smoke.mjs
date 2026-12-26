import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath, URL } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const keep = process.argv[2] === '--keep';
const npm = process.env.npm_execpath;
if (!npm) throw new Error('Use npm run smoke');

if (keep)
    await mkdir(new URL('../.release/', import.meta.url), { recursive: true });
const args = keep ? ['--pack-destination', '.release'] : ['--dry-run'];
const output = JSON.parse(
    execFileSync(
        process.execPath,
        [npm, 'pack', '--json', '--ignore-scripts', ...args],
        { cwd: root, encoding: 'utf8' },
    ),
);
const pack = Array.isArray(output)
    ? output[0]
    : (output['swearproof-discord'] ?? output);
const files = new Set(pack.files.map((file) => file.path));
for (const file of [
    'package.json',
    'README.md',
    'LICENSE',
    'CHANGELOG.md',
    'docs/api.md',
    'docs/configuration.md',
    'docs/compatibility.md',
    'examples/guard.ts',
    'src/index.ts',
    'dist/index.js',
    'dist/index.d.ts',
]) {
    assert.ok(files.has(file), `Missing from package: ${file}`);
}

// Resolves through the package export map
const { createTextGuard } = await import('swearproof-discord');
const guard = createTextGuard({ blockedWords: ['example'] });
assert.equal(guard.check('example').actionable, true);
assert.equal(guard.check('hello').actionable, false);
console.log(`Smoke test passed (${files.size} files).`);
