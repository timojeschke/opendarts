// assets/konto.js: Doppel-Kachel „NEBEN DEM DOPPEL“ (Treffer zählen mit 0 mm) und Wurftempo (Ø Sekunden je Dart und je Aufnahme).
// Datengetrieben gegen die echten Funktionen; die Seiten melden nur „Brett frei“ (tempoFrei) und „Kamera-Dart übernommen“ (tempoWurf).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';

const SPIELSEITEN = ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01'];

function lade() {
  const ls = {};
  const fenster = { addEventListener() {}, localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } } };
  const ctx = {
    window: fenster, location: { protocol: 'file:', pathname: '/', search: '' }, localStorage: fenster.localStorage,
    document: { readyState: 'complete', addEventListener() {} }, crypto: {}, console, setTimeout: () => 0, clearTimeout() {},
    fetch: async () => { throw new Error('kein Netz im Test'); },
  };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  return fenster.Konto;
}
const roh = (o) => JSON.parse(JSON.stringify(o));

// ---------- Doppel-Kachel ----------
const D20 = { n: 20, m: 2 };

test('Doppel-Schnitt: Treffer zählen mit 0 mm, Versuche ohne Koordinate nicht, andere Ziele nicht', () => {
  const K = lade();
  const liste = [
    { ziel: D20, n: 20, m: 2, x: 0, y: -166 },      // Treffer: 0 mm
    { ziel: D20, n: 20, m: 1, x: 0, y: -150 },      // 12 mm unter dem Doppelring (162 - 150)
    { ziel: D20, n: 0, m: 0, x: 0, y: -178 },       // 8 mm außerhalb (178 - 170)
    { ziel: D20, n: 0, m: 0 },                      // Versuch ohne Koordinate: zählt als Versuch, nicht im Schnitt
    { ziel: { n: 20, m: 3 }, n: 20, m: 3, x: 0, y: -100 }, // kein Doppel-Ziel
    { n: 20, m: 1, x: 0, y: -50 },                  // ohne Ziel
  ];
  const b = roh(K.doppelBilanz(liste));
  assert.equal(b.versuche, 4);
  assert.equal(b.treffer, 1);
  assert.equal(b.daneben, 2);
  assert.equal(b.mitAbstand, 3);
  assert.equal(b.mm, Math.round((0 + 12 + 8) / 3), 'Schnitt über Treffer und Fehlwürfe mit Koordinate');
});

test('Doppel-Schnitt: nur Treffer ergibt 0 mm, alles ohne Koordinate ergibt keinen Wert', () => {
  const K = lade();
  assert.equal(K.doppelBilanz([{ ziel: D20, n: 20, m: 2, x: 0, y: -166 }]).mm, 0);
  const ohne = roh(K.doppelBilanz([{ ziel: D20, n: 0, m: 0 }, { ziel: D20, n: 5, m: 1, x: null, y: null }]));
  assert.equal(ohne.versuche, 2);
  assert.equal(ohne.mm, null, 'keine Kachel, wenn kein Versuch eine Koordinate hat');
  assert.equal(K.doppelBilanz([]).mm, null);
  assert.equal(K.doppelBilanz(null).versuche, 0);
});

test('Doppel-Schnitt: Bull-Doppel und Dart im Nachbarsegment', () => {
  const K = lade();
  const bull = { n: 25, m: 2 };
  const b = roh(K.doppelBilanz([{ ziel: bull, n: 25, m: 1, x: 10, y: 0 }, { ziel: bull, n: 25, m: 2, x: 2, y: 0 }]));
  assert.equal(b.mm, Math.round((10 - 6.35) / 2));
  const d = roh(K.doppelBilanz([{ ziel: D20, n: 1, m: 2, x: 52, y: -160 }])); // D1 liegt rechts neben D20
  assert.ok(d.mm > 10 && d.mm < 60, `Abstand zum D20 aus dem D1-Feld: ${d.mm}`);
});

// ---------- Wurftempo ----------
function wirf(K, liste, n, m, wer, t) { const v = liste.length; liste.push({ n, m, wer }); return K.tempoWurf(liste, v, t); }
// drei Aufnahmen: Dart 1 / 2 / 3 in ms nach „Brett frei“ bzw. nach dem Dart davor
const AUFNAHMEN = [[2000, 1600, 900], [2400, 1400, 1100], [3000, 2200, 1000]];
function spielen(K, liste, wer = 'Timo', start = 5000) {
  let t = start; AUFNAHMEN.forEach((a) => {
    K.tempoFrei(liste, t);
    a.forEach((ms, i) => { t += ms; wirf(K, liste, 20, i === 0 ? 3 : 1, wer, t); });
    t += 3000;
  });
  return t;
}

test('Tempo: Ø Sekunden je Dart und je Aufnahme, eine Nachkommastelle', () => {
  const K = lade(), L = [];
  K.tempoFrei(L, 0); wirf(K, L, 19, 1, 'Timo', 1000);      // erstes Dart des Spiels: ohne Brett-frei-Zeit, nicht gemessen
  const t = spielen(K, L);
  const b = roh(K.tempoBilanz(L));
  assert.ok(t > 0);
  assert.equal(b.wuerfe, 9);
  assert.equal(b.genug, true);
  assert.deepEqual(b.dart, [Math.round((2000 + 2400 + 3000) / 3 / 100) / 10, Math.round((1600 + 1400 + 2200) / 3 / 100) / 10, Math.round((900 + 1100 + 1000) / 3 / 100) / 10]);
  assert.equal(b.aufnahmen, 3);
  assert.equal(b.aufnahme, Math.round((4500 + 4900 + 6200) / 3 / 100) / 10);
  assert.equal(L[0].tempo, undefined, 'das erste Dart nach dem Spielstart trägt keinen Stempel');
});

test('Tempo: Dart 1 misst ab „Brett frei“, Dart 2 und 3 ab dem Dart davor', () => {
  const K = lade(), L = [];
  K.tempoFrei(L, 0); wirf(K, L, 20, 1, 'Timo', 500);
  K.tempoFrei(L, 10000);
  const a = roh(wirf(K, L, 20, 3, 'Timo', 12500)), b = roh(wirf(K, L, 5, 1, 'Timo', 14100)), c = roh(wirf(K, L, 1, 1, 'Timo', 15000));
  assert.deepEqual([a.pos, a.ms], [1, 2500]);
  assert.deepEqual([b.pos, b.ms], [2, 1600]);
  assert.deepEqual([c.pos, c.ms], [3, 900]);
  assert.equal(wirf(K, L, 5, 1, 'Timo', 15500), null, 'ein vierter Dart ohne Takeout hat keine Position');
});

test('Tempo: Bot-, Gegner- und getippte Würfe laufen nicht durch tempoWurf und unterbrechen die Kette', () => {
  const K = lade(), L = [];
  K.tempoFrei(L, 0); wirf(K, L, 20, 1, 'Timo', 500);
  K.tempoFrei(L, 1000);
  assert.equal(roh(wirf(K, L, 20, 1, 'Timo', 3000)).pos, 1);
  L.push({ n: 3, m: 1, wer: 'Bot' });                        // getippt oder Bot: nur in der Liste, nie gestempelt
  assert.equal(wirf(K, L, 19, 1, 'Timo', 4000), null, 'Dart nach einem Fremdwurf wird nicht gemessen');
  K.tempoFrei(L, 5000);
  L.push({ n: 7, m: 1, wer: 'Bot' }, { n: 8, m: 1, wer: 'Bot' }, { n: 9, m: 1, wer: 'Bot' });
  assert.equal(wirf(K, L, 20, 1, 'Timo', 20000), null, 'Dart 1 nach einem Bot-Zug zählt die Bot-Zeit nicht mit');
  assert.equal(L.filter((w) => w.wer === 'Bot' && w.tempo).length, 0);
});

test('Tempo: Rückgängig und Korrektur brechen die Kette, Füllwürfe (leer) stören nicht', () => {
  const K = lade(), L = [];
  K.tempoFrei(L, 0); wirf(K, L, 20, 1, 'Timo', 500);
  K.tempoFrei(L, 1000);
  wirf(K, L, 20, 1, 'Timo', 3000); wirf(K, L, 20, 1, 'Timo', 4000);
  L.pop();                                                   // Rückgängig
  assert.equal(wirf(K, L, 18, 1, 'Timo', 5000), null);
  K.tempoFrei(L, 6000);
  assert.equal(roh(wirf(K, L, 5, 1, 'Timo', 7000)).pos, 1);
  L.push({ leer: 1, wer: 'Timo' }, { leer: 1, wer: 'Timo' }); // Seiten füllen die Aufnahme mit leeren Würfen auf
  K.tempoFrei(L, 9000);
  assert.equal(roh(wirf(K, L, 5, 1, 'Timo', 10200)).ms, 1200, 'leere Füllwürfe zählen nicht als Vorgänger');
  const korr = L[L.length - 1]; korr.n = 20;                 // Seite ändert das Feld nachträglich (Korrektur)
  assert.equal(roh(K.tempoBilanz([korr])).wuerfe, 0, 'korrigierter Wurf geht nicht in die Auswertung');
  assert.equal(K.tempoWurf(L, L.length, 11000), null, 'kein neuer Wurf: nichts zu stempeln');
});

test('Tempo: Ausreißer über 60 s und Zeiten unter 0,2 s zählen nicht, zu wenig Daten ergeben nichts', () => {
  const K = lade(), L = [];
  K.tempoFrei(L, 0); wirf(K, L, 20, 1, 'Timo', 100);
  spielen(K, L);
  const ohne = roh(K.tempoBilanz(L));
  K.tempoFrei(L, 100000); wirf(K, L, 20, 1, 'Timo', 100000 + 61000); // 61 s bis Dart 1
  K.tempoFrei(L, 200000); wirf(K, L, 20, 1, 'Timo', 200000 + 150);   // 0,15 s: Sammelmeldung der Kamera
  const mit = roh(K.tempoBilanz(L));
  assert.equal(mit.wuerfe, ohne.wuerfe, 'beide Würfe fehlen in der Auswertung');
  assert.deepEqual(mit.dart, ohne.dart);
  assert.ok(L[L.length - 2].tempo.ms === 61000, 'der Stempel bleibt, die Auswertung filtert');

  const K2 = lade(), kurz = [];
  K2.tempoFrei(kurz, 0); wirf(K2, kurz, 20, 1, 'Timo', 100);
  K2.tempoFrei(kurz, 1000); wirf(K2, kurz, 20, 1, 'Timo', 3000); wirf(K2, kurz, 20, 1, 'Timo', 4000);
  const w = roh(K2.tempoBilanz(kurz));
  assert.equal(w.wuerfe, 2);
  assert.equal(w.genug, false, 'unter sechs Würfen wird nichts angezeigt');
  assert.equal(roh(K2.tempoBilanz([])).wuerfe, 0);
});

test('Tempo: Aufnahmedauer nur aus lückenlosen Ketten Dart 1 bis 3 eines Spielers', () => {
  const K = lade(), L = [];
  K.tempoFrei(L, 0); wirf(K, L, 20, 1, 'Timo', 100);
  spielen(K, L);
  K.tempoFrei(L, 100000);                                     // vierte Aufnahme nur mit zwei Darts (Checkout)
  wirf(K, L, 20, 1, 'Timo', 102000); wirf(K, L, 20, 1, 'Timo', 103000);
  const b = roh(K.tempoBilanz(L));
  assert.equal(b.aufnahmen, 3, 'die unvollständige Aufnahme zählt nicht');
  assert.equal(b.wuerfe, 11);
});

// ---------- Seiten ----------
test('Alle 15 Spielseiten melden Brett-frei und Kamera-Dart und rufen die Statistik-Kacheln genau einmal auf', () => {
  for (const s of SPIELSEITEN) {
    const html = lies(`${s}.html`), zaehle = (re) => (html.match(re) || []).length;
    assert.equal(zaehle(/Konto\.tempoFrei\(/g), 1, `${s}: tempoFrei`);
    assert.equal(zaehle(/Konto\.tempoWurf\(/g), 1, `${s}: tempoWurf`);
    assert.equal(zaehle(/Konto\.(statKacheln|statDoppelAbstand)\(/g), 1, `${s}: Kachel-Aufruf`);
  }
});
