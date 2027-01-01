// The camera is told the darts that really stuck, also when the visit is cut afterwards (a finish, a seat that put itself out),
// and killerNach counts the darts up to and including the dart that made the killer.
// The real page code runs in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { start, nm, wirf, A, B, C } from './spielseiten-korrektur-hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const MISS = { n: 0, m: 0, x: 0, y: 0 };
const nachTick = () => new Promise((fertig) => setImmediate(fertig));
const timerLaufen = (s) => s.timer.filter((x) => !x.aus).forEach((x) => x.f());

function mitKamera(s) {
  const gemeldet = [];
  s.fenster.TD = { ende: (sitz, darts) => gemeldet.push(nm(darts)), sieg() {} };
  return gemeldet;
}

test('atc: the camera gets all three darts of the visit that won the game, not only those that counted', opt, async () => {
  const { s, T } = start('atc');
  const letzte = T.GS.folge.length - 1;
  T.runde[0].s.pos = letzte;
  const gemeldet = mitKamera(s);
  wirf(T, A, B, C);
  const ziel = { n: T.GS.folge[letzte], m: 1, x: 0, y: 0 };
  T.korrigieren(0, { ...ziel });
  s.klick('btnNext');   // OK of the correction
  assert.equal(T.sieger, null, 'the winning dart asks');
  s.klick('btnNext');   // OK
  assert.ok(T.sieger, 'the corrected first dart wins');
  assert.equal(T.G.aufnahme.length, 1, 'the page keeps only the dart that counted');
  await nachTick();
  assert.deepEqual(gemeldet, [nm([ziel, B, C])]);
});

test('killer: the camera gets all three darts of the visit that won the game', opt, async () => {
  const { s, T } = start('killer', { bots: 1 });
  const [p, aus, q] = T.runde;
  Object.assign(p, { zahl: 17, killer: true, leben: 3, treffer: 3 });
  Object.assign(aus, { raus: true, leben: 0 });
  Object.assign(q, { zahl: 3, leben: 1 });
  const gemeldet = mitKamera(s);
  wirf(T, MISS, MISS, MISS);
  const ziel = { n: 3, m: 1, x: 0, y: 0 };
  T.korrigieren(0, { ...ziel });
  s.klick('btnNext');   // OK of the correction
  assert.equal(T.sieger, null, 'the winning dart asks');
  s.klick('btnNext');   // OK
  assert.equal(T.sieger, p, 'the corrected first dart wins');
  assert.equal(T.G.aufnahme.length, 1);
  await nachTick();
  assert.deepEqual(gemeldet, [nm([ziel, MISS, MISS])]);
});

test('killer: the camera gets all three darts of a visit that put the thrower out', opt, () => {
  const { s, T } = start('killer', { bots: 2 });
  const p = T.runde[0];
  Object.assign(p, { zahl: 17, killer: true, leben: 1, treffer: 3 });
  T.runde[1].zahl = 3; T.runde[2].zahl = 4;
  const gemeldet = mitKamera(s);
  wirf(T, MISS, MISS, MISS);
  const aus = { n: 17, m: 1, x: 0, y: 0 };
  T.korrigieren(0, { ...aus });
  s.klick('btnNext');
  assert.equal(p.raus, true);
  timerLaufen(s);
  assert.equal(T.dranIdx, 1, 'the visit is closed');
  assert.deepEqual(gemeldet, [nm([aus, MISS, MISS])]);
});

// killerNach: the number of darts of the seat up to and including the dart that made it a killer
const KILLER = (treffer) => {
  const x = start('killer', { bots: 1 });
  Object.assign(x.T.runde[0], { zahl: 17, killer: false, treffer, leben: 3 });
  x.T.runde[1].zahl = 3;
  return x;
};
const EIGENE = { n: 17, m: 1, x: 0, y: 0 };

test('killer: killerNach is the number of the dart that made the killer (first, second and third dart)', opt, () => {
  for (const [davor, erwartet] of [[0, 1], [1, 2], [2, 3]]) {
    const { T } = KILLER(2);
    wirf(T, ...Array.from({ length: davor }, () => MISS), EIGENE);
    assert.equal(T.runde[0].killer, true);
    assert.equal(T.runde[0].st.killerNach, erwartet, `${davor} darts before the killer dart`);
  }
});

test('killer: killerNach counts the darts of earlier visits and stays right after a correction', opt, () => {
  const { s, T } = KILLER(2);
  wirf(T, MISS, MISS, MISS);
  s.klick('btnNext');
  T.dranIdx = 0;   // the other seat has thrown nothing; the seat is up again
  wirf(T, MISS, EIGENE);
  assert.equal(T.runde[0].st.killerNach, 5, 'three darts of the first visit and two of the second');
  T.korrigieren(0, { ...B });
  s.klick('btnNext');
  assert.equal(T.runde[0].st.killerNach, 5, 'a correction before the killer dart does not count a dart twice');
  T.korrigieren(0, { ...MISS });
  s.klick('btnNext');
  assert.equal(T.runde[0].st.killerNach, 5);
});
