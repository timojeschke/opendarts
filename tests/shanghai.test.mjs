// Logic test for shanghai.html: points only on the round number, Shanghai in any order.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, lies } from './hilfe.mjs';
import { start, wirf } from './spielseiten-korrektur-hilfe.mjs';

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

test('shanghai: after a correction the call stands at the dart that completes the Shanghai',
  { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false }, () => {
    const { s, T } = start('shanghai', { bots: 1 });
    T.GS.runde = 3;
    wirf(T, f(0, 0), f(3, 2), f(3, 3));
    T.korrigieren(0, f(3, 1));
    s.klick('btnNext');
    const gemeldet = Array.from(T.G.ev, (ev) => Array.from(ev).some((e) => e.art === 'shanghai'));
    assert.deepEqual(gemeldet, [false, false, true]);
  });
