// assets/konto.js: Standardzuordnung Spieler -> Konto kommt aus /api/konten (Zwischenspeicher), keine festen Kontonamen.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readdirSync } from 'node:fs';
import { WURZEL, htmlDateien, lies } from './hilfe.mjs';

const KONTEN = [{ name: 'timo', anzeigename: 'Timo' }, { name: 'lm', anzeigename: 'Lena' }, { name: 'a1', anzeigename: 'Gleich' }, { name: 'a2', anzeigename: 'Gleich' }];

function lade({ protokoll = 'file:', speicher = {}, antworten = {}, statusse = {}, aufrufe = [] } = {}) {
  const ls = { ...speicher };
  const antwort = (j, status = 200) => ({ ok: status < 400, status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => j });
  const fenster = {
    addEventListener() {}, localStorage: {
      getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; },
    },
  };
  const ctx = {
    window: fenster, location: { protocol: protokoll, pathname: '/', search: '' }, localStorage: fenster.localStorage,
    document: { readyState: 'complete', addEventListener() {} }, crypto: {}, console, setTimeout: () => 0, clearTimeout() {},
    fetch: async (url, init) => { aufrufe.push({ url: String(url), methode: init && init.method, body: init && init.body, typ: init && init.headers && init.headers['Content-Type'] }); const k = Object.keys(antworten).find((p) => String(url).includes(p)); return antwort(k ? antworten[k] : {}, k ? (statusse[k] || 200) : 404); },
  };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  return { Konto: fenster.Konto, ls };
}

test('Standardzuordnung: Kontoname oder eindeutiger Anzeigename, sonst keins', () => {
  const { Konto } = lade({ speicher: { 'tjkonto.konten': JSON.stringify(KONTEN) } });
  assert.equal(Konto.kontoFuer('Timo'), 'timo');
  assert.equal(Konto.kontoFuer(' lena '), 'lm');
  assert.equal(Konto.kontoFuer('lm'), 'lm');
  assert.equal(Konto.kontoFuer('Gleich'), null, 'doppelter Anzeigename ist nicht eindeutig');
  assert.equal(Konto.kontoFuer('constructor'), null);
  assert.equal(Konto.kontoFuer('Fremder'), null);
});

test('Eindeutiger Vorname passt auf den vollen Anzeigenamen', () => {
  const liste = [{ name: 'timo.muster', anzeigename: 'Timo Muster' }, { name: 'p1', anzeigename: 'Paul Eins' }, { name: 'p2', anzeigename: 'Paul Zwei' }];
  const { Konto } = lade({ speicher: { 'tjkonto.konten': JSON.stringify(liste) } });
  assert.equal(Konto.kontoFuer('Timo'), 'timo.muster');
  assert.equal(Konto.kontoFuer('timo muster'), 'timo.muster');
  assert.equal(Konto.kontoFuer('Paul'), null, 'doppelter Vorname ist nicht eindeutig');
  assert.equal(Konto.kontoFuer('Paul Zwei'), 'p2');
});

test('Ohne Zwischenspeicher gibt es keine feste Zuordnung', () => {
  const { Konto } = lade();
  assert.equal(Konto.kontoFuer('timo'), null);
  assert.equal(Konto.kontoFuer('lena'), null);
});

test('Manuelle Zuordnung hat Vorrang, leerer Eintrag heißt keinem Konto', () => {
  const { Konto } = lade({ speicher: { 'tjkonto.konten': JSON.stringify(KONTEN) } });
  Konto.zuordnen('Lena', 'timo');
  assert.equal(Konto.kontoFuer('lena'), 'timo');
  Konto.zuordnen('Timo', '');
  assert.equal(Konto.kontoFuer('timo'), null);
});

test('Kaputter Zwischenspeicher bricht nichts', () => {
  const { Konto } = lade({ speicher: { 'tjkonto.konten': '{kaputt', 'tjkonto.zuordnung': 'x' } });
  assert.equal(Konto.kontoFuer('timo'), null);
});

test('Beim Start wird die Kontenliste geladen und zwischengespeichert', async () => {
  const { Konto, ls } = lade({ protokoll: 'https:', antworten: { 'ich': { konto: 'timo', rolle: 'admin' }, 'konten': { konten: KONTEN } } });
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  assert.deepEqual(JSON.parse(ls['tjkonto.konten']).map((k) => k.name), ['timo', 'lm', 'a1', 'a2']);
  assert.equal(Konto.kontoFuer('lena'), 'lm');
});

test('Kein Frontend-Code enthält feste Kontonamen', () => {
  const dateien = [...htmlDateien(), ...readdirSync(`${WURZEL}/assets`).filter((n) => n.endsWith('.js')).map((n) => `assets/${n}`)];
  for (const d of dateien) assert.doesNotMatch(lies(d), /lenamuster|ZU_STANDARD/, d);
});

test('Gerät koppeln: Code erzeugen und einlösen gehen an die richtigen Pfade, der Code wird auf Ziffern gekürzt', async () => {
  const aufrufe = [];
  const { Konto } = lade({ protokoll: 'https:', aufrufe, antworten: { 'ich/koppelcode': { code: '123456', gueltig_s: 120 }, 'koppeln': { konto: 'timo' } } });
  const r = await Konto.koppelcode();
  assert.equal(r.code, '123456');
  await Konto.koppeln('123 456');
  const k = aufrufe.filter((a) => a.methode === 'POST');
  assert.deepEqual(k.map((a) => a.url), ['/api/ich/koppelcode', '/api/koppeln']);
  assert.deepEqual(JSON.parse(k[1].body), { code: '123456' });
});

test('Mitspieler mit Konto: Konto.gast ruft die richtigen Pfade auf, der Code wird auf Ziffern gekürzt', async () => {
  const aufrufe = [];
  const { Konto } = lade({ protokoll: 'https:', aufrufe, antworten: { 'gast/code': { code: '123456789', gueltig_s: 180 }, 'gast/annehmen': { gastgeber: { name: 'timo' }, bis: 1 }, 'gast/freigaben': { freigaben: [] }, 'ich': {}, 'konten': { konten: [] } } });
  assert.equal((await Konto.gast.code()).code, '123456789');
  await Konto.gast.status();
  await Konto.gast.annehmen('123 456-789');
  await Konto.gast.freigaben();
  await Konto.gast.beenden('a/b');
  const g = aufrufe.filter((a) => a.url.includes('/gast/')).map((a) => `${a.methode} ${a.url}`);
  assert.deepEqual(g, ['POST /api/gast/code', 'GET /api/gast/code', 'POST /api/gast/annehmen', 'GET /api/gast/freigaben', 'DELETE /api/gast/freigaben/a%2Fb']);
  assert.deepEqual(JSON.parse(aufrufe.find((a) => a.url.endsWith('/gast/annehmen')).body), { code: '123456789' });
  // Die API weist zustandsändernde Anfragen ohne Content-Type application/json mit 403 ab (CSRF-Schutz), auch DELETE ohne Daten
  const schreibend = aufrufe.filter((a) => a.url.includes('/gast/') && a.methode !== 'GET');
  assert.ok(schreibend.every((a) => a.typ === 'application/json'), schreibend.map((a) => `${a.methode} ${a.url} ${a.typ}`).join(', '));
});

test('Fremde Spiele: teilnahmeEntfernen ruft DELETE auf den kodierten Pfad mit Content-Type application/json', async () => {
  for (const [id, pfad] of [['3f2a9c1e-7b4d-4e1a-9c55-0d6f1a2b3c4d', '3f2a9c1e-7b4d-4e1a-9c55-0d6f1a2b3c4d'], ['a/b c', 'a%2Fb%20c']]) {
    const aufrufe = [];
    const { Konto } = lade({ protokoll: 'https:', aufrufe, antworten: { teilnahme: {}, ich: {}, konten: { konten: [] } } });
    await Konto.teilnahmeEntfernen(id);
    const d = aufrufe.filter((a) => a.url.includes('/teilnahme'));
    assert.deepEqual(d.map((a) => `${a.methode} ${a.url}`), [`DELETE /api/spiele/${pfad}/teilnahme`]);
    assert.equal(d[0].typ, 'application/json', 'ohne JSON-Content-Type weist die API mit 403 ab (CSRF)');
    assert.deepEqual(JSON.parse(d[0].body), {});
  }
});

test('Mitspieler mit Konto: Nach angenommenem Code wird die Kontenliste neu geladen, vorher nicht', async () => {
  const aufrufe = [], konten = [{ name: 'timo', anzeigename: 'Timo' }];
  const { Konto, ls } = lade({ protokoll: 'https:', aufrufe, speicher: { 'tjkonto.konten': JSON.stringify(konten) },
    antworten: { 'gast/code': { gast: null, gueltig_s: 90 }, 'ich': {}, 'konten': { konten } } });
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  const vorher = aufrufe.filter((a) => a.url.endsWith('/konten')).length;
  await Konto.gast.status();
  assert.equal(aufrufe.filter((a) => a.url.endsWith('/konten')).length, vorher, 'ohne Gast keine neue Kontenliste');
  assert.equal(Konto.kontoFuer('Paula'), null);

  const mit = [...konten, { name: 'paula', anzeigename: 'Paula' }];
  const b = lade({ protokoll: 'https:', aufrufe, speicher: { 'tjkonto.konten': JSON.stringify(konten) },
    antworten: { 'gast/code': { gast: { name: 'paula', anzeigename: 'Paula' }, gueltig_s: 0 }, 'ich': {}, 'konten': { konten: mit } } });
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  const s = await b.Konto.gast.status();
  assert.equal(s.gast.name, 'paula');
  assert.deepEqual(JSON.parse(b.ls['tjkonto.konten']).map((k) => k.name), ['timo', 'paula']);
  assert.equal(b.Konto.kontoFuer('Paula'), 'paula', 'Gast-Konto wird zugeordnet');
  assert.deepEqual((await b.Konto.konten()).map((k) => k.name), ['timo', 'paula'], 'senden() sieht den Gast als bekanntes Konto');
});

test('Mitspieler mit Konto: Falscher Code (401) meldet den Gast nicht ab und zeigt den Text des Servers', async () => {
  const { Konto } = lade({ protokoll: 'https:', statusse: { 'gast/annehmen': 401 }, antworten: { 'gast/annehmen': { fehler: 'Code falsch oder abgelaufen.' }, 'ich': {}, 'konten': { konten: [] } } });
  await assert.rejects(() => Konto.gast.annehmen('000000000'), (e) => e.code === 401 && e.message === 'Code falsch oder abgelaufen.');
  assert.notEqual(Konto.status, 'abgemeldet');
});
