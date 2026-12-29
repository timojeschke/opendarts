// OK on an empty visit books only the darts that are left: with 1 or 2 darts left the page must not start a visit of the next seat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesSpiel } from './seite-100darts.mjs';

const T20 = { n: 20, m: 3 };

function spieleBis(opt, aufnahmen) {
  const spiel = neuesSpiel(opt, () => 0.5);
  for (let i = 0; i < aufnahmen; i++) { for (let d = 0; d < 3; d++) spiel.wurf(T20); spiel.weiter(); }
  return spiel;
}

for (const { darts, aufnahmen, vorher, nachher } of [
  { darts: 10, aufnahmen: 6, vorher: [9, 9], nachher: [10, 9] },
  { darts: 20, aufnahmen: 12, vorher: [18, 18], nachher: [20, 18] },
]) {
  test(`two seats, ${darts} darts: OK on the empty last visit books ${nachher[0] - vorher[0]} miss(es) and the next seat has no dart`, () => {
    const spiel = spieleBis({ players: 2, darts, mode: 'against' }, aufnahmen);
    assert.deepEqual([...spiel.zustand().darts], vorher);
    assert.equal(spiel.zustand().turn, 0);
    spiel.weiter();
    const z = spiel.zustand();
    assert.deepEqual([...z.darts], nachher);
    assert.equal(z.turn, 1);
    assert.equal(z.visit.length, 0);
  });
}

test('one seat, 10 darts: OK on the empty last visit books one miss and ends the game with exactly 10 darts', () => {
  const spiel = spieleBis({ players: 1, darts: 10 }, 3);
  spiel.weiter();
  const z = spiel.zustand();
  assert.deepEqual([...z.darts], [10]);
  assert.equal(z.over, true);
});
