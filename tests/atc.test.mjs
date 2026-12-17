// Logiktest atc.html: Zielreihenfolge, Treffer je Modus, Fortschritt mit Sprüngen, Bull am Ende.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('atc.html')).map((s) => s.code).join('\n');
const quelle = [funktion(code, 'atcFolge'), funktion(code, 'atcTrifft'), funktion(code, 'atcSchritt')].join('\n') +
  '\n({ atcFolge, atcTrifft, atcSchritt })';
const A = vm.runInNewContext(quelle);
const voll = A.atcFolge('auf', 1);

test('Reihenfolge: 1 bis 20 und Bull, rückwärts, ohne Bull, zufällig vollständig', () => {
  assert.deepEqual([...voll], [...Array.from({ length: 20 }, (_, i) => i + 1), 25]);
  const ab = A.atcFolge('ab', 0);
  assert.equal(ab.length, 20); assert.equal(ab[0], 20); assert.equal(ab[19], 1);
  let s = 1; const zufall = A.atcFolge('zufall', 1, () => (s = (s * 9301 + 49297) % 233280) / 233280);
  assert.equal(new Set(zufall.slice(0, 20)).size, 20); assert.equal(zufall[20], 25);
});

test('Treffer: jedes Feld, nur Doppel, nur Triple (Bull nur als Bullseye)', () => {
  assert.equal(A.atcTrifft(5, { n: 5, m: 1 }, 'alle'), true);
  assert.equal(A.atcTrifft(5, { n: 6, m: 3 }, 'alle'), false);
  assert.equal(A.atcTrifft(5, { n: 5, m: 1 }, 'doppel'), false);
  assert.equal(A.atcTrifft(5, { n: 5, m: 2 }, 'doppel'), true);
  assert.equal(A.atcTrifft(5, { n: 5, m: 2 }, 'triple'), false);
  assert.equal(A.atcTrifft(5, { n: 5, m: 3 }, 'triple'), true);
  assert.equal(A.atcTrifft(25, { n: 25, m: 1 }, 'triple'), false);
  assert.equal(A.atcTrifft(25, { n: 25, m: 2 }, 'triple'), true);
  assert.equal(A.atcTrifft(1, { n: 0, m: 0 }, 'alle'), false);
});

test('Fortschritt: Double springt 2, Triple 3, abschaltbar, nicht in Doppel/Triple-Modus', () => {
  assert.equal(A.atcSchritt(0, voll, { n: 1, m: 1 }, 'alle', 1), 1);
  assert.equal(A.atcSchritt(0, voll, { n: 1, m: 2 }, 'alle', 1), 2);
  assert.equal(A.atcSchritt(0, voll, { n: 1, m: 3 }, 'alle', 1), 3);
  assert.equal(A.atcSchritt(0, voll, { n: 1, m: 3 }, 'alle', 0), 1);
  assert.equal(A.atcSchritt(0, voll, { n: 1, m: 3 }, 'triple', 1), 1);
  assert.equal(A.atcSchritt(4, voll, { n: 6, m: 3 }, 'alle', 1), 4);
});

test('Bull am Ende wird nie übersprungen und beendet das Spiel', () => {
  assert.equal(A.atcSchritt(18, voll, { n: 19, m: 3 }, 'alle', 1), 20);
  assert.equal(A.atcSchritt(19, voll, { n: 20, m: 2 }, 'alle', 1), 20);
  assert.equal(A.atcSchritt(20, voll, { n: 25, m: 1 }, 'alle', 1), 21);
  assert.equal(A.atcSchritt(21, voll, { n: 25, m: 2 }, 'alle', 1), 21);
  const ohne = A.atcFolge('auf', 0);
  assert.equal(A.atcSchritt(18, ohne, { n: 19, m: 3 }, 'alle', 1), 20);
});
