// Erkennungsquelle: „Autodarts“ (Board-Manager, localhost:3180) und „OpenDarts“ (eigener Dienst, localhost:3181, GET /api/info).
// assets/erkennung.js (window.ERK) wählt in „Automatisch“ zuerst OpenDarts (nur wenn /api/info den Dienstnamen und connected=true meldet), sonst Autodarts.
// Geprüft mit dem echten Skript: Autodarts ist der Board-Manager-Emulator (tools/bm-emulator/emulator.py, echter Prozess), OpenDarts ein Stub für /api/info.
// Dazu die Wechselregeln (nie mitten in einer Aufnahme), die Einstellung, die Statuszeile und der Einbau in allen 15 Spielseiten.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { htmlDateien, lies, REPO } from './hilfe.mjs';
import { join } from 'node:path';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SPIELE = ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01'];

const freierPort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const roh = (o) => JSON.parse(JSON.stringify(o));   // Objekte aus der VM haben ein anderes Prototype
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

// Board-Manager-Emulator als echter Prozess
async function emulatorStarten() {
  const port = await freierPort();
  const prozess = spawn('python3', ['-I', join(REPO, 'tools/bm-emulator/emulator.py'), '--port', String(port)], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/state`)).ok) return { port, stop: () => prozess.kill() }; } catch (e) { /* noch nicht da */ }
    await warte(100);
  }
  prozess.kill(); throw new Error('Emulator startet nicht');
}
// OpenDarts-Stub: nur /api/info (und /api/state wie der Dienst, gleiche API wie BM 1.0.4)
async function stubStarten(info) {
  const port = await freierPort();
  const server = http.createServer((q, a) => {
    a.setHeader('Access-Control-Allow-Origin', '*'); a.setHeader('Content-Type', 'application/json');
    if (q.url === '/api/info') { a.end(JSON.stringify(info)); return; }
    if (q.url === '/api/state') { a.end(JSON.stringify({ connected: true, running: true, status: 'Throw', numThrows: 0 })); return; }
    a.statusCode = 404; a.end('{}');
  });
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  return { port, stop: () => new Promise((ok) => { server.close(ok); server.closeAllConnections?.(); }) };
}
const INFO = { name: 'OpenDarts Erkennung', version: '0.1', connected: true };

// Ohne Angabe ist „auto“ gespeichert (Standardwahl); leer = nichts gespeichert, dann gilt der Standard (autodarts, M2)
const AUTO = { 'tjdarts.erkennung': JSON.stringify({ modus: 'auto' }) };
function ladeERK({ speicher = AUTO, zustand = () => ({ laeuft: false, verbunden: false, wuerfe: 0 }), neu = () => {} } = {}) {
  const ls = { ...speicher }, intervalle = [], zeit = { jetzt: 1_000_000 }, status = { attr: {}, title: '' };
  const ctx = {
    localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } },
    document: { querySelector: (s) => (s === '.status' ? { setAttribute: (k, v) => { status.attr[k] = v; }, removeAttribute: (k) => { delete status.attr[k]; }, set title(v) { status.title = v; } } : null), hidden: false, getElementById: () => null },
    fetch, AbortController, setTimeout, clearTimeout, setInterval: (f, ms) => { intervalle.push({ f, ms }); return intervalle.length; }, JSON, Promise,
    Date: { now: () => zeit.jetzt },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(lies('assets/erkennung.js'), ctx, { filename: 'assets/erkennung.js' });
  return { ERK: ctx.ERK, ls, intervalle, zeit, status, ctx, starten: (z = zustand, n = neu) => ctx.ERK.start({ zustand: z, neu: n }) };
}

test('erkennung.js: Quellenwahl Automatisch (beide da, nur Autodarts, nur OpenDarts, keiner)', opt, async (t) => {
  const bm = await emulatorStarten();
  const od = await stubStarten(INFO);
  const bmAdr = `127.0.0.1:${bm.port}`, odAdr = `127.0.0.1:${od.port}`;
  const frei = await freierPort();       // nichts lauscht dort
  try {
    await t.test('beide da: OpenDarts gewinnt, Adresse folgt der Quelle', async () => {
      const l = ladeERK(); assert.ok(l.ERK.setze({ ad: bmAdr, od: odAdr }));
      assert.equal(l.ERK.modus(), 'auto');
      assert.equal(await l.starten(), 'opendarts');
      assert.equal(l.ERK.adresse('localhost:3180'), odAdr);
      assert.equal(l.ERK.name(), 'OpenDarts');
    });
    await t.test('nur Autodarts: OpenDarts antwortet nicht', async () => {
      const l = ladeERK(); l.ERK.setze({ ad: bmAdr, od: `127.0.0.1:${frei}` });
      assert.equal(await l.starten(), 'autodarts');
      assert.equal(l.ERK.adresse('localhost:3180'), bmAdr);
      assert.equal(await l.ERK.autodartsDa(), true);
      assert.equal(await l.ERK.openDartsDa(), false);
    });
    await t.test('nur OpenDarts: Autodarts antwortet nicht', async () => {
      const l = ladeERK(); l.ERK.setze({ ad: `127.0.0.1:${frei}`, od: odAdr });
      assert.equal(await l.starten(), 'opendarts');
      assert.equal(await l.ERK.autodartsDa(), false);
      assert.equal(await l.ERK.openDartsDa(), true);
    });
    await t.test('keiner da: Rückfall auf Autodarts (die Seite zeigt dann „nicht gefunden“ wie bisher)', async () => {
      const l = ladeERK(); l.ERK.setze({ ad: `127.0.0.1:${frei}`, od: `127.0.0.1:${frei}` });
      assert.equal(await l.starten(), 'autodarts');
      assert.equal(l.ERK.adresse(), `127.0.0.1:${frei}`);
    });
    await t.test('OpenDarts mit connected=false oder fremdem Namen zählt nicht', async () => {
      for (const info of [{ ...INFO, connected: false }, { ...INFO, name: 'Etwas anderes' }, { name: INFO.name }]) {
        const s = await stubStarten(info);
        try { const l = ladeERK(); l.ERK.setze({ ad: bmAdr, od: `127.0.0.1:${s.port}` }); assert.equal(await l.starten(), 'autodarts', JSON.stringify(info)); } finally { await s.stop(); }
      }
    });
    await t.test('feste Werte: Autodarts und OpenDarts gelten auch, wenn die andere Quelle da ist', async () => {
      const a = ladeERK(); a.ERK.setze({ modus: 'autodarts', ad: bmAdr, od: odAdr }); assert.equal(await a.starten(), 'autodarts');
      const o = ladeERK(); o.ERK.setze({ modus: 'opendarts', ad: bmAdr, od: odAdr }); assert.equal(await o.starten(), 'opendarts');
    });
  } finally { bm.stop(); await od.stop(); }
});

test('erkennung.js: Einstellung bleibt auf dem Gerät, Adressen werden geprüft', opt, () => {
  const l = ladeERK({ speicher: {} });
  assert.deepEqual(roh(l.ERK.einstellung()), { modus: 'autodarts', ad: '', od: 'localhost:3181' }, 'Standard: Autodarts, bis der Erkennungsdienst sicherheitsgeprüft ist');
  assert.equal(l.ERK.adresse('localhost:3180'), 'localhost:3180', 'Standard Autodarts');
  assert.equal(l.ERK.setze({ modus: 'opendarts', od: 'http://localhost:4000/' }), true);
  assert.equal(JSON.parse(l.ls['tjdarts.erkennung']).od, 'localhost:4000', 'Schema und Pfad fallen weg');
  for (const schlecht of ['a b', 'x:99999', '<script>', 'a'.repeat(200), 'host:port', '-x']) {
    assert.equal(l.ERK.setze({ ad: schlecht }), false, schlecht);
  }
  assert.equal(l.ERK.einstellung().ad, '', 'ungültige Adresse ändert nichts');
  assert.equal(l.ERK.setze({ modus: 'quatsch' }), true); assert.equal(l.ERK.modus(), 'opendarts', 'ungültiger Modus wird ignoriert');
  const neu = ladeERK({ speicher: l.ls });
  assert.equal(neu.ERK.modus(), 'opendarts'); assert.equal(neu.ERK.adresse(), 'localhost:4000');
  const kaputt = ladeERK({ speicher: { 'tjdarts.erkennung': '{"modus":"x","od":"<>"}' } });
  assert.deepEqual(roh(kaputt.ERK.einstellung()), { modus: 'autodarts', ad: '', od: 'localhost:3181' });
  assert.equal(ladeERK({ speicher: { 'tjdarts.erkennung': 'kein json' } }).ERK.modus(), 'autodarts');
  assert.equal(ladeERK({ speicher: AUTO }).ERK.modus(), 'auto', 'eine gespeicherte Wahl „auto“ bleibt erhalten');
  assert.equal(ladeERK({ speicher: {} }).ERK.aktiv(), 'autodarts');
});

test('erkennung.js: Statuszeile zeigt die Quelle, nur bei bestehender Verbindung', opt, async () => {
  const od = await stubStarten(INFO);
  try {
    const l = ladeERK(); l.ERK.setze({ od: `127.0.0.1:${od.port}` }); await l.starten();
    assert.equal(l.ERK.beschrifte('an', 'BEREIT'), 'BEREIT · OpenDarts');
    assert.equal(l.ERK.beschrifte('an', 'PFEILE ZIEHEN'), 'PFEILE ZIEHEN · OpenDarts');
    assert.equal(l.ERK.beschrifte('halb', 'ERKENNUNG GESTOPPT'), 'ERKENNUNG GESTOPPT · OpenDarts');
    assert.equal(l.ERK.beschrifte('halb', 'VERBINDET NEU ...'), 'VERBINDET NEU ... · OpenDarts');
    assert.equal(l.ERK.beschrifte('aus', 'AUTODARTS NICHT GEFUNDEN'), 'AUTODARTS NICHT GEFUNDEN');
    assert.equal(l.ERK.beschrifte('halb', 'WURF NICHT GEZÄHLT – BITTE TIPPEN'), 'WURF NICHT GEZÄHLT – BITTE TIPPEN');
    assert.equal(l.ERK.beschrifte('', 'KAMERA AUS'), 'KAMERA AUS');
    l.ERK.kennzeichnen('an'); assert.equal(l.status.attr['data-erk'], 'OD', 'Kurzzeichen für den Handy-Kopf'); assert.match(l.status.title, /OpenDarts/);
    l.ERK.kennzeichnen('aus'); assert.equal('data-erk' in l.status.attr, false);
  } finally { await od.stop(); }
  const a = ladeERK({ speicher: { 'tjdarts.erkennung': JSON.stringify({ modus: 'autodarts' }) } }); await a.starten();
  assert.equal(a.ERK.beschrifte('an', 'BEREIT'), 'BEREIT · Autodarts');
});

test('erkennung.js: Wechsel nur zwischen Spielen oder bei Verlust, nie mitten in einer Aufnahme', opt, async () => {
  const bm = await emulatorStarten(); const od = await stubStarten(INFO);
  const bmAdr = `127.0.0.1:${bm.port}`, odAdr = `127.0.0.1:${od.port}`;
  try {
    let z = { laeuft: false, verbunden: false, wuerfe: 0 }, neuAufrufe = 0;
    const l = ladeERK(); l.ERK.setze({ ad: bmAdr, od: odAdr });
    await l.starten(() => z, () => { neuAufrufe++; });
    assert.equal(l.ERK.aktiv(), 'opendarts', 'Start ohne Spiel: OpenDarts');
    // OpenDarts verschwindet
    await od.stop();
    z = { laeuft: true, verbunden: true, wuerfe: 2 };
    assert.equal(await l.ERK.waehle(true), 'opendarts', 'laufendes Spiel mit Verbindung: kein Wechsel');
    z = { laeuft: true, verbunden: true, wuerfe: 0 };
    assert.equal(await l.ERK.waehle(true), 'opendarts', 'auch zwischen zwei Aufnahmen nicht, solange verbunden');
    z = { laeuft: true, verbunden: false, wuerfe: 2 };
    assert.equal(await l.ERK.waehle(true), 'opendarts', 'Verlust mitten in der Aufnahme (Darts stehen): noch kein Wechsel');
    l.zeit.jetzt += 25_000;
    assert.equal(await l.ERK.waehle(true), 'autodarts', 'Verlust länger als 20 s: die alte Quelle liefert nichts mehr, Wechsel');
    assert.equal(neuAufrufe, 1);
    // Rückkehr von OpenDarts: erst zwischen Spielen
    const od2 = await stubStarten(INFO); l.ERK.setze({ od: `127.0.0.1:${od2.port}` });
    try {
      z = { laeuft: true, verbunden: true, wuerfe: 1 };
      assert.equal(await l.ERK.waehle(true), 'autodarts', 'mitten im Spiel bleibt Autodarts');
      z = { laeuft: false, verbunden: true, wuerfe: 0 };
      assert.equal(await l.ERK.waehle(true), 'opendarts', 'zwischen Spielen wechselt Automatisch zurück zu OpenDarts');
      assert.equal(neuAufrufe, 2, 'die Seite verbindet dann neu');
      // Verlust ohne Darts auf dem Board: sofort
      await od2.stop();
      z = { laeuft: true, verbunden: false, wuerfe: 0 };
      assert.equal(await l.ERK.waehle(false), 'autodarts', 'Verlust ohne Darts: sofort zurück auf Autodarts');
      assert.equal(neuAufrufe, 2, 'beim Verlust verbindet die Seite selbst neu, kein extra neu()');
    } finally { await od2.stop(); }
    // regelmäßige Prüfung zwischen den Spielen
    assert.equal(l.intervalle.length, 1); assert.ok(l.intervalle[0].ms >= 5000);
  } finally { bm.stop(); await od.stop(); }
});

test('erkennung.js: Wechsel der Einstellung mitten im Spiel wirkt erst zwischen den Spielen', opt, async () => {
  let z = { laeuft: true, verbunden: true, wuerfe: 1 }; const l = ladeERK(); await l.starten(() => z, () => {});
  assert.equal(l.ERK.aktiv(), 'autodarts');
  l.ERK.setze({ modus: 'opendarts' }); await l.ERK.waehle(true);
  assert.equal(l.ERK.aktiv(), 'autodarts', 'Spiel läuft: noch Autodarts');
  z = { laeuft: false, verbunden: true, wuerfe: 0 }; await l.ERK.waehle(true);
  assert.equal(l.ERK.aktiv(), 'opendarts');
});

test('erkennung.js: Trainingsdaten melden die Quelle des Wurfs mit', opt, async () => {
  // assets/trainingsdaten.js liest window.ERK.aktiv(); die API (api/trainingsdaten.py) ignoriert das Feld bisher (kein Schema-Eingriff)
  const posts = [];
  const ctx = { console, setTimeout, clearTimeout, btoa, Uint8Array, Promise, Math, JSON, Set, Map, AbortController,
    Konto: { aktiv: true, ich: async () => ({ konto: 'timo' }), beiStatus() {}, _anfrage: async (m, p, d) => { if (p === 'ich/trainingsdaten') return { an: true }; if (m === 'POST') posts.push(d); return { id: 1 }; } },
    fetch: async () => ({ ok: true, arrayBuffer: async () => Uint8Array.from([0xFF, 0xD8, 1, 2, 0xFF, 0xD9]).buffer }),
    ERK: { aktiv: () => 'opendarts' } };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(lies('assets/trainingsdaten.js'), ctx);
  await ctx.TD.start({ adresse: () => 'x:1', boardOk: () => true, spieler: () => [], anzeige: [] });
  ctx.TD.matchStart();
  const s = { name: 'Timo', konto: 'timo', eigen: true, bot: false, fern: false }, f = { n: 20, m: 3, x: 1, y: 2 };
  ctx.TD.wurf(s, 1, 0, f); ctx.ERK.aktiv = () => 'autodarts';   // ein späterer Wechsel ändert den schon erkannten Wurf nicht
  ctx.TD.ende(s, [f]);
  for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r));
  assert.equal(posts.length, 1); assert.equal(posts[0].quelle, 'opendarts');
  assert.deepEqual([posts[0].bm[0].n, posts[0].final[0].m], [20, 3], 'übrige Felder unverändert');
});

test('alle 15 Spielseiten binden erkennung.js ein und nutzen ERK für Adresse, Statuszeile, Prüfung und Wechsel', opt, () => {
  assert.deepEqual(htmlDateien().filter((n) => lies(n).includes('function kameraStart')).map((n) => n.replace('.html', '')).sort(), [...SPIELE].sort());
  for (const s of SPIELE) {
    const h = lies(s + '.html');
    assert.ok(h.indexOf('assets/erkennung.js') > 0 && h.indexOf('assets/erkennung.js') < h.indexOf('assets/trainingsdaten.js'), `${s}: Skript vor trainingsdaten.js`);
    assert.match(h, /const adresse=\(\)=>window\.ERK\?ERK\.adresse\(E\(\)\.bm\):\(E\(\)\.bm\|\|'localhost:3180'\)/, `${s}: adresse über ERK`);
    assert.match(h, /textContent=window\.ERK\?ERK\.beschrifte\(led,text\):text; if\(window\.ERK\) ERK\.kennzeichnen\(led\)/, `${s}: kam`);
    assert.match(h, /async function boardPruefen\(\)\{ clearTimeout\(wsTimer\); let da=false; if\(window\.ERK\)\{ await ERK\.waehle\(\)/, `${s}: boardPruefen wählt die Quelle`);
    assert.match(h, /if\(window\.ERK\) ERK\.start\(\{ zustand:/, `${s}: ERK.start`);
    assert.equal((h.match(/ERK\.start\(/g) || []).length, 1, `${s}: genau ein Start`);
  }
});

// Echte Seite (x01.html) mit erkennung.js: Quelle, Adresse der Abfragen und Text der Statuszeile
const ENDE = '\n;globalThis.__T={ set boardDa(v){boardDa=v}, get boardDa(){return boardDa}, bmUebernehmen };';
const fluss = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
async function seiteMit({ info, speicher = AUTO }) {
  const urls = [], text = {}, led = {};
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', speicher, ende: ENDE, elemente: { kamTxt: element(text), kamLed: element(led) }, vorher: (f) => {
    f.fetch = async (url) => { urls.push(String(url)); const u = String(url);
      if (u === 'http://localhost:3181/api/info' && info) return { ok: true, status: 200, json: async () => info, headers: { get: () => 'application/json' } };
      if (u.endsWith('/api/state')) return { ok: true, status: 200, json: async () => ({ connected: true, running: true, status: 'Throw', numThrows: 0, throws: [] }), headers: { get: () => 'application/json' } };
      return { ok: false, status: 404, json: async () => ({}), headers: { get: () => '' } }; };
    vm.runInContext(lies('assets/erkennung.js'), f, { filename: 'assets/erkennung.js' }); } });
  await fluss();
  return { s, urls, text, led };
}

test('x01.html mit erkennung.js: OpenDarts da → Abfragen gehen an Port 3181, Statuszeile „BEREIT · OpenDarts“', opt, async () => {
  const { s, urls, text } = await seiteMit({ info: INFO });
  assert.ok(urls.includes('http://localhost:3181/api/info'), 'fragt /api/info');
  assert.ok(urls.includes('http://localhost:3181/api/state'), 'prüft das Board an der gewählten Quelle');
  assert.ok(!urls.some((u) => u.includes('localhost:3180')), 'keine Anfrage an den Board-Manager');
  s.T.boardDa = true; s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 0, throws: [] });
  assert.equal(text.textContent, 'BEREIT · OpenDarts');
  s.T.bmUebernehmen({ running: true, status: 'Takeout started', numThrows: 0, throws: [] });
  assert.equal(text.textContent, 'PFEILE ZIEHEN · OpenDarts');
});

test('x01.html mit erkennung.js: kein OpenDarts → Autodarts an Port 3180, Statuszeile „BEREIT · Autodarts“', opt, async () => {
  const { s, urls, text } = await seiteMit({ info: null });
  assert.ok(urls.includes('http://localhost:3181/api/info'));
  assert.ok(urls.includes('http://localhost:3180/api/state'));
  s.T.boardDa = true; s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 0, throws: [] });
  assert.equal(text.textContent, 'BEREIT · Autodarts');
});

test('x01.html ohne erkennung.js: Verhalten wie bisher (Port 3180, Text ohne Zusatz)', opt, async () => {
  const urls = [], text = {};
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE, elemente: { kamTxt: element(text) }, vorher: (f) => { f.fetch = async (u) => { urls.push(String(u)); return { ok: true, status: 200, json: async () => ({ running: true, status: 'Throw', numThrows: 0, throws: [] }), headers: { get: () => 'application/json' } }; }; } });
  await fluss(); s.T.boardDa = true; s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 0, throws: [] });
  assert.ok(urls.some((u) => u === 'http://localhost:3180/api/state')); assert.equal(text.textContent, 'BEREIT');
});
