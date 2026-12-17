// H5: „Manual reset“ der externen Erkennung (Zurücksetzen von Hand) nach 1-2 Darts ist kein Ziehen:
// Die Aufnahme bleibt offen, nichts wird als MISS aufgefüllt, es gibt keinen Spielerwechsel, derselbe Spieler wirft weiter.
// Ausnahme: Ein externer Watchdog löst bei etwa 13 s hängendem Takeout ebenfalls „Manual reset“ aus.
// Dann steht davor der Status „Takeout in progress“ (Pfeile sind gezogen): Das gilt wie bisher als Ziehen.
// Ereignisfolge eines Boards: 22:51:39 „Takeout in progress / Takeout started“ [M14,S16,S7]; 22:51:53 „Throw / Manual reset“ [].
// Geprüft wird der echte Seitencode jeder Seite mit externer Erkennung (tests/seite-lauf.mjs, Attrappen-DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { htmlDateien, lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = htmlDateien().filter((n) => lies(n).includes('function bmGezogen'));
const ZAEHLT_IN_SPIELERWERTEN = ['x01.html'];
const ZAEHLT_IN_BENUTZT = ['61.html', '121.html', 'random.html', 'leiter170.html'];
const MIT_ZAEHLER = [...ZAEHLT_IN_SPIELERWERTEN, ...ZAEHLT_IN_BENUTZT];

const ENDE = `\n;globalThis.__T={ get G(){return G}, bmZustand, bmUebernehmen, P, sitzung: typeof sitzung==='function'?sitzung:null, pStat: typeof pStat==='function'?pStat:null,
  get WUERFE(){return typeof WUERFE==='undefined'?null:WUERFE}, get TW(){return typeof TW==='undefined'?null:TW}, get kamWuerfe(){return kamWuerfe}, set boardDa(v){boardDa=v} };`;
const wurf = (name, number) => ({ segment: { name, number, bed: 'SingleOuter', multiplier: 1 }, coords: { x: 0.3, y: 0.2 } });
const S20 = wurf('S20', 20), S5 = wurf('S5', 5), S1 = wurf('S1', 1);
const zustand = (t, status = 'Throw', event = 'Throw detected') => ({ running: true, status, event, numThrows: t.length, throws: t });

function start(datei) {
  const speicher = datei === 'random.html' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {};
  const s = ladeSeite({ datei, pfad: '/' + datei.replace('.html', ''), ende: ENDE, elemente: { stat: element({ hidden: true }) }, speicher });
  const T = s.T;
  T.boardDa = true;
  T.bmUebernehmen(zustand([], 'Throw', 'Takeout finished'));
  s.elemente.sLos.onclick();
  const wuerfe = () => (T.sitzung ? T.sitzung().wuerfe : (T.WUERFE || T.TW));
  const misses = () => wuerfe().filter((w) => w.n === 0 && w.m === 0).length;
  const gezaehlt = () => (ZAEHLT_IN_SPIELERWERTEN.includes(datei) ? T.pStat(T.P()).darts : ZAEHLT_IN_BENUTZT.includes(datei) ? T.G.benutzt : wuerfe().length);
  const wirf = (...t) => { for (let i = 1; i <= t.length; i++) T.bmZustand(zustand(t.slice(0, i))); };
  return { T, misses, gezaehlt, wirf, wuerfe,
    reset: () => T.bmZustand(zustand([], 'Throw', 'Manual reset')),
    takeout: (t) => T.bmZustand(zustand(t, 'Takeout in progress', 'Takeout started')),
    gezogen: () => T.bmZustand(zustand([], 'Throw', 'Takeout finished')) };
}

for (const datei of SEITEN) {
  for (const darts of [[S20], [S20, S5]]) {
    test(`${datei}: Reset nach ${darts.length} Dart(s): Aufnahme bleibt offen, keine MISS, der nächste Wurf zählt genau einmal dazu`, opt, () => {
      const b = start(datei);
      b.wirf(...darts);
      const aufnahme = b.T.G.aufnahme, spieler = b.T.P();
      assert.equal(aufnahme.length, darts.length, 'Vorbedingung: Würfe gezählt');
      const vorher = [b.misses(), b.gezaehlt(), b.wuerfe().length];
      b.reset();
      assert.equal(b.T.G.aufnahme, aufnahme, 'dieselbe Aufnahme läuft weiter');
      assert.equal(aufnahme.length, darts.length, 'nichts aufgefüllt');
      assert.equal(b.T.P(), spieler, 'kein Spielerwechsel');
      assert.deepEqual([b.misses(), b.gezaehlt(), b.wuerfe().length], vorher, 'nichts verbucht');
      assert.equal(b.T.kamWuerfe, 0, 'Zähler folgt dem Board');
      b.reset();
      assert.equal(b.T.G.aufnahme, aufnahme, 'zweite Meldung ändert nichts');
      assert.deepEqual([b.misses(), b.gezaehlt()], [vorher[0], vorher[1]]);
      b.wirf(S1);
      assert.equal(b.T.G.aufnahme, aufnahme, 'derselbe Spieler wirft weiter');
      assert.equal(aufnahme.length, darts.length + 1, 'Wurf nach dem Reset zählt genau einmal');
      assert.equal(b.wuerfe().length, vorher[2] + 1);
    });
  }

  test(`${datei}: Gegenprobe: Reset nach hängendem Takeout (Wächter, Status davor Takeout) gilt als Ziehen: Aufnahme endet, fehlender Dart als MISS`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5);
    const aufnahme = b.T.G.aufnahme;
    b.takeout([S20, S5]); b.takeout([S20, S5]); b.reset();
    assert.notEqual(b.T.G.aufnahme, aufnahme, 'Aufnahme beendet');
    if (MIT_ZAEHLER.includes(datei)) assert.equal(b.gezaehlt(), 3, 'drei Darts zählen, der fehlende als MISS');
    else assert.equal(b.misses(), 1, 'genau ein MISS');
    const neu = b.T.G.aufnahme;
    b.reset();
    assert.equal(b.T.G.aufnahme, neu, 'ein weiterer Reset ohne Darts ändert nichts');
  });

  test(`${datei}: Gegenprobe: normales Ziehen nach 2 Darts beendet die Aufnahme genau einmal (mit und ohne Würfe bei „Takeout started“)`, opt, () => {
    for (const rest of [[S20, S5], []]) {
      const b = start(datei);
      b.wirf(S20, S5);
      const aufnahme = b.T.G.aufnahme;
      b.takeout(rest); b.gezogen();
      assert.notEqual(b.T.G.aufnahme, aufnahme, 'Aufnahme beendet');
      if (MIT_ZAEHLER.includes(datei)) assert.equal(b.gezaehlt(), 3); else assert.equal(b.misses(), 1);
    }
  });

  test(`${datei}: Gegenprobe: Reset nach 3 Darts beendet die volle Aufnahme wie bisher`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5, S1);
    const aufnahme = b.T.G.aufnahme;
    b.reset();
    assert.notEqual(b.T.G.aufnahme, aufnahme);
    assert.equal(b.misses(), 0, 'nichts aufgefüllt');
  });

  test(`${datei}: nach dem Reset vollständig geworfen und gezogen: genau 3 Darts in der Aufnahme`, opt, () => {
    const b = start(datei);
    b.wirf(S20, S5); b.reset(); b.wirf(S1);
    const aufnahme = b.T.G.aufnahme;
    assert.equal(aufnahme.length, 3);
    b.takeout([S1]); b.gezogen();
    assert.notEqual(b.T.G.aufnahme, aufnahme, 'Aufnahme beendet');
    assert.equal(b.misses(), 0, 'kein MISS');
  });
}
