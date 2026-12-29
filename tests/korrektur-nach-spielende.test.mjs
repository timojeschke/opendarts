// A correction can end the game (a check on the last rung, the last round). The page ends the game only at OK, so the correction stays open and a second
// correction is still taken. The rule sheets (L-25, R-23) ignore every input after the end: this is a known deviation, the gate's random games avoid it
// (flag "korrNachSpielEnde"), so these tests are the only place that plays the second correction (BACK is also played by the gate). The expected values are worked out by hand from the rule sheets
// (L-05, L-09, L-15, L-18, L-28; R-05, R-09, R-14, R-15, R-26): the second correction replaces a dart of the visit, the visit is played again from
// its start, a dart after the end of the visit is dropped, and the result of the last correction is the one that counts.
// The planted errors are in korrektur-nach-spielende-fehler.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rng } from './spiele-gate/zufall.mjs';
import * as leiter from './spiele-gate/seite-leiter170.mjs';
import * as zufall from './spiele-gate/seite-random.mjs';

const S20 = { n: 20, m: 1 }, D20 = { n: 20, m: 2 }, S10 = { n: 10, m: 1 }, D10 = { n: 10, m: 2 }, MISS = { n: 0, m: 0 };
const GEWORFEN = (n, m, rest) => ({ n, m, seat: 0, remaining: rest });
const EIN_CHECK = { target: 40, ok: true, darts: 1 };

// Plays the rounds before the last one: one check with a single dart (D20 on 40) and OK.
function vorRunden(s, anzahl) { for (let i = 0; i < anzahl; i++) { s.wurf(D20); s.weiter(); } }
const auswahl = (z, felder) => JSON.parse(JSON.stringify(Object.fromEntries(felder.map((f) => [f, z[f]]))));
const gleich = (s, felder, soll, was) => assert.deepEqual(auswahl(s.zustand(), felder), soll, was);

// One page per case. `vorher` rounds are played first; leiter170 has one rung only (40), so a check ends the game at once.
const SEITEN = {
  leiter170: {
    adapter: leiter, vorher: 0,
    cfg: { mode: 'together', players: 1, from: 40, to: 40, onlyCheckable: 0, darts: 12, plus: 1, fail: 'stay' },
    felder: ['visit', 'remaining', 'dartsUsed', 'asked', 'attemptResult', 'attempts', 'checks', 'thrown', 'checkMarks', 'history', 'streak', 'bestStreak', 'over', 'winner',
      'highest', 'totalDarts', 'finishDarts', 'bestRung', 'bestDarts', 'bandDarts', 'seatAttempts', 'seatChecks'],
    // Visit [S20, miss] corrected to [S20, D10]: 20 + 20 = 40, a check on the last rung. Then dart 2 to S10: 30, R = 10, 2 darts, the game goes on.
    weiter: {
      visit: [S20, S10], remaining: 10, dartsUsed: 2, asked: false, attemptResult: null, attempts: 0, checks: 0,
      thrown: [GEWORFEN(20, 1, 40), GEWORFEN(10, 1, 20)], checkMarks: [], history: [], streak: 0, bestStreak: 0, over: false, winner: null,
      highest: 0, totalDarts: 0, finishDarts: null, bestRung: [0], bestDarts: [0], bandDarts: null, seatAttempts: [0], seatChecks: [0],
    },
    // Dart 1 to D20 instead: 40 - 40 = 0 with a double, a check with one dart; dart 2 comes after the end of the visit and is dropped. OK books it.
    zuEnde: {
      visit: [D20], remaining: 0, dartsUsed: 1, asked: false, attemptResult: null, attempts: 1, checks: 1,
      thrown: [GEWORFEN(20, 2, 40)], checkMarks: [0], history: [EIN_CHECK], streak: 1, bestStreak: 1, over: true, winner: null,
      highest: 40, totalDarts: 1, finishDarts: 1, bestRung: [40], bestDarts: [1], bandDarts: 1, seatAttempts: [1], seatChecks: [1],
    },
  },
  random: {
    adapter: zufall, vorher: 4,
    // rounds 5 is the smallest the page offers: four rounds with one check each come first, the fifth is the one that is corrected.
    cfg: { mode: 'together', players: 1, from: 40, to: 40, onlyCheckable: 0, darts: 12, rounds: 5 },
    felder: ['visit', 'remaining', 'dartsUsed', 'asked', 'attemptResult', 'attempts', 'checks', 'dartsChecks', 'thrown', 'checkMarks', 'history', 'streak', 'bestStreak', 'over', 'winner'],
    weiter: {
      visit: [S20, S10], remaining: 10, dartsUsed: 2, asked: false, attemptResult: null, attempts: 4, checks: 4, dartsChecks: 4,
      thrown: [...Array(4).fill(GEWORFEN(20, 2, 40)), GEWORFEN(20, 1, 40), GEWORFEN(10, 1, 20)], checkMarks: [0, 1, 2, 3],
      history: Array(4).fill(EIN_CHECK), streak: 4, bestStreak: 4, over: false, winner: null,
    },
    // Five checks of one dart each: five attempts, five checks, five darts of checks; the fifth round was the last one, so no new attempt starts
    // and the last one stands (R-10): the visit, R = 0 and one dart.
    zuEnde: {
      visit: [D20], remaining: 0, dartsUsed: 1, asked: false, attemptResult: 'check', attempts: 5, checks: 5, dartsChecks: 5,
      thrown: Array(5).fill(GEWORFEN(20, 2, 40)), checkMarks: [0, 1, 2, 3, 4],
      history: Array(5).fill(EIN_CHECK), streak: 5, bestStreak: 5, over: true, winner: null,
    },
  },
};

// The visit [S20, miss] is corrected to [S20, D10] (a check on the last rung / in the last round); the correction stays open.
function ersteKorrektur(k) {
  const s = k.adapter.neuesSpiel(k.cfg, rng(1));
  vorRunden(s, k.vorher);
  s.wurf(S20); s.wurf(MISS);
  s.korrigiereOffen(1, D10);
  gleich(s, ['visit', 'remaining', 'dartsUsed', 'over'], { visit: [S20, D10], remaining: 0, dartsUsed: 2, over: false }, 'the first correction: a check, the page ends the game only at OK');
  return s;
}

for (const [name, k] of Object.entries(SEITEN)) {
  test(`${name}: a second correction after a correction that ends the game, to a dart that lets the game go on`, () => {
    const s = ersteKorrektur(k);
    s.korrigiereOffen(1, S10);
    s.korrOk();
    gleich(s, k.felder, k.weiter, 'after dart 2 to S10 and OK');
  });

  test(`${name}: a second correction after a correction that ends the game, to a dart that keeps it ended`, () => {
    const s = ersteKorrektur(k);
    s.korrigiereOffen(0, D20);
    s.korrOk();
    gleich(s, ['visit', 'remaining', 'dartsUsed', 'asked', 'over'], { visit: [D20], remaining: 0, dartsUsed: 1, asked: true, over: false }, 'after dart 1 to D20 and OK: the check is asked, nothing booked yet');
    s.weiter();
    gleich(s, k.felder, k.zuEnde, 'after OK of the check');
  });
}

// BACK while the correction that ended the game is open takes that correction back: the page is in the state before it, nothing is booked and the game goes on.
// The expected state is the one read before the correction (BACK after a correction restores the state before it).
const MIT_BACK = {
  'leiter170, one player': { ...SEITEN.leiter170 },
  'leiter170, two players together': { ...SEITEN.leiter170, cfg: { ...SEITEN.leiter170.cfg, players: 2 } },
  'leiter170, two players against': { ...SEITEN.leiter170, cfg: { ...SEITEN.leiter170.cfg, players: 2, mode: 'against' } },
  random: SEITEN.random,
};
for (const [name, k] of Object.entries(MIT_BACK)) {
  test(`${name}: BACK after a correction that ends the game restores the state before it`, () => {
    const s = k.adapter.neuesSpiel(k.cfg, rng(1));
    vorRunden(s, k.vorher);
    s.wurf(S20); s.wurf(MISS);
    const vorher = JSON.stringify(s.zustand());
    s.korrigiereOffen(1, D10);
    assert.notEqual(JSON.stringify(s.zustand()), vorher, 'the correction changed the visit');
    s.zurueck();
    assert.equal(JSON.stringify(s.zustand()), vorher);
    s.weiter();   // OK of the visit: the game was not over
    assert.equal(s.zustand().over, false, 'the game goes on');
  });
}

// Two players, together and against: the second correction after the one that ends the game. The rule sheets say that the corrected visit is played
// again from its start, so the state after the second correction and OK must equal the state of a game in which the same visit was thrown directly.
// Seats and rounds as in the single player cases above: leiter170 has one rung, random five rounds (against, the five attempts are played by the seats in turn).
const MEHRERE = {
  'leiter170, two players together': { adapter: leiter, vorher: 0, cfg: { ...SEITEN.leiter170.cfg, players: 2 } },
  'leiter170, two players against': { adapter: leiter, vorher: 0, cfg: { ...SEITEN.leiter170.cfg, players: 2, mode: 'against' } },
  'random, two players together': { adapter: zufall, vorher: 4, cfg: { ...SEITEN.random.cfg, players: 2 } },
  'random, two players against': { adapter: zufall, vorher: 4, cfg: { ...SEITEN.random.cfg, players: 2, mode: 'against' } },
};
const ALLE_FELDER = ['visit', 'remaining', 'dartsUsed', 'asked', 'attemptResult', 'attempts', 'thrown', 'checkMarks', 'history', 'streak', 'bestStreak', 'over', 'winner', 'turn'];
for (const [name, k] of Object.entries(MEHRERE)) {
  for (const [zweite, direkt, was] of [[[1, S10], [S20, S10], 'to a dart that lets the game go on'], [[0, D20], [D20], 'to a dart that keeps it ended']]) {
    test(`${name}: a second correction after a correction that ends the game, ${was}, equals the visit thrown directly`, () => {
      const s = k.adapter.neuesSpiel(k.cfg, rng(1));
      vorRunden(s, k.vorher);
      s.wurf(S20); s.wurf(MISS);
      s.korrigiereOffen(1, D10);
      s.korrigiereOffen(...zweite);
      s.korrOk();
      const ist = auswahl(s.zustand(), ALLE_FELDER);

      const soll = k.adapter.neuesSpiel(k.cfg, rng(1));
      vorRunden(soll, k.vorher);
      for (const d of direkt) soll.wurf(d);
      assert.deepEqual(ist, auswahl(soll.zustand(), ALLE_FELDER));
    });
  }
}
