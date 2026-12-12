// Logiktest 121.html: Checkout-Vorschlag und Feldberechnung laufen gegen den echten Skriptinhalt.
// Die reinen Funktionen werden aus dem Seitenskript ausgeschnitten und ohne DOM in einer VM ausgeführt.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, konstante, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('121.html')).map((s) => s.code).join('\n');
const quelle = [
  konstante(code, 'ORDER'), konstante(code, 'R'),
  funktion(code, 'feldAusMm'), funktion(code, 'wert'), funktion(code, 'istDoppel'), funktion(code, 'txt'),
  konstante(code, 'ALLE'), konstante(code, 'DOPPEL_PRIO'), funktion(code, 'vorschlag'),
].join('\n') + '\n({ ORDER, R, feldAusMm, wert, istDoppel, txt, vorschlag })';
const { ORDER, R, feldAusMm, wert, istDoppel, txt, vorschlag } = vm.runInNewContext(quelle);

const oben = (r) => feldAusMm(0, -r); // 20er-Segment liegt oben (y nach unten)

test('Scheibe: 20 Segmente, jede Zahl 1 bis 20 genau einmal', () => {
  assert.equal(ORDER.length, 20);
  assert.deepEqual([...ORDER].sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
});

test('Feld aus Koordinaten: Bull, 25, Single, Triple, Double, Miss', () => {
  assert.equal(txt(feldAusMm(0, 0)), 'Bull');
  assert.equal(wert(feldAusMm(0, 0)), 50);
  assert.equal(txt(feldAusMm(0, -10)), '25');
  assert.equal(wert(feldAusMm(0, -10)), 25);
  assert.equal(txt(oben(60)), '20');
  assert.equal(txt(oben(103)), 'T20');
  assert.equal(wert(oben(103)), 60);
  assert.equal(txt(oben(166)), 'D20');
  assert.equal(istDoppel(oben(166)), true);
  assert.equal(istDoppel(oben(60)), false);
  assert.equal(txt(oben(R.do + 1)), 'Miss');
  assert.equal(wert(oben(R.do + 1)), 0);
});

test('Feld aus Koordinaten: Nachbarsegmente folgen der Scheibenreihenfolge', () => {
  const winkel = (grad) => feldAusMm(100 * Math.sin(grad * Math.PI / 180), -100 * Math.cos(grad * Math.PI / 180));
  ORDER.forEach((zahl, i) => assert.equal(winkel(i * 18).n, zahl, `Segment ${i}`));
});

test('Vorschlag: direkter Doppel-Checkout', () => {
  assert.equal(vorschlag(40, 3).map(txt).join(' '), 'D20');
  assert.equal(vorschlag(50, 1).map(txt).join(' '), 'Bull');
  assert.equal(vorschlag(2, 1).map(txt).join(' '), 'D1');
});

test('Vorschlag: außerhalb 2 bis 170 gibt es keinen', () => {
  assert.equal(vorschlag(171, 3), null);
  assert.equal(vorschlag(1, 3), null);
  assert.equal(vorschlag(0, 3), null);
});

test('Vorschlag: 170 ist nur mit drei Darts möglich (T20 T20 Bull)', () => {
  assert.equal(vorschlag(170, 2), null);
  assert.equal(vorschlag(170, 3).map(txt).join(' '), 'T20 T20 Bull');
});

test('Vorschlag: bekannte nicht auscheckbare Restwerte bleiben null', () => {
  for (const rest of [169, 168, 166, 165, 163, 162, 159]) assert.equal(vorschlag(rest, 3), null, String(rest));
});

test('Vorschlag: für jeden Rest 2..170 stimmt Summe, Double-Out und Dartzahl', () => {
  for (let rest = 2; rest <= 170; rest++) {
    for (const uebrig of [1, 2, 3]) {
      const v = vorschlag(rest, uebrig);
      if (!v) continue;
      assert.ok(v.length <= uebrig, `${rest}/${uebrig}: zu viele Darts`);
      assert.equal(v.reduce((s, f) => s + wert(f), 0), rest, `${rest}/${uebrig}: Summe`);
      assert.ok(istDoppel(v.at(-1)), `${rest}/${uebrig}: letzter Dart kein Doppel`);
    }
  }
});

test('Vorschlag: 121 ist mit drei Darts checkbar (Startwert des Trainings)', () => {
  const v = vorschlag(121, 3);
  assert.ok(v && v.length === 3);
});

test('Vorschlag: Wege wie auf der Checkout-Tabelle, mit zweitem Weg', () => {
  const weg = (r, u, alt) => (vorschlag(r, u, alt) || []).map(txt).join(' ');
  assert.equal(weg(61, 3), 'T15 D8');
  assert.equal(weg(61, 3, true), '25 D18');
  assert.equal(weg(121, 3), 'T20 T15 D8');
  assert.equal(weg(80, 2, true), 'D20 D20');
  assert.equal(weg(72, 2, true), 'D16 D20');
  assert.equal(weg(40, 3, true), '');
});

test('Vorschlag: mit 3 Darts anders als mit 2 Darts', () => {
  const weg = (r, u) => (vorschlag(r, u) || []).map(txt).join(' ');
  assert.equal(weg(101, 2), 'T17 Bull');
  assert.equal(weg(101, 3), 'T20 9 D16');
  assert.equal(weg(110, 2), 'T20 Bull');
  assert.equal(weg(110, 3), 'T20 10 D20');
  assert.equal(weg(107, 3), 'T20 15 D16');
  assert.equal(weg(170, 3), 'T20 T20 Bull');
  assert.equal(weg(160, 3), 'T20 T20 D20');
  assert.equal(weg(130, 3), 'T20 T10 D20');
});

test('Vorschlag: Bull als Finish nur, wenn es der einzige Weg ist', () => {
  const istBull = (f) => f.n === 25 && f.m === 2;
  assert.equal(vorschlag(50, 1).map(txt).join(' '), 'Bull');
  for (let rest = 2; rest <= 170; rest++) for (const uebrig of [2, 3]) for (const alt of [false, true]) {
    const v = vorschlag(rest, uebrig, alt);
    if (!v || !v.some(istBull)) continue;
    assert.ok(!alt, `${rest}/${uebrig}: zweiter Weg mit Bull`);
    const ohne = uebrig === 2 ? [101, 104, 107, 110] : [161, 164, 167, 170];
    assert.ok(ohne.includes(rest), `${rest}/${uebrig}: Bull obwohl es anders geht`);
  }
});

test('Vorschlag: zweiter Weg ist immer gültig und anders als der erste', () => {
  for (let rest = 2; rest <= 170; rest++) for (const uebrig of [1, 2, 3]) {
    const a = vorschlag(rest, uebrig, true);
    if (!a) continue;
    assert.ok(a.length <= uebrig, `${rest}/${uebrig}`);
    assert.equal(a.reduce((s, f) => s + wert(f), 0), rest, `${rest}/${uebrig}: Summe`);
    assert.ok(istDoppel(a.at(-1)), `${rest}/${uebrig}: Doppel`);
    assert.notEqual(a.map(txt).join(' '), vorschlag(rest, uebrig).map(txt).join(' '), `${rest}/${uebrig}: gleich`);
  }
});

// Anforderung: Bei 121 durfte man unter 121 fallen (Untergrenze war fest 2).
test('121 fällt nie unter 121, 61 weiter bis 2: alle Untergrenzen nutzen VOR.min', () => {
  const vor = vm.runInNewContext('(' + code.match(/const VOR=(\{[^\n]*\})\[MODUS\];/)[1] + ')');
  assert.equal(vor['121'].min, 121);
  assert.equal(vor['61'].min, 2);
  assert.doesNotMatch(code, /Math\.max\(2,/);
  assert.equal(code.match(/Math\.max\(VOR\.min,/g).length, 1);   // nur noch die Zielberechnung nach Fehlversuch; Checkpoint-Plus/Minus im Setup, Profil-Normalisierung und Konto-Abgleich entfielen
});

// Neuladen mitten in der Session: Versuche, Quote und Verlauf gingen verloren
const sitz = vm.runInNewContext([konstante(code, 'SITZ_PAUSE'), funktion(code, 'sitzungWeiter')].join('\n') + '\n({ SITZ_PAUSE, sitzungWeiter })');
const gespeichert = (team, stand, sitzung = { start: 1000, versuche: 52, verlauf: [], wuerfe: [] }) => JSON.stringify({ team, stand, sitz: sitzung, gemeldet: 12 });

test('Session nach Neuladen: gleiche Runde innerhalb der Pause wird fortgesetzt', () => {
  const s = sitz.sitzungWeiter(gespeichert('Timo', 5000), 'Timo', 5000 + sitz.SITZ_PAUSE - 1);
  assert.equal(s.sitz.versuche, 52);
  assert.equal(s.gemeldet, 12);
});

for (const [fall, roh, team, jetzt] of [
  ['andere Runde', gespeichert('Timo', 5000), 'Timo\nLena', 6000],
  ['Pause zu lang', gespeichert('Timo', 5000), 'Timo', 5000 + 2 * 60 * 60 * 1000],
  ['Stand in der Zukunft', gespeichert('Timo', 9000), 'Timo', 5000],
  ['kaputter Speicher', '{kaputt', 'Timo', 6000],
  ['nichts gespeichert', null, 'Timo', 6000],
  ['Würfe fehlen', gespeichert('Timo', 5000, { start: 1000, verlauf: [] }), 'Timo', 6000],
]) test(`Session nach Neuladen: ${fall} beginnt neu`, () => assert.equal(sitz.sitzungWeiter(roh, team, jetzt), null));

test('Session nach Neuladen: Speicherinhalt wird zu Zahlen und Namen, kein HTML in den Verlauf', () => {
  const roh = gespeichert('Timo', 5000, { start: 1000, versuche: '<img src=x onerror=alert(1)>', verlauf: [{ z: '<b>1</b>', ok: 1, d: 6, t: 9, wer: 'Timo' }],
    wuerfe: [{ x: 1, y: 2, n: 20, m: 3, wer: 'Timo', rest: 122, ia: 0, check: true, tempo: { pos: 1, ms: '<i>', n: 20, m: 3 } }] });
  const { sitz: s } = sitz.sitzungWeiter(roh, 'Timo', 6000);
  assert.equal(s.versuche, 0);
  assert.deepEqual({ ...s.verlauf[0] }, { z: 0, ok: true, d: 6, t: 9, wer: 'Timo' });
  assert.equal(s.wuerfe[0].tempo.ms, 0);
  assert.equal(s.wuerfe[0].check, true);
});

// Anforderung: Bei 61 arbeitet man nicht mit Checkpoints, man fällt auch unter 61.
test('61 ohne Checkpoint: Fehlversuch geht unter 61, kein neuer Checkpoint; 121 behält ihn', () => {
  const vor = vm.runInNewContext('(' + code.match(/const VOR=(\{[^\n]*\})\[MODUS\];/)[1] + ')');
  assert.equal(vor['61'].cp, false);
  assert.equal(vor['121'].cp, true);
  assert.match(code, /const teamCp=\(\)=>!VOR\.cp\?VOR\.start:/);
  assert.match(code, /if\(VOR\.cp&&ok&&s\.benutzt<=3/);
  assert.match(code, /Math\.max\(VOR\.min,VOR\.cp\?teamCp\(\):0,s\.ziel-E\(\)\.minus\)/);
  assert.match(code, /classList\.toggle\('ohne-cp',!VOR\.cp\)/);
});
