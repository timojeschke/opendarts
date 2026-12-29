// X01: while a correction of the bot visit is open, the bot waits. Only OK ends the correction. A tap on the pause
// band works like OK, and a check or bust question that OK brings up lies over the pause band.
// The real page script runs with a hand-driven clock (tests/pages-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
// a field far off the board; `y` tells the corrections apart
const off = (y) => ({ n: 0, m: 0, x: 500, y: 500 + y });
const double20 = { n: 20, m: 2 };
const treble20 = { n: 20, m: 3 };

// The bot is on turn with `rest` left and has thrown three darts past the board. The next tick ends its visit.
function botVisit({ rest = 501, rules = {} } = {}) {
  let now = 1e6;
  const ticks = [];
  class Clock extends Date { static now() { return now; } }
  const wild = Object.assign(Object.create(Math), { random: () => 1e-9 });
  const g = load('x01', { window: { Math: wild, Date: Clock, setInterval: (f) => ticks.push(f) } });
  Object.assign(g.T.EINST, rules);
  Object.assign(g.T.runde[g.T.dran], { bot: true, stufe: 20 });
  Object.assign(g.T.spiel, { startRest: rest, rest, startDrin: true, drin: true });
  // one step of time: longer than any bot pause
  const step = (n = 1) => { for (let i = 0; i < n; i++) { now += 20000; ticks.forEach((f) => f()); g.fire(); } };
  for (let i = 0; i < 8 && g.T.spiel.aufnahme.length < 3; i++) step();
  assert.equal(g.T.spiel.aufnahme.length, 3, 'the bot has thrown its visit');
  return { ...g, step };
}
const tapBand = (g) => g.s.elemente.erg.onclick({ target: { closest: () => null } });
const tapQuestion = (g, id) => g.s.elemente.erg.onclick({ target: { closest: () => ({ id }) } });
const ok = (g) => g.s.elemente.btnNext.onclick();

function assertWaits(g) {
  const darts = g.T.spiel.aufnahme.length;   // a finishing correction drops the darts after it
  g.step(6);
  assert.equal(g.T.korrOffen, true, 'the correction stays open');
  assert.equal(g.T.spiel.aufnahme.length, darts, 'no dart, no end of the visit');
  assert.ok(!g.T.spiel.offen, 'no question before OK');
}
function assertGoesOn(g, goOn = () => ok(g)) {
  assert.equal(g.T.korrOffen, false);
  assert.match(g.markup(), /BOT PAUSIERT/);
  const before = g.T.spiel.aufnahme.slice();
  goOn();
  g.step();
  assert.notDeepEqual(g.T.spiel.aufnahme, before, 'the bot goes on after OK');
}
function assertAsked(g, kind) {
  assert.equal(g.T.spiel.offen.art, kind);
  assert.match(g.markup(), /id="fOk"/, 'the question lies over the pause band');
  assert.doesNotMatch(g.markup(), /BOT PAUSIERT/);
  g.step(6);
  assert.equal(g.T.spiel.offen.art, kind, 'the bot does not answer it by itself');
}

for (const [name, key] of [['Enter', 'Enter'], ['the space bar', ' ']]) {
  test(`x01: ${name} confirms an open correction of the bot visit`, opt, () => {
    const g = botVisit();
    g.T.korrigieren(0, off(1));
    g.s.taste(key);
    assertGoesOn(g, () => g.s.taste(key));
  });
}

test('x01: the bot waits for OK when a correction is open after its visit', opt, () => {
  const g = botVisit();
  g.T.korrigieren(0, off(1));
  assertWaits(g);
  ok(g);
  assertGoesOn(g);
});

test('x01: a tap on the pause band over an open correction works like OK', opt, () => {
  const g = botVisit();
  g.T.korrigieren(0, off(1));
  g.T.korrigieren(1, off(2));
  g.s.elemente.btnUndo.onclick();   // takes the last correction back: the pause band comes over the open one
  assert.equal(g.T.korrOffen, true);
  assert.match(g.markup(), /BOT PAUSIERT/);
  tapBand(g);
  assertGoesOn(g, () => tapBand(g));
});

test('x01: statistics and setup over an open correction leave the bot waiting', opt, () => {
  const g = botVisit();
  g.T.korrigieren(0, off(1));
  g.T.statistikZeigen();
  g.step(3);
  g.s.elemente.stWeiter.onclick();
  assertWaits(g);
  g.s.elemente.stNeu.onclick();
  g.step(3);
  g.s.elemente.setupZu.onclick();
  assertWaits(g);
  ok(g);
  assertGoesOn(g);
});

for (const [out, rest, field] of [['double', 40, double20], ['master', 60, treble20]]) {
  test(`x01 ${out} out: a finishing correction asks for the check after OK, and its OK wins the leg`, opt, () => {
    const g = botVisit({ rest, rules: { out, legs: 3 } });
    g.T.korrigieren(0, { ...field });
    assertWaits(g);
    assert.equal(g.T.seats[0].legs, 0);
    const tones = g.T.tones;
    ok(g);
    assertAsked(g, 'check');
    assert.equal(g.T.tones - tones, 1, 'the check sounds once');
    tapQuestion(g, 'fOk');
    assert.equal(g.T.seats[0].legs, 1);
    assert.equal(g.T.vorbei, false);
  });
}

test('x01: the leg that wins a set, won by a bot correction', opt, () => {
  const g = botVisit({ rest: 40, rules: { legs: 1, sets: 2 } });
  g.T.korrigieren(0, { ...double20 });
  assertWaits(g);
  ok(g);
  assertAsked(g, 'check');
  tapQuestion(g, 'fOk');
  assert.equal(g.T.seats[0].sets, 1);
  assert.equal(g.T.vorbei, false);
});

test('x01: the leg that wins the match, won by a bot correction', opt, () => {
  const g = botVisit({ rest: 40, rules: { legs: 1, sets: 1 } });
  g.T.korrigieren(0, { ...double20 });
  assertWaits(g);
  assert.equal(g.T.vorbei, false, 'nothing is decided before OK');
  ok(g);
  assertAsked(g, 'check');
  ok(g);
  assert.equal(g.T.vorbei, true);
});

test('x01 double out: a correction that busts asks after OK, and its OK ends the visit', opt, () => {
  const g = botVisit({ rest: 60, rules: { out: 'double' } });
  g.T.korrigieren(0, { ...treble20 });
  assertWaits(g);
  ok(g);
  assertAsked(g, 'bust');
  tapQuestion(g, 'fOk');
  assert.equal(g.T.seats[0].rest, 60, 'the score of before the visit');
  assert.equal(g.T.seats[0].aufnahmen.at(-1).bust, true);
});

test('x01: a new game drops an open correction and its bot throws', opt, () => {
  const g = botVisit();
  g.T.korrigieren(0, off(1));
  g.s.elemente.stNeu.onclick();
  g.s.elemente.sLos.onclick();
  assert.equal(g.T.korrOffen, false);
  g.T.AUSLOS = null;
  Object.assign(g.T.runde[g.T.dran], { bot: true, stufe: 20 });
  g.step(2);
  assert.ok(g.T.spiel.aufnahme.length > 0, 'the bot of the new game throws');
});

test('x01: after a correction of a player the question is drawn once, as before', opt, () => {
  const g = load('x01');
  Object.assign(g.T.spiel, { startRest: 40, rest: 40, startDrin: true, drin: true });
  g.T.dart({ ...off(1) });
  g.T.korrigieren(0, { ...double20 });
  const band = g.s.elemente.ergBand;
  const insert = band.insertAdjacentHTML;
  let drawn = 0;   // every question adds its buttons once
  band.insertAdjacentHTML = (where, markup) => { drawn += 1; insert(where, markup); };
  ok(g);
  assert.equal(g.T.spiel.offen.art, 'check');
  assert.equal(drawn, 1);
});
