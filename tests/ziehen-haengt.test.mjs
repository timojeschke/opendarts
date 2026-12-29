// Two ways a game can hang at the board.
// 1) Pull hangs: If the board reports "Takeout in progress" for longer than BM_TAKEOUT_HAENGT_MS (5 s) while the page waits for the pull,
//    the page continues itself (as bmGezogen), resets the recognition via POST /api/reset and does not count the late "Takeout finished" again.
// 2) Hand in the picture: "Takeout" with 0 throws while a dart is expected shows KURZ WARTEN at the top instead of the raw states.
// The real page code of each page with external recognition is tested (tests/seite-lauf.mjs, dummy DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { htmlDateien, lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = htmlDateien().filter((n) => lies(n).includes('function bmGezogen'));
const ZAEHLT_IN_SPIELERWERTEN = ['x01.html'];
const ZAEHLT_IN_BENUTZT = ['61.html', '121.html', 'random.html', 'leiter170.html'];

const ENDE = `\n;globalThis.__T={ get G(){return G}, bmZustand, bmUebernehmen, P, sitzung: typeof sitzung==='function'?sitzung:null, pStat: typeof pStat==='function'?pStat:null,
  get WUERFE(){return typeof WUERFE==='undefined'?null:WUERFE}, get TW(){return typeof TW==='undefined'?null:TW}, get kamWuerfe(){return kamWuerfe}, set boardDa(v){boardDa=v} };`;
const wurf = (name, number) => ({ segment: { name, number, bed: 'SingleOuter', multiplier: 1 }, coords: { x: 0.3, y: 0.2 } });
const S20 = wurf('S20', 20), S5 = wurf('S5', 5), S1 = wurf('S1', 1);
const zustand = (t, status = 'Throw', event = 'Throw detected') => ({ running: true, status, event, numThrows: t.length, throws: t });

function start(datei) {
  const speicher = datei === 'random.html' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {};
  const aufrufe = [];
  const fetch = async (url, o = {}) => { aufrufe.push(`${o.method || 'GET'} ${url}`); return { ok: true, status: 200, json: async () => ({}), headers: { get: () => '' } }; };
  const s = ladeSeite({ datei, pfad: '/' + datei.replace('.html', ''), ende: ENDE, elemente: { stat: element({ hidden: true }) }, speicher, fenster: { fetch } });
  const T = s.T;
  T.boardDa = true;
  T.bmUebernehmen(zustand([], 'Throw', 'Takeout finished'));
  s.elemente.sLos.onclick();
  const wuerfe = () => (T.sitzung ? T.sitzung().wuerfe : (T.WUERFE || T.TW));
  const misses = () => wuerfe().filter((w) => w.n === 0 && w.m === 0).length;
  const gezaehlt = () => (ZAEHLT_IN_SPIELERWERTEN.includes(datei) ? T.pStat(T.P()).darts : ZAEHLT_IN_BENUTZT.includes(datei) ? T.G.benutzt : wuerfe().length);
  const wirf = (...t) => { for (let i = 1; i <= t.length; i++) T.bmZustand(zustand(t.slice(0, i))); };
  const haengt = () => s.timer.filter((t) => t.f.name === 'bmTakeoutHaengt');
  return { T, misses, gezaehlt, wirf, wuerfe, aufrufe, haengt, status: () => s.eigenschaften.kamTxt.textContent,
    takeout: (t, status = 'Takeout in progress') => T.bmZustand(zustand(t, status, 'Takeout started')),
    gezogen: () => T.bmZustand(zustand([], 'Throw', 'Takeout finished')),
    reset: () => T.bmZustand(zustand([], 'Throw', 'Manual reset')) };
}

for (const datei of SEITEN) {
  test(`${datei}: Takeout in progress hängt, Seite wartet aufs Ziehen: nach BM_TAKEOUT_HAENGT_MS geht es selbst weiter, Reset an die Erkennung, spätes „finished“ zählt nicht doppelt`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5, S1);
    const aufnahme = b.T.G.aufnahme;
    b.takeout([S20, S5, S1]); b.takeout([S20, S5, S1]);
    assert.equal(b.haengt().length, 1, 'genau ein Zeitgeber, auch bei wiederholter Meldung');
    assert.equal(b.haengt()[0].ms, 5000);
    assert.equal(b.T.G.aufnahme, aufnahme, 'vor Ablauf der Zeit bleibt alles stehen');
    b.haengt()[0].f();
    assert.notEqual(b.T.G.aufnahme, aufnahme, 'Aufnahme beendet wie nach einem Ziehen');
    if ([...ZAEHLT_IN_SPIELERWERTEN, ...ZAEHLT_IN_BENUTZT].includes(datei)) assert.equal(b.gezaehlt(), 3, 'drei Darts zählen');
    else assert.equal(b.misses(), 0, 'complete visit: nothing filled with MISS');
    assert.ok(b.aufrufe.includes('POST http://localhost:3180/api/reset') || b.aufrufe.some((a) => /^POST .*\/api\/reset$/.test(a)), 'Reset gesendet: ' + b.aufrufe);
    const neu = b.T.G.aufnahme, anzahl = b.gezaehlt(), len = b.wuerfe().length;
    b.takeout([S20, S5, S1]);   // Board still reports the old pull: no phantom throws
    assert.equal(b.wuerfe().length, len, 'alte Würfe zählen nicht als neu');
    b.gezogen();            // late real "finished"
    assert.equal(b.T.G.aufnahme, neu, 'kein doppeltes Weiterschalten');
    assert.equal(b.gezaehlt(), anzahl);
    b.wirf(S1);
    assert.equal(b.T.G.aufnahme.length, 1, 'der nächste Wurf zählt genau einmal');
  });

  test(`${datei}: nach dem Eigenweiterschalten meldet das Board Reset und 0 Würfe: nichts doppelt, nächster Wurf zählt`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5, S1); b.takeout([S20, S5, S1]); b.haengt()[0].f();
    const neu = b.T.G.aufnahme, anzahl = b.gezaehlt();
    b.reset();
    assert.equal(b.T.G.aufnahme, neu); assert.equal(b.gezaehlt(), anzahl);
    b.wirf(S1);
    assert.equal(b.T.G.aufnahme.length, 1);
  });

  test(`${datei}: endet das Takeout vor Ablauf (echtes finished), tut der Zeitgeber nichts`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5); b.takeout([S20, S5]); b.gezogen();
    const neu = b.T.G.aufnahme, anzahl = b.gezaehlt();
    b.haengt().forEach((t) => t.f());
    assert.equal(b.T.G.aufnahme, neu); assert.equal(b.gezaehlt(), anzahl);
    assert.deepEqual(b.aufrufe.filter((a) => /reset/.test(a)), [], 'kein Reset');
  });

  test(`${datei}: reiner Status „Takeout“ (Pfeile stecken) startet keinen Zeitgeber: der Spieler darf lange ziehen`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5, S1);
    b.T.bmZustand(zustand([S20, S5, S1], 'Takeout', 'Takeout started'));
    assert.equal(b.haengt().length, 0);
  });

  test(`${datei}: Hand im Bild (Takeout mit 0 Würfen, Dart erwartet) zeigt KURZ WARTEN; mit Pfeilen PFEILE ZIEHEN; danach BEREIT`, opt, () => {
    const b = start(datei);
    b.takeout([]);
    assert.equal(b.status(), 'KURZ WARTEN');
    b.gezogen();
    assert.equal(b.status(), 'BEREIT');
    b.wirf(S20, S5);
    b.takeout([S20, S5]);
    assert.equal(b.status(), 'PFEILE ZIEHEN');
    b.gezogen();
    assert.equal(b.status(), 'BEREIT');
  });

  test(`${datei}: KURZ WARTEN und Eigenweiterschalten schließen sich aus (Hand ohne Würfe löst nie ein Ziehen aus)`, opt, () => {
    const b = start(datei);
    b.takeout([]);
    const aufnahme = b.T.G.aufnahme;
    b.haengt().forEach((t) => t.f());
    assert.equal(b.T.G.aufnahme, aufnahme);
    assert.deepEqual(b.aufrufe.filter((a) => /reset/.test(a)), []);
  });
}
