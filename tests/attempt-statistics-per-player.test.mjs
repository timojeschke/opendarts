// The statistics of 121, 61, leiter170 and random name the player of every visit ("liste") and of every attempt (the history, "wer"), and the
// ranking of random shows the check rate of every player. The gate compares neither (tests/spiele-gate/README.md), so two players play here.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { rng } from './spiele-gate/zufall.mjs';
import * as a121 from './spiele-gate/seite-121.mjs';
import * as a61 from './spiele-gate/seite-61.mjs';
import * as leiter from './spiele-gate/seite-leiter170.mjs';
import * as zufall from './spiele-gate/seite-random.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const MISS = { n: 0, m: 0 }, D20 = { n: 20, m: 2 };
const REST = 40;   // D20 checks it

const RUNDE = { mode: 'together', players: 2, from: 40, to: 40, onlyCheckable: 0 };
const SPIELE = {
  121: { adapter: a121, cfg: { players: 2 } },
  61: { adapter: a61, cfg: { players: 2, darts: 9 } },
  leiter170: { adapter: leiter, cfg: { ...RUNDE, to: 170, darts: 12, plus: 1, fail: 'stay' } },
  random: { adapter: zufall, cfg: { ...RUNDE, darts: 30, rounds: 5 } },
};

function starte({ adapter, cfg }) {
  const s = adapter.neuesSpiel(cfg, rng(1));
  const T = s.seite.T;
  const fehlwurf = () => { s.wurf(MISS); s.weiter(); };   // one visit: a miss, OK fills it up
  // The next player checks; the first OK answers the question, the second one (where the page waits for it) goes on.
  const check = () => { T.spiel().rest = T.spiel().startRest = REST; s.wurf(D20); s.weiter(); if (T.gesperrt) s.weiter(); };
  return { s, T, fehlwurf, check };
}

for (const [seite, spiel] of Object.entries(SPIELE)) {
  test(`${seite}: the list of visits and the history name the player who threw`, opt, () => {
    const { T, fehlwurf, check } = starte(spiel);
    fehlwurf(); fehlwurf();
    assert.deepEqual(Array.from(T.spiel().liste, (a) => a.wer), ['P1', 'P2']);
    check();
    const erster = T.runde[T.dranIdx].name;
    check();
    assert.equal(T.sitzung().checks, 2, 'two booked checks');
    assert.deepEqual(Array.from(T.sitzung().verlauf, (v) => v.wer), [erster, 'P1'], 'newest first');
    assert.equal(erster, 'P2', 'the two attempts belong to different players');
  });
}

test('random against: the ranking shows the check rate of every player, lost and won numbers counted', opt, () => {
  const { s, T, fehlwurf, check } = starte({ adapter: zufall, cfg: { ...RUNDE, mode: 'against', darts: 30, rounds: 5 } });
  fehlwurf(); check();   // round 1: player 1 misses, player 2 checks and player 1 has lost the number
  fehlwurf(); check();   // round 2 starts with player 2: player 2 misses, player 1 checks
  assert.equal(T.sitzung().checks, 2, 'two booked checks');
  vm.runInContext('statTabZeigen("")', s.seite.fenster);
  const zeilen = [...s.seite.elemente.stRang.innerHTML.matchAll(/<b data-t-aus>(P\d)<\/b>.*?<span>(\d+) %<\/span>/g)];
  assert.deepEqual(Object.fromEntries(zeilen.map((z) => [z[1], z[2]])), { P1: '50', P2: '50' });
});
