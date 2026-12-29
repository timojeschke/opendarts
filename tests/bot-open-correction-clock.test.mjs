// The pages whose bots throw on a clock tick: while a correction of the bot visit is open, the bot waits. Only OK
// ends the correction, and what it decides is decided then. A tap on the pause band works like OK.
// The real page scripts run with a hand-driven clock (tests/pages-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
// a field far off the board; `y` tells the corrections apart
const off = (y = 0) => ({ n: 0, m: 0, x: 500, y: 500 + y });

// Per game: a state in which the correction of the first bot dart decides the visit, and what OK leads to.
const ladder = {
  prepare: (g) => { Object.assign(g.T.spiel, { startRest: 40, rest: 40 }); },
  decide: () => ({ n: 20, m: 2 }),
  decided: (g) => {
    assert.equal(g.T.spiel.offen.art, 'check');
    assert.match(g.markup(), /id="fOk"/, 'the question lies over the pause band');
    g.s.elemente.erg.onclick({ target: { closest: () => ({ id: 'fOk' }) } });
    assert.ok(!g.T.spiel.offen, 'its OK answers it');
  },
};
const lane = (dartsLeft) => ({
  prepare: (g) => {
    const own = g.T.SP[0];
    Object.assign(own, { pos: g.T.FOLGE.length - dartsLeft, score: 500 });
    g.T.G.basis = JSON.stringify(own);
  },
  decide: (g) => ({ n: g.T.FOLGE[g.T.FOLGE.length - dartsLeft], m: 2 }),
  decided: (g) => { assert.equal(g.T.vorbei, true, 'the game is over'); },
});
const GAMES = { bobs27: lane(1), doppelrunde: lane(3), leiter170: ladder, random: ladder };

function game(page) {
  let now = 1e6;
  const ticks = [];
  class Clock extends Date { static now() { return now; } }
  // every bot dart flies far off the board
  const wild = Object.assign(Object.create(Math), { random: () => 1e-9 });
  const g = load(page, { window: { Math: wild, Date: Clock, setInterval: (f) => ticks.push(f) } });
  // one step of time: longer than any bot pause
  const step = (n = 1) => { for (let i = 0; i < n; i++) { now += 20000; ticks.forEach((f) => f()); g.fire(); } };
  return { ...g, step, visit: () => (g.T.spiel ?? g.T.G).aufnahme };
}
// The bot is on turn and has thrown its three darts. The next tick ends its visit.
function botVisit(page) {
  const g = game(page);
  Object.assign(g.T.runde[g.T.dran], { bot: true, stufe: 20 });
  for (let i = 0; i < 8 && g.visit().length < 3; i++) g.step();
  assert.equal(g.visit().length, 3, 'the bot has thrown');
  return g;
}
function assertWaits(g) {
  const darts = g.visit().length;   // a finishing correction drops the darts after it
  g.step(6);
  assert.equal(g.T.korrOffen, true, 'the correction stays open');
  assert.equal(g.visit().length, darts, 'no dart, no end of the visit');
  assert.equal(g.T.vorbei, false, 'nothing is decided before OK');
}
// the bot goes on: after the pause band (tapped by `goOn`) it finishes its visit
function assertGoesOn(g, goOn = () => g.s.elemente.btnNext.onclick()) {
  assert.equal(g.T.korrOffen, false);
  assert.match(g.markup(), /BOT PAUSIERT/);
  const before = g.visit().slice();
  goOn();
  g.step();
  assert.notDeepEqual(g.visit(), before, 'the bot goes on after OK');
}
const tapBand = (g) => g.s.elemente.erg.onclick({ target: { closest: () => null } });

for (const page of Object.keys(GAMES)) {
  test(`${page}: the bot waits for OK when a correction is open after its visit`, opt, () => {
    const g = botVisit(page);
    g.T.korrigieren(0, off(1));
    assertWaits(g);
    g.s.elemente.btnNext.onclick();
    assertGoesOn(g);
  });

  for (const [name, key] of [['Enter', 'Enter'], ['the space bar', ' ']]) {
    test(`${page}: ${name} confirms an open correction of the bot visit`, opt, () => {
      const g = botVisit(page);
      g.T.korrigieren(0, off(1));
      g.s.taste(key);
      assertGoesOn(g, () => g.s.taste(key));
    });
  }

  test(`${page}: a deciding correction is decided after OK`, opt, () => {
    const g = botVisit(page, 0);
    GAMES[page].prepare(g);
    for (let i = 0; i < 8 && g.visit().length < 3; i++) g.step();
    g.T.korrigieren(0, GAMES[page].decide(g));
    assertWaits(g);
    g.s.elemente.btnNext.onclick();
    GAMES[page].decided(g);
  });

  test(`${page}: a tap on the pause band over an open correction works like OK`, opt, () => {
    const g = botVisit(page);
    g.T.korrigieren(0, off(1));
    g.T.korrigieren(1, off(2));
    g.s.elemente.btnUndo.onclick();   // takes the last correction back: the pause band comes over the open one
    assert.equal(g.T.korrOffen, true);
    assert.match(g.markup(), /BOT PAUSIERT/);
    tapBand(g);
    assertGoesOn(g, () => tapBand(g));
  });

  test(`${page}: statistics and setup over an open correction leave the bot waiting`, opt, () => {
    const g = botVisit(page);
    g.T.korrigieren(0, off(1));
    g.T.statistikZeigen();
    g.step(3);
    g.s.elemente.stWeiter.onclick();
    assertWaits(g);
    g.s.elemente.stNeu.onclick();
    g.step(3);
    g.s.elemente.setupZu.onclick();
    assertWaits(g);
    g.s.elemente.btnNext.onclick();
    assertGoesOn(g);
  });

  test(`${page}: a new game drops an open correction and its bot throws`, opt, () => {
    const g = botVisit(page);
    g.T.korrigieren(0, off(1));
    g.s.elemente.stNeu.onclick();
    g.s.elemente.sLos.onclick();
    assert.equal(g.T.korrOffen, false);
    Object.assign(g.T.runde[g.T.dran], { bot: true, stufe: 20 });
    g.step(2);
    assert.ok(g.visit().length > 0, 'the bot of the new game throws');
  });
}
