// Inviting and accepting on a weak connection: the request arrives and its answer does not, or neither does.
// Real assets/online.js in a VM; every request takes the next answer the test has planned for its path.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(setImmediate); };

// answers: { 'METHOD path': [answer, …] }. 'lost' breaks the connection, a number is that status without a JSON body,
// [status, body] is that answer, a promise holds the answer back. A path with nothing planned stays open, like a long poll.
function load(answers) {
  const sent = [], urls = [], planned = [];
  let parts = {}, html = '';
  // A button or text exists only while the markup of the window names its class
  const box = element({ get innerHTML() { return html; }, set innerHTML(v) { html = v; parts = {}; },
    querySelector: (sel) => (html.includes(sel.slice(1)) ? (parts[sel] ||= element()) : null) });
  const fetch = async (url, init) => {
    const key = `${init.method} ${url.replace('/api/online/', '').replace(/\?.*/, '')}`;
    sent.push(key);
    urls.push(url);
    const answer = await answers[key]?.shift();
    if (answer === undefined) return new Promise(() => {});
    if (answer === 'lost') throw new Error('connection lost');
    if (typeof answer === 'number') return { ok: false, status: answer, json: async () => { throw new Error('no JSON'); } };
    return { ok: answer[0] < 300, status: answer[0], json: async () => answer[1] };
  };
  const window = { localStorage: { getItem: () => null, setItem() {}, removeItem() {} }, Dialog: { oeffnen() {}, schliessen() {} }, addEventListener() {} };
  Object.assign(window, { window, fetch, location: { protocol: 'https:', href: '' }, Intl, AbortController, URLSearchParams,
    setTimeout: (f, ms) => { planned.push({ f, ms }); return planned.length; }, clearTimeout() {}, setInterval: () => 0,
    document: { readyState: 'complete', hidden: false, createElement: () => box, head: element(), body: element(), addEventListener() {} } });
  vm.createContext(window);
  vm.runInContext(lies('assets/online.js'), window, { filename: 'assets/online.js' });
  return { window, sent, urls, box, click: async (sel) => { box.querySelector(sel).onclick(); await settle(); },
    text: () => box.querySelector('.o-text')?.textContent || box.innerHTML,
    start: async () => { planned.find(({ ms }) => ms === 1500).f(); await settle(); } };
}

// An answer that the test gives later
function later() {
  let give;
  return { answer: new Promise((ok) => { give = ok; }), give: async (value) => { give(value); await settle(); } };
}

const CONNECTION = /Verbindung weg, bitte erneut versuchen\./, EXPIRED = /abgelaufen oder wurde zurückgezogen/;
const SETTINGS = { start: 501, out: 'double', inn: 'straight', legs: 2, sets: 0 };
const ACCEPT = 'POST m2/annehmen', STATE = 'GET m2', OK = [200, {}];
const state = (status) => [200, { status, aufnahmen: [] }];
const inMatch = '/x01?online=m2';

async function accept(answers) {
  const page = load({ 'GET offen': [[200, { eingehend: [{ id: 'm2', von: { anzeigename: 'Name' }, einstellungen: SETTINGS }] }]], ...answers });
  await page.start();
  await page.click('.o-ja');
  return page;
}

for (const [name, post, get] of [
  ['the answer to the acceptance is lost', 'lost', state('laeuft')],
  ['a repeated acceptance is refused with 409 while the match runs', [409, {}], state('laeuft')],
]) {
  test(`online: ${name}: the invited player gets into the match`, opt, async () => {
    const page = await accept({ [ACCEPT]: [post], [STATE]: [get] });
    assert.equal(page.window.location.href, inMatch);
  });
}

for (const [name, get] of [['the invitation is still open', state('eingeladen')], ['the state does not load either', 'lost']]) {
  test(`online: the acceptance gets no answer and ${name}: a connection text, and the button works again`, opt, async () => {
    const page = await accept({ [ACCEPT]: ['lost', OK], [STATE]: [get] });
    assert.match(page.text(), CONNECTION);
    assert.equal(page.window.location.href, '');
    assert.ok(page.box.querySelector('.o-ja') && page.box.querySelector('.o-nein'), page.box.innerHTML);
    await page.click('.o-ja');
    assert.equal(page.window.location.href, inMatch);
  });
}

for (const [name, post, get] of [
  ['refused with 409 after the invitation was withdrawn', [409, {}], state('zurueckgezogen')],
  ['refused with 404 for an invitation that is gone', [404, {}], [404, {}]],
  ['unanswered for an invitation that has expired', 'lost', state('abgelaufen')],
]) {
  test(`online: an acceptance ${name}: the invitation is called expired`, opt, async () => {
    const page = await accept({ [ACCEPT]: [post], [STATE]: [get] });
    assert.match(page.text(), EXPIRED);
    assert.equal(page.window.location.href, '');
  });
}

for (const [name, post, text] of [
  ['too many matches', [429, { fehler: 'Zu viele laufende Matches.' }], /Zu viele laufende Matches\./],
  ['an expired login', [401, {}], /Bitte zuerst anmelden\./],
]) {
  test(`online: an acceptance refused for ${name} while the invitation is open: the reason, not a connection text`, opt, async () => {
    const page = await accept({ [ACCEPT]: [post], [STATE]: [state('eingeladen')] });
    assert.match(page.text(), text);
    assert.equal(page.window.location.href, '');
  });
}

const entry = (konto) => ({ id: 'm2', an: { konto }, einstellungen: SETTINGS });
const listed = (lists) => [200, { eingehend: [], ausgehend: [], laufend: [], ...lists }];

// post: the answer to the first invitation; answers['POST einladen'] replaces it with a whole sequence
async function invite(answers, post = 'lost') {
  const page = load({ 'POST einladen': [post], ...answers });
  page.window.Online.einladen('friend', 'Name', SETTINGS);
  await settle();
  return page;
}

for (const [name, lists] of [['is listed as open', { ausgehend: [entry('friend')] }], ['is already accepted', { laufend: [entry('friend')] }]]) {
  test(`online: the answer to the invitation is lost and it ${name}: the inviter waits for it and gets into the match`, opt, async () => {
    const page = await invite({ 'GET offen': [listed(lists)], [STATE]: [state('laeuft')], 'GET m2/ereignisse': [[200, { ereignisse: [{ nr: 2, art: 'start' }] }]] });
    assert.equal(page.window.location.href, inMatch);
  });
}

for (const [name, answers] of [
  ['the list does not load either', { 'GET offen': ['lost'] }],
  ['only an invitation to somebody else is open', { 'GET offen': [listed({ ausgehend: [entry('other')] })] }],
  ['only a match with visits runs against that friend', { 'GET offen': [listed({ laufend: [entry('friend')] })], [STATE]: [[200, { status: 'laeuft', aufnahmen: [{}] }]] }],
]) {
  test(`online: the invitation gets no answer and ${name}: a connection text`, opt, async () => {
    const page = await invite(answers);
    assert.match(page.text(), CONNECTION);
    assert.ok(!page.sent.includes('GET m2/ereignisse'), 'nothing to wait for');
  });
}

test('online: an invitation answered with 502 and no JSON keeps its status and is not looked up', opt, async () => {
  const page = await invite({}, 502);
  assert.match(page.text(), /HTTP 502/);
  assert.deepEqual(page.sent, ['POST einladen']);
});

const startEvent = [200, { ereignisse: [{ nr: 2, art: 'start' }] }];
const created = (id) => [201, { id, einstellungen: SETTINGS, ereignis_nr: 1 }];
const again = async (page, konto = 'friend') => { page.window.Online.einladen(konto, 'Name', SETTINGS); await settle(); };
const posts = (page) => page.sent.filter((s) => s === 'POST einladen').length;

for (const [key, other] of [['start', 301], ['out', 'single'], ['inn', 'double'], ['legs', 3], ['sets', 1]]) {
  test(`online: a running match with another value of ${key} is not the lost invitation`, opt, async () => {
    const old = { ...entry('friend'), einstellungen: { ...SETTINGS, [key]: other } };
    const page = await invite({ 'GET offen': [listed({ laufend: [old] })], [STATE]: [state('laeuft')] });
    assert.match(page.text(), CONNECTION);
    assert.ok(!page.sent.includes(STATE));
  });
}

test('online: a running match without visits against another friend is not the lost invitation', opt, async () => {
  const page = await invite({ 'GET offen': [listed({ laufend: [entry('other')] })], [STATE]: [state('laeuft')] });
  assert.match(page.text(), CONNECTION);
  assert.ok(!page.sent.includes(STATE));
});

test('online: an open invitation is preferred to a running match against the same friend', opt, async () => {
  const open = { ...entry('friend'), id: 'm3' };
  const page = await invite({ 'GET offen': [listed({ ausgehend: [open], laufend: [entry('friend')] })], [STATE]: [state('laeuft')] });
  assert.ok(page.sent.includes('GET m3/ereignisse'), page.sent.join(' '));
});

test('online: a found invitation has no event number: its events are read from the start', opt, async () => {
  const page = await invite({ 'GET offen': [listed({ ausgehend: [entry('friend')] })] });
  assert.ok(page.urls.includes('/api/online/m2/ereignisse?seit=0'), page.urls.join(' '));
});

test('online: the reason of a refused invitation is shown as text, not as markup', opt, async () => {
  const page = await invite({}, [400, { fehler: '<b>x</b>' }]);
  assert.match(page.box.innerHTML, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.ok(!page.box.innerHTML.includes('<b>'));
});

test('online: an invitation refused with 409 that stands already is waited for', opt, async () => {
  const page = await invite({ 'GET offen': [listed({ ausgehend: [entry('friend')] })], 'GET m2/ereignisse': [startEvent] }, [409, { fehler: 'Schon offen.' }]);
  assert.equal(page.window.location.href, inMatch);
});

for (const [name, offen] of [['nothing stands', listed({})], ['the list does not load', 'lost']]) {
  test(`online: an invitation refused with 409 while ${name}: the reason of the server`, opt, async () => {
    const page = await invite({ 'GET offen': [offen] }, [409, { fehler: 'Schon offen.' }]);
    assert.match(page.text(), /Schon offen\./);
  });
}

test('online: after an invitation without answer and without a find, the next try looks first and does not send a second one', opt, async () => {
  const page = await invite({ 'GET offen': ['lost', listed({ laufend: [entry('friend')] })], [STATE]: [state('laeuft')], 'GET m2/ereignisse': [startEvent] });
  assert.match(page.text(), CONNECTION);
  await again(page);
  assert.equal(page.window.location.href, inMatch);
  assert.equal(posts(page), 1);
});

test('online: the look before the next try finds nothing: the invitation is sent, and the one after it goes out directly', opt, async () => {
  const page = await invite({ 'POST einladen': ['lost', created('m2'), created('m4')], 'GET offen': [listed({}), listed({})] });
  await again(page);
  assert.equal(posts(page), 2);
  await page.click('.o-ab');
  const before = page.sent.length;
  await again(page);
  assert.equal(page.sent[before], 'POST einladen');
});

test('online: the look before the next try gets no answer: nothing is sent', opt, async () => {
  const page = await invite({ 'GET offen': ['lost', 'lost'] });
  await again(page);
  assert.match(page.text(), CONNECTION);
  assert.equal(posts(page), 1);
});

test('online: an invitation without answer to one friend does not delay the one to another', opt, async () => {
  const page = await invite({ 'POST einladen': ['lost', created('m4')], 'GET offen': [listed({})] });
  const before = page.sent.length;
  await again(page, 'other');
  assert.equal(page.sent[before], 'POST einladen');
});

test('online: a second tap while an invitation is on its way or waiting sends nothing', opt, async () => {
  const answer = later();
  const page = await invite({}, answer.answer);
  await again(page);
  await answer.give(created('m2'));
  await again(page);
  assert.equal(posts(page), 1);
  assert.equal(page.sent.filter((s) => s === 'GET m2/ereignisse').length, 1);
});

for (const [name, first, events, end] of [
  ['was refused', [400, {}], [], async () => {}],
  ['was cancelled', created('m2'), [], (page) => page.click('.o-ab')],
  ['was declined', created('m2'), [[200, { ereignisse: [{ nr: 2, art: 'abgelehnt' }] }]], async () => {}],
  ['started the match', created('m2'), [startEvent], async () => {}],
]) {
  test(`online: after an invitation that ${name} the next one is sent`, opt, async () => {
    const page = await invite({ 'POST einladen': [first, created('m4')], 'GET m2/ereignisse': events });
    await end(page);
    await again(page);
    assert.equal(posts(page), 2);
  });
}

const incoming = listed({ eingehend: [{ id: 'm7', von: { anzeigename: 'Dritter' }, einstellungen: SETTINGS }] });

for (const [name, post] of [['on its way', later().answer], ['waiting', created('m2')]]) {
  test(`online: a list that loads while an own invitation is ${name} does not take its window away`, opt, async () => {
    const list = later();
    const page = load({ 'GET offen': [list.answer], 'POST einladen': [post] });
    await page.start();
    await again(page);
    const shown = page.box.innerHTML;
    await list.give(incoming);
    assert.equal(page.box.innerHTML, shown);
  });
}

test('online: a list asked for while an own invitation waits is not loaded at all', opt, async () => {
  const page = await invite({ 'GET offen': [incoming] }, created('m2'));
  await page.start();
  assert.match(page.box.innerHTML, /Warte/);
  assert.ok(!page.sent.includes('GET offen'));
});

test('online: a lost invitation is found again after the settings were changed, even if the first look failed too', opt, async () => {
  const page = await invite({ 'GET offen': ['lost', 'lost', listed({ laufend: [entry('friend')] })], [STATE]: [state('laeuft')], 'GET m2/ereignisse': [startEvent] });
  const other = { ...SETTINGS, start: 301 };
  for (let i = 0; i < 2; i++) { page.window.Online.einladen('friend', 'Name', other); await settle(); }
  assert.equal(page.window.location.href, inMatch);
  assert.equal(posts(page), 1);
});

for (const [name, next, href] of [
  ['one to somebody else waits: the page stays', 'other', ''],
  ['one to the same friend waits: into the match the friend is in', 'friend', inMatch],
  ['nothing else waits: into the match', null, inMatch],
]) {
  test(`online: a cancelled invitation is accepted at the same moment and ${name}`, opt, async () => {
    const poll = later();
    const page = await invite({ 'POST einladen': [created('m2'), created('m4')], 'GET m2/ereignisse': [poll.answer] });
    await page.click('.o-ab');
    if (next) await again(page, next);
    await poll.give(startEvent);
    assert.equal(page.window.location.href, href);
  });
}

test('online: a cancelled invitation does not write over the window of the next one', opt, async () => {
  const poll = later();
  const page = await invite({ 'GET m2/ereignisse': [poll.answer] }, created('m2'));
  await page.click('.o-ab');
  page.window.Online.einladen('other', 'Zweiter', SETTINGS);
  await settle();
  await poll.give([200, { ereignisse: [{ nr: 2, art: 'zurueckgezogen' }] }]);
  assert.doesNotMatch(page.box.innerHTML, /spielt gerade nicht mit/);
});

for (const [name, status] of [['still open', 'eingeladen'], ['gone', 'zurueckgezogen']]) {
  test(`online: a late answer about a declined invitation that is ${name} leaves the next window alone`, opt, async () => {
    const look = later();
    const page = await accept({ [ACCEPT]: ['lost'], [STATE]: [look.answer], 'POST m2/ablehnen': [OK], 'POST einladen': [created('m9')] });
    await page.click('.o-nein');
    await again(page);
    const shown = page.text();
    await look.give(state(status));
    assert.equal(page.text(), shown);
    assert.match(page.box.innerHTML, /Warte/);
  });
}

test('online: a mistake in the program while looking for the invitation is not taken for a lost connection', opt, async () => {
  const page = load({ 'POST einladen': ['lost', created('m4')], 'GET offen': [[200, { laufend: [{ id: 'm2' }] }]] });
  await assert.rejects(page.window.Online.einladen('friend', 'Name', SETTINGS), { name: 'TypeError' });
  await again(page);
  assert.equal(posts(page), 2);
});
