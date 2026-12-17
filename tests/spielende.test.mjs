// Nach Spielende, in der Statistik und im Startfenster zählt nichts mehr.
// Befund x01: bmZustand rief für jeden Kamerawurf dart() auf. Nach „Spiel beenden“ (Statistik offen) und nach dem Matchende beendete das Ziehen der Pfeile über bmGezogen noch eine Aufnahme:
// Punkte gebucht, Caller („60“), Trainingsdaten-Upload, nächster Spieler. leiter170 und random nahmen nach dem Ende (spielVorbei) noch Würfe an.
// Geprüft wird der echte Seitencode jeder der 15 Spielseiten (tests/seite-lauf.mjs, Attrappen-DOM): Kamerawurf, Brett-Klick, Tasten, MISS/WEITER/ZURÜCK und Ziehen
// ändern den Stand nicht und lösen weder Caller noch Trainingsdaten aus; kamWuerfe bleibt synchron, damit alte Würfe im nächsten Spiel nicht doppelt zählen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { htmlDateien, lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = htmlDateien().filter((n) => lies(n).includes('function bmGezogen'));
// Seiten mit „Spiel vorbei“-Zustand: Flag spielVorbei (Versuchsspiele mit Rundenzahl) oder sieger (Wettkampf-Spiele); 61/121 enden nur über „Spiel beenden“ (Statistik)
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
  // random startet in GEGENEINANDER (braucht 2 Teilnehmer): geprüft wird ein Spieler, also ZUSAMMEN fest einstellen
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

// Alle Eingänge, die im gesperrten Zustand nichts verändern dürfen. Die Knöpfe MISS, WEITER und ZURÜCK sind nur nach dem Spielende bedienbar:
// Statistik und Startfenster liegen als Fläche darüber (dort sind Kamera, Brett-Wache und Tasten die Eingänge).
function eingaenge(h, kamera, mitKnoepfen = false) {
  const { s, T } = h;
  T.bmZustand(zustand(kamera));                       // Kamerawurf (neuer Dart in der externen Erkennung)
  T.dart({ n: 1, m: 1 });                             // Brett-Klick (der Klick ruft dart)
  for (const k of ['m', 'M', 'Enter', ' ', 'Backspace']) s.taste(k);
  if (mitKnoepfen) for (const id of ['btnMiss', 'btnNext', 'btnUndo']) s.klick(id);
}

for (const datei of SEITEN) {
  const hatEnde = !OHNE_ENDE.includes(datei);

  if (hatEnde) {
    test(`${datei}: nach Spielende zählt nichts mehr (Kamerawurf, Brett, Tasten, MISS, WEITER, ZURÜCK, Ziehen), kein Caller, keine Trainingsdaten`, opt, () => {
      const h = start(datei), { T } = h;
      T.bmZustand(zustand([S20]));                    // ein Dart in der offenen Aufnahme
      assert.ok(T.hatEnde, 'Seite kennt ein Spielende-Flag');
      T.ende = true;
      const vorher = T.stand; h.sagen.length = 0; h.td.length = 0;
      eingaenge(h, [S20, S5], true);
      assert.equal(T.stand, vorher, 'Stand unverändert');
      assert.equal(T.kamWuerfe, 2, 'kamWuerfe bleibt synchron (Wurf 2 gesehen, nicht gezählt)');
      T.bmZustand(zustand([], 'Takeout'));            // Ziehen der Pfeile nach dem Ende
      assert.equal(T.stand, vorher, 'Ziehen beendet keine Aufnahme mehr');
      assert.equal(T.kamWuerfe, 0, 'kamWuerfe nach dem Ziehen 0');
      assert.deepEqual(h.sagen, [], 'kein Caller');
      assert.deepEqual(h.td.filter((k) => k === 'wurf' || k === 'ende'), [], 'keine Trainingsdaten');
    });

    test(`${datei}: nach dem Spielende steckende Pfeile zählen im nächsten Spiel nicht doppelt`, opt, () => {
      const h = start(datei), { T, s } = h;
      T.bmZustand(zustand([S20]));
      T.ende = true;
      T.bmZustand(zustand([S20, S5]));                // zwei Pfeile stecken, das Spiel ist vorbei
      s.elemente.stat.hidden = true;
      s.elemente.sLos.onclick();                      // neues Spiel
      const vorher = T.stand;
      T.bmZustand(zustand([S20, S5]));                // dieselben Pfeile: nichts Neues
      assert.equal(T.stand, vorher, 'alte Pfeile zählen nicht');
      T.bmZustand(zustand([])); T.bmZustand(zustand([S1]));   // gezogen, ein neuer Dart
      assert.notEqual(T.stand, vorher, 'der neue Dart zählt');
      assert.equal(T.kamWuerfe, 1);
    });
  }

  test(`${datei}: bei offener Statistik zählt nichts (Kamerawurf, Brett, Tasten, Ziehen), danach geht das Spiel ohne Verlust weiter`, opt, () => {
    const h = start(datei), { T } = h;
    T.bmZustand(zustand([S20]));
    const vorher = T.stand; h.sagen.length = 0; h.td.length = 0;
    h.stat.hidden = false;                            // „Spiel beenden“ oder Zwischenstand: Statistik offen
    eingaenge(h, [S20, S5]);
    assert.equal(T.stand, vorher, 'Stand unverändert');
    assert.equal(T.kamWuerfe, 2);
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(T.stand, vorher, 'Ziehen beendet keine Aufnahme');
    assert.equal(T.wartenAufZiehen, false, 'wartenAufZiehen hängt nicht fest: der nächste Dart zählt');
    assert.deepEqual(h.sagen, [], 'kein Caller');
    assert.deepEqual(h.td.filter((k) => k === 'wurf' || k === 'ende'), [], 'keine Trainingsdaten');
    h.stat.hidden = true;                             // Statistik zu (WEITER)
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

// Der gemeldete Fall echt gespielt (x01, Start 40, Double-Out, first to 1 Leg): D20 gewinnt das Match, dann werfen und ziehen, ohne dass etwas zählt oder gesagt wird.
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
  T.frageOk();                                        // OK bestätigt: Leg und Match gewonnen
  assert.equal(T.spielVorbei, true, 'Match vorbei');
  const vorher = T.stand; sagen.length = 0; td.length = 0;
  T.bmZustand(zustand([D20, S20])); T.bmZustand(zustand([D20, S20, S5])); T.bmZustand(zustand([D20, S20, S5, S1]));   // drei weitere Würfe
  assert.equal(T.stand, vorher, 'Stand bleibt');
  assert.equal(T.kamWuerfe, 4, 'kamWuerfe bleibt synchron');
  T.bmZustand(zustand([], 'Takeout'));                // Pfeile ziehen
  assert.equal(T.stand, vorher, 'Ziehen bucht keine Aufnahme mehr');
  assert.deepEqual(sagen, [], 'kein Caller');
  assert.deepEqual(td.filter((k) => k === 'wurf' || k === 'ende'), [], 'keine Trainingsdaten');
});

// Leg gewonnen, nächstes Leg noch nicht gestartet (Pfeile stecken, Band „beginnt“): kein Wurf rutscht in die erste Aufnahme des neuen Legs
test('x01.html: Leg gewonnen, Pfeile stecken noch: Kamerawurf, Brett-Klick, MISS und M-Taste ändern das neue Leg nicht, Caller bleibt still', opt, () => {
  const sagen = [];
  const fenster = { CALLER: { sage: (t) => sagen.push(t), einbauen() {} } };
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE_X01, elemente: { stat: element({ hidden: true }) }, fenster });
  const T = s.T;
  Object.assign(T.EINST, { start: 40, legs: 2, sets: 0 });
  T.boardDa = true; T.bmUebernehmen(zustand([]));
  s.elemente.sLos.onclick();
  const D20 = wurf('D20', 20, 2);
  T.bmZustand(zustand([D20])); T.frageOk();            // Leg 1 gewonnen, der D20 steckt noch
  assert.equal(T.anwurfWartet, true, 'Leg 2 wartet aufs Ziehen');
  const vorher = T.stand; sagen.length = 0;
  T.bmZustand(zustand([D20, S20]));                    // Kamerawurf vor dem Ziehen
  T.dart({ n: 5, m: 1 }); s.taste('m'); s.klick('btnMiss');   // Brett-Klick, Taste M, MISS-Knopf
  assert.equal(T.stand, vorher, 'nichts rutscht ins neue Leg');
  assert.deepEqual(sagen, [], 'kein Caller');
});
