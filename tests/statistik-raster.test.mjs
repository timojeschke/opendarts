// Statistics block on the left: fixed grids, nothing shifts when the content changes; new field LEG-Ø.
// Measured in the browser (x01, 2 and 4 players, sets, leg start, 1/2/3 darts, bust, check question, new leg at 1280x1024, 1920x1080, 1024x768, 390x844): 0 px shift.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { htmlDateien, lies, inlineSkripte, funktion } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const MIT_WEG = htmlDateien().filter((n) => /\n\.weg\{/.test(lies(n)));

test('es gibt Seiten mit Checkout-Weg-Zeile', opt, () => assert.ok(MIT_WEG.length >= 13, MIT_WEG.join(',')));

for (const seite of MIT_WEG.filter((n) => !['bobs27.html', 'doppelrunde.html'].includes(n))) {
  test(`${seite}: Checkout-Weg-Zeile hat feste Höhe und reserviert ihren Platz`, opt, () => {
    const html = lies(seite);
    assert.match(html, /\n\.weg\.leer\{visibility:hidden\}/, 'leere Zeile darf nicht display:none sein, sonst rutscht alles darunter');
    assert.doesNotMatch(html, /\n\.weg\.leer\{display:none/);
    assert.match(html, /\n\.weg\{[^}]*[;{]height:64px;overflow:hidden/, 'feste Höhe statt min-height');
    assert.match(html, /\n {2}\.weg\{height:54px\}/);
    assert.match(html, /\n\.weg \.co\{[^}]*max-height:34px;overflow:hidden/);
    assert.match(html, /@media \(max-width:560px\)\{\.weg\{height:84px\}/, 'Handy: zwei Zeilen, nichts mitten im Zeichen abgeschnitten');
  });
}

test('x01: Spielerliste bleibt einzeilig, auch bei dreistelligem Average', opt, () => {
  const html = lies('x01.html');
  assert.match(html, /\.rl-zeile>\*,\.rl-kopf>\*\{white-space:nowrap\}/);
  assert.match(html, /\.rl-kopf\.x4,\.rl-zeile\.x4\{grid-template-columns:minmax\(0,1fr\) 44px 80px 88px\}/);
});

test('x01: sechs gleich umrandete Zellen im Raster (3 Spalten, Handy 2)', opt, () => {
  const html = lies('x01.html');
  assert.equal((html.match(/<div class="wert">/g) || []).length, 6, 'sechs Zellen füllen 3x2 und 2x3 ohne leere Zelle');
  assert.match(html, /<small>BESTES LEG<\/small><b id="sBest">–<\/b>/);
  assert.match(html, /\.werte\{grid-template-columns:repeat\(3,1fr\)\}\n\.wert\{min-height:68px\}/, 'feste Mindesthöhe je Zelle');
  assert.match(html, /\.werte \.wert:nth-child\(n\+4\)\{border-top:1px solid var\(--linie\)\}/);
  assert.match(html, /\.werte\{grid-template-columns:repeat\(2,1fr\)\}\n {2}\.werte \.wert:nth-child\(3n\+1\)/);
});

test('x01: LEG-Ø steht neben 3-DART-Ø und ist übersetzt', opt, () => {
  const html = lies('x01.html');
  assert.match(html, /<small>3-DART-AVG<\/small><b id="sQuote">0<\/b><\/div>\s*<div class="wert"><small>LEG-AVG<\/small><b id="sLeg">–<\/b>/);
  assert.match(lies('assets/sprache-en.js'), /"LEG-AVG": "LEG AVG"/);
});

function legAvg(aufnahmen, legNr) {
  const code = inlineSkripte(lies('x01.html')).map((s) => s.code).join('\n');
  const ctx = vm.createContext({ legNr, AVG_ZEICHEN: 'Ø ', komma: (v) => String(v).replace('.', ',') });
  vm.runInContext(`${funktion(code, 'legAvgText')}`, ctx);
  return ctx.legAvgText({ aufnahmen });
}

test('LEG-Ø: zu Leg-Beginn „–“, danach Average nur des laufenden Legs', opt, () => {
  assert.equal(legAvg([], 2), '–');
  assert.equal(legAvg([{ leg: 1, z: 180, d: 3 }], 2), '–', 'Aufnahmen früherer Legs zählen nicht');
  assert.equal(legAvg([{ leg: 1, z: 180, d: 3 }, { leg: 2, z: 60, d: 3 }], 2), 'Ø 60,0');
  assert.equal(legAvg([{ leg: 2, z: 100, d: 3 }, { leg: 2, z: 41, d: 3, bust: true }], 2), 'Ø 50,0', 'Bust zählt 0 Punkte bei 3 Darts');
  assert.equal(legAvg([{ leg: 2, z: 81, d: 2 }], 2), 'Ø 121,5', 'Check mit 2 Darts');
});
