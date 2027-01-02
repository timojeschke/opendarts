// The bridge to X01 (assets/tournament-link.js with the last block of assets/seite-x01.js): the real page script runs in the
// stub-DOM harness, the tournament comes from the real kernel and is stored by the real store.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';
import { KERNEL, plain } from './tournament-page-helper.mjs';
import { MATCH_ID, STORED } from './tournament-before-visits.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const SCRIPTS = KERNEL.concat('assets/tournament-store.js', 'assets/tournament-link.js', 'assets/spielstand.js');
const SLOT = 'od-tournament-v1';
const RUNNING = 'od-spiel-v1-x01-tournament';
// Values of the page realm, read by expression
const read = (s, code) => plain(vm.runInContext(code, s.fenster));
const REST = 'runde.map((p) => pStat(p).rest)';
const ENDE = `\n;globalThis.__T={ dart, aufnahmeEnde, get runde(){return runde}, get dranIdx(){return dranIdx}, get SPIEL_EINST(){return SPIEL_EINST},
  get D(){return D}, frageOk, get BOTS(){return BOTS}, get EINST(){return EINST}, get spielLaeuft(){return spielLaeuft}, speichern, einstSpeichern };`;
const T20 = { n: 20, m: 3, x: 2, y: -100 }, T19 = { n: 19, m: 3, x: -30, y: 90 }, D12 = { n: 12, m: 2, x: -90, y: -110 }, ONE = { n: 1, m: 1, x: 10, y: -90 };
const T14 = { n: 14, m: 3, x: -110, y: 10 }, D20 = { n: 20, m: 2, x: 2, y: -165 };

// session: the sessionStorage of the tab (null: the browser refuses it). locked and stuck: keys that cannot be read or removed
function load({ speicher = {}, suche = '', full = () => false, locked = () => false, stuck = () => false, session = {}, replaced = [] } = {}) {
  const ls = { ...speicher };
  const refuse = (is) => { if (is) throw new Error('SecurityError'); };
  const storage = {
    getItem: (k) => { refuse(locked(k)); return k in ls ? ls[k] : null; },
    setItem: (k, v) => { if (full(k)) throw new Error('QuotaExceededError'); ls[k] = String(v); },
    removeItem: (k) => { refuse(stuck(k)); delete ls[k]; },
  };
  const tab = {
    getItem: (k) => { refuse(!session); return k in session ? session[k] : null; },
    setItem: (k, v) => { refuse(!session); session[k] = String(v); },
    removeItem: (k) => { refuse(!session); delete session[k]; },
  };
  const notes = [], reloads = [];
  // The stub answers parentNode with a function; the end screen needs a real parent to put its warning in front
  const stNeu = element({ parentNode: element({ before: (node) => notes.push(node) }) });
  const page = ladeSeite({
    datei: 'x01.html', pfad: '/x01', ende: ENDE, elemente: { stat: element({ hidden: true }), stNeu },
    fenster: { console: { warn() {}, log() {}, error() {} }, localStorage: storage, sessionStorage: tab,
      location: { protocol: 'https:', pathname: '/x01', search: suche, href: '', replace: (to) => replaced.push(to), reload: () => reloads.push(1) } },
    vorher: (f) => SCRIPTS.forEach((file) => vm.runInContext(lies(file), f, { filename: file })),
  });
  // The red button in the settings and the YES of the question it opens
  const endGame = () => { page.elemente.eRaus.onclick(); page.elemente.verlJa.onclick(); };
  return { ...page, saved: ls, replaced, notes, reloads, endGame, back: () => page.elemente.stNeu.onclick() };
}

// A stored tournament of three players with its first match started, as the tournament page leaves it
function stored({ legsToWin = 1, names = ['Alex', 'Robin', 'Sam'], extra = {}, ...options } = {}) {
  const page = load({ speicher: extra });
  const { Tournament, TournamentStore } = page.fenster;
  const created = Tournament.create({ names, format: 'league', legsToWin, ...options });
  const proposal = Tournament.nextMatches(created)[0];
  const state = Tournament.start(created, proposal, 1000);
  assert.equal(TournamentStore.save({ state, stats: {} }), true);
  const match = state.matches.find((m) => m.id === proposal.matchId);
  const players = plain(match.players.map((id) => state.players.find((p) => p.id === id).name));
  return { speicher: page.saved, suche: '?turnier=' + match.id, matchId: match.id, players };
}
const tournament = (ls) => JSON.parse(ls[SLOT]);
const matchOf = (ls, id) => tournament(ls).state.matches.find((m) => m.id === id);
const visit = (s, darts) => { darts.forEach((d) => s.T.dart({ ...d })); s.T.aufnahmeEnde(true); };
const runTimers = (s) => { for (let i = 0; i < s.timer.length && i < 200; i++) if (!s.timer[i].aus) { s.timer[i].aus = true; s.timer[i].f(); } };
// The first player wins a leg with 180, 180, 141; the other one scores ones
function winLeg(s) {
  const winner = s.T.dranIdx;
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  [T20, T19, D12].forEach((d) => s.T.dart({ ...d }));
  s.T.frageOk();   // the checkout is confirmed
  runTimers(s);
  return winner;
}

test('a tournament match starts without a setup dialog with both players and the match rules', opt, () => {
  const t = stored({ legsToWin: 3 });
  const s = load(t);
  assert.equal(s.T.spielLaeuft, true);
  assert.deepEqual(plain(s.T.runde.map((p) => p.name)), t.players);
  const rules = s.T.SPIEL_EINST;
  assert.deepEqual([rules.start, rules.out, rules.inn, rules.legs, rules.sets], [501, 'double', 'straight', 3, 0]);
  assert.equal(s.T.BOTS.length, 0);
});

test('a 301 single out tournament is played with these rules and ends on a single', opt, () => {
  const t = stored({ start: 301, out: 'single' });
  const s = load(t);
  assert.deepEqual([s.T.SPIEL_EINST.start, s.T.SPIEL_EINST.out], [301, 'single']);
  assert.deepEqual(read(s, REST), [301, 301]);
  const winner = s.T.dranIdx;
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  visit(s, [T20, T20, ONE]);   // 301 - 180 - 121 = 0: a single finishes
  s.T.frageOk();
  runTimers(s);
  assert.deepEqual(matchOf(s.saved, t.matchId).legs, winner === 0 ? [1, 0] : [0, 1]);
});

test('with double out a single that would finish is a bust, at 301 as well', opt, () => {
  const s = load(stored({ start: 301 }));
  const thrower = s.T.dranIdx;
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  visit(s, [T20, T20, ONE]);
  assert.equal(read(s, REST)[thrower], 121);
});

// Both players score the same in every leg of these tests; the winner throws 180, 180, 141
const legOf = (winner, starter) => (winner === starter ? [starter, 3, 180, 3, 180, 3, 141]
  : [starter, 3, 3, 180, 3, 180, 3, 141]);
const visitsOf = (ls, id) => tournament(ls).visits?.[id];

// Like winLeg, but the throw-in decides who wins
function winLegFor(s, winner) {
  if (s.T.dranIdx !== winner) visit(s, [ONE, ONE, ONE]);
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  [T20, T19, D12].forEach((d) => s.T.dart({ ...d }));
  s.T.frageOk();
  runTimers(s);
}

test('the end of the match stores the visits of every leg in the order thrown', opt, () => {
  const t = stored({ legsToWin: 2 });
  const s = load(t);
  const starter = s.T.dranIdx;
  winLegFor(s, starter);        // the other side starts the second leg
  winLegFor(s, starter);
  assert.deepEqual(matchOf(s.saved, t.matchId).legs, starter === 0 ? [2, 0] : [0, 2]);
  assert.deepEqual(visitsOf(s.saved, t.matchId), [legOf(starter, starter), legOf(starter, 1 - starter)]);
  assert.deepEqual(plain(s.fenster.TournamentStore.load().visits[t.matchId]), visitsOf(s.saved, t.matchId));
});

test('a bust and a checkout with one dart are kept as such', opt, () => {
  const t = stored({ start: 301, out: 'single' });
  const s = load(t);
  const starter = s.T.dranIdx;
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  [T20, T20, T20].forEach((d) => s.T.dart({ ...d }));   // 121 left: bust
  s.T.frageOk();
  runTimers(s);
  visit(s, [ONE, ONE, ONE]);
  visit(s, [T20, T20, { n: 0, m: 0 }]); visit(s, [ONE, ONE, ONE]);   // 1 left
  s.T.dart({ ...ONE });
  s.T.frageOk();
  runTimers(s);
  assert.deepEqual(visitsOf(s.saved, t.matchId), [[starter, 1, 180, 3, -1, 3, 120, 3, 1]]);
});

test('a visit taken back and thrown again is in the history as it was thrown last', opt, () => {
  const t = stored();
  const s = load(t);
  const starter = s.T.dranIdx;
  visit(s, [T20, T20, T20]);
  s.elemente.btnUndo.onclick(); s.elemente.btnUndo.onclick(); s.elemente.btnUndo.onclick(); s.elemente.btnUndo.onclick();
  assert.deepEqual(read(s, REST), [501, 501], 'the visit is gone');
  winLegFor(s, starter);
  assert.deepEqual(visitsOf(s.saved, t.matchId), [legOf(starter, starter)]);
});

test('a checkout taken back at the end of the match leaves only what was thrown after it', opt, () => {
  const t = stored();
  const s = load(t);
  const starter = s.T.dranIdx;
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  [T20, T19, D12].forEach((d) => s.T.dart({ ...d }));
  vm.runInContext('frageKorr(); zurueck()', s.fenster);   // CORRECT on the question, then back
  s.T.dart({ ...ONE });
  s.T.aufnahmeEnde(true);   // 23 left
  visit(s, [ONE, ONE, ONE]);
  [{ n: 7, m: 1, x: 0, y: 0 }, { n: 8, m: 2, x: 0, y: 0 }].forEach((d) => s.T.dart(d));
  s.T.frageOk();
  runTimers(s);
  assert.equal(matchOf(s.saved, t.matchId).status, 'done');
  assert.deepEqual(visitsOf(s.saved, t.matchId), [[starter, 2, 180, 3, 180, 3, 118, 3, 23]]);
});

test('a result corrected on the tournament page loses the visits of that match, and only those', opt, () => {
  const t = stored();
  const s = load(t);
  const winner = winLeg(s);
  const { Tournament, TournamentStore } = s.fenster;
  const cup = TournamentStore.load();
  const other = Tournament.enterResult(cup.state, cup.state.matches.find((m) => m.status === 'open').id, [1, 0]);
  assert.equal(TournamentStore.save({ ...cup, state: other }), true);
  assert.equal(visitsOf(s.saved, t.matchId).length, 1, 'another result leaves them');
  assert.equal(TournamentStore.save({ ...cup, state: Tournament.correct(other, t.matchId, winner === 0 ? [0, 1] : [1, 0]) }), true);
  assert.equal(visitsOf(s.saved, t.matchId), undefined);
});

// What the browser held in the middle of a match, written by the page before it kept any visits
function before() {
  const speicher = Object.fromEntries(Object.entries(STORED).map(([key, value]) => [key, JSON.stringify(value)]));
  // The stored running game is only taken up for a limited time
  speicher[RUNNING] = JSON.stringify({ ...STORED[RUNNING], saved: Date.now() });
  return { matchId: MATCH_ID, speicher, suche: '?turnier=' + MATCH_ID };
}

test('a match begun before the update goes on where it stood and gets the visits of all its legs', opt, () => {
  const t = before();
  const old = tournament(t.speicher);
  const s = load(t);
  assert.deepEqual(read(s, REST), [439, 380]);
  assert.deepEqual(plain(s.fenster.TournamentStore.load().state), old.state, 'nothing of the tournament is lost');
  assert.equal(s.T.dranIdx, 1);
  visit(s, [ONE, ONE, ONE]);   // 377
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);   // 259, 374
  visit(s, [T20, T20, T19]); visit(s, [ONE, ONE, ONE]);   // 82, 371
  s.T.dart({ ...T14 }); s.T.dart({ ...D20 });
  s.T.frageOk();
  runTimers(s);
  assert.deepEqual(matchOf(s.saved, t.matchId).legs, [2, 0]);
  assert.deepEqual(visitsOf(s.saved, t.matchId), [
    [0, 3, 180, 3, 180, 3, 141],
    [1, 2, 121, 62, 3, 180, 3, 177, 3, 82],
  ]);
  const { stats, title } = tournament(s.saved);
  assert.equal(title, old.title);
  for (const [id, lines] of Object.entries(old.stats)) assert.deepEqual(stats[id], lines, id);
});

test('the own settings and the own player list are left as they were', opt, () => {
  const first = load();
  first.fenster.localStorage.setItem('unrelated', '1');
  vm.runInContext('EINST.start = 301; EINST.legs = 7; einstSpeichern(); D.profile[0].name = "Own"; speichern()', first.fenster);
  const own = { ...first.saved };
  assert.ok(Object.keys(own).some((k) => k !== 'unrelated'), 'the page stores settings and players');
  const t = stored({ extra: own });
  const s = load(t);
  s.T.speichern(); s.T.einstSpeichern();
  winLeg(s);
  for (const [key, value] of Object.entries(own)) assert.equal(s.saved[key], value, key);
  // the tournament and, as for every finished game, the queue of games to send
  assert.deepEqual(Object.keys(s.saved).filter((k) => !(k in own)).sort(), [SLOT, 'tjkonto.queue']);
});

test('the end of the match stores legs, highest finish and 180s exactly once', opt, () => {
  const t = stored();
  const s = load(t);
  const winner = winLeg(s);
  const match = matchOf(s.saved, t.matchId);
  assert.equal(match.status, 'done');
  assert.deepEqual(match.legs, winner === 0 ? [1, 0] : [0, 1]);
  const lines = tournament(s.saved).stats[t.matchId];
  assert.deepEqual(lines[winner], { high: 141, max180: 2 });
  assert.deepEqual(lines[1 - winner], { high: 0, max180: 0 });
  assert.equal(s.saved[RUNNING], undefined, 'no stored running game is left');
  const before = s.saved[SLOT];
  s.back();
  assert.deepEqual(s.replaced, ['/turnier']);
  // Reload or the back button: the match is over, the page only leaves
  const again = load({ speicher: s.saved, suche: t.suche });
  assert.deepEqual(again.replaced, ['/turnier']);
  assert.equal(again.T.spielLaeuft, false);
  assert.equal(again.saved[SLOT], before);
});

test('the title of the tournament survives the stored result', opt, () => {
  const t = stored();
  t.speicher[SLOT] = JSON.stringify({ ...tournament(t.speicher), title: 'Freitagsrunde' });
  const s = load(t);
  winLeg(s);
  assert.equal(matchOf(s.saved, t.matchId).status, 'done');
  assert.equal(tournament(s.saved).title, 'Freitagsrunde');
});

test('a normal game that was left running is still there after a tournament match', opt, () => {
  const normal = load();
  normal.elemente.sLos.onclick();
  visit(normal, [T20]);
  const kept = normal.saved['od-spiel-v1-x01'];
  assert.ok(kept, 'the normal game is stored');
  const t = stored({ extra: normal.saved });
  const s = load(t);
  winLeg(s);
  assert.equal(s.saved['od-spiel-v1-x01'], kept);
});

test('reload in the middle of the match keeps it running and restores the score', opt, () => {
  const t = stored();
  const s = load(t);
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  const scores = read(s, REST);
  assert.equal(matchOf(s.saved, t.matchId).status, 'running');
  const again = load({ speicher: s.saved, suche: t.suche });
  assert.equal(again.T.spielLaeuft, true);
  assert.deepEqual(read(again, REST), scores);
});

test('the stored game of an earlier start of the same match is not restored', opt, () => {
  const t = stored();
  const s = load(t);
  visit(s, [T20, T20, T20]);
  const changed = tournament(s.saved);
  changed.state.matches.find((m) => m.id === t.matchId).startedAt = 2000;
  const again = load({ speicher: { ...s.saved, [SLOT]: JSON.stringify(changed) }, suche: t.suche });
  assert.deepEqual(read(again, REST), [501, 501]);
});

test('a result that cannot be stored is said so and can be stored again', opt, () => {
  const t = stored();
  let full = false;
  const s = load({ ...t, full: (key) => full && key === SLOT });
  full = true;
  winLeg(s);
  assert.equal(matchOf(s.saved, t.matchId).status, 'running');
  assert.equal(s.notes[0].textContent, 'Ergebnis nicht gespeichert. Speicher voll oder gesperrt.');
  assert.equal(s.elemente.stNeu.textContent, 'ERNEUT SPEICHERN');
  s.back();
  assert.deepEqual(s.replaced, [], 'the page stays while the result is not stored');
  full = false;
  s.back();
  assert.equal(matchOf(s.saved, t.matchId).status, 'done');
  assert.deepEqual(s.replaced, ['/turnier']);
});

test('an unknown, not running or ended match leads back to the tournament', opt, () => {
  const t = stored();
  for (const [speicher, suche] of [[t.speicher, '?turnier=nope'], [t.speicher, '?turnier='], [{}, t.suche], [{ [SLOT]: 'broken' }, t.suche]]) {
    const s = load({ speicher, suche });
    assert.deepEqual(s.replaced, ['/turnier'], suche);
    assert.equal(s.T.spielLaeuft, false);
  }
});

test('names with markup characters are played without them, so the running game stays readable', opt, () => {
  const t = stored({ names: ['<b>Alex', 'Robin>'] });
  const s = load(t);
  assert.deepEqual(plain(s.T.runde.map((p) => p.name)).sort(), ['Robin', 'bAlex']);
  visit(s, [T20]);
  const again = load({ speicher: s.saved, suche: t.suche });
  assert.deepEqual(read(again, REST), read(s, REST));
});

test('without ?turnier the page is a normal game', opt, () => {
  const t = stored();
  const s = load({ speicher: t.speicher });
  assert.equal(s.T.spielLaeuft, false, 'setup as usual');
  assert.equal(s.fenster.document.documentElement.classList.contains('cup-match'), false);
  assert.deepEqual(s.replaced, []);
  assert.equal(s.saved[SLOT], t.speicher[SLOT]);
});

const QUEUE = 'tjkonto.queue';
const reported = (s) => JSON.parse(s.saved[QUEUE] || '[]');
// Own settings that differ from the rules of a tournament match in every value
function ownSettings() {
  const page = load();
  vm.runInContext("EINST.start = 301; EINST.out = 'single'; EINST.legs = 7; einstSpeichern()", page.fenster);
  return { ...page.saved };
}
const rulesOf = (game) => [game.modus, game.einstellungen.start, game.einstellungen.out, game.einstellungen.legs];

test('a tournament match is reported to the account with the rules of the match, not the own ones', opt, () => {
  const s = load(stored({ extra: ownSettings() }));
  winLeg(s);
  assert.deepEqual(reported(s).map(rulesOf), [['501 DOUBLE-OUT', 501, 'double', 1]]);
});

test('a normal game is still reported with the own settings', opt, () => {
  const s = load({ speicher: ownSettings() });
  s.elemente.sLos.onclick();
  visit(s, [T20]);
  s.endGame();
  assert.equal(s.elemente.stat.hidden, false, 'the statistics are shown');
  assert.deepEqual(s.replaced, []);
  assert.deepEqual(reported(s).map(rulesOf), [['301 SINGLE-OUT', 301, 'single', 7]]);
});

test('ending a running tournament match leads back without a report, so it is counted once when it is finished', opt, () => {
  const t = stored();
  const session = {};
  const s = load({ ...t, session });
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  s.elemente.btnEinst.onclick();
  s.elemente.eRaus.onclick();
  assert.equal(s.elemente.einst.classList.contains('an'), false, 'the settings close');
  assert.deepEqual(s.replaced, [], 'the question comes first');
  s.elemente.verlJa.onclick();
  assert.deepEqual(s.replaced, ['/turnier']);
  assert.deepEqual(reported(s), []);
  assert.equal(matchOf(s.saved, t.matchId).status, 'running');
  const again = load({ speicher: s.saved, suche: t.suche, session });
  visit(again, [T20, T20, T20]); visit(again, [ONE, ONE, ONE]);
  [T20, T19, D12].forEach((d) => again.T.dart({ ...d }));
  again.T.frageOk();
  const games = reported(again);
  assert.equal(games.length, 1);
  assert.equal(games[0].wuerfe.length, 15);
  assert.equal(games[0].aufnahmen.length, 5);
  assert.deepEqual(games[0].spieler.map((p) => [p.ergebnis.darts, p.ergebnis.punkte, p.ergebnis.legs_gewonnen]).sort(), [[6, 6, 0], [9, 501, 1]]);
});

test('after the match the end button shows the statistics again and an unsaved result can still be stored', opt, () => {
  const t = stored();
  let full = false;
  const s = load({ ...t, full: (key) => full && key === SLOT });
  full = true;
  winLeg(s);
  s.elemente.stat.hidden = true;
  s.endGame();
  assert.equal(s.elemente.stat.hidden, false);
  assert.deepEqual(s.replaced, []);
  assert.equal(reported(s).length, 1);
  full = false;
  s.back();
  assert.equal(matchOf(s.saved, t.matchId).status, 'done');
});

// A stored running game that passes every check of the store and still cannot be restored
function brokenRunningGame() {
  const t = stored();
  const s = load(t);
  visit(s, [T20]);
  const entry = JSON.parse(s.saved[RUNNING]);
  entry.state.dran = 7;
  return { ...t, speicher: { ...s.saved, [RUNNING]: JSON.stringify(entry) } };
}

test('a stored game that can neither be restored nor removed reloads the page only once', opt, () => {
  const t = brokenRunningGame();
  const session = {};
  const pages = [1, 2, 3].map(() => load({ ...t, session, stuck: (key) => key === RUNNING }));
  assert.deepEqual(pages.map((p) => p.reloads.length), [1, 0, 0]);
  assert.deepEqual(pages.map((p) => p.replaced), [[], ['/turnier'], ['/turnier']]);
});

test('without a usable sessionStorage a broken stored game leads back to the tournament without a reload', opt, () => {
  const s = load({ ...brokenRunningGame(), session: null, stuck: (key) => key === RUNNING });
  assert.equal(s.reloads.length, 0);
  assert.deepEqual(s.replaced, ['/turnier']);
});

test('after a broken stored game was dropped, the next broken one gets its reload again', opt, () => {
  const t = brokenRunningGame();
  const session = {};
  const first = load({ ...t, session });
  assert.equal(first.reloads.length, 1);
  const second = load({ speicher: first.saved, suche: t.suche, session });
  assert.equal(second.T.spielLaeuft, true, 'starts afresh');
  assert.equal(load({ ...t, session }).reloads.length, 1);
});

test('a tournament that cannot be read when the match ends counts as not stored', opt, () => {
  const t = stored();
  let locked = false;
  const s = load({ ...t, locked: (key) => locked && key === SLOT });
  locked = true;
  winLeg(s);
  assert.equal(s.elemente.stNeu.textContent, 'ERNEUT SPEICHERN');
  s.back();
  assert.deepEqual(s.replaced, []);
  locked = false;
  s.back();
  assert.equal(matchOf(s.saved, t.matchId).status, 'done');
  assert.deepEqual(s.replaced, ['/turnier']);
});

test('a match that is no longer open when it ends needs no saving', opt, () => {
  // Another tab may have removed the tournament or entered the result meanwhile
  const removed = ({ TournamentStore }) => { TournamentStore.clear(); };
  const entered = ({ Tournament, TournamentStore }, id) => {
    const cup = TournamentStore.load();
    TournamentStore.save({ state: Tournament.finish(cup.state, id, [1, 0], 2000), stats: cup.stats });
  };
  for (const change of [removed, entered]) {
    const t = stored();
    const s = load(t);
    change(s.fenster, t.matchId);
    winLeg(s);
    assert.equal(s.notes.length, 0, change.name);
    assert.equal(s.saved[RUNNING], undefined, change.name);
    s.back();
    assert.deepEqual(s.replaced, ['/turnier'], change.name);
  }
});

test('the stored running game is kept until the result is stored', opt, () => {
  const t = stored();
  let full = false;
  const s = load({ ...t, full: (key) => full && key === SLOT });
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  const scores = read(s, REST);
  full = true;
  visit(s, [T20, T20, T20]); visit(s, [ONE, ONE, ONE]);
  [T20, T19, D12].forEach((d) => s.T.dart({ ...d }));
  s.T.frageOk();
  assert.equal(s.elemente.stNeu.textContent, 'ERNEUT SPEICHERN');
  // The page is closed before the result could be stored: the match goes on where it was
  const again = load({ speicher: s.saved, suche: t.suche });
  assert.notDeepEqual(read(again, REST), [501, 501]);
  assert.notDeepEqual(read(again, REST), scores);
  full = false;
  s.back();
  assert.equal(s.saved[RUNNING], undefined, 'stored now, so the running game goes');
});

test('long names are cut to the length of the player list and two alike stay apart', opt, () => {
  const long = 'Maximiliane Alexandra von Hohenstein';
  const t = stored({ names: [long, 'Maximiliane Alexandra von Hagen'] });
  const s = load(t);
  const names = plain(s.T.runde.map((p) => p.name));
  assert.ok(names.every((name) => name.length <= 24), String(names));
  assert.equal(new Set(names).size, 2, String(names));
  assert.ok(names.includes(long.slice(0, 24).trimEnd()), String(names));
  visit(s, [T20]);
  assert.deepEqual(read(load({ speicher: s.saved, suche: t.suche }), REST), read(s, REST));
});

// Half an emoji is no valid text: the API refuses the whole game for it
test('a long name with an emoji at the limit is cut between characters, also with the number that tells two apart', opt, () => {
  const a = (n) => 'A'.repeat(n), emoji = '\u{1F3AF}';
  for (const [names, shown] of [
    [[a(22) + emoji, 'Robin'], [a(22) + emoji, 'Robin']],
    [[a(23) + emoji, 'Robin'], [a(23), 'Robin']],
    [[a(23) + emoji, a(23) + emoji], [a(23), a(22) + ' 2']],
    [[a(20) + emoji + 'BB', a(20) + emoji + 'BB'], [a(20) + emoji + 'BB', a(20) + emoji + ' 2']],
    [[a(21) + emoji + 'B', a(21) + emoji + 'B'], [a(21) + emoji + 'B', a(21) + ' 2']],
  ]) {
    const t = stored({ names });
    const s = load(t);
    assert.deepEqual(plain(s.T.runde.map((p) => p.name)).sort(), [...shown].sort());
    visit(s, [T20]);
    assert.deepEqual(read(load({ speicher: s.saved, suche: t.suche }), REST), read(s, REST));
  }
});

test('a name made of markup characters only gets the stand-in name', opt, () => {
  for (const [names, shown] of [[['<>', 'Robin'], ['Robin', 'Spieler']], [['< >', 'Robin'], ['Robin', 'Spieler']], [['<>', '><'], ['Spieler', 'Spieler 2']]]) {
    const t = stored({ names });
    const s = load(t);
    assert.deepEqual(plain(s.T.runde.map((p) => p.name)).sort(), shown);
    visit(s, [T20]);
    assert.deepEqual(read(load({ speicher: s.saved, suche: t.suche }), REST), read(s, REST));
  }
});
