// „+ BOT“ im Modus ZUSAMMEN: Der Knopf blieb sichtbar, tat aber nichts und legte unsichtbare „Geister-Bots“ an.
// Jetzt schaltet der Klick auf GEGENEINANDER (Einstellung wird gespeichert wie beim Modus-Knopf) und fügt genau einen Bot hinzu.
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = ['random', 'leiter170', 'bobs27', 'doppelrunde', '100darts', 't20'];
const ENDE = `\n;globalThis.__T={ get EINST(){return EINST}, get D(){return D}, get BOTS(){return BOTS}, setupZeigen, teilnehmer };`;

function start(seite, modus, spieler = 1) {
  const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: ENDE });
  const T = s.T;
  T.D.mit.splice(0, T.D.mit.length, ...Array.from({ length: spieler }, (_, i) => i));
  while (T.D.profile.length < spieler) T.D.profile.push({ name: 'Spieler ' + (T.D.profile.length + 1) });
  T.setupZeigen();   // mit Mitspielern ist die Modus-Wahl frei (allein gilt ZUSAMMEN, siehe modus-anzahl.test.mjs)
  T.EINST.modus = modus;
  T.setupZeigen();
  return { T, knopf: s.elemente.sBot, ls: s.ls };
}

for (const seite of SEITEN) {
  test(`${seite}: Klick auf + BOT in ZUSAMMEN schaltet auf GEGENEINANDER, genau 1 Bot, Modus gespeichert`, opt, () => {
    const { T, knopf, ls } = start(seite, 'zusammen');
    assert.equal(knopf.hidden, false, 'Knopf wird nicht versteckt');
    assert.equal(knopf.disabled, false);
    knopf.onclick();
    assert.equal(T.EINST.modus, 'gegen');
    assert.equal(T.BOTS.length, 1);
    assert.equal(T.teilnehmer(), 2);
    // bobs27 speichert den Modus auch beim Modus-Knopf nicht (einstSpeichern kennt nur bull/aus): gleicher Weg, gleiches Ergebnis
    if (/einstSpeichern=function\(\)\{[^\n]*modus/.test(lies(seite + '.html')) || seite !== 'bobs27') {
      assert.ok(Object.values(ls).some((v) => v.includes('"modus":"gegen"')), 'Einstellung gespeichert');
    }
  });

  test(`${seite}: bei 8 Teilnehmern kein weiterer Bot und kein Moduswechsel`, opt, () => {
    const { T, knopf } = start(seite, 'zusammen', 8);
    assert.equal(knopf.disabled, true);
    knopf.onclick();
    assert.equal(T.BOTS.length, 0);
    assert.equal(T.EINST.modus, 'zusammen');
  });

  test(`${seite}: in GEGENEINANDER fügt jeder Klick einen Bot hinzu, bis 8 erreicht sind`, opt, () => {
    const { T, knopf } = start(seite, 'gegen', 6);
    knopf.onclick(); knopf.onclick(); knopf.onclick();
    assert.equal(T.BOTS.length, 2);
    assert.equal(T.EINST.modus, 'gegen');
    assert.equal(T.teilnehmer(), 8);
    assert.equal(knopf.disabled, true);
  });

  test(`${seite}: bestehende Bots bleiben für GEGENEINANDER erhalten und zählen im Zielmodus mit`, opt, () => {
    const { T, knopf } = start(seite, 'gegen', 7);
    knopf.onclick();
    T.EINST.modus = 'zusammen';
    T.setupZeigen();
    assert.equal(T.BOTS.length, 1, 'Bot bleibt bei Wechsel nach ZUSAMMEN');
    assert.equal(knopf.disabled, true, 'Zielmodus hätte 8 Teilnehmer');
    knopf.onclick();
    assert.equal(T.BOTS.length, 1, 'kein Geister-Bot');
  });

  test(`${seite}: sBot wird nie über hidden versteckt`, opt, () => {
    assert.ok(!/\$\('sBot'\)\.hidden/.test(lies(seite + '.html')));
  });
}
