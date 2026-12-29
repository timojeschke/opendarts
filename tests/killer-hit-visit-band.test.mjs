// Killer: a hit with the third dart has a band of its own. The band that asks for OK follows it, because the visit
// stays open until then. The real page script runs with a clock in milliseconds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const single = (n) => ({ n, m: 1, x: 10, y: -90 });
const VISIT = /TIPPEN ODER ENTER/;
const HIT = /Treffer\./;
const HIT_MS = 1500, KILLER_MS = 1700;   // fixed numbers: how long the two bands are on screen

function clock() {
  let now = 0, id = 0;
  const due = new Map();
  return {
    window: { setTimeout: (f, ms) => { due.set(++id, { f, at: now + (ms || 0) }); return id; }, clearTimeout: (i) => { due.delete(i); } },
    wait(ms) {
      const until = now + ms;
      for (;;) {
        const next = [...due].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at || a[0] - b[0])[0];
        if (!next) break;
        due.delete(next[0]);
        now = next[1].at;
        next[1].f();
      }
      now = until;
    },
  };
}
function killer() {
  const c = clock();
  const g = load('killer', { window: c.window });
  g.T.runde.forEach((p) => { p.killer = true; });
  return { ...g, wait: c.wait };
}
// two misses and a hit on the number of the other player
function hitVisit(g) {
  const other = g.T.runde[(g.T.dran + 1) % g.T.runde.length];
  g.T.dart(single(1));
  g.T.dart(single(1));
  g.T.dart(single(other.zahl));
  assert.match(g.markup(), HIT, 'the hit band');
}
const visitShown = (g) => g.shown() && VISIT.test(g.markup());
const openStatistics = (g) => g.T.statistikZeigen();
const closeStatistics = (g) => g.s.elemente.stWeiter.onclick();

test('killer: the visit band follows the hit band of the third dart', opt, () => {
  const g = killer();
  hitVisit(g);
  const calls = g.T.said.length;
  g.wait(HIT_MS - 1);
  assert.match(g.markup(), HIT, 'the hit band has its full time');
  assert.equal(visitShown(g), false);
  g.wait(1);
  assert.equal(visitShown(g), true);
  assert.match(g.markup(), /1 TREFFER/);
  assert.equal(g.T.said.length, calls, 'no second call');
  g.wait(60000);
  assert.equal(visitShown(g), true, 'it stays until OK');
});

test('killer: the visit band also follows the band of a new killer', opt, () => {
  const g = killer();
  const player = g.T.runde[g.T.dran];
  player.killer = false;
  player.treffer = g.T.EINST.leben - 1;
  g.T.dart(single(1));
  g.T.dart(single(1));
  g.T.dart(single(player.zahl));
  assert.match(g.markup(), /Killer\./);
  g.wait(KILLER_MS - 1);
  assert.equal(visitShown(g), false);
  g.wait(1);
  assert.equal(visitShown(g), true);
});

test('killer: a corrected hit on the third dart is followed by the visit band', opt, () => {
  const g = killer();
  const other = g.T.runde[(g.T.dran + 1) % g.T.runde.length];
  for (let i = 0; i < 3; i++) g.T.dart(single(1));
  g.T.korrigieren(2, single(other.zahl));
  g.s.elemente.btnNext.onclick();
  assert.match(g.markup(), HIT);
  g.wait(HIT_MS);
  assert.equal(visitShown(g), true);
});

test('killer: OK during the hit band leaves no visit band behind', opt, () => {
  const g = killer();
  hitVisit(g);
  g.s.elemente.btnNext.onclick();
  g.wait(HIT_MS);
  assert.equal(visitShown(g), false);
});

test('killer: a window during the hit band brings the visit band back once', opt, () => {
  const g = killer();
  hitVisit(g);
  openStatistics(g);
  closeStatistics(g);
  assert.equal(visitShown(g), true);
  g.s.elemente.ergBand.innerHTML = 'unchanged';
  g.wait(HIT_MS);
  assert.equal(g.markup(), 'unchanged', 'not drawn a second time');
});

test('killer: the visit band does not come up behind an open window', opt, () => {
  const g = killer();
  hitVisit(g);
  openStatistics(g);
  g.wait(HIT_MS);
  assert.equal(visitShown(g), false);
  closeStatistics(g);
  assert.equal(visitShown(g), true);
});

test('killer: a correction opened during the hit band is not covered by the visit band', opt, () => {
  const g = killer();
  hitVisit(g);
  g.T.korrigieren(0, single(5));
  g.wait(HIT_MS);
  assert.equal(g.T.korrOffen, true);
  assert.equal(visitShown(g), false);
});

test('killer: the corrected hit of a bot keeps the pause band', opt, () => {
  const g = killer();
  g.T.runde[g.T.dran].bot = true;
  const other = g.T.runde[(g.T.dran + 1) % g.T.runde.length];
  for (let i = 0; i < 3; i++) g.T.dart(single(1), true);
  g.T.korrigieren(2, single(other.zahl));
  g.s.elemente.btnNext.onclick();
  g.wait(HIT_MS);
  assert.match(g.markup(), /BOT PAUSIERT/);
});

test('killer: the hit band of the next visit keeps its full time', opt, () => {
  const g = killer();
  hitVisit(g);
  g.wait(1000);
  g.s.elemente.btnNext.onclick();
  hitVisit(g);
  g.wait(HIT_MS - 1);
  assert.match(g.markup(), HIT, 'the timer of the visit before does not cut it short');
  g.wait(1);
  assert.equal(visitShown(g), true);
});
