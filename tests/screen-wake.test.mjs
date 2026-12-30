// The screen stays on while a game runs (assets/screen-wake.js, fed by ERK.start in assets/erkennung.js).
// Stand-ins only for navigator.wakeLock, the clock and the interval; the wiring part runs the real page code of the 15 game pages.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { htmlDateien, lies, liesRoh } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const MINUTE = 60_000;
const settle = () => new Promise(setImmediate);

// mode: 'grant' | 'refuse' | 'hold' (the test answers the request with grant())
function wakeLockStandIn(mode = 'grant') {
  const lock = {
    mode, asked: [], sentinels: [], waiting: [],
    held: () => lock.sentinels.filter((s) => !s.released).length,
    sentinel() { const s = { released: false, release: async () => { s.released = true; } }; lock.sentinels.push(s); return s; },
    grant() { lock.waiting.splice(0).forEach((ok) => ok(lock.sentinel())); },
    request(type) {
      lock.asked.push(type);
      if (lock.mode === 'refuse') return Promise.reject(Object.assign(new Error('refused'), { name: 'NotAllowedError' }));
      return lock.mode === 'hold' ? new Promise((ok) => lock.waiting.push(ok)) : Promise.resolve(lock.sentinel());
    },
  };
  return lock;
}

// The module alone: the game is reported by `reported`, the page is the visit display and the start screen
function load({ mode, api = true } = {}) {
  const lock = wakeLockStandIn(mode), listeners = {}, intervals = [], warnings = [];
  const reported = { laeuft: true, wuerfe: 0 }, visit = { textContent: '' }, setupScreen = { open: false }, statistics = { hidden: true };
  const elements = { wuerfe: visit, stat: statistics, setup: { classList: { contains: () => setupScreen.open } } };
  let time = 0;
  const document = { visibilityState: 'visible', getElementById: (id) => elements[id] || null, addEventListener: (type, fn) => (listeners[type] ||= []).push(fn) };
  const window = {};
  vm.runInNewContext(lies('assets/screen-wake.js'), { window, document, navigator: api ? { wakeLock: lock } : {}, performance: { now: () => time },
    setInterval: (fn) => intervals.push(fn), console: { warn: (text) => warnings.push(text) } });
  const fire = (type) => (listeners[type] || []).forEach((fn) => fn({}));
  const tick = async (minutes = 0) => { time += minutes * MINUTE; intervals.forEach((fn) => fn()); await settle(); };
  return { lock, reported, visit, setupScreen, statistics, document, intervals, warnings, fire, tick,
    begin: async () => { window.ScreenWake.start(() => ({ ...reported })); await settle(); },
    visibility: async (state) => { document.visibilityState = state; if (state === 'hidden') lock.sentinels.forEach((s) => { s.released = true; }); fire('visibilitychange'); await settle(); } };
}

test('a running game holds exactly one screen lock, however often it is checked', opt, async () => {
  const p = load();
  await p.begin(); await p.tick(); await p.tick(); await p.begin(); await p.tick();
  assert.deepEqual(p.lock.asked, ['screen']);
  assert.equal(p.lock.held(), 1);
  assert.equal(p.intervals.length, 1);
});

test('no game, no lock; the lock follows the start and the end of the game', opt, async () => {
  const p = load();
  p.reported.laeuft = false;
  await p.begin(); await p.tick();
  assert.equal(p.lock.asked.length, 0);
  p.reported.laeuft = true; await p.tick();
  assert.equal(p.lock.held(), 1);
  p.reported.laeuft = false; await p.tick();
  assert.equal(p.lock.held(), 0);
});

test('the start screen over a game that still counts as running releases the lock', opt, async () => {
  const p = load();
  await p.begin();
  p.setupScreen.open = true; await p.tick();
  assert.equal(p.lock.held(), 0);
});

test('open statistics release the lock, going back to the game brings it again', opt, async () => {
  const p = load();
  await p.begin();
  p.statistics.hidden = false; await p.tick();
  assert.equal(p.lock.held(), 0);
  p.statistics.hidden = true; await p.tick();
  assert.equal(p.lock.held(), 1);
});

test('after the tab was hidden the lock is requested again on return, at once', opt, async () => {
  const p = load();
  await p.begin();
  await p.visibility('hidden'); await p.tick();
  assert.equal(p.lock.asked.length, 1, 'nothing is requested while hidden');
  await p.visibility('visible');
  assert.equal(p.lock.held(), 1);
  assert.equal(p.lock.asked.length, 2);
});

test('a game that ended while the tab was hidden gets no lock on return', opt, async () => {
  const p = load();
  await p.begin();
  await p.visibility('hidden');
  p.reported.laeuft = false;
  await p.visibility('visible'); await p.tick();
  assert.equal(p.lock.asked.length, 1);
});

test('a lock the browser drops on its own is requested again', opt, async () => {
  const p = load();
  await p.begin();
  p.lock.sentinels[0].released = true;
  await p.tick();
  assert.equal(p.lock.held(), 1);
});

test('a forgotten game releases the lock after 30 minutes and does not ask again by itself', opt, async () => {
  const p = load();
  await p.begin();
  await p.tick(29.99);
  assert.equal(p.lock.held(), 1, 'still held just before the limit');
  await p.tick(0.01);
  assert.equal(p.lock.held(), 0, 'released at the limit');
  await p.tick(5);
  assert.equal(p.lock.held(), 0);
  assert.equal(p.lock.asked.length, 1);
});

const ACTIVITY = {
  'a tap': (p) => p.fire('pointerdown'),
  'a key': (p) => p.fire('keydown'),
  'a dart on the visit display': (p) => { p.visit.textContent = 'T20'; },
  'a dart seen by the detection': (p) => { p.reported.wuerfe = 1; },
};
for (const [what, act] of Object.entries(ACTIVITY)) {
  test(`${what} brings the lock back after the pause`, opt, async () => {
    const p = load();
    await p.begin(); await p.tick(31);
    act(p); await p.tick();
    assert.equal(p.lock.held(), 1);
  });
  test(`${what} restarts the 30 minutes`, opt, async () => {
    const p = load();
    await p.begin(); await p.tick(20);
    act(p); await p.tick();
    await p.tick(20);
    assert.equal(p.lock.held(), 1);
  });
}

test('without the API nothing is started and nothing is reported', opt, async () => {
  const p = load({ api: false });
  await p.begin(); await p.tick();
  assert.equal(p.intervals.length, 0);
  assert.deepEqual(p.warnings, []);
});

test('a refused request warns once, waits for the next input and then tries again', opt, async () => {
  const p = load({ mode: 'refuse' });
  await p.begin(); await p.tick(); await p.tick();
  assert.equal(p.lock.asked.length, 1, 'no retry loop');
  p.fire('pointerdown'); await p.tick();
  p.fire('pointerdown'); await p.tick();
  assert.equal(p.lock.asked.length, 3);
  assert.equal(p.warnings.length, 1);
  p.lock.mode = 'grant';
  p.fire('keydown'); await p.tick();
  assert.equal(p.lock.held(), 1);
});

test('a request still on its way is not repeated, and leaves no lock if the game ends meanwhile', opt, async () => {
  const p = load({ mode: 'hold' });
  await p.begin(); await p.tick(); await p.tick();
  assert.equal(p.lock.asked.length, 1);
  p.reported.laeuft = false; await p.tick();
  p.lock.grant(); await settle();
  assert.equal(p.lock.sentinels.length, 1, 'the request was granted');
  assert.equal(p.lock.held(), 0);
});

// ---------- wiring: the real pages ----------
const GAME_PAGES = htmlDateien().filter((name) => liesRoh(name).includes('id="wuerfe"'));

test('all 15 game pages are found for the wiring tests', opt, () => {
  assert.equal(GAME_PAGES.length, 15, GAME_PAGES.join(' '));
});

// Loads the page with the two shared scripts in the order of its own script tags: a page without the tag gets no lock
function openPage(file, { search = '', before = null } = {}) {
  const lock = wakeLockStandIn(), intervals = [], onLoad = [];
  const shared = [...liesRoh(file).matchAll(/<script src="(assets\/(?:erkennung|screen-wake)\.js)"><\/script>/g)].map((m) => m[1]);
  const page = ladeSeite({ datei: file, pfad: '/' + file.replace('.html', ''), suche: search,
    ende: `\n;globalThis.__T={ dart, confirm: () => frageOk(), get EINST(){return EINST} };`,
    fenster: { navigator: { userAgent: 'test', maxTouchPoints: 0, wakeLock: lock }, setInterval: (fn) => intervals.push(fn) },
    vorher: (f) => {
      f.addEventListener = (type, fn) => { if (type === 'load') onLoad.push(fn); };
      if (before) before(f);
      shared.forEach((path) => vm.runInContext(lies(path), f, { filename: path }));
    } });
  const tick = async () => { intervals.forEach((fn) => fn()); await settle(); };
  return { ...page, lock, tick, join: async () => { onLoad.forEach((fn) => fn()); await settle(); } };
}

for (const file of GAME_PAGES) {
  test(`${file}: no lock on the start screen, one lock once the game runs`, opt, async () => {
    const p = openPage(file);
    await p.tick();
    assert.equal(p.lock.asked.length, 0, 'start screen');
    p.elemente.sLos.onclick();
    await p.tick();
    assert.equal(p.lock.held(), 1);
  });
}

test('x01: a game against a bot holds the lock', opt, async () => {
  const p = openPage('x01.html');
  p.elemente.sBot.onclick();
  p.elemente.sLos.onclick();
  await p.tick();
  assert.equal(p.lock.held(), 1);
});

test('x01: the end of the match releases the lock', opt, async () => {
  const p = openPage('x01.html');
  Object.assign(p.T.EINST, { start: 170, out: 'single', legs: 1, sets: 0 });
  p.elemente.sLos.onclick();
  await p.tick();
  assert.equal(p.lock.held(), 1);
  [[20, 3], [20, 3], [25, 2]].forEach(([n, m]) => p.T.dart({ n, m, x: 0, y: -100 }));
  p.T.confirm();
  await p.tick();
  assert.equal(p.lock.held(), 0);
});

test('121: leaving to the statistics releases the lock, playing on brings it back', opt, async () => {
  const p = openPage('121.html');
  p.elemente.sLos.onclick();
  await p.tick();
  p.T.dart({ n: 1, m: 1, x: 0, y: -100 });   // without a dart the page leaves instead of showing statistics
  p.elemente.eRaus.onclick();
  p.elemente.verlJa.onclick();   // confirm leaving
  await p.tick();
  assert.equal(p.lock.held(), 0);
  p.elemente.stWeiter.onclick();
  await p.tick();
  assert.equal(p.lock.held(), 1);
});

test('x01 online: the accepted match holds the lock, its end releases it', opt, async () => {
  const id = 'a'.repeat(32);
  const match = { ich: 0, status: 'laeuft', regel: 2, einstellungen: { start: 501, out: 'double', inn: 'straight', legs: 3, sets: 0 }, anwurf: 1, ereignis_nr: 0, aufnahmen: [],
    spieler: [{ anzeigename: 'P1', konto: 'p1' }, { anzeigename: 'P2', konto: 'p2' }] };
  let poll;
  const api = (method, path) => (path === id ? Promise.resolve(match) : new Promise((ok) => { if (path.startsWith(`${id}/ereignisse`)) poll = ok; }));
  const p = openPage('x01.html', { search: `?online=${id}`, before: (f) => { f.Online = { api }; } });
  await p.tick();
  assert.equal(p.lock.asked.length, 0, 'the match is not loaded yet');
  await p.join(); await p.tick();
  assert.equal(p.lock.held(), 1);
  poll({ ereignisse: [{ nr: 1, art: 'ende', daten: { grund: 'aufgegeben', sieger: 0 } }] });
  await settle(); await settle(); await p.tick();
  assert.equal(p.lock.held(), 0);
});
