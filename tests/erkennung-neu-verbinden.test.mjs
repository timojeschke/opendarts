// Neu verbinden: Nach dem Schlaf startete ein externer Watchdog die externe Erkennung (localhost:3180) neu; die Seite zeigte weiter BEREIT und zählte nichts mehr.
// Die Seite verbindet sich jetzt selbst neu, wenn der WebSocket schließt, länger weder eine WS-Nachricht (jeder type, auch motion_state) noch eine HTTP-Antwort kommt
// (BM_TOT_MS) oder der Takt viel zu spät kommt (Rechner hat geschlafen, BM_SPRUNG_MS). Das Neu-Verbinden lässt den Zählerstand stehen (Würfe aus der Lücke zählen); ein Neustart der externen Erkennung zeigt sich durch weniger Würfe.
// Geprüft wird der echte kameraStart, bmAbfrage, boardPruefen und bmZustand jeder Seite; WebSocket, fetch, Uhr und Intervalle sind Attrappen.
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
  const pruefen = code.match(/async function boardPruefen\(\)\{[\s\S]*?setupZeigen\(\) \}\nfunction boardAnzeige\(\)\{[^\n]*\}\n/);
  const zustand = code.match(/function bmAnzahl\(z\)\{[\s\S]*?BITTE TIPPEN'(?:\)|,\{[^\n]*?\}\)\)) \} \} \}/);
  assert.ok(kopf && start && pruefen && zustand, 'kameraStart, boardPruefen, Konstanten oder bmZustand nicht gefunden');
  return [kopf[0], start[0], pruefen[0], zustand[0]].join('\n');
}

function lade(html) {
  const zeitgeber = [], intervalle = [], sockets = [], log = [], anzeige = [];
  let jetzt = 1000, zustand = { running: true, status: 'Throw', numThrows: 0, throws: [] }, fehler = false;
  const ctx = { Sprache: SpracheDe, log, adresse: () => 'board:3180', kameraAktiv: () => true, kam: (led, text) => anzeige.push(text), Date: { now: () => jetzt },
    WebSocket: class { constructor(u) { this.url = u; this.zu = false; sockets.push(this); } close() { this.zu = true; } },
    AbortController: class { signal = {}; abort() {} },
    setTimeout: (f, ms) => { const h = { f, at: jetzt + ms, weg: false }; zeitgeber.push(h); return h; }, clearTimeout: (h) => { if (h) h.weg = true; },
    setInterval: (f, ms) => { const h = { f, ms, next: jetzt + ms, weg: false }; intervalle.push(h); return h; }, clearInterval: (h) => { if (h) h.weg = true; },
    fetch: async () => { if (fehler) throw new Error('nicht erreichbar'); return { ok: true, json: async () => structuredClone(zustand) }; } };
  ctx.window = ctx; ctx.Sprache = SpracheDe;
  vm.createContext(ctx);
  vm.runInContext(`var document={body:{classList:{toggle(){}}}}, wartenAufZiehen=false, anwurfWartet=false, spielLaeuft=true, P=()=>({bot:false,fern:false}), WUERFE=[], TW=WUERFE, S={offen:null}, spiel=()=>S, sitzung=()=>({wuerfe:WUERFE}), bmBelegt=()=>false, wurfSperre=()=>'', bmGezogen=()=>{ log.push('gezogen'); wartenAufZiehen=false },
    feldAusBM=(t)=>t, dart=(f)=>{ log.push('dart '+f) }, E=()=>({kam:1}), $=()=>({classList:{contains:()=>false}}), setupZeigen=()=>{};`, ctx);
  vm.runInContext(teile(html) + '\nboardDa=true;', ctx);
  const tick = () => new Promise((r) => setImmediate(r));
  const l = { ctx, log, sockets, anzeige, tick,
    start: () => { ctx.kameraStart(); return sockets.at(-1); },
    setze: (z) => { zustand = { running: true, status: 'Throw', throws: [], ...z }; }, scheitern: (v) => { fehler = v; },
    async vor(ms) { for (let t = 0; t < ms; t += 100) { jetzt += 100; for (const z of zeitgeber) if (!z.weg && jetzt >= z.at) { z.weg = true; z.f(); }
      for (const i of intervalle) if (!i.weg && jetzt >= i.next) { i.next += i.ms; i.f(); } await tick(); await tick(); } },
    // Rechner schläft: Uhr springt, Zeitgeber und Intervalle laufen danach genau einmal
    schlafen(ms) { jetzt += ms; for (const i of intervalle) i.next = jetzt + i.ms; for (const z of zeitgeber) z.at = Math.min(z.at, jetzt); },
    msg: (ws, type, data = {}) => ws.onmessage({ data: JSON.stringify({ type, data }) }),
    state: (ws, z) => l.msg(ws, 'state', { running: true, status: 'Throw', throws: [], ...z }) };
  return l;
}
const T20 = { numThrows: 1, throws: ['T20'] };
const ZWEI = { numThrows: 2, throws: ['T20', 'S1'] };

for (const seite of SEITEN) {
  test(`${seite}: WebSocket schließt (Neustart der externen Erkennung): neue Verbindung, Würfe zählen wieder, nichts doppelt`, opt, async () => {
    const l = lade(lies(seite));
    let ws = l.start(); ws.onopen(); await l.tick();
    l.state(ws, { numThrows: 0 }); l.state(ws, ZWEI);
    assert.deepEqual(l.log, ['dart T20', 'dart S1']);
    // Neustart: Verbindung weg, der neue Prozess meldet weniger Würfe als der alte Zählerstand (2)
    ws.onclose(); l.setze({ numThrows: 0 });
    assert.equal(l.anzeige.at(-1), 'VERBINDET NEU ...', 'nach dem Schließen nicht BEREIT');
    await l.vor(5000);
    assert.equal(l.sockets.length, 2, 'boardPruefen verbindet neu');
    ws = l.sockets.at(-1); ws.onopen(); await l.tick(); await l.tick();
    l.state(ws, { numThrows: 0 }); l.state(ws, T20);
    assert.deepEqual(l.log.slice(2), ['gezogen', 'dart T20'], 'neuer Wurf genau einmal');
  });

  test(`${seite}: neuer Prozess meldet noch dieselben Pfeile: sie zählen nicht doppelt`, opt, async () => {
    const l = lade(lies(seite));
    let ws = l.start(); ws.onopen(); await l.tick();
    l.state(ws, { numThrows: 0 }); l.state(ws, ZWEI);
    ws.onclose(); l.setze(ZWEI);
    await l.vor(5000);
    ws = l.sockets.at(-1); ws.onopen(); await l.tick(); await l.tick();
    l.state(ws, ZWEI);
    assert.deepEqual(l.log, ['dart T20', 'dart S1']);
  });

  test(`${seite}: WebSocket bleibt offen, liefert nichts und HTTP scheitert: nach der Schwelle neuer WebSocket, nie BEREIT`, opt, async () => {
    const l = lade(lies(seite));
    const ws = l.start(); ws.onopen(); await l.tick(); await l.tick();
    l.state(ws, ZWEI);
    l.scheitern(true);
    l.anzeige.length = 0;
    await l.vor(5000);
    assert.equal(l.sockets.length, 1, 'vor der Schwelle nicht neu verbinden');
    await l.vor(2500);
    assert.equal(l.sockets.length, 2, 'danach neuer WebSocket');
    assert.ok(ws.zu, 'alter WebSocket geschlossen');
    assert.ok(l.anzeige.includes('VERBINDET NEU ...'));
    assert.ok(!l.anzeige.includes('BEREIT'), 'ohne Verbindung nie BEREIT');
    // Die alten Pfeile zählen nicht doppelt
    l.scheitern(false); l.setze(ZWEI);
    const neu = l.sockets.at(-1); neu.onopen(); await l.tick(); await l.tick();
    l.state(neu, ZWEI);
    assert.deepEqual(l.log, ['dart T20', 'dart S1'], 'alte Pfeile nicht doppelt');
    assert.equal(l.anzeige.at(-1), 'BEREIT', 'BEREIT erst aus einem frischen Zustand');
  });

  test(`${seite}: Uhrsprung (Rechner hat geschlafen): sofort neue Verbindung`, opt, async () => {
    const l = lade(lies(seite));
    const ws = l.start(); ws.onopen(); await l.tick(); await l.tick();
    l.state(ws, { numThrows: 0 }); l.state(ws, ZWEI);
    await l.vor(1000);
    l.schlafen(60000);
    l.msg(ws, 'motion_state');   // frisches Lebenszeichen: nur der Uhrsprung kann hier auslösen
    await l.vor(1000);
    assert.equal(l.sockets.length, 2, 'neuer WebSocket nach dem Schlaf');
    assert.ok(ws.zu);
    l.setze(ZWEI);
    const neu = l.sockets.at(-1); neu.onopen(); await l.tick(); await l.tick();
    l.state(neu, ZWEI);
    assert.deepEqual(l.log, ['dart T20', 'dart S1'], 'nichts doppelt');
  });

  test(`${seite}: Wurf aus der Lücke vor dem Neu-Verbinden (Stille) zählt genau einmal`, opt, async () => {
    const l = lade(lies(seite));
    const ws = l.start(); ws.onopen(); await l.tick(); await l.tick();
    l.state(ws, ZWEI);
    l.scheitern(true);
    await l.vor(7500);
    assert.equal(l.sockets.length, 2, 'neu verbunden');
    const neu = l.sockets.at(-1); neu.onopen(); await l.tick();
    l.state(neu, { numThrows: 3, throws: ['T20', 'S1', 'D5'] });
    assert.deepEqual(l.log, ['dart T20', 'dart S1', 'dart D5']);
  });

  // Wartet die Seite aufs Ziehen und die externe Erkennung startet neu (boardPruefen setzt bmBasis=false), zählt Basis 0 sonst nie als Ziehen und dart() verwürfe die nächsten Würfe
  if (lies(seite).includes('wartenAufZiehen=kameraAktiv()')) test(`${seite}: Aufnahme voll, Neustart der externen Erkennung über boardPruefen: gilt als Ziehen, danach zählt der nächste Wurf`, opt, async () => {
    const l = lade(lies(seite));
    let ws = l.start(); ws.onopen(); await l.tick(); await l.tick();
    l.state(ws, { numThrows: 0 }); l.state(ws, { numThrows: 3, throws: ['T20', 'S1', 'D5'] });
    vm.runInContext('wartenAufZiehen=true', l.ctx);
    ws.onclose(); l.scheitern(true);
    await l.vor(5000);
    assert.equal(vm.runInContext('boardDa', l.ctx), false, 'Board nicht erreichbar');
    l.scheitern(false); l.setze({ numThrows: 0 });
    await l.vor(5000);
    ws = l.sockets.at(-1); ws.onopen(); await l.tick(); await l.tick();
    assert.equal(l.log.filter((x) => x === 'gezogen').length, 1, 'einmal gezogen');
    l.state(ws, T20);
    assert.deepEqual(l.log.slice(3), ['gezogen', 'dart T20'], 'der nächste Wurf zählt');
  });

  test(`${seite}: Ruhe mit laufendem motion_state, HTTP down, kein 'state': kein Neuverbinden (Gegenprobe)`, opt, async () => {
    const l = lade(lies(seite));
    const ws = l.start(); ws.onopen(); await l.tick(); await l.tick();
    l.state(ws, { numThrows: 0 });
    l.scheitern(true);
    for (let i = 0; i < 300; i++) { l.msg(ws, i % 5 ? 'motion_state' : 'cam_stats'); await l.vor(100); }
    assert.equal(l.sockets.length, 1, 'keine neue Verbindung in 30 s Ruhe');
    assert.ok(!ws.zu);
    assert.ok(!l.anzeige.includes('VERBINDET NEU ...'));
    l.state(ws, T20);
    assert.deepEqual(l.log, ['dart T20'], 'ein Wurf nach der Ruhe zählt');
  });
}
