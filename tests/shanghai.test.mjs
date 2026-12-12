// Logiktest shanghai.html: Punkte nur auf die Rundenzahl, Shanghai in beliebiger Reihenfolge.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('shanghai.html')).map((s) => s.code).join('\n');
const S = vm.runInNewContext([funktion(code, 'shPunkte'), funktion(code, 'istShanghai')].join('\n') + '\n({ shPunkte, istShanghai })');
const f = (n, m) => ({ n, m });

test('Punkte: Single, Double, Triple der Rundenzahl, andere Zahlen und Miss 0', () => {
  assert.equal(S.shPunkte(3, f(3, 1)), 3);
  assert.equal(S.shPunkte(3, f(3, 2)), 6);
  assert.equal(S.shPunkte(3, f(3, 3)), 9);
  assert.equal(S.shPunkte(3, f(20, 3)), 0);
  assert.equal(S.shPunkte(3, f(0, 0)), 0);
  assert.equal(S.shPunkte(7, f(25, 2)), 0);
});

test('Shanghai: Single, Double und Triple in beliebiger Reihenfolge', () => {
  for (const r of [[1, 2, 3], [1, 3, 2], [2, 1, 3], [2, 3, 1], [3, 1, 2], [3, 2, 1]])
    assert.equal(S.istShanghai(5, r.map((m) => f(5, m))), true, r.join());
});

test('Kein Shanghai bei fehlendem Feld, doppeltem Feld oder falscher Zahl', () => {
  assert.equal(S.istShanghai(5, [f(5, 1), f(5, 1), f(5, 3)]), false);
  assert.equal(S.istShanghai(5, [f(5, 1), f(5, 2)]), false);
  assert.equal(S.istShanghai(5, [f(5, 1), f(6, 2), f(5, 3)]), false);
  assert.equal(S.istShanghai(6, [f(5, 1), f(5, 2), f(5, 3)]), false);
});
