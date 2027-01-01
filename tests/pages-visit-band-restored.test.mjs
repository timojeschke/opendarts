// Three open darts of a player keep the visit running until OK. The band that says so must also be there when the
// page was reloaded or when BACK returns to the three darts. The real page scripts run with a hand-driven clock
// (tests/pages-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const PAGES = ['atc', 'baseball', 'cricket', 'killer', 'shanghai'];
const single = (n) => ({ n, m: 1, x: 10, y: -90 });
const VISIT = /TIPPEN ODER ENTER|PFEILE ZIEHEN/;
const PAUSE = /BOT PAUSIERT/;
const visitShown = (g) => g.shown() && VISIT.test(g.markup());
const calls = (g) => [g.T.said.length, g.T.tones];

// the real save module, loaded before the page script as in the browser
const SAVE_MODULE = readFileSync(new URL('../assets/spielstand.js', import.meta.url), 'utf8');
// a reload restores while the page script runs, before the harness records calls: the caller module hears those
function withSave(page, speicher = {}) {
  const heard = [];
  const g = load(page, { speicher, window: { CALLER: { einbauen() {}, sage: (text) => heard.push(text) } },
    vorher: (f) => vm.runInContext(SAVE_MODULE, f), start: Object.keys(speicher).length === 0 });
  return { ...g, heard };
}
function game(page, { bot = false, darts = 3, from = load(page) } = {}) {
  from.T.runde[from.T.dran].bot = bot;
  for (let i = 0; i < darts; i++) from.T.dart(single(1), bot);
  return from;
}
// throws on one page, then opens the page again with what the first one has stored
function reloaded(page, options) {
  const key = `od-spiel-v1-${page}`;
  const stored = game(page, { ...options, from: withSave(page) }).s.fenster.localStorage.getItem(key);
  assert.equal(JSON.parse(stored).state.g.aufnahme.length, options.darts, 'the visit is saved');
  return withSave(page, { [key]: stored });
}
// a correction of a full visit, confirmed with OK, then BACK
function correctedAndBack(g) {
  g.T.korrigieren(0, single(5));
  g.s.elemente.btnNext.onclick();
  g.s.elemente.btnUndo.onclick();
}

for (const page of PAGES) {
  test(`${page}: a reload with three open darts shows the visit band, without a call`, opt, () => {
    const g = reloaded(page, { darts: 3 });
    assert.equal(g.T.G.aufnahme.length, 3);
    assert.equal(visitShown(g), true);
    assert.deepEqual([g.heard, ...calls(g)], [[], 0, 0]);
  });

  test(`${page}: a reload with two open darts shows no visit band`, opt, () => {
    const g = reloaded(page, { darts: 2 });
    assert.equal(g.shown(), false);
  });

  test(`${page}: a reload in a full bot visit shows no visit band`, opt, () => {
    const g = reloaded(page, { darts: 3, bot: true });
    assert.equal(g.T.G.aufnahme.length, 3);
    assert.equal(g.shown(), false);
  });

  test(`${page}: BACK of a confirmed correction shows the visit band again, without a call`, opt, () => {
    const g = game(page);
    g.T.korrigieren(0, single(5));
    g.s.elemente.btnNext.onclick();
    const before = calls(g);
    g.s.elemente.btnUndo.onclick();
    assert.equal(g.T.G.aufnahme.length, 3);
    assert.equal(visitShown(g), true);
    assert.deepEqual(calls(g), before);
    g.settle();
    assert.equal(visitShown(g), true, 'it stays');
  });

  test(`${page}: BACK to two darts shows no visit band`, opt, () => {
    const g = game(page);
    g.s.elemente.btnUndo.onclick();
    assert.equal(g.T.G.aufnahme.length, 2);
    assert.equal(g.shown(), false);
  });

  test(`${page}: BACK in an open correction keeps the visit band away`, opt, () => {
    const g = game(page);
    g.T.korrigieren(0, single(5));
    g.T.korrigieren(1, single(5));
    g.s.elemente.btnUndo.onclick();
    assert.equal(g.T.G.aufnahme.length, 3);
    assert.equal(g.T.korrOffen, true);
    assert.equal(visitShown(g), false);
  });

  test(`${page}: BACK in a full bot visit pauses the bot and shows no visit band`, opt, () => {
    const g = game(page, { bot: true });
    correctedAndBack(g);
    assert.equal(g.T.G.aufnahme.length, 3);
    assert.equal(g.shown(), true);
    assert.match(g.markup(), PAUSE);
  });
}

test('killer: BACK to the last life of a player keeps the visit band away', opt, () => {
  const g = load('killer');
  const last = g.T.runde[g.T.runde.length - 1];
  g.T.runde.push({ ...last, name: 'Spieler 3', zahl: 9, st: { ...last.st } });   // a third player, so one being out does not end the game
  const player = g.T.runde[g.T.dran];
  player.killer = true;
  player.leben = 1;
  for (let i = 0; i < 3; i++) g.T.dart(single(1));
  g.T.korrigieren(0, single(player.zahl));   // corrected to the own number: the last life
  g.T.korrigieren(0, single(5));     // corrected back before OK: the player stays in
  g.s.elemente.btnNext.onclick();
  assert.equal(visitShown(g), true);
  g.s.elemente.btnUndo.onclick();    // takes the second correction back
  assert.equal(g.T.G.aufnahme.length, 3);
  assert.equal(player.raus, true, 'out');
  assert.equal(g.T.gesperrt, true, 'the visit is about to end');
  assert.equal(visitShown(g), false);
});

// a second correction of the same visit is taken back: the state in between has already won the game
const miss = { n: 0, m: 0 };
const WINS = {
  atc: { darts: [miss, miss, miss], winning: (g, p) => { p.s.pos = g.T.GS.folge.length - 1; return { n: g.T.GS.folge[p.s.pos], m: 1 }; } },
  cricket: { darts: [miss, miss, miss], winning: (g, p) => { for (const n of [15, 16, 17, 18, 19, 25]) p.marks[n] = 3; p.marks[20] = 0; return { n: 20, m: 3 }; } },
  shanghai: { darts: [{ n: 1, m: 1 }, { n: 1, m: 2 }, miss], winning: () => ({ n: 1, m: 3 }) },
};
for (const [page, { darts, winning }] of Object.entries(WINS)) {
  test(`${page}: BACK into a won game keeps the visit band away`, opt, () => {
    const g = load(page);
    const won = winning(g, g.T.runde[g.T.dran]);
    const at = darts.length - 1;
    for (const f of darts) g.T.dart({ ...f });
    g.T.korrigieren(at, { ...won });
    g.T.korrigieren(at, { ...miss });   // corrected back before OK
    g.s.elemente.btnNext.onclick();
    g.s.elemente.btnUndo.onclick();
    if (page !== 'cricket') {   // the winning dart asks: no visit band with the question, then OK
      assert.equal(visitShown(g), false);
      g.s.elemente.btnNext.onclick();
    }
    assert.ok(g.T.sieger, 'the game is won');
    assert.equal(visitShown(g), false);
  });
}
