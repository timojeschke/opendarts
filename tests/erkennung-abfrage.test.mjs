// Rückfall per HTTP: Bei manchen Installationen zeigte die Seite BEREIT (GET /api/state ging), aber der WebSocket der externen Erkennung lieferte keine 'state'-Nachrichten.
// Dann fragt kameraStart den Zustand selbst ab (GET /api/state, alle BM_ABFRAGE_MS, sobald der WebSocket länger als BM_WS_STILL_MS still ist), nie zwei zugleich.
// Geprüft wird der echte kameraStart und bmZustand jeder Seite; WebSocket, fetch, Uhr und Intervalle sind Attrappen (die Uhr läuft nur, wenn der Test sie vorstellt).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { htmlDateien, lies, inlineSkripte } from './hilfe.mjs';
import { SpracheDe } from './sprache-de.mjs';

const SEITEN = htmlDateien().filter((n) => lies(n).includes('function kameraStart'));
const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };

function teile(html) {
  const code = inlineSkripte(html).map((s) => s.code).join('\n');
  const kopf = code.match(/let kamWuerfe=0[^\n]*\n(?:\/\/[^\n]*\n)?const BM_[^\n]*\n/);
  const start = code.match(/function bmUebernehmen\(z\)\{[\s\S]*?quelle\.onclose=\(\)=>\{[^\n]*?\*\/ \}/);
  const zustand = code.match(/function bmAnzahl\(z\)\{[\s\S]*?BITTE TIPPEN'(?:\)|,\{[^\n]*?\}\)\)) \} \} \}/);
  assert.ok(kopf && start && zustand, 'kameraStart, Konstanten oder bmZustand nicht gefunden');
  return [kopf[0], start[0], zustand[0]].join('\n');
}

function lade(html, { kamera = true } = {}) {
  const zeitgeber = [], gets = [], optionen = [], log = [], intervalle = [], sockets = [];
  let jetzt = 1000, zustand = { running: true, status: 'Throw', numThrows: 0, throws: [] }, haengt = false, fehler = false, offen = 0, maxOffen = 0;
  const ctx = { Sprache: SpracheDe, log, adresse: () => 'board:3180', kameraAktiv: () => kamera, kam() {}, boardPruefen() {}, Date: { now: () => jetzt },
    WebSocket: class { constructor(u) { this.url = u; sockets.push(this); } close() {} },
    AbortController: class { signal = { abgebrochen: false, hoerer: [] }; abort() { this.signal.abgebrochen = true; this.signal.hoerer.forEach((f) => f()); } },
    setTimeout: (f, ms) => { const h = { f, at: jetzt + ms, weg: false }; zeitgeber.push(h); return h; }, clearTimeout: (h) => { if (h) h.weg = true; },
    setInterval: (f, ms) => { const h = { f, ms, next: jetzt + ms, weg: false }; intervalle.push(h); return h; },
    clearInterval: (h) => { if (h) h.weg = true; },
    fetch: async (url, o = {}) => {
      if (url.endsWith('/api/state/stats')) return { ok: true, json: async () => ({ fps: 29 }) };   // Erkennungsstatistik (H4): gesund, zählt nicht als Zustandsabfrage
      gets.push(url); optionen.push(o); offen++; maxOffen = Math.max(maxOffen, offen);
      try { if (haengt) await new Promise((_, nein) => o.signal.hoerer.push(() => nein(new Error('abgebrochen')))); if (fehler) throw new Error('nicht erreichbar'); return { ok: true, json: async () => structuredClone(zustand) }; } finally { offen--; }
    } };
  ctx.window = ctx; ctx.Sprache = SpracheDe;
  vm.createContext(ctx);
  vm.runInContext(`var wartenAufZiehen=false, anwurfWartet=false, spielLaeuft=true, P=()=>({bot:false,fern:false}), WUERFE=[], TW=WUERFE, S={offen:null}, spiel=()=>S,
    sitzung=()=>({wuerfe:WUERFE}), bmBelegt=()=>false, wurfSperre=()=>'', bmGezogen=()=>{ log.push('gezogen') }, feldAusBM=(t)=>t, dart=(f)=>{ log.push('dart '+f) }, E=()=>({kam:1}), $=()=>({});`, ctx);
  vm.runInContext(teile(html) + "\nboardDa=true;", ctx);
  const tick = () => new Promise((r) => setImmediate(r));
  return { ctx, gets, optionen, log, sockets, intervalle, tick,
    start: () => { ctx.kameraStart(); return sockets.at(-1); },
    setze: (z) => { zustand = { running: true, status: 'Throw', throws: [], ...z }; },
    haengen: (v) => { haengt = v; }, scheitern: (v) => { fehler = v; }, maxOffen: () => maxOffen,
    aktiv: () => intervalle.filter((i) => !i.weg).length,
    // Uhr in 100-ms-Schritten vorstellen, fällige Intervalle ausführen
    async vor(ms) { for (let t = 0; t < ms; t += 100) { jetzt += 100; for (const z of zeitgeber) if (!z.weg && jetzt >= z.at) { z.weg = true; z.f(); }
      for (const i of intervalle) if (!i.weg && jetzt >= i.next) { i.next += i.ms; i.f(); } await tick(); await tick(); } },
    wsState: (ws, z) => ws.onmessage({ data: JSON.stringify({ type: 'state', data: { running: true, status: 'Throw', throws: [], ...z } }) }) };
}
const T20 = { numThrows: 1, throws: ['T20'] };

for (const seite of SEITEN) {
  test(`${seite}: WebSocket still, aber GET /api/state liefert einen Wurf: er wird genau einmal gezählt`, opt, async () => {
    const l = lade(lies(seite));
    const ws = l.start();
    ws.onopen(); await l.tick(); await l.tick();
    const nachOpen = l.gets.length;
    l.setze(T20);
    await l.vor(1400);
    assert.deepEqual(l.log, [], 'innerhalb der Schwelle keine Abfrage');
    await l.vor(3000);
    assert.deepEqual(l.log, ['dart T20'], 'Wurf genau einmal');
    assert.ok(l.gets.length > nachOpen, 'es wird abgefragt');
    assert.ok(l.gets.every((u) => u === 'http://board:3180/api/state'));
    assert.ok(l.optionen.slice(nachOpen).every((o) => o.cache === 'no-store' && o.signal), 'Abfrage mit cache:no-store und Abbruch-Signal');
  });

  test(`${seite}: liefert der WebSocket laufend 'state', wird nicht per HTTP abgefragt und nichts doppelt gezählt`, opt, async () => {
    const l = lade(lies(seite));
    const ws = l.start();
    ws.onopen(); await l.tick(); await l.tick();
    const nachOpen = l.gets.length;
    for (let i = 0; i < 12; i++) { l.wsState(ws, i === 0 ? { numThrows: 0 } : T20); await l.vor(500); }
    assert.equal(l.gets.length, nachOpen, 'keine zusätzliche Abfrage');
    assert.deepEqual(l.log, ['dart T20']);
    l.setze(T20);
    await l.vor(500);
    assert.deepEqual(l.log, ['dart T20'], 'auch eine zusätzliche Abfrage zählt nichts doppelt');
  });

  test(`${seite}: Abfrage ohne Überlappung, Fehler ignoriert, Neustart und Kamera aus beenden das Intervall`, opt, async () => {
    const l = lade(lies(seite));
    let ws = l.start();
    assert.equal(l.aktiv(), 1);
    ws.onopen(); await l.tick(); await l.tick();
    l.haengen(true);
    await l.vor(6000);
    assert.equal(l.maxOffen(), 1, 'nie zwei Abfragen gleichzeitig');
    assert.ok(l.gets.length >= 4, 'hängende Abfrage bricht nach dem Timeout ab, danach geht es weiter');
    l.haengen(false); l.scheitern(true);
    await l.vor(3000);
    l.scheitern(false); l.setze(T20);
    await l.vor(3000);
    assert.equal(l.log.filter((x) => x === 'dart T20').length, 1, 'nach Fehlern klappt der nächste Takt');
    ws = l.start();
    assert.equal(l.aktiv(), 1, 'erneuter kameraStart beendet das alte Intervall');
    l.ctx.kameraAktiv = () => false;
    await l.vor(2000);
    assert.equal(l.aktiv(), 0, 'Kamera aus beendet das Intervall');
  });

  // Manche Versionen der externen Erkennung melden kein numThrows, nur die Liste throws; vorher zählte die Seite dort nie einen Wurf
  test(`${seite}: externe Erkennung ohne numThrows: Würfe über WebSocket und Abfrage werden gezählt, Ziehen erkannt`, opt, async () => {
    const l = lade(lies(seite));
    const ws = l.start();
    l.wsState(ws, { throws: [] });
    l.wsState(ws, { throws: ['T20'] });
    l.wsState(ws, { throws: ['T20', 'S1'] });
    assert.deepEqual(l.log, ['dart T20', 'dart S1']);
    l.wsState(ws, { throws: [] });
    assert.deepEqual(l.log, ['dart T20', 'dart S1', 'gezogen']);
    await l.vor(2000);
    l.setze({ throws: ['D5'] });
    await l.vor(2000);
    assert.deepEqual(l.log, ['dart T20', 'dart S1', 'gezogen', 'dart D5'], 'auch die HTTP-Abfrage zählt ohne numThrows');
  });

  // Scheitert der WebSocket sofort, startet boardPruefen kameraStart alle paar Sekunden neu; jeder Neustart darf die Abfrage nicht neu einnorden, sonst geht der Wurf dazwischen verloren
  test(`${seite}: scheitert der WebSocket immer wieder, zählt die Abfrage einen Wurf trotz Neustarts genau einmal`, opt, async () => {
    const l = lade(lies(seite));
    l.start();
    await l.vor(2000);
    l.setze(T20);
    for (let i = 0; i < 4; i++) { l.start(); await l.vor(1500); }
    assert.equal(l.aktiv(), 1, 'Neustarts lassen genau ein Intervall laufen');
    assert.deepEqual(l.log, ['dart T20']);
  });
  // N2: numThrows kommt von außen; die Seite bucht nie mehr als die gelieferten Würfe, nie mehr als 9
  test(`${seite}: numThrows 1e9 hängt die Seite nicht auf und bucht höchstens die gelieferten Würfe`, opt, async () => {
    for (const [laenge, erwartet] of [[2, 2], [20, 9], [0, 0]]) {
      const l = lade(lies(seite));
      const ws = l.start();
      ws.onopen(); await l.tick(); await l.tick();
      l.wsState(ws, { numThrows: 0 });
      const liste = Array.from({ length: laenge }, () => 'S1');
      const t0 = Date.now();
      l.wsState(ws, { numThrows: 1e9, throws: liste }); await l.vor(500);
      assert.ok(Date.now() - t0 < 2000, 'kein Hängen');
      assert.equal(l.log.filter((e) => e.startsWith('dart')).length, erwartet, `Liste ${laenge}: höchstens ${erwartet} gebucht`);
    }
  });
}
