// assets/konto.js on a shared device: a waiting or held game report stays with the account it arose under.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';

const fluss = async () => { for (let i = 0; i < 12; i++) await new Promise((r) => setImmediate(r)); };
const NAMES = { anna: 'Anna', bert: 'Bert', anne: 'Anna' };
const HELD = ['tjkonto', 'gesendet', 'atc', 'offen'].join('.');   // where siegMeldung('atc') holds its report

// The server side of both tabs: `session` is the account of the shared cookie (null: signed out).
// It refuses a game sent for another account with 412, and one whose sender neither plays in it nor is an admin with 403,
// like api/darts_api.py, and records what it stores.
function server(session = 'anna') {
  return { session, offline: false, stored: [], posts: [], former: {}, refuseAll: false, accountsDown: false, admin: false, hold: null,
    lists: {}, afterList: null };   // lists: what an account sees besides itself, an admin everybody, a player the approved guests
}

function tab(ls, srv, { path = '/atc', full = () => false } = {}) {
  const session = {}, timers = [], listeners = {}, clicks = [];
  const answer = (j, status = 200) => ({ ok: status < 400, status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => j });
  const store = (o) => ({ getItem: (k) => (k in o ? o[k] : null), setItem: (k, v) => { if (full(k)) throw new Error('QuotaExceededError'); o[k] = String(v); }, removeItem: (k) => { delete o[k]; },
    get length() { return Object.keys(o).length; }, key: (i) => Object.keys(o)[i] ?? null });
  const element = () => ({ id: '', textContent: '', children: [], setAttribute() {}, appendChild(c) { this.children.push(c); return c; }, remove() {} });
  const body = element();
  const window = { addEventListener: (t, f) => { listeners[t] = f; }, localStorage: store(ls) };
  const context = { window, localStorage: window.localStorage, sessionStorage: store(session),
    location: { protocol: 'https:', pathname: path, search: '' }, crypto: {}, console, Date,
    document: { readyState: 'loading', addEventListener: (t, f) => { if (t === 'click') clicks.push(f); }, createElement: element, head: element(), body,
      getElementById: (id) => body.children.find((c) => c.id === id) ?? null },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout() {},
    performance: { getEntriesByType: () => [{ type: 'reload' }] },
    fetch: async (url, init) => {
      const p = String(url), me = srv.session;
      if (p === '/api/login') { srv.session = JSON.parse(init.body).name; return answer({ ok: true }); }
      if (p === '/api/ich/name') { const neu = JSON.parse(init.body).name; srv.session = neu; return answer({ konto: neu, bisher: me }); }
      if (p === '/api/spiele' && srv.offline) throw new TypeError('Failed to fetch');
      if (!me) return answer({}, 401);
      if (p === '/api/ich') return answer({ konto: me, anzeigename: NAMES[me], ...(srv.admin ? { admin: true } : {}) });
      if (p === '/api/konten') {
        if (srv.accountsDown) return answer({}, 502);
        const others = (srv.lists[me] || []).map((name) => ({ name, anzeigename: name }));
        if (srv.afterList) srv.afterList();
        return answer({ konten: [{ name: me, anzeigename: NAMES[me], ...(srv.former[me] ? { frueher: srv.former[me] } : {}) }, ...others] });
      }
      if (p === '/api/spiele') {
        const game = JSON.parse(init.body);
        srv.posts.push(game);
        if (srv.hold) await srv.hold;
        const expected = game.fuer_konto, now = srv.session;
        if (srv.refuseAll || (expected && expected !== now && !(srv.former[now] || []).includes(expected))) return answer({}, 412);
        if (!srv.admin && !game.spieler.some((p) => p.konto === now || (srv.former[now] || []).includes(p.konto))) return answer({ fehler: 'not involved' }, 403);
        srv.stored.push({ account: now, id: game.id, game });
        return answer({ neu: true }, 201);
      }
      return answer({}, 404);
    } };
  vm.createContext(context);
  for (const file of ['assets/konto.js', 'assets/spielstand.js']) vm.runInContext(lies(file), context, { filename: file });
  const Konto = window.Konto;
  // A finished game of one player with the given display name, reported like a game page does it
  const report = (name, start, decided = true) => Konto.melde({ spiel: 'atc', modus: '', start, schluessel: start, runde: [{ name }], wer: 'wer',
    wuerfe: [{ wer: name, n: 20, m: 1, x: 0, y: -130 }], aufnahmen: [{ spieler: 0, summe: 20, darts: 1 }], entschieden: decided });
  // The win still waits for OK: opening the statistics only holds the report
  let open = true;
  const held = (name, start) => Konto.siegMeldung('atc', () => open, (decided) => report(name, start, decided));
  // What a game page does with assets/spielstand.js: a new game is a click on #sLos, which drops the stored state and saves
  // (a won game drops it without a click); a reload restores it
  const save = window.GameSave, write = () => save.write('atc', 'fp', { n: 1 });
  const click = (id) => clicks.forEach((f) => f({ target: { closest: (selector) => (selector === `#${id}` ? {} : null) } }));
  const begin = () => { click('sLos'); save.clear('atc'); write(); };
  const reload = () => save.resume('atc', () => 'fp', { n: 'n' }, { restore() {} });
  return { save, write, begin, click, reload, Konto, report, held, timers, listeners, decide: (h) => { open = false; h.entschieden(); }, close: () => { open = false; },
    band: () => body.children.find((c) => c.id === 'kontoBand')?.children[0].textContent ?? null,
    retries: () => timers.filter((t) => t.ms === 60000).length };
}

const signedIn = (account) => ({ 'tjkonto.ich': JSON.stringify({ konto: account, anzeigename: NAMES[account] }) });
const queue = (ls) => JSON.parse(ls['tjkonto.queue'] || '[]');
const kept = (ls) => queue(ls).map((g) => g.konto);
const storedAs = (srv) => srv.stored.map(({ account, game }) => [account, game.spieler[0].name]);
// Sign in and load the next page, which asks who is signed in
const login = async (t, account) => { await t.Konto.anmelden(account, 'x'); await t.Konto.ich(true); await fluss(); };

// A finishes a game while the server is away: it waits in the queue
async function waitingGameOfAnna(srv = server('anna')) {
  const ls = signedIn('anna'), first = tab(ls, srv);
  srv.offline = true; first.report('Anna', 1700000000000); await fluss(); srv.offline = false;
  return { ls, srv, first };
}

test('account switch A, B, A: the waiting game of A is stored once for A and never for B', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  assert.deepEqual(kept(ls), ['anna']);
  const other = tab(ls, srv);
  await login(other, 'bert');
  other.report('Bert', 1700000200000); await fluss();
  await other.Konto.senden(); await fluss();
  assert.deepEqual(storedAs(srv), [['bert', 'Bert']]);
  assert.deepEqual(srv.posts.map((g) => g.spieler[0].name), ['Bert'], 'the game of A is not even tried under B');
  assert.deepEqual(kept(ls), ['anna']);
  assert.equal(other.retries(), 0, 'a game of another account alone is no reason to retry');
  await login(other, 'anna');
  await other.Konto.senden(); await fluss();
  assert.deepEqual(storedAs(srv), [['bert', 'Bert'], ['anna', 'Anna']]);
  assert.deepEqual(queue(ls), []);
});

test('the account goes along as fuer_konto, not as a field of the stored game', async () => {
  const srv = server('anna'), t = tab(signedIn('anna'), srv);
  t.report('Anna', 1700000000000); await fluss();
  assert.equal(srv.posts[0].fuer_konto, 'anna');
  assert.equal('konto' in srv.posts[0], false);
});

test('nobody known when the game ends: no account is guessed, also not after a later sign-in', async () => {
  const ls = {}, srv = server(null), t = tab(ls, srv);
  t.report('Anna', 1700000000000); await fluss();
  assert.equal(queue(ls).length, 1);
  assert.equal('konto' in queue(ls)[0], false);
  assert.equal(t.retries(), 1, 'signed out: tried again later, as before');
  srv.admin = true;   // the game names no account: the server takes it from an admin only
  await login(t, 'bert');
  await t.Konto.senden(); await fluss();
  assert.equal('fuer_konto' in srv.posts[srv.posts.length - 1], false);
  assert.deepEqual(storedAs(srv), [['bert', 'Anna']]);
});

test('signed out: a remembered game is still tried and stays after the 401', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  delete ls['tjkonto.ich']; srv.session = null;
  const t = tab(ls, srv);
  await t.Konto.senden(); await fluss();
  assert.deepEqual(kept(ls), ['anna']);
  assert.equal(t.retries(), 1);
});

// The held report of the winning game: A opened the statistics, then B signed in from a second tab
async function heldGameOfAnna() {
  const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv), held = game.held('Anna', 1700000000000);
  held.statistik();
  await login(tab(ls, srv, { path: '/login' }), 'bert');
  return { ls, srv, game, held };
}

for (const [how, finish] of [['decision', (g, h) => g.decide(h)], ['statistics after the decision', (g, h) => { g.close(); h.statistik(); }],
  ['recovery of the held report', (g, h) => { h.nachholen(); }], ['statistics opened again, then decision', (g, h) => { h.statistik(); g.decide(h); }]]) {
  test(`held report after an account switch keeps its account: ${how}`, async () => {
    const { ls, srv, game, held } = await heldGameOfAnna();
    finish(game, held); await fluss();
    assert.deepEqual(kept(ls), ['anna']);
    assert.deepEqual(srv.posts, []);
  });
}

test('a held report without a known account stays without one when it is rebuilt', async () => {
  const ls = {}, srv = server(null), game = tab(ls, srv), held = game.held('Anna', 1700000000000);
  held.statistik();
  await login(tab(ls, srv, { path: '/login' }), 'bert');
  srv.offline = true; game.decide(held); await fluss();
  assert.equal(queue(ls).length, 1);
  assert.equal('konto' in queue(ls)[0], false);
});

test('a held report that the full storage refused still keeps its account', async () => {
  const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv, { full: (k) => k.endsWith('.offen') }), held = game.held('Anna', 1700000000000);
  held.statistik();
  assert.equal(HELD in ls, false);
  await login(tab(ls, srv, { path: '/login' }), 'bert');
  game.decide(held); await fluss();
  assert.deepEqual(kept(ls), ['anna']);
});

test('the held report of an earlier game does not pass its account on to the next one', async () => {
  const { ls, srv, game } = await heldGameOfAnna();
  srv.offline = true; game.decide(game.held('Bert', 1700000900000)); await fluss();
  assert.deepEqual(kept(ls), ['bert']);
});

test('412: the game stays, is not set aside, the account is asked again and own games go out at once', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  srv.session = 'bert';   // this browser still believes it is A
  srv.offline = true; tab(ls, srv).report('Bert', 1700000200000); await fluss(); srv.offline = false;
  const [ofAnna, ofBert] = queue(ls);
  ls['tjkonto.queue'] = JSON.stringify([ofAnna, { ...ofAnna, id: 'second-of-anna' }, { ...ofBert, konto: 'bert', spieler: [{ ...ofBert.spieler[0], konto: 'bert' }] }]);
  const t = tab(ls, srv);
  await t.Konto.senden(); await fluss();
  assert.equal(JSON.parse(ls['tjkonto.ich']).konto, 'bert');
  assert.deepEqual(t.timers.map((x) => x.ms), [0], 'starts over at once');
  t.timers[0].f(); await fluss();
  assert.deepEqual(storedAs(srv), [['bert', 'Bert']]);
  assert.equal(srv.posts.filter((g) => g.spieler[0].name === 'Anna').length, 1, 'one refusal ends the run, no second try under B');
  assert.deepEqual(kept(ls), ['anna', 'anna']);
  assert.equal('tjkonto.abgelehnt' in ls, false);
  assert.equal(t.retries(), 0);
});

for (const [why, prepare] of [['the server keeps refusing', (srv) => { srv.refuseAll = true; }],
  ['the session has ended meanwhile', (srv) => { srv.refuseAll = true; srv.hold = Promise.resolve().then(() => { srv.session = null; }); }]]) {
  test(`412 without another account to switch to (${why}): one try, then only after a minute`, async () => {
    const { ls, srv } = await waitingGameOfAnna();
    prepare(srv);
    const t = tab(ls, srv);
    await t.Konto.senden(); await fluss();
    assert.equal(srv.posts.length, 1);
    assert.deepEqual(t.timers.map((x) => x.ms), [60000]);
    assert.deepEqual(kept(ls), ['anna']);
    assert.equal('tjkonto.abgelehnt' in ls, false);
  });
}

test('a switch during sending: the games of the new account get their retry', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  let release;
  srv.hold = new Promise((r) => { release = r; });
  const t = tab(ls, srv), run = t.Konto.senden();
  await fluss();
  ls['tjkonto.ich'] = signedIn('bert')['tjkonto.ich'];
  ls['tjkonto.queue'] = JSON.stringify([...queue(ls), { ...queue(ls)[0], id: 'of-bert', konto: 'bert' }]);
  release(); await run;
  assert.equal(t.retries(), 1);
});

test('rename in this browser moves the remembered account of waiting and held reports', async () => {
  const { ls, srv, first } = await waitingGameOfAnna();
  first.held('Anna', 1700000500000).statistik();
  await first.Konto.benutzernameAendern('anne', 'x');
  assert.deepEqual(kept(ls), ['anne']);
  assert.equal(JSON.parse(ls[HELD]).d.konto, 'anne');
  await first.Konto.senden(); await fluss();
  assert.deepEqual(storedAs(srv), [['anne', 'Anna']]);
});

test('rename on another device: the account list moves the waiting game before it is judged', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  srv.session = 'anne'; srv.former = { anne: ['anna'] };
  ls['tjkonto.ich'] = signedIn('anne')['tjkonto.ich'];
  const t = tab(ls, srv);
  await t.Konto.senden(); await fluss();
  assert.deepEqual(storedAs(srv), [['anne', 'Anna']]);
  assert.deepEqual(queue(ls), []);
});

// Two tabs of an admin: the first one loaded its account list before the rename, the second one already reads the new name
test('an admin renamed on another device: the game of the tab with the old account list keeps its account', async () => {
  const srv = Object.assign(server('anna'), { admin: true }), ls = signedIn('anna'), one = tab(ls, srv);
  await one.Konto.ich(true); await one.Konto.konten(); await fluss(); one.begin();
  srv.session = 'anne'; srv.former.anne = ['anna'];
  const two = tab(ls, srv); await two.Konto.ich(true); await fluss();
  one.report('Anna', START); await fluss(); await fluss();
  assert.deepEqual(sentTo(srv), [['anne', 'anne']]);
  assert.deepEqual(kept(ls), []);
});

// The second tab has already moved account and waiting games to the new name: for the first one the game is its own
for (const [when, offline] of [['began after the rename', false], ['waited offline during the rename', true]])
  test(`an admin renamed on another device: a game that ${when} keeps its account`, async () => {
    const srv = Object.assign(server('anna'), { admin: true, offline }), ls = signedIn('anna'), one = tab(ls, srv);
    await one.Konto.ich(true); await one.Konto.konten(); await fluss();
    if (offline) { one.begin(); one.report('Anna', START); await fluss(); }
    srv.session = 'anne'; srv.former.anne = ['anna'];
    const two = tab(ls, srv); await two.Konto.ich(true); await two.Konto.konten(); await fluss();
    srv.offline = false;
    if (offline) await one.Konto.senden(); else { one.begin(); one.report('Anna', START); }
    await fluss(); await fluss();
    assert.deepEqual(sentTo(srv), [['anne', 'anne']]);
    assert.deepEqual(queue(ls), []);
  });

// The list of a player does not show every guest the server knows: only the list of an admin may remove accounts
for (const listFails of [false, true])
  test(`the account changes from an admin to a player while sending${listFails ? ' and the account list fails: the game waits' : ': the guest keeps the account'}`, async () => {
    const srv = Object.assign(server('anna'), { admin: true }), ls = signedIn('anna'), one = tab(ls, srv);
    await one.Konto.ich(true);
    const ofBert = { id: 'b1', konto: 'bert', spieler: [{ name: 'Bert', konto: 'bert' }, { name: 'Guest', konto: 'guest' }] };
    ls['tjkonto.queue'] = JSON.stringify([{ id: 'a1', konto: 'anna', spieler: [{ name: 'Anna', konto: 'anna' }] }, ofBert]);
    let release; srv.hold = new Promise((resolve) => { release = resolve; });
    const run = one.Konto.senden(); await fluss();
    srv.hold = null; release(); await Promise.resolve();
    Object.assign(ls, signedIn('bert')); srv.session = 'bert'; srv.admin = false; srv.accountsDown = listFails;
    await run; await fluss();
    if (listFails) assert.deepEqual(queue(ls), [ofBert]);
    else assert.deepEqual(srv.posts.find((g) => g.id === 'b1').spieler.map((p) => p.konto), ['bert', 'guest']);
  });

// A tab used by a player before the admin signs in, with a waiting game of the admin against a third account
const LISTS = { anna: ['bert', 'cleo'], bert: ['anna'] };
const ADMIN_ANNA = JSON.stringify({ konto: 'anna', anzeigename: 'Anna', admin: true });
const annaAgainstCleo = { id: 'a1', konto: 'anna', spieler: [{ name: 'Anna', konto: 'anna' }, { name: 'Cleo', konto: 'cleo' }] };
const accountsIn = (srv) => srv.stored.map(({ game }) => game.spieler.map((p) => p.konto));

test('the account list was read by a player with the admin as guest: the game of the admin keeps every account', async () => {
  const srv = Object.assign(server('bert'), { lists: LISTS }), ls = signedIn('bert'), one = tab(ls, srv);
  await one.Konto.konten();
  Object.assign(srv, { session: 'anna', admin: true });
  Object.assign(ls, { 'tjkonto.ich': ADMIN_ANNA, 'tjkonto.queue': JSON.stringify([annaAgainstCleo]) });
  await one.Konto.senden(); await fluss();
  assert.deepEqual(accountsIn(srv), [['anna', 'cleo']]);
});

// The session belongs to a player while the admin reads the list, and to the admin again when the game would go out
for (const [when, secondRead] of [['the page still names the admin', () => {}],
  ['the page names the player too, who has the admin as guest', (srv, ls) => { srv.lists = LISTS; Object.assign(ls, signedIn('bert')); }]])
  test(`another account is signed in only while the account list is read, ${when}: the game waits instead of losing its accounts`, async () => {
    const srv = Object.assign(server('bert'), { admin: true }), ls = { 'tjkonto.ich': ADMIN_ANNA, 'tjkonto.queue': JSON.stringify([annaAgainstCleo]) };
    let reads = 0;
    srv.afterList = () => { reads += 1; if (reads === 1) secondRead(srv, ls); else srv.session = 'anna'; };
    await tab(ls, srv).Konto.senden(); await fluss();
    assert.equal(reads, 2);
    assert.deepEqual(srv.posts, []);
    assert.deepEqual(queue(ls), [annaAgainstCleo]);
  });

test('the account list cannot be loaded: own games go out, games of others wait', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  srv.session = 'bert'; srv.accountsDown = true;
  ls['tjkonto.ich'] = signedIn('bert')['tjkonto.ich'];
  const t = tab(ls, srv);
  t.report('Bert', 1700000200000); await fluss();
  assert.deepEqual(storedAs(srv), [['bert', 'Bert']]);
  assert.deepEqual(kept(ls), ['anna']);
});

test('an admin whose account list is down and with only foreign games waiting does not retry every minute', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  srv.session = 'bert'; srv.accountsDown = true; srv.admin = true;
  ls['tjkonto.ich'] = JSON.stringify({ konto: 'bert', admin: true });
  const t = tab(ls, srv);
  await t.Konto.senden(); await fluss();
  assert.equal(t.retries(), 0);
});

test('the number of waiting games on the band leaves out games of another account', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  const game = queue(ls)[0];
  ls['tjkonto.queue'] = JSON.stringify([game, { ...game, id: 'second' }, { ...game, id: 'third', konto: 'bert' }]);
  ls['tjkonto.ich'] = signedIn('bert')['tjkonto.ich'];
  const t = tab(ls, srv);
  assert.equal(t.Konto.offen(), 1);
  t.Konto.bandZeigen();
  assert.equal(t.band(), 'NICHT ANGEMELDET · 1 SPIEL WARTET');
  delete ls['tjkonto.ich'];
  assert.equal(t.Konto.offen(), 3, 'nobody signed in: all games waiting on the device');
});

// Storage written by the version before the account was remembered: one queued game and one held report, both without `konto`
const OLD_QUEUE = '[{"id":"60858545-f3c3-46ff-a889-ca606e9b0967","spiel":"atc","modus":"","start":1700000000000,"ende":1700000060000,"spieler":[{"name":"Anna","bot":false,"stufe":null,"ergebnis":{"darts":1},"nr":0,"konto":"anna"}],"wuerfe":[{"nr":0,"spieler":0,"x":0,"y":-130,"n":20,"m":1}],"aufnahmen":[{"spieler":0,"nr":0,"summe":20,"darts":1,"bust":false}],"ergebnis":{}}]';
const OLD_HELD = '{"d":{"id":"3d56e1ed-955e-4ca6-af27-8b22a063ad70","spiel":"atc","modus":"","start":1700000100000,"ende":1700000160000,"spieler":[{"name":"Anna","bot":false,"stufe":null,"ergebnis":{"darts":1},"nr":0,"konto":"anna"}],"wuerfe":[{"nr":0,"spieler":0,"x":0,"y":-130,"n":20,"m":1}],"aufnahmen":[{"spieler":0,"nr":0,"summe":20,"darts":1,"bust":false}],"ergebnis":{}},"schl":"tjkonto.gesendet.atc.1700000100000","n":"1"}';

test('state of the previous version: a game naming exactly one account goes out under that one', async () => {
  const ls = { ...signedIn('bert'), 'tjkonto.queue': OLD_QUEUE, [HELD]: OLD_HELD }, srv = server('bert'), t = tab(ls, srv);
  assert.equal(t.Konto.offen(), 0);
  t.held('Anna', 1700000100000).nachholen(); await fluss();
  await t.Konto.senden(); await fluss();
  assert.deepEqual(srv.posts, []);
  await login(t, 'anna'); await t.Konto.senden(); await fluss();
  assert.deepEqual(srv.stored.map(({ account, id }) => [account, id]), [['anna', '60858545-f3c3-46ff-a889-ca606e9b0967'], ['anna', '3d56e1ed-955e-4ca6-af27-8b22a063ad70']]);
  assert.deepEqual(srv.posts.map((g) => g.fuer_konto), ['anna', 'anna']);
  assert.deepEqual(queue(ls), []);
});

for (const [label, players] of [['no account', [{ name: 'Anna' }]], ['two accounts', [{ name: 'Anna', konto: 'anna' }, { name: 'Bert', konto: 'bert' }]]]) {
  test(`state of the previous version with ${label} among the players goes out under whoever is signed in`, async () => {
    const [old] = JSON.parse(OLD_QUEUE), ls = { ...signedIn('bert'), 'tjkonto.queue': JSON.stringify([{ ...old, spieler: players }]) }, srv = server('bert'), t = tab(ls, srv);
    srv.admin = label === 'no account';   // the server takes a game without its sender among the players from an admin only
    await t.Konto.senden(); await fluss();
    assert.deepEqual(srv.stored.map(({ account }) => account), ['bert']);
    assert.deepEqual(srv.posts.filter((g) => 'fuer_konto' in g), []);
  });
}

// ---------- The account of a game is the one signed in when it began (assets/spielstand.js) ----------
const START = 1700000000000;
const STORED_GAME = 'od-spiel-v1-atc';
const owners = (ls) => queue(ls).map((g) => [g.konto, g.spieler[0].konto]);
const sentTo = (srv) => srv.stored.map(({ account, game }) => [account, game.spieler[0].konto]);
const rejected = (ls) => JSON.parse(ls['tjkonto.abgelehnt'] || '[]');

// The game of `ls`'s first account ended while another one is signed in: it waits, then goes out once under its own
async function waitsForAnna(t, ls, srv) {
  await fluss();
  assert.deepEqual([owners(ls), srv.posts, rejected(ls)], [[['anna', 'anna']], [], []]);
  await login(t, 'anna'); await t.Konto.senden(); await fluss();
  assert.deepEqual([sentTo(srv), queue(ls)], [[['anna', 'anna']], []]);
}

for (const [label, other, admin] of [['another account', 'bert', false], ['an admin', 'bert', true], ['an account with the same display name', 'anne', false]]) {
  test(`the account changes during a game to ${label}: the game stays with the one that began it`, async () => {
    const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv), second = tab(ls, srv);
    game.begin(); srv.admin = admin;
    await login(second, other);
    ls['tjkonto.konten'] = JSON.stringify([{ name: other, anzeigename: NAMES[other] }]);
    game.report('Anna', START);
    await waitsForAnna(second, ls, srv);
  });
}

test('the account changes during a game: only the own name stands for its account, the other player gets none', async () => {
  const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv), second = tab(ls, srv);
  game.begin();
  await login(second, 'bert');
  game.Konto.melde({ spiel: 'atc', modus: '', start: START, schluessel: START, runde: [{ name: 'Carl' }, { name: 'Anna' }], wer: 'wer',
    wuerfe: [{ wer: 'Anna', n: 20, m: 1, x: 0, y: -130 }], aufnahmen: [], entschieden: true });
  await fluss();
  assert.deepEqual(queue(ls).map((g) => g.spieler.map((p) => [p.name, p.konto ?? null])), [[['Carl', null], ['Anna', 'anna']]]);
});

test('the account changes and the page is reloaded: the restored game stays with the one that began it', async () => {
  const ls = signedIn('anna'), srv = server('anna');
  tab(ls, srv).begin();
  const second = tab(ls, srv); await login(second, 'bert');
  const game = tab(ls, srv); game.reload(); game.write(); game.report('Anna', START);
  await waitsForAnna(second, ls, srv);
});

test('the report comes after the finished game dropped its stored state: the account of the game still applies', async () => {
  const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv), second = tab(ls, srv);
  game.begin(); game.save.clear('atc');
  await login(second, 'bert');
  game.report('Anna', START);
  await waitsForAnna(second, ls, srv);
});

// The page drops the stored state when a game is won; with the winning dart corrected the same game goes on and is stored again
test('a won game is corrected after the account changed: it keeps its account', async () => {
  const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv), second = tab(ls, srv);
  game.begin(); game.save.clear('atc');
  await login(second, 'bert');
  game.click('stWeiter'); game.write(); game.report('Anna', START);
  await waitsForAnna(second, ls, srv);
});

test('the next game in the same page belongs to the account signed in when it begins', async () => {
  const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv);
  game.begin(); game.report('Anna', START); await fluss();
  await login(tab(ls, srv), 'bert');
  game.begin(); game.report('Bert', START + 200000); await fluss();
  assert.deepEqual([sentTo(srv), queue(ls)], [[['anna', 'anna'], ['bert', 'bert']], []]);
});

test('a second tab starts its own game on the same page: the first game keeps its account', async () => {
  const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv), second = tab(ls, srv);
  game.begin();
  await login(second, 'bert'); second.begin();
  game.write(); game.report('Anna', START);
  await waitsForAnna(second, ls, srv);
});

for (const here of [false, true]) {
  test(`renamed during a game ${here ? 'in another tab of this browser' : 'on another device'}: the game goes out once under the new name`, async () => {
    const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv), second = tab(ls, srv);
    game.begin(); srv.former = { anne: ['anna'] };
    if (here) { await second.Konto.benutzernameAendern('anne', 'x'); await second.Konto.ich(true); }
    else { srv.session = 'anne'; await second.Konto.ich(true); }
    assert.equal(JSON.parse(ls[STORED_GAME]).owner.konto, here ? 'anne' : 'anna');
    game.report('Anna', START); await fluss();
    assert.deepEqual([srv.stored.map((g) => g.account), queue(ls), rejected(ls)], [['anne'], [], []]);
  });
}

test('the session ends during a game and another account signs in: the game waits for its own', async () => {
  const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv), second = tab(ls, srv);
  game.begin(); srv.session = null; await game.Konto.ich(true);
  assert.equal(ls['tjkonto.ich'], undefined);
  game.report('Anna', START); await fluss();
  await login(second, 'bert'); await second.Konto.senden();
  await waitsForAnna(second, ls, srv);
});

for (const [label, state] of [['nobody was signed in when it began (guest, paired device)', null],
  ['it was saved by the previous version', { v: 1, fp: 'fp', saved: START, state: { n: 1 } }],
  ['the stored owner is damaged', { v: 1, fp: 'fp', saved: START, owner: { konto: 5 }, state: { n: 1 } }]]) {
  test(`a game goes out under whoever is signed in at its end if ${label}`, async () => {
    const ls = state ? { ...signedIn('anna'), [STORED_GAME]: JSON.stringify(state) } : {}, srv = server(state ? 'anna' : null), game = tab(ls, srv);
    if (state) game.reload(); else game.begin();
    game.write();
    await login(tab(ls, srv), 'bert');
    game.write(); game.report('Bert', START); await fluss();
    assert.deepEqual([sentTo(srv), queue(ls)], [[['bert', 'bert']], []]);
  });
}

for (const newGame of [false, true]) {
  test(`a held report keeps the account of its game (${newGame ? 'given up with the next game' : 'decided'})`, async () => {
    const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv), second = tab(ls, srv);
    game.begin();
    const win = game.held('Anna', START);
    win.statistik();
    await login(second, 'bert');
    if (newGame) { win.nachholen(); game.begin(); } else game.decide(win);
    await waitsForAnna(second, ls, srv);
  });
}

// A tournament match (assets/tournament-link.js) reads its state at once, there is no new-game step
for (const saved of [false, true]) {
  test(`tournament match ${saved ? 'loaded again after the account changed' : 'begun before the account changed'}: it keeps its account`, async () => {
    const ls = signedIn('anna'), srv = server('anna'), second = tab(ls, srv);
    let game = tab(ls, srv);
    game.save.read('atc', 'fp', { n: 'n' });
    if (saved) game.write();
    await login(second, 'bert');
    if (saved) { game = tab(ls, srv); game.save.read('atc', 'fp', { n: 'n' }); }
    game.report('Anna', START);
    await waitsForAnna(second, ls, srv);
  });
}

test('200 waiting games of another account do not block the games of the signed-in one', async () => {
  const { ls, srv } = await waitingGameOfAnna(), [waiting] = queue(ls);
  ls['tjkonto.queue'] = JSON.stringify(Array.from({ length: 200 }, (_, i) => ({ ...waiting, id: `a${i}` })));
  const t = tab(ls, srv); await login(t, 'bert');
  t.report('Bert', START + 200000); await fluss();
  assert.deepEqual([sentTo(srv), queue(ls).length, t.band()], [[['bert', 'bert']], 200, null]);
});

test('full storage and another account signed in: the new game is not sent under it, the player is told', async () => {
  const ls = signedIn('anna'), srv = server('anna'), game = tab(ls, srv, { full: (k) => k === 'tjkonto.queue' });
  game.begin();
  await login(tab(ls, srv), 'bert');
  game.report('Anna', START); await fluss();
  assert.deepEqual([srv.posts, game.band()], [[], 'SPIEL NICHT GESPEICHERT · GERÄTESPEICHER VOLL']);
});

test('412 while the new identity cannot be stored: one attempt a minute instead of restarting at once', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  srv.session = 'bert';
  const t = tab(ls, srv, { full: (k) => k === 'tjkonto.ich' });
  await t.Konto.senden(); await fluss();
  assert.deepEqual([srv.posts.length, t.retries(), t.timers.filter((x) => x.ms === 0).length], [1, 1, 0]);
});

test('leaving the page with a game of another account waiting: the own game is sent in the same step', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  srv.session = 'bert'; ls['tjkonto.ich'] = signedIn('bert')['tjkonto.ich'];
  const t = tab(ls, srv);
  t.report('Bert', START + 200000);
  assert.deepEqual(srv.posts.map((g) => g.fuer_konto), ['bert']);
  await fluss();
  assert.deepEqual(kept(ls), ['anna']);
});

test('a foreign game stays foreign when the signed-in account cannot be stored', async () => {
  const { ls, srv } = await waitingGameOfAnna();
  delete ls['tjkonto.ich']; srv.session = 'bert';
  const t = tab(ls, srv, { full: (k) => k === 'tjkonto.ich' });
  await t.Konto.senden(); await fluss();
  assert.deepEqual([srv.posts, kept(ls)], [[], ['anna']]);
});

// The device cannot keep a finished game of an admin; one of the other players carries an account the server no longer knows
async function unkeptGameWithGoneAccount({ admin = true, accountsDown = false } = {}) {
  const ls = signedIn('anna'), srv = Object.assign(server('anna'), { admin, accountsDown }), t = tab(ls, srv, { full: (k) => k === 'tjkonto.queue' });
  await t.Konto.ich(true);   // remembers whether this is an admin, as every page does on load
  t.Konto.melde({ spiel: 'atc', modus: '', start: START, schluessel: START, runde: [{ name: 'Anna', konto: 'anna' }, { name: 'Carl', konto: 'gone' }], wer: 'wer',
    wuerfe: [{ wer: 'Anna', n: 20, m: 1, x: 0, y: -130 }], aufnahmen: [], entschieden: true });
  await fluss();
  return { posted: srv.posts.map((g) => g.spieler.map((p) => p.konto ?? null)), band: t.band() };
}

for (const [label, options, accounts, band] of [
  ['an admin sends it without the unknown account', {}, ['anna', null], null],
  ['for everyone else the server decides about the account', { admin: false }, ['anna', 'gone'], null],
  ['an admin without the account list sends it as it is', { accountsDown: true }, ['anna', 'gone'], 'SERVER NICHT ERREICHBAR']]) {
  test(`full storage, a player with an unknown account: ${label}`, async () => {
    assert.deepEqual(await unkeptGameWithGoneAccount(options), { posted: [accounts], band });
  });
}
