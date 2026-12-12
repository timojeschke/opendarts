// assets/konto.js: Der angemeldete Nutzer ersetzt „Spieler 1“ als erster Spieler (Konto.startName / Konto.startSpieler).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';

const ICH = { konto: 'timo.muster', anzeigename: 'Timo Muster', rolle: 'admin' };

function lade({ protokoll = 'https:', speicher = {}, antworten = {} } = {}) {
  const ls = { ...speicher };
  const antwort = (j, status = 200) => ({ ok: status < 400, status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => j });
  const fenster = {
    addEventListener() {}, localStorage: {
      getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; },
    },
  };
  const ctx = {
    window: fenster, location: { protocol: protokoll, pathname: '/', search: '' }, localStorage: fenster.localStorage,
    document: { readyState: 'loading', addEventListener() {} }, crypto: {}, console, setTimeout: () => 0, clearTimeout() {},
    fetch: async (url) => { const k = Object.keys(antworten).find((p) => String(url).includes(p)); return antwort(k ? antworten[k] : {}, k ? 200 : 404); },
  };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  return { Konto: fenster.Konto, ls };
}
const angemeldet = () => lade({ speicher: { 'tjkonto.ich': JSON.stringify(ICH) } });
const profile = (...namen) => ({ profile: namen.map((name) => ({ name, high: 0, cp: 121 })), mit: [0] });

test('Neue Seite ohne gespeicherte Profile: erstes Profil heißt wie der Nutzer und spielt mit', () => {
  const { Konto } = angemeldet();
  const D = profile('Spieler 1');
  assert.equal(Konto.startName(D), true);
  assert.equal(D.profile[0].name, 'Timo Muster');
  assert.deepEqual(D.mit, [0]);
});

test('Profil 0 heißt noch „Spieler 1“: Name wird ersetzt, andere Profile und Werte bleiben', () => {
  const { Konto } = angemeldet();
  const D = { profile: [{ name: 'Spieler 1', high: 7, cp: 12 }, { name: 'Lena', high: 3, cp: 40 }], mit: [1, 0] };
  assert.equal(Konto.startName(D), true);
  assert.deepEqual(D, { profile: [{ name: 'Timo Muster', high: 7, cp: 12 }, { name: 'Lena', high: 3, cp: 40 }], mit: [1, 0] });
});

test('Umbenanntes Profil 0 bleibt unverändert', () => {
  const { Konto } = angemeldet();
  const D = profile('Paul', 'Spieler 1');
  assert.equal(Konto.startName(D), false);
  assert.deepEqual(D.profile.map((p) => p.name), ['Paul', 'Spieler 1']);
});

test('Heißt schon ein anderes Profil so, bleibt „Spieler 1“ (Groß-/Kleinschreibung egal)', () => {
  const { Konto } = angemeldet();
  const D = profile('Spieler 1', ' timo muster ');
  assert.equal(Konto.startName(D), false);
  assert.equal(D.profile[0].name, 'Spieler 1');
});

test('Nicht angemeldet (kein Zwischenspeicher) oder lokal über file://: nichts ändert sich', () => {
  for (const k of [lade({ protokoll: 'https:' }), lade({ protokoll: 'file:', speicher: {} })]) {
    const D = profile('Spieler 1', 'Spieler 2');
    assert.equal(k.Konto.startName(D), false);
    assert.deepEqual(D.profile.map((p) => p.name), ['Spieler 1', 'Spieler 2']);
  }
  const { Konto } = lade({ speicher: { 'tjkonto.ich': JSON.stringify({ konto: 'x' }) } });
  const D = profile('Spieler 1');
  assert.equal(Konto.startName(D), false, 'ohne Anzeigename keine Änderung');
});

test('Anzeigename wird auf die Namenslänge der Seiten (24) gekürzt, leere Daten sind harmlos', () => {
  const lang = lade({ speicher: { 'tjkonto.ich': JSON.stringify({ konto: 'k', anzeigename: ' ' + 'A'.repeat(40) }) } });
  const D = profile('Spieler 1');
  lang.Konto.startName(D);
  assert.equal(D.profile[0].name, 'A'.repeat(24));
  assert.equal(angemeldet().Konto.startName({ profile: [] }), false);
  assert.equal(angemeldet().Konto.startName(null), false);
  assert.equal(angemeldet().Konto.startName({ profile: [null] }), false);
});

test('startSpieler: sofort aus dem Zwischenspeicher, ohne Neuzeichnen', () => {
  const { Konto } = angemeldet();
  const D = profile('Spieler 1');
  let gezeichnet = 0;
  Konto.startSpieler(D, () => { gezeichnet++; });
  assert.equal(D.profile[0].name, 'Timo Muster');
  assert.equal(gezeichnet, 0, 'beim ersten Aufruf kein Callback');
});

test('startSpieler: kommt /api/ich erst später, wird die Regel einmal nachgezogen und neu gezeichnet', async () => {
  const { Konto } = lade({ antworten: { '/api/ich': ICH } });
  const D = profile('Spieler 1');
  let gezeichnet = 0;
  Konto.startSpieler(D, () => { gezeichnet++; });
  assert.equal(D.profile[0].name, 'Spieler 1');
  await new Promise((r) => setImmediate(r));
  assert.equal(D.profile[0].name, 'Timo Muster');
  assert.equal(gezeichnet, 1);
});

test('startSpieler: Abmeldung (HTTP 401) lässt „Spieler 1“ stehen', async () => {
  const { Konto } = lade();
  const D = profile('Spieler 1');
  let gezeichnet = 0;
  Konto.startSpieler(D, () => { gezeichnet++; });
  await new Promise((r) => setImmediate(r));
  assert.equal(D.profile[0].name, 'Spieler 1');
  assert.equal(gezeichnet, 0);
});

test('Jede Spielseite ruft Konto.startSpieler genau einmal auf, ohne den Code zu kopieren', () => {
  const seiten = ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01'];
  for (const s of seiten) {
    const q = lies(s + '.html');
    assert.equal(q.split('Konto.startSpieler(D,').length - 1, 1, s + ' ruft startSpieler einmal');
    assert.ok(q.indexOf('assets/konto.js') < q.indexOf('Konto.startSpieler('), s + ' lädt konto.js zuerst');
  }
});

test('121/61: Satz zu mehreren Spielern nur bei mehr als einem Mitspieler', () => {
  const q = lies('121.html');
  assert.match(q, /const erklaerung=\(\)=>D\.mit\.length>1\?/);
  assert.match(q, /function setupZeigen\(\)\{[^\n]*\n\s*\$\('sErkl'\)\.textContent=erklaerung\(\);/);
});

test('istEigen: Anzeigename des Angemeldeten (Groß-/Kleinschreibung und Leerzeichen egal), sonst false', () => {
  const { Konto } = angemeldet();
  assert.equal(Konto.istEigen('Timo Muster'), true);
  assert.equal(Konto.istEigen(' TIMO muster '), true);
  assert.equal(Konto.istEigen('Timo'), false);
  assert.equal(Konto.istEigen('Spieler 2'), false);
  assert.equal(Konto.istEigen(''), false);
  assert.equal(Konto.istEigen(undefined), false);
});

test('istEigen: der gekürzte Anzeigename (24 Zeichen) zählt, wie ihn startName vergibt', () => {
  const { Konto } = lade({ speicher: { 'tjkonto.ich': JSON.stringify({ konto: 'k', anzeigename: 'B'.repeat(40) }) } });
  const D = profile('Spieler 1');
  Konto.startName(D);
  assert.equal(Konto.istEigen(D.profile[0].name), true);
});

test('istEigen: ohne Anmeldung, ohne Konto oder ohne Anzeigenamen immer false', () => {
  assert.equal(lade().Konto.istEigen('Timo Muster'), false);
  assert.equal(lade({ protokoll: 'file:' }).Konto.istEigen('Timo Muster'), false);
  assert.equal(lade({ speicher: { 'tjkonto.ich': JSON.stringify({ anzeigename: 'Timo Muster' }) } }).Konto.istEigen('Timo Muster'), false);
  assert.equal(lade({ speicher: { 'tjkonto.ich': JSON.stringify({ konto: 'k' }) } }).Konto.istEigen('Spieler 1'), false);
});

// melde: genau ein Mensch ohne Zuordnung bekommt das Konto nur, wenn er den eigenen Namen trägt
const wurf = (wer) => ({ wer, n: 20, m: 1, t: Date.now() });
function meldeEin(Konto, ls, name) {
  const runde = [{ name }];
  Konto.melde({ spiel: 'x01', modus: '501', start: Date.now() - 1000, schluessel: name, runde, wuerfe: [wurf(name)], aufnahmen: [{ wer: name, summe: 20 }] });
  return JSON.parse(ls['tjkonto.queue']).at(-1);
}

test('melde: allein spielender Gast (fremder Name, keine Zuordnung) landet nicht beim Angemeldeten', () => {
  const { Konto, ls } = angemeldet();
  const d = meldeEin(Konto, ls, 'Spieler 2');
  assert.equal(d.spieler.length, 1);
  assert.equal(d.spieler[0].name, 'Spieler 2');
  assert.equal(d.spieler[0].konto, null);
});

test('melde: allein spielender Angemeldeter (eigener Name) bekommt weiter sein Konto', () => {
  const { Konto, ls } = angemeldet();
  const d = meldeEin(Konto, ls, 'Timo Muster');
  assert.equal(d.spieler[0].konto, 'timo.muster');
});
