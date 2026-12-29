// Nothing of a bot goes on while a correction of its visit is open: neither the end of its turn nor a tap on the
// pause band closes it. Only OK ends a correction, and what it decides is decided then. Killer has its own tests
// (tests/killer-bot-correction.test.mjs). The real page scripts run with a hand-driven clock (tests/pages-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const miss = { n: 0, m: 0 };
// a bot whose every dart flies far off the board
const wild = Object.assign(Object.create(Math), { random: () => 1e-9 });

// Per game: the state one dart before the bot can win, and the corrections of its three misses that get it there.
// decidedByOk: the game is over with the OK of the correction; baseball decides only when the inning is over.
const GAMES = {
  atc: { decidedByOk: true, prepare: (g, bot) => { bot.s.pos = g.T.GS.folge.length - 1; },
    wins: (g) => [[0, { n: g.T.GS.folge[g.T.GS.folge.length - 1], m: 1 }]] },
  baseball: { decidedByOk: false, prepare: (g) => { g.T.GS.inning = g.T.EINST.innings; },
    wins: (g) => [[0, { n: g.T.EINST.innings, m: 3 }]] },
  cricket: { decidedByOk: true, prepare: (g, bot) => { for (const n of [15, 16, 17, 18, 19, 25]) bot.marks[n] = 3; },
    wins: () => [[0, { n: 20, m: 3 }]] },
  shanghai: { decidedByOk: true, prepare: () => {},
    wins: () => [[0, { n: 1, m: 1 }], [1, { n: 1, m: 2 }], [2, { n: 1, m: 3 }]] },
};

// The player passes, then the bot misses three times. The end of the bot turn is still pending.
function botVisit(page) {
  const g = load(page, { window: { Math: wild } });
  if (g.T.runde.length < 2) g.T.runde.push({ ...JSON.parse(JSON.stringify(g.T.runde[0])), name: 'Player 2' });
  const [player, bot] = g.T.runde;
  Object.assign(bot, { bot: true, stufe: 20 });
  GAMES[page].prepare(g, bot);
  for (let i = 0; i < 3; i++) g.T.dart({ ...miss });
  g.s.elemente.btnNext.onclick();
  for (let i = 0; i < 4; i++) g.fire();   // three darts, then the bot is done throwing
  assert.equal(g.T.G.aufnahme.length, 3, 'the bot has thrown its visit');
  assert.equal(g.T.sieger, null);
  const correct = (list) => { for (const [at, field] of list) g.T.korrigieren(at, { ...field }); };
  return { ...g, player, bot, correct, decide: () => correct(GAMES[page].wins(g)) };
}
function assertStillOpen(g) {
  assert.equal(g.T.korrOffen, true, 'the correction stays open');
  assert.equal(g.T.runde[g.T.dran], g.bot, 'the turn has not ended');
  assert.equal(g.T.G.aufnahme.length, 3);
  assert.equal(g.T.sieger, null, 'no winner before OK');
}
// after the confirmed correction the game ends as usual
function assertBotWins(g, page) {
  if (!GAMES[page].decidedByOk) {
    assert.match(g.markup(), /BOT PAUSIERT/);
    g.s.elemente.btnNext.onclick();
    g.settle();
  }
  assert.equal(g.T.sieger, g.bot);
}

for (const page of Object.keys(GAMES)) {
  test(`${page}: the end of a bot turn does not close an open correction`, opt, () => {
    const g = botVisit(page);
    g.correct([[0, { n: 1, m: 1 }]]);
    g.settle();
    assertStillOpen(g);
    g.s.elemente.btnNext.onclick();
    assert.match(g.markup(), /BOT PAUSIERT/);
    g.s.elemente.btnNext.onclick();
    g.settle();
    assert.equal(g.T.runde[g.T.dran], g.player, 'the player is up');
  });

  test(`${page}: a winning correction waits for OK although the bot turn is over`, opt, () => {
    const g = botVisit(page);
    g.decide();
    g.settle();
    assertStillOpen(g);
    g.s.elemente.btnNext.onclick();
    assertBotWins(g, page);
  });

  test(`${page}: a tap on the pause band over an open winning correction confirms it`, opt, () => {
    const g = botVisit(page);
    g.decide();
    g.correct(GAMES[page].wins(g).slice(-1));   // the last one once more
    g.s.elemente.btnUndo.onclick();   // takes the last correction back: the pause band comes over the open one
    assertStillOpen(g);
    assert.match(g.markup(), /BOT PAUSIERT/);
    g.s.elemente.erg.onclick({ target: { closest: () => null } });
    assert.equal(g.T.korrOffen, false);
    assertBotWins(g, page);
  });
}
