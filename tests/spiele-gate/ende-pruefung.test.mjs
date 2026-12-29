// The end checks of the gate core: band name and number of end routines.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bandUnterschied, spielEndeUnterschied, endeUnterschied } from './ende-pruefung.mjs';

const def = { bandSoll: (z) => z.ranking[0] };

test('band: the first place of the model is the name in the band', () => {
  assert.equal(bandUnterschied(def, { band: () => 1 }, { ranking: [1, 0] }), null);
  assert.deepEqual(bandUnterschied(def, { band: () => 0 }, { ranking: [1, 0] }), { feld: 'band', a: 0, b: 1 });
});

test('band: a game with end actions needs bandSoll and sicht.band, else the check is red', () => {
  assert.equal(bandUnterschied({ endeAktionen: true }, { band: () => 0 }, {}).feld, 'bandSoll');
  assert.equal(bandUnterschied({ endeAktionen: true, bandSoll: () => 0 }, {}, {}).feld, 'band');
  assert.equal(bandUnterschied({ endeAktionen: true, bandSoll: () => 0 }, { band: () => 0 }, {}), null);
});

test('band: nothing is compared while the page shows no end band or a side does not supply it', () => {
  assert.equal(bandUnterschied(def, { band: () => undefined }, { ranking: [1, 0] }), null);
  assert.equal(bandUnterschied({}, { band: () => 0 }, { ranking: [1, 0] }), null);
  assert.equal(bandUnterschied(def, {}, { ranking: [1, 0] }), null);
});

test('spielEnde: exactly once at the end, never before', () => {
  assert.equal(spielEndeUnterschied({ spielEndeAnzahl: () => 1 }, { over: true }), null);
  assert.equal(spielEndeUnterschied({ spielEndeAnzahl: () => 0 }, { over: false }), null);
  assert.deepEqual(spielEndeUnterschied({ spielEndeAnzahl: () => 2 }, { over: true }), { feld: 'spielEnde', a: 2, b: 1 });
  assert.deepEqual(spielEndeUnterschied({ spielEndeAnzahl: () => 0 }, { over: true }), { feld: 'spielEnde', a: 0, b: 1 });
  assert.deepEqual(spielEndeUnterschied({ spielEndeAnzahl: () => 1 }, { over: false }), { feld: 'spielEnde', a: 1, b: 0 });
});

test('a page without the counter is not compared; the band check comes first', () => {
  assert.equal(spielEndeUnterschied({}, { over: true }), null);
  assert.equal(endeUnterschied(def, { band: () => 0, spielEndeAnzahl: () => 5 }, { over: true }, { ranking: [1, 0] }).feld, 'band');
});
