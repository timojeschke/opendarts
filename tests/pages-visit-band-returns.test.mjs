// The band after a full visit says what the page still waits for. The statistics or the start window cover a game and
// take the band down; on the way back it has to be there again, without a second call or sound.
// The real page scripts run with a hand-driven clock (tests/pages-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const PAGES = ['atc', 'baseball', 'cricket', 'killer', 'shanghai'];
const single = (n) => ({ n, m: 1, x: 10, y: -90 });
const WINDOWS = {
  'the statistics': (g) => { g.T.statistikZeigen(); g.s.elemente.stWeiter.onclick(); },
  'the start window': (g) => { g.T.statistikZeigen(); g.s.elemente.stNeu.onclick(); g.s.elemente.setupZu.onclick(); },
};

// a game with the camera on; the thrown darts are still in the board
function fullVisit(page) {
  const g = load(page);
  g.T.EINST.kam = 1;
  g.T.kamWuerfe = 3;
  for (let i = 0; i < 3; i++) g.T.dart(single(1));
  g.settle();
  assert.equal(g.shown(), true, 'band after the visit');
  assert.match(g.markup(), /PFEILE ZIEHEN/);
  return g;
}
const calls = (g) => [g.T.said.length, g.T.tones];

// a bot visit shows its band only later: three darts in the board alone must not bring one up
for (const page of PAGES) {
  test(`${page}: three darts of a bot without a visit band get none from the statistics`, opt, () => {
    const g = load(page);
    g.T.runde[g.T.dran].bot = true;
    for (let i = 0; i < 3; i++) g.T.dart(single(1), true);
    assert.equal(g.T.G.aufnahme.length, 3, 'the bot has thrown its visit');
    assert.equal(g.shown(), false, 'no visit band yet');
    WINDOWS['the statistics'](g);
    assert.equal(g.shown(), false);
    assert.doesNotMatch(g.markup(), /PFEILE ZIEHEN|TIPPEN ODER ENTER/);
  });
}

for (const page of PAGES) {
  for (const [name, visit] of Object.entries(WINDOWS)) {
    test(`${page}: the band "PFEILE ZIEHEN" is back after ${name}`, opt, () => {
      const g = fullVisit(page);
      const band = g.markup(), before = calls(g);
      visit(g);
      g.settle();
      assert.equal(g.shown(), true, 'the band is back');
      assert.equal(g.markup(), band);
      assert.deepEqual(calls(g), before);
    });

    test(`${page}: darts pulled behind ${name} leave the band that asks for OK`, opt, () => {
      const g = fullVisit(page);
      g.T.kamWuerfe = 0;
      visit(g);
      assert.equal(g.shown(), true);
      assert.match(g.markup(), /TIPPEN ODER ENTER/);
    });
  }

  test(`${page}: an open correction is not covered by the visit band`, opt, () => {
    const g = fullVisit(page);
    g.T.korrigieren(0, single(5));
    WINDOWS['the statistics'](g);
    assert.equal(g.shown(), false);
  });

  test(`${page}: no visit band comes back once the visit is over`, opt, () => {
    const g = fullVisit(page);
    g.s.elemente.btnNext.onclick();
    g.settle();
    WINDOWS['the statistics'](g);
    assert.equal(g.shown(), false);
  });
}

test('killer: no visit band while the visit of a player who is out waits to end', opt, () => {
  const g = load('killer');
  const last = g.T.runde[g.T.runde.length - 1];
  g.T.runde.push({ ...last, name: 'Spieler 3', zahl: 9, st: { ...last.st } });   // a third player, so one being out does not end the game
  const player = g.T.runde[g.T.dran];
  player.killer = true;
  player.leben = 1;
  for (let i = 0; i < 3; i++) g.T.dart(single(1));
  g.T.korrigieren(0, single(player.zahl));   // corrected to the own number: the last life
  g.s.elemente.btnNext.onclick();
  assert.equal(player.raus, true, 'out');
  assert.equal(g.T.gesperrt, true, 'the visit is about to end');
  WINDOWS['the statistics'](g);
  assert.equal(g.shown(), false);
  g.settle();
  assert.notEqual(g.T.runde[g.T.dran], player, 'the next player is up');
});

// ---------- a paused bot: the pause band comes back, not the visit band ----------
const PAUSE = /BOT PAUSIERT.*OK ZUM WEITERMACHEN/s;

// a bot has thrown its visit; one of its darts is corrected and the correction confirmed
function pausedBot(page) {
  const g = load(page);
  g.T.EINST.kam = 1;
  g.T.kamWuerfe = 3;
  g.T.runde[g.T.dran].bot = true;
  for (let i = 0; i < 3; i++) g.T.dart(single(1), true);
  g.T.korrigieren(0, single(5));
  g.s.elemente.btnNext.onclick();
  assert.equal(g.shown(), true);
  assert.match(g.markup(), PAUSE, 'the bot waits for OK');
  return g;
}

for (const page of PAGES) {
  for (const [name, visit] of Object.entries(WINDOWS)) {
    test(`${page}: the pause band of the bot is back after ${name}`, opt, () => {
      const g = pausedBot(page);
      const before = calls(g);
      visit(g);
      g.settle();
      assert.equal(g.shown(), true);
      assert.match(g.markup(), PAUSE);
      assert.deepEqual(calls(g), before);
    });
  }

  test(`${page}: a bot that goes on again gets no pause band from a window`, opt, () => {
    const g = pausedBot(page);
    g.s.elemente.btnNext.onclick();
    assert.equal(g.shown(), false, 'OK ends the pause');
    WINDOWS['the statistics'](g);
    assert.equal(g.shown() && PAUSE.test(g.markup()), false, 'no pause band');
  });

  // the second OK sends the bot on: its corrected visit is still open, but it is not one that waits for OK
  for (const [name, visit] of Object.entries(WINDOWS)) {
    test(`${page}: a bot that goes on after a corrected visit gets no visit band from ${name}`, opt, () => {
      const g = pausedBot(page);
      g.s.elemente.btnNext.onclick();
      assert.equal(g.T.G.aufnahme.length, 3, 'the visit has not ended yet');
      visit(g);
      assert.equal(g.shown(), false);
    });
  }

  test(`${page}: an open correction of a paused bot is not covered by the pause band`, opt, () => {
    const g = pausedBot(page);
    g.T.korrigieren(1, single(5));
    assert.equal(g.T.korrOffen, true);
    WINDOWS['the statistics'](g);
    assert.equal(g.shown(), false);
  });

  test(`${page}: the pause of a bot does not reach the visit of a player in the next game`, opt, () => {
    const g = pausedBot(page);
    g.T.statistikZeigen();
    g.s.elemente.stNeu.onclick();
    g.s.elemente.sLos.onclick();
    g.T.AUSLOS = null;
    if (page === 'killer') g.T.runde.forEach((p, i) => { p.zahl = 3 + i; });
    g.fire();
    assert.equal(!!g.T.runde[g.T.dran].bot, false, 'a player is on turn');
    for (let i = 0; i < 3; i++) g.T.dart(single(1));
    g.settle();
    const band = g.markup();
    WINDOWS['the statistics'](g);
    assert.equal(g.shown(), true);
    assert.equal(g.markup(), band, 'the visit band of the player');
  });
}
