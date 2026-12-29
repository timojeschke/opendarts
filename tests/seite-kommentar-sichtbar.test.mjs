// A developer comment that stands inside a template string is text, not a comment: the minified page shows it to the player.
// Every page script is minified like the build does it; no scanner marker may survive in the result.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { transform } from 'esbuild';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const MARKER = /nosemgrep|eslint-disable/;
const minifiziere = async (code) => (await transform(code, { minify: true, legalComments: 'none' })).code;
const SKRIPTE = readdirSync(new URL('../assets/', import.meta.url)).filter((f) => f.endsWith('.js'));

for (const datei of SKRIPTE) {
  test(`assets/${datei}: no scanner comment ends up in the minified script`, opt, async () => {
    const code = await minifiziere(readFileSync(new URL(`../assets/${datei}`, import.meta.url), 'utf8'));
    assert.ok(!MARKER.test(code), 'a scanner comment stands inside a string, so the player would read it');
  });
}

test('counter-check: a marker inside a template string is found, one in a real comment is not', opt, async () => {
  const imText = await minifiziere('const a = `<div>x</div>   // nosemgrep: rule -- reason\n<div>y</div>`; console.log(a);');
  assert.ok(MARKER.test(imText));
  const alsKommentar = await minifiziere('const a = `<div>x</div>`; // nosemgrep: rule -- reason\nconsole.log(a);');
  assert.ok(!MARKER.test(alsKommentar));
});
