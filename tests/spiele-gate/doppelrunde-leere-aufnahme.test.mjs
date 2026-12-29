// OK on an empty visit throws misses only until the visit is over: when the first miss ends the last lane of the seat, the surplus misses must not go to the next seat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesSpiel } from './seite-doppelrunde.mjs';

const MISS = { n: 0, m: 0 };
const LANES = 20;

// Both seats hit the doubles 1 to 19 and miss twice on the last lane (three darts per double): one dart is left on it.
function bisLetzteBahnEinDartUebrig() {
  const spiel = neuesSpiel({ players: 2, dartsPerDouble: 3, bull: 0, mode: 'against' }, () => 0.5);
  const darts = [...Array.from({ length: LANES - 1 }, (_, i) => ({ n: i + 1, m: 2 })), MISS, MISS];
  for (let from = 0; from < darts.length; from += 3) {
    for (let seat = 0; seat < 2; seat++) {
      for (const dart of darts.slice(from, from + 3)) spiel.wurf(dart);
      spiel.weiter();
    }
  }
  return spiel;
}

test('OK on the empty visit with one dart left on the last lane books one miss and the next seat has no dart', () => {
  const spiel = bisLetzteBahnEinDartUebrig();
  const vorher = spiel.zustand();
  assert.deepEqual([...vorher.dartsOnTarget], [2, 2]);
  assert.deepEqual([...vorher.darts], [21, 21]);
  assert.equal(vorher.turn, 0);
  spiel.weiter();
  const z = spiel.zustand();
  assert.deepEqual([...z.darts], [22, 21]);
  assert.deepEqual([...z.position], [LANES, LANES - 1]);
  assert.equal(z.turn, 1);
  assert.equal(z.visit.length, 0);
});
