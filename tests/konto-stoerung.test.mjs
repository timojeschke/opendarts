// assets/konto.js: a failing server is reported with the notice band on game pages, once per outage, and never while merely offline.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';

const settle = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };

// Just enough DOM for the band: elements with children and attributes, found by id on the body.
function fakeDocument() {
  const element = (tag) => {
    const el = { tag, id: '', textContent: '', children: [], attributes: new Set(), parent: null,
      setAttribute(name) { this.attributes.add(name); }, appendChild(c) { c.parent = this; this.children.push(c); return c; },
      remove() { if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; } };
    return el;
  };
  const body = element('body');
  return { body, head: element('head'), createElement: element, addEventListener() {}, getElementById: (id) => body.children.find((e) => e.id === id) || null };
}

// server.status is the HTTP status of every answer; 0 means there is no network. server.broken(method, url) makes single requests fail with 500.
function load({ path = '/x01', server = { status: 500 }, session = {} } = {}) {
  const document = fakeDocument(), local = {};
  const storage = (s) => ({ getItem: (k) => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: (k) => { delete s[k]; } });
  const window = { addEventListener() {} };
  const ctx = { window, document, location: { protocol: 'https:', pathname: path, search: '' }, localStorage: storage(local), sessionStorage: storage(session),
    crypto: {}, console, Date, setTimeout: () => 0, clearTimeout() {}, URLSearchParams,
    fetch: async (url, init) => {
      if (!server.status) throw new TypeError('Failed to fetch');
      const status = server.broken?.(init.method, url) ? 500 : server.status;
      return { ok: status < 400, status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => ({}) };
    } };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  const request = async () => { await window.Konto.ich(true).catch(() => null); await settle(); };
  return { Konto: window.Konto, bands: document.body.children, request, server, session };
}
const text = (band) => band.children[0].textContent;

test('server error on a game page: one band at the top says the server is not reachable, without a login link', async () => {
  const page = load();
  await page.request();
  await page.request();
  assert.equal(page.bands.length, 1);
  assert.equal(text(page.bands[0]), 'SERVER NICHT ERREICHBAR');
  assert.deepEqual(page.bands[0].children.map((c) => c.tag), ['span', 'button']);
  assert.ok(page.bands[0].attributes.has('data-ueber-dialog'), 'placed at the top, above dialogs');
});

test('a status below 500 is not a server error: no band', async () => {
  const page = load({ server: { status: 499 } });
  await page.request();
  assert.equal(page.bands.length, 0);
});

test('no network: local play stays quiet', async () => {
  const page = load({ server: { status: 0 } });
  await page.request();
  assert.equal(page.bands.length, 0);
});

test('menu and account pages keep their own messages', async () => {
  for (const path of ['/', '/index.html', '/profil', '/login', '/gast', '/verwaltung']) {
    const page = load({ path });
    await page.request();
    assert.equal(page.bands.length, 0, path);
  }
});

test('the sign-in notice stays at the bottom', async () => {
  const page = load({ server: { status: 401 } });
  await page.request();
  assert.equal(page.bands.length, 1);
  assert.ok(!page.bands[0].attributes.has('data-ueber-dialog'));
});

test('the next page in the same tab does not report the same outage again', async () => {
  const first = load();
  await first.request();
  const second = load({ session: first.session });
  await second.request();
  assert.equal(second.bands.length, 0);
});

test('after the server answered again the band goes and a new outage is reported, on this page and on the next', async () => {
  const page = load();
  await page.request();
  page.server.status = 200;
  await page.request();
  assert.equal(page.bands.length, 0, 'band removed');
  page.server.status = 503;
  await page.request();
  assert.equal(page.bands.length, 1, 'second outage on the same page');
  page.server.status = 200;
  await page.request();
  const next = load({ session: page.session });
  await next.request();
  assert.equal(next.bands.length, 1);
});

test('a waiting game is named in the band', async () => {
  const page = load();
  page.Konto.spielSenden({ id: 'a', spieler: [] });
  await settle();
  assert.equal(page.bands.length, 1);
  assert.equal(text(page.bands[0]), 'SERVER NICHT ERREICHBAR · 1 SPIEL WARTET');
});

// One broken endpoint among working ones: the player is told once, not again after every answer of another endpoint
const postGamesBroken = () => ({ status: 200, broken: (method, url) => method === 'POST' && url.endsWith('/spiele') });
async function playGame(page, id) {
  page.Konto.spielSenden({ id, spieler: [] });
  await settle();
}
const close = (page) => page.bands[0].children[1].onclick();

test('only one endpoint fails: any answer takes the notice away, and it does not come back, on this page or the next', async () => {
  const server = postGamesBroken(), first = load({ server });
  await first.request();
  await playGame(first, 'a');
  assert.equal(first.bands.length, 1);
  await first.request();
  assert.equal(first.bands.length, 0, 'the server answered: the notice goes');
  for (const id of ['b', 'c']) {
    await playGame(first, id);
    assert.equal(first.bands.length, 0, 'the same kind of request failing again is not reported again');
    await first.request();
  }
  const next = load({ server, session: first.session });
  await next.request();
  await playGame(next, 'd');
  assert.equal(next.bands.length, 0, 'not again on the next page');
});

test('a closed notice stays closed for the same kind of request', async () => {
  const server = postGamesBroken(), page = load({ server });
  await playGame(page, 'a');
  close(page);
  await playGame(page, 'b');
  assert.equal(page.bands.length, 0);
});

test('an outage of another kind of request is reported as well, each mark ends with its own answer', async () => {
  const server = { status: 500 }, page = load({ server });
  await page.request();
  server.status = 200;
  server.broken = (method, url) => method === 'POST' && url.endsWith('/spiele');
  await page.request();
  assert.equal(page.bands.length, 0);
  await playGame(page, 'a');
  assert.equal(page.bands.length, 1, 'a second, real outage');
  await page.request();
  assert.equal(page.bands.length, 0);
  server.broken = () => true;
  await page.request();
  assert.equal(page.bands.length, 1, 'the kind that was answered again is reported again');
  close(page);
  await playGame(page, 'b');
  assert.equal(page.bands.length, 0, 'the other kind is still marked');
  server.broken = (method, url) => method === 'POST' && url.endsWith('/spiele');
  await page.request();   // answers the first kind only
  await playGame(page, 'c');
  assert.equal(page.bands.length, 0, 'still marked: only its own answer ends a mark');
});

test('blocked storage: the same kind of request is still reported once on the page', async () => {
  const blocked = new Proxy({}, { has() { throw new Error('blocked'); }, set() { throw new Error('blocked'); }, deleteProperty() { throw new Error('blocked'); } });
  const server = postGamesBroken(), page = load({ server, session: blocked });
  await playGame(page, 'a');
  assert.equal(page.bands.length, 1);
  await page.request();
  await playGame(page, 'b');
  assert.equal(page.bands.length, 0);
});

test('when the failing endpoint answers again the notice goes, and its next failure is reported', async () => {
  const server = postGamesBroken(), page = load({ server });
  await playGame(page, 'a');
  assert.equal(page.bands.length, 1);
  const broken = server.broken;
  server.broken = null;
  await playGame(page, 'b');
  assert.equal(page.bands.length, 0, 'the outage is over');
  server.broken = broken;
  await playGame(page, 'c');
  assert.equal(page.bands.length, 1, 'a new outage');
});

test('names, ids and queries in a path are not kept, and another request of the same kind ends the outage', async () => {
  const server = { status: 200, broken: (method, url) => url.includes('Anna') }, page = load({ server });
  await page.Konto.freunde.annehmen('Anna').catch(() => null);
  await settle();
  assert.equal(page.bands.length, 1);
  assert.ok(!JSON.stringify(page.session).includes('Anna'), JSON.stringify(page.session));
  await page.Konto.freunde.annehmen('Ben');
  await settle();
  assert.equal(page.bands.length, 0);
  assert.deepEqual(page.session, {});
});
