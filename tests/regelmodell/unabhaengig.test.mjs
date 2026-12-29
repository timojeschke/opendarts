// The rule models must stay independent of the pages: they may not import anything, read files, or name the page code.
// Otherwise a model could copy a page's mistake and the comparison would prove nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = dirname(fileURLToPath(import.meta.url));
// Every pattern with the reason it is forbidden.
const VERBOTEN = [
  [/^\s*import\s/m, 'static import'],
  [/\bimport\s*\(/, 'dynamic import'],
  [/\brequire\s*\(/, 'require'],
  [/\bexport\s+\*?\s*from\b/, 're-export from another module'],
  [/\b(readFile|readFileSync|writeFile|writeFileSync|readdir|readdirSync|createReadStream|existsSync)\b/, 'file access'],
  [/\bnode:/, 'a node: module'],
  [/\bprocess\b/, 'process'],
  [/\bfetch\s*\(/, 'network access'],
  [/\bassets\b|\bseite-[a-z0-9]+|\b[a-z0-9]+\.html\b/, 'a reference to the page code'],
];

export function verstoesse(text) {
  // Comments may name the pages; only code counts.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/.*$/gm, '');
  return VERBOTEN.filter(([muster]) => muster.test(code)).map(([, grund]) => grund);
}

const MODELLE = readdirSync(HIER).filter((f) => f.endsWith('.mjs') && !f.endsWith('.test.mjs'));

test('there are rule models to check', () => {
  assert.deepEqual(MODELLE.sort(), ['100darts.mjs', '121.mjs', '61.mjs', 'atc.mjs', 'baseball.mjs', 'bobs27.mjs', 'cricket.mjs', 'doppelrunde.mjs', 'halveit.mjs', 'killer.mjs', 'leiter170.mjs', 'random.mjs', 'shanghai.mjs', 't20.mjs', 'x01.mjs']);
});

for (const datei of MODELLE) {
  test(`${datei} has no imports and no file or page access`, () => {
    assert.deepEqual(verstoesse(readFileSync(resolve(HIER, datei), 'utf8')), []);
  });
}

// The ban names no game: every page of the game folder is forbidden, also one that is added later.
test('the ban covers every game page of the repository', () => {
  const wurzel = resolve(HIER, '../..');
  const seiten = readdirSync(resolve(wurzel, 'assets')).filter((f) => /^seite-.+\.js$/.test(f));
  assert.ok(seiten.length >= 6, 'game page scripts found');
  for (const datei of seiten) {
    assert.ok(verstoesse(`export const q = '${datei}';`).length > 0, `${datei} is not forbidden`);
    const html = datei.replace(/^seite-/, '').replace(/\.js$/, '.html');
    if (existsSync(resolve(wurzel, html))) assert.ok(verstoesse(`export const q = '${html}';`).length > 0, `${html} is not forbidden`);
  }
});

test('counter-check: the check finds each forbidden construct', () => {
  const schlecht = {
    'static import': "import { wert } from '../../assets/seite-x01.js';\nexport const a = 1;",
    'dynamic import': "export async function f() { return import('./x.mjs'); }",
    require: "const fs = require('fs');",
    'file access': "export const t = () => readFileSync('x');",
    'a node: module': "const m = 1; const p = 'node:fs';",
    process: 'export const e = process.env.X;',
    'network access': "export const g = () => fetch('/x');",
    'a reference to the page code': "export const q = 'assets/seite-cricket.js';",
    'a reference to a page script of another game': "export const q = 'seite-baseball';",
    'a reference to a game page': "export const q = 'killer.html';",
  };
  for (const [grund, text] of Object.entries(schlecht)) {
    assert.ok(verstoesse(text).length > 0, `not found: ${grund}`);
  }
  assert.deepEqual(verstoesse("// the page code in assets/ is not read here\nexport const ok = 1;"), []);
});
