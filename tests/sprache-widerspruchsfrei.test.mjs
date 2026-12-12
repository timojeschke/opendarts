// Das Wörterbuch (assets/sprache-en.js) darf keinen Schlüssel mit zwei verschiedenen Werten enthalten:
// Es gilt sonst der zuletzt geladene Wert, und Seiten mit dem anderen Sinn zeigen falsches Englisch.
// Geprüft wird zeilenweise (ein Eintrag pro Zeile), damit auch doppelte Schlüssel in einem Block auffallen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const EINTRAG = /^\s*("(?:[^"\\]|\\.)*"):\s*("(?:[^"\\]|\\.)*"),?\s*$/;

test('Wörterbuch: kein Schlüssel kommt mit zwei verschiedenen Werten vor', () => {
  const werte = new Map(), widerspruch = [];
  let zeilen = 0;
  for (const zeile of lies('assets/sprache-en.js').split('\n')) {
    const m = zeile.match(EINTRAG);
    if (!m) continue;
    zeilen++;
    const k = JSON.parse(m[1]), v = JSON.parse(m[2]);
    if (werte.has(k) && werte.get(k) !== v) widerspruch.push(`${k}: „${werte.get(k)}“ / „${v}“`);
    werte.set(k, v);
  }
  assert.ok(zeilen > 1000, 'Wörterbucheinträge gefunden');
  assert.deepEqual(widerspruch, []);
});
