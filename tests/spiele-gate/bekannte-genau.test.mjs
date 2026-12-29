// A known deviation of S1 is listed with the exact value the page shows, in every step: another value is red, a missing step is red.
import test from 'node:test';
import assert from 'node:assert/strict';
import { s1 } from './s1-beispiele.mjs';
import { bekannteAbweichungen } from './spiele.mjs';

const GAMES = ['121', '61', 'leiter170', 'random'];
const kopie = (x) => JSON.parse(JSON.stringify(x));

// The first entry of the game with a listed step, and that step and field.
function ersteStelle(bekannt) {
  for (const [id, e] of Object.entries(bekannt.s1)) {
    for (const [schritt, felder] of Object.entries(e.schritte)) { const feld = Object.keys(felder)[0]; return { id, schritt, feld }; }
  }
  throw new Error('no known deviation listed');
}

for (const game of GAMES) {
  test(`${game}: every known deviation names its steps and the page value, none is open-ended`, () => {
    const bekannt = bekannteAbweichungen()[game];
    for (const [id, e] of Object.entries(bekannt.s1)) {
      for (const f of [e.finding].flat()) assert.ok(bekannt.findings[f], `${id}: finding ${f} has a text`);
      assert.ok(e.schritte && Object.keys(e.schritte).length > 0, `${id}: steps are listed`);
      assert.equal(e.ab, undefined, `${id}: no open-ended "ab"`);
      for (const [schritt, felder] of Object.entries(e.schritte)) assert.ok(Object.keys(felder).length > 0, `${id} step ${schritt}: fields are listed`);
    }
  });

  test(`${game}: S1 is red when the page shows another value than the listed one, and when a listed difference is gone`, async () => {
    const bekannt = kopie(bekannteAbweichungen()[game]);
    const { id, schritt, feld } = ersteStelle(bekannt);
    const alt = bekannt.s1[id].schritte[schritt][feld];
    bekannt.s1[id].schritte[schritt][feld] = typeof alt === 'number' ? alt + 1 : { anders: true };
    const r = await s1(game, { bekannt: { [game]: bekannt } });
    assert.equal(r.ok, false);
    assert.ok(r.fehler.some((f) => f.id === id && f.schritt === +schritt && f.feld === feld), 'the changed value is a state difference');
    assert.ok(r.probleme.some((p) => p.includes('no longer occur') && p.includes(`${id}@${schritt}.${feld}`)));
  });

  test(`${game}: S1 is red when a step of a known deviation is missing from the list`, async () => {
    const bekannt = kopie(bekannteAbweichungen()[game]);
    const { id, schritt } = ersteStelle(bekannt);
    delete bekannt.s1[id].schritte[schritt];
    if (Object.keys(bekannt.s1[id].schritte).length === 0) delete bekannt.s1[id];
    const r = await s1(game, { bekannt: { [game]: bekannt } });
    assert.equal(r.ok, false);
    assert.ok(r.fehler.some((f) => f.id === id && f.schritt === +schritt));
  });
}
