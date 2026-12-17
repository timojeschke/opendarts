// Review fix/spielseiten-p1-p5 (MITTEL 2): Bob's 27 und Doppel-Runde halten das Spielende bis OK (endeWartet).
// (a) Ein „Manual reset“ der externen Erkennung bestätigte das Ende still, weil bmGezogen() aufnahmeEnde() rief. Jetzt gilt der Reset als „Aufnahme bleibt offen“.
// (b) Brach der Spieler den KORRIGIEREN-Dialog ab (Escape), fehlte das Band, endeWartet blieb aber gesetzt. Jetzt erscheint das Band wieder.
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = [{ n: 'bobs27', darts: 3 }, { n: 'doppelrunde', darts: 1 }];
const ENDE = `\n;globalThis.__T={ get EINST(){return EINST}, get SP(){return SP}, get FOLGE(){return FOLGE}, get spielVorbei(){return spielVorbei}, get endeWartet(){return endeWartet}, get G(){return G}, set korrIdx(v){korrIdx=v}, get korrIdx(){return korrIdx},
  dart, zurueck, aufnahmeEnde, bmZustand, bmUebernehmen, set boardDa(v){boardDa=v}, get meldung(){return meldung}, set meldung(v){meldung=v}, set kamWuerfe(v){kamWuerfe=v}, get kamWuerfe(){return kamWuerfe}, zeigen };`;
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const MISS = { segment: { name: 'Outside', number: 0, bed: 'Outside', multiplier: 0 }, coords: { x: 1.2, y: 1.2 } };
const zustand = (t, status = 'Throw', event) => ({ running: true, status, numThrows: t.length, throws: t, ...(event ? { event } : {}) });

function start(seite, darts) {
  const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  const T = s.T;
  T.EINST.modus = 'zusammen'; if (seite === 'doppelrunde') T.EINST.darts = 1;
  T.boardDa = true; T.bmUebernehmen(zustand([]));
  s.elemente.sLos.onclick();
  T.SP[0].pos = T.FOLGE.length - 1;                              // letztes Ziel
  T.bmZustand(zustand(Array.from({ length: darts }, () => MISS)));   // die Darts kommen von der Kamera: kamWuerfe > 0
  assert.equal(T.endeWartet, true, 'das Ende wartet auf OK');
  assert.equal(T.spielVorbei, false);
  return { s, T };
}

for (const { n: seite, darts } of SEITEN) {
  test(`${seite}: Manual reset der externen Erkennung bestätigt das wartende Spielende nicht`, opt, () => {
    const { T } = start(seite, darts);
    T.bmZustand(zustand([], 'Throw', 'Manual reset'));
    assert.equal(T.spielVorbei, false, 'das Spiel läuft weiter, bis OK kommt');
    assert.equal(T.endeWartet, true);
  });

  test(`${seite}: normales Ziehen nach dem letzten Dart bestätigt das Ende (Gegenprobe)`, opt, () => {
    const { T } = start(seite, darts);
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(T.endeWartet, false);
    assert.equal(T.spielVorbei, true, 'Ziehen heißt OK');
  });

  test(`${seite}: Abbruch im KORRIGIEREN-Dialog zeigt das Band wieder`, opt, () => {
    const { s, T } = start(seite, darts);
    const baender = [];
    const alt = T.meldung; T.meldung = (art, ...r) => { baender.push(art); return alt(art, ...r); };
    T.korrIdx = 0;                                               // KORRIGIEREN gedrückt: Band weg, Korrekturmodus
    s.taste('Escape');                                           // Abbruch
    assert.equal(T.korrIdx, -1, 'Korrekturmodus beendet');
    assert.equal(T.endeWartet, true, 'das Ende wartet weiter');
    assert.deepEqual(baender, ['aufn'], 'das Band mit KORRIGIEREN und OK steht wieder da');
    assert.equal(T.spielVorbei, false);
  });
}
