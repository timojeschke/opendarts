// "Manual reset" of the external recognition (reset by hand) after 1-2 darts is not a pull:
// The turn stays open, nothing is filled up as MISS, there is no player change, the same player keeps throwing.
// Exception: An external watchdog also triggers "Manual reset" when a takeout hangs for about 13 s.
// Then the status "Takeout in progress" precedes it (darts are pulled): that counts as a pull as before.
// Example event sequence: first „Takeout in progress / Takeout started“ [M14,S16,S7]; 14 s later „Throw / Manual reset“ [].
// The real page code of each page with external recognition is tested (tests/seite-lauf.mjs, dummy DOM).
import test from 'node:test';
import vm from 'node:vm';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { htmlDateien, lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = htmlDateien().filter((n) => lies(n).includes('function bmGezogen'));
const ZAEHLT_IN_SPIELERWERTEN = ['x01.html'];
const ZAEHLT_IN_BENUTZT = ['61.html', '121.html', 'random.html', 'leiter170.html'];
const MIT_ZAEHLER = [...ZAEHLT_IN_SPIELERWERTEN, ...ZAEHLT_IN_BENUTZT];

const ENDE = `\n;globalThis.__T={ get G(){return G}, bmZustand, bmUebernehmen, P, sitzung: typeof sitzung==='function'?sitzung:null, pStat: typeof pStat==='function'?pStat:null,
  dart: (f) => dart(f), korrigieren: (i, f) => korrigieren(i, f), set bmBasis(v){bmBasis=v},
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
  const timerLaufen = (ms) => s.timer.filter((t) => t.ms === ms && !t.aus).forEach((t) => { t.aus = true; t.f(); });
  return { T, misses, gezaehlt, wirf, wuerfe, klick: s.klick, timerLaufen,
    neuesSpiel: () => s.elemente.sLos.onclick(), statistik: (offen) => { s.elemente.stat.hidden = !offen; },
    vonHand: () => T.dart({ n: 1, m: 1 }),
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

// Bounce-out: two darts counted, the third bounces off. The player waits, the own service reports "Manual reset" and only then are the darts pulled.
// Here the page runs with assets/erkennung.js and every message goes the real way through the connection, so the page knows who sent it.
const tick = () => new Promise((r) => setImmediate(r));
const ERK_STORE = 'tjdarts.erkennung';

async function verbunden(datei, quelle) {
  const sockets = [], abfragen = [];
  let jetzt = 1000, antwort = null, halten = null;
  const speicher = { [ERK_STORE]: JSON.stringify({ modus: quelle }), ...(datei === 'random.html' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {}) };
  const s = ladeSeite({ datei, pfad: '/' + datei.replace('.html', ''), ende: ENDE, elemente: { stat: element({ hidden: true }) }, speicher,
    vorher: (f) => vm.runInContext(lies('assets/erkennung.js'), f, { filename: 'assets/erkennung.js' }),
    fenster: { setInterval: () => 1, Date: class extends Date { static now() { return jetzt; } }, WebSocket: class { constructor() { sockets.push(this); } close() {} },
      fetch: async (url) => {
        if (!url.endsWith('/api/state') || !antwort) return { ok: false, status: 404, json: async () => ({}), headers: { get: () => '' } };
        const z = antwort; abfragen.push(url); if (halten) await halten;
        return { ok: true, json: async () => z };
      } } });
  const T = s.T, ERK = s.fenster.ERK;
  await tick();
  T.boardDa = true;
  T.bmUebernehmen(zustand([], 'Throw', 'Takeout finished'));
  s.elemente.sLos.onclick();
  s.fenster.kameraStart();
  const socket = () => sockets.at(-1);
  const ueber = (ws) => (z) => ws.onmessage({ data: JSON.stringify({ type: 'state', data: z }) });
  const sende = (z) => ueber(socket())(z);
  const wuerfe = () => (T.sitzung ? T.sitzung().wuerfe : (T.WUERFE || T.TW));
  const misses = () => wuerfe().filter((w) => w.n === 0 && w.m === 0).length;
  const gezaehlt = () => (ZAEHLT_IN_SPIELERWERTEN.includes(datei) ? T.pStat(T.P()).darts : ZAEHLT_IN_BENUTZT.includes(datei) ? T.G.benutzt : wuerfe().length);
  const timerLaufen = (ms) => s.timer.filter((t) => t.ms === ms && !t.aus).forEach((t) => { t.aus = true; t.f(); });
  return { datei, T, ERK, socket, ueber, sende, abfragen, misses, gezaehlt, wuerfe, klick: s.klick, timerLaufen,
    wirf: (...t) => { for (let i = 1; i <= t.length; i++) sende(zustand(t.slice(0, i))); },
    neuesSpiel: () => s.elemente.sLos.onclick(), statistik: (offen) => { s.elemente.stat.hidden = !offen; },
    vonHand: () => T.dart({ n: 1, m: 1 }),
    reset: () => sende(RESET), takeout: (t) => sende(zustand(t, 'Takeout in progress', 'Takeout started')), gezogen: () => sende(GEZOGEN),
    // The setting changes and the page switches for real (only possible while the connection counts as lost)
    async wechsle(modus) { T.boardDa = false; ERK.setze({ modus }); await tick(); jetzt += 120000; await ERK.waehle(true); T.boardDa = true; assert.equal(ERK.aktiv(), modus, 'precondition: source switched'); },
    // The source changes while the old connection is still there
    stillWechseln(modus) { s.fenster.localStorage.setItem(ERK_STORE, JSON.stringify({ modus })); ERK.neuLaden(); },
    // Answer of GET /api/state, sent by the given way; freigeben() delivers it
    async perAbfrage(z, vorAntwort = () => {}) { antwort = z; let frei; halten = new Promise((r) => { frei = r; }); jetzt += 60000; s.fenster.bmAbfrage(); s.fenster.bmAbfrage(); vorAntwort();   // the first tick after the jump reconnects, the second one queries
      frei(); await tick(); await tick(); antwort = null; },
    async perOeffnen(z) { antwort = z; halten = null; socket().onopen(); await tick(); await tick(); antwort = null; } };
}
const RESET = zustand([], 'Throw', 'Manual reset'), GEZOGEN = zustand([], 'Throw', 'Takeout finished');
const stand = (b) => ({ aufnahme: b.T.G.aufnahme, darts: b.T.G.aufnahme.length, spieler: b.T.P(), wuerfe: b.wuerfe().length });
const gleich = (b, vorher, text) => { const jetzt = stand(b); assert.equal(jetzt.aufnahme, vorher.aufnahme, text); assert.deepEqual([jetzt.darts, jetzt.wuerfe], [vorher.darts, vorher.wuerfe], text); assert.equal(jetzt.spieler, vorher.spieler, text); };
const endetMitZiehen = (b, darts) => {
  if (MIT_ZAEHLER.includes(b.datei)) assert.equal(b.gezaehlt(), 3, 'three darts count, the missing ones as MISS');
  else assert.equal(b.misses(), 3 - darts, 'missing darts as MISS');
};
const beendet = (b, aufnahme, darts) => { assert.notEqual(b.T.G.aufnahme, aufnahme, 'visit ended'); endetMitZiehen(b, darts); };

for (const datei of SEITEN) {
  const eigen = () => verbunden(datei, 'opendarts');

  test(`${datei}: external detection, bounce-out, phantom takeout and pull without darts leave the visit open`, opt, async () => {
    const folgen = {
      'reset, pull': (b) => { b.reset(); b.gezogen(); },
      'reset, phantom, watchdog reset': (b) => { b.reset(); b.takeout([]); b.reset(); },
      'reset, phantom, pull': (b) => { b.reset(); b.takeout([]); b.gezogen(); },
    };
    for (const [name, folge] of Object.entries(folgen)) {
      for (const mitErk of [true, false]) {
        // no await for the page without erkennung.js: its own board check must not run in between
        const b = mitErk ? await verbunden(datei, 'bm') : Object.assign(start(datei), { datei });
        b.wirf(S20, S5);
        const vorher = stand(b);
        folge(b);
        gleich(b, vorher, `${name}${mitErk ? '' : ' without erkennung.js'}`);
      }
    }
  });

  for (const darts of [[S20], [S20, S5]]) {
    test(`${datei}: bounce-out after ${darts.length} dart(s) with the own service: the pull ends the visit, the next dart starts a new one`, opt, async () => {
      for (const vorZiehen of [false, true]) {
        const b = await eigen();
        b.wirf(...darts);
        const aufnahme = b.T.G.aufnahme;
        b.reset();
        if (vorZiehen) b.takeout([]);
        assert.equal(b.T.G.aufnahme, aufnahme, 'open until the pull');
        b.gezogen();
        beendet(b, aufnahme, darts.length);
        b.wirf(S1);
        assert.equal(b.T.G.aufnahme.length, 1, 'first dart of the new visit');
      }
    });
  }

  test(`${datei}: a phantom takeout and a second reset do not end the visit, only "Takeout finished" does`, opt, async () => {
    const b = await eigen();
    b.wirf(S20, S5);
    const aufnahme = b.T.G.aufnahme, vorher = stand(b);
    b.reset(); b.takeout([]); b.takeout([]); b.reset();
    gleich(b, vorher, 'the third dart is still in the hand');
    b.gezogen();
    beendet(b, aufnahme, 2);
  });

  test(`${datei}: several resets and several "Takeout finished" end the visit exactly once`, opt, async () => {
    const b = await eigen();
    b.wirf(S20, S5);
    b.reset(); b.reset(); b.gezogen();
    endetMitZiehen(b, 2);
    const vorher = stand(b);
    b.gezogen(); b.reset(); b.gezogen();
    gleich(b, vorher, 'further messages change nothing');
  });

  test(`${datei}: a pull ignored while the statistics are open is not replayed by a later "Takeout finished"`, opt, async () => {
    const b = await eigen();
    b.wirf(S20, S5); b.reset();
    b.statistik(true); b.gezogen(); b.statistik(false);
    const vorher = stand(b);
    b.gezogen();
    gleich(b, vorher, 'the bounce-out was used up by the first pull');
  });

  test(`${datei}: a throw counted after the reset forgets the bounce-out`, opt, async () => {
    const b = await eigen();
    b.wirf(S20); b.reset(); b.wirf(S1);
    // The recognition restarts: 0 throws without "Takeout finished", ignored because the statistics are open
    b.statistik(true); b.sende(zustand([], 'Throw', 'Started')); b.statistik(false);
    const vorher = stand(b);
    b.gezogen();
    gleich(b, vorher, 'no late end of the visit');
  });

  test(`${datei}: the third dart is entered by hand after the reset: the pull ends the visit exactly once`, opt, async () => {
    const b = await eigen();
    b.wirf(S20, S5); b.reset();
    const aufnahme = b.T.G.aufnahme;
    b.vonHand();
    assert.equal(aufnahme.length, 3, 'precondition: full visit');
    b.gezogen();
    assert.notEqual(b.T.G.aufnahme, aufnahme, 'visit ended');
    assert.equal(b.misses(), 0, 'no MISS');
    const vorher = stand(b);
    b.gezogen(); b.timerLaufen(2500);
    gleich(b, vorher, 'only once');
  });

  test(`${datei}: the late "Takeout finished" after the page reset the recognition itself ends no second visit`, opt, async () => {
    const b = await eigen();
    b.wirf(S20, S5, S1);
    const aufnahme = b.T.G.aufnahme;
    b.takeout([S20, S5, S1]); b.timerLaufen(5000);
    assert.notEqual(b.T.G.aufnahme, aufnahme, 'the page carries on by itself');
    b.vonHand();
    const vorher = stand(b);
    b.reset(); b.gezogen(); b.gezogen();
    gleich(b, vorher, 'the next visit stays');
  });

  for (const [name, tun] of [['the visit is ended by hand', (b) => b.klick('btnNext')], ['a new game starts', (b) => b.neuesSpiel()]]) {
    test(`${datei}: after the reset ${name}: the late pull takes no visit from the next one`, opt, async () => {
      const b = await eigen();
      b.wirf(S20, S5); b.reset();
      const aufnahme = b.T.G.aufnahme;
      tun(b);
      assert.notEqual(b.T.G.aufnahme, aufnahme, 'precondition: new visit');
      b.vonHand();
      const vorher = stand(b);
      assert.equal(vorher.darts, 1, 'precondition: dart entered by hand');
      b.gezogen();
      gleich(b, vorher, 'the new visit stays');
    });
  }

  test(`${datei}: BACK after the reset, dart entered again by hand: the pull still ends the visit`, opt, async () => {
    const b = await eigen();
    b.wirf(S20, S5); b.reset();
    b.klick('btnUndo');
    assert.equal(b.T.G.aufnahme.length, 1, 'precondition: one dart taken back');
    b.vonHand();
    const aufnahme = b.T.G.aufnahme;
    b.gezogen(); b.timerLaufen(2500);
    assert.notEqual(b.T.G.aufnahme, aufnahme, 'visit ended');
  });

  test(`${datei}: a correction and its BACK after the reset keep the bounce-out`, opt, async () => {
    for (const zurueck of [false, true]) {
      const b = await eigen();
      b.wirf(S20, S5); b.reset();
      b.T.korrigieren(0, { n: 1, m: 1 });
      assert.equal(b.T.G.aufnahme[0].n, 1, 'precondition: corrected');
      if (zurueck) { b.klick('btnUndo'); assert.equal(b.T.G.aufnahme[0].n, 20, 'precondition: correction taken back'); }
      const aufnahme = b.T.G.aufnahme;
      b.gezogen(); b.timerLaufen(2500);
      assert.notEqual(b.T.G.aufnahme, aufnahme, 'visit ended');
    }
  });

  test(`${datei}: BACK over the start of the visit forgets the bounce-out`, opt, async () => {
    for (const ende of [(b) => b.klick('btnNext'), (b) => { b.gezogen(); b.timerLaufen(2500); }]) {
      const b = await eigen();
      b.wirf(S20, S5); b.reset();
      ende(b);
      b.klick('btnUndo');
      const vorher = stand(b);
      b.gezogen(); b.timerLaufen(2500);
      gleich(b, vorher, 'the reopened visit stays');
    }
  });

  test(`${datei}: BACK in the next visit does not hand the old bounce-out to it`, opt, async () => {
    const b = await eigen();
    b.wirf(S20, S5); b.reset();
    b.klick('btnNext');
    b.vonHand(); b.vonHand();
    b.klick('btnUndo');
    const vorher = stand(b);
    assert.equal(vorher.darts, 1, 'precondition: one dart left in the new visit');
    b.gezogen();
    gleich(b, vorher, 'the new visit stays');
  });

  test(`${datei}: BACK that empties the visit forgets the bounce-out`, opt, async () => {
    const b = await eigen();
    b.wirf(S20); b.reset();
    b.klick('btnUndo');
    assert.equal(b.T.G.aufnahme.length, 0, 'precondition: visit empty');
    b.vonHand();
    const vorher = stand(b);
    b.gezogen();
    gleich(b, vorher, 'nothing to end');
  });

  test(`${datei}: reset and pull in a visit without darts change nothing`, opt, async () => {
    const b = await eigen();
    const vorher = stand(b);
    b.reset(); b.gezogen();
    gleich(b, vorher, 'nothing to end');
  });

  test(`${datei}: connection lost between reset and pull: the first state after it still ends the visit once`, opt, async () => {
    const b = await eigen();
    b.wirf(S20, S5);
    const aufnahme = b.T.G.aufnahme;
    b.reset();
    b.T.bmBasis = false;
    b.gezogen();
    assert.notEqual(b.T.G.aufnahme, aufnahme, 'visit ended');
    const vorher = stand(b);
    b.T.bmBasis = false;
    b.gezogen();
    gleich(b, vorher, 'only once');
  });

  test(`${datei}: a change of the source between reset and pull ends nothing`, opt, async () => {
    for (const wege of [['bm'], ['bm', 'opendarts']]) {
      const b = await eigen();
      b.wirf(S20, S5); b.reset();
      const vorher = stand(b);
      for (const modus of wege) await b.wechsle(modus);
      b.gezogen(); b.gezogen();
      gleich(b, vorher, wege.join(' then '));
    }
    const b = await verbunden(datei, 'bm');
    b.wirf(S20, S5); b.reset();
    const vorher = stand(b);
    await b.wechsle('opendarts');
    b.gezogen(); b.gezogen();
    gleich(b, vorher, 'reset of the external detection, pull of the own service');
  });

  test(`${datei}: who sent a message counts, not the setting at the time it arrives`, opt, async () => {
    // The own connection still delivers although the setting already names the external detection, and the other way round
    for (const [von, nach] of [['opendarts', 'bm'], ['bm', 'opendarts']]) {
      const b = await verbunden(datei, von);
      b.wirf(S20, S5);
      const aufnahme = b.T.G.aufnahme, vorher = stand(b);
      b.stillWechseln(nach);
      b.reset(); b.gezogen();
      if (von === 'opendarts') beendet(b, aufnahme, 2);
      else gleich(b, vorher, 'the messages come from the external detection');
    }
  });

  test(`${datei}: a late message of a replaced connection does not count for the new source`, opt, async () => {
    for (const [von, nach] of [['opendarts', 'bm'], ['bm', 'opendarts']]) {
      const b = await verbunden(datei, von);
      b.wirf(S20, S5);
      const vorher = stand(b), alt = b.socket();
      await b.wechsle(nach);
      assert.notEqual(b.socket(), alt, 'precondition: new connection');
      b.T.boardDa = true;
      b.sende(zustand([S20, S5])); b.ueber(alt)(RESET);
      b.gezogen();
      // With the external detection as new source the pull is a plain one without a counted throw, the other way round the reset came from outside
      gleich(b, vorher, `${von} replaced by ${nach}`);
    }
  });

  for (const [weg, senden] of [['the query over HTTP', (b, z) => b.perAbfrage(z)], ['the query after opening', (b, z) => b.perOeffnen(z)]]) {
    test(`${datei}: reset and pull delivered by ${weg} of the own service end the visit`, opt, async () => {
      const b = await eigen();
      // The throws come without a sender, so only the way under test can name the own service
      for (const t of [[S20], [S20, S5]]) b.T.bmZustand(zustand(t));
      const aufnahme = b.T.G.aufnahme;
      await senden(b, RESET); await senden(b, GEZOGEN);
      assert.equal(b.abfragen.length, 2, 'precondition: both queried');
      beendet(b, aufnahme, 2);
    });
  }

  test(`${datei}: a query sent to the own service counts as own although the source changes before the answer`, opt, async () => {
    const b = await eigen();
    for (const t of [[S20], [S20, S5]]) b.T.bmZustand(zustand(t));
    const aufnahme = b.T.G.aufnahme;
    await b.perAbfrage(RESET, () => b.stillWechseln('bm'));
    b.stillWechseln('opendarts');
    await b.perAbfrage(GEZOGEN, () => b.stillWechseln('bm'));
    beendet(b, aufnahme, 2);
  });
}
