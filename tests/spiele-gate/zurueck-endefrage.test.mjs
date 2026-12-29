// UNDO that brings back the finished state asks the end question, for a human and for a bot alike; with a correction still open it asks nothing yet.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesSpiel as bobs27 } from './seite-bobs27.mjs';
import { neuesSpiel as doppelrunde } from './seite-doppelrunde.mjs';

const MISS = { n: 0, m: 0 };
const double = (n) => ({ n, m: 2 });
const LANES = 20;

// Both games without bull, the last dart of the last double ends the lane: the end question is shown. `korrDart` is the dart to correct.
const BIS_ENDE = {
  bobs27: () => {
    const spiel = bobs27({ players: 1, bull: 0 }, () => 0.5);
    for (let n = 1; n <= LANES; n++) { spiel.wurf(double(n)); spiel.wurf(MISS); spiel.wurf(MISS); if (n < LANES) spiel.weiter(); }
    return { spiel, korrDart: 2 };
  },
  doppelrunde: () => {
    const spiel = doppelrunde({ players: 1, bull: 0 }, () => 0.5);
    for (let n = 1; n <= LANES; n++) { spiel.wurf(double(n)); if (n % 3 === 0 && n < LANES) spiel.weiter(); }
    return { spiel, korrDart: 1 };
  },
};

for (const [name, bisEnde] of Object.entries(BIS_ENDE)) {
  for (const [wer, bot] of [['human', false], ['bot', true]]) {
    test(`${name}, ${wer}: correction with OK, UNDO brings the end question back and the game is not over yet`, () => {
      const { spiel, korrDart } = bisEnde();
      spiel.korrigiereOffen(korrDart, double(20)); spiel.korrOk();
      spiel.bot(bot);
      spiel.zurueck();
      const z = spiel.zustand();
      assert.equal(z.over, false, 'the game ended without the end question');
      assert.equal(z.endeWartet, true);
    });

    test(`${name}, ${wer}: UNDO while a correction is open asks no end question and does not end the game`, () => {
      const { spiel, korrDart } = bisEnde();
      spiel.bot(bot);
      spiel.korrigiereOffen(korrDart, double(20));
      spiel.zurueck();
      const z = spiel.zustand();
      assert.equal(spiel.korrOffen(), true, 'the correction mode stays open');
      assert.equal(z.endeWartet, false, 'the end question came while the correction is still open');
      assert.equal(z.over, false);
    });
  }
}
