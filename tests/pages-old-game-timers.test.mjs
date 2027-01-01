// A new game starts right after a win (or a saved game is restored): nothing the old game still had waiting on a timer
// may reach it. No old end band, no statistics, no announcement of the old game, and the throws count.
// The real page scripts run with a hand-driven clock (tests/pages-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const single = (n) => ({ n, m: 1, x: 10, y: -90 });
const fixedMath = Object.assign(Object.create(Math), { random: () => 0.1 });

// stands in for assets/spielstand.js: keeps what the page hands out, so that a test can restore a game
function gameSave() {
  const kept = {};
  const api = { saver: (page, fingerprint, running, state) => { kept.state = state; return () => {}; },
    resume: (page, fingerprint, shape, { restore }) => { kept.restore = restore; }, clear() {}, clearOnLeave() {}, dropSetting() {},
    pick: (from, keys) => Object.fromEntries(keys.filter((k) => k in from).map((k) => [k, from[k]])) };
  return { api, kept };
}

function open(page, setup) {
  const save = gameSave();
  const g = load(page, { setup, window: { GameSave: save.api, Math: fixedMath } });
  g.save = save.kept;
  return g;
}

const newGame = (g) => { g.T.statistikZeigen(); g.s.elemente.stNeu.onclick(); g.s.elemente.sLos.onclick(); };
const visitOf = (g) => (g.T.spiel ?? g.T.G).aufnahme.length;

// What the player meets in the game that follows: how much is said and played, what covers the board, the throw
function follow(g, restart, { settleFirst = false } = {}) {
  const said = g.T.said.length, tones = g.T.tones;
  restart(g);
  if (settleFirst) g.settle();
  g.T.dart(single(1));
  g.settle();
  return { said: g.T.said.length - said, tones: g.T.tones - tones, statisticsHidden: g.s.elemente.stat.hidden,
    band: g.shown() ? g.markup() : '', visit: visitOf(g) };
}

const threeSeats = (T) => { T.D.profile.push({ name: 'Second' }, { name: 'Third' }); T.D.mit = [0, 1, 2]; };
// a killer with one life left is put out by hitting the own number (3 for the first seat)
const lastLife = (g) => { Object.assign(g.T.runde[0], { killer: true, leben: 1 }); };
const lastTarget = (g) => { g.T.SP[0].pos = g.T.FOLGE.length - 1; };
const confirmEnd = (g, page) => {
  lastTarget(g);
  for (let i = 0; i < (page === 'bobs27' ? 3 : 1); i++) g.T.dart({ n: 0, m: 0 });
  g.s.elemente.btnNext.onclick();
};
const marks = (T) => { const s = T.runde[0]; for (const n of [15, 16, 17, 18, 19, 20, 25]) s.marks[n] = 3; s.punkte = 500; };
const decided = (win) => (g) => { g.T.dart(single(1)); win(g.T); assert.equal(g.T.pruefeSieg(), true); };
const against = (T) => { T.EINST.modus = 'gegen'; T.D.profile.push({ name: 'Second' }); T.D.mit = [0, 1]; };
const oneRound = (T) => { against(T); T.EINST.runden = 1; };
const lastRung = (g) => { g.T.spiel.ziel = 170; g.T.ergebnis(true); };
const lastRound = (g) => { for (let i = 0; i < g.T.runde.length; i++) g.T.ergebnis(false); };
// the next attempt is announced by a timer after a visit that ran out of darts
const nextAttempt = (g) => g.T.ergebnis(false, true);
// several players: the round is full after the second visit and one of them is already at the top
const fullRound = (g) => { g.T.seats[0].fertig = true; for (let i = 0; i < 2; i++) { g.T.dart(single(1)); g.T.aufnahmeEnde(); } };

// each entry leaves something of the old game open, mostly a pending timer; "win" is how the game is brought there
const PENDING = [
  { name: 'atc: end band', page: 'atc', win: decided((T) => { T.runde[0].s.fertig = 3; }) },
  { name: 'baseball: end band', page: 'baseball', win: decided((T) => { T.GS.ende = true; }) },
  { name: 'cricket: end band', page: 'cricket', win: decided(marks) },
  { name: 'killer: end band', page: 'killer', win: decided((T) => { T.runde.slice(1).forEach((p) => { p.raus = true; }); }) },
  { name: 'killer: visit of a player who is out', page: 'killer', setup: threeSeats, win: (g) => { g.T.runde[0].raus = true; g.T.dart(single(1)); } },
  { name: 'killer: visit of a player put out by a correction', page: 'killer', setup: threeSeats, win: (g) => { lastLife(g); g.T.dart(single(1)); g.T.korrigieren(0, single(3)); g.s.elemente.btnNext.onclick(); } },
  { name: 'killer: visit of a player who is out again after ZURÜCK', page: 'killer', setup: threeSeats,
    win: (g) => { lastLife(g); g.T.dart(single(1)); g.T.korrigieren(0, single(3)); g.T.korrigieren(0, single(1));
      g.s.elemente.btnNext.onclick(); g.s.elemente.btnUndo.onclick(); } },
  { name: 'shanghai: end band', page: 'shanghai', win: decided((T) => { T.runde[0].s.shanghai = true; }) },
  ...['bobs27', 'doppelrunde'].flatMap((page) => [
    { name: `${page}: game end`, page, win: (g) => confirmEnd(g, page) },
    { name: `${page}: statistics after the game end`, page, win: (g) => { confirmEnd(g, page); g.fire(); } },
  ]),
  ...['t20', 'halveit', '100darts'].flatMap((page) => [
    { name: `${page}: end band`, page, win: (g) => { g.T.dart(single(1)); g.T.endGame(); } },
    { name: `${page}: statistics after the end band`, page, win: (g) => { g.T.dart(single(1)); g.T.endGame(); g.fire(); } },
  ]),
  ...['61', '121'].map((page) => ({ name: `${page}: announcement of the next attempt`, page, win: nextAttempt, settleFirst: true })),
  ...['61', '121'].map((page) => ({ name: `${page}: result band waiting for OK`, page, win: (g) => g.T.ergebnis(false, false) })),
  { name: 'leiter170: game end', page: 'leiter170', win: lastRung },
  { name: 'leiter170: statistics after the game end', page: 'leiter170', setup: against, win: (g) => { lastRung(g); lastRung(g); g.fire(); } },
  { name: 'leiter170: announcement of the next attempt', page: 'leiter170', win: nextAttempt, settleFirst: true },
  { name: 'leiter170: game end of several players', page: 'leiter170', setup: against, win: (g) => { lastRung(g); lastRung(g); } },
  { name: 'leiter170: game end on a full round', page: 'leiter170', setup: against, win: fullRound },
  { name: 'leiter170: statistics after the game end of one player', page: 'leiter170', win: (g) => { lastRung(g); g.fire(); } },
  { name: 'leiter170: announcement of the next player', page: 'leiter170', setup: against, win: nextAttempt, settleFirst: true },
  { name: 'random: announcement of the next player', page: 'random', setup: against, win: nextAttempt, settleFirst: true },
  { name: 'random: announcement of the start', page: 'random', win: () => {}, settleFirst: true },
  { name: 'random: game end', page: 'random', setup: oneRound, win: lastRound },
  { name: 'random: statistics after the game end', page: 'random', setup: oneRound, win: (g) => { lastRound(g); g.fire(); } },
  { name: 'random: announcement of the next target', page: 'random', win: nextAttempt, settleFirst: true },
  { name: 'x01: match won', page: 'x01', restored: false, setup: (T) => { T.EINST.legs = 1; T.EINST.sets = 1; }, win: (g) => { g.T.dart(single(1)); g.T.winLeg(); } },
];

for (const { name, page, setup, win, settleFirst, restored = true } of PENDING) {
  test(`${name} does not reach a new game`, opt, () => {
    const clean = open(page, setup);
    clean.settle();
    const expected = follow(clean, newGame, { settleFirst });
    const g = open(page, setup);
    win(g);
    assert.deepEqual(follow(g, newGame, { settleFirst }), expected);
    assert.equal(expected.visit, 1);
  });

  // a saved game is put back when the page loads; the statistics of x01 open at once, with no timer in between
  if (restored) test(`${name} does not reach a restored game`, opt, () => {
    const restore = (g, stored) => g.save.restore(JSON.parse(stored));
    const fresh = open(page, setup);
    const expected = follow(fresh, () => restore(fresh, JSON.stringify(fresh.save.state())), { settleFirst });
    const g = open(page, setup);
    const stored = JSON.stringify(g.save.state());
    win(g);
    assert.deepEqual(follow(g, () => restore(g, stored), { settleFirst }), expected);
    assert.equal(expected.visit, 1);
  });
}

// Both sides of the comparisons above run the same code, so an announcement missing from every new game would go unseen.
test('random: a new game announces its own start exactly once', opt, () => {
  const g = open('random');
  g.settle();
  const before = g.T.said.length;
  newGame(g);
  g.settle();
  const announced = g.T.said.slice(before).filter((text) => /you require|to throw/.test(text));
  assert.equal(announced.length, 1, JSON.stringify(g.T.said.slice(before)));
});

// leiter170 ends the game on a timer; the best values of the profile must not depend on it
const checkedOut = (g) => { g.T.spiel.ziel = 170; g.T.spiel.benutzt = 6; g.T.ergebnis(true); };
const WINS = [
  { name: 'alone', setup: () => {}, win: checkedOut },
  { name: 'of several players, decided by a result', setup: against, win: (g) => { checkedOut(g); lastRung(g); } },
  { name: 'of several players, decided by a full round', setup: against, win: (g) => { checkedOut(g); g.T.dart(single(1)); g.T.aufnahmeEnde(); } },
];
for (const { name, setup, win } of WINS) {
  test(`leiter170: a new game right after a win ${name} keeps the best values`, opt, () => {
    const g = load('leiter170', { setup });
    win(g);
    assert.equal(g.T.vorbei, true);
    newGame(g);
    g.settle();
    const [{ best, bestDarts }] = JSON.parse(g.s.ls['tjleiter.v1']).profile;
    assert.deepEqual({ best, bestDarts }, { best: 170, bestDarts: 6 });
  });
}
