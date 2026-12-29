// The two longest counter-checks of S8, in a file of their own: node runs test files side by side, so gate.test.mjs and these share the time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { s8 } from './s8-fehler.mjs';
import { FEHLER_X01 } from './fehler-x01.mjs';
import { FEHLER_CRICKET } from './fehler-cricket.mjs';

// Each fix of a rule deviation must stay visible: the old code put back as a planted error turns the gate red, at the size S8 plays.
test('S8: the planted errors that put back the five fixes are found (x01: set starter, UNDO after a correction, X-16; cricket: C-11, C-16)', async () => {
  const ids = { x01: ['x01-satz-anwurf', 'x01-undo-nach-korrektur', 'x01-modell-legs-nach-matchsieg'], cricket: ['cricket-sieg-nicht-werfer', 'cricket-korrektur-spaetere-darts'] };
  const liste = { x01: FEHLER_X01, cricket: FEHLER_CRICKET };
  for (const [game, namen] of Object.entries(ids)) {
    const gewaehlt = namen.map((id) => liste[game].find((f) => f.id === id));
    assert.ok(gewaehlt.every(Boolean), `${game}: a planted error is missing`);
    const r = await s8(game, { partien: 40, seed: 424242, jobs: 2, liste: gewaehlt });
    assert.deepEqual(r.ergebnisse.map((e) => e.gefunden), namen.map(() => true), `${game}: ${r.probleme.join('; ')}`);
  }
});

// The error needs BACK after two corrections of a finishing visit (the second snapshot holds no open question); S1 has no open corrections for x01, so the steered S2 games must find it at any seed.
test('S8: BACK after two corrections of a finishing visit is found by S2 at other seeds', async () => {
  const fehler = FEHLER_X01.find((f) => f.id === 'x01-undo-nach-korrektur');
  for (const seed of [31337, 2]) {
    const r = await s8('x01', { partien: 40, seed, jobs: 2, liste: [fehler] });
    assert.ok(r.ergebnisse[0].gefunden, `seed ${seed}: ${JSON.stringify(r.ergebnisse[0])}`);
  }
});
