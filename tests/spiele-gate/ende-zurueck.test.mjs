// UNDO after the last dart: when the end question is back, the next input must meet it. A dart must confirm the end and not land on the finished lane.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesSpiel as bobs27 } from './seite-bobs27.mjs';
import { neuesSpiel as doppelrunde } from './seite-doppelrunde.mjs';

const MISS = { n: 0, m: 0 };
const double = (n) => ({ n, m: 2 });
const LANES = 20;

// bobs27 without bull: three darts per double, the third dart of double 20 ends the lane.
function bobs27BisEnde() {
  const spiel = bobs27({ players: 1, bull: 0 }, () => 0.5);
  for (let n = 1; n <= LANES; n++) {
    spiel.wurf(double(n)); spiel.wurf(MISS); spiel.wurf(MISS);
    if (n < LANES) spiel.weiter();
  }
  return { spiel, letzter: 2, sicht: (z) => z.score[0] + ':' + z.position[0] };
}

// doppelrunde without bull: one hit per double; the last visit has two darts, the second one ends the lane.
function doppelrundeBisEnde() {
  const spiel = doppelrunde({ players: 1, bull: 0 }, () => 0.5);
  for (let n = 1; n <= LANES; n++) {
    spiel.wurf(double(n));
    if (n % 3 === 0 && n < LANES) spiel.weiter();
  }
  return { spiel, letzter: 1, sicht: (z) => z.darts + ':' + z.position }; // darts and position of the one lane
}

const SPIELE = [['bobs27', bobs27BisEnde], ['doppelrunde', doppelrundeBisEnde]];

for (const [name, bisEnde] of SPIELE) {
  {
    test(`${name}: correction on the last visit, UNDO, then a dart confirms the end and books nothing`, () => {
      const { spiel, letzter, sicht } = bisEnde();
      const vorher = sicht(spiel.zustand());
      assert.equal(spiel.zustand().over, false);
      spiel.korrigiereOffen(letzter, letzter === 1 ? double(20) : MISS); spiel.korrOk();
      spiel.zurueck();
      spiel.wurf(MISS);
      const z = spiel.zustand();
      assert.equal(sicht(z), vorher, 'the dart after UNDO must not be booked on the finished lane');
      assert.equal(z.over, true);
    });

    test(`${name}: correction on the last visit, UNDO, then OK ends the game`, () => {
      const { spiel, letzter } = bisEnde();
      spiel.korrigiereOffen(letzter, letzter === 1 ? double(20) : MISS); spiel.korrOk();
      spiel.zurueck();
      spiel.weiter();
      assert.equal(spiel.zustand().over, true);
    });
  }
}
