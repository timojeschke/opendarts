// An online match is played by the rules of the match. They never become the own x01 settings (browser and account),
// so a stored local game is still there afterwards. Real page code in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const SPIELSTAND_JS = lies('assets/spielstand.js');
const END = `\n;globalThis.__T={ dart, pStat, confirm: () => frageOk(), get runde(){return runde}, get rules(){return E()}, get toThrow(){return dranIdx}, get thrown(){return spiel().aufnahme.length},
  correct: (i, f) => korrigieren(i, f), board: (state) => bmZustand(state), connectBoard: (own) => { boardDa = true; bmEigen = own; bmUebernehmen({ running: true, status: 'Throw', event: 'Takeout finished', numThrows: 0, throws: [] }); } };`;
const ID = 'a'.repeat(32), STORED = 'od-spiel-v1-x01', OWN = 'tjx01.v1', REMEMBERED = 'tjeinst.x01';
const T20 = { n: 20, m: 3, x: 0, y: -100 }, BULL = { n: 25, m: 2, x: 0, y: 0 };
const own = { start: 501, out: 'double', inn: 'straight', legs: 3, sets: 0, setsWahl: 3, anwurf: 'reihe', bullRegel: 'pdc', botTempo: 1 };
const rules = { start: 170, out: 'single', inn: 'double', legs: 2, sets: 1 };
const pick = (json) => Object.fromEntries(Object.keys(rules).map((k) => [k, JSON.parse(json)[k]]));
const ownRules = Object.fromEntries(Object.keys(rules).map((k) => [k, own[k]]));
const settle = () => new Promise(setImmediate);

// One visit to the page. match: state the server holds (online page), otherwise the local page.
// account: what GET einstellungen/x01 answers, on request of the test. sendVisit: answers the POST of an own visit.
// poll: answers the long poll. A match of { match: an Error } lets the state request fail
function open({ storage, match = null, account = null, sendVisit = () => new Promise(() => {}), poll = () => new Promise(() => {}) }) {
  const load = [], intervals = [], sent = [], posted = [], asked = [], appended = [], visits = [], said = [];
  let answerAccount = () => {};
  const api = (method, path, sent) => {
    if (method === 'POST') posted.push(path);
    else if (path === ID) asked.push(path);
    if (path === `${ID}/aufnahme`) { const { nr } = sent; visits.push(nr) }
    if (path === ID && method === 'GET') return match.match instanceof Error ? Promise.reject(match.match) : Promise.resolve(match.match || match);
    if (path.startsWith(`${ID}/ereignisse`)) return poll();
    return path === `${ID}/aufnahme` ? sendVisit() : new Promise(() => {});
  };
  const reply = (data) => ({ ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => data });
  const fetch = (url, init) => {
    if (init.method === 'PUT') sent.push({ url, data: JSON.parse(init.body) });
    if (account && url === '/api/einstellungen/x01' && init.method === 'GET') return new Promise((ok) => { answerAccount = () => ok(reply({ daten: account })); });
    asked.push(url);
    return Promise.resolve(reply(null));
  };
  const page = ladeSeite({ datei: 'x01.html', pfad: '/x01', suche: match ? `?online=${ID}` : '', speicher: storage, ende: END,
    elemente: { stat: element({ hidden: true }) },
    fenster: { fetch, performance: { getEntriesByType: () => [{ type: 'navigate' }] }, CALLER: { sage: (text) => said.push(text), einbauen() {} } },
    vorher: (f) => {
      vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' });
      f.Online = { api };
      f.addEventListener = (type, fn) => { if (type === 'load') load.push(fn); };
      f.setInterval = (fn) => { intervals.push(fn); return intervals.length; };
      f.document.body.append = f.document.body.appendChild = (n) => appended.push(n);
    } });
  return { ...page, sent, posted, visits, said,
    stateRequests: () => asked.filter((p) => p === ID).length,
    join: async () => { load.forEach((fn) => fn()); await settle(); },
    accountArrives: async () => { answerAccount(); await settle(); await settle(); },
    // the settings watcher of the account module, then the delayed PUT
    tick: async () => { intervals.forEach((fn) => fn()); page.timer.filter((t) => t.ms === 800 && !t.aus).forEach((t) => t.f()); await settle(); },
    asksToLeave: () => appended.some((n) => n.id === 'verlDlg' && n.classList.contains('an')),
    asksForStoredGame: () => appended.some((n) => n.id === 'wfDlg') };
}
const serverMatch = (darts = [], changed = {}) => ({ ich: 0, status: 'laeuft', regel: 2, einstellungen: { ...rules, ...changed },
  spieler: [{ anzeigename: 'P1', konto: 'p1' }, { anzeigename: 'P2', konto: 'p2' }], anwurf: 0, ereignis_nr: darts.length,
  aufnahmen: darts.map((d) => ({ spieler: 0, darts: d, check: true, bust: false, summe: 170, rest: 0 })) });

// A device with its own settings and a running local game
function deviceWithStoredGame() {
  const a = open({ storage: { [OWN]: JSON.stringify({ mit: [0], profile: [{ name: 'P1' }], einst: own }), [REMEMBERED]: JSON.stringify(own) } });
  a.klick('sLos');
  a.T.dart({ ...T20 });
  assert.ok(a.ls[STORED], 'the local game is stored');
  return a.ls;
}

test('x01: after an online match the own settings are unchanged and the stored game is asked about', opt, async () => {
  const before = deviceWithStoredGame();
  const online = open({ storage: before, match: serverMatch([[T20, T20, BULL]], { inn: 'straight' }) });   // the replayed leg is won, which saves
  await online.join();
  await online.tick();
  assert.deepEqual(pick(JSON.stringify(JSON.parse(online.ls[OWN]).einst)), ownRules, 'settings of the page');
  assert.deepEqual(pick(online.ls[REMEMBERED]), ownRules, 'remembered settings');
  assert.deepEqual(online.sent.filter((s) => s.url === '/api/einstellungen/x01'), [], 'nothing of the match reaches the account');
  const b = open({ storage: online.ls });
  assert.ok(b.asksForStoredGame(), 'continue or new game');
  assert.equal(b.ls[STORED], before[STORED], 'with the old state');
});

test('x01 online: the match is played by its own rules, also after a reload in the middle', opt, async () => {
  const storage = deviceWithStoredGame();
  const online = open({ storage, match: serverMatch() });
  await online.join();
  assert.deepEqual(pick(JSON.stringify(online.T.rules)), rules);
  assert.equal(online.T.pStat(online.T.runde[0]).rest, 170);
  await online.tick();
  const reloaded = open({ storage: online.ls, match: serverMatch() });
  await reloaded.join();
  assert.deepEqual(pick(JSON.stringify(reloaded.T.rules)), rules);
  assert.equal(reloaded.T.pStat(reloaded.T.runde[0]).rest, 170);
});

test('x01 online: account settings that arrive late do not change the running match', opt, async () => {
  const online = open({ storage: {}, match: serverMatch(), account: { ...own, start: 701 } });
  await online.join();
  await online.accountArrives();
  assert.equal(online.T.rules.start, 170, 'the match keeps its rules');
  assert.equal(JSON.parse(online.ls[REMEMBERED]).start, 701, 'the own settings come from the account');
});

test('x01 online: a setting of the device changed during the match is kept', opt, async () => {
  const online = open({ storage: deviceWithStoredGame(), match: serverMatch() });
  await online.join();
  online.elemente.sTempo.oninput({ target: { value: '2' } });
  assert.equal(online.T.rules.botTempo, 2);
  assert.equal(JSON.parse(online.ls[OWN]).einst.botTempo, 2);
  assert.deepEqual(pick(JSON.stringify(JSON.parse(online.ls[OWN]).einst)), ownRules);
});

// On the match page every throw of a new game would go to the old match and bring that match back
test('x01 online: a new game from the statistics opens the local page', opt, async () => {
  const online = open({ storage: deviceWithStoredGame(), match: serverMatch() });
  await online.join();
  online.klick('stNeu');
  assert.equal(online.fenster.location.href, '/x01');
  assert.ok(online.ls[STORED], 'which asks about the stored game');
});

// The match is won while the network is away: the page still holds the winning visit
const ONE_LEG = { inn: 'straight', legs: 1, sets: 0 };
const failure = (code) => Object.assign(new Error('request failed'), { code });
async function visitWithoutNetwork({ darts, finish, tapNewGame = false, start = serverMatch([], ONE_LEG) }) {
  const server = { visit: () => Promise.reject(failure(0)), match: start };
  let deliverEvents = () => {}, failPoll = () => {};
  const page = open({ storage: deviceWithStoredGame(), match: server, sendVisit: () => server.visit(),
    poll: () => new Promise((ok, no) => { deliverEvents = ok; failPoll = no; }) });
  await page.join();
  darts.forEach((d) => page.T.dart({ ...d }));
  finish(page);
  await settle();
  const runTimers = async (ms) => { page.timer.filter((t) => t.ms === ms && !t.aus).forEach((t) => { t.aus = true; t.f(); }); await settle(); await settle(); };
  if (tapNewGame) page.klick('stNeu');
  const event = async (ev) => { deliverEvents({ ereignisse: [ev] }); await settle(); await settle(); };
  // the long poll breaks off and comes back: the page then loads the whole state again
  const reconnect = async () => { failPoll(failure(0)); await settle(); await runTimers(1000); deliverEvents({ ereignisse: [] }); await settle(); await settle(); };
  const throwDarts = (count) => Array.from({ length: count }, () => page.T.dart({ ...S1 }));
  const band = () => ({ shown: page.elemente.erg.classList.contains('an') && !page.elemente.erg.classList.contains('raus'), text: page.elemente.ergBand.innerHTML });
  const ownStat = () => page.T.pStat(page.T.runde[0]);
  // any visit of this player, ended with OK on a check or with the button
  const throwVisit = async (darts) => { darts.forEach((d) => page.T.dart({ ...d })); page.T.confirm(); page.klick('btnNext'); await settle(); await settle(); };
  const leave = async () => { page.klick('eRaus'); page.klick('verlJa'); await settle(); };
  return { correct: page.T.correct, board: page.T.board, connectBoard: page.T.connectBoard, reconnect, throwDarts, throwVisit, leave, ownStat, band, said: page.said, thrown: () => page.T.thrown, finishVisit: async () => { throwDarts(1); page.klick('btnNext'); await settle(); await settle(); },
    holdState: () => { let answer; server.match = new Promise((ok) => { answer = ok; }); return async (state) => { answer(state); await settle(); await settle(); }; },
    serverHolds: (match) => { server.match = match; },
    serverAnswers: (visit) => { server.visit = visit; },
    klick: page.klick, asks: page.asksToLeave, href: () => page.fenster.location.href, gaveUp: () => page.posted.includes(`${ID}/aufgeben`),
    statisticsOpen: () => !page.elemente.stat.hidden, toThrow: () => page.T.toThrow, opponentShown: () => page.fenster.document.body.classList.contains('fern-dran'),
    nextVisit: async () => { [1, 2, 3].forEach(() => page.T.dart({ ...S1 })); page.klick('btnNext'); await settle(); },
    visits: () => page.visits, stateRequests: page.stateRequests, event, abort: () => event({ nr: 9, art: 'abgebrochen', daten: {} }),
    questionIsDue: () => runTimers(1500), retry: (visit, match = server.match) => { Object.assign(server, { visit, match }); return runTimers(2000); } };
}
const S1 = { n: 1, m: 1, x: 0, y: -50 };
const wonWithoutNetwork = ({ tapNewGame = true } = {}) =>
  visitWithoutNetwork({ darts: [T20, T20, BULL], finish: (page) => page.T.confirm(), tapNewGame });   // OK on the check
const openVisitWithoutNetwork = () => visitWithoutNetwork({ darts: [S1, S1, S1], finish: (page) => page.klick('btnNext') });
const delivered = () => Promise.resolve({}), refused = () => Promise.reject(failure(409));

test('x01 online: a new game waits until the server has the winning visit', opt, async () => {
  const page = await wonWithoutNetwork();
  assert.equal(page.href(), '', 'the page keeps the visit');
  await page.retry(delivered);
  assert.equal(page.href(), '/x01');
});

test('x01 online: a new game asks before it drops a visit the server does not get, and never gives the match up', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.questionIsDue();
  assert.equal(page.asks(), true);
  assert.equal(page.href(), '', 'only the answer leaves');
  await page.retry(refused, failure(0));   // refused and the state not loaded: the question stands
  page.klick('verlJa');
  assert.equal(page.href(), '/x01');
  assert.equal(page.gaveUp(), false);
});

test('x01 online: a player who stays is not sent away by the late delivery', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.questionIsDue();
  page.klick('verlNein');
  await page.retry(delivered);
  assert.equal(page.href(), '');
  page.klick('stNeu');
  assert.equal(page.href(), '/x01', 'the next tap leaves');
});

// The server stored the win and only its answer got lost: the retry is refused because the match is over
test('x01 online: a new game opens when the server already had the winning visit', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.retry(refused, serverMatch([[T20, T20, BULL]], ONE_LEG));
  assert.equal(page.href(), '/x01');
});

test('x01 online: a new game stays in the match when the server refuses the winning visit', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.retry(refused);
  assert.equal(page.href(), '');
});

test('x01 online: a delivered visit alone does not leave the match', opt, async () => {
  const page = open({ storage: {}, match: serverMatch([], ONE_LEG), sendVisit: delivered });
  await page.join();
  [T20, T20, BULL].forEach((d) => page.T.dart({ ...d }));
  page.T.confirm();
  await settle();
  assert.ok(page.posted.includes(`${ID}/aufnahme`), 'the visit went out');
  assert.equal(page.fenster.location.href, '');
});

test('x01 online: a refused visit alone does not leave the match, also when the server has it won', opt, async () => {
  const page = await wonWithoutNetwork({ tapNewGame: false });
  await page.retry(refused, serverMatch([[T20, T20, BULL]], ONE_LEG));
  assert.equal(page.href(), '');
  assert.equal(page.statisticsOpen(), true, 'the match is over, its statistics stay');
});

test('x01 online: a refused new game is forgotten, the next delivered visit does not leave the match', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.retry(refused);
  await page.retry(delivered);   // the server answers again before the next visit
  await page.nextVisit();
  assert.deepEqual(page.visits(), [0, 0, 0], 'the next visit went out, as the first the server takes');
  assert.equal(page.href(), '');
});

test('x01 online: the statistics close when the server plays the match on after refusing the winning visit', opt, async () => {
  const page = await wonWithoutNetwork({ tapNewGame: false });
  assert.equal(page.statisticsOpen(), true);
  await page.retry(refused);
  assert.equal(page.statisticsOpen(), false);
});

test('x01 online: a refused visit keeps the statistics of a match that was aborted', opt, async () => {
  const page = await wonWithoutNetwork({ tapNewGame: false });
  await page.abort();
  await page.retry(refused);
  assert.equal(page.statisticsOpen(), true);
});

test('x01 online: a new game asks while the state of a refused visit cannot be loaded, and never gives the match up', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.retry(refused, failure(0));
  assert.equal(page.href(), '');
  assert.equal(page.statisticsOpen(), true);
  await page.questionIsDue();
  assert.equal(page.asks(), true, 'the waiting new game asks');
  page.klick('verlNein');
  page.klick('stNeu');
  assert.equal(page.href(), '', 'another tap does not leave at once');
  await page.questionIsDue();
  page.klick('verlJa');
  assert.equal(page.href(), '/x01');
  assert.equal(page.gaveUp(), false);
});

test('x01 online: the waiting new game opens once the state of the refused visit arrives', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.retry(refused, failure(0));
  await page.retry(refused, serverMatch([[T20, T20, BULL]], ONE_LEG));
  assert.equal(page.href(), '/x01');
});

test('x01 online: a new game stays when the match is aborted while its state cannot be loaded', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.retry(refused, failure(0));
  await page.abort();
  await page.retry(refused);
  assert.equal(page.href(), '');
  page.klick('stNeu');
  assert.equal(page.href(), '/x01', 'nothing is pending any more');
});

test('x01 online: after a refused visit the state is loaded until it arrives, the visit is not sent again', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(0));
  assert.equal(page.toThrow(), 1, 'the page still shows the opponent');
  await page.retry(refused, serverMatch([], ONE_LEG));
  assert.equal(page.toThrow(), 0, 'the server waits for this player');
  assert.deepEqual(page.visits(), [0, 0]);
});

test('x01 online: a visit thrown while the state is missing is sent after it, once and in order', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(0));
  await page.event({ nr: 1, art: 'aufnahme', konto: 'p2', daten: { nr: 1, aufnahme: { spieler: 1, darts: [S1, S1, S1], check: false, bust: false, summe: 3, rest: 167 } } });
  await page.nextVisit();
  assert.deepEqual(page.visits(), [0, 0], 'nothing overtakes the reload');
  await page.retry(delivered, serverMatch([[S1, S1, S1], [S1, S1, S1]], ONE_LEG));
  assert.deepEqual(page.visits(), [0, 0, 2]);
});

test('x01 online: a match that is not accessible any more is not loaded again', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(403));
  const requests = page.stateRequests();
  await page.retry(refused);
  assert.equal(page.stateRequests(), requests);
});

test('x01 online: a waiting new game opens although the match was aborted before the visit was refused', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.abort();
  // the server holds another visit of this player, so the opponent would be next
  await page.retry(refused, { ...serverMatch([[S1, S1, S1]], ONE_LEG), status: 'abgebrochen' });
  assert.equal(page.href(), '/x01');
  assert.equal(page.opponentShown(), false, 'the ended match is not shown as running');
});

// The player left in the middle of the match while a visit was still unsent
test('x01 online: the statistics of a match given up stay while its state cannot be loaded', opt, async () => {
  const server = { match: serverMatch([], ONE_LEG) };
  const page = open({ storage: {}, match: server, sendVisit: () => Promise.reject(failure(server.match instanceof Error ? 409 : 0)) });
  await page.join();
  [1, 2, 3].forEach(() => page.T.dart({ n: 1, m: 1, x: 0, y: -50 }));
  page.klick('btnNext');
  await settle();
  page.klick('eRaus');
  page.klick('verlJa');
  assert.equal(page.elemente.stat.hidden, false, 'leaving shows the statistics');
  server.match = failure(0);
  page.timer.filter((t) => t.ms === 2000 && !t.aus).forEach((t) => t.f());   // the retry is refused
  await settle(); await settle();
  assert.equal(page.elemente.stat.hidden, false);
});

const opponentVisit = { nr: 1, art: 'aufnahme', konto: 'p2', daten: { nr: 1, aufnahme: { spieler: 1, darts: [S1, S1, S1], check: false, bust: false, summe: 3, rest: 167 } } };
// the server holds the visit of both players: this player is up, one visit later
const bothThrown = () => serverMatch([[S1, S1, S1], [S1, S1, S1]], ONE_LEG);

test('x01 online: darts thrown after a reconnect has loaded the state are not taken back', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(0));
  page.serverHolds(serverMatch([], ONE_LEG));
  await page.reconnect();
  page.throwDarts(2);
  const requests = page.stateRequests();
  await page.retry(refused);
  assert.equal(page.thrown(), 2);
  assert.equal(page.stateRequests(), requests, 'the state is there, nothing to load');
});

test('x01 online: a waiting new game opens when a reconnect has loaded the won match', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.retry(refused, failure(0));
  page.serverHolds(serverMatch([[T20, T20, BULL]], ONE_LEG));
  await page.reconnect();
  await page.retry(refused);
  assert.equal(page.href(), '/x01');
});

test('x01 online: a state requested before the refusal is not taken as the answer to it', opt, async () => {
  const page = await wonWithoutNetwork();
  const answer = page.holdState();
  await page.reconnect();
  await page.retry(refused, serverMatch([[T20, T20, BULL]], ONE_LEG));
  await answer(serverMatch([], ONE_LEG));
  assert.equal(page.href(), '/x01', 'the state loaded after the refusal has the match won');
});

test('x01 online: events wait for a state that is on its way, so no dart is thrown under it', opt, async () => {
  const page = await openVisitWithoutNetwork();
  const answer = page.holdState();
  await page.retry(refused);
  const requests = page.stateRequests();
  await page.event(opponentVisit);
  page.throwDarts(2);
  assert.equal(page.thrown(), 0, 'the page still waits for the state');
  await answer(serverMatch([[S1, S1, S1]], ONE_LEG));   // without the visit of the opponent, the event adds it
  page.throwDarts(2);
  assert.equal(page.thrown(), 2);
  assert.equal(page.stateRequests(), requests, 'one request');
});

test('x01 online: a running visit is finished before the missing state is loaded, then it is sent', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(0));
  await page.event(opponentVisit);
  page.throwDarts(2);
  const requests = page.stateRequests();
  await page.retry(delivered, bothThrown());
  assert.equal(page.thrown(), 2);
  assert.equal(page.stateRequests(), requests);
  await page.finishVisit();
  await page.retry(delivered);
  assert.equal(page.stateRequests(), requests + 1);
  assert.deepEqual(page.visits(), [0, 0, 2]);
});

test('x01 online: the missing state is loaded while this player is up without a dart thrown', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(0));
  await page.event(opponentVisit);
  const requests = page.stateRequests();
  await page.retry(refused, bothThrown());
  assert.equal(page.stateRequests(), requests + 1);
});

test('x01 online: the missing state is loaded while the opponent is in the middle of a visit', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(0));
  await page.event({ nr: 1, art: 'dart', konto: 'p2', daten: { nr: 1, i: 0, dart: S1 } });
  assert.equal(page.thrown(), 1, 'the dart of the opponent is shown');
  const requests = page.stateRequests();
  await page.retry(refused, serverMatch([], ONE_LEG));
  assert.equal(page.stateRequests(), requests + 1);
});

test('x01 online: the band of a match the opponent gave up stays when a visit is refused', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.event({ nr: 5, art: 'ende', daten: { grund: 'aufgegeben', sieger: 0 } });
  assert.equal(page.band().shown, true);
  await page.retry(refused, { ...serverMatch([[S1, S1, S1]], ONE_LEG), status: 'aufgegeben', sieger: 0 });
  assert.equal(page.band().shown, true);
  assert.match(page.band().text, /Sieg\. P1/);
});

test('x01 online: the question of a waiting new game closes when the match turns out to go on', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.questionIsDue();
  assert.equal(page.asks(), true);
  await page.retry(refused);
  assert.equal(page.asks(), false);
  assert.equal(page.href(), '');
});

test('x01 online: a question the player opened elsewhere stays when the match goes on', opt, async () => {
  const page = await wonWithoutNetwork();
  await page.questionIsDue();
  page.klick('verlNein');
  page.klick('eRaus');
  await page.retry(refused);
  assert.equal(page.asks(), true);
});

test('x01 online: a match that is not accessible any more keeps the statistics the player opened', opt, async () => {
  const page = await openVisitWithoutNetwork();
  page.klick('eRaus');
  page.klick('verlJa');
  await page.retry(refused, failure(403));
  assert.equal(page.statisticsOpen(), true);
});

test('x01 online: darts thrown while the missing state is on its way stay, the state is asked for again', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(0));
  await page.event(opponentVisit);
  const answer = page.holdState();
  await page.retry(refused);
  const requests = page.stateRequests();
  page.throwDarts(2);
  await answer(bothThrown());
  assert.equal(page.thrown(), 2);
  await page.finishVisit();
  page.serverHolds(bothThrown());
  await page.retry(delivered);
  assert.equal(page.stateRequests(), requests + 1);
  assert.deepEqual(page.visits(), [0, 0, 2]);
});

test('x01 online: a reconnect during a running visit does not take its darts back while a state is missing', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(0));
  await page.event(opponentVisit);
  page.throwDarts(2);
  page.serverHolds(bothThrown());
  await page.reconnect();
  assert.equal(page.thrown(), 2);
});

test('x01 online: a correction is applied during a running visit once no state is missing any more, the darts stay', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, bothThrown());
  page.throwDarts(2);
  page.serverHolds(serverMatch([[S1, S1, T20], [S1, S1, S1]], ONE_LEG));
  await page.event({ nr: 2, art: 'korrektur' });
  assert.equal(page.thrown(), 2);
  page.serverAnswers(delivered);
  await page.finishVisit();
  assert.equal(page.ownStat().rest, 170 - 62 - 3, 'the corrected visit counts');
});

// refused, the state not loaded, the visit of the opponent arrives: this player is up again, on 167
async function upAgainWithoutState() {
  const page = await openVisitWithoutNetwork();
  await page.retry(refused, failure(0));
  await page.event(opponentVisit);
  return page;
}
const T19 = { n: 19, m: 3, x: 0, y: 100 }, WIN_167 = [T20, T19, BULL], noNetwork = () => Promise.reject(failure(0));

test('x01 online: a winning visit that waits stays a win when the state arrives, and the match is not given up', opt, async () => {
  const page = await upAgainWithoutState();
  await page.throwVisit(WIN_167);
  await page.retry(noNetwork, bothThrown());
  await page.retry(noNetwork);
  assert.equal(page.ownStat().legsGewonnen, 1);
  await page.leave();
  assert.equal(page.gaveUp(), false);
});

test('x01 online: a question opened before the state arrives does not give a won match up', opt, async () => {
  const page = await upAgainWithoutState();
  await page.throwVisit(WIN_167);
  page.klick('eRaus');
  await page.retry(noNetwork, bothThrown());
  page.klick('verlJa');
  assert.equal(page.gaveUp(), false);
});

test('x01 online: a new game waits for a queued win also when the state arrives first', opt, async () => {
  const page = await upAgainWithoutState();
  await page.throwVisit(WIN_167);
  page.klick('stNeu');
  await page.retry(noNetwork, bothThrown());
  assert.equal(page.href(), '', 'the winning visit is still unsent');
  await page.retry(delivered);
  assert.equal(page.href(), '/x01');
  assert.deepEqual(page.visits().filter((nr) => nr === 2), [2, 2], 'refused by the network once, then delivered');
});

test('x01 online: a waiting visit stays on the page when the state arrives', opt, async () => {
  const page = await upAgainWithoutState();
  await page.throwVisit([S1, S1, S1]);
  await page.retry(noNetwork, bothThrown());
  await page.retry(noNetwork);
  assert.equal(page.ownStat().rest, 164);
  assert.equal(page.toThrow(), 1);
  assert.equal(page.ownStat().darts, 6, 'the two visits of this player, each once');
});

test('x01 online: a visit the server has, only its answer got lost, counts once after a reconnect', opt, async () => {
  const page = await openVisitWithoutNetwork();
  page.serverHolds(serverMatch([[S1, S1, S1]], ONE_LEG));
  await page.reconnect();
  assert.equal(page.ownStat().rest, 167);
  assert.equal(page.ownStat().darts, 3);
  assert.equal(page.toThrow(), 1);
});

test('x01 online: a visit delivered while the state is on its way stays on the page', opt, async () => {
  const page = await openVisitWithoutNetwork();
  const answer = page.holdState();
  await page.reconnect();
  await page.retry(delivered);
  await answer(serverMatch([], ONE_LEG));
  assert.equal(page.ownStat().rest, 167);
  assert.equal(page.toThrow(), 1);
});

test('x01 online: a waiting visit that does not fit the state any more is not put on the page', opt, async () => {
  const page = await openVisitWithoutNetwork();
  page.serverHolds({ ...serverMatch([], ONE_LEG), anwurf: 1 });
  await page.reconnect();
  assert.equal(page.ownStat().darts, 0);
  assert.equal(page.toThrow(), 1);
  await page.retry(delivered);
  assert.deepEqual(page.visits(), [0, 0], 'sent as before, the server judges it');
});

test('x01 online: a waiting visit is not put on a match that does not run any more', opt, async () => {
  const page = await openVisitWithoutNetwork();
  page.serverHolds({ ...serverMatch([], ONE_LEG), status: 'abgebrochen' });
  await page.reconnect();
  assert.equal(page.ownStat().darts, 0);
});

test('x01 online: two waiting visits across the end of a leg are both on the page, each sent once', opt, async () => {
  const start = { ...serverMatch([], { inn: 'straight', legs: 3, sets: 0 }), anwurf: 1,
    aufnahmen: [{ spieler: 1, darts: [S1, S1, S1] }], ereignis_nr: 1 };
  const page = await visitWithoutNetwork({ start, darts: [T20, T20, BULL], finish: (p) => p.T.confirm() });
  await page.throwVisit([S1, S1, S1]);
  await page.reconnect();
  assert.equal(page.ownStat().legsGewonnen, 1);
  assert.equal(page.ownStat().rest, 167, 'the first visit of the second leg');
  assert.equal(page.toThrow(), 1);
  await page.retry(delivered);
  assert.deepEqual(page.visits(), [1, 1, 2]);
});

test('x01 online: waiting visits put back on the page are not called again', opt, async () => {
  const page = await upAgainWithoutState();
  await page.throwVisit(WIN_167);
  const calls = page.said.length;
  assert.ok(calls, 'the throws were called');
  await page.retry(noNetwork, bothThrown());
  assert.equal(page.said.length, calls);
});

test('x01 online: a waiting visit that wins a set is still won after the state arrives', opt, async () => {
  const sets = { inn: 'straight', legs: 1, sets: 2 };
  const page = await visitWithoutNetwork({ start: serverMatch([], sets), darts: [T20, T20, BULL], finish: (p) => p.T.confirm() });
  await page.reconnect();
  assert.equal(page.ownStat().sets, 1);
  assert.equal(page.ownStat().legsGewonnen, 1);
});

test('x01 online: the live darts of the opponent are shown after a waiting visit was put back', opt, async () => {
  const page = await openVisitWithoutNetwork();
  await page.reconnect();
  await page.event({ nr: 1, art: 'dart', konto: 'p2', daten: { nr: 1, i: 0, dart: S1 } });
  assert.equal(page.thrown(), 1);
});

test('x01 online: a visit thrown while the state is on its way stays on the page', opt, async () => {
  const page = await visitWithoutNetwork({ darts: [], finish: () => {} });
  const answer = page.holdState();
  await page.reconnect();
  await page.throwVisit([S1, S1, S1]);
  await answer(serverMatch([], ONE_LEG));
  assert.equal(page.ownStat().rest, 167);
  assert.equal(page.toThrow(), 1);
});

test('x01 online: a won leg the server has is not thrown a second time into the next leg', opt, async () => {
  const start = { ...serverMatch([], { inn: 'straight', legs: 3, sets: 0 }), anwurf: 1,
    aufnahmen: [{ spieler: 1, darts: [S1, S1, S1] }], ereignis_nr: 1 };
  const page = await visitWithoutNetwork({ start, darts: [T20, T20, BULL], finish: (p) => p.T.confirm() });
  page.serverHolds({ ...start, aufnahmen: [...start.aufnahmen, { spieler: 0, darts: [T20, T20, BULL] }], ereignis_nr: 2 });
  await page.reconnect();
  assert.equal(page.ownStat().legsGewonnen, 1);
  assert.equal(page.ownStat().rest, 170);
  assert.equal(page.thrown(), 0);
});

test('x01 online: a new game is dropped when the match goes on, also while a visit still waits', opt, async () => {
  const page = await upAgainWithoutState();
  await page.throwVisit([S1, S1, S1]);
  page.klick('stNeu');
  await page.retry(noNetwork, bothThrown());
  await page.retry(delivered);
  assert.equal(page.href(), '');
});

test('x01 online: a visit thrown and delivered while the state is on its way stays on the page', opt, async () => {
  const page = await visitWithoutNetwork({ darts: [], finish: () => {} });
  const answer = page.holdState();
  await page.reconnect();
  page.serverAnswers(delivered);
  await page.throwVisit([S1, S1, S1]);
  await answer(serverMatch([], ONE_LEG));
  assert.deepEqual(page.visits(), [0], 'delivered at once');
  assert.equal(page.ownStat().rest, 167);
  assert.equal(page.toThrow(), 1);
});

// The server holds the first visit, only its answer got lost. It is sent again and hangs, the opponent throws, this player is up again.
async function firstVisitSentAgain() {
  const page = await openVisitWithoutNetwork();
  let refuse;
  await page.retry(() => new Promise((ok, no) => { refuse = () => no(failure(409)); }));
  await page.event(opponentVisit);
  return { ...page, refuseFirst: async (next, state = bothThrown()) => { page.serverHolds(state); page.serverAnswers(next); refuse(); await settle(); await settle(); } };
}

test('x01 online: a refused visit does not take the win waiting behind it along', opt, async () => {
  const page = await firstVisitSentAgain();
  await page.throwVisit(WIN_167);
  await page.refuseFirst(delivered);
  assert.deepEqual(page.visits(), [0, 0, 2], 'the win goes out after the refused visit');
  assert.equal(page.ownStat().legsGewonnen, 1);
  await page.leave();
  assert.equal(page.gaveUp(), false);
});

test('x01 online: a visit waiting behind a refused one is dropped when it is refused itself, and sent only once', opt, async () => {
  const page = await firstVisitSentAgain();
  await page.throwVisit([S1, S1, S1]);
  await page.refuseFirst(refused);
  await page.retry(delivered);
  assert.deepEqual(page.visits(), [0, 0, 2]);
  assert.equal(page.ownStat().rest, 167, 'the page shows what the server holds');
  assert.equal(page.toThrow(), 0);
});

test('x01 online: what waits behind a refused visit is dropped when the match is not accessible any more', opt, async () => {
  const page = await firstVisitSentAgain();
  await page.throwVisit([S1, S1, S1]);
  await page.refuseFirst(() => Promise.reject(failure(403)), failure(403));
  await page.retry(() => Promise.reject(failure(403)));
  await page.retry(() => Promise.reject(failure(403)));
  assert.deepEqual(page.visits(), [0, 0], 'nothing is sent again and again');
});

// The long poll breaks off for a moment while this player is throwing, nothing was refused before
const legWonThenOpponent = () => { const state = serverMatch([[T20, T20, BULL], [S1, S1, S1]], { ...ONE_LEG, legs: 2 });
  Object.assign(state.aufnahmen[1], { spieler: 1, check: false, summe: 3, rest: 167 }); return state; };
const throwing = (darts, start) => visitWithoutNetwork({ darts, finish: () => {}, start });

test('x01 online: the darts of the running visit survive a reconnect and are sent once with the third one', opt, async () => {
  const page = await throwing([T20, S1]);
  await page.reconnect();
  assert.equal(page.thrown(), 2);
  page.serverAnswers(delivered);
  await page.finishVisit();
  assert.deepEqual(page.visits(), [0]);
  assert.equal(page.ownStat().rest, 170 - 60 - 1 - 1);
  assert.equal(page.ownStat().darts, 3, 'every dart counts once');
});

test('x01 online: a reconnect while the check is asked about keeps the question, and OK wins', opt, async () => {
  const page = await throwing([T20, T20, BULL]);
  await page.reconnect();
  assert.equal(page.band().shown, true);
  page.serverAnswers(delivered);
  await page.throwVisit([]);
  assert.deepEqual(page.visits(), [0]);
  assert.equal(page.ownStat().legsGewonnen, 1);
});

test('x01 online: the darts of a visit the server already has from another device are not put back', opt, async () => {
  const page = await throwing([S1, S1]);
  page.serverHolds(serverMatch([[S1, S1, S1]], ONE_LEG));
  await page.reconnect();
  assert.equal(page.toThrow(), 1);
  assert.equal(page.ownStat().rest, 167);
});

test('x01 online: a reconnect while a corrected dart waits for its OK keeps the legs, the rest and the darts', opt, async () => {
  const page = await throwing([S1, S1], legWonThenOpponent());
  page.correct(0, { ...T20 });
  await page.reconnect();
  assert.equal(page.ownStat().legsGewonnen, 1);
  assert.equal(page.thrown(), 2);
  page.serverAnswers(delivered);
  await page.finishVisit();
  assert.equal(page.ownStat().rest, 170 - 62, 'with the corrected dart');
  assert.deepEqual(page.visits(), [2]);
});

const boardThrow = { segment: { name: 'S1', number: 1, bed: 'SingleOuter', multiplier: 1 }, coords: { x: 0.3, y: 0.2 } };
const boardState = (count, status = 'Throw', event = 'Throw detected') => ({ running: true, status, event, numThrows: count, throws: Array(count).fill(boardThrow) });
const pulled = boardState(0, 'Throw', 'Takeout finished');

test('x01 online: after a reconnect with darts in the board the third one counts and the pull sends the visit, also in the second leg', opt, async () => {
  const page = await throwing([], legWonThenOpponent());
  page.connectBoard(false);
  page.board(boardState(1));
  page.board(boardState(2));
  await page.reconnect();
  assert.equal(page.thrown(), 2);
  page.board(boardState(3));
  assert.equal(page.thrown(), 3);
  page.serverAnswers(delivered);
  page.board(pulled);
  await settle();
  assert.deepEqual(page.visits(), [2]);
  assert.equal(page.ownStat().rest, 167);
});

test('x01 online: a bounce-out reported before a reconnect still ends the visit at the pull', opt, async () => {
  const page = await throwing([], legWonThenOpponent());
  page.connectBoard(true);
  page.board(boardState(1));
  page.board(boardState(2));
  page.board(boardState(0, 'Throw', 'Manual reset'));
  await page.reconnect();
  page.serverAnswers(delivered);
  page.board(pulled);
  await settle();
  assert.deepEqual(page.visits(), [2]);
  assert.equal(page.ownStat().rest, 168);
});

test('x01 online: a leg the opponent won during the break waits for the pull of the darts still in the board', opt, async () => {
  const twoLegs = { ...ONE_LEG, legs: 2 };
  const page = await throwing([], { ...serverMatch([], twoLegs), anwurf: 1, aufnahmen: [{ spieler: 1, darts: [S1, S1, S1], check: false, bust: false, summe: 3, rest: 167 }] });
  page.connectBoard(false);
  page.serverAnswers(delivered);
  [1, 2, 3].forEach((count) => page.board(boardState(count)));
  page.klick('btnNext');   // ended with the button, the darts stay in the board
  await settle();
  const lost = serverMatch([[S1, S1, S1], [S1, S1, S1], WIN_167], twoLegs);
  lost.anwurf = 1;
  lost.aufnahmen.forEach((visit, i) => Object.assign(visit, i === 1 ? { spieler: 0, check: false, summe: 3, rest: 167 } : { spieler: 1, check: i === 2, summe: i ? 167 : 3, rest: i ? 0 : 167 }));
  page.serverHolds(lost);
  await page.reconnect();
  assert.equal(page.toThrow(), 0, 'this player starts the new leg');
  page.board(boardState(2));
  page.board(boardState(3));
  assert.equal(page.thrown(), 0, 'nothing counts before the pull');
  page.board(pulled);
  [1, 2, 3].forEach((count) => page.board(boardState(count)));
  assert.equal(page.thrown(), 3);
});

// The dialog makes the rest of the page inert, so hit testing in a browser finds it even when the statistics cover it
test('x01 online: the question lies above the statistics', opt, () => {
  const css = lies('x01.html'), layer = (rule) => Number(css.match(rule)[1]);
  assert.ok(layer(/^#verlDlg\{[^}]*z-index:(\d+)/m) > layer(/^\.statistik\{[^}]*z-index:(\d+)/m));
});
