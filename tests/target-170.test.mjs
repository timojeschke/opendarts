// A check at the highest target (170) keeps the target at 170 in every failure mode (sheet O-17: the next target is the smaller of 170 and Z + plus).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rng } from './spiele-gate/zufall.mjs';
import { neuesSpiel } from './spiele-gate/seite-121.mjs';
import { MISS } from './spiele-gate/darts.mjs';
import { waehle121 } from './spiele-gate/lenker-121.mjs';

const T20 = { n: 20, m: 3 }, S25 = { n: 25, m: 1 }, D25 = { n: 25, m: 2 };
const MODI = ['cp', 'minus', 'bleib'];

// Plays checks (plus 10) until the target is 170; the game starts at 121 and 161 + 10 is capped to 170.
// Every attempt opens with a miss, so no check takes three darts or fewer and the protected value stays at 121.
function aufZiel170(fail) {
  const CFG = { players: 1, darts: 9, fail, plus: 10 };
  const next = rng(1), s = neuesSpiel(CFG, next);
  for (let i = 0; i < 500 && s.zustand().target !== 170; i++) {
    const z = s.zustand();
    if (!z.visit.length && !z.attemptResult) { s.wurf(MISS); continue; }
    const dart = waehle121({ z, next, modus: 'sicher', cfg: { ...CFG, fail: 'minus' } });
    if (dart) s.wurf(dart); else s.weiter();
    if (s.zustand().attemptResult) s.weiter();
  }
  assert.equal(s.zustand().target, 170, 'the game must reach the target 170');
  return s;
}

for (const fail of MODI) {
  test(`121 ${fail}: a check at 170 starts the next attempt at 170`, () => {
    const s = aufZiel170(fail);
    for (const d of [T20, T20, D25]) s.wurf(d);
    assert.equal(s.zustand().protected, 121);
    assert.equal(s.zustand().attemptResult, 'check');
    s.weiter();
    assert.equal(s.zustand().target, 170);
  });

  test(`121 ${fail}: a check at 170 made by a correction starts the next attempt at 170`, () => {
    const s = aufZiel170(fail);
    for (const d of [T20, T20, S25]) s.wurf(d);
    s.korrigiereOffen(2, D25); s.korrOk();
    s.weiter();
    assert.equal(s.zustand().target, 170);
  });
}
