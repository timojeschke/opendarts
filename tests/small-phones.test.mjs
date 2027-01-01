// Small phones: the settings close button and the statistics headings stay inside the view. Percentages in the number cards stay on one line at every size. On small phones the board takes the width.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

// Skipped without Playwright, so in CI
test('real browser: close button, statistics headings and number cards stay inside the view, the board comes first', { timeout: 300000 }, (t) => {
  if (spawnSync('python3', ['-c', 'import playwright'], { encoding: 'utf8' }).status !== 0) return t.skip('Python module missing: playwright');
  const r = spawnSync('python3', [join(ROOT, 'tests', 'e2e_small_phones.py')], { encoding: 'utf8', timeout: 280000 });
  const last = (r.stdout || '').trim().split('\n').pop();
  let j; try { j = JSON.parse(last) } catch (e) { assert.fail('no output: ' + (r.stderr || '').slice(-800)) }
  assert.deepEqual(j.befunde, []);
});
