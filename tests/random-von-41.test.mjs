// A "from" of 41 that the player chose and saved must survive a reload; only a state saved before the old default moved to 61 is converted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rng, seededGlobals } from './spiele-gate/zufall.mjs';
import { ENDE_GRUND, ladeVersuchsseite } from './spiele-gate/seite-versuch.mjs';

function seiteNachLaden(gespeichert) {
  const seite = ladeVersuchsseite({
    datei: 'random.html', pfad: '/random', ablage: 'tjrandom.v1', spieler: 1, ende: ENDE_GRUND, fenster: seededGlobals(rng(1)),
    speicher: { 'tjrandom.einst': JSON.stringify(gespeichert) },
  });
  return seite.T.EINST;
}
const vonNachLaden = (gespeichert) => seiteNachLaden(gespeichert).von;
const REST = { bis: 170, nurCheck: 1, darts: 30, runden: 10, modus: 'gegen', modusV: 3 };

test('a from of 41 saved by the current page stays 41 after the reload', () => {
  assert.equal(vonNachLaden({ v: 3, von: 41, ...REST }), 41);
});

test('a from of 41 saved before the default moved to 61 becomes 61', () => {
  assert.equal(vonNachLaden({ von: 41, bis: 170, nurCheck: 1, runden: 10 }), 61);
});

// The version of the saved state decides which settings are taken over: darts from v 2, mode from v 3.
test('a state saved by version 1 keeps the default darts and mode', () => {
  const e = seiteNachLaden({ v: 1, von: 70, bis: 150, nurCheck: 0, darts: 9, runden: 5, modus: 'zusammen', modusV: 3 });
  assert.deepEqual([e.von, e.bis, e.nurCheck, e.runden], [70, 150, 0, 5]);
  assert.deepEqual([e.darts, e.modus], [30, 'gegen']);
});

test('a state saved by version 2 takes the darts but not the mode', () => {
  const e = seiteNachLaden({ v: 2, von: 70, bis: 150, nurCheck: 1, darts: 9, runden: 5, modus: 'zusammen', modusV: 3 });
  assert.deepEqual([e.darts, e.modus], [9, 'gegen']);
});

// Values that cannot be right are brought back into the allowed range.
const KAPUTT = [
  ['a from that is no number', { v: 3, von: 'x', ...REST }, 61],
  ['a from of 0', { v: 3, von: 0, ...REST }, 61],
  ['a from of 1', { v: 3, von: 1, ...REST }, 2],
  ['a from of 500', { v: 3, von: 500, ...REST }, 170],
];
for (const [name, gespeichert, erwartet] of KAPUTT) {
  test(`${name} becomes ${erwartet}`, () => {
    assert.equal(vonNachLaden(gespeichert), erwartet);
  });
}

test('a "to" below "from" is raised to "from"', () => {
  const e = seiteNachLaden({ v: 3, von: 100, bis: 50, nurCheck: 1, darts: 30, runden: 10, modus: 'gegen', modusV: 3 });
  assert.deepEqual([e.von, e.bis], [100, 100]);
});
