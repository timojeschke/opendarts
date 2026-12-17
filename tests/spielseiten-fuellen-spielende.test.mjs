// Review fix/spielseiten-p1-p5 (MITTEL 1): Füllt das Ziehen die letzte Runde mit MISS auf, setzten naechster()/limitEnde() sofort sieger und gesperrt.
// ZURÜCK brach an !sieger ab, der Fehlwurf blieb nicht korrigierbar. Jetzt hält die Seite das Spielende nach dem Auffüllen bis OK (Knopf, Enter, nächster Dart);
// bis dahin öffnet ZURÜCK die Aufnahme wieder. Ein Bot-Ende braucht weiter kein OK. Around the Clock endet nur mit einem Treffer (dart()), nie durch Auffüllen: dort gibt es nichts zu halten.
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const ENDE = `\n;globalThis.__T={ get G(){return G}, get runde(){return runde}, get dranIdx(){return dranIdx}, set dranIdx(v){dranIdx=v}, get sieger(){return sieger}, get gesperrt(){return gesperrt}, get GS(){return typeof GS==='undefined'?null:GS},
  set RUNDE(v){RUNDE=v}, get E(){return E()}, bmZustand, bmUebernehmen, zurueck, aufnahmeEnde, dart, botStopp, set BOTS(v){BOTS=v}, set boardDa(v){boardDa=v}, set AUSLOS(v){ if(typeof AUSLOS!=='undefined') AUSLOS=v } };`;
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const S20 = wurf('S20', 20, 1), S5 = wurf('S5', 5, 1);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });

// Letzte Runde, der Mensch wirft als Letzter (der Bot steht davor)
const LETZTE_RUNDE = {
  shanghai: (T) => { T.GS.runde = T.E.runden; },
  baseball: (T) => { T.GS.inning = T.E.innings; T.runde[0].s.total = 7; },   // eindeutig vorn: das Spiel endet nach dieser Runde
  cricket: (T) => { T.E.limit = 1; T.RUNDE = 1; },
};

function start(seite) {
  const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  const T = s.T;
  T.BOTS = [{ id: 1, stufe: 50, name: 'BOT 50+' }];
  T.boardDa = true; T.bmUebernehmen(zustand([]));
  s.elemente.sLos.onclick();
  T.AUSLOS = null; T.botStopp();
  if (!T.runde[T.runde.length - 1].bot) { /* Mensch zuletzt */ } else T.runde.reverse();
  T.dranIdx = T.runde.length - 1;
  assert.equal(T.runde[T.dranIdx].bot, false, 'ein Mensch wirft zuletzt');
  LETZTE_RUNDE[seite](T);
  return { s, T };
}

for (const seite of Object.keys(LETZTE_RUNDE)) {
  test(`${seite}: Auffüllen in der letzten Runde beendet das Spiel erst nach OK, ZURÜCK nimmt den MISS zurück`, opt, () => {
    const { T } = start(seite);
    T.bmZustand(zustand([S20, S5]));
    T.bmZustand(zustand([], 'Takeout'));                       // Ziehen: 1 MISS aufgefüllt, letzte Runde vorbei
    assert.equal(T.sieger, null, 'das Spiel läuft, bis OK kommt');
    assert.equal(T.gesperrt, false);
    T.zurueck();
    assert.equal(T.sieger, null);
    assert.equal(T.G.aufnahme.length, 2, 'der aufgefüllte MISS ist zurückgenommen, die zwei erkannten Darts bleiben');
    assert.equal(T.dranIdx, T.runde.length - 1, 'der Mensch ist wieder dran');
  });

  test(`${seite}: OK nach dem Auffüllen beendet das Spiel (Gegenprobe)`, opt, () => {
    const { T } = start(seite);
    T.bmZustand(zustand([S20, S5]));
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(T.sieger, null);
    T.aufnahmeEnde();
    assert.ok(T.sieger, 'OK beendet das Spiel');
  });

  test(`${seite}: ein weiterer Dart bestätigt das Ende und wird nicht gebucht`, opt, () => {
    const { T } = start(seite);
    T.bmZustand(zustand([S20, S5]));
    T.bmZustand(zustand([], 'Takeout'));
    T.dart({ n: 20, m: 1 });
    assert.ok(T.sieger, 'der Dart bestätigt das Ende');
    assert.equal(T.G.aufnahme.length, 0, 'er wird nicht gebucht');
  });

  test(`${seite}: drei erkannte Darts in der letzten Runde beenden das Spiel wie bisher sofort (kein Auffüllen)`, opt, () => {
    const { T } = start(seite);
    T.bmZustand(zustand([S20, S5]));
    T.dart({ n: 1, m: 1 });
    T.bmZustand(zustand([], 'Takeout'));
    assert.ok(T.sieger, 'ohne Auffüllen kein Halten');
  });
}
