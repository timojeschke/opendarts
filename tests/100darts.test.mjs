// Logiktest 100darts.html: Punkte, 3-Dart-Average und Treffer im Zielfeld.
// Die reinen Funktionen werden aus dem Seitenskript ausgeschnitten und ohne DOM in einer VM ausgeführt.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('100darts.html')).map((s) => s.code).join('\n');
const quelle = [funktion(code, 'pdWert'), funktion(code, 'avg3'), funktion(code, 'zielTreffer')].join('\n')
  + '\n({ pdWert, avg3, zielTreffer })';
const { pdWert, avg3, zielTreffer } = vm.runInNewContext(quelle);
const f = (n, m) => ({ n, m });

test('Punkte eines Darts: Single, Double, Triple, Bull, daneben', () => {
  assert.equal(pdWert(f(20, 1)), 20);
  assert.equal(pdWert(f(20, 2)), 40);
  assert.equal(pdWert(f(20, 3)), 60);
  assert.equal(pdWert(f(25, 1)), 25);
  assert.equal(pdWert(f(25, 2)), 50);
  assert.equal(pdWert(f(0, 0)), 0);
});

test('3-Dart-Average: Punkte pro Dart mal drei, zwei Nachkommastellen', () => {
  assert.equal(avg3(180, 3), 180);
  assert.equal(avg3(100, 6), 50);
  assert.equal(avg3(1000, 100), 30);
  assert.equal(avg3(101, 9), 33.67);
  assert.equal(avg3(0, 0), 0);
  assert.equal(avg3(60, 0), 0);
});

test('Zielfeld: T20 und T19 nur das Triple, Bull beide Bull-Felder, FREI ohne Zielfeld', () => {
  assert.equal(zielTreffer(f(20, 3), 'T20'), true);
  assert.equal(zielTreffer(f(20, 1), 'T20'), false);
  assert.equal(zielTreffer(f(19, 3), 'T20'), false);
  assert.equal(zielTreffer(f(19, 3), 'T19'), true);
  assert.equal(zielTreffer(f(25, 1), 'B'), true);
  assert.equal(zielTreffer(f(25, 2), 'B'), true);
  assert.equal(zielTreffer(f(20, 3), 'B'), false);
  assert.equal(zielTreffer(f(20, 3), 'frei'), false);
});
