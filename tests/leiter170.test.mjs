// Logic test for leiter170.html: detect and skip bogeys, next rung and step back against the real script content.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, konstante, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('leiter170.html')).map((s) => s.code).join('\n');
// MIN_DARTS spans two lines, so it is cut out separately here
const minDarts = code.match(/^const MIN_DARTS=[\s\S]*?\}\)\(\);/m);
if (!minDarts) throw new Error('const MIN_DARTS nicht gefunden');
const quelle = [
  konstante(code, 'ALLE'), minDarts[0],
  funktion(code, 'istBogey'), funktion(code, 'naechsteSprosse'), funktion(code, 'zurueckSprosse'),
].join('\n') + '\n({ istBogey, naechsteSprosse, zurueckSprosse })';
const L = vm.runInNewContext(quelle);

test('Bogeys bis 170: genau 159, 162, 163, 165, 166, 168, 169', () => {
  const bogeys = [];
  for (let z = 2; z <= 170; z++) if (L.istBogey(z)) bogeys.push(z);
  assert.deepEqual(bogeys, [159, 162, 163, 165, 166, 168, 169]);
});

test('Nächste Sprosse überspringt Bogeys', () => {
  assert.equal(L.naechsteSprosse(158, 1, 170, true), 160);
  assert.equal(L.naechsteSprosse(161, 1, 170, true), 164);
  assert.equal(L.naechsteSprosse(164, 1, 170, true), 167);
  assert.equal(L.naechsteSprosse(167, 1, 170, true), 170);
});

test('Ohne Überspringen zählt jede Zahl', () => {
  assert.equal(L.naechsteSprosse(158, 1, 170, false), 159);
  assert.equal(L.naechsteSprosse(168, 1, 170, false), 169);
});

test('Größere Schritte: +5 und +10, nie über das Ende', () => {
  assert.equal(L.naechsteSprosse(61, 10, 170, true), 71);
  assert.equal(L.naechsteSprosse(155, 10, 170, true), 167);
  assert.equal(L.naechsteSprosse(160, 5, 170, true), 167);
  assert.equal(L.naechsteSprosse(165, 10, 170, false), 170);
  assert.equal(L.naechsteSprosse(170, 1, 170, true), 170);
  assert.equal(L.naechsteSprosse(95, 10, 100, true), 100);
});

test('Nach einem Fehlversuch: bleibt, eine runter (ohne Bogey, nicht unter Start) oder zurück zum Start', () => {
  assert.equal(L.zurueckSprosse(100, 'bleib', 61, true), 100);
  assert.equal(L.zurueckSprosse(100, 'minus', 61, true), 99);
  assert.equal(L.zurueckSprosse(160, 'minus', 61, true), 158);
  assert.equal(L.zurueckSprosse(164, 'minus', 61, true), 161);
  assert.equal(L.zurueckSprosse(164, 'minus', 61, false), 163);
  assert.equal(L.zurueckSprosse(61, 'minus', 61, true), 61);
  assert.equal(L.zurueckSprosse(150, 'start', 61, true), 61);
  // The caller hands over the first rung, which already skips a bogey at the bottom (L-02, L-03).
  assert.equal(L.zurueckSprosse(170, 'start', 160, true), 160);
});
