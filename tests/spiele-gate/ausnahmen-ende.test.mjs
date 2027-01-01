// The end exception endeAufnahmeBleibt hides only the visit that was on display, filled up with misses. Nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { AUSNAHMEN_ENDE, istAlteAufnahme } from './ausnahmen-ende.mjs';
import { ausgenommeneFelder, ersterUnterschied } from './modelle.mjs';
import t20 from './spiel-t20.mjs';

const T20 = { n: 20, m: 3 }, D5 = { n: 5, m: 2 }, FEHL = { n: 0, m: 0 };
const ist = (visit, aufnahmeVorher) => ({ visit, aufnahmeVorher, endeWartet: false, eingabe: 'ok' });

test('the old visit, filled up with misses, is the old visit', () => {
  assert.equal(istAlteAufnahme(ist([D5, FEHL, FEHL], [D5])), true);
  assert.equal(istAlteAufnahme(ist([FEHL, FEHL, FEHL], [])), true);
  assert.equal(istAlteAufnahme(ist([D5, D5, FEHL], [D5, D5])), true);
});

test('foreign darts, a changed dart or more than three darts are not the old visit', () => {
  assert.equal(istAlteAufnahme(ist([T20, T20, T20, T20], [D5])), false);
  assert.equal(istAlteAufnahme(ist([D5, FEHL, FEHL, FEHL], [D5])), false);
  assert.equal(istAlteAufnahme(ist([T20, FEHL, FEHL], [D5])), false);
  assert.equal(istAlteAufnahme(ist([D5, T20, FEHL], [D5])), false);
  assert.equal(istAlteAufnahme(ist([D5], [D5, D5])), false);
});

test('endeAufnahmeBleibt leaves out the visit only for the ended game with an emptied model visit', () => {
  const soll = { over: true, visit: [] };
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeBleibt(soll, ist([D5, FEHL, FEHL], [D5])), ['visit']);
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeBleibt(soll, ist([T20, T20, T20, T20], [D5])), []);
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeBleibt({ over: true, visit: [D5] }, ist([D5, FEHL, FEHL], [D5])), []);
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeBleibt({ over: false, visit: [] }, ist([D5, FEHL, FEHL], [D5])), []);
});

test('endeMitOk leaves out the end only while the page asks, never after OK answered the question', () => {
  assert.deepEqual(AUSNAHMEN_ENDE.endeMitOk({}, { ...ist([], []), endeWartet: true, eingabe: 'wurf' }), ['over', 'ranking', 'winner']);
  assert.deepEqual(AUSNAHMEN_ENDE.endeMitOk({}, { ...ist([], []), endeWartet: true, eingabe: 'bestaetigt' }), []);
  assert.deepEqual(AUSNAHMEN_ENDE.endeMitOk({}, { ...ist([], []), endeWartet: false, eingabe: 'ok' }), []);
});

test('endeAufnahmeSteht leaves out the visit only while the end waits behind a correction that keeps the later darts', () => {
  const soll = { over: true, visit: [D5] };
  const steht = { ...ist([D5, T20], []), endeWartet: true };
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeSteht(soll, steht), ['visit']);
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeSteht({ ...soll, over: false }, steht), [], 'the game goes on in the model');
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeSteht(soll, { ...steht, endeWartet: false }), [], 'the page does not ask');
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeSteht({ over: true }, steht), [], 'the model has no visit');
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeSteht(soll, { ...steht, visit: [D5] }), [], 'nothing behind the winning dart');
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeSteht(soll, { ...steht, visit: [T20, T20] }), [], 'another winning dart');
  assert.deepEqual(AUSNAHMEN_ENDE.endeAufnahmeSteht(soll, { ...steht, visit: [{ n: 5, m: 1 }, T20] }), [], 'another multiplier');
});

// The first difference of a t20 state while all end exceptions are listed.
const ersterMitAusnahmen = (soll, seite) => ersterUnterschied(t20, soll, seite, ausgenommeneFelder(t20, ['endeMitOk', 'endeAufnahmeBleibt', 'visitsDoneFrueh'], soll, seite))?.feld ?? null;
const LAUFEND = { points: [3, 0], fullHits: [0, 0], visitsDone: [0, 0], visit: [D5, D5, D5], turn: 0, over: false, ranking: null, winner: null };

test('visitsDoneFrueh hides only the one visit counted early, a foreign error at the same moment stays', () => {
  assert.equal(ersterMitAusnahmen(LAUFEND, { ...LAUFEND, visitsDone: [1, 0] }), null);
  assert.equal(ersterMitAusnahmen(LAUFEND, { ...LAUFEND, visitsDone: [2, 0] }), 'visitsDone');
  assert.equal(ersterMitAusnahmen(LAUFEND, { ...LAUFEND, visitsDone: [1, 1] }), 'visitsDone');
  assert.equal(ersterMitAusnahmen(LAUFEND, { ...LAUFEND, visitsDone: [0, 1] }), 'visitsDone');
  assert.equal(ersterMitAusnahmen(LAUFEND, { ...LAUFEND, visitsDone: [1, 0], points: [4, 0] }), 'points');
});

test('endeMitOk and endeAufnahmeBleibt: a foreign error at the same moment stays', () => {
  const beendet = { ...LAUFEND, visit: [], over: true, ranking: [0, 1], winner: 0 };
  const fragt = { ...LAUFEND, visit: [D5, D5, D5], endeWartet: true, eingabe: 'wurf' };
  assert.equal(ersterMitAusnahmen({ ...beendet, visit: [D5, D5, D5] }, fragt), null);
  assert.equal(ersterMitAusnahmen({ ...beendet, visit: [D5, D5, D5] }, { ...fragt, points: [4, 0] }), 'points');
  const bleibt = { ...beendet, visit: [D5, FEHL, FEHL], aufnahmeVorher: [D5], endeWartet: false, eingabe: 'ok' };
  assert.equal(ersterMitAusnahmen(beendet, bleibt), null);
  assert.equal(ersterMitAusnahmen(beendet, { ...bleibt, visit: [T20, FEHL, FEHL] }), 'visit');
  assert.equal(ersterMitAusnahmen(beendet, { ...bleibt, winner: 1 }), 'winner');
});
