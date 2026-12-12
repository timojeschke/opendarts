// Titel mit zwei Teilen („Wort |Wort“) trennen am ersten | (assets/online.js titel(), x01 zt()). Der englische Wert muss dieselbe Zahl | haben,
// sonst fällt der Trenner weg oder verschiebt sich, und ein Name mit | im Platzhalter könnte den Titel zerlegen.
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
