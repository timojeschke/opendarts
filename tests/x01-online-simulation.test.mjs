// Two x01 pages play online matches against the real api/online.py while requests get lost or arrive late, answers get
// lost, visits are refused for a full quota or storage and connections fall silent, with corrections and, from leg 2 on,
// darts from a camera. A fixed seed decides every step.
// Checked: a page never takes back a dart of its running visit, the server holds exactly the visits the players
// ended, once and in order, and both pages end where the server ends. A refused visit comes back after the named wait.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { onlinePage, settle, testClock } from './online-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false, timeout: 300000 };
const END = `\n;globalThis.__T={ dart, pStat, confirm: () => frageOk(), correct: (i, f) => korrigieren(i, f), correctionOk: () => korrOk(),
  camera: (n, m) => bmZustand({ running: true, status: 'Throw', event: 'Throw detected', numThrows: n, throws: m }),
  connectBoard: () => { boardDa = true; bmEigen = false; bmUebernehmen({ running: true, status: 'Throw', event: 'Takeout finished', numThrows: 0, throws: [] }); },
  get runde(){return runde}, get dran(){return dranIdx}, get leg(){return legNr}, get over(){return spielVorbei}, get correcting(){return korrOffen}, get asked(){return spiel().offen?.art||''},
  get canThrow(){return spielLaeuft&&!spielVorbei&&!gesperrt&&!korrOffen&&!wartenAufZiehen&&!anwurfWartet&&!!runde.length&&!P().fern},
  get canEnd(){return spielLaeuft&&!spielVorbei&&!!runde.length&&!P().fern}, get visit(){return spiel().aufnahme.map((f)=>[f.n,f.m])} };`;
const SEED = Number(process.env.SIM_SEED) || 20271, MATCHES = 4;

// mulberry32: the same sequence for the same seed
function random(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

async function startServer(t) {
  const child = spawn('python3', ['-B', fileURLToPath(new URL('./online_sim_server.py', import.meta.url))], { stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '', errors = '';
  child.stderr.on('data', (d) => { errors += d; });
  t.after(() => new Promise((done) => { child.once('exit', done); child.stdin.end(); if (child.exitCode !== null) done(); }));
  return new Promise((ok, no) => {
    child.once('error', no);
    child.once('exit', (code) => no(new Error(`server ended with ${code}: ${errors}`)));
    child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) ok(JSON.parse(out)); });
  });
}

// The way from one page to the server. Calls reach the server one after another, so a run repeats exactly.
function network(server, chance, clock) {
  let chain = Promise.resolve();
  const call = (login, url, init) => {
    const answer = chain.then(async () => {
      const r = await fetch(`http://127.0.0.1:${server.port}${url}`, { method: init.method || 'GET', body: init.body,
        headers: { ...init.headers, cookie: `darts_sitzung=${login}`, origin: server.origin } });
      return { ok: r.ok, status: r.status, body: await r.json() };
    });
    chain = answer.catch(() => {});
    return answer;
  };
  const reply = ({ ok, status, body }) => ({ ok, status, headers: { get: () => 'application/json' }, json: async () => body });
  const faults = { lost: 0, unanswered: 0, silent: 0, reset: 0, late: 0, refused: 0 };
  const notBefore = {}, tooSoon = [];
  const fetchFor = (login) => (url, init) => new Promise((ok, no) => {
    if (!url.startsWith('/api/online/')) return ok(reply({ ok: false, status: 404, body: {} }));
    init.signal?.addEventListener('abort', () => no(new Error('aborted')));
    const fate = chance();
    if (url.endsWith('/aufnahme')) {
      if (clock.now < notBefore[login]) tooSoon.push(notBefore[login] - clock.now);
      notBefore[login] = 0;
      if (fate >= 0.31 && fate < 0.36) {
        faults.refused++;
        const [status, after, wait] = fate < 0.33 ? [429, '3600', 60] : fate < 0.345 ? [429, '20', 20] : [507, null, 10];
        notBefore[login] = clock.now + wait * 1000;
        return ok({ ok: false, status, headers: { get: (name) => (name === 'retry-after' ? after : null) }, json: async () => ({ fehler: 'refused' }) });
      }
    }
    if (fate < 0.07) { faults.lost++; return no(new Error('request lost')); }
    if (fate < 0.11) { faults.silent++; return undefined; }
    const events = url.includes('/ereignisse'), from = clock.now;
    // the visit is still on its way when the page gives it up and sends it again
    if (fate < 0.31 && fate >= 0.23 && url.endsWith('/aufnahme')) { faults.late++; clock.setTimeout(() => call(login, url, init), 30000); return undefined; }
    // The server answers an event request at once here; the page waits for it on the clock of the test
    const ask = () => call(login, events ? `${url}&warte=0` : url, init).then((r) => {
      if (fate < 0.18) { faults.unanswered++; return; }
      if (fate < 0.23) { faults.reset++; no(new Error('answer lost')); return; }
      if (events && r.ok && !r.body.ereignisse.length && clock.now - from < 25000) { clock.setTimeout(() => { if (!init.signal?.aborted) ask(); }, 1000); return; }
      ok(reply(r));
    }, no);
    return ask();
  });
  // until no answer is on its way and none of them has led to a further call
  const idle = async () => { let last; do { last = chain; await last; await settle(); await settle(); } while (last !== chain); };
  return { fetchFor, faults, tooSoon, idle, view: async (login) => (await call(login, `/api/online/${server.match}`, {})).body };
}

// One player at one page. ledger: every visit a player ended, as the player saw it.
function player({ seat, page, ledger, chance, covered }) {
  const T = page.T, camera = seat === 1;
  let mine = [], board = [], connected = false;
  const pick = (list) => list[Math.floor(chance() * list.length)];
  const dartFor = (rest) => {
    if (rest === 50 && chance() < 0.5) return [25, 2];
    if (rest <= 40 && rest % 2 === 0 && chance() < 0.5) return [rest / 2, 2];
    return [pick([20, 20, 19, 18, 5, 1, 7, 16]), pick([1, 1, 1, 3])];
  };
  const field = ([n, m]) => ({ n, m, x: 0, y: -100 });
  const showBoard = () => T.camera(board.length, board.map(([n, m]) => ({ segment: { number: n, multiplier: m } })));
  const ended = () => {
    const darts = mine.slice();
    if (!T.asked) while (darts.length < 3) darts.push([0, 0]);
    ledger.push(`${seat}: ${darts.map((d) => d.join('x')).join(' ')}`);
    mine = [];
  };
  return function act() {
    if (camera && !connected && T.leg >= 2) { T.connectBoard(); connected = true; }
    if (T.over) return;
    const onTurn = !!T.runde.length && T.dran === seat;
    if (onTurn && mine.length && !T.correcting) assert.deepEqual(JSON.parse(JSON.stringify(T.visit)), mine, `player ${seat} leg ${T.leg}: a thrown dart was taken back`);
    if (connected && board.length && (!onTurn || !mine.length) && chance() < 0.7) { board = []; showBoard(); return; }
    if (!T.canEnd || chance() < 0.4) return;
    if (T.correcting) { if (chance() < 0.3) T.correctionOk(); return; }
    const full = mine.length === 3 || !!T.asked;
    if (mine.length && chance() < 0.08) {
      const i = Math.floor(chance() * mine.length), before = mine.length;
      T.correct(i, field([pick([1, 5, 20]), 1]));
      covered.corrections++;
      mine = JSON.parse(JSON.stringify(T.visit));
      assert.ok(mine.length <= before);
      return;
    }
    if (full) {
      ended();
      if (connected && board.length) { board = []; showBoard(); }
      else if (T.asked) T.confirm(); else page.klick('btnNext');
      return;
    }
    if (!T.canThrow) return;
    const next = dartFor(T.pStat(T.runde[seat]).rest - mine.reduce((sum, [n, m]) => sum + n * m, 0));
    if (connected) { if (board.length !== mine.length) return; board.push(next); showBoard(); covered.cameraDarts += T.visit.length > mine.length; }
    else T.dart(field(next));
    mine = JSON.parse(JSON.stringify(T.visit));
  };
}

async function playMatch(t, seed) {
  const server = await startServer(t);
  const chance = random(seed), faults = random(seed + 1);
  let net;
  const clock = testClock(() => net.idle());
  net = network(server, faults, clock);
  const ledger = [], covered = { corrections: 0, cameraDarts: 0 };
  const pages = server.accounts.map((login, seat) => {
    const storage = { 'tjx01.v1': JSON.stringify({ mit: [0], profile: [{ name: 'P' }], einst: { start: 501, out: 'double', inn: 'straight', legs: 3, sets: 0, anwurf: 'reihe', kam: seat } }) };
    return onlinePage({ id: server.match, clock, fetch: net.fetchFor(login), storage, end: END, random: random(seed + 2 + seat) });
  });
  for (const page of pages) await page.join();
  const players = pages.map((page, seat) => player({ seat, page, ledger, chance, covered }));
  const done = () => pages.every((page) => page.T.over);
  for (let step = 0; step < 9000 && !done(); step++) {
    players[step % 2]();
    await settle();
    await clock.advance(500);
  }
  await clock.advance(120000);   // whatever is still unsent gets its time
  const state = await net.view(server.accounts[0]);
  const held = state.aufnahmen.map((a) => `${a.spieler}: ${a.darts.map((d) => `${d.n}x${d.m}`).join(' ')}`);
  const where = `seed ${seed}, after ${held.length} visits on the server and ${ledger.length} thrown`;
  assert.deepEqual(net.tooSoon, [], `${where}: a refused visit came back before the named wait (ms too early)`);
  assert.equal(state.status, 'beendet', `${where}: the match did not finish`);
  assert.deepEqual(held, ledger, `${where}: the server does not hold the thrown visits`);
  for (const [seat, page] of pages.entries()) {
    assert.ok(page.T.over, `${where}: page ${seat} still runs`);
    assert.deepEqual(page.T.runde.map((p) => page.T.pStat(p).legs), state.stand.legs, `${where}: legs on page ${seat}`);
  }
  return { visits: held.length, ...covered, ...net.faults };
}

test('x01 online: two pages against the real server over a bad connection keep every visit', opt, async (t) => {
  const total = { visits: 0, corrections: 0, cameraDarts: 0, lost: 0, unanswered: 0, silent: 0, reset: 0, late: 0, refused: 0 };
  for (let i = 0; i < MATCHES; i++) for (const [k, v] of Object.entries(await playMatch(t, SEED + i * 10))) total[k] += v;
  t.diagnostic(JSON.stringify(total));
  for (const [k, v] of Object.entries(total)) assert.ok(v > 0, `the run has no ${k}`);
});
