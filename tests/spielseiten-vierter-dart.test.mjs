// The fourth dart of a human ended their turn and landed with the bot.
// With a full turn, dart() calls aufnahmeEnde(false) and then booked the dart on the next player, even if that is a bot.
// Now dart() aborts after the turn end when a bot (in x01 also an online opponent) is up and not throwing itself.
// x01, 100darts, halveit, random, leiter170, bobs27, doppelrunde and t20 share the same order (checked in this test).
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
