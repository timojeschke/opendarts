// Review, P5: Bob's 27 und Doppel-Runde beendeten das Spiel mit dem letzten Dart sofort, nicht korrigierbar.
// Jetzt endet das Spiel erst nach OK (Knopf, Enter, nächster Dart oder Ziehen). Bis dahin geht ZURÜCK wie bei X01 und die Aufnahme lässt sich korrigieren.
// Auch ein Auffüllen fehlender Darts beendet das Spiel nicht von allein. Wirft der Bot den letzten Dart, endet das Spiel ohne Frage (kein Mensch zum Korrigieren).
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
// Darts je Aufnahme bis zum Spielende: Bob's 27 wertet nach 3 Darts die Runde, die Doppel-Runde mit E().darts=1 nach einem Dart
const SEITEN = [{ n: 'bobs27', darts: 3 }, { n: 'doppelrunde', darts: 1 }];
const ENDE = `\n;globalThis.__T={ get EINST(){return EINST}, get SP(){return SP}, get FOLGE(){return FOLGE}, get spielVorbei(){return spielVorbei}, get G(){return G}, get runde(){return runde}, get dranIdx(){return dranIdx}, dart, zurueck, aufnahmeEnde, P, sitzung, get endeTimerGesetzt(){ return endeTimer!=null }, botStopp: typeof botStopp==='function'?botStopp:()=>{} };`;

function start(seite, darts) {
  const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  const T = s.T;
  T.EINST.modus = 'zusammen'; if (seite === 'doppelrunde') T.EINST.darts = 1;
  s.elemente.sLos.onclick();
  T.SP[0].pos = T.FOLGE.length - 1;   // letztes Ziel
  return { s, T, wirf: () => { for (let i = 0; i < darts; i++) T.dart({ n: 0, m: 0 }); } };
}

for (const { n: seite, darts } of SEITEN) {
  test(`${seite}: der letzte Dart beendet das Spiel nicht, ZURÜCK nimmt ihn zurück`, opt, () => {
    const { T, wirf } = start(seite, darts);
    const pos = T.SP[0].pos;
    wirf();
    assert.equal(T.spielVorbei, false, 'Spiel läuft noch, bis OK kommt');
    assert.ok(T.SP[0].fertig || T.SP[0].raus, 'das Ziel ist gebucht');
    T.zurueck();
    assert.equal(T.spielVorbei, false);
    assert.equal(T.SP[0].pos, pos, 'ZURÜCK stellt den Stand vor dem letzten Dart wieder her');
    assert.equal(T.SP[0].fertig, false);
    assert.equal(T.G.aufnahme.length, darts - 1);
  });

  test(`${seite}: OK nach dem letzten Dart beendet das Spiel (Gegenprobe)`, opt, () => {
    const { T, wirf } = start(seite, darts);
    wirf();
    assert.equal(T.spielVorbei, false);
    T.aufnahmeEnde(true);                                       // OK-Knopf, Enter oder Ziehen
    assert.equal(T.spielVorbei, true, 'nach OK ist das Spiel zu');
    T.zurueck();                                                // nach dem Ende kein Zurück mehr
    assert.equal(T.spielVorbei, true);
  });

  test(`${seite}: auch ein weiterer Dart bestätigt das Ende, und er wird nicht mehr gebucht`, opt, () => {
    const { T, wirf } = start(seite, darts);
    wirf();
    const n = T.sitzung().wuerfe.length;
    T.dart({ n: 20, m: 1 });
    assert.equal(T.spielVorbei, true);
    assert.equal(T.sitzung().wuerfe.length, n);
  });

  test(`${seite}: Auffüllen fehlender Darts beendet das Spiel erst nach OK, ZURÜCK nimmt das Auffüllen zurück`, opt, () => {
    if (darts === 1) return;   // die Doppel-Runde hat hier keine Aufnahme zum Auffüllen
    const { T } = start(seite, darts);
    T.dart({ n: 0, m: 0 });
    const wurfzahl = T.sitzung().wuerfe.length;
    T.aufnahmeEnde(true);                                       // Ziehen mit 1 von 3 Darts: zwei MISS werden aufgefüllt, das Ziel ist das letzte
    assert.equal(T.spielVorbei, false, 'Spiel läuft noch, bis OK kommt');
    T.zurueck();
    assert.equal(T.sitzung().wuerfe.length, wurfzahl, 'ZURÜCK nimmt die aufgefüllten MISS zurück');
    assert.equal(T.spielVorbei, false);
  });
}
