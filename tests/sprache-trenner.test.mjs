// Titles with two parts ("Wort |Wort") split at the first | (assets/online.js titel(), x01 zt()). The English value must have the same number of |,
// otherwise the separator is dropped or shifts, and a name with | in the placeholder could split the title.
import test from 'node:test';
import assert from 'node:assert/strict';
import { enWoerterbuch } from './sprache-quelle.mjs';

const anzahl = (t) => (t.match(/\|/g) || []).length;

test('Wörterbuch: Schlüssel und Wert haben gleich viele Trenner |', () => {
  const en = enWoerterbuch(), mit = Object.entries(en).filter(([k]) => k.includes('|'));
  assert.ok(mit.length >= 10, `Schlüssel mit | gefunden: ${mit.length}`);
  assert.deepEqual(mit.filter(([k, v]) => anzahl(k) !== anzahl(v)).map(([k, v]) => `${k} → ${v}`), []);
});

test('Wörterbuch: kein Wert enthält ein | ohne passenden Schlüssel', () => {
  const en = enWoerterbuch();
  assert.deepEqual(Object.entries(en).filter(([k, v]) => !k.includes('|') && v.includes('|')).map(([k]) => k), []);
});
