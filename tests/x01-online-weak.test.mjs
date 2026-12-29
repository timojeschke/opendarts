// An online match on a weak connection: requests that never answer, answers that get lost, states that do not load.
// Real page code and real assets/online.js; the server is a fake that takes a visit the way api/online.py does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { onlinePage, testClock } from './online-lauf.mjs';
import { liesRoh } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ID = 'a'.repeat(32);
const END = `\n;globalThis.__T={ dart, pStat, correct: (i, f) => korrigieren(i, f), correctionOk: () => korrOk(), get runde(){return runde}, get toThrow(){return dranIdx},
  get thrown(){return spiel().aufnahme.map((f)=>f.n+'x'+f.m).join(' ')} };`;
const S1 = { n: 1, m: 1, x: 0, y: -50 }, S5 = { n: 5, m: 1, x: 0, y: -50 };
const VISIT = [S1, S1, S1];
const FULL = 'Daily limit reached';

// plan(kind) names what happens to the next request of this kind ('state', 'events', 'visit'):
//   'offline' never reaches the server, 'hang' too but nothing ever answers, 'lost' reaches it and nothing answers,
//   'hangBody' and 'brokenBody': the answer begins, its body never ends or breaks off; a number is the status of the answer,
//   { status, after } a refusal with the text of the server and, with `after`, a Retry-After header.
function fakeServer() {
  const visits = [], planned = { state: [], events: [], visit: [] }, count = { state: 0, polls: 0, visit: 0, resign: 0 };
  let events = [], waiting = [];
  const state = () => ({ ich: 0, status: 'laeuft', regel: 2, einstellungen: { start: 170, out: 'double', inn: 'straight', legs: 3, sets: 0 },
    spieler: [{ anzeigename: 'P1', konto: 'p1' }, { anzeigename: 'P2', konto: 'p2' }], anwurf: 0, ereignis_nr: events.length,
    aufnahmen: visits.map((v) => ({ ...v, check: false, bust: false, summe: 3, rest: 167 })) });
  // Several events given at once reach the page in one answer
  const publishTogether = (...list) => { list.forEach(([art, konto, daten]) => events.push({ nr: events.length + 1, art, konto, daten })); waiting.splice(0).forEach((w) => w()); };
  const publish = (...event) => publishTogether(event);
  const take = (spieler, darts) => { visits.push({ spieler, darts });
    publish('aufnahme', `p${spieler + 1}`, { nr: visits.length - 1, aufnahme: { spieler, darts, check: false, bust: false, summe: 3, rest: 167 } }); };
  const visit = ({ nr, darts }) => {
    const last = visits[visits.length - 1];
    if (nr === visits.length - 1 && last && last.spieler === 0 && JSON.stringify(last.darts) === JSON.stringify(darts)) return [200, state()];
    if (nr !== visits.length) return [409, { fehler: 'number' }];
    take(0, darts);
    return [200, state()];
  };
  const reply = (status, body) => ({ ok: status === 200, status, json: async () => body });
  const never = (signal) => new Promise((_, no) => signal?.addEventListener('abort', () => no(new Error('aborted'))));
  const eventsAfter = (since, signal) => new Promise((ok, no) => {
    const look = () => (events.length > since ? ok(reply(200, { ereignisse: events.slice(since) })) : waiting.push(look));
    signal?.addEventListener('abort', () => no(new Error('aborted')));
    look();
  });
  const fetch = async (url, init) => {
    const path = url.split('/api/online/')[1] || '';
    if (path === `${ID}/aufgeben`) { count.resign++; return reply(200, {}); }
    const kind = path === ID ? 'state' : path.startsWith(`${ID}/ereignisse`) ? 'events' : path === `${ID}/aufnahme` ? 'visit' : null;
    if (!kind) return path === 'offen' ? reply(200, { eingehend: [] }) : reply(404, {});
    count[kind === 'events' ? 'polls' : kind]++;
    const fate = planned[kind].shift();
    if (fate === 'offline') throw new Error('offline');
    if (fate === 'hang') return never(init.signal);
    if (typeof fate === 'number') return reply(fate, { fehler: 'refused' });
    if (fate?.status) return { ...reply(fate.status, { fehler: FULL }), headers: { get: (name) => (name === 'retry-after' ? fate.after ?? null : null) } };
    if (fate === 'brokenBody') return { ok: true, status: 200, json: async () => { throw new Error('connection lost'); } };
    if (fate === 'hangBody') return { ok: true, status: 200, json: () => never(init.signal) };
    if (kind === 'events') return eventsAfter(+url.split('seit=')[1], init.signal);
    const [status, body] = kind === 'state' ? [200, state()] : visit(JSON.parse(init.body));
    return fate === 'lost' ? never(init.signal) : reply(status, body);
  };
  return { fetch, visits, count, publish, publishTogether, opponentThrows: () => take(1, VISIT),
    plan: (kind, ...fates) => planned[kind].push(...fates),
    held: () => visits.map((v) => `${v.spieler}:${v.darts.map((f) => `${f.n}x${f.m}`).join(' ')}`) };
}

function match() {
  const server = fakeServer(), clock = testClock();
  const page = onlinePage({ id: ID, clock, fetch: server.fetch, end: END });
  const throwDarts = (...darts) => darts.forEach((d) => page.T.dart({ ...d }));
  const endVisit = async () => { page.klick('btnNext'); await clock.advance(0); };
  return { server, clock, player: page, throwDarts, endVisit };
}
const OWN = '0:1x1 1x1 1x1', OTHER = '1:1x1 1x1 1x1';

for (const [name, fate] of [['the request never arrives', 'hang'], ['the answer never comes', 'lost'], ['the body of the answer never ends', 'hangBody'], ['the body of the answer breaks off', 'brokenBody']]) {
  test(`x01 online: ${name}: the visit is sent again and counts once, the next one follows`, opt, async () => {
    const m = match();
    await m.player.join();
    m.server.plan('visit', fate);
    m.throwDarts(...VISIT);
    await m.endVisit();
    await m.clock.advance(18000);   // given up after 15 s, sent again 2 s later
    assert.deepEqual(m.server.held(), [OWN]);
    assert.equal(m.server.count.visit, 2);
    m.server.opponentThrows();
    await m.clock.advance(0);
    m.throwDarts(...VISIT);
    await m.endVisit();
    assert.deepEqual(m.server.held(), [OWN, OTHER, OWN]);
  });
}

test('x01 online: an answer that takes 14 s is still taken', opt, async () => {
  const server = fakeServer(), clock = testClock();
  const slow = (url, init) => (url.endsWith('/aufnahme')
    ? new Promise((ok, no) => { init.signal.addEventListener('abort', () => no(new Error('aborted'))); clock.setTimeout(() => ok(server.fetch(url, init)), 14000); })
    : server.fetch(url, init));
  const page = onlinePage({ id: ID, clock, fetch: slow, end: END });
  await page.join();
  VISIT.forEach((d) => page.T.dart({ ...d }));
  page.klick('btnNext');
  await clock.advance(30000);
  assert.deepEqual(server.held(), [OWN]);
  assert.equal(server.count.visit, 1);
});

test('x01 online: a silent event request is held for 30 s and given up by 41 s', opt, async () => {
  const m = match();
  m.server.plan('events', 'hang');
  await m.player.join();
  m.throwDarts(...VISIT);
  await m.endVisit();
  await m.clock.advance(30000);   // the server holds it up to 25 s
  assert.equal(m.server.count.polls, 1);
  assert.equal(m.player.connection(), 'ONLINE · VERBUNDEN');
  m.server.opponentThrows();
  await m.clock.advance(12000);
  assert.ok(m.server.count.polls > 1, 'a new one was sent');
  assert.equal(m.player.T.pStat(m.player.T.runde[1]).rest, 167, 'the visit of the opponent arrived');
});

// The first visit is stored and its answer is lost; before the page gives it up, the opponent has thrown
async function answerLostAndOpponentThrew() {
  const m = match();
  await m.player.join();
  m.server.plan('visit', 'lost');
  m.throwDarts(...VISIT);
  await m.endVisit();
  m.server.opponentThrows();
  await m.clock.advance(0);
  return m;
}
const RUNNING = '5x1 5x1';

test('x01 online: two new darts stay while the refused repeat of an older visit waits for them', opt, async () => {
  const m = await answerLostAndOpponentThrew();
  m.throwDarts(S5, S5);
  await m.clock.advance(25000);
  assert.equal(m.player.T.thrown, RUNNING);
  m.throwDarts(S5);
  await m.endVisit();
  await m.clock.advance(10000);
  assert.deepEqual(m.server.held(), [OWN, OTHER, '0:5x1 5x1 5x1']);
});

test('x01 online: a second visit ended behind the unanswered one is sent after it, once', opt, async () => {
  const m = await answerLostAndOpponentThrew();
  m.throwDarts(S5, S5, S5);
  await m.endVisit();
  await m.clock.advance(30000);
  assert.deepEqual(m.server.held(), [OWN, OTHER, '0:5x1 5x1 5x1']);
  assert.equal(m.player.T.pStat(m.player.T.runde[0]).rest, 170 - 3 - 15);
});

test('x01 online: an open correction stays open while the refused repeat waits, OK and the visit count', opt, async () => {
  const m = await answerLostAndOpponentThrew();
  m.throwDarts(S5, S5);
  m.player.T.correct(0, { ...S1 });
  await m.clock.advance(25000);
  m.throwDarts(S5);
  assert.equal(m.player.T.thrown, '1x1 5x1', 'no new dart before OK');
  m.player.T.correctionOk();
  m.throwDarts(S5);
  await m.endVisit();
  await m.clock.advance(10000);
  assert.deepEqual(m.server.held(), [OWN, OTHER, '0:1x1 5x1 5x1']);
});

for (const [name, fate] of [['fails', 'offline'], ['never answers', 'hang'], ['breaks off in the body', 'brokenBody']]) {
  test(`x01 online: the first state request ${name}: the match is loaded later`, opt, async () => {
    const m = match();
    m.server.plan('state', fate);
    await m.player.join();
    await m.clock.advance(18000);
    assert.equal(m.player.T.runde.length, 2);
    m.throwDarts(...VISIT);
    await m.endVisit();
    assert.deepEqual(m.server.held(), [OWN]);
  });
}

for (const status of [403, 404]) {
  test(`x01 online: a first state request refused with ${status} is not repeated`, opt, async () => {
    const m = match();
    m.server.plan('state', status);
    await m.player.join();
    await m.clock.advance(10000);
    assert.equal(m.server.count.state, 1);
    assert.equal(m.server.count.polls, 0);
  });
}

test('x01 online: signed out at the first state request: the display says so', opt, async () => {
  const m = match();
  m.server.plan('state', 401, 401);
  await m.player.join();
  assert.equal(m.player.connection(), 'NICHT ANGEMELDET');
});

test('x01 online: a visit the server already holds is replayed once by a load that succeeds late, and not sent', opt, async () => {
  const m = match();
  m.server.opponentThrows();
  m.server.plan('state', 'offline');
  await m.player.join();
  await m.clock.advance(2000);
  assert.equal(m.player.T.pStat(m.player.T.runde[0]).rest, 167, 'the held visit is replayed once');
  assert.equal(m.server.count.visit, 0);
});

// What makes the page ask for the state while it runs
const correctionElsewhere = async (m) => { m.server.publish('korrektur', 'p2', { nr: 0 }); await m.clock.advance(0); };
const missedVisit = async (m) => { m.server.publish('aufnahme', 'p2', { nr: 5, aufnahme: { spieler: 1, darts: VISIT } }); await m.clock.advance(0); };
const ownFromElsewhere = async (m) => { m.server.publish('aufnahme', 'p1', { nr: 0, aufnahme: { spieler: 0, darts: VISIT } }); await m.clock.advance(0); };
const reconnect = async (m) => { m.server.plan('events', 'offline'); m.server.publish('dart', 'p2', { nr: 9 }); await m.clock.advance(1000); };

for (const [name, cause] of [['a corrected visit', correctionElsewhere], ['a missed visit of the opponent', missedVisit], ['an own visit from another device', ownFromElsewhere], ['a reconnect', reconnect]]) {
  const started = async () => {
    const m = match();
    await m.player.join();
    if (cause === reconnect) m.server.publish('dart', 'p2', { nr: 9 });   // ends the waiting request, the next one is the one that fails
    return m;
  };

  test(`x01 online: ${name}: a state that does not load is asked for again, with a pause`, opt, async () => {
    const m = await started();
    m.server.plan('state', 'offline', 'offline');
    const before = m.server.count.state;
    await cause(m);
    assert.equal(m.server.count.state, before + 1, 'no second request without a pause');
    await m.clock.advance(2000);
    assert.equal(m.server.count.state, before + 2);
    await m.clock.advance(2000);
    assert.equal(m.server.count.state, before + 3);
    await m.clock.advance(10000);
    assert.equal(m.server.count.state, before + 3, 'loaded, nothing more to ask');
    assert.equal(m.player.connection(), 'ONLINE · VERBUNDEN');
  });

  test(`x01 online: ${name}: a match that is gone (404) is not asked for again`, opt, async () => {
    const m = await started();
    m.server.plan('state', 404);
    const before = m.server.count.state;
    await cause(m);
    await m.clock.advance(10000);
    assert.equal(m.server.count.state, before + 1);
  });
}

// The state the first event of one answer asks for does not load at once; the dart behind it belongs to that state
const correctedVisit = async (m) => {
  m.throwDarts(...VISIT);
  await m.endVisit();
  return [['korrektur', 'p2', { nr: 0 }], ['dart', 'p2', { nr: 1, i: 0, dart: S5 }]];
};
const missedVisits = async (m) => {
  m.server.visits.push({ spieler: 0, darts: VISIT }, { spieler: 1, darts: VISIT }, { spieler: 0, darts: VISIT });
  return [['aufnahme', 'p2', { nr: 1, aufnahme: { spieler: 1, darts: VISIT } }], ['dart', 'p2', { nr: 3, i: 0, dart: S5 }]];
};
for (const [name, events] of [['a correction', correctedVisit], ['a missed visit', missedVisits]]) {
  test(`x01 online: the next event waits until the state has arrived: a dart behind ${name} is not lost`, opt, async () => {
    const m = match();
    await m.player.join();
    const answer = await events(m);
    m.server.plan('state', 'offline');
    m.server.publishTogether(...answer);
    await m.clock.advance(10000);
    assert.equal(m.player.T.thrown, '5x1');
  });
}

test('x01 online: an event the page cannot replay: the state is asked for until it arrives', opt, async () => {
  const m = match();
  await m.player.join();
  m.throwDarts(...VISIT);
  await m.endVisit();
  m.server.visits.push({ spieler: 1, darts: VISIT });
  m.server.plan('state', 'offline');
  m.server.publish('aufnahme', 'p2', { nr: 1 });   // announces the visit without its darts
  await m.clock.advance(10000);
  assert.equal(m.player.T.pStat(m.player.T.runde[1]).rest, 167);
});

test('x01 online: the echo of an own visit asks for no state', opt, async () => {
  const m = match();
  await m.player.join();
  m.throwDarts(...VISIT);
  await m.endVisit();
  await m.clock.advance(5000);
  assert.equal(m.server.count.state, 1);
});

// A full quota (429) or a full storage (507): the page says why and asks again after the time the server names, within 10 to 60 s.
for (const [name, fate, wait] of [['429 with a long Retry-After', { status: 429, after: '3600' }, 60000], ['429 with a short Retry-After', { status: 429, after: '1' }, 10000],
  ['429 with a Retry-After in between', { status: 429, after: '30' }, 30000], ['507 without Retry-After', { status: 507 }, 10000]]) {
  test(`x01 online: ${name}: the reason stays on display and the visit goes out ${wait / 1000} s later`, opt, async () => {
    const m = match();
    await m.player.join();
    m.server.plan('visit', fate);
    m.throwDarts(...VISIT);
    await m.endVisit();
    assert.equal(m.player.connection(), FULL);
    m.server.publish('dart', 'p2', { nr: 9, i: 0, dart: S1 });   // a successful request for events does not take the reason away
    await m.clock.advance(wait - 1000);
    assert.equal(m.player.connection(), FULL);
    assert.equal(m.server.count.visit, 1);
    await m.clock.advance(1000);
    assert.equal(m.server.count.visit, 2);
    assert.deepEqual(m.server.held(), [OWN]);
    assert.equal(m.player.connection(), 'ONLINE · VERBUNDEN');
    m.server.opponentThrows();
    await m.clock.advance(0);
    m.throwDarts(...VISIT);
    await m.endVisit();
    assert.deepEqual(m.server.held(), [OWN, OTHER, OWN]);
  });
}

test('x01 online: a lost connection after a refusal is shown as lost and is retried after 2 s', opt, async () => {
  const m = match();
  await m.player.join();
  m.server.plan('visit', { status: 429, after: '10' }, 'offline', 500);
  m.throwDarts(...VISIT);
  await m.endVisit();
  await m.clock.advance(10000);
  assert.equal(m.player.connection(), 'VERBINDUNG WEG');
  await m.clock.advance(2000);
  assert.equal(m.server.count.visit, 3);
  assert.equal(m.player.connection(), 'VERBINDUNG WEG');   // another error, the text of the page as before
  await m.clock.advance(2000);
  assert.deepEqual(m.server.held(), [OWN]);
});

test('x01 online: a match can be left while a visit is refused', opt, async () => {
  const m = match();
  let left = 0;
  await m.player.join();
  m.server.plan('visit', { status: 429, after: '60' });
  m.throwDarts(...VISIT);
  await m.endVisit();
  m.player.fenster.verlassenFrage(() => left++);   // "leave the game" and the yes of its question
  m.player.klick('verlJa');
  await m.clock.advance(0);
  assert.deepEqual([m.server.count.resign, left], [1, 1]);
});

// The display once shared a class with the checkout panel and turned green with grey text while the connection was gone.
for (const [name, fate] of [['lost', 'offline'], ['refused', { status: 429, after: '10' }]]) {
  test(`x01 online: the display of a ${name} visit takes no style from another part of the page`, opt, async () => {
    const m = match();
    await m.player.join();
    m.server.plan('visit', fate);
    m.throwDarts(...VISIT);
    await m.endVisit();
    const page = liesRoh('x01.html');
    const sheets = [...page.matchAll(/<link rel="stylesheet" href="(assets\/[\w-]+\.css)">/g)].map((link) => liesRoh(link[1]));
    assert.ok(sheets.length > 3);
    const loose = new Set([page, ...sheets].flatMap((css) => [...css.matchAll(/(?<=^|[\s,{}])\.([\w-]+)/gm)].map((found) => found[1])));
    assert.ok(loose.has('weg'), 'the checkout panel is found');
    assert.deepEqual(m.player.connectionClasses().filter((used) => loose.has(used)), []);
    assert.ok(m.player.connectionClasses().includes('offline'));
  });
}
