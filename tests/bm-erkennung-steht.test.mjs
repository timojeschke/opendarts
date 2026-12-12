// H4: Steht die Erkennung (0-1 fps), antwortet /api/state normal weiter; die Seite darf dann nicht BEREIT zeigen.
// Die Seite fragt /api/state/stats alle 5 s ab und warnt („ERKENNUNG HÄNGT“), wenn die Bilder/s 8 s lang unter 5 liegen: spätestens 15 s nach dem Einbruch, also vor dem Eingriff eines externen Watchdogs (20 s).
// Echte Form: GET /api/state/stats -> {"resolution":{"width":320,"height":180},"fps":29}; gesund 29-30, nach dem Start auch 16.
// Geprüft werden kameraStart, bmAbfrage und bmZustand der Seite; WebSocket, fetch, Uhr und Intervalle sind Attrappen.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { htmlDateien, lies, inlineSkripte } from './hilfe.mjs';
import { SpracheDe } from './sprache-de.mjs';

const SEITEN = htmlDateien().filter((n) => lies(n).includes('function kameraStart'));
const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const WARNUNG = 'ERKENNUNG HÄNGT';

function teile(html) {
  const code = inlineSkripte(html).map((s) => s.code).join('\n');
  const kopf = code.match(/let kamWuerfe=0[^\n]*\n(?:\/\/[^\n]*\n)?const BM_[^\n]*\n/);
  const start = code.match(/function bmUebernehmen\(z\)\{[\s\S]*?quelle\.onclose=\(\)=>\{[^\n]*?\*\/ \}/);
  const zustand = code.match(/function bmAnzahl\(z\)\{[\s\S]*?BITTE TIPPEN'(?:\)|,\{[^\n]*?\}\)\)) \} \} \}/);
  assert.ok(kopf && start && zustand, 'kameraStart, Konstanten oder bmZustand nicht gefunden');
  return [kopf[0], start[0], zustand[0]].join('\n');
}

function lade(html) {
  const zeitgeber = [], intervalle = [], sockets = [], log = [], anzeige = [];
  let jetzt = 1000, fps = 29, zustand = { running: true, status: 'Throw', event: 'Takeout finished', numThrows: 0, throws: [] };
  const ctx = { istBelegt: false, Sprache: SpracheDe, log, adresse: () => 'board:3180', kameraAktiv: () => ctx.kameraAn, kameraAn: true, boardPruefen() {},
    kam: (led, text) => anzeige.push([led, text]), Date: { now: () => jetzt },
    WebSocket: class { constructor(u) { this.url = u; sockets.push(this); } close() {} },
    AbortController: class { signal = {}; abort() {} },
    setTimeout: (f, ms) => { const h = { f, at: jetzt + ms, weg: false }; zeitgeber.push(h); return h; }, clearTimeout: (h) => { if (h) h.weg = true; },
    setInterval: (f, ms) => { const h = { f, ms, next: jetzt + ms, weg: false }; intervalle.push(h); return h; }, clearInterval: (h) => { if (h) h.weg = true; },
    fetch: async (url) => {
      if (!url.endsWith('/api/state/stats')) return { ok: true, json: async () => structuredClone(zustand) };
      if (fps === 'fehler') throw new Error('nicht erreichbar');   // Netzwerkfehler bzw. Timeout
      if (fps === null) return { ok: false, status: 404, json: async () => ({}) };
      return { ok: true, json: async () => ({ resolution: { width: 320, height: 180 }, fps }) };
    } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(`var wartenAufZiehen=false, anwurfWartet=false, P=()=>({bot:false,fern:false}), WUERFE=[], S={offen:null}, spiel=()=>S, sitzung=()=>({wuerfe:WUERFE}),
    bmBelegt=()=>istBelegt, wurfSperre=()=>'', bmGezogen=()=>{ log.push('gezogen') }, feldAusBM=(t)=>t, dart=(f)=>{ log.push('dart '+f) }, E=()=>({kam:1}), $=()=>({});`, ctx);
  vm.runInContext(teile(html) + '\nboardDa=true;', ctx);
  const tick = () => new Promise((r) => setImmediate(r));
  const l = { log, anzeige, sockets, tick, setFps: (v) => { fps = v; }, belegen: (v) => { ctx.istBelegt = v; }, kamera: (v) => { ctx.kameraAn = v; ctx.kameraStart(); }, setze: (z) => { zustand = { ...zustand, ...z }; },
    letzte: () => anzeige.at(-1), gewarnt: () => anzeige.some(([, t]) => t === WARNUNG),
    async start() { ctx.kameraStart(); sockets.at(-1).onopen(); await tick(); await tick(); },
    ws: () => sockets.at(-1).onmessage({ data: JSON.stringify({ type: 'state', data: zustand }) }),
    async vor(ms, beiTakt = () => {}) { for (let t = 0; t < ms; t += 100) { jetzt += 100; if (t % 500 === 0) beiTakt();
      for (const z of zeitgeber) if (!z.weg && jetzt >= z.at) { z.weg = true; z.f(); }
      for (const i of intervalle) if (!i.weg && jetzt >= i.next) { i.next += i.ms; i.f(); } await tick(); await tick(); await tick(); } } };
  return l;
}

for (const seite of SEITEN) {
  for (const fps of [0, 1]) for (const mitWs of [false, true]) {
    test(`${seite}: ${fps} fps, ${mitWs ? "WebSocket liefert 'state'" : 'WebSocket still'}: Warnung vor dem PC-Wächter (20 s), danach wieder BEREIT`, opt, async () => {
      const l = lade(lies(seite));
      await l.start();
      const takt = mitWs ? l.ws : undefined;
      await l.vor(3000, takt);
      assert.deepEqual(l.letzte(), ['an', 'BEREIT'], 'gesund: BEREIT');
      l.setFps(fps);
      await l.vor(6000, takt);
      assert.ok(!l.gewarnt(), 'nach 6 s noch keine Warnung (kurze Einbrüche zählen nicht)');
      await l.vor(10000, takt);
      assert.deepEqual(l.letzte(), ['halb', WARNUNG], 'nach 16 s (vor dem PC-Wächter bei 20 s) nicht mehr BEREIT');
      l.anzeige.length = 0;
      await l.vor(3000, takt);
      assert.ok(!l.anzeige.some(([, t]) => t === 'BEREIT'), 'die Warnung flackert nicht');
      l.setFps(29);
      await l.vor(6000, takt);
      assert.deepEqual(l.letzte(), ['an', 'BEREIT'], 'erholt: wieder BEREIT');
      assert.equal(l.sockets.length, 1, 'kein Neu-Verbinden');
    });
  }

  test(`${seite}: Gegenprobe: kurze fps-Einbrüche (je 4 s) lösen keine Warnung aus`, opt, async () => {
    const l = lade(lies(seite));
    await l.start();
    for (let i = 0; i < 4; i++) { l.setFps(0); await l.vor(4000); l.setFps(29); await l.vor(2000); }
    assert.ok(!l.gewarnt());
    assert.deepEqual(l.letzte(), ['an', 'BEREIT']);
  });

  test(`${seite}: Gegenprobe: 16 fps nach dem Start und fehlende Statistik (404) lösen keine Warnung aus`, opt, async () => {
    for (const fps of [16, null]) {
      const l = lade(lies(seite));
      l.setFps(fps);
      await l.start(); await l.vor(30000);
      assert.ok(!l.gewarnt(), `fps ${fps}`);
    }
  });

  test(`${seite}: Gegenprobe: 0 fps bei belegter Seite (Kalibrierung, Dialog) löst keine Warnung aus; danach gilt die Frist neu`, opt, async () => {
    const l = lade(lies(seite));
    await l.start();
    l.setFps(0); l.belegen(true);
    await l.vor(20000);
    assert.ok(!l.gewarnt(), 'belegt: keine Warnung');
    l.belegen(false);
    await l.vor(6000);
    assert.ok(!l.gewarnt(), 'die Frist beginnt erst nach dem Belegen');
    await l.vor(10000);
    assert.ok(l.gewarnt(), 'danach warnt sie');
  });

  test(`${seite}: Netzwerkfehler und Timeout der Stats-Abfrage setzen die Frist nicht zurück: abwechselnd 0 fps und Fehler warnt trotzdem`, opt, async () => {
    const l = lade(lies(seite));
    await l.start();
    await l.vor(3000);
    for (let i = 0; i < 4; i++) { l.setFps(0); await l.vor(5000); l.setFps('fehler'); await l.vor(5000); }
    assert.ok(l.gewarnt(), 'Warnung trotz abwechselnder Fehler');
    l.setFps('fehler'); await l.vor(10000);
    assert.deepEqual(l.letzte(), ['halb', WARNUNG], 'Fehler allein hebt die Warnung nicht auf');
    l.setFps(null); await l.vor(6000);
    assert.deepEqual(l.letzte(), ['an', 'BEREIT'], 'eine Antwort ohne Zahl (404) setzt zurück');
  });

  test(`${seite}: Kamera aus und wieder an: kein altes ERKENNUNG HÄNGT, die Frist beginnt neu`, opt, async () => {
    const l = lade(lies(seite));
    await l.start();
    l.setFps(0);
    await l.vor(20000);
    assert.ok(l.gewarnt(), 'Vorbedingung: Warnung steht');
    l.kamera(false);
    l.kamera(true);
    l.sockets.at(-1).onopen(); await l.tick(); await l.tick();
    l.anzeige.length = 0;
    await l.vor(6000);
    assert.ok(!l.gewarnt(), 'nach dem Wiedereinschalten keine alte Warnung');
    await l.vor(12000);
    assert.ok(l.gewarnt(), 'bleibt fps tief, warnt sie nach neuer Frist wieder');
  });

  test(`${seite}: Gegenprobe: 0 fps während Takeout zeigt weiter PFEILE ZIEHEN`, opt, async () => {
    const l = lade(lies(seite));
    l.setze({ status: 'Takeout in progress', event: 'Takeout started' }); l.setFps(0);
    await l.start(); await l.vor(15000);
    assert.ok(!l.gewarnt());
    assert.equal(l.letzte()[1], 'PFEILE ZIEHEN');
  });
}
