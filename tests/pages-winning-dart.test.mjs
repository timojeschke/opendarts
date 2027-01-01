// The winning dart does not end the game by itself: a green band asks for OK (button, Enter, takeout); KORRIGIEREN changes the dart.
// Win count, end band, the report to the account and the deletion of the stored game follow OK. A bot needs no OK. Real page code (tests/seite-lauf.mjs, dummy DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ get G(){return G}, get runde(){return runde}, get dranIdx(){return dranIdx}, set dranIdx(v){dranIdx=v}, get sieger(){return sieger},
  get gesperrt(){return gesperrt}, get GS(){return GS}, get EINST(){return EINST}, said:[], tones:0, bmZustand, bmUebernehmen, dart, zurueck, korrigieren, botStopp, zeigen, statistikZeigen, set boardDa(v){boardDa=v} };
sage=(t)=>{ __T.said.push(t) }; ton=()=>{ __T.tones++ };`;
const field = (name, number, multiplier) => ({ segment: { name, number, bed: multiplier === 2 ? 'Double' : multiplier === 3 ? 'Triple' : 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const board = (throws, status = 'Throw') => ({ running: true, status, numThrows: throws.length, throws });
const single = (n) => ({ n, m: 1 });

// Each way to win: the settings, the state one visit before the end, the seat that throws and the darts of the deciding visit
const WINS = {
  atc: { page: 'atc', key: 'tjatc.v1', seat: 0, title: /Sieg\. Ann</, prepare: (T) => { T.runde[0].s.pos = 20; }, darts: [['25', 25, 1]] },
  killer: { page: 'killer', key: 'tjkiller.v1', seat: 0, title: /Sieg\. Ann</,
    prepare: (T) => { T.runde[0].zahl = 1; T.runde[1].zahl = 2; T.runde[0].killer = true; T.runde[1].leben = 1; }, darts: [['S2', 2, 1]] },
  'shanghai bonus': { page: 'shanghai', key: 'tjshanghai.v1', seat: 0, title: /Shanghai\./, prepare: () => {}, darts: [['S1', 1, 1], ['D1', 1, 2], ['T1', 1, 3]] },
  'shanghai last round': { page: 'shanghai', key: 'tjshanghai.v1', seat: 1, title: /Sieg\. Ben</, prepare: (T) => { T.GS.runde = 7; }, darts: [['S7', 7, 1], ['S7', 7, 1], ['S7', 7, 1]] },
  'baseball last inning': { page: 'baseball', key: 'tjbaseball.v1', seat: 1, title: /Sieg\. Ben</, prepare: (T) => { T.GS.inning = 9; }, darts: [['S9', 9, 1], ['S9', 9, 1], ['S9', 9, 1]] },
};

function load(page, { storage = {}, key, start = true, camera = false, bot = -1, search = '' } = {}) {
  const band = { innerHTML: '', className: '' };
  band.insertAdjacentHTML = (_, html) => Object.assign(band, { innerHTML: band.innerHTML + html });
  const session = {}, leaving = [], shown = [];
  const s = ladeSeite({
    datei: `${page}.html`, pfad: `/${page}`, suche: search, ende: ENDE, elemente: { stat: element({ hidden: true }), ergBand: element(band) },
    fenster: {
      sessionStorage: { getItem: (k) => (k in session ? session[k] : null), setItem: (k, v) => { session[k] = String(v); }, removeItem: (k) => { delete session[k]; } },
      addEventListener: (type, fn) => { if (type === 'pagehide') leaving.push(fn); if (type === 'pageshow') shown.push(fn); },
    },
    speicher: { [key]: JSON.stringify({ mit: [0, 1], profile: [{ name: 'Ann', siege: 0 }, { name: 'Ben', siege: 0 }] }), ...storage },
    vorher: (win) => {
      vm.runInContext(lies('assets/spielstand.js'), win, { filename: 'assets/spielstand.js' });
    },
  });
  s.elemente.btnNext.click = () => s.klick('btnNext');   // Enter and the band's OK click the button
  if (camera) { s.T.boardDa = true; s.T.bmUebernehmen(board([])); }
  if (start) { s.elemente.sLos.onclick(); if (bot >= 0) s.T.runde[bot].bot = true; }
  const leave = (persisted = false) => { for (const fn of leaving) fn({ persisted }); };
  const comeBack = (persisted = true) => { for (const fn of shown) fn({ persisted }); };
  // what this page has handed to the account: per report who of the players won
  const before = new Set(queued(storage).map((d) => d.id));
  const records = () => queued(s.ls).filter((d) => !before.has(d.id));
  return { ...s, band, records, leave, comeBack, get reports() { return records().map((d) => d.spieler.map((p) => !!p.ergebnis.sieg)); } };
}
const queued = (ls) => JSON.parse(ls['tjkonto.queue'] || '[]');

// The game one visit before its end, the deciding seat to throw
function ready(name, options = {}) {
  const way = WINS[name], { page, key } = way;
  const g = load(page, { key, ...options });
  g.T.dranIdx = way.seat;
  way.prepare(g.T);
  return Object.assign(g, { way });
}
function throwWin(g) {
  const camera = [];
  for (const [n, number, multiplier] of g.way.darts) {
    if (g.camera) { camera.push(field(n, number, multiplier)); g.T.bmZustand(board([...camera])); } else g.T.dart({ n: number, m: multiplier });
  }
}
const wins = ({ ls, way }) => JSON.parse(ls[way.key]).profile.map((p) => p.siege);
const none = [0, 0];
const one = (g) => (g.way.seat === 0 ? [1, 0] : [0, 1]);
const stored = ({ ls, way: { page } }) => ls[`od-spiel-v1-${page}`];
const drop = ({ ls, way: { page } }) => { delete ls[`od-spiel-v1-${page}`]; };   // the page deletes the stored game
const press = (g, id) => g.eigenschaften.erg.onclick({ target: { closest: () => ({ id }) }, stopPropagation() {} });
const runTimers = (g) => { for (const t of g.timer.slice()) if (!t.aus && t.ms <= 5000) { t.aus = true; t.f(); } };
const winner = (g) => [one(g).map(Boolean)];   // one report, the deciding seat won
const nobody = [[false, false]];
const open = (g, message) => {
  assert.deepEqual(g.reports, [], 'nothing reported while the end is open');
  assert.equal(g.T.sieger, null, message);
  assert.deepEqual(wins(g), none, 'no win in the profile before OK');
};
const asks = (g, hint = /OK ZUM WEITERMACHEN/) => {
  assert.equal(g.band.className, 'band ok', 'the green band');
  assert.match(g.band.innerHTML, g.way.title);
  assert.match(g.band.innerHTML, hint);
  assert.match(g.band.innerHTML, /id="fKorr">KORRIGIEREN<.*id="fWeiter" class="ja">OK</);
};
const decided = (g) => {
  assert.ok(g.T.sieger, 'the game is over');
  assert.deepEqual(wins(g), one(g));
  assert.equal(stored(g), undefined, 'no stored game is left');
  runTimers(g);
  assert.match(g.band.innerHTML, /id="fNeu">NEUES SPIEL<.*id="fOk" class="ja">STATISTIK</);
  press(g, 'fOk');
  assert.deepEqual(g.reports, winner(g), 'reported once, as won');
};

for (const name of Object.keys(WINS)) {
  test(`${name}: the winning dart asks, it does not end the game`, opt, () => {
    const g = ready(name);
    throwWin(g);
    open(g, 'still running');
    asks(g);
    assert.equal(g.T.gesperrt, false, 'the takeout must still be heard');
    runTimers(g);
    asks(g);
  });

  test(`${name}: OK decides the game, once`, opt, () => {
    const g = ready(name);
    throwWin(g);
    open(g, 'not before the OK');
    asks(g);
    press(g, 'fWeiter');
    decided(g);
    g.klick('btnNext');
    g.taste('Enter');
    assert.deepEqual(wins(g), one(g), 'counted exactly once');
  });

  test(`${name}: Enter counts as OK`, opt, () => {
    const g = ready(name);
    throwWin(g);
    open(g, 'not before the OK');
    asks(g);
    g.taste('Enter');
    decided(g);
  });

  test(`${name}: pulling the darts counts as OK`, opt, () => {
    const g = ready(name, { camera: true });
    g.camera = true;
    throwWin(g);
    open(g, 'waits for the takeout');
    asks(g, /PFEILE ZIEHEN ODER OK/);
    g.T.bmZustand(board([], 'Takeout'));
    decided(g);
  });

  test(`${name}: KORRIGIEREN turns the winning dart into another throw`, opt, () => {
    const g = ready(name);
    throwWin(g);
    const count = g.T.G.aufnahme.length;
    g.band.innerHTML = '';
    press(g, 'fKorr');
    g.T.korrigieren(count - 1, { n: 0, m: 0 });
    g.klick('btnNext');   // OK of the correction
    open(g, 'the corrected dart does not decide');
    assert.equal(g.T.G.aufnahme[count - 1].n, 0);
    assert.equal(g.T.G.aufnahme.length, count);
    // Only a visit that ends the game anyway (last round) still shows the winning band
    if (!name.includes('last')) assert.doesNotMatch(g.band.innerHTML, /fKorr/);
    if (name === 'atc' || name === 'killer') {
      g.T.dart(single(5));
      assert.equal(g.T.G.aufnahme.length, count + 1, 'no question is left that swallows the next dart');
      g.klick('btnUndo');
    }
    g.T.korrigieren(count - 1, { n: g.way.darts[g.way.darts.length - 1][1], m: g.way.darts[g.way.darts.length - 1][2] });
    g.klick('btnNext');
    open(g, 'the winning field again asks again');
    asks(g);
  });

  test(`${name}: reload while the band is open keeps the question, OK counts once`, opt, () => {
    const g = ready(name);
    throwWin(g);
    assert.ok(stored(g), 'the winning dart is stored');
    const { ls: kept, way } = g, { page, key } = way;
    const back = Object.assign(load(page, { key, start: false, storage: { ...kept } }), { way });
    open(back, 'not decided by the reload');
    asks(back);
    back.klick('btnNext');
    decided(back);
    const { ls: left } = back;
    const again = load(page, { key, start: false, storage: { ...left } });
    assert.equal(again.T.sieger, null);
    assert.deepEqual(wins({ ...again, way }), one(g), 'not counted again after another reload');
  });

  test(`${name}: statistics and back shows the question again`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.T.statistikZeigen();
    g.klick('stWeiter');
    open(g, 'the statistics decide nothing');
    asks(g);
  });

  test(`${name}: a bot confirms itself`, opt, () => {
    const g = ready(name, { bot: WINS[name].seat });
    g.T.botStopp();
    for (const [, number, multiplier] of g.way.darts) g.T.dart({ n: number, m: multiplier }, true);
    // In the last round the bot ends its visit itself, after the visit band
    if (name.includes('last')) { g.fenster.botZug(); runTimers(g); runTimers(g); }
    assert.ok(g.T.sieger, 'no question for a bot');
    assert.doesNotMatch(g.band.innerHTML, /fKorr/);
    g.T.statistikZeigen();
    assert.deepEqual(g.reports, winner(g));
  });
}

// The account is told about a game once: with its winner, or as unfinished when it is given up
for (const name of Object.keys(WINS)) {
  test(`${name}: statistics while asking report nothing, the OK reports the win once`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.T.statistikZeigen();
    open(g, 'still asking');
    g.klick('stWeiter');
    press(g, 'fWeiter');
    assert.deepEqual(g.reports, winner(g), 'the owed report goes out with the OK');
    g.T.statistikZeigen();
    assert.deepEqual(g.reports, winner(g), 'not reported again');
  });

  test(`${name}: a new game from the statistics without OK reports the old one once, unfinished`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.T.statistikZeigen();
    g.klick('stNeu');
    assert.deepEqual(g.reports, [], 'the new game has not started yet');
    g.elemente.sLos.onclick();
    assert.deepEqual(g.reports, nobody);
    g.leave();
    assert.deepEqual(g.reports, nobody, 'nothing more for the old game');
  });

  test(`${name}: a cancelled new game keeps the question, also over a reload`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.T.statistikZeigen();
    g.klick('stNeu');
    g.fenster.setupZu();
    open(g, 'still asking');
    asks(g);
    const { ls: kept, way } = g, { page, key } = way;
    const back = Object.assign(load(page, { key, start: false, storage: { ...kept } }), { way });
    asks(back);
  });

  test(`${name}: leaving through the statistics keeps the question`, opt, () => {
    const g = ready(name);
    throwWin(g);
    drop(g);   // the leave dialog deletes the game before it shows the statistics
    g.T.statistikZeigen();
    assert.ok(stored(g), 'stored again');
    g.leave();
    assert.deepEqual(g.reports, [], 'a reload or a closed tab: the game is still there');
    const { ls: kept, way } = g, { page, key } = way;
    const back = Object.assign(load(page, { key, start: false, storage: { ...kept } }), { way });
    asks(back);
  });

  test(`${name}: leaving for good after the statistics reports the game once, unfinished`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.T.statistikZeigen();
    drop(g);   // a link to another page deletes the game
    g.leave();
    g.leave();
    assert.deepEqual(g.reports, nobody);
  });

  test(`${name}: an owed report carries the settings of its game, not those chosen for the next`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.T.statistikZeigen();
    g.klick('stNeu');
    g.T.EINST.changedAfterwards = 'yes';
    g.elemente.sLos.onclick();
    assert.deepEqual(g.reports, nobody);
    assert.equal(g.records()[0].einstellungen.changedAfterwards, undefined);
  });

  test(`${name}: an owed report is not lost with a closed tab`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.T.statistikZeigen();
    g.leave();
    const { ls: kept, way } = g, { page, key } = way;
    const back = Object.assign(load(page, { key, start: false, storage: { ...kept } }), { way });
    drop(back);   // NEW GAME in the question of the reopened page
    back.elemente.sLos.onclick();
    assert.deepEqual(back.reports, nobody);
  });

  test(`${name}: back from the page cache after leaving for good, the page starts over`, opt, () => {
    const g = ready(name);
    let reloads = 0;
    g.fenster.location.reload = () => { reloads++; };
    throwWin(g);
    g.T.statistikZeigen();
    g.leave(true);
    g.comeBack();
    assert.equal(reloads, 0, 'the game is still there: nothing was reported');
    drop(g);
    g.leave(true);
    g.comeBack(false);
    assert.equal(reloads, 0, 'a first load is not a return');
    g.comeBack();
    assert.equal(reloads, 1);
    assert.deepEqual(g.reports, nobody);
  });

  test(`${name}: statistics while a winning correction is open report nothing`, opt, () => {
    const g = ready(name);
    throwWin(g);
    const [, number, multiplier] = g.way.darts[g.way.darts.length - 1];
    press(g, 'fKorr');
    g.T.korrigieren(g.T.G.aufnahme.length - 1, { n: number, m: multiplier });
    g.T.statistikZeigen();
    open(g, 'the correction is still open');
    g.klick('stWeiter');
    g.klick('btnNext');   // OK of the correction
    asks(g);
    press(g, 'fWeiter');
    assert.deepEqual(g.reports, winner(g));
  });

  test(`${name}: pulling the darts while KORRIGIEREN is open counts nothing and asks again`, opt, () => {
    const g = ready(name, { camera: true });
    g.camera = true;
    throwWin(g);
    const thrown = JSON.stringify(g.T.G.aufnahme), seat = g.T.dranIdx;
    press(g, 'fKorr');
    g.T.bmZustand(board([], 'Takeout'));
    open(g, 'the takeout decides nothing');
    asks(g);   // the darts are out: the band asks for OK
    assert.equal(JSON.stringify(g.T.G.aufnahme), thrown, 'no dart added or lost');
    assert.equal(g.T.dranIdx, seat);
    g.T.bmZustand(board([field('S5', 5, 1)]));   // the next dart does not count, its takeout decides
    open(g, 'still asking');
    g.T.bmZustand(board([], 'Takeout'));
    decided(g);
  });

  test(`${name}: a throw after KORRIGIEREN and pulling is not stuck`, opt, () => {
    const g = ready(name, { camera: true });
    g.camera = true;
    throwWin(g);
    const count = g.T.G.aufnahme.length;
    press(g, 'fKorr');
    g.T.bmZustand(board([], 'Takeout'));
    g.klick('btnMiss');   // the choice is closed: a miss is a throw now, not a correction
    assert.equal(g.T.G.aufnahme.length, count, 'and it does not count while the question is open');
    press(g, 'fKorr');
    g.klick('btnMiss');
    assert.equal(g.T.G.aufnahme[count - 1].n, 0, 'the correction works again');
  });

  test(`${name}: Escape after KORRIGIEREN brings the question back`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.band.innerHTML = '';
    press(g, 'fKorr');
    g.taste('Escape');
    asks(g);
    open(g, 'still asking');
  });

  test(`${name}: a second Enter opens the statistics, the end band does not cover them`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.taste('Enter');
    g.taste('Enter');
    assert.equal(g.elemente.stat.hidden, false, 'statistics open');
    g.band.innerHTML = '';
    runTimers(g);
    assert.doesNotMatch(g.band.innerHTML, /fNeu/);
    g.klick('stNeu');
    g.fenster.setupZu();
    assert.match(g.band.innerHTML, /fNeu/, 'the end band comes after closing');
    assert.deepEqual(g.reports, winner(g));
  });
}

// Once decided the game is reported by itself, whatever the player does next
for (const name of Object.keys(WINS)) {
  const won = () => { const g = ready(name); throwWin(g); press(g, 'fWeiter'); return g; };

  test(`${name}: the OK reports the win, NEW GAME on the end band adds nothing`, opt, () => {
    const g = won();
    assert.deepEqual(g.reports, winner(g), 'reported with the decision');
    runTimers(g);
    press(g, 'fNeu');
    g.elemente.sLos.onclick();
    assert.deepEqual(g.reports, winner(g));
  });

  test(`${name}: statistics after the win add no report`, opt, () => {
    const g = won();
    g.T.statistikZeigen();
    g.T.statistikZeigen();
    assert.deepEqual(g.reports, winner(g));
  });

  test(`${name}: a page closed right after the win has reported it`, opt, () => {
    const g = won();
    g.leave();
    assert.deepEqual(g.reports, winner(g));
  });

  test(`${name}: statistics before the end band keep the call-out, once, without the band`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.taste('Enter');
    const said = g.T.said.length, tones = g.T.tones;
    g.taste('Enter');
    g.band.innerHTML = '';
    assert.equal(g.T.said.length, said + 1);
    assert.match(g.T.said[said], /^Game shot/);
    assert.equal(g.T.tones, tones + 1);
    runTimers(g);
    g.klick('stNeu');
    g.fenster.setupZu();
    g.T.statistikZeigen();
    assert.equal(g.T.said.filter((s) => s.startsWith('Game shot')).length, 1);
    assert.equal(g.T.tones, tones + 1);
  });

  test(`${name}: statistics after the end band do not repeat the call-out`, opt, () => {
    const g = won();
    runTimers(g);
    g.T.statistikZeigen();
    assert.equal(g.T.said.filter((s) => s.startsWith('Game shot')).length, 1);
  });

  test(`${name}: a new game before the end band drops the old call-out`, opt, () => {
    const g = won();
    g.elemente.sLos.onclick();
    const said = g.T.said.length;
    g.T.statistikZeigen();
    assert.equal(g.T.said.length, said);
  });
}

test('atc: a game decided in a preview is not reported', opt, () => {
  const g = load('atc', { key: 'tjatc.v1', start: false, search: '?demo=lauf' });
  g.T.botStopp();
  g.T.dranIdx = 0;
  WINS.atc.prepare(g.T);
  g.T.dart({ n: 25, m: 1 });
  press(g, 'fWeiter');
  assert.ok(g.T.sieger, 'decided by the OK');
  assert.deepEqual(g.reports, []);
});

for (const [page, key] of [['atc', 'tjatc.v1'], ['killer', 'tjkiller.v1'], ['shanghai', 'tjshanghai.v1'], ['baseball', 'tjbaseball.v1']]) {
  test(`${page}: statistics in a game with no end pending report it at once, as before`, opt, () => {
    const g = load(page, { key });
    if (page === 'killer') { g.T.runde[0].zahl = 1; g.T.runde[1].zahl = 2; }
    g.T.dart(single(5));
    g.T.statistikZeigen();
    assert.deepEqual(g.reports, nobody);
  });
}

// The takeout that only closed the choice filled nothing: BACK later does not reopen that visit as a filled one
test('atc: after a takeout that asked again, BACK in the next visit stays with that player', opt, () => {
  const g = ready('atc', { camera: true });
  g.camera = true;
  throwWin(g);
  press(g, 'fKorr');
  g.T.bmZustand(board([], 'Takeout'));
  press(g, 'fKorr');
  g.klick('btnMiss');
  g.klick('btnNext');   // OK of the correction
  g.klick('btnNext');   // the visit is done
  assert.equal(g.T.dranIdx, 1);
  g.klick('btnUndo');
  assert.equal(g.T.dranIdx, 1);
});

// The last round: the visit that decides is full, no further dart belongs to it
for (const name of ['shanghai last round', 'baseball last inning']) {
  test(`${name}: a further dart or MISS changes nothing, AUFNAHME FERTIG decides`, opt, () => {
    const g = ready(name);
    throwWin(g);
    const thrown = JSON.stringify(g.T.G.aufnahme);
    g.T.dart(single(5));
    g.klick('btnMiss');
    open(g, 'still asking');
    asks(g);
    assert.equal(JSON.stringify(g.T.G.aufnahme), thrown);
    g.klick('btnNext');
    decided(g);
  });

  test(`${name}: Escape leaves a choice without covering the band of an open correction`, opt, () => {
    const g = ready(name);
    throwWin(g);
    press(g, 'fKorr');
    g.T.korrigieren(2, { n: 0, m: 0 });
    g.band.innerHTML = '';   // the open correction has taken the band down
    const chips = [0, 1, 2].map(() => ({ querySelector: () => element(), classList: element().classList, dataset: {} }));
    chips[1].closest = () => chips[1];
    g.elemente.wuerfe.children = chips;
    g.eigenschaften.wuerfe.onclick({ target: chips[1] });
    g.taste('Escape');
    assert.equal(g.band.innerHTML, '');
  });

  test(`${name}: BACK takes the third dart back and the game goes on`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.klick('btnUndo');
    g.T.dart(single(5));
    open(g, 'the last dart was replaced');
    assert.equal(g.T.G.aufnahme[2].n, 5);
  });

  test(`${name}: before the last round a fourth dart starts the next visit`, opt, () => {
    const g = load(WINS[name].page, { key: WINS[name].key });
    for (let i = 0; i < 4; i++) g.T.dart(single(5));
    assert.equal(g.T.dranIdx, 1);
    assert.equal(g.T.G.aufnahme.length, 1);
  });
}

// A visit that is still open after the winning dart
for (const name of ['atc', 'killer']) {
  test(`${name}: a further dart while the question is open is not booked and does not decide`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.T.dart(single(5));
    assert.equal(g.T.G.aufnahme.length, 1);
    open(g, 'still asking');
  });

  test(`${name}: BACK takes the winning dart back`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.klick('btnUndo');
    open(g, 'undone');
    assert.equal(g.T.G.aufnahme.length, 0);
    g.T.dart(single(5));
    assert.equal(g.T.G.aufnahme.length, 1, 'the game goes on');
  });

  test(`${name}: choosing the dart and leaving the choice brings the question back`, opt, () => {
    const g = ready(name);
    throwWin(g);
    g.band.className = '';
    const chips = [0, 1, 2].map(() => ({ querySelector: () => element(), classList: element().classList, dataset: {} }));
    chips[0].closest = () => chips[0];
    g.elemente.wuerfe.children = chips;
    g.eigenschaften.wuerfe.onclick({ target: chips[0] });
    g.eigenschaften.wuerfe.onclick({ target: chips[0] });
    asks(g);
  });
}

// A correction makes an earlier dart the winning one: the darts behind it stay until OK, KORRIGIEREN opens the winning dart
for (const name of ['atc', 'killer']) {
  test(`${name}: after a winning correction KORRIGIEREN opens the dart that wins, not the last one`, opt, () => {
    const g = ready(name);
    g.T.dart({ n: 0, m: 0 });
    g.T.dart({ n: 0, m: 0 });
    g.T.korrigieren(0, { n: g.way.darts[0][1], m: g.way.darts[0][2] });
    g.klick('btnNext');   // OK of the correction
    open(g, 'the correction asks, it does not decide');
    asks(g);
    assert.equal(g.T.G.aufnahme.length, 2, 'the dart behind it stays while the question is open');
    g.band.innerHTML = '';
    press(g, 'fKorr');
    g.klick('btnMiss');
    g.klick('btnNext');
    open(g, 'the winning dart was the one corrected');
    assert.equal(g.T.G.aufnahme[0].n, 0);
    assert.doesNotMatch(g.band.innerHTML, /fKorr/);
  });
}

// The band of a lost life is still on its timer when a correction turns that dart into the winning one
test('killer: a pending visit band does not cover the question', opt, () => {
  const g = ready('killer');
  g.T.runde[1].leben = 3;
  for (const dart of [{ n: 0, m: 0 }, { n: 0, m: 0 }, { n: 2, m: 2 }]) g.T.dart(dart);
  assert.doesNotMatch(g.band.innerHTML, /fKorr/, 'one life left, no question yet');
  g.T.korrigieren(1, { n: 2, m: 2 });
  g.klick('btnNext');   // OK of the correction
  open(g, 'the correction asks, it does not decide');
  asks(g);
  runTimers(g);
  asks(g);
});

test('shanghai: a draw in the last round also asks before it ends', opt, () => {
  const g = ready('shanghai last round');
  g.T.runde[0].s.punkte = 21;
  throwWin(g);
  assert.equal(g.T.sieger, null);
  assert.match(g.band.innerHTML, /Unentschieden\./);
  assert.match(g.band.innerHTML, /fKorr/);
  g.klick('btnNext');
  assert.ok(g.T.sieger);
  assert.deepEqual(wins(g), none, 'a draw counts for nobody');
  g.T.statistikZeigen();
  assert.deepEqual(g.reports, nobody);
});

test('baseball: a level last inning goes on without a question', opt, () => {
  const g = ready('baseball last inning');
  g.T.runde[0].s.total = 3;
  throwWin(g);
  assert.doesNotMatch(g.band.innerHTML, /fKorr/);
  g.klick('btnNext');
  assert.equal(g.T.sieger, null);
  assert.equal(g.T.GS.inning, 10);
});
