// assets/konto.js: Warteschlange beendeter Spiele. Ein Spiel, das während des Sendens dazukommt, darf nicht verloren gehen.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';

const fluss = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
const spiel = (id) => ({ id, spiel: 'x01', modus: '501', start: 1, ende: 2, einstellungen: {}, ergebnis: {}, wuerfe: [], aufnahmen: [],
  spieler: [{ name: 'Wirt', konto: 'wirt' }] });

// ls ist der Browser-Speicher. Zwei lade()-Aufrufe mit demselben ls verhalten sich wie zwei Tabs.
// Jeder POST /api/spiele bleibt offen, bis der Test ihn über posts[i].antworte(...) oder posts[i].offline() beendet.
function lade(ls) {
  const posts = [], timer = [];
  const antwort = (j, status = 200) => ({ ok: status < 400, status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => j });
  const fenster = { addEventListener() {}, localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } } };
  const ctx = { window: fenster, location: { protocol: 'https:', pathname: '/', search: '' }, localStorage: fenster.localStorage,
    document: { readyState: 'complete', addEventListener() {} }, crypto: {}, console, Date,
    setTimeout: (f, ms) => { timer.push(ms); return timer.length; }, clearTimeout() {},
    fetch: (url, init) => {
      if (init.method === 'POST' && String(url) === '/api/spiele') {
        return new Promise((ok, fehler) => posts.push({ id: JSON.parse(init.body).id,
          antworte: (status, j = {}) => ok(antwort(j, status)), offline: () => fehler(new TypeError('Failed to fetch')) }));
      }
      if (String(url) === '/api/konten') return Promise.resolve(antwort({ konten: [{ name: 'wirt', anzeigename: 'Wirt' }] }));
      return Promise.resolve(antwort({}, 404));
    } };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  return { Konto: fenster.Konto, posts, timer };
}
const speicher = (...ids) => ({ 'tjkonto.queue': JSON.stringify(ids.map(spiel)) });
const ids = (ls) => JSON.parse(ls['tjkonto.queue'] || '[]').map((x) => x.id);
const abgelehnt = (ls) => JSON.parse(ls['tjkonto.abgelehnt'] || '[]');

// „alt“ ist unterwegs, dann endet Spiel „neu“, erst danach kommt das Ergebnis für „alt“.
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
  Konto.spielSenden(spiel('zwei'));   // senden() wartet hier noch auf /api/konten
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
  b.posts[0].offline();   // Tab B bricht ab, neu war noch nie unterwegs
  await fluss();
  assert.deepEqual(ids(ls), ['alt', 'neu']);
  a.posts[0].antworte(201, { id: 'alt', neu: true });
  await lauf;
  assert.deepEqual(ids(ls), ['neu']);
});
