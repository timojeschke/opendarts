// The build names the public commit in the source link: whoever uses the app over the network can read the source of the running version.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO } from './hilfe.mjs';

const opt = { skip: existsSync(join(REPO, 'node_modules/esbuild')) ? false : 'esbuild not installed (npm ci)' };
const COMMIT = 'a1'.repeat(20), REPOSITORY = 'https://github.com/timojeschke/opendarts';

function build(commit) {
  const target = mkdtempSync(join(tmpdir(), 'source-link-'));
  try {
    const run = spawnSync(process.execPath, [join(REPO, 'scripts/build.mjs'), target], { env: { ...process.env, SOURCE_COMMIT: commit }, encoding: 'utf8', timeout: 120000 });
    const links = (page) => [...readFileSync(join(target, page), 'utf8').matchAll(/href="([^"]*)"/g)].map((found) => found[1]).filter((address) => address.startsWith(REPOSITORY));
    return { status: run.status, links: run.status === 0 ? [links('profil.html'), links('login.html')] : [] };
  } finally { rmSync(target, { recursive: true, force: true }); }
}

test('a release links the exact public commit on the start and login page', opt, () => {
  const address = `${REPOSITORY}/tree/${COMMIT}`;
  assert.deepEqual(build(COMMIT), { status: 0, links: [[address], [address]] });
});

test('a build without a public commit links the repository', opt, () => {
  assert.deepEqual(build(''), { status: 0, links: [[REPOSITORY], [REPOSITORY]] });
});

test('a shortened commit is refused', opt, () => {
  assert.equal(build('a1b2c3d').status, 1);
});
