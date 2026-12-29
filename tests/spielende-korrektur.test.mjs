// After the game has ended, no input may change the finished game: dart, miss, OK, undo, correction and a tap on a dart of the list.
// leiter170 and random end the game inside the result of the last attempt and unlock the page there; a correction used to pass that lock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rng } from './spiele-gate/zufall.mjs';
import { element } from './seite-lauf.mjs';
import * as leiter from './spiele-gate/seite-leiter170.mjs';
import * as zufall from './spiele-gate/seite-random.mjs';

const D1 = { n: 1, m: 2 }, S1 = { n: 1, m: 1 }, T20 = { n: 20, m: 3 };
const SEITEN = {
  leiter170: { adapter: leiter, cfg: { mode: 'together', players: 1, from: 2, to: 2, onlyCheckable: 0, darts: 9, plus: 1, fail: 'stay' } },
  random: { adapter: zufall, cfg: { mode: 'together', players: 1, from: 2, to: 2, onlyCheckable: 0, darts: 9, rounds: 5 } },
  'leiter170 against': { adapter: leiter, cfg: { mode: 'against', players: 2, from: 2, to: 2, onlyCheckable: 0, darts: 9, plus: 1, fail: 'stay' } },
  'random against': { adapter: zufall, cfg: { mode: 'against', players: 2, from: 2, to: 2, onlyCheckable: 0, darts: 9, rounds: 5 } },
};

// Plays checks (D1) with OK until the game is over: one attempt per seat and round.
function beendetesSpiel({ adapter, cfg }) {
  const s = adapter.neuesSpiel(cfg, rng(1));
  for (let i = 0; i < 200 && !s.zustand().over; i++) { s.wurf(D1); s.weiter(); }
  assert.equal(s.zustand().over, true, 'the game must be over after the last check');
  return s;
}

// A tap on the first dart of the list (the page's own list element) as the player does it to pick a dart to correct.
function tippeAufDart(s) {
  const wurf = element();
  s.seite.elemente.wuerfe.children = [wurf];
  s.seite.elemente.wuerfe.onclick({ target: { closest: () => wurf } });
}

const EINGABEN = {
  'correction of the last dart': (s) => { s.korrigiereOffen(0, S1); s.korrOk(); },
  'dart': (s) => s.wurf(T20),
  'OK': (s) => s.weiter(),
  'undo': (s) => s.zurueck(),
  'tap on a dart of the list, then a dart on the board': (s) => { tippeAufDart(s); s.wurf(S1); },
};

for (const [name, seite] of Object.entries(SEITEN)) {
  for (const [eingabe, fuehre] of Object.entries(EINGABEN)) {
    test(`${name}: ${eingabe} after the end leaves the finished game unchanged`, () => {
      const s = beendetesSpiel(seite);
      const vorher = s.zustand();
      fuehre(s);
      s.weiter();
      s.weiter();
      assert.deepEqual(s.zustand(), vorher);
    });
  }
}
