// The end band check of the ladder and random games: what the sheet says the band names.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bandUnterschied } from './ende-pruefung.mjs';
import leiter from './spiel-leiter170.mjs';
import zufall from './spiel-random.mjs';

for (const [name, def] of [['leiter170', leiter], ['random', zufall]]) {
  test(`${name}: the end band is required and names the first place only when seats play against each other`, () => {
    assert.equal(def.endeAktionen, true);
    assert.equal(typeof def.bandSoll, 'function');
    assert.equal(def.bandSoll({ ranking: [1, 0] }), 1);
    assert.equal(def.bandSoll({ ranking: [0] }), null, 'one seat: the band names nobody');
    assert.equal(def.bandSoll({ ranking: null }), null, 'together: the band names nobody');
  });

  test(`${name}: the last place named as the winner is a difference`, () => {
    const zustand = { ranking: [1, 0] };
    assert.equal(bandUnterschied(def, { band: () => 1 }, zustand), null);
    assert.deepEqual(bandUnterschied(def, { band: () => 0 }, zustand), { feld: 'band', a: 0, b: 1 });
  });
}
