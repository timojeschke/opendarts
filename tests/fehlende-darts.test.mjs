// Fehlende Darts: Die externe Erkennung erkennt manchmal nur 1 oder 2 Darts und wertet die nächste Bewegung als Ziehen („Takeout started“).
// Zeitweise fragte die Seite dann nach (EINTRAGEN oder MISS). Die Nachfrage störte im laufenden Spiel.
// Jetzt gibt es keine Nachfrage und keine Sperre mehr: Beim Ziehen mit 1 bis 2 erkannten Darts zählen die fehlenden Darts automatisch als MISS und die Aufnahme endet wie bei einem Klick auf MISS.
// Die Kamera ist danach sofort frei. Korrigiert wird bei Bedarf mit ZURÜCK bzw. über die Korrektur der Aufnahme.
// Geprüft wird der echte Seitencode jeder Seite mit externer Erkennung (tests/seite-lauf.mjs, Attrappen-DOM): MISS-Auffüllung, freie Kamera und alle Fälle ohne Auffüllung.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { htmlDateien, lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = htmlDateien().filter((n) => lies(n).includes('function bmGezogen'));
// Seiten mit aufnahmeEnde(fuellen) zählen fehlende Darts ohne eigenen Wurf-Eintrag: x01 in den Spielerwerten, 61/121/random/leiter170 in G.benutzt
const ZAEHLT_IN_SPIELERWERTEN = ['x01.html'];
const ZAEHLT_IN_BENUTZT = ['61.html', '121.html', 'random.html', 'leiter170.html'];
// Seiten, deren aufnahmeEnde(fuellen) fehlende Darts selbst füllt; die übrigen (aufnahmeEnde() ohne Parameter) bekommen die MISS-Darts im Block (fehlMiss prüft aufnahmeEnde.length)
const FUELLT_SELBST = ['x01.html', ...ZAEHLT_IN_BENUTZT, '100darts.html', 't20.html', 'halveit.html', 'bobs27.html', 'doppelrunde.html'];
// Seiten ohne spielVorbei/sieger: das Spielende läuft dort über frageStellen/gesperrt (Check- und Bust-Test)
// Bot, Spielende, Bust: Der Block füllt dort nie auf (Bedingungen in fehlFuellen). Seiten aus FUELLT_SELBST beenden die Aufnahme über ihr eigenes aufnahmeEnde(true), das wie zuvor selbst auffüllt: dort wird nur der Block-Anteil geprüft, nicht die Zahl
const hatSpielendeFlag = (d) => /\b(let|var)\b[^\n;]*\b(spielVorbei|sieger)\b/.test(lies(d));
// Seiten mit Check-Regel: dort endet das Leg bzw. der Versuch mit Dart 2 (Rest 40: S20, D10)
const MIT_CHECK = ['x01.html', ...ZAEHLT_IN_BENUTZT];

const ENDE = `\n;globalThis.__T={ get G(){return G}, set G(v){G=v}, bmZustand, bmUebernehmen, dart, aufnahmeEnde, P, sitzung: typeof sitzung==='function'?sitzung:null, pStat: typeof pStat==='function'?pStat:null,
  get WUERFE(){return typeof WUERFE==='undefined'?null:WUERFE}, get TW(){return typeof TW==='undefined'?null:TW}, get kamWuerfe(){return kamWuerfe}, get boardDa(){return boardDa}, set boardDa(v){boardDa=v},
  set spielVorbei(v){ if(typeof spielVorbei!=='undefined') spielVorbei=v }, set sieger(v){ if(typeof sieger!=='undefined') sieger=v }, get hatSpielende(){ return typeof spielVorbei!=='undefined'||typeof sieger!=='undefined' } };`;
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const S20 = wurf('S20', 20, 1), S5 = wurf('S5', 5, 1), S1 = wurf('S1', 1, 1), D10 = wurf('D10', 10, 2);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });

function start(datei) {
  const html = [];
  const elemente = { stat: element({ hidden: true }), ergBand: element({ insertAdjacentHTML: (_, h) => { html.push(h); } }) };
  // random startet in GEGENEINANDER (braucht 2 Teilnehmer); geprüft wird hier ein Spieler, also ZUSAMMEN fest einstellen
  const speicher = datei === 'random.html' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {};
  const s = ladeSeite({ datei, pfad: '/' + datei.replace('.html', ''), ende: ENDE, elemente, speicher });
  s.T.boardDa = true;
  s.T.bmUebernehmen(zustand([]));
  s.elemente.sLos.onclick();
  const T = s.T;
  const wuerfe = () => (T.sitzung ? T.sitzung().wuerfe : (T.WUERFE || T.TW));
  const misses = () => wuerfe().filter((w) => w.n === 0 && w.m === 0).length;
  // Darts, die der Aufnahme als fehlend gutgeschrieben wurden: MISS-Eintrag oder Zähler der Seite
  const gezaehlt = () => (ZAEHLT_IN_SPIELERWERTEN.includes(datei) ? T.pStat(T.P()).darts : ZAEHLT_IN_BENUTZT.includes(datei) ? T.G.benutzt : wuerfe().length);
  const frage = () => html.some((h) => h.includes('fehlMiss') || h.includes('fehlEin'));
  const titel = () => String(s.elemente.ergBand.innerHTML);
  return { s, T, html, wuerfe, misses, gezaehlt, frage, titel };
}

for (const datei of SEITEN) {
  test(`${datei}: Quelltext ohne Nachfrage-Oberfläche und ohne Sperre`, opt, () => {
    const q = lies(datei);
    assert.ok(!/fehlFragen|fehlGesperrt|fehlEintragen|fehlTipp|fehlOffen|id="fehlMiss"|id="fehlEin"|WURF NICHT GEZÄHLT/.test(q));
  });

  test(`${datei}: 2 von 3 Darts erkannt, dann Ziehen: keine Frage, genau 1 MISS, Aufnahme endet, Kamera frei`, opt, () => {
    const { T, s, gezaehlt, misses, frage } = start(datei);
    T.bmZustand(zustand([S20, S5]));
    const aufnahme = T.G.aufnahme;
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(frage(), false, 'keine Frage');
    assert.notEqual(T.G.aufnahme, aufnahme, 'Aufnahme beendet');
    if (ZAEHLT_IN_SPIELERWERTEN.includes(datei) || ZAEHLT_IN_BENUTZT.includes(datei)) assert.equal(gezaehlt(), 3, 'drei Darts zählen, der fehlende als MISS');
    else assert.equal(misses(), 1, 'genau ein MISS');
    assert.ok(!String(s.elemente.ergBand.innerHTML).includes('Fehlende Darts'), 'kein Hinweisband');
  });

  test(`${datei}: 1 von 3 Darts erkannt, dann Ziehen: keine Frage, zwei Darts als MISS, Aufnahme endet`, opt, () => {
    const { T, gezaehlt, misses, frage } = start(datei);
    T.bmZustand(zustand([S20]));
    const aufnahme = T.G.aufnahme;
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(frage(), false);
    assert.notEqual(T.G.aufnahme, aufnahme, 'Aufnahme beendet');
    if (ZAEHLT_IN_SPIELERWERTEN.includes(datei) || ZAEHLT_IN_BENUTZT.includes(datei)) assert.equal(gezaehlt(), 3, 'drei Darts zählen, zwei davon als MISS');
    else assert.equal(misses(), 2, 'genau zwei MISS');
  });

  test(`${datei}: automatische MISS-Darts merken keine Auto-Kalibrierung vor (der Spieler hat nichts korrigiert)`, opt, () => {
    const { T, s } = start(datei);
    let vorgemerkt = 0;
    s.fenster.kalVormerken = () => { vorgemerkt++; };
    T.bmZustand(zustand([S20, S5]));
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(vorgemerkt, 0);
    assert.ok(!/kalVormerken/.test(lies(datei).match(/function fehlFuellen[\s\S]*?bmGezogenOhneFuellen\(\) \}/)[0]), 'Block ruft kalVormerken nicht');
  });

  test(`${datei}: Kamera nach dem Ziehen frei: Wurf des Nächsten zählt genau einmal, keine Warnung`, opt, () => {
    const { T, s } = start(datei);
    T.bmZustand(zustand([S20, S5]));
    const aufnahme = T.G.aufnahme;
    T.bmZustand(zustand([], 'Takeout'));
    const neu = T.G.aufnahme;
    assert.notEqual(neu, aufnahme);
    T.bmZustand(zustand([S1]));
    assert.equal(neu.length, 1, 'der Wurf zählt sofort');
    T.bmZustand(zustand([S1]));
    assert.equal(neu.length, 1, 'nicht doppelt');
    T.bmZustand(zustand([S1, S20]));
    assert.equal(neu.length, 2);
    assert.ok(!/TIPPEN|NICHT GEZÄHLT/.test(String(s.elemente.kamTxt.textContent)));
  });

  test(`${datei}: Ziehen zweimal gemeldet: die zweite Meldung füllt nicht noch einmal auf`, opt, () => {
    const { T, gezaehlt, misses } = start(datei);
    T.bmZustand(zustand([S20, S5]));
    T.bmZustand(zustand([], 'Takeout'));
    const vorher = [misses(), gezaehlt()], neu = T.G.aufnahme;
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(T.G.aufnahme, neu);
    assert.deepEqual([misses(), gezaehlt()], vorher);
  });

  test(`${datei}: 3 von 3 Darts erkannt, dann Ziehen: keine Auffüllung, Aufnahme endet wie bisher`, opt, () => {
    const { T, frage, misses } = start(datei);
    T.bmZustand(zustand([S20, S5, S1]));
    const aufnahme = T.G.aufnahme;
    assert.equal(aufnahme.length, 3);
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(frage(), false);
    assert.notEqual(T.G.aufnahme, aufnahme, 'Aufnahme beendet');
    assert.equal(misses(), 0);
  });

  test(`${datei}: 0 Darts erkannt (Board-Rauschen), Takeout: keine Auffüllung, die Aufnahme bleibt wie sie ist`, opt, () => {
    const { T, frage } = start(datei);
    T.dart({ n: 20, m: 1 });
    const aufnahme = T.G.aufnahme;
    T.bmZustand(zustand([], 'Takeout'));
    T.bmZustand(zustand([], 'Throw'));
    assert.equal(frage(), false);
    assert.equal(T.G.aufnahme, aufnahme);
    assert.equal(aufnahme.length, 1);
  });

  test(`${datei}: leere Aufnahme (Ziehen ohne Wurf der Seite): keine Auffüllung`, opt, () => {
    const { T, gezaehlt, misses } = start(datei);
    T.bmZustand(zustand([S20, S5]));
    T.G.aufnahme.length = 0;
    const vorher = [misses(), gezaehlt()];
    T.bmZustand(zustand([], 'Takeout'));
    assert.deepEqual([misses(), gezaehlt()], vorher);
  });

  test(`${datei}: Bot am Zug: keine Auffüllung`, opt, () => {
    const { T, gezaehlt, misses } = start(datei);
    T.bmZustand(zustand([S20, S5]));
    T.P().bot = true;
    const vorher = [misses(), gezaehlt()];
    T.bmZustand(zustand([], 'Takeout'));
    if (!FUELLT_SELBST.includes(datei)) assert.deepEqual([misses(), gezaehlt()], vorher);
  });

  const ohneFlag = hatSpielendeFlag(datei) ? false : 'Seite ohne spielVorbei/sieger: Spielende über gesperrt, siehe Check- und Bust-Test';
  test(`${datei}: Spiel zu Ende (Sieger bzw. Spielende): keine Auffüllung`, { skip: opt.skip || ohneFlag }, () => {
    const { T, gezaehlt, misses } = start(datei);
    assert.ok(T.hatSpielende);
    T.bmZustand(zustand([S20, S5]));
    T.spielVorbei = true; T.sieger = { name: 'Test' };
    const vorher = [misses(), gezaehlt()];
    T.bmZustand(zustand([], 'Takeout'));
    if (!FUELLT_SELBST.includes(datei)) assert.deepEqual([misses(), gezaehlt()], vorher);
  });

  test(`${datei}: aufnahmeEnde-Signatur passt zur MISS-Auffüllung (der Block füllt, wenn aufnahmeEnde.length 0 ist)`, opt, () => {
    const fuellt = new RegExp('function aufnahmeEnde\\(fuellen\\)').test(lies(datei));
    assert.equal(fuellt, FUELLT_SELBST.includes(datei), 'Signatur und Seitenliste stimmen überein');
    const { T } = start(datei);
    assert.equal(T.aufnahmeEnde.length === 0, !FUELLT_SELBST.includes(datei));
  });

  test(`${datei}: aufnahmeEnde bei leerer Aufnahme füllt nicht mit MISS`, opt, () => {
    const { T, misses, gezaehlt } = start(datei);
    const vorher = [misses(), gezaehlt()], aufnahme = T.G.aufnahme;
    T.aufnahmeEnde(true);
    assert.equal(T.G.aufnahme, aufnahme);
    assert.deepEqual([misses(), gezaehlt()], vorher);
  });

  test(`${datei}: Ohne neue Würfe keine Warnung`, opt, () => {
    const { T, s } = start(datei);
    T.bmZustand(zustand([S20, S5]));
    T.bmZustand(zustand([S20, S5]));
    assert.ok(!/ERST |TIPPEN/.test(String(s.elemente.kamTxt.textContent)));
  });
}

for (const datei of MIT_CHECK) {
  test(`${datei}: Checkout mit Dart 2, dann Ziehen: keine Nachfrage, Bestätigung des Checks bleibt`, opt, () => {
    const { T, frage } = start(datei);
    T.G.startRest = 40; T.G.rest = 40; if (T.pStat && T.pStat(T.P())) T.pStat(T.P()).rest = 40;
    T.bmZustand(zustand([S20, D10]));
    assert.ok(T.G.offen && T.G.offen.art === 'check', 'Check wartet auf Bestätigung');
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(frage(), false);
  });

  test(`${datei}: Bust mit Dart 2, dann Ziehen: keine Nachfrage, kein MISS aufgefüllt`, opt, () => {
    const { T, frage, gezaehlt } = start(datei);
    T.G.startRest = 30; T.G.rest = 30; if (T.pStat && T.pStat(T.P())) T.pStat(T.P()).rest = 30;
    T.bmZustand(zustand([wurf('T20', 20, 3), S20]));
    assert.ok(T.G.offen || T.G.bust, 'Bust erkannt');
    const vorher = gezaehlt();
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(frage(), false);
    if (!FUELLT_SELBST.includes(datei)) assert.equal(gezaehlt(), vorher, 'kein MISS aufgefüllt');
  });
}
