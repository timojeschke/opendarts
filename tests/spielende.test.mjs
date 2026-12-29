// After the game end, in the statistics and in the start window nothing counts any more (before, a throw after the game end was still counted and called).
// x01: bmZustand called dart() for every camera throw. After "Spiel beenden" (statistics open) and after the match end, pulling the darts via bmGezogen still ended a turn:
// points booked, caller ("60"), training data upload, next player. leiter170 and random still accepted throws after the end (spielVorbei).
// The real page code of each of the 15 game pages is tested (tests/seite-lauf.mjs, dummy DOM): camera throw, board click, keys, MISS/NEXT/BACK and pulling
// do not change the state and trigger neither caller nor training data; kamWuerfe stays in sync so that old throws do not count twice in the next game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { htmlDateien, lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = htmlDateien().filter((n) => lies(n).includes('function bmGezogen'));
// Pages with a "game over" state: flag spielVorbei (attempt games with a round count) or sieger (competitive games); 61/121 end only via "Spiel beenden" (statistics)
const MIT_SIEGER = ['atc.html', 'baseball.html', 'cricket.html', 'killer.html', 'shanghai.html'];
const OHNE_ENDE = ['61.html', '121.html'];

const ENDE = `\n;globalThis.__T={ get G(){return G}, set G(v){G=v}, bmZustand, bmUebernehmen, dart, aufnahmeEnde, P,
  get stand(){ const w=typeof sitzung==='function'?sitzung().wuerfe.length:typeof WUERFE!=='undefined'?WUERFE.length:TW.length; return JSON.stringify({ w, dran:dranIdx, g:G }) },
  get kamWuerfe(){return kamWuerfe}, get boardDa(){return boardDa}, set boardDa(v){boardDa=v}, get wartenAufZiehen(){return typeof wartenAufZiehen==='undefined'?false:wartenAufZiehen},
  get hatEnde(){ return typeof spielVorbei!=='undefined'||typeof sieger!=='undefined' },
  set ende(v){ if(typeof spielVorbei!=='undefined') spielVorbei=v; else if(typeof sieger!=='undefined') sieger=v?{ name:'Sieger', key:'x' }:null } };`;
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const S20 = wurf('S20', 20, 1), S5 = wurf('S5', 5, 1), S1 = wurf('S1', 1, 1);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });

function start(datei) {
  const sagen = [], td = [];
  const elemente = { stat: element({ hidden: true }) };
  // random starts in AGAINST EACH OTHER (needs 2 participants): one player is tested, so set TOGETHER explicitly
  const speicher = datei === 'random.html' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {};
  const fenster = { CALLER: { sage: (t) => sagen.push(t), einbauen() {} }, TD: new Proxy({}, { get: (_, k) => (...a) => { td.push(String(k)); } }) };
  const s = ladeSeite({ datei, pfad: '/' + datei.replace('.html', ''), ende: ENDE, elemente, speicher, fenster });
  const T = s.T;
  T.boardDa = true;
  T.bmUebernehmen(zustand([]));
  s.elemente.sLos.onclick();
  sagen.length = 0; td.length = 0;
  return { s, T, sagen, td, stat: s.elemente.stat, setup: () => s.elemente.setup };
}

// All inputs that must not change anything in the locked state. The buttons MISS, NEXT and BACK are only usable after the game end:
// statistics and start window lie on top as a surface (there camera, board guard and keys are the inputs).
function eingaenge(h, kamera, mitKnoepfen = false) {
  const { s, T } = h;
  T.bmZustand(zustand(kamera));                       // Camera throw (new dart in the external recognition)
  T.dart({ n: 1, m: 1 });                             // Board click (the click calls dart)
  for (const k of ['m', 'M', 'Enter', ' ', 'Backspace']) s.taste(k);
  if (mitKnoepfen) for (const id of ['btnMiss', 'btnNext', 'btnUndo']) s.klick(id);
}

for (const datei of SEITEN) {
  const hatEnde = !OHNE_ENDE.includes(datei);

  if (hatEnde) {
    test(`${datei}: nach Spielende zählt nichts mehr (Kamerawurf, Brett, Tasten, MISS, WEITER, ZURÜCK, Ziehen), kein Caller, keine Trainingsdaten`, opt, () => {
      const h = start(datei), { T } = h;
      T.bmZustand(zustand([S20]));                    // a dart in the open turn
      assert.ok(T.hatEnde, 'Seite kennt ein Spielende-Flag');
      T.ende = true;
      const vorher = T.stand; h.sagen.length = 0; h.td.length = 0;
      eingaenge(h, [S20, S5], true);
      assert.equal(T.stand, vorher, 'Stand unverändert');
      assert.equal(T.kamWuerfe, 2, 'kamWuerfe bleibt synchron (Wurf 2 gesehen, nicht gezählt)');
      T.bmZustand(zustand([], 'Takeout'));            // Pulling the darts after the end
      assert.equal(T.stand, vorher, 'Ziehen beendet keine Aufnahme mehr');
      assert.equal(T.kamWuerfe, 0, 'kamWuerfe nach dem Ziehen 0');
      assert.deepEqual(h.sagen, [], 'kein Caller');
      assert.deepEqual(h.td.filter((k) => k === 'wurf' || k === 'ende'), [], 'keine Trainingsdaten');
    });

    test(`${datei}: nach dem Spielende steckende Pfeile zählen im nächsten Spiel nicht doppelt`, opt, () => {
      const h = start(datei), { T, s } = h;
      T.bmZustand(zustand([S20]));
      T.ende = true;
      T.bmZustand(zustand([S20, S5]));                // two darts are stuck, the game is over
      s.elemente.stat.hidden = true;
      s.elemente.sLos.onclick();                      // neues Spiel
      const vorher = T.stand;
      T.bmZustand(zustand([S20, S5]));                // dieselben Pfeile: nichts Neues
      assert.equal(T.stand, vorher, 'alte Pfeile zählen nicht');
      T.bmZustand(zustand([])); T.bmZustand(zustand([S1]));   // pulled, a new dart
      assert.notEqual(T.stand, vorher, 'der neue Dart zählt');
      assert.equal(T.kamWuerfe, 1);
    });
  }

  test(`${datei}: bei offener Statistik zählt nichts (Kamerawurf, Brett, Tasten, Ziehen), danach geht das Spiel ohne Verlust weiter`, opt, () => {
    const h = start(datei), { T } = h;
    T.bmZustand(zustand([S20]));
    const vorher = T.stand; h.sagen.length = 0; h.td.length = 0;
    h.stat.hidden = false;                            // "Spiel beenden" or interim result: statistics open
    eingaenge(h, [S20, S5]);
    assert.equal(T.stand, vorher, 'Stand unverändert');
    assert.equal(T.kamWuerfe, 2);
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(T.stand, vorher, 'Ziehen beendet keine Aufnahme');
    assert.equal(T.wartenAufZiehen, false, 'wartenAufZiehen hängt nicht fest: der nächste Dart zählt');
    assert.deepEqual(h.sagen, [], 'kein Caller');
    assert.deepEqual(h.td.filter((k) => k === 'wurf' || k === 'ende'), [], 'keine Trainingsdaten');
    h.stat.hidden = true;                             // Statistics closed (NEXT)
    T.bmZustand(zustand([S5]));
    assert.notEqual(T.stand, vorher, 'der nächste Dart zählt wieder');
  });

  test(`${datei}: im Startfenster zählt kein Kamerawurf, kein Brett-Klick und kein Ziehen`, opt, () => {
    const h = start(datei), { T } = h;
    T.bmZustand(zustand([S20]));
    const vorher = T.stand; h.sagen.length = 0;
    h.setup().classList.add('an');
    eingaenge(h, [S20, S5]);
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(T.stand, vorher);
    assert.deepEqual(h.sagen, []);
  });

  test(`${datei}: Gegenprobe, im laufenden Spiel zählt der Kamerawurf`, opt, () => {
    const h = start(datei), { T } = h;
    const vorher = T.stand;
    T.bmZustand(zustand([S20]));
    assert.notEqual(T.stand, vorher, 'Wurf zählt');
  });
}

// Played for real (x01, start 40, double-out, first to 1 leg): D20 wins the match, then throw and pull without anything counting or being said.
const ENDE_X01 = ENDE.replace('globalThis.__T={', 'globalThis.__T={ get EINST(){return EINST}, frageOk, get spielVorbei(){return spielVorbei}, get anwurfWartet(){return anwurfWartet}, ');
test('x01.html: Match gewonnen (Start 40, D20), danach drei Kamerawürfe und Ziehen: Stand bleibt, kein Caller, keine Trainingsdaten', opt, () => {
  const sagen = [], td = [];
  const fenster = { CALLER: { sage: (t) => sagen.push(t), einbauen() {} }, TD: new Proxy({}, { get: (_, k) => (...a) => { td.push(String(k)); } }) };
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE_X01, elemente: { stat: element({ hidden: true }) }, fenster });
  const T = s.T;
  Object.assign(T.EINST, { start: 40, legs: 1, sets: 0 });
  T.boardDa = true; T.bmUebernehmen(zustand([]));
  s.elemente.sLos.onclick();
  const D20 = wurf('D20', 20, 2);
  T.bmZustand(zustand([D20]));                        // Check
  T.frageOk();                                        // OK confirmed: leg and match won
  assert.equal(T.spielVorbei, true, 'Match vorbei');
  const vorher = T.stand; sagen.length = 0; td.length = 0;
  T.bmZustand(zustand([D20, S20])); T.bmZustand(zustand([D20, S20, S5])); T.bmZustand(zustand([D20, S20, S5, S1]));   // three more throws
  assert.equal(T.stand, vorher, 'Stand bleibt');
  assert.equal(T.kamWuerfe, 4, 'kamWuerfe bleibt synchron');
  T.bmZustand(zustand([], 'Takeout'));                // Pfeile ziehen
  assert.equal(T.stand, vorher, 'Ziehen bucht keine Aufnahme mehr');
  assert.deepEqual(sagen, [], 'kein Caller');
  assert.deepEqual(td.filter((k) => k === 'wurf' || k === 'ende'), [], 'keine Trainingsdaten');
});

// Leg won, next leg not yet started (darts stuck, band "beginnt"): no throw slips into the first turn of the new leg
test('x01.html: Leg gewonnen, Pfeile stecken noch: Kamerawurf, Brett-Klick, MISS und M-Taste ändern das neue Leg nicht, Caller bleibt still', opt, () => {
  const sagen = [];
  const fenster = { CALLER: { sage: (t) => sagen.push(t), einbauen() {} } };
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE_X01, elemente: { stat: element({ hidden: true }) }, fenster });
  const T = s.T;
  Object.assign(T.EINST, { start: 40, legs: 2, sets: 0 });
  T.boardDa = true; T.bmUebernehmen(zustand([]));
  s.elemente.sLos.onclick();
  const D20 = wurf('D20', 20, 2);
  T.bmZustand(zustand([D20])); T.frageOk();            // Leg 1 won, the D20 is still stuck
  assert.equal(T.anwurfWartet, true, 'Leg 2 wartet aufs Ziehen');
  const vorher = T.stand; sagen.length = 0;
  T.bmZustand(zustand([D20, S20]));                    // Camera throw before pulling
  T.dart({ n: 5, m: 1 }); s.taste('m'); s.klick('btnMiss');   // Brett-Klick, Taste M, MISS-Knopf
  assert.equal(T.stand, vorher, 'nichts rutscht ins neue Leg');
  assert.deepEqual(sagen, [], 'kein Caller');
});

// The profile counts wins from `sieg`: the result must read the real winner, an undefined `sieger` makes `sieg` always false.
test('x01.html: won match reports sieg true for the winner', opt, () => {
  const ende = ENDE_X01.replace('globalThis.__T={', 'globalThis.__T={ zeigeStatistik: () => statistikZeigen(), ');
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende, elemente: { stat: element({ hidden: true }) } });
  const T = s.T;
  Object.assign(T.EINST, { start: 40, legs: 1, sets: 0 });
  T.boardDa = true; T.bmUebernehmen(zustand([]));
  s.elemente.sLos.onclick();
  T.bmZustand(zustand([wurf('D20', 20, 2)])); T.frageOk();
  assert.equal(T.spielVorbei, true, 'match over');
  let gemeldet = null;
  s.fenster.Konto.melde = (daten) => { gemeldet = daten; };
  T.zeigeStatistik();
  assert.ok(gemeldet, 'result reported');
  const ergebnis = gemeldet.ergebnis(gemeldet.runde[0]);
  assert.equal(ergebnis.legs_gewonnen, 1, 'leg won');
  assert.equal(ergebnis.sieg, true, 'winner has sieg');
});
