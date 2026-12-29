// Two regressions with automatic detection:
// A) A visit with fewer than 3 darts must not end by itself on a takeout that is not real: the page's own "takeout hangs" timer
//    and a "Takeout in progress/started" report with 0 throws (hand in view, phantom) only count for a complete visit.
//    A real takeout (status finished / board back to Throw with 0 throws, or the watchdog reset after a takeout) still ends it, filling MISS.
// B) Takeout while the correction is open: result first (score band, or the check/bust prompt), the page continues only after that,
//    the caller says the visit once.
// The real page code of every page with external detection is tested (tests/seite-lauf.mjs, dummy DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { htmlDateien, lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const SEITEN = htmlDateien().filter((n) => lies(n).includes('function bmGezogen'));
const MIT_KORREKTUR = SEITEN.filter((n) => n !== 'killer.html');
const MIT_CHECK = ['x01.html', '61.html', '121.html', 'leiter170.html', 'random.html'];
const ZAEHLT_IN_SPIELERWERTEN = ['x01.html'];
const ZAEHLT_IN_BENUTZT = ['61.html', '121.html', 'random.html', 'leiter170.html'];

const ENDE = `\n;globalThis.__T={ get G(){return G}, set G(v){G=v}, bmZustand, bmUebernehmen, dart, korrigieren, aufnahmeEnde: (f)=>aufnahmeEnde(f), zurueck: ()=>zurueck(), korrOk: typeof korrOk==='function'?korrOk:null, frageOk: typeof frageOk==='function'?frageOk:null, P, get korrOffen(){return korrOffen},
  get meldung(){return meldung}, set meldung(v){meldung=v}, get sage(){return sage}, set sage(v){sage=v},
  sitzung: typeof sitzung==='function'?sitzung:null, pStat: typeof pStat==='function'?pStat:null,
  get WUERFE(){return typeof WUERFE==='undefined'?null:WUERFE}, get TW(){return typeof TW==='undefined'?null:TW}, get kamWuerfe(){return kamWuerfe}, set boardDa(v){boardDa=v} };`;
const wurf = (name, number, multiplier = 1) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const S20 = wurf('S20', 20), S5 = wurf('S5', 5), S1 = wurf('S1', 1), D20 = { n: 20, m: 2 };   // D20: field for korrigieren()
const zustand = (t, status = 'Throw', event = 'Throw detected') => ({ running: true, status, event, numThrows: t.length, throws: t });

function start(datei) {
  const speicher = datei === 'random.html' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {};
  const aufrufe = [];
  const fetch = async (url, o = {}) => { aufrufe.push(`${o.method || 'GET'} ${url}`); return { ok: true, status: 200, json: async () => ({}), headers: { get: () => '' } }; };
  const gesagt = [];
  const s = ladeSeite({ datei, pfad: '/' + datei.replace('.html', ''), ende: ENDE, elemente: { stat: element({ hidden: true }) }, speicher, fenster: { fetch, CALLER: { sage: (t) => gesagt.push(t), einbauen() {} } } });
  const T = s.T;
  T.boardDa = true;
  T.bmUebernehmen(zustand([], 'Throw', 'Takeout finished'));
  s.elemente.sLos.onclick();
  const arten = [];
  const alt = T.meldung; T.meldung = (art, ...r) => { arten.push(art); return alt(art, ...r); };
  const wuerfe = () => (T.sitzung ? T.sitzung().wuerfe : (T.WUERFE || T.TW));
  const gezaehlt = () => (ZAEHLT_IN_SPIELERWERTEN.includes(datei) ? T.pStat(T.P()).darts : ZAEHLT_IN_BENUTZT.includes(datei) ? T.G.benutzt : wuerfe().length);
  const wirf = (...t) => { for (let i = 1; i <= t.length; i++) T.bmZustand(zustand(t.slice(0, i))); };
  const timerNamens = (n) => s.timer.filter((t) => t.f.name === n);
  return { s, T, aufrufe, arten, gesagt, gezaehlt, wirf, timerNamens, haengt: () => timerNamens('bmTakeoutHaengt'), weiter: () => timerNamens('korrBandWeiter').filter((t) => !t.aus),
    takeout: (t, status = 'Takeout in progress') => T.bmZustand(zustand(t, status, 'Takeout started')),
    gezogen: () => T.bmZustand(zustand([], 'Throw', 'Takeout finished')) };
}

for (const datei of SEITEN) {
  test(`${datei}: A) hängendes „Takeout in progress“ bei 2 Darts beendet die Aufnahme nicht (Hand im Bild), Reset geht nicht an die Erkennung`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5);
    const aufnahme = b.T.G.aufnahme, anzahl = b.gezaehlt();
    b.takeout([S20, S5]);
    b.haengt().forEach((t) => t.f());
    assert.equal(b.T.G.aufnahme, aufnahme, 'Aufnahme bleibt offen');
    assert.equal(b.gezaehlt(), anzahl, 'nichts mit MISS aufgefüllt');
    assert.deepEqual(b.aufrufe.filter((a) => /reset/.test(a)), [], 'kein Reset');
    b.T.bmZustand(zustand([S20, S5]));   // hand gone, board back to Throw with the same darts
    b.T.bmZustand(zustand([S20, S5, S1]));
    assert.equal(b.T.G.aufnahme.length, 3, 'der dritte Dart zählt in derselben Aufnahme');
  });

  test(`${datei}: A) „Takeout in progress“ mit 0 Würfen bei 2 Darts (Phantom) beendet die Aufnahme nicht; das echte „finished“ danach schon`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5);
    const aufnahme = b.T.G.aufnahme;
    b.takeout([]);
    assert.equal(b.T.G.aufnahme, aufnahme, 'Phantom-Takeout ohne Abschluss zählt nicht');
    assert.equal(b.T.kamWuerfe, 2, 'die Seite hält die zwei Darts weiter für gesteckt');
    b.gezogen();
    assert.notEqual(b.T.G.aufnahme, aufnahme, 'echtes Ziehen beendet die Aufnahme (fehlender Dart als MISS)');
  });

  test(`${datei}: A) vollständige Aufnahme (3 Darts): hängendes Takeout geht weiter wie bisher`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5, S1);
    const aufnahme = b.T.G.aufnahme;
    b.takeout([S20, S5, S1]);
    b.haengt().forEach((t) => t.f());
    assert.notEqual(b.T.G.aufnahme, aufnahme);
    assert.ok(b.aufrufe.some((a) => /^POST .*\/api\/reset$/.test(a)), 'Reset gesendet');
  });
}

for (const datei of MIT_KORREKTUR) {
  test(`${datei}: A) Reset des Board-Wächters nach hängendem Takeout bei 2 Darts beendet die Aufnahme (bleibt nicht hängen)`, opt, () => {
    const b = start(datei), { T } = b;
    b.wirf(S20, S5);
    const aufnahme = T.G.aufnahme, anzahl = b.gezaehlt();
    b.takeout([S20, S5]);
    T.bmZustand(zustand([], 'Throw', 'Manual reset'));   // a watchdog resets the detection when a takeout hangs
    assert.ok(T.G.aufnahme !== aufnahme || b.gezaehlt() !== anzahl, 'die Aufnahme ist beendet (MISS aufgefüllt)');
  });

  test(`${datei}: B) Ziehen bei offener Korrektur: erst das Ergebnis (Band), dann weiter; der Caller sagt die Aufnahme einmal`, opt, () => {
    const b = start(datei), { T } = b;
    b.wirf(S20, S5, S1);
    T.korrigieren(0, { n: 1, m: 1 });
    assert.equal(T.korrOffen, true);
    const aufnahme = T.G.aufnahme; b.arten.length = 0; b.gesagt.length = 0;
    b.gezogen();
    assert.equal(T.korrOffen, false, 'Ziehen bestätigt die Korrektur');
    if (!b.arten.length) { assert.equal(b.weiter().length, 0, 'no result to show (doppelrunde, a correction without an event): no hold, it continues at once'); return }
    assert.equal(T.G.aufnahme, aufnahme, 'noch nicht weitergeschaltet, das Band steht');
    assert.equal(b.weiter().length, 1, 'ein Zeitgeber hält das Band');
    b.weiter()[0].f();
    assert.notEqual(T.G.aufnahme, aufnahme, 'danach geht es weiter');
    if (!MIT_CHECK.includes(datei)) return;   // the other pages announce through their own words (no score caller call to count)
    const ansagen = b.gesagt.filter((t) => /^(\d+|One hundred and eighty!)$/.test(String(t)));
    assert.equal(ansagen.length, 1, `Aufnahme einmal angesagt (${b.gesagt})`);
  });

  test(`${datei}: B) KORRIGIEREN während des Bands: der Zeitgeber wartet bis OK, dann geht es weiter`, opt, () => {
    const b = start(datei), { T } = b;
    b.wirf(S20, S5, S1);
    T.korrigieren(0, { n: 1, m: 1 });
    b.arten.length = 0;
    b.gezogen();
    if (!b.arten.length) return assert.ok(['doppelrunde.html'].includes(datei), 'no band to hold');
    T.korrigieren(1, { n: 5, m: 1 });   // KORRIGIEREN again, another field chosen (rebuilds the visit array)
    const aufnahme = T.G.aufnahme;
    assert.equal(T.korrOffen, true, 'Korrektur wieder offen');
    assert.equal(b.weiter().length, 1);
    const erster = b.weiter()[0]; erster.f();
    assert.equal(T.G.aufnahme, aufnahme, 'während der Korrektur geht es nicht weiter');
    const wartend = b.weiter().filter((t) => t !== erster);
    T.korrOk();
    const neu = b.weiter().filter((t) => t !== erster);
    assert.equal(neu.length, 1, 'genau ein Zeitgeber, nicht gestapelt');
    assert.ok(!wartend.includes(neu[0]), 'OK startet die volle Standzeit neu');
    neu[0].f();
    assert.notEqual(T.G.aufnahme, aufnahme, 'nach OK geht es weiter, der Takeout ist nicht verloren');
  });

  test(`${datei}: B) ZURÜCK verwirft den Zeitgeber, ein späteres OK startet ihn nicht neu`, opt, () => {
    const b = start(datei), { T } = b;
    b.wirf(S20, S5, S1);
    T.korrigieren(0, { n: 1, m: 1 });
    b.arten.length = 0;
    b.gezogen();
    if (!b.arten.length) return assert.ok(['doppelrunde.html'].includes(datei), 'no band to hold');
    T.korrigieren(1, { n: 5, m: 1 });
    T.zurueck();
    T.korrOk();
    assert.equal(b.weiter().length, 0);
  });

  test(`${datei}: B) Zeitgeber der alten Aufnahme beendet nie die nächste, auch wenn dort schon ein Band steht`, opt, () => {
    const b = start(datei), { T } = b;
    b.wirf(S20, S5, S1);
    T.korrigieren(0, { n: 1, m: 1 });
    b.gezogen();
    T.aufnahmeEnde(true);   // AUFNAHME FERTIG pressed during the band
    b.wirf(S1, S1, S1);
    const aufnahme = T.G.aufnahme, anzahl = b.gezaehlt();
    b.weiter().forEach((t) => t.f());
    assert.equal(T.G.aufnahme, aufnahme, 'die neue Aufnahme bleibt offen');
    assert.equal(b.gezaehlt(), anzahl);
  });

  test(`${datei}: B) wirft der Spieler während des Bands, gilt der Zeitgeber nicht mehr`, opt, () => {
    const b = start(datei), { T } = b;
    b.wirf(S20, S5, S1);
    T.korrigieren(0, { n: 1, m: 1 });
    b.gezogen();
    T.dart({ n: 5, m: 1 });   // next dart ends the visit and counts for the next one
    const aufnahme = T.G.aufnahme, anzahl = b.gezaehlt();
    b.weiter().forEach((t) => t.f());
    assert.equal(T.G.aufnahme, aufnahme, 'Zeitgeber tut nichts mehr');
    assert.equal(b.gezaehlt(), anzahl);
  });
}

for (const datei of MIT_CHECK) {
  test(`${datei}: B) Ziehen bei offener Korrektur, die zum Check führt: erst die Check-Abfrage, Leg erst danach, Game shot einmal`, opt, () => {
    const b = start(datei), { T } = b;
    const g = T.G; g.rest = g.startRest = 40;
    b.wirf(S1, S1, S1);
    T.korrigieren(0, D20);
    assert.equal(T.korrOffen, true);
    b.arten.length = 0; b.gesagt.length = 0;
    const aufnahme = T.G.aufnahme;
    b.gezogen();
    assert.ok(T.G.offen && T.G.offen.art === 'check', 'Check-Abfrage steht');
    assert.ok(b.arten.includes('ok'), 'Check-Band wird gezeigt');
    assert.equal(T.G.aufnahme, aufnahme, 'das Leg ist noch nicht ausgewertet');
    assert.equal(b.weiter().length, 1);
    b.weiter()[0].f();
    assert.notEqual(T.G.aufnahme, aufnahme, 'danach läuft das nächste Leg');
    assert.equal(b.gesagt.filter((t) => /game shot/i.test(String(t))).length, 1, `Game shot einmal (${b.gesagt})`);
  });

  test(`${datei}: B) OK während des Check-Bands: kein zweites Weiterschalten durch den Zeitgeber`, opt, () => {
    const b = start(datei), { T } = b;
    const g = T.G; g.rest = g.startRest = 40;
    b.wirf(S1, S1, S1);
    T.korrigieren(0, D20);
    b.gezogen();
    T.frageOk();
    const neu = T.G, anzahl = b.gezaehlt();
    b.weiter().forEach((t) => t.f());
    assert.equal(T.G, neu); assert.equal(b.gezaehlt(), anzahl);
  });
}
