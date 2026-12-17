// Logiktest halveit.html: Treffer auf das Ziel, Punkte einer Aufnahme und Halbieren mit Abrunden.
// Die reinen Funktionen werden aus dem Seitenskript ausgeschnitten und ohne DOM in einer VM ausgeführt.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, konstante, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('halveit.html')).map((s) => s.code).join('\n');
const quelle = [konstante(code, 'STANDARD_ZIELE'), funktion(code, 'halbieren'), funktion(code, 'trifftZiel'), funktion(code, 'hiPunkte'), funktion(code, 'zufallsZiele')].join('\n')
  + '\n({ STANDARD_ZIELE, halbieren, trifftZiel, hiPunkte, zufallsZiele })';
const { STANDARD_ZIELE, halbieren, trifftZiel, hiPunkte, zufallsZiele } = vm.runInNewContext(quelle);
const f = (n, m) => ({ n, m });

test('Standardliste: 20, 16, Doppel, 17, 18, Triple, 19, Bull', () => {
  assert.deepEqual([...STANDARD_ZIELE], [20, 16, 'D', 17, 18, 'T', 19, 'B']);
});

test('Halbieren rundet ab', () => {
  assert.equal(halbieren(40), 20);
  assert.equal(halbieren(41), 20);
  assert.equal(halbieren(1), 0);
  assert.equal(halbieren(0), 0);
  assert.equal(halbieren(137), 68);
});

test('Treffer: Zahl im ganzen Segment, jedes Doppel (auch Bull), jedes Triple, Bull', () => {
  assert.equal(trifftZiel(f(20, 1), 20), true);
  assert.equal(trifftZiel(f(20, 3), 20), true);
  assert.equal(trifftZiel(f(1, 1), 20), false);
  assert.equal(trifftZiel(f(7, 2), 'D'), true);
  assert.equal(trifftZiel(f(25, 2), 'D'), true);
  assert.equal(trifftZiel(f(7, 1), 'D'), false);
  assert.equal(trifftZiel(f(7, 3), 'T'), true);
  assert.equal(trifftZiel(f(25, 2), 'T'), false);
  assert.equal(trifftZiel(f(25, 1), 'B'), true);
  assert.equal(trifftZiel(f(0, 0), 'B'), false);
});

test('Punkte einer Aufnahme: nur Treffer auf das Ziel, mit vollem Wert', () => {
  assert.equal(hiPunkte([f(20, 3), f(1, 1), f(20, 1)], 20), 80);
  assert.equal(hiPunkte([f(16, 2), f(25, 2), f(0, 0)], 'D'), 82);
  assert.equal(hiPunkte([f(5, 1), f(1, 1), f(0, 0)], 20), 0);
});

test('Zufällige Liste: acht verschiedene Ziele, Doppel und Triple dabei, Bull zum Schluss', () => {
  for (let i = 0; i < 50; i++) {
    const z = zufallsZiele();
    assert.equal(z.length, 8);
    assert.equal(z[7], 'B');
    assert.ok(z.includes('D') && z.includes('T'));
    assert.equal(new Set(z).size, 8);
  }
});
