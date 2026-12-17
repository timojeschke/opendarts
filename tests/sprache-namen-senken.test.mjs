// Namen von Konten und Spielern (Kopfzeile, Freigaben, Verlauf, Banner) stehen allein in einem Element.
// Ohne data-t-aus übersetzt der Walker sie, sobald der Name zufällig ein Wörterbuchschlüssel ist („STATISTIK“ → „STATS“, „Spieler“ → „Player“).
import test from 'node:test';
import assert from 'node:assert/strict';
import { seite } from './sprache-attrappe.mjs';
import { htmlDateien, lies } from './hilfe.mjs';

const tag = (html, id) => (html.match(new RegExp(`<[a-z]+\\s[^>]*id="${id}"[^>]*>`)) || [''])[0];

test('Namensfelder in Kopfzeile und Profillink tragen data-t-aus', () => {
  for (const [datei, id] of [['gast.html', 'wer'], ['verwaltung.html', 'wer'], ['profil.html', 'wer'], ['index.html', 'profilName']]) {
    assert.match(tag(lies(datei), id), /\bdata-t-aus\b/, `${datei} #${id}`);
  }
});

test('Gastfreigaben (gast.html), Einladung (login.html) und Verlauf (100darts, halveit): Name steht geschützt', () => {
  assert.match(lies('gast.html'), /createElement\('b'\); b\.setAttribute\('data-t-aus',''\); b\.textContent=f\.anzeigename/);
  assert.match(lies('login.html'), /em\.setAttribute\('data-t-aus',''\); em\.textContent=String\(r\.anzeigename\)/);
  assert.match(lies('100darts.html'), /<small data-t-aus>\$\{esc\(kurz\(anzeigeName\(x\.wer\)\)\)\}<\/small>/);
  assert.match(lies('halveit.html'), /<span data-t-aus>'\+esc\(kurz\(anzeigeName\(x\.wer\)\)\)\+'<\/span>/);
  for (const d of ['100darts.html', 'halveit.html']) assert.match(lies(d), /text:`<span data-t-aus>\$\{esc\(anzeigeName\(p\.name\)\)\.toUpperCase\(\)\}<\/span>`/, d);
  assert.match(lies('verwaltung.html'), /<b><span data-t-aus>\$\{esc\(anzeigeVon\(k\)\)\}<\/span><\/b><small><span data-t-aus>\$\{esc\(b\)\}<\/span>/);
});

test('Kein Element enthält allein einen Namens-Ausdruck ohne data-t-aus (alle Seiten)', () => {
  const re = /<(b|span|small|i|em|div|strong|td|th|li|p|h[1-6]|a|button|option)(\s[^>]*)?>\$\{([^<$]*?(?:name|\bwer\b|Name|gastgeber)[^<$]*?)\}\s*<\//g;
  const offen = [];
  for (const d of htmlDateien()) {
    for (const m of lies(d).matchAll(re)) {
      if (/data-t-aus/.test(m[2] || '')) continue;
      if (/Sprache\.t\(|\bdName\(|spielName\(|\bv\.name\b/.test(m[3])) continue;   // übersetzte Texte und Stimmennamen des Browsers
      offen.push(`${d}: ${m[0].slice(0, 100)}`);
    }
  }
  assert.deepEqual(offen, []);
});

test('Walker: Namen „STATISTIK“ und „Spieler“ bleiben in den geschützten Feldern auf Englisch unverändert', async () => {
  const s = seite({ sprachen: ['en-US'] }); s.laden('sprache.js'); s.laden('sprache-en.js'); s.domGeladen();
  const felder = ['gast.html', 'verwaltung.html'].map((d) => tag(lies(d), 'wer'));
  s.html_(felder.map((t) => `${t}STATISTIK</span>`).join('') + '<b data-t-aus>Spieler</b><b>Spieler</b>');
  await s.mikro();
  assert.deepEqual(s.body.childNodes.map((k) => k.textContent), ['STATISTIK', 'STATISTIK', 'Spieler', 'Player']);
});
