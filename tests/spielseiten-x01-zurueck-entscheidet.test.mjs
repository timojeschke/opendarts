// x01: BACK that brings back a correction which finished the visit asks the check question as OK would, and the leg counts once.
// Input: three misses on 40, correct dart 1 to the double 20, correct it to a miss, OK, BACK, OK.
// The real page code runs in the stub-DOM harness through the adapter of the game gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesSpiel } from './spiele-gate/seite-x01.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const MISS = { n: 0, m: 0 };
const T20 = { n: 20, m: 3 };
const DOPPEL20 = { n: 20, m: 2 };
const CFG = { start: 501, out: 'single', in: 'straight', players: 2, legs: 3, sets: 0 };

// Seat 0 stands on 40 (180, 180, 101), seat 1 scored nothing; seat 0 is up with three misses on the board.
function aufVierzig() {
  const s = neuesSpiel(CFG, () => 0.5);
  const besuch = (a, b, c) => { s.wurf(a); s.wurf(b); s.wurf(c); s.weiter(); };
  besuch(T20, T20, T20); besuch(MISS, MISS, MISS);
  besuch(T20, T20, T20); besuch(MISS, MISS, MISS);
  besuch(T20, { n: 13, m: 3 }, { n: 2, m: 1 }); besuch(MISS, MISS, MISS);
  assert.deepEqual(s.zustand().remaining, [40, 501]);
  s.wurf(MISS); s.wurf(MISS); s.wurf(MISS);
  return s;
}

for (const k of [1, 2, 3]) {
  test(`x01: BACK to a finishing correction asks the check question, the leg counts once (dart ${k} of 3)`, opt, () => {
    const s = aufVierzig();
    s.korrigiereOffen(k - 1, DOPPEL20);
    assert.equal(s.zustand().remaining[0], 0, 'the correction finishes the visit');
    s.korrigiereOffen(k - 1, MISS);
    s.korrOk();
    assert.equal(s.zustand().remaining[0], 40);
    s.zurueck();
    assert.equal(s.zustand().remaining[0], 0, 'back on the finish');
    s.weiter();   // the answer to the check question
    const z = s.zustand();
    assert.deepEqual(z.legs, [1, 0], 'the leg is counted once');
    assert.deepEqual(z.remaining, [501, 501], 'a new leg has begun');
  });
}
