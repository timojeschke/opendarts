// x01.html in English: names of players and accounts (also "ALLES", "AUS", "BUST") stay untouched when translating,
// texts with names go through placeholders, and the check of the checkout bar no longer depends on the translated text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { seite } from './sprache-attrappe.mjs';
import { lies } from './hilfe.mjs';

const html = lies('x01.html');
const enSeite = () => { const s = seite({ sprachen: ['en-US'] }); s.laden('sprache.js'); s.laden('sprache-en.js'); s.domGeladen(); return s; };

test('x01: Namensstellen im Quelltext tragen data-t-aus', () => {
  const stellen = [
    /id="pName"[^>]*data-t-aus/, /id="pNext"[^>]*data-t-aus/,
    /<div class="bot-name" data-t-aus>\$\{esc\(b\.name\)\}<\/div>/,
    /<b data-t-aus><i class="anwurf/,                                              // Rangliste
    /<button type="button" data-p="\$\{p\}" data-t-aus>/,   // Bull-off: choice "Wer war näher"
    /<b data-t-aus>\$\{esc\(k\.anzeigename\|\|k\.name\)\}<\/b>/,                    // Online-Liste
    /<span data-t-aus>\$\{esc\(p\.name\)\}<\/span><\/button>/,                      // Tabs of the statistics
    /<b data-t-aus>\$\{esc\(x\.name\)\}<\/b><span>\$\{Sprache\.einzahl\(y\.legsGewonnen\+' LEGS'\)\}/,      // Vergleich
    /<b data-t-aus>\$\{esc\(l\.sieger\)\}<\/b>/, /`<b data-t-aus>\$\{esc\(sieger\)\}<\/b>`/,   // Leg overview
    /<em data-t-aus>\$\{esc\(bc\.name\)\.toUpperCase\(\)\}<\/em>/, /<em data-t-aus>\$\{esc\(ba\.name\)\.toUpperCase\(\)\}<\/em>/,
    /titel\[1\]\.setAttribute\('data-t-aus',''\)/,                                  // Winner name in the final screen
    /\{name:`<span data-t-aus>\$\{esc\(P\(\)\.name\)\}<\/span>`\}/,                 // Band „beginnt“
  ];
  for (const re of stellen) assert.match(html, re, String(re));
});

test('x01: Texte mit Namen nehmen den Namen als Platzhalter, ein Spieler „ALLES“ bleibt „ALLES“', async () => {
  const s = enSeite();
  const t = s.sprache().t;
  assert.equal(t('{name} beginnt', { name: '<span data-t-aus>ALLES</span>' }), '<span data-t-aus>ALLES</span> throws first');
  assert.equal(t('{name}  ·  REST {rest}', { name: 'AUS', rest: 40 }), 'AUS  ·  40 LEFT');
  assert.equal(t('{name} WIRFT', { name: 'BUST' }), 'BUST THROWS');
  s.html_('<b data-t-aus>ALLES</b><b data-t-aus>AUS</b><b data-t-aus>BUST</b><b>AUS</b>');
  await s.mikro();
  assert.deepEqual(s.body.childNodes.map((k) => k.textContent), ['ALLES', 'AUS', 'BUST', 'OFF']);
});

test('x01: Checkout-Leiste prüft Klassen statt übersetzten Text', () => {
  assert.match(html, /const pruef=\(\)=>\{ weg\.classList\.toggle\('leer',!co\.querySelector\('\.co-doppel'\)&&/);
  assert.ok(!/co\.textContent[^;]*(?:DOPPEL|ERST EIN|KEIN FINISH)/.test(html), 'kein Textvergleich mehr');
});

test('x01: Dezimalkomma nur auf Deutsch, Überschriften zerlegt, damit die Farbe stehen bleibt', () => {
  assert.match(html, /const komma=v=>Sprache\.aktuell==='de'\?/);
  assert.match(html, /const zt=text=>/);
});
