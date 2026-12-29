// Killer: nothing of a bot goes on while a correction of its visit is open. Only OK ends a correction, so only then
// the winner is decided. The real page script runs with a hand-driven clock (tests/pages-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { load } from './pages-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const miss = { n: 0, m: 0 };
// a bot without scatter: every dart lands in the single of the number it aims at
const exact = Object.assign(Object.create(Math), { random: () => 0.25 });

// The player passes, then the bot (a killer) throws three singles on the number of the player, who has four lives
// left. The end of the bot turn is still pending.
function botVisit() {
  const g = load('killer', { window: { Math: exact } });
  const [player, bot] = g.T.runde;
  Object.assign(bot, { bot: true, stufe: 30, killer: true });
  player.leben = 4;
  for (let i = 0; i < 3; i++) g.T.dart({ ...miss });
  g.s.elemente.btnNext.onclick();
  for (let i = 0; i < 4; i++) g.fire();   // three darts, then the bot is done throwing
  assert.equal(g.T.G.aufnahme.length, 3, 'the bot has thrown its visit');
  assert.equal(player.leben, 1);
  return { ...g, player, bot, triple: () => ({ n: player.zahl, m: 3 }), single: () => ({ n: player.zahl, m: 1 }) };
}

test('killer: a correction that leaves the bot alone waits for OK and then wins', opt, () => {
  const g = botVisit();
  g.T.korrigieren(0, g.triple());   // the dart was a triple: the last lives of the player
  assert.equal(g.player.raus, true);
  g.settle();
  assert.equal(g.T.korrOffen, true, 'the correction stays open');
  assert.equal(g.T.runde[g.T.dran], g.bot, 'the turn has not ended');
  assert.equal(g.T.sieger, null, 'no winner before OK');
  g.s.elemente.btnNext.onclick();
  assert.equal(g.T.sieger, g.bot);
});

test('killer: the end of a bot turn does not close an open correction', opt, () => {
  const g = botVisit();
  g.T.korrigieren(0, { ...miss });
  g.settle();
  assert.equal(g.T.korrOffen, true);
  assert.equal(g.T.G.aufnahme.length, 3);
  g.s.elemente.btnNext.onclick();
  assert.match(g.markup(), /BOT PAUSIERT/);
  g.s.elemente.btnNext.onclick();
  g.settle();
  assert.equal(g.T.runde[g.T.dran], g.player, 'the player is up');
});

test('killer: a tap on the pause band over an open correction confirms it', opt, () => {
  const g = botVisit();
  g.s.elemente.btnUndo.onclick();   // two darts are left, the bot pauses
  g.T.korrigieren(0, g.triple());
  g.T.korrigieren(1, g.single());
  g.s.elemente.btnUndo.onclick();   // takes the second correction back: the pause band comes over the open one
  assert.equal(g.T.korrOffen, true);
  assert.match(g.markup(), /BOT PAUSIERT/);
  g.s.elemente.erg.onclick({ target: { closest: () => null } });
  g.settle();
  assert.equal(g.T.korrOffen, false);
  assert.equal(g.T.sieger, g.bot);
});

// the real save module, loaded before the page script as in the browser
const SAVE_MODULE = readFileSync(new URL('../assets/spielstand.js', import.meta.url), 'utf8');
const STORE = 'od-spiel-v1-killer';
const saving = (speicher) => load('killer', { window: { Math: exact }, speicher,
  vorher: (f) => vm.runInContext(SAVE_MODULE, f), start: !speicher[STORE] });

// Earlier versions could store a game in which only the bot lives and nobody has won: the turn end had dropped the
// correction that decided it. Such a state is rebuilt here from a saved game.
test('killer: a stored game with only the bot left is won by it after a reload', opt, () => {
  const first = saving({});
  Object.assign(first.T.runde[1], { bot: true, stufe: 30, killer: true });
  first.T.dart({ ...miss });
  const stored = JSON.parse(first.s.fenster.localStorage.getItem(STORE));
  const [loser, ...others] = stored.state.spieler;
  const state = { ...stored.state, dran: 1, g: { aufnahme: [], ev: [] }, vor: null, tw: [],
    spieler: [{ ...loser, leben: 0, raus: true }, ...others] };
  const g = saving({ [STORE]: JSON.stringify({ ...stored, state }) });
  g.settle();
  assert.equal(g.T.sieger, g.T.runde[1]);
  assert.match(g.markup(), /Sieg\./);
  assert.equal(g.s.fenster.localStorage.getItem(STORE), null, 'the finished game is not stored any more');
});
