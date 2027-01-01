// assets/konto.js: queue of finished games. A game added while sending must not be lost.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';

const fluss = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
const spiel = (id) => ({ id, spiel: 'x01', modus: '501', start: 1, ende: 2, einstellungen: {}, ergebnis: {}, wuerfe: [], aufnahmen: [],
  spieler: [{ name: 'Wirt', konto: 'wirt' }] });

// Just enough DOM for the notice band.
function dom() {
  const element = (tag) => ({ tag, id: '', textContent: '', children: [], parent: null,
    setAttribute() {}, appendChild(c) { c.parent = this; this.children.push(c); return c; },
    remove() { this.parent.children = this.parent.children.filter((c) => c !== this); this.parent = null; } });
  const body = element('body');
  return { readyState: 'complete', addEventListener() {}, createElement: element, head: element('head'), body,
    getElementById: (id) => body.children.find((c) => c.id === id) ?? null };
}

// ls is the browser storage. Two lade() calls with the same ls behave like two tabs.
// Every POST /api/spiele stays open until the test ends it via posts[i].antworte(...) or posts[i].offline().
function lade(ls) {
  const posts = [], timer = [];
  const antwort = (j, status = 200) => ({ ok: status < 400, status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => j });
  const fenster = { addEventListener() {}, localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } } };
  const ctx = { window: fenster, location: { protocol: 'https:', pathname: '/', search: '' }, localStorage: fenster.localStorage,
    document: dom(), crypto: {}, console, Date,
    setTimeout: (f, ms) => { timer.push(ms); return timer.length; }, clearTimeout() {},
    fetch: (url, init) => {
      if (init.method === 'POST' && String(url) === '/api/spiele') {
        return new Promise((ok, fehler) => posts.push({ id: JSON.parse(init.body).id,
          antworte: (status, j = {}) => ok(antwort(j, status)), offline: () => fehler(new TypeError('Failed to fetch')) }));
      }
      if (String(url) === '/api/ich') return Promise.resolve(antwort({ konto: 'wirt', rolle: 'spieler' }));
      if (String(url) === '/api/konten') return Promise.resolve(antwort({ konten: [{ name: 'wirt', anzeigename: 'Wirt' }] }));
      return Promise.resolve(antwort({}, 404));
    } };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  return { Konto: fenster.Konto, posts, timer, band: () => ctx.document.getElementById('kontoBand')?.children[0].textContent ?? null,
    close: () => ctx.document.getElementById('kontoBand').children.at(-1).onclick() };
}
const speicher = (...ids) => ({ 'tjkonto.queue': JSON.stringify(ids.map(spiel)) });
const ids = (ls) => JSON.parse(ls['tjkonto.queue'] || '[]').map((x) => x.id);
const abgelehnt = (ls) => JSON.parse(ls['tjkonto.abgelehnt'] || '[]');

// "alt" is in flight, then game "neu" ends, only afterwards the result for "alt" arrives.
async function neuWaehrendSenden(beenden) {
  const ls = speicher('alt'), tab = lade(ls);
  const lauf = tab.Konto.senden();
  await fluss();
  assert.deepEqual(tab.posts.map((p) => p.id), ['alt'], 'alt ist unterwegs');
  assert.equal(tab.Konto.spielSenden(spiel('neu')), 'neu');
  assert.deepEqual(ids(ls), ['alt', 'neu'], 'neu liegt in der Warteschlange');
  beenden(tab.posts[0]);
  await lauf;
  return { ls, ...tab };
}

test('senden: neues Spiel während des Wartens bleibt nach Erfolg in der Warteschlange und geht danach raus', async () => {
  const { ls, Konto, posts, timer } = await neuWaehrendSenden((p) => p.antworte(201, { id: 'alt', neu: true }));
  assert.deepEqual(ids(ls), ['neu'], 'alt ist gesendet, neu wartet');
  assert.equal(Konto.offen(), 1);
  assert.ok(timer.includes(60000), 'nächster Versuch ist geplant');
  const lauf = Konto.senden();
  await fluss();
  assert.deepEqual(posts.map((p) => p.id), ['alt', 'neu']);
  posts[1].antworte(201, { id: 'neu', neu: true });
  await lauf;
  assert.deepEqual(ids(ls), []);
});

test('senden: 409 entfernt nur das gesendete Spiel, das neue bleibt', async () => {
  const { ls } = await neuWaehrendSenden((p) => p.antworte(409, { fehler: 'Online-Matches werden vom Server gewertet.' }));
  assert.deepEqual(ids(ls), ['neu']);
  assert.deepEqual(abgelehnt(ls), [], '409 gilt als erledigt, nicht als abgelehnt');
});

test('senden: 403 legt das gesendete Spiel in tjkonto.abgelehnt, das neue bleibt', async () => {
  const text = 'Nur beteiligte Konten oder Admins dürfen ein Spiel senden.';
  const { ls } = await neuWaehrendSenden((p) => p.antworte(403, { fehler: text }));
  assert.deepEqual(ids(ls), ['neu']);
  assert.deepEqual(abgelehnt(ls).map((f) => [f.id, f.code, f.text, f.d.id]), [['alt', 403, text, 'alt']]);
});

test('senden: Offline behält das alte und das neue Spiel', async () => {
  const { ls, timer } = await neuWaehrendSenden((p) => p.offline());
  assert.deepEqual(ids(ls), ['alt', 'neu']);
  assert.deepEqual(abgelehnt(ls), []);
  assert.ok(timer.includes(60000), 'nächster Versuch ist geplant');
});

test('spielSenden zweimal direkt hintereinander: das zweite Spiel geht nicht verloren', async () => {
  const ls = {}, { Konto, posts } = lade(ls);
  Konto.spielSenden(spiel('eins'));
  Konto.spielSenden(spiel('zwei'));   // senden() is still waiting for /api/ich here
  await fluss();
  assert.deepEqual(posts.map((p) => p.id), ['eins']);
  posts[0].antworte(201, { id: 'eins', neu: true });
  await fluss();
  assert.deepEqual(ids(ls), ['zwei']);
});

test('Zwei Tabs: Tab A überschreibt das neue Spiel aus Tab B nicht', async () => {
  const ls = speicher('alt'), a = lade(ls), b = lade(ls);
  const lauf = a.Konto.senden();
  await fluss();
  b.Konto.spielSenden(spiel('neu'));
  await fluss();
  assert.deepEqual(b.posts.map((p) => p.id), ['alt'], 'Tab B sendet ebenfalls, alt zuerst');
  b.posts[0].offline();   // Tab B aborts, neu was never in flight
  await fluss();
  assert.deepEqual(ids(ls), ['alt', 'neu']);
  a.posts[0].antworte(201, { id: 'alt', neu: true });
  await lauf;
  assert.deepEqual(ids(ls), ['neu']);
});

test('senden: 429 at the daily limit keeps every game and schedules a retry', async () => {
  const ls = speicher('first', 'second'), tab = lade(ls);
  const lauf = tab.Konto.senden();
  await fluss();
  tab.posts[0].antworte(429, { fehler: 'Tageslimit für gespeicherte Spiele erreicht.' });
  await lauf;
  assert.deepEqual(tab.posts.map((p) => p.id), ['first'], 'the next game waits behind the rejected one');
  assert.deepEqual(ids(ls), ['first', 'second']);
  assert.deepEqual(abgelehnt(ls), []);
  assert.ok(tab.timer.includes(60000));
});

// Browser storage whose writes fail for the named keys, as with a used-up storage quota.
const voll = (ls, ...schluessel) => new Proxy(ls, { set(ziel, k, v) {
  if (schluessel.includes(k)) throw new Error('QuotaExceededError');
  ziel[k] = v; return true; } });
const nummern = (n) => Array.from({ length: n }, (_, i) => `g${i + 1}`);

test('queue limit: game 200 is stored without a notice, game 201 is refused with a notice and drops nothing', () => {
  const ls = speicher(...nummern(199)), tab = lade(ls);
  assert.equal(tab.Konto.spielSenden(spiel('g200')), 'g200');
  assert.equal(tab.band(), null, 'a queue that just fits says nothing');
  assert.equal(tab.Konto.spielSenden(spiel('g201')), null);
  assert.deepEqual(ids(ls), nummern(200), 'the waiting games stay, the oldest one too');
  assert.equal(tab.band(), 'SPIEL NICHT GESPEICHERT · WARTESCHLANGE VOLL');
});

for (const [label, answer, message] of [['accepted', (p) => p.antworte(201), null],
  ['saved before', (p) => p.antworte(409), null], ['not reachable', (p) => p.offline(), 'SPIEL NICHT GESPEICHERT · GERÄTESPEICHER VOLL'],
  ['refused', (p) => p.antworte(403, { fehler: 'no' }), 'SPIEL NICHT GESPEICHERT · GERÄTESPEICHER VOLL']]) {
  test(`full browser storage: the new game is sent at once (${label}) and the waiting games stay`, async () => {
    const ls = { ...speicher('alt'), 'tjkonto.ich': JSON.stringify({ konto: 'wirt' }) }, tab = lade(voll(ls, 'tjkonto.queue'));
    assert.equal(tab.Konto.spielSenden(spiel('neu')), 'neu');
    assert.deepEqual(tab.posts.map((p) => p.id), ['neu', 'alt'], 'both leave in the same step');
    answer(tab.posts[0]); await fluss();
    assert.equal(tab.band(), message);
    assert.deepEqual(ids(ls), ['alt']);
  });
}

test('full browser storage: a rejected game that cannot be set aside stays in the queue', async () => {
  const ls = speicher('alt'), tab = lade(voll(ls, 'tjkonto.abgelehnt'));
  const lauf = tab.Konto.senden();
  await fluss();
  tab.posts[0].antworte(403, { fehler: 'no' });
  await lauf;
  assert.deepEqual(ids(ls), ['alt']);
  assert.equal(tab.band(), 'SPIEL NICHT GESPEICHERT · GERÄTESPEICHER VOLL');
});

test('full browser storage: the same rejected game is reported once per page, another one again', async () => {
  const ls = speicher('alt'), tab = lade(voll(ls, 'tjkonto.abgelehnt'));
  const attempt = async () => {
    const before = tab.posts.length, lauf = tab.Konto.senden();
    await fluss();
    for (let i = before; i < tab.posts.length; i++) { tab.posts[i].antworte(403, { fehler: 'no' }); await fluss(); }
    await lauf;
  };
  await attempt();
  assert.equal(tab.band(), 'SPIEL NICHT GESPEICHERT · GERÄTESPEICHER VOLL');
  tab.close();
  await attempt();
  assert.equal(tab.posts.length, 2, 'the game is still sent again');
  assert.equal(tab.band(), null);
  ls['tjkonto.queue'] = JSON.stringify([spiel('alt'), spiel('neu')]);
  await attempt();
  assert.equal(tab.band(), 'SPIEL NICHT GESPEICHERT · GERÄTESPEICHER VOLL');
});

for (const [vorher, meldung] of [[19, null], [20, 'ÄLTESTES ABGELEHNTES SPIEL VERWORFEN · LISTE VOLL']]) {
  test(`rejected list with ${vorher} entries: one more ${meldung ? 'drops the oldest and says so' : 'fits without a notice'}`, async () => {
    const ls = speicher('alt'), tab = lade(ls);
    ls['tjkonto.abgelehnt'] = JSON.stringify(nummern(vorher).map((id) => ({ id })));
    const lauf = tab.Konto.senden();
    await fluss();
    tab.posts[0].antworte(403, { fehler: 'no' });
    await lauf;
    assert.equal(abgelehnt(ls).length, 20);
    assert.equal(tab.band(), meldung);
  });
}
