// Bug report 2026-12 (phone): a switch that was turned off still showed the red accent track,
// so "off" looked like "on". Only the checked state may use the accent colour.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const cssFiles = readdirSync('assets').filter(f => f.endsWith('.css')).map(f => `assets/${f}`);
const rules = file => [...readFileSync(file, 'utf8').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .map(([, selector, body]) => ({ selector: selector.trim(), body }));

test('switch track uses the accent colour only when the switch is on', () => {
  const offenders = cssFiles.flatMap(file => rules(file)
    .filter(r => /\.schalter\b[^,]*\bi\b/.test(r.selector) && /--rot\b/.test(r.body))
    .flatMap(r => r.selector.split(',').map(s => s.trim()))
    .filter(s => /\.schalter\b[^,]*\bi\b/.test(s) && !/aria-checked="true"/.test(s))
    .map(s => `${file}: ${s}`));
  assert.deepEqual(offenders, []);
});
