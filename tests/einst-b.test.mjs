// Einstellungen-Dialog Variante B (assets/einst-b.js/.css): Einbindung auf allen 15 Spielseiten und Verhalten im echten Browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), '..');
const SEITEN = 'x01 cricket killer atc shanghai baseball halveit 100darts t20 61 121 random doppelrunde leiter170 bobs27'.split(' ');
const lies = (p) => readFileSync(join(WURZEL, p), 'utf8');

for (const s of SEITEN) {
  test(`${s}.html bindet Modul, Stil und Sprache des Einstellungen-Dialogs ein`, () => {
    const h = lies(`${s}.html`), kopf = h.slice(0, h.indexOf('</head>'));
    assert.match(kopf, /<script src="assets\/sprache\.js"><\/script>/);
    assert.match(kopf, /<script src="assets\/sprache-en\.js"><\/script>/);
    assert.match(kopf, /<link rel="stylesheet" href="assets\/einst-b\.css">/);
    assert.match(kopf, /<script src="assets\/einst-b\.js" defer><\/script>/);
    assert.ok(kopf.indexOf('assets/sprache.js') < kopf.indexOf('assets/sprache-en.js'), 'sprache.js vor sprache-en.js');
    assert.ok(kopf.indexOf('assets/opendarts.css') < kopf.indexOf('assets/einst-b.css'), 'einst-b.css nach opendarts.css');
    assert.match(h, /id="einst"/);
    assert.match(h, /id="einstZu"/);
  });
}

test('Modul ordnet nach festen Kennungen, nicht nach Überschriftentext', () => {
  const js = lies('assets/einst-b.js');
  for (const id of ['#eLaut', '#eTempo', '#eCaller', '#callerWahl', '#erkAbschnitt', '#erkAdressen', '#eAktionen', '#eSprache', '#eProfil', '#eSpiel']) assert.ok(js.includes(id), id);
  assert.doesNotMatch(js, /textContent\s*===?\s*['"]/);
});

test('Stil: Bewegung bei reduzierter Bewegung aus, Hover nur mit Maus', () => {
  const css = lies('assets/einst-b.css');
  assert.match(css, /prefers-reduced-motion:reduce/);
  assert.match(css, /@media \(hover:hover\) and \(pointer:fine\)/);
});

test('Verhalten im Browser: Tab-Zuordnung, Seite ohne Autodarts, Tastatur, Sprachabschnitt, Bewegung, Überlauf', { timeout: 600000 }, (t) => {
  const probe = spawnSync('python3', ['-c', 'import playwright'], { encoding: 'utf8' });
  if (probe.status !== 0) return t.skip('Python-Playwright fehlt');
  const r = spawnSync('python3', [join(WURZEL, 'tests', 'e2e_einst_b.py')], { encoding: 'utf8', timeout: 580000, maxBuffer: 1 << 26 });
  const zeile = (r.stdout || '').trim().split('\n').pop();
  let j; try { j = JSON.parse(zeile) } catch (e) { assert.fail('keine Ausgabe: ' + (r.stderr || '').slice(-800)) }
  assert.deepEqual(j.befunde, []);
});
