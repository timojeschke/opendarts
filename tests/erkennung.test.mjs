// Recognition source: "Externe Erkennung" (localhost:3180) and "OpenDarts" (own service, localhost:3200, GET /api/info).
// In "Automatisch" assets/erkennung.js (window.ERK) first picks OpenDarts (only if /api/info reports the service name and connected=true), otherwise external recognition.
// Tested with the real script: the external recognition is the emulator (tools/erkennung-emulator/emulator.py, real process), OpenDarts a stub for /api/info.
// Plus the switching rules (never in the middle of a turn), the setting, the status line and the integration in all 15 game pages.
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
const roh = (o) => JSON.parse(JSON.stringify(o));   // Objects from the VM have a different prototype
const warte = (ms) => new Promise((r) => setTimeout(r, ms));

// Recognition emulator as a real process
async function emulatorStarten() {
  const port = await freierPort();
  const prozess = spawn('python3', ['-I', join(REPO, 'tools/erkennung-emulator/emulator.py'), '--port', String(port)], { stdio: 'ignore' });
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`http://127.0.0.1:${port}/api/state`)).ok) return { port, stop: () => prozess.kill() }; } catch (e) { /* not there yet */ }
    await warte(100);
  }
  prozess.kill(); throw new Error('Emulator startet nicht');
}
// OpenDarts stub: only /api/info (and /api/state like the service, same API as the external recognition)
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

// Without a value "auto" is stored (default choice); empty = nothing stored, then the default applies (bm)
const AUTO = { 'tjdarts.erkennung': JSON.stringify({ modus: 'auto' }) };
function ladeERK({ speicher = AUTO, words = null, zustand = () => ({ laeuft: false, verbunden: false, wuerfe: 0 }), neu = () => {} } = {}) {
  const ls = { ...speicher }, intervalle = [], zeit = { jetzt: 1_000_000 }, status = { attr: {}, title: '', classes: new Set() };
  const ctx = {
    localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } },
    document: { querySelector: (s) => (s === '.status' ? { setAttribute: (k, v) => { status.attr[k] = v; }, removeAttribute: (k) => { delete status.attr[k]; }, classList: { toggle: (k, on) => { if (on) status.classes.add(k); else status.classes.delete(k); } }, set title(v) { status.title = v; } } : null), hidden: false, getElementById: () => null },
    fetch, AbortController, setTimeout, clearTimeout, setInterval: (f, ms) => { intervalle.push({ f, ms }); return intervalle.length; }, JSON, Promise,
    Date: { now: () => zeit.jetzt },
  };
  if (words) ctx.Sprache = { t: (text) => words[text] || text };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(lies('assets/erkennung.js'), ctx, { filename: 'assets/erkennung.js' });
  return { ERK: ctx.ERK, ls, intervalle, zeit, status, ctx, starten: (z = zustand, n = neu) => ctx.ERK.start({ zustand: z, neu: n }) };
}

test('erkennung.js: Quellenwahl Automatisch (beide da, nur externe Erkennung, nur OpenDarts, keiner)', opt, async (t) => {
  const bm = await emulatorStarten();
  const od = await stubStarten(INFO);
  const bmAdr = `127.0.0.1:${bm.port}`, odAdr = `127.0.0.1:${od.port}`;
  const frei = await freierPort();       // nichts lauscht dort
  try {
    await t.test('beide da: OpenDarts gewinnt, Adresse folgt der Quelle', async () => {
      const l = ladeERK(); assert.ok(l.ERK.setze({ bm: bmAdr, od: odAdr }));
      assert.equal(l.ERK.modus(), 'auto');
      assert.equal(await l.starten(), 'opendarts');
      assert.equal(l.ERK.adresse('localhost:3180'), odAdr);
      assert.equal(l.ERK.name(), 'OpenDarts');
    });
    await t.test('nur externe Erkennung: OpenDarts antwortet nicht', async () => {
      const l = ladeERK(); l.ERK.setze({ bm: bmAdr, od: `127.0.0.1:${frei}` });
      assert.equal(await l.starten(), 'bm');
      assert.equal(l.ERK.adresse('localhost:3180'), bmAdr);
      assert.equal(await l.ERK.bmDa(), true);
      assert.equal(await l.ERK.openDartsDa(), false);
    });
    await t.test('nur OpenDarts: externe Erkennung antwortet nicht', async () => {
      const l = ladeERK(); l.ERK.setze({ bm: `127.0.0.1:${frei}`, od: odAdr });
      assert.equal(await l.starten(), 'opendarts');
      assert.equal(await l.ERK.bmDa(), false);
      assert.equal(await l.ERK.openDartsDa(), true);
    });
    await t.test('keiner da: Rückfall auf externe Erkennung (die Seite zeigt dann „nicht gefunden“ wie bisher)', async () => {
      const l = ladeERK(); l.ERK.setze({ bm: `127.0.0.1:${frei}`, od: `127.0.0.1:${frei}` });
      assert.equal(await l.starten(), 'bm');
      assert.equal(l.ERK.adresse(), `127.0.0.1:${frei}`);
    });
    await t.test('OpenDarts mit connected=false oder fremdem Namen zählt nicht', async () => {
      for (const info of [{ ...INFO, connected: false }, { ...INFO, name: 'Etwas anderes' }, { name: INFO.name }]) {
        const s = await stubStarten(info);
        try { const l = ladeERK(); l.ERK.setze({ bm: bmAdr, od: `127.0.0.1:${s.port}` }); assert.equal(await l.starten(), 'bm', JSON.stringify(info)); } finally { await s.stop(); }
      }
    });
    await t.test('feste Werte: externe Erkennung und OpenDarts gelten auch, wenn die andere Quelle da ist', async () => {
      const a = ladeERK(); a.ERK.setze({ modus: 'bm', bm: bmAdr, od: odAdr }); assert.equal(await a.starten(), 'bm');
      const o = ladeERK(); o.ERK.setze({ modus: 'opendarts', bm: bmAdr, od: odAdr }); assert.equal(await o.starten(), 'opendarts');
    });
  } finally { bm.stop(); await od.stop(); }
});

// Migration: devices with an older setting (unknown earlier mode value, address under "ad") end up with the external recognition and their address
test('erkennung.js: alte gespeicherte Einstellung wird übernommen (Modus und Adresse der externen Erkennung)', opt, () => {
  const altModus = 'frueherer-modus';
  const alt = ladeERK({ speicher: { 'tjdarts.erkennung': JSON.stringify({ modus: altModus, ad: '192.0.2.5:3180', od: 'localhost:4000' }) } });
  assert.deepEqual(roh(alt.ERK.einstellung()), { modus: 'bm', bm: '192.0.2.5:3180', od: 'localhost:4000' });
  assert.equal(alt.ERK.adresse(), '192.0.2.5:3180');
  assert.equal(alt.ERK.aktiv(), 'bm');
  alt.ERK.setze({ od: 'localhost:4001' });
  assert.deepEqual(JSON.parse(alt.ls['tjdarts.erkennung']), { modus: 'bm', bm: '192.0.2.5:3180', od: 'localhost:4001' }, 'beim nächsten Speichern steht das neue Format');
  const neu = ladeERK({ speicher: alt.ls });
  assert.equal(neu.ERK.modus(), 'bm'); assert.equal(neu.ERK.einstellung().bm, '192.0.2.5:3180');
  const nurAdresse = ladeERK({ speicher: { 'tjdarts.erkennung': JSON.stringify({ modus: 'auto', ad: 'pc:3180' }) } });
  assert.equal(nurAdresse.ERK.modus(), 'auto'); assert.equal(nurAdresse.ERK.einstellung().bm, 'pc:3180');
});

test('erkennung.js: Einstellung bleibt auf dem Gerät, Adressen werden geprüft', opt, () => {
  const l = ladeERK({ speicher: {} });
  assert.deepEqual(roh(l.ERK.einstellung()), { modus: 'bm', bm: '', od: 'localhost:3200' }, 'Standard: externe Erkennung, bis der eigene Dienst sicherheitsgeprüft ist');
  assert.equal(l.ERK.adresse('localhost:3180'), 'localhost:3180', 'Standard externe Erkennung');
  assert.equal(l.ERK.setze({ modus: 'opendarts', od: 'http://localhost:4000/' }), true);
  assert.equal(JSON.parse(l.ls['tjdarts.erkennung']).od, 'localhost:4000', 'Schema und Pfad fallen weg');
  for (const schlecht of ['a b', 'x:99999', '<script>', 'a'.repeat(200), 'host:port', '-x']) {
    assert.equal(l.ERK.setze({ bm: schlecht }), false, schlecht);
  }
  assert.equal(l.ERK.einstellung().bm, '', 'ungültige Adresse ändert nichts');
  assert.equal(l.ERK.setze({ modus: 'quatsch' }), true); assert.equal(l.ERK.modus(), 'opendarts', 'ungültiger Modus wird ignoriert');
  const neu = ladeERK({ speicher: l.ls });
  assert.equal(neu.ERK.modus(), 'opendarts'); assert.equal(neu.ERK.adresse(), 'localhost:4000');
  const kaputt = ladeERK({ speicher: { 'tjdarts.erkennung': '{"modus":"x","od":"<>"}' } });
  assert.deepEqual(roh(kaputt.ERK.einstellung()), { modus: 'bm', bm: '', od: 'localhost:3200' });
  assert.equal(ladeERK({ speicher: { 'tjdarts.erkennung': 'kein json' } }).ERK.modus(), 'bm');
  // The external recognition itself listens on 3181; an old stored default must not address it as the own recognition.
  for (const alt of ['localhost:3181', '127.0.0.1:3181']) {
    const g = ladeERK({ speicher: { 'tjdarts.erkennung': JSON.stringify({ modus: 'opendarts', od: alt }) } });
    assert.equal(g.ERK.adresse(), 'localhost:3200', alt);
  }
  assert.equal(ladeERK({ speicher: { 'tjdarts.erkennung': '{"modus":"opendarts","od":"192.0.2.5:3181"}' } }).ERK.adresse(), '192.0.2.5:3181', 'eine fremde Adresse bleibt');
  assert.equal(ladeERK({ speicher: AUTO }).ERK.modus(), 'auto', 'eine gespeicherte Wahl „auto“ bleibt erhalten');
  assert.equal(ladeERK({ speicher: {} }).ERK.aktiv(), 'bm');
});

test('erkennung.js: Statuszeile zeigt die Quelle, nur bei bestehender Verbindung', opt, async () => {
  const od = await stubStarten(INFO);
  try {
    const l = ladeERK(); l.ERK.setze({ od: `127.0.0.1:${od.port}` }); await l.starten();
    assert.equal(l.ERK.beschrifte('an', 'BEREIT'), 'BEREIT · OpenDarts');
    assert.equal(l.ERK.beschrifte('an', 'PFEILE ZIEHEN'), 'PFEILE ZIEHEN · OpenDarts');
    assert.equal(l.ERK.beschrifte('halb', 'ERKENNUNG GESTOPPT'), 'ERKENNUNG GESTOPPT · OpenDarts');
    assert.equal(l.ERK.beschrifte('halb', 'VERBINDET NEU ...'), 'VERBINDET NEU ... · OpenDarts');
    assert.equal(l.ERK.beschrifte('aus', 'ERKENNUNG NICHT GEFUNDEN'), 'ERKENNUNG NICHT GEFUNDEN');
    assert.equal(l.ERK.beschrifte('halb', 'WURF NICHT GEZÄHLT – BITTE TIPPEN'), 'WURF NICHT GEZÄHLT – BITTE TIPPEN');
    assert.equal(l.ERK.beschrifte('', 'KAMERA AUS'), 'KAMERA AUS');
    l.ERK.kennzeichnen('an'); assert.equal(l.status.attr['data-erk'], 'OD', 'Kurzzeichen für den Handy-Kopf'); assert.match(l.status.title, /OpenDarts/);
    l.ERK.kennzeichnen('aus'); assert.equal('data-erk' in l.status.attr, false);
  } finally { await od.stop(); }
  const a = ladeERK({ speicher: { 'tjdarts.erkennung': JSON.stringify({ modus: 'bm' }) } }); await a.starten();
  assert.equal(a.ERK.beschrifte('an', 'BEREIT'), 'BEREIT · Externe Erkennung');
});

// What the header shows after one call of kam() in the pages
function shown(l, led, text) {
  const label = l.ERK.beschrifte(led, text); l.ERK.kennzeichnen(led);
  return [label, l.status.classes.has('by-hand')];
}

test('a device that never reached a detection shows manual entry instead of a missing-detection warning', opt, () => {
  const l = ladeERK({ speicher: {} });
  for (const [led, text] of [['aus', 'KEIN BOARD'], ['halb', 'VERBINDET NEU ...'], ['aus', 'ERKENNUNG NICHT GEFUNDEN'], ['', 'ERKENNUNG NICHT GEFUNDEN']]) {
    assert.deepEqual(shown(l, led, text), ['EINGABE PER HAND', true], text);
  }
  assert.deepEqual(shown(l, '', 'KAMERA AUS'), ['KAMERA AUS', false], 'switched off by the player: said as such');
  assert.deepEqual(shown(ladeERK({ speicher: l.ls }), 'aus', 'ERKENNUNG NICHT GEFUNDEN'), ['EINGABE PER HAND', true], 'searching in vain is not remembered as a connection');
});

test('a reset or restart that is only tried does not count as a connection', opt, () => {
  const l = ladeERK({ speicher: {} });
  for (const text of ['ZURÜCKSETZEN ...', 'NEUSTART ...', 'KALIBRIEREN ...']) shown(l, 'halb', text);
  assert.deepEqual(shown(l, 'aus', 'ERKENNUNG NICHT GEFUNDEN'), ['EINGABE PER HAND', true]);
  assert.match(l.status.title, /Würfe per Hand/);
});

test('a player who chose OpenDarts or an own address is told that the detection is missing', opt, () => {
  for (const setting of [{ modus: 'opendarts' }, { modus: 'bm', bm: 'detection.example:3180' }, { modus: 'bm', od: 'localhost:3300' }]) {
    const l = ladeERK({ speicher: { 'tjdarts.erkennung': JSON.stringify(setting) } });
    assert.deepEqual(shown(l, 'aus', 'ERKENNUNG NICHT GEFUNDEN'), ['ERKENNUNG NICHT GEFUNDEN', false], JSON.stringify(setting));
  }
  const older = ladeERK({ speicher: {} }); older.ERK.adresse('detection.example:3180');
  assert.deepEqual(shown(older, 'aus', 'KEIN BOARD'), ['KEIN BOARD', false], 'address from the settings of the page');
  const plain = ladeERK({ speicher: {} }); plain.ERK.adresse('localhost:3180');
  assert.deepEqual(shown(plain, 'aus', 'KEIN BOARD'), ['EINGABE PER HAND', true], 'the default address is no choice');
});

test('once a detection was connected, its loss is reported, also after reloading the page', opt, () => {
  const l = ladeERK({ speicher: {} });
  shown(l, 'aus', 'ERKENNUNG NICHT GEFUNDEN');
  assert.deepEqual(shown(l, 'halb', 'VERBUNDEN'), ['VERBUNDEN · Externe Erkennung', false]);
  assert.deepEqual(shown(l, 'aus', 'ERKENNUNG NICHT GEFUNDEN'), ['ERKENNUNG NICHT GEFUNDEN', false]);
  assert.deepEqual(shown(ladeERK({ speicher: l.ls }), 'aus', 'ERKENNUNG NICHT GEFUNDEN'), ['ERKENNUNG NICHT GEFUNDEN', false]);
});

test('a page in another language hands over translated texts: the header treats them the same', opt, () => {
  const words = { VERBUNDEN: 'CONNECTED', 'KEIN BOARD': 'NO BOARD', 'EINGABE PER HAND': 'MANUAL ENTRY' };
  const l = ladeERK({ speicher: {}, words });
  assert.deepEqual(shown(l, 'aus', 'NO BOARD'), ['MANUAL ENTRY', true]);
  shown(l, 'halb', 'CONNECTED');
  assert.deepEqual(shown(l, 'aus', 'NO BOARD'), ['NO BOARD', false]);
});

test('a green lamp counts as a connection whatever its text says', opt, () => {
  const l = ladeERK({ speicher: {} });
  shown(l, 'an', 'BEREIT');
  assert.deepEqual(shown(l, 'aus', 'KEIN BOARD'), ['KEIN BOARD', false]);
});

test('erkennung.js: Wechsel nur zwischen Spielen oder bei Verlust, nie mitten in einer Aufnahme', opt, async () => {
  const bm = await emulatorStarten(); const od = await stubStarten(INFO);
  const bmAdr = `127.0.0.1:${bm.port}`, odAdr = `127.0.0.1:${od.port}`;
  try {
    let z = { laeuft: false, verbunden: false, wuerfe: 0 }, neuAufrufe = 0;
    const l = ladeERK(); l.ERK.setze({ bm: bmAdr, od: odAdr });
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
    assert.equal(await l.ERK.waehle(true), 'bm', 'Verlust länger als 20 s: die alte Quelle liefert nichts mehr, Wechsel');
    assert.equal(neuAufrufe, 1);
    // Return from OpenDarts: only between games
    const od2 = await stubStarten(INFO); l.ERK.setze({ od: `127.0.0.1:${od2.port}` });
    try {
      z = { laeuft: true, verbunden: true, wuerfe: 1 };
      assert.equal(await l.ERK.waehle(true), 'bm', 'mitten im Spiel bleibt externe Erkennung');
      z = { laeuft: false, verbunden: true, wuerfe: 0 };
      assert.equal(await l.ERK.waehle(true), 'opendarts', 'zwischen Spielen wechselt Automatisch zurück zu OpenDarts');
      assert.equal(neuAufrufe, 2, 'die Seite verbindet dann neu');
      // Loss without darts on the board: immediately
      await od2.stop();
      z = { laeuft: true, verbunden: false, wuerfe: 0 };
      assert.equal(await l.ERK.waehle(false), 'bm', 'Verlust ohne Darts: sofort zurück auf externe Erkennung');
      assert.equal(neuAufrufe, 2, 'beim Verlust verbindet die Seite selbst neu, kein extra neu()');
    } finally { await od2.stop(); }
    // regular check between games
    assert.equal(l.intervalle.length, 1); assert.ok(l.intervalle[0].ms >= 5000);
  } finally { bm.stop(); await od.stop(); }
});

test('erkennung.js: Wechsel der Einstellung mitten im Spiel wirkt erst zwischen den Spielen', opt, async () => {
  let z = { laeuft: true, verbunden: true, wuerfe: 1 }; const l = ladeERK(); await l.starten(() => z, () => {});
  assert.equal(l.ERK.aktiv(), 'bm');
  l.ERK.setze({ modus: 'opendarts' }); await l.ERK.waehle(true);
  assert.equal(l.ERK.aktiv(), 'bm', 'Spiel läuft: noch externe Erkennung');
  z = { laeuft: false, verbunden: true, wuerfe: 0 }; await l.ERK.waehle(true);
  assert.equal(l.ERK.aktiv(), 'opendarts');
});

test('erkennung.js: a changed address applies only when the page can reconnect', opt, async () => {
  let z = { laeuft: true, verbunden: true, wuerfe: 1 }, reconnects = 0;
  const l = ladeERK({ speicher: {} });
  await l.starten(() => z, () => { reconnects++; });
  l.ERK.setze({ bm: 'board-b:3180' }); await l.ERK.waehle(true);
  assert.deepEqual([l.ERK.adresse(), reconnects], ['localhost:3180', 0], 'the running connection keeps its address, images come from there');
  l.ERK.setze({ bm: 'board-c:3180' }); await l.ERK.waehle(true);
  assert.equal(l.ERK.adresse(), 'localhost:3180');
  assert.ok(l.intervalle.length, 'a periodic check applies it later');
  z = { laeuft: false, verbunden: true, wuerfe: 0 };
  for (let runde = 0; runde < 2; runde++) { for (const i of l.intervalle) i.f(); await warte(20); }   // the periodic check alone, no direct call
  assert.deepEqual([l.ERK.adresse(), reconnects], ['board-c:3180', 1]);
});

test('erkennung.js: Trainingsdaten melden die Quelle des Wurfs mit', opt, async () => {
  // assets/trainingsdaten.js reads window.ERK.aktiv() and sends it as `quelle`
  const posts = [];
  const ctx = { console, setTimeout, clearTimeout, btoa, Uint8Array, Promise, Math, JSON, Set, Map, AbortController,
    Konto: { aktiv: true, ich: async () => ({ konto: 'tom' }), beiStatus() {}, _anfrage: async (m, p, d) => { if (p === 'ich/trainingsdaten') return { an: true }; if (m === 'POST') posts.push(d); return { id: 1 }; } },
    fetch: async () => ({ ok: true, arrayBuffer: async () => Uint8Array.from([0xFF, 0xD8, 1, 2, 0xFF, 0xD9]).buffer }),
    ERK: { aktiv: () => 'opendarts' } };
  ctx.window = ctx; vm.createContext(ctx); vm.runInContext(lies('assets/trainingsdaten.js'), ctx);
  await ctx.TD.start({ adresse: () => 'x:1', boardOk: () => true, spieler: () => [], anzeige: [] });
  ctx.TD.matchStart();
  const s = { name: 'Tom', konto: 'tom', eigen: true, bot: false, fern: false }, f = { n: 20, m: 3, x: 1, y: 2 };
  ctx.TD.wurf(s, 1, 0, f); ctx.ERK.aktiv = () => 'bm';   // a later switch does not change the throw that was already recognised
  ctx.TD.ende(s, [f]);
  ctx.TD.matchStart();   // a new game releases the waiting visit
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

// Real page (x01.html) with erkennung.js: source, address of the queries and text of the status line
const ENDE = '\n;globalThis.__T={ set boardDa(v){boardDa=v}, get boardDa(){return boardDa}, bmUebernehmen };';
const fluss = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
async function seiteMit({ info, speicher = AUTO }) {
  const urls = [], text = {}, led = {};
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', speicher, ende: ENDE, elemente: { kamTxt: element(text), kamLed: element(led) }, vorher: (f) => {
    f.fetch = async (url) => { urls.push(String(url)); const u = String(url);
      if (u === 'http://localhost:3200/api/info' && info) return { ok: true, status: 200, json: async () => info, headers: { get: () => 'application/json' } };
      if (u.endsWith('/api/state')) return { ok: true, status: 200, json: async () => ({ connected: true, running: true, status: 'Throw', numThrows: 0, throws: [] }), headers: { get: () => 'application/json' } };
      return { ok: false, status: 404, json: async () => ({}), headers: { get: () => '' } }; };
    vm.runInContext(lies('assets/erkennung.js'), f, { filename: 'assets/erkennung.js' }); } });
  await fluss();
  return { s, urls, text, led };
}

test('x01.html mit erkennung.js: OpenDarts da → Abfragen gehen an Port 3200, Statuszeile „BEREIT · OpenDarts“', opt, async () => {
  const { s, urls, text } = await seiteMit({ info: INFO });
  assert.ok(urls.includes('http://localhost:3200/api/info'), 'fragt /api/info');
  assert.ok(urls.includes('http://localhost:3200/api/state'), 'prüft das Board an der gewählten Quelle');
  assert.ok(!urls.some((u) => u.includes('localhost:3180')), 'keine Anfrage an die externe Erkennung');
  s.T.boardDa = true; s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 0, throws: [] });
  assert.equal(text.textContent, 'BEREIT · OpenDarts');
  s.T.bmUebernehmen({ running: true, status: 'Takeout started', numThrows: 0, throws: [] });
  assert.equal(text.textContent, 'PFEILE ZIEHEN · OpenDarts');
});

test('x01.html mit erkennung.js: kein OpenDarts → externe Erkennung an Port 3180, Statuszeile „BEREIT · Externe Erkennung“', opt, async () => {
  const { s, urls, text } = await seiteMit({ info: null });
  assert.ok(urls.includes('http://localhost:3200/api/info'));
  assert.ok(urls.includes('http://localhost:3180/api/state'));
  s.T.boardDa = true; s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 0, throws: [] });
  assert.equal(text.textContent, 'BEREIT · Externe Erkennung');
});

test('x01.html ohne erkennung.js: Verhalten wie bisher (Port 3180, Text ohne Zusatz)', opt, async () => {
  const urls = [], text = {};
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE, elemente: { kamTxt: element(text) }, vorher: (f) => { f.fetch = async (u) => { urls.push(String(u)); return { ok: true, status: 200, json: async () => ({ running: true, status: 'Throw', numThrows: 0, throws: [] }), headers: { get: () => 'application/json' } }; }; } });
  await fluss(); s.T.boardDa = true; s.T.bmUebernehmen({ running: true, status: 'Throw', numThrows: 0, throws: [] });
  assert.ok(urls.some((u) => u === 'http://localhost:3180/api/state')); assert.equal(text.textContent, 'BEREIT');
});
