// The rungs of the leiter170 ladder (sheet L-02, L-03, L-13, L-14): with "only checkable" a bogey at the top or at the bottom is never a rung.
// A ladder without a bogey at its edges behaves exactly as before the edge rule, shown against a copy of the old functions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const ENDE = '\n;globalThis.__T={ get EINST(){return EINST}, istBogey, naechsteSprosse, zurueckSprosse, startSprosse, obersteSprosse };';
const seite = ladeSeite({ datei: 'leiter170.html', pfad: '/leiter170', ende: ENDE, elemente: { stat: element({ hidden: true }) } });
const T = seite.T;
const BOGEYS = [159, 162, 163, 165, 166, 168, 169];
const PLUS = [1, 5, 10];
const FAIL = ['stay', 'minus', 'start'];

// The functions as they were before the edge rule.
const alt = {
  naechste(z, plus, ende, skip) { let n = Math.min(ende, z + plus); while (skip && T.istBogey(n) && n < ende) n++; if (skip && T.istBogey(n)) { n = z; while (n < ende && (n === z || T.istBogey(n))) n++; } return Math.min(ende, n); },
  zurueck(z, art, start, skip) { if (art === 'start') { let n = start; while (skip && T.istBogey(n)) n++; return n; } if (art === 'minus') { let n = Math.max(start, z - 1); while (skip && T.istBogey(n) && n > start) n--; return n; } return z; },
  start(e) { let n = +e.von; while (+e.nurCheck && T.istBogey(n) && n < +e.bis) n++; return n; },
};

function stelle(von, bis, nurCheck) { Object.assign(T.EINST, { von, bis, nurCheck }); }
// Every rung of the ladder from the first to the last one.
function sprossen(von, bis, nurCheck) {
  stelle(von, bis, nurCheck);
  const a = [];
  for (let z = T.startSprosse(); z <= T.obersteSprosse(); z++) if (!nurCheck || !T.istBogey(z)) a.push(z);
  return a;
}
const randOk = (n) => !BOGEYS.includes(n);

test('a ladder without a bogey at its edges: the moves are the same as before the edge rule', () => {
  const rand = [2, 3, 40, 61, 100, 150, 157, 158, 160, 161, 164, 167, 170].filter(randOk);
  let gezaehlt = 0;
  for (const von of rand) for (const bis of rand.filter((b) => b >= von)) for (const nurCheck of [0, 1]) {
    stelle(von, bis, nurCheck);
    assert.equal(T.startSprosse(), alt.start(T.EINST));
    assert.equal(T.obersteSprosse(), bis);
    for (const z of sprossen(von, bis, nurCheck)) for (const plus of PLUS) for (const art of FAIL) {
      assert.equal(T.naechsteSprosse(z, plus, T.obersteSprosse(), !!nurCheck), alt.naechste(z, plus, bis, !!nurCheck), `up from ${z}, plus ${plus}, ${von}-${bis}`);
      assert.equal(T.zurueckSprosse(z, art, T.startSprosse(), !!nurCheck), alt.zurueck(z, art, von, !!nurCheck), `${art} from ${z}, ${von}-${bis}`);
      gezaehlt++;
    }
  }
  assert.ok(gezaehlt > 1000, 'the comparison is not empty');
});

test('a bogey at the top is not a rung: the last rung is the largest number up to the top that is no bogey', () => {
  stelle(150, 169, 1);
  assert.equal(T.obersteSprosse(), 167);
  stelle(160, 162, 1);
  assert.equal(T.obersteSprosse(), 161);
  stelle(158, 169, 0);
  assert.equal(T.obersteSprosse(), 169, 'with the option off every number is a rung');
});

test('a bogey at the top: no move ends on a bogey, and the last rung is reached', () => {
  stelle(158, 169, 1);
  const top = T.obersteSprosse();
  for (const z of sprossen(158, 169, 1)) for (const plus of PLUS) {
    const n = T.naechsteSprosse(z, plus, top, true);
    assert.ok(n <= top && !T.istBogey(n), `from ${z} plus ${plus} gives ${n}`);
  }
  assert.equal(T.naechsteSprosse(158, 10, top, true), 167);
  assert.equal(T.naechsteSprosse(167, 1, top, true), 167, 'the last rung stays the last rung');
});

test('a bogey at the bottom is not a rung: a failure never goes below the first rung', () => {
  stelle(162, 170, 1);
  const unten = T.startSprosse();
  assert.equal(unten, 164);
  assert.equal(T.zurueckSprosse(164, 'minus', unten, true), 164);
  assert.equal(T.zurueckSprosse(167, 'minus', unten, true), 164, 'from 167 minus steps over the bogeys 166 and 165 to 164');
  assert.equal(T.zurueckSprosse(167, 'start', unten, true), 164);
  stelle(159, 166, 1);
  assert.equal(T.startSprosse(), 160);
  assert.equal(T.zurueckSprosse(160, 'minus', T.startSprosse(), true), 160);
});
