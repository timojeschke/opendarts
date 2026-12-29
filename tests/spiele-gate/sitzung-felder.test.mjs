// The expectation of the session fields in S1 comes from the model (s1Berechnet), so a wrong model that the page copies would pass there.
// These values are worked out by hand from the rule sheets and held against the models directly (rules/61.md S-09, S-16, S-19, S-20;
// rules/leiter170.md L-05, L-09, L-11, L-13, L-17): a check ends the attempt at once, `next` on an empty visit throws three misses.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as m61 from '../regelmodell/61.mjs';
import * as leiter from '../regelmodell/leiter170.mjs';
import { sitzungFelder } from './sitzung-felder.mjs';

const dart = (n, m) => ({ type: 'dart', n, m });
const NEXT = { type: 'next' };
const spiele = (modell, optionen, ereignisse) => ereignisse.reduce((z, e) => modell.step(z, e), modell.start(optionen));
const felder = sitzungFelder(80);
const sicht = (z) => JSON.parse(JSON.stringify({ thrown: felder.thrown(z), checkMarks: felder.checkMarks(z), history: felder.history(z), streak: z.streak, bestStreak: z.bestStreak, attempts: z.attempts, checks: z.checks }));
const MISS = (rest) => ({ n: 0, m: 0, seat: 0, remaining: rest });

test('61: a check with the second dart, then misses by next: list of throws, list of attempts and streak', () => {
  // T19 = 57 leaves 4, D2 checks (S-09): target 61 checked with 2 darts, the next target is 61 + 10 (plus 10).
  // The result stands until `next` (S-16): the first `next` starts the attempt on 71, the second throws misses on the empty visit. 71 needs two darts at least (T17, D10), so after
  // the second miss one dart is left and 71 cannot be checked any more (S-09, unreachable): failure with 2 darts. The third `next` closes it, streak back to 0.
  const z = spiele(m61, { players: 1, darts: 3, dartsHigh: 3, plus: 10 }, [dart(19, 3), dart(2, 2), NEXT, NEXT, NEXT]);
  assert.deepEqual(sicht(z), {
    thrown: [{ n: 19, m: 3, seat: 0, remaining: 61 }, { n: 2, m: 2, seat: 0, remaining: 4 }, MISS(71), MISS(71)],
    checkMarks: [1],
    history: [{ target: 71, ok: false, darts: 2 }, { target: 61, ok: true, darts: 2 }],
    streak: 0, bestStreak: 1, attempts: 2, checks: 1,
  });
});

test('leiter170: a check with one dart, then three misses on the next rung: list of throws, list of attempts and streak', () => {
  // D20 on rung 40 checks (L-05) with one dart; the next rung is 40 + 10 = 50 (L-13). Three misses end the attempt of 3 darts as a failure (L-09, L-11); fail "stay".
  const z = spiele(leiter, { players: 1, from: 40, to: 100, onlyCheckable: 0, darts: 3, plus: 10, fail: 'stay', mode: 'together' }, [dart(20, 2), NEXT, NEXT]);
  assert.deepEqual(sicht(z), {
    thrown: [{ n: 20, m: 2, seat: 0, remaining: 40 }, MISS(50), MISS(50), MISS(50)],
    checkMarks: [0],
    history: [{ target: 50, ok: false, darts: 3 }, { target: 40, ok: true, darts: 1 }],
    streak: 0, bestStreak: 1, attempts: 2, checks: 1,
  });
});
