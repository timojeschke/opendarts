// UNDO goes back over a visit that OK has closed, and the state is exactly the state before OK (sheet rules O-22, S-21, L-27, R-25).
// With a question open after a check, a bust or an out, UNDO changes nothing (sheets O-22, S-21, L-27, R-25).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rng } from './spiele-gate/zufall.mjs';
import * as x121 from './spiele-gate/seite-121.mjs';
import * as x61 from './spiele-gate/seite-61.mjs';
import * as leiter from './spiele-gate/seite-leiter170.mjs';
import * as zufall from './spiele-gate/seite-random.mjs';
import { MISS } from './spiele-gate/darts.mjs';

const T20 = { n: 20, m: 3 }, S11 = { n: 11, m: 1 }, D25 = { n: 25, m: 2 }, D1 = { n: 1, m: 2 };
const gleich = (s) => JSON.parse(JSON.stringify(s.zustand()));

const SPIELE = {
  121: { adapter: x121, cfg: { players: 2, darts: 9, fail: 'minus', plus: 1 }, check: [T20, S11, D25] },
  61: { adapter: x61, cfg: { players: 2, darts: 6, dartsHigh: 9, plus: 10 }, check: [S11, D25] },
  leiter170: { adapter: leiter, cfg: { mode: 'together', players: 2, from: 2, to: 4, onlyCheckable: 0, darts: 9, plus: 1, fail: 'stay' }, check: [D1] },
  random: { adapter: zufall, cfg: { mode: 'together', players: 2, from: 2, to: 2, onlyCheckable: 0, darts: 9, rounds: 5 }, check: [D1] },
};

for (const [name, { adapter, cfg, check }] of Object.entries(SPIELE)) {
  const neu = () => adapter.neuesSpiel(cfg, rng(5));

  test(`${name}: UNDO after OK gives back the state before OK`, () => {
    const s = neu();
    s.wurf(MISS);
    const vorher = gleich(s);
    s.weiter();
    assert.notDeepEqual(gleich(s), vorher, 'OK must pass the turn');
    s.zurueck();
    assert.deepEqual(gleich(s), vorher);
  });

  test(`${name}: UNDO after OK on an empty visit takes back the misses one by one`, () => {
    const s = neu();
    const anfang = gleich(s);
    s.weiter();
    for (let i = 0; i < 3; i++) s.zurueck();
    assert.deepEqual(gleich(s), anfang);
  });

  test(`${name}: UNDO goes back over two OK presses and comes back to the first state`, () => {
    const s = neu();
    s.wurf(MISS);
    const eins = gleich(s);
    s.weiter();
    s.wurf(MISS);
    const zwei = gleich(s);
    s.weiter();
    s.zurueck();
    assert.deepEqual(gleich(s), zwei);
    s.zurueck();
    s.zurueck();
    assert.deepEqual(gleich(s), eins);
  });

  test(`${name}: UNDO with the question after a check open changes nothing`, () => {
    const s = neu();
    for (const d of check) s.wurf(d);
    const z = gleich(s);
    assert.equal(z.attemptResult, 'check', 'the check must open the question');
    s.zurueck();
    assert.deepEqual(gleich(s), z);
  });
}
