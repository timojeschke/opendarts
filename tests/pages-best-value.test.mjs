// The best value of a game belongs to the player as soon as the end is confirmed. The end screen follows later and a
// new game may drop it. The real page scripts run with a hand-driven clock (tests/pages-lauf.mjs).
import test from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
// what the page keeps and shows when the last target of a round is hit
const PAGES = {
  bobs27: { key: 'high', darts: 3, best: 177, band: /NEUER HIGHSCORE/ },
  doppelrunde: { key: 'bestQ', darts: 1, best: 100, band: /100\s%/ },
};
const double = (n) => ({ n, m: 2 });

// plays the last target of a round; the last dart leaves the band that asks for OK
function lastDartThrown(page, { bot = false } = {}) {
  const g = load(page);
  const player = g.T.runde[g.T.dran];
  if (bot) { player.bot = true; vm.runInContext('botWirft=true', g.s.fenster); }   // as while the bot itself throws
  g.T.SP[0].pos = g.T.FOLGE.length - 1;
  const target = g.T.FOLGE[g.T.SP[0].pos];
  for (let i = 0; i < PAGES[page].darts; i++) g.T.dart(double(target));
  assert.equal(g.T.SP[0].fertig, true, 'the round is over');
  return { ...g, player };
}
const stored = (g) => JSON.parse(g.s.fenster.localStorage.getItem(vm.runInContext('KEY', g.s.fenster))).profile[0];

for (const [page, { key, best, band }] of Object.entries(PAGES)) {
  test(`${page}: the best value is kept with OK, before the end screen`, opt, () => {
    const g = lastDartThrown(page);
    assert.equal(g.player[key] || 0, 0, 'not kept while the end can still be corrected');
    g.s.elemente.btnNext.onclick();
    assert.equal(g.player[key], best);
    assert.equal(stored(g)[key], best, 'written to the profiles');
  });

  test(`${page}: a new game before the end screen keeps the best value`, opt, () => {
    const g = lastDartThrown(page);
    g.s.elemente.btnNext.onclick();
    g.T.statistikZeigen();
    g.s.elemente.stNeu.onclick();
    g.s.elemente.sLos.onclick();
    g.settle();
    assert.equal(g.player[key], best);
    assert.equal(stored(g)[key], best);
  });

  test(`${page}: the end screen still reports the new best value, without counting it twice`, opt, () => {
    const g = lastDartThrown(page);
    g.s.elemente.btnNext.onclick();
    g.fire();
    assert.match(g.markup(), band);
    assert.equal(g.player[key], best);
  });

  test(`${page}: a bot gets no best value`, opt, () => {
    const g = lastDartThrown(page, { bot: true });
    g.settle();
    assert.equal(g.player[key] || 0, 0);
  });
}
