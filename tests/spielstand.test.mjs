// A running game survives a page reload (assets/spielstand.js plus the block at the end of each of the 15 game pages).
// The real page code runs in the stub-DOM harness (tests/seite-lauf.mjs). A second load with the same localStorage is the reload.
// The compared state is read by one generic snapshot (every state variable that exists on the page), independent of the page's own save code.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const PAGES = ['x01', '121', '61', '100darts', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20'];
const NAMES = ['G', 'GR', 'GS', 'SP', 'FOLGE', 'ZIELE', 'VOR', 'LETZTE', 'AUFNAHMEN', 'TW', 'WUERFE', 'dranIdx', 'rundeNr', 'legNr', 'legStarter', 'LEGLOG', 'SITZ', 'rundeStart', 'RUNDE', 'UNDO', 'BOTS', 'spielLaeuft', 'spielVorbei', 'sieger', 'START'];
// Entry points and one generic snapshot of all state variables that exist on the page
const ENDE = `\n;globalThis.__T={ dart, zurueck, aufnahmeEnde, P, speichern, korrigieren, get runde(){return runde}, get EINST(){return EINST}, get D(){return D},
  get spielLaeuft(){return spielLaeuft}, get dranIdx(){return dranIdx}, get BOTS(){return BOTS}, get G(){return G},
  get botHalt(){return typeof botHalt==='undefined'?undefined:botHalt}, set botWirft(v){ if(typeof botWirft!=='undefined') botWirft=v },
  frageOk: typeof frageOk==='function'?frageOk:null, get gesperrt(){return gesperrt}, get spielVorbei(){return typeof spielVorbei==='undefined'?undefined:spielVorbei},
  persist(){ if(typeof einstSpeichern==='function') einstSpeichern(); if(typeof einstMerken==='function') einstMerken(); speichern() },
  snap(){ const o={}; for(const n of ${JSON.stringify(NAMES)}){ try{ o[n]=eval(n) }catch(e){} }
    try{ o.stat=typeof pStat==='function'?runde.map(p=>pStat(p)):null }catch(e){}
    try{ o.runde=runde.map(p=>{ const c={}; for(const k of Object.keys(p)) if(k!=='profil') c[k]=p[k]; return c }) }catch(e){}
    return JSON.parse(JSON.stringify(o)) } };`;

// The clock stands still, so two runs of the same game write identical timestamps
class FesteZeit extends Date { static now() { return 1.8e12; } }
const SPIELSTAND_JS = lies('assets/spielstand.js');
const KEY = (page) => 'od-spiel-v1-' + page;
const storeKeys = (ls) => Object.keys(ls).filter((k) => k.startsWith('od-spiel-v1-'));

function load(page, { speicher = {}, suche = '', vorher = null } = {}) {
  return ladeSeite({ datei: page + '.html', pfad: '/' + page, suche, speicher, ende: ENDE, elemente: { stat: element({ hidden: true }) }, fenster: { Date: FesteZeit },
    vorher: (f) => { vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }); if (vorher) vorher(f); } });
}
// One human, or human plus one bot (the + BOT button of the setup dialog); the setup dialog itself is not needed
function startGame(s, { bot = false } = {}) {
  const T = s.T;
  if (['zusammen', 'gegen'].includes(T.EINST.modus)) T.EINST.modus = bot ? 'gegen' : 'zusammen';
  if (bot) s.elemente.sBot.onclick();
  s.elemente.sLos.onclick();
  return T;
}
// Safe darts on every page: no bust (61 and 121 start with a rest of 61 and 121), no checkout, no win
// Fixed coordinates: the page would otherwise draw a random scatter around the field
const WUERFE = [{ n: 1, m: 1, x: 10, y: -90 }, { n: 5, m: 1, x: -30, y: -80 }, { n: 20, m: 1, x: 2, y: -130 }, { n: 3, m: 1, x: 1, y: 100 }];
const wirf = (T, n = 2) => WUERFE.slice(0, n).forEach((f) => T.dart({ ...f }));

for (const page of PAGES) {
  test(`${page}: reload in the middle of a visit restores the exact state, no setup dialog`, opt, () => {
    const a = load(page);
    const T = startGame(a);
    assert.equal(T.spielLaeuft, true, 'game started');
    const frisch = T.snap();
    wirf(T, 2);
    const vorher = T.snap();
    assert.notDeepEqual(vorher, frisch, 'the darts changed the state, so the comparison is not empty');
    assert.deepEqual(storeKeys(a.ls), [KEY(page)], 'state stored under one key');
    const b = load(page, { speicher: a.ls });
    assert.equal(b.T.spielLaeuft, true, 'the game runs again');
    assert.deepEqual(b.T.snap(), vorher);
  });

  if (page !== '61' && page !== '121') test(`${page}: reload after a full visit with a bot restores player to throw and the bot`, opt, () => {
    const a = load(page);
    const T = startGame(a, { bot: true });
    wirf(T, 3); T.aufnahmeEnde(true);
    const vorher = T.snap();
    assert.equal(T.BOTS.length, 1, 'one bot plays');
    const b = load(page, { speicher: a.ls });
    assert.equal(b.T.spielLaeuft, true);
    assert.equal(b.T.BOTS.length, 1, 'the bot is back');
    assert.deepEqual(b.T.snap(), vorher);
  });

  test(`${page}: the restored game plays on exactly like the original`, opt, () => {
    const a = load(page);
    const T = startGame(a);
    wirf(T, 2);
    const b = load(page, { speicher: a.ls });
    for (const x of [a.T, b.T]) { x.dart({ ...WUERFE[2] }); x.dart({ ...WUERFE[3] }); x.aufnahmeEnde(true); x.dart({ n: 1, m: 1, x: 10, y: -90 }); }
    assert.deepEqual(b.T.snap(), a.T.snap());
  });

  test(`${page}: ZURÜCK after the reload works on the saved visit`, opt, () => {
    const a = load(page);
    const T = startGame(a);
    wirf(T, 2);
    const b = load(page, { speicher: a.ls });
    a.T.zurueck(); b.T.zurueck();
    assert.deepEqual(b.T.snap(), a.T.snap());
  });
}

// ---------- changed settings or players: the stored state is discarded ----------
// One persisted game setting per page (the page saves it itself); 61 and 121 persist no settings at all, so only the players count there.
const EINSTELLUNG = { x01: ['legs', 5], '100darts': ['anzahl', 50], t20: ['aufn', 20], halveit: ['start', 0], bobs27: ['bull', 0], doppelrunde: ['darts', 6], leiter170: ['plus', 5],
  random: ['runden', 5], cricket: ['limit', 15], killer: ['leben', 5], atc: null, baseball: null, shanghai: null };
for (const page of PAGES) {
  test(`${page}: changed players discard the stored game`, opt, () => {
    const a = load(page);
    const T = startGame(a);
    wirf(T, 2);
    assert.deepEqual(storeKeys(a.ls), [KEY(page)]);
    T.D.profile[T.D.mit[0]].name = 'Anna'; T.persist();
    const b = load(page, { speicher: a.ls });
    assert.equal(b.T.spielLaeuft, false, 'setup instead of a stale game');
    assert.deepEqual(storeKeys(b.ls), [], 'stored state deleted');
  });
  if (page === '61' || page === '121') continue;
  test(`${page}: a changed game setting discards the stored game`, opt, () => {
    const a = load(page);
    const T = startGame(a);
    wirf(T, 2);
    assert.deepEqual(storeKeys(a.ls), [KEY(page)]);
    let [k, v] = EINSTELLUNG[page] || [];
    if (!k) { const o = vm.runInContext('OPTIONEN.map(x=>({k:x.k,w:x.werte.map(w=>w[0])}))', a.fenster)[0]; k = o.k; v = o.w.find((w) => String(w) !== String(T.EINST[k])); }
    T.EINST[k] = v; T.persist();
    const b = load(page, { speicher: a.ls });
    assert.equal(b.T.spielLaeuft, false, 'setup instead of a stale game');
    assert.deepEqual(storeKeys(b.ls), []);
  });
}

// ---------- unchanged persisted settings and players keep the game ----------
test('x01: a setting that is not part of the stored game does not discard it (volume, bot tempo)', opt, () => {
  const a = load('x01');
  const T = startGame(a);
  wirf(T, 2);
  T.EINST.laut = 10; T.EINST.botTempo = 3; T.persist();
  const b = load('x01', { speicher: a.ls });
  assert.equal(b.T.spielLaeuft, true);
});

// ---------- the game ends or is left: the stored state is deleted ----------
// finish(T): plays the page to its real match end. 61 and 121 never end by themselves (the session goes on), so they have no entry here.
const darts = (T, list) => list.forEach(([n, m]) => T.dart({ n, m, x: 0, y: -100 }));
const rounds = (T, count, list) => { for (let i = 0; i < count; i++) { darts(T, list); T.aufnahmeEnde(true); } };
const ENDEN = {
  x01: { vor: (T) => { T.EINST.start = 170; T.EINST.out = 'single'; T.EINST.legs = 1; T.EINST.sets = 0; T.persist(); }, spiel: (T) => { darts(T, [[20, 3], [20, 3]]); }, ende: (T) => { darts(T, [[25, 2]]); T.frageOk(); } },
  '100darts': { vor: (T) => { T.EINST.anzahl = 6; T.persist(); }, spiel: (T) => { darts(T, [[1, 1], [5, 1]]); }, ende: (T) => { darts(T, [[1, 1]]); T.aufnahmeEnde(true); darts(T, [[1, 1], [1, 1], [1, 1]]); T.aufnahmeEnde(true); } },
  t20: { vor: (T) => { T.EINST.aufn = 5; T.persist(); }, spiel: (T) => { darts(T, [[1, 1], [5, 1]]); }, ende: (T) => { darts(T, [[1, 1]]); T.aufnahmeEnde(true); rounds(T, 4, [[1, 1], [1, 1], [1, 1]]); } },
  halveit: { spiel: (T) => { darts(T, [[1, 1], [5, 1]]); }, ende: (T) => { darts(T, [[1, 1]]); T.aufnahmeEnde(true); rounds(T, 7, [[1, 1], [1, 1], [1, 1]]); } },
};
for (const [page, e] of Object.entries(ENDEN)) {
  test(`${page}: the stored game is deleted when the match ends`, opt, () => {
    const a = load(page);
    const T = a.T;
    if (e.vor) e.vor(T);
    startGame(a);
    e.spiel(T);
    assert.deepEqual(storeKeys(a.ls), [KEY(page)], 'saved while playing');
    e.ende(T);
    assert.equal(T.spielVorbei, true, 'the match is over');
    assert.deepEqual(storeKeys(a.ls), [], 'deleted at the end');
    assert.equal(load(page, { speicher: a.ls }).T.spielLaeuft, false, 'a reload shows the setup, not the finished game');
  });
}

for (const page of PAGES) {
  test(`${page}: starting a new game replaces the stored one`, opt, () => {
    const a = load(page);
    startGame(a);
    wirf(a.T, 2);
    const alt = a.ls[KEY(page)];
    a.elemente.sLos.onclick();   // NEW GAME from the setup dialog
    const neu = a.ls[KEY(page)];
    assert.ok(neu && neu !== alt, 'the fresh game is stored, the old one is gone');
    assert.equal(JSON.parse(neu).state.dran, 0);
    assert.deepEqual(a.T.snap(), load(page, { speicher: a.ls }).T.snap(), 'the stored game is the fresh one (no darts)');
  });

  test(`${page}: leaving the game (leave dialog) deletes the stored game`, opt, () => {
    const a = load(page);
    startGame(a);
    wirf(a.T, 2);
    assert.deepEqual(storeKeys(a.ls), [KEY(page)]);
    a.eigenschaften.verlJa.onclick();
    assert.deepEqual(storeKeys(a.ls), [], 'deleted');
  });
}

test('every page keeps a leave link working: verlassenFrei deletes the stored game', opt, () => {
  for (const page of PAGES) {
    const a = load(page);
    startGame(a);
    wirf(a.T, 2);
    a.fenster.verlassenFrei();
    assert.deepEqual(storeKeys(a.ls), [], page);
  }
});

test('every page keeps the stored game when an accepted online match takes over, and the browser does not ask', opt, () => {
  for (const page of PAGES) {
    const beforeUnload = [];
    const a = load(page, { vorher: (f) => { f.addEventListener = (type, fn) => { if (type === 'beforeunload') beforeUnload.push(fn); }; } });
    const browserAsks = () => { let asks = false; beforeUnload.forEach((fn) => fn({ preventDefault: () => { asks = true; } })); return asks; };
    startGame(a);
    a.elemente.setup.classList.remove('an');
    wirf(a.T, 2);
    assert.equal(browserAsks(), true, `${page}: a running game is protected`);
    a.fenster.leaveKeepingGame();
    assert.equal(browserAsks(), false, page);
    assert.deepEqual(storeKeys(a.ls), [KEY(page)], page);
  }
});

// ---------- corrupt or foreign data is discarded, never thrown ----------
const STAND = (page, aendern) => {
  const a = load(page);
  startGame(a);
  wirf(a.T, 2);
  const eintrag = JSON.parse(a.ls[KEY(page)]);
  aendern(eintrag);
  a.ls[KEY(page)] = JSON.stringify(eintrag);
  return a.ls;
};
const KAPUTT = {
  'broken JSON': () => '{"v":1,"fp":',
  'empty string': () => '',
  'null': () => 'null',
  'an array': () => '[1,2,3]',
  'a number': () => '42',
  'old version': (page) => JSON.stringify({ v: 0, fp: 'x', state: {} }),
  'missing state': () => JSON.stringify({ v: 1, fp: 'x' }),
};
for (const page of PAGES) {
  for (const [name, bauen] of Object.entries(KAPUTT)) {
    test(`${page}: ${name} in storage is ignored and deleted`, opt, () => {
      const b = load(page, { speicher: { [KEY(page)]: bauen(page) } });
      assert.equal(b.T.spielLaeuft, false);
      assert.deepEqual(storeKeys(b.ls), []);
    });
  }
  test(`${page}: a stored state of the wrong shape is ignored and deleted`, opt, () => {
    for (const aendern of [(e) => { e.state = 'text'; }, (e) => { e.state = []; }, (e) => { e.state.dran = 'one'; }, (e) => { delete e.state.dran; }, ...(page === 'x01' ? [] : [(e) => { e.state.e = 5; }]), (e) => { e.fp = 7; }]) {
      const b = load(page, { speicher: STAND(page, aendern) });
      assert.equal(b.T.spielLaeuft, false);
      assert.deepEqual(storeKeys(b.ls), []);
    }
  });
  // Restored values reach innerHTML (x01 history, killer, cricket, atc data-wer)
  test(`${page}: a stored state with markup in a nested string is discarded, nothing is injected`, opt, () => {
    const b = load(page, { speicher: STAND(page, (e) => { e.state.injected = { deep: ['<img src=x onerror=alert(1)>'] }; }) });
    assert.equal(b.T.spielLaeuft, false);
    assert.deepEqual(storeKeys(b.ls), []);
  });
  test(`${page}: a state of the right shape that cannot be restored is caught and deleted`, opt, () => {
    const ls = STAND(page, (e) => { e.state.dran = 99; });
    const b = load(page, { speicher: ls });
    assert.deepEqual(storeKeys(b.ls), [], 'deleted, the page did not throw');
  });
}

// ---------- ?demo= and ?online= store nothing ----------
for (const page of PAGES) {
  test(`${page}: a demo preview neither stores nor restores`, opt, () => {
    const a = load(page);
    startGame(a);
    wirf(a.T, 2);
    const ls = { ...a.ls };
    const d = load(page, { speicher: ls, suche: '?demo=setup' });
    assert.equal(d.ls[KEY(page)], ls[KEY(page)], 'the stored game is untouched');
    assert.notEqual(d.T.spielLaeuft, true, 'the stored game is not resumed in a demo');
    const leer = load(page, { suche: '?demo=setup' });
    try { wirf(leer.T, 1); } catch (e) { /* a demo page may be in the setup state */ }
    assert.deepEqual(storeKeys(leer.ls), [], 'nothing stored in a demo');
  });
}
test('x01: an online match neither stores nor restores nor deletes the offline game', opt, () => {
  const a = load('x01');
  startGame(a);
  wirf(a.T, 2);
  const online = load('x01', { speicher: a.ls, suche: '?online=' + 'a'.repeat(32) });
  assert.equal(online.ls[KEY('x01')], a.ls[KEY('x01')], 'untouched');
  assert.notEqual(online.T.spielLaeuft, true, 'the offline game is not resumed inside an online match');
});

// ---------- storage failures never reach the game ----------
test('a full or blocked localStorage does not stop the game', opt, () => {
  for (const page of PAGES) {
    const sperre = (f) => { const g = f.localStorage.setItem; f.localStorage.setItem = (k, v) => { if (String(k).startsWith('od-spiel-')) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; } return g(k, v); }; };
    const a = load(page, { vorher: sperre });
    const T = startGame(a);
    assert.doesNotThrow(() => wirf(T, 2), page);
    assert.equal(T.spielLaeuft, true, page);
  }
});

// ---------- x01: legs, sets, open questions, paused bot ----------
test('x01: legs and sets of a match in progress survive the reload', opt, () => {
  const a = load('x01');
  a.T.EINST.start = 170; a.T.EINST.out = 'single'; a.T.EINST.legs = 2; a.T.EINST.sets = 2; a.T.persist();
  const T = startGame(a);
  darts(T, [[20, 3], [20, 3], [25, 2]]); T.frageOk();   // leg 1 and the first leg of the set
  assert.equal(T.snap().legNr, 2);
  darts(T, [[1, 1]]);
  const vorher = T.snap();
  const b = load('x01', { speicher: a.ls });
  assert.equal(b.T.spielLaeuft, true);
  assert.deepEqual(b.T.snap(), vorher);
  assert.equal(b.T.snap().stat[0].legs, 1, 'leg count');
  assert.equal(b.T.snap().legNr, 2, 'leg number');
  assert.equal(b.T.snap().LEGLOG.length, 1, 'leg history');
});

test('x01: an open checkout question is not saved, the reload returns to the dart before it', opt, () => {
  const a = load('x01');
  a.T.EINST.start = 170; a.T.persist();
  const T = startGame(a);
  darts(T, [[20, 3], [20, 3]]);
  const vorher = T.snap();
  darts(T, [[20, 3]]);   // 50 - 60: bust, the question stays open
  assert.equal(T.gesperrt, true, 'question is open');
  const b = load('x01', { speicher: a.ls });
  assert.equal(b.T.spielLaeuft, true);
  assert.deepEqual(b.T.snap(), vorher);
});

test('x01: a bot that was paused stays paused after the reload', opt, () => {
  const a = load('x01');
  const T = startGame(a, { bot: true });
  wirf(T, 3); T.aufnahmeEnde(true);               // the bot is to throw
  assert.equal(T.P().bot, true);
  T.botWirft = true; T.dart({ n: 20, m: 1 }); T.botWirft = false;
  T.zurueck();                                      // taking the bot dart back pauses the bot (BOT PAUSIERT)
  assert.equal(T.botHalt, true, 'paused before the reload');
  const b = load('x01', { speicher: a.ls });
  assert.equal(b.T.P().bot, true);
  assert.equal(b.T.botHalt, true, 'still paused');
  assert.deepEqual(b.T.snap(), T.snap());
});

test('x01: a running bot is not paused by the reload', opt, () => {
  const a = load('x01');
  const T = startGame(a, { bot: true });
  wirf(T, 3); T.aufnahmeEnde(true);
  assert.equal(T.botHalt, false);
  const b = load('x01', { speicher: a.ls });
  assert.equal(b.T.botHalt, false);
});

// ---------- halveit: random target list ----------
test('halveit: the random target list survives the reload', opt, () => {
  const a = load('halveit');
  a.T.EINST.liste = 'zufall'; a.T.persist();
  const T = startGame(a);
  const ziele = JSON.parse(vm.runInContext('JSON.stringify(ZIELE)', a.fenster));
  assert.equal(ziele.length, 8);
  wirf(T, 2);
  const b = load('halveit', { speicher: a.ls });
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(ZIELE)', b.fenster)), JSON.parse(JSON.stringify(ziele)), 'same targets, not a new shuffle');
});

// ---------- the module itself ----------
test('GameSave.read validates version, fingerprint and shape', opt, () => {
  const ls = {};
  const ctx = { localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } }, console, window: {}, Date, JSON };
  vm.createContext(ctx); vm.runInContext(SPIELSTAND_JS, ctx);
  const G = ctx.window.GameSave;
  const SHAPE = { a: 'n', b: 'o', c: 'a?', d: 's?' };
  G.write('t', 'fp1', { a: 1, b: {}, c: [1] });
  assert.deepEqual(JSON.parse(JSON.stringify(G.read('t', 'fp1', SHAPE))), { a: 1, b: {}, c: [1] });
  assert.equal(G.read('t', 'other', SHAPE), null, 'fingerprint differs');
  assert.equal(ls['od-spiel-v1-t'], undefined, 'and the entry is deleted');
  G.write('t', 'fp1', { a: '1', b: {} });
  assert.equal(G.read('t', 'fp1', SHAPE), null, 'wrong type');
  G.write('t', 'fp1', { a: 1, b: null });
  assert.equal(G.read('t', 'fp1', SHAPE), null, 'null for a required object');
  G.write('t', 'fp1', { a: Infinity, b: {} });
  assert.equal(G.read('t', 'fp1', SHAPE), null, 'not a finite number');
  G.write('t', 'fp1', { a: 1, b: {}, c: 'x' });
  assert.equal(G.read('t', 'fp1', SHAPE), null, 'optional key of the wrong type');
  G.write('t', 'fp1', { a: 1, b: {}, c: null });
  assert.notEqual(G.read('t', 'fp1', SHAPE), null, 'optional key may be missing or null');
  assert.deepEqual({ ...G.pick({ x: 1, y: 'a', z: { q: 1 }, w: NaN, v: true }, ['x', 'y', 'z', 'w', 'v', 'u']) }, { x: 1, y: 'a', v: true }, 'pick keeps plain values only');
});
