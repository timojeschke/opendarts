// Logiktest t20.html: Wertung mit Zielfeld, Segment, Nachbarsegmenten und daneben.
// Die reinen Funktionen werden aus dem Seitenskript ausgeschnitten und ohne DOM in einer VM ausgeführt.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, konstante, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('t20.html')).map((s) => s.code).join('\n');
const quelle = [konstante(code, 'ORDER'), funktion(code, 'nachbarn'), funktion(code, 't20Wertung')].join('\n')
  + '\n({ nachbarn, t20Wertung })';
const { nachbarn, t20Wertung } = vm.runInNewContext(quelle);
const f = (n, m) => ({ n, m });

test('Nachbarsegmente nach der Scheibenreihenfolge', () => {
  assert.deepEqual([...nachbarn(20)], [5, 1]);
  assert.deepEqual([...nachbarn(19)], [3, 7]);
  assert.deepEqual([...nachbarn(18)], [1, 4]);
  assert.deepEqual([...nachbarn(25)], []);
});

test('T20: Triple 3, Segment 1, Nachbar 0, sonst −1', () => {
  assert.equal(t20Wertung(f(20, 3), 'T20', 1), 3);
  assert.equal(t20Wertung(f(20, 1), 'T20', 1), 1);
  assert.equal(t20Wertung(f(20, 2), 'T20', 1), 1);
  assert.equal(t20Wertung(f(5, 3), 'T20', 1), 0);
  assert.equal(t20Wertung(f(1, 1), 'T20', 1), 0);
  assert.equal(t20Wertung(f(12, 1), 'T20', 1), -1);
  assert.equal(t20Wertung(f(25, 2), 'T20', 1), -1);
  assert.equal(t20Wertung(f(0, 0), 'T20', 1), -1);
});

test('Ohne Minus zählt daneben 0', () => {
  assert.equal(t20Wertung(f(0, 0), 'T20', 0), 0);
  assert.equal(t20Wertung(f(12, 1), 'T19', 0), 0);
  assert.equal(t20Wertung(f(19, 3), 'T19', 0), 3);
});

test('Bull und D-Ring', () => {
  assert.equal(t20Wertung(f(25, 2), 'B', 1), 3);
  assert.equal(t20Wertung(f(25, 1), 'B', 1), 1);
  assert.equal(t20Wertung(f(3, 1), 'B', 1), 0);
  assert.equal(t20Wertung(f(0, 0), 'B', 1), -1);
  assert.equal(t20Wertung(f(7, 2), 'D', 1), 3);
  assert.equal(t20Wertung(f(7, 3), 'D', 1), 0);
  assert.equal(t20Wertung(f(0, 0), 'D', 1), -1);
});
