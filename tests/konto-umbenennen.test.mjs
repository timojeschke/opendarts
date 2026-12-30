// assets/konto.js: after a change of the username this browser moves what it stores under the former account name.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';

const fluss = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };
const OLD = 'max.muster', NEW = 'moritz.beispiel', FRIEND = 'erika.beispiel';

// What a browser holds before the rename. Display and player names contain no account reference and must stay.
function before() {
  const team = `${OLD}\nMax\nErika`;
  const game = { id: 'g1', spiel: 'x01', modus: '501', start: 1, ende: 2, einstellungen: {}, ergebnis: {}, wuerfe: [], aufnahmen: [],
    spieler: [{ name: 'Max Muster', konto: OLD }, { name: 'Erika', konto: FRIEND }] };
  const values = {
    'tjkonto.ich': { konto: OLD, anzeigename: 'Max Muster' },
    'tjkonto.zuordnung': { Max: OLD, Erika: FRIEND },
    'tjkonto.profil.x01': { konto: OLD, start: 501 },
    'tjkonto.konten': [{ name: OLD, anzeigename: 'Max Muster' }, { name: FRIEND, anzeigename: 'Erika' }],
    'tjkonto.gaeste': { [OLD]: 4102444800000 },
    'tjkonto.queue': [game],
    'tjkonto.abgelehnt': [{ id: 'g0', code: 403, text: 'x', d: { id: 'g0', spieler: [{ name: 'Max Muster', konto: OLD }] } }],
    'od-spiel-v1-bobs27': { runde: { konto: OLD, name: OLD } },
    'tj121.v1.sitzung': { team },
    'tj61.v1.sitzung': { team },
    [`tjdarts.tdfrage.${OLD}`]: { fassung: 1, antwort: 'nein' },
  };
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, JSON.stringify(v)]));
}

// The server side is a table of answers; POST /api/spiele records the body it got.
function load(ls, accounts, { signedIn = null, failing = '' } = {}) {
  const sent = [];
  const answer = (j, status = 200) => ({ ok: status < 400, status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => j });
  const storage = { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; },
    get length() { return Object.keys(ls).length; }, key: (i) => Object.keys(ls)[i] ?? null };
  const element = () => ({ children: [], setAttribute() {}, appendChild(c) { return c; }, remove() {} });
  const window = { addEventListener() {}, localStorage: storage };
  const context = { window, localStorage: storage, location: { protocol: 'https:', pathname: '/', search: '' }, crypto: {}, console, Date,
    document: { readyState: 'loading', addEventListener() {}, createElement: element, head: element(), body: element(), getElementById: () => null },
    setTimeout: () => 1, clearTimeout() {},
    fetch: async (url, init) => {
      const path = String(url);
      if (path === failing) return answer({}, 502);
      if (path === '/api/konten') return answer({ konten: accounts.slice() });
      if (path === '/api/ich/name') return answer({ konto: NEW, bisher: OLD });
      if (signedIn && ['/api/login', '/api/koppeln', '/api/registrieren/bestaetigen', '/api/ich'].includes(path)) return answer(signedIn);
      if (path === '/api/spiele') { sent.push(JSON.parse(init.body)); return answer({ neu: true }, 201); }
      return answer({}, 404);
    } };
  vm.createContext(context);
  vm.runInContext(lies('assets/konto.js'), context, { filename: 'assets/konto.js' });
  return { Konto: window.Konto, sent };
}

const read = (ls, key) => JSON.parse(ls[key]);

function assertMoved(ls) {
  assert.equal(read(ls, 'tjkonto.ich').konto, NEW);
  assert.equal(read(ls, 'tjkonto.ich').anzeigename, 'Max Muster');
  assert.deepEqual(read(ls, 'tjkonto.zuordnung'), { Max: NEW, Erika: FRIEND });
  assert.equal(read(ls, 'tjkonto.profil.x01').konto, NEW);
  assert.deepEqual(read(ls, 'tjkonto.konten').map((k) => k.name), [NEW, FRIEND]);
  assert.deepEqual(read(ls, 'tjkonto.gaeste'), { [NEW]: 4102444800000 });
  assert.equal(read(ls, 'tjkonto.abgelehnt')[0].d.spieler[0].konto, NEW);
  assert.deepEqual(read(ls, 'od-spiel-v1-bobs27'), { runde: { konto: NEW, name: OLD } });
  assert.equal(read(ls, 'tj121.v1.sitzung').team, `${NEW}\nMax\nErika`);
  assert.equal(read(ls, 'tj61.v1.sitzung').team, `${NEW}\nMax\nErika`);
  assert.deepEqual(read(ls, `tjdarts.tdfrage.${NEW}`), { fassung: 1, antwort: 'nein' });
  assert.ok(!(`tjdarts.tdfrage.${OLD}` in ls));
}

test('rename in this browser moves every stored account name and keeps unsent games', async () => {
  const ls = before(), { Konto } = load(ls, []);
  await Konto.benutzernameAendern('Moritz Beispiel', 'secret');
  assertMoved(ls);
  assert.deepEqual(read(ls, 'tjkonto.queue').map((g) => g.spieler.map((p) => p.konto)), [[NEW, FRIEND]]);
});

test('another device learns the new name from the account list', async () => {
  const ls = before(), { Konto } = load(ls, [{ name: NEW, anzeigename: 'Max Muster', frueher: [OLD] }, { name: FRIEND, anzeigename: 'Erika' }]);
  await Konto.konten();
  assertMoved(ls);
});

test('a game an admin queued under the former name keeps its account and is sent', async () => {
  const ls = before();
  ls['tjkonto.ich'] = JSON.stringify({ konto: FRIEND, admin: true });   // only for an admin this device removes unknown accounts
  const { Konto, sent } = load(ls, [{ name: NEW, anzeigename: 'Max Muster', frueher: [OLD] }, { name: FRIEND, anzeigename: 'Erika' }]);
  await Konto.senden();
  await fluss();
  assert.equal(sent.length, 1);
  assert.ok([OLD, NEW].includes(sent[0].spieler[0].konto), 'the account is not dropped from the game');
  assert.equal(read(ls, 'tjkonto.queue').length, 0);
});

test('an admin signs in over the session of a player: unknown accounts are removed from the queued game', async () => {
  const ls = before();
  const { Konto, sent } = load(ls, [{ name: FRIEND, anzeigename: 'Erika' }], { signedIn: { konto: FRIEND, rolle: 'admin' } });
  await Konto.anmelden(FRIEND, 'x', false);
  await fluss();
  assert.deepEqual(sent.map((g) => g.spieler.map((p) => p.konto)), [[null, FRIEND]]);
  assert.equal(read(ls, 'tjkonto.ich').konto, FRIEND);
});

for (const [way, signIn] of [
  ['with name and secret', (Konto) => Konto.anmelden(FRIEND, 'x', false)],
  ['with a code', (Konto) => Konto.koppeln('123456789')],
  ['by registering', (Konto) => Konto.registrierungBestaetigen('erika@beispiel.test', '123456', 'erika', 'x')],
]) test(`a player signs in over the session of an admin ${way}: the queued game keeps every account`, async () => {
  const ls = before();
  ls['tjkonto.ich'] = JSON.stringify({ konto: 'chef', admin: true });
  const { Konto, sent } = load(ls, [{ name: FRIEND, anzeigename: 'Erika' }], { signedIn: { konto: FRIEND, rolle: 'spieler' } });
  await signIn(Konto);
  await fluss();
  assert.deepEqual(sent.map((g) => g.spieler.map((p) => p.konto)), [[OLD, FRIEND]]);
});

test('an admin signs in after the page loaded the account list of a player: the list is read again', async () => {
  const ls = before(), accounts = [{ name: FRIEND, anzeigename: 'Erika' }];
  const { Konto, sent } = load(ls, accounts, { signedIn: { konto: FRIEND, rolle: 'admin' } });
  await Konto.konten();
  accounts.push({ name: OLD, anzeigename: 'Max Muster' });
  await Konto.anmelden(FRIEND, 'x', false);
  await fluss();
  assert.deepEqual(sent.map((g) => g.spieler.map((p) => p.konto)), [[OLD, FRIEND]]);
});

for (const failing of ['/api/ich', '/api/konten']) test(`${failing} fails after an admin signed in: the game waits and is not refused for good`, async () => {
  const ls = before();
  const { Konto, sent } = load(ls, [], { signedIn: { konto: FRIEND, rolle: 'admin' }, failing });
  await Konto.anmelden(FRIEND, 'x', false);
  await fluss();
  assert.deepEqual([sent.length, read(ls, 'tjkonto.queue').length], [0, 1]);
});

test('a list without former names changes nothing', async () => {
  const ls = before(), unchanged = { ...ls };
  delete unchanged['tjkonto.konten'];
  const { Konto } = load(ls, [{ name: OLD, anzeigename: 'Max Muster' }, { name: FRIEND, anzeigename: 'Erika' }]);
  await Konto.konten();
  for (const [key, value] of Object.entries(unchanged)) assert.equal(ls[key], value, key);
});
