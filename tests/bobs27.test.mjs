// Logiktest bobs27.html: Punkte pro Runde, Höchstwert 1437 und Trefferregel gegen den echten Skriptinhalt.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('bobs27.html')).map((s) => s.code).join('\n');
const quelle = [
  funktion(code, 'bobsDelta'), funktion(code, 'bobsMax'), funktion(code, 'bobsNochMoeglich'), funktion(code, 'trifft'), funktion(code, 'dName'),
].join('\n') + '\n({ bobsDelta, bobsMax, bobsNochMoeglich, trifft, dName })';
const B = vm.runInNewContext(quelle);
const reihe = [...Array.from({ length: 20 }, (_, i) => i + 1), 25];

test('Treffer bringen den Doppelwert je Treffer, Bull zählt 50', () => {
  assert.equal(B.bobsDelta(7, 1), 14);
  assert.equal(B.bobsDelta(7, 3), 42);
  assert.equal(B.bobsDelta(20, 2), 80);
  assert.equal(B.bobsDelta(25, 1), 50);
  assert.equal(B.bobsDelta(25, 3), 150);
});

test('Runde ohne Treffer kostet den Doppelwert genau einmal', () => {
  assert.equal(B.bobsDelta(1, 0), -2);
  assert.equal(B.bobsDelta(7, 0), -14);
  assert.equal(B.bobsDelta(20, 0), -40);
  assert.equal(B.bobsDelta(25, 0), -50);
});

test('Höchstwert: 1437 mit Bull, 1287 ohne, jeder Dart ein Treffer', () => {
  assert.equal(B.bobsMax(true), 1437);
  assert.equal(B.bobsMax(false), 1287);
  const perfekt = reihe.reduce((s, n) => s + B.bobsDelta(n, 3), 27);
  assert.equal(perfekt, 1437);
});

test('Noch möglich: Stand plus drei Treffer auf jedes offene Doppel', () => {
  assert.equal(B.bobsNochMoeglich(27, reihe, 0), 1437);
  assert.equal(B.bobsNochMoeglich(31, reihe, 1), 1435);
  assert.equal(B.bobsNochMoeglich(100, reihe, reihe.length), 100);
});

test('Ohne einen Treffer fällt man nach D5 unter 0 (27 − 2 − 4 − 6 − 8 − 10 = −3)', () => {
  let s = 27;
  const stand = [];
  for (const n of reihe) { s += B.bobsDelta(n, 0); stand.push(s); if (s < 0) break; }
  assert.equal(stand.join(), '25,21,15,7,-3');
});

test('Nur das Doppel des Ziels zählt als Treffer', () => {
  assert.equal(B.trifft({ n: 7, m: 2 }, 7), true);
  assert.equal(B.trifft({ n: 7, m: 1 }, 7), false);
  assert.equal(B.trifft({ n: 7, m: 3 }, 7), false);
  assert.equal(B.trifft({ n: 8, m: 2 }, 7), false);
  assert.equal(B.trifft({ n: 25, m: 2 }, 25), true);
  assert.equal(B.trifft({ n: 25, m: 1 }, 25), false);
  assert.equal(B.trifft({ n: 0, m: 0 }, 7), false);
  assert.equal(B.trifft(null, 7), false);
  assert.equal(B.dName(25), 'BULL');
  assert.equal(B.dName(16), 'D16');
});
