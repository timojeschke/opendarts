// The dictionary (assets/sprache-en.js) must not contain a key with two different values:
// otherwise the last loaded value applies, and pages with the other meaning show wrong English.
// Checked line by line (one entry per line) so that duplicate keys in a block also show up.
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
