// Review, P4: Der vierte Dart eines Menschen beendete dessen Aufnahme und landete beim Bot.
// dart() ruft bei voller Aufnahme aufnahmeEnde(false) und buchte den Dart danach auf den nächsten Spieler, auch wenn der ein Bot ist.
// Jetzt bricht dart() nach dem Aufnahme-Ende ab, wenn ein Bot (bei x01 auch ein Online-Gegner) dran ist und nicht selbst wirft.
// Der Review nannte x01, 100darts und halveit; dieselbe Reihenfolge steht in random, leiter170, bobs27, doppelrunde und t20 (Probe in diesem Test).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = ['x01', '100darts', 'halveit', 'random', 'leiter170', 'bobs27', 'doppelrunde', 't20'];
const ENDE = `\n;globalThis.__T={ get EINST(){return EINST}, get runde(){return runde}, get dranIdx(){return dranIdx}, P, dart, sitzung, spiel };`;

for (const seite of SEITEN) {
  test(`${seite}: der vierte Dart des Menschen landet nicht beim Bot`, opt, () => {
    const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
    const T = s.T;
    T.EINST.modus = 'gegen'; s.elemente.sBot.onclick(); s.elemente.sLos.onclick();
    assert.ok(T.runde[1].bot, 'zweiter Spieler ist ein Bot');
    for (let i = 0; i < 3; i++) T.dart({ n: 0, m: 0 });
    const vor = T.sitzung().wuerfe.length;
    T.dart({ n: 0, m: 0 });
    assert.equal(T.sitzung().wuerfe.length, vor, 'der vierte Dart wird nicht gebucht');
    assert.ok(T.P().bot, 'die Aufnahme des Menschen ist beendet, der Bot ist dran');
    assert.equal(T.spiel().aufnahme.length, 0, 'die Aufnahme des Bots bleibt leer');
  });
}
