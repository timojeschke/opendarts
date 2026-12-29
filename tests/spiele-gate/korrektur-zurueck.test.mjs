// UNDO inside the correction mode takes back exactly the last correction. A visit is judged once: a correction that was taken back
// must not be judged again at OK (the visit was counted twice), and after OK the second of two corrections can be taken back alone.
import test from 'node:test';
import assert from 'node:assert/strict';
import { neuesSpiel as t20 } from './seite-t20.mjs';
import { neuesSpiel as halveit } from './seite-halveit.mjs';
import { neuesSpiel as hundert } from './seite-100darts.mjs';

const MISS = { n: 0, m: 0 }, T20 = { n: 20, m: 3 }, S5 = { n: 5, m: 1 };
const SPIELE = [
  ['t20', () => t20({ players: 2, visits: 5 }, () => 0.5)],
  ['halveit', () => halveit({ players: 2 }, () => 0.5)],
  ['100darts', () => hundert({ players: 2, darts: 10 }, () => 0.5)],
];
// The state without the notes about the last input (eingabe, aufnahmeVorher).
const stand = (s) => { const { eingabe, aufnahmeVorher, ...z } = s.zustand(); return JSON.stringify({ z, st: s.statistik() }); };
const dreiDarts = (s) => { s.wurf(S5); s.wurf(MISS); s.wurf(MISS); return s; };

for (const [name, neu] of SPIELE) {
  test(`${name}: correction, UNDO, OK counts the visit once (like OK without the correction)`, () => {
    const kontrolle = dreiDarts(neu()); kontrolle.weiter();
    const s = dreiDarts(neu());
    s.korrigiereOffen(2, T20);
    s.zurueck();
    assert.equal(s.korrOffen(), false, 'UNDO of the only correction closes the correction mode');
    s.weiter();
    assert.equal(stand(s), stand(kontrolle));
  });

  test(`${name}: two corrections, one OK, UNDO takes back only the second one, OK judges the visit once`, () => {
    const kontrolle = dreiDarts(neu()); kontrolle.korrigiereOffen(2, T20); kontrolle.korrOk(); kontrolle.weiter();
    const s = dreiDarts(neu());
    s.korrigiereOffen(2, T20); s.korrigiereOffen(2, MISS); s.korrOk();
    s.zurueck();
    assert.equal(s.korrOffen(), true, 'the first correction is open again');
    s.korrOk(); s.weiter();
    assert.equal(stand(s), stand(kontrolle));
  });

  test(`${name}: UNDO with two open corrections takes back one and leaves the mode open`, () => {
    const s = dreiDarts(neu());
    s.korrigiereOffen(2, T20); s.korrigiereOffen(1, T20);
    s.zurueck();
    assert.equal(s.korrOffen(), true);
    s.korrOk();
    const kontrolle = dreiDarts(neu()); kontrolle.korrigiereOffen(2, T20); kontrolle.korrOk();
    assert.equal(stand(s), stand(kontrolle));
  });
}
