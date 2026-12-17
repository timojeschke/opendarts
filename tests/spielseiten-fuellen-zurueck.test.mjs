// Review, P2: Aufgefüllte MISS-Darts waren nach dem Ziehen nicht mehr korrigierbar.
// Killer, Around the Clock, Baseball, Shanghai und Cricket hatten kein Rückgängig über das Aufnahme-Ende hinweg: Nach dem Auffüllen und Ziehen war die Aufnahme zu, ZURÜCK tat nichts.
// Jetzt merkt sich aufnahmeEnde() eine automatisch aufgefüllte Aufnahme; ZURÜCK bei leerer neuer Aufnahme öffnet sie wieder und nimmt den letzten (MISS-)Dart zurück.
// Geprüft wird der echte Seitencode (tests/seite-lauf.mjs, Attrappen-DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = ['killer', 'atc', 'baseball', 'shanghai', 'cricket'];
const ENDE = `\n;globalThis.__T={ get G(){return G}, get runde(){return runde}, get dranIdx(){return dranIdx}, set dranIdx(v){dranIdx=v}, set AUSLOS(v){ if(typeof AUSLOS!=='undefined') AUSLOS=v }, bmZustand, bmUebernehmen, zurueck, aufnahmeEnde, stand, P, dart, botStopp,
  set BOTS(v){BOTS=v}, set boardDa(v){boardDa=v}, get botLaeuft(){return botLaeuft}, get TW(){return typeof TW==='undefined'?null:TW}, get WUERFE(){return typeof WUERFE==='undefined'?null:WUERFE} };`;
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const S20 = wurf('S20', 20, 1), S5 = wurf('S5', 5, 1);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });

function start(datei, zweiter) {
  const s = ladeSeite({ datei, pfad: '/' + datei.replace('.html', ''), ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  const T = s.T;
  if (zweiter === 'bot') T.BOTS = [{ id: 1, stufe: 50, name: 'BOT 50+' }];
  T.boardDa = true; T.bmUebernehmen(zustand([]));
  s.elemente.sLos.onclick();
  T.AUSLOS = null; T.botStopp();
  return { s, T };
}
const wuerfe = (T) => (T.TW || T.WUERFE).length;

// botDahinter: Der Spieler vor dem Bot zieht (der Bot beginnt seinen Zug, ZURÜCK muss ihn anhalten); sonst der erste Spieler (bei Killer und Cricket folgt ein Mensch)
for (const seite of SEITEN) {
  for (const botDahinter of [true, false]) {
    test(`${seite}: ZURÜCK nimmt nach dem Auffüllen und Ziehen den aufgefüllten MISS zurück (${botDahinter ? 'Bot folgt' : 'Mensch folgt'})`, opt, () => {
      const { T } = start(seite + '.html', 'bot');
      const von = botDahinter ? T.runde.findIndex((p) => p.bot) - 1 : 0, nach = (von + 1) % T.runde.length;
      if (!botDahinter && T.runde[nach].bot) return;   // Seiten mit nur einem Menschen: nur der Bot-Fall
      T.dranIdx = von;
      T.bmZustand(zustand([S20, S5]));
      const standZwei = T.stand(), wuerfeZwei = wuerfe(T);
      T.bmZustand(zustand([], 'Takeout'));                       // Ziehen: 1 MISS aufgefüllt, Aufnahme endet
      assert.equal(T.dranIdx, nach, 'Aufnahme ist beendet, der Nächste ist dran');
      assert.equal(T.botLaeuft, botDahinter, 'Bot hat seinen Zug begonnen, sonst nicht');
      T.zurueck();
      assert.equal(T.botLaeuft, false, 'ZURÜCK hält einen laufenden Bot an');
      assert.equal(T.dranIdx, von, 'der Spieler ist wieder dran');
      assert.equal(T.G.aufnahme.length, 2, 'der aufgefüllte MISS ist zurückgenommen, die zwei erkannten Darts bleiben');
      assert.equal(T.stand(), standZwei, 'Spielstand wie vor dem Auffüllen');
      assert.equal(wuerfe(T), wuerfeZwei, 'Wurfliste wie vor dem Auffüllen');
      T.zurueck();
      assert.equal(T.G.aufnahme.length, 1, 'weiteres ZURÜCK nimmt den zweiten Dart zurück wie sonst');
    });
  }

  test(`${seite}: ZURÜCK nach einer vollen Aufnahme ohne Auffüllen öffnet die vorige Aufnahme nicht (Gegenprobe)`, opt, () => {
    const { T } = start(seite + '.html', 'bot');
    T.bmZustand(zustand([S20, S5]));
    T.dart({ n: 1, m: 1 });                                    // dritter Dart per Tipp: nichts aufgefüllt
    T.bmZustand(zustand([], 'Takeout'));
    assert.equal(T.dranIdx, 1);
    T.botStopp();
    T.zurueck();
    assert.equal(T.dranIdx, 1, 'der Nächste bleibt dran, es gab nichts aufzufüllen');
  });
}
