// x01: what the page books for the statistics. The throw list of the session (double rate, hit maps) holds exactly the booked darts
// after every correction, OK and BACK; a bust counts three darts. Also the highest finish and the question BACK asks again. Real page code in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ get EINST(){return EINST}, dart, aufnahmeEnde, frageKorr, korrigieren, zurueck, frageOk, spiel, sitzung, coQuote, pStat, get runde(){return runde} };`;
const MISS = [0, 0];

// P1 has thrown T20 T20 S10 and stands on 40, P2 has missed, P1 is up again
function onForty() {
  const namen = ['P1', 'P2'];
  const gespeichert = { mit: [0, 1], profile: namen.map((name) => ({ name })),
    einst: { start: 170, out: 'double', inn: 'straight', legs: 1, sets: 0, setsWahl: 3, anwurf: 'reihe', bullRegel: 'pdc', botTempo: 1 } };
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE, speicher: { 'tjx01.v1': JSON.stringify(gespeichert) },
    elemente: { stat: element({ hidden: true }) } });
  assert.ok(s.klick('sLos'));
  wirf(s.T, [20, 3], [20, 3], [10, 1]); s.T.aufnahmeEnde(true);
  wirf(s.T, MISS, MISS, MISS); s.T.aufnahmeEnde(true);
  return s;
}
const wirf = (T, ...ds) => ds.forEach(([n, m]) => T.dart({ n, m }));
// the throw list of P1 without the first visit
const visit = (T) => JSON.parse(JSON.stringify(T.sitzung().wuerfe)).filter((w) => w.wer === 'P1').slice(3);   // plain objects of this realm
const short = (T) => visit(T).map((w) => ({ dart: `${w.n}x${w.m}`, rest: w.rest, ia: w.ia, check: !!w.check }));
const rate = (T) => { const { fd, tr } = T.coQuote(visit(T)); return `${tr}/${fd}`; };
const ok = (s) => assert.equal(s.klick('btnNext'), true, 'OK closes the correction');

test('x01: three MISS, dart 1 corrected to D20 and then to S5: the list holds the S5 only, double rate 0/1', opt, () => {
  const s = onForty(); const T = s.T;
  wirf(T, MISS, MISS, MISS);
  T.korrigieren(0, { n: 20, m: 2 });
  assert.deepEqual(short(T), [{ dart: '20x2', rest: 40, ia: 0, check: true }], 'after the first correction');
  T.korrigieren(0, { n: 5, m: 1 });
  ok(s);
  assert.deepEqual(short(T), [{ dart: '5x1', rest: 40, ia: 0, check: false }], 'after the second correction and OK');
  assert.equal(rate(T), '0/1');
});

test('x01: a corrected dart updates the score before every later dart, BACK brings the old list back', opt, () => {
  const s = onForty(); const T = s.T;
  wirf(T, [1, 1], [1, 1]);
  const before = JSON.stringify(visit(T));
  T.korrigieren(0, { n: 3, m: 1 });
  ok(s);
  assert.deepEqual(short(T), [{ dart: '3x1', rest: 40, ia: 0, check: false }, { dart: '1x1', rest: 37, ia: 1, check: false }]);
  T.zurueck();
  assert.equal(JSON.stringify(visit(T)), before);
});

test('x01: a correction into a bust drops the later darts from the list, BACK brings them back', opt, () => {
  const s = onForty(); const T = s.T;
  wirf(T, [1, 1], [1, 1], [1, 1]);
  T.korrigieren(1, { n: 20, m: 3 });   // 39 - 60: bust at dart 2
  ok(s);
  assert.deepEqual(short(T).map((w) => w.dart), ['1x1', '20x3']);
  T.frageKorr();
  T.zurueck();
  assert.deepEqual(short(T).map((w) => w.dart), ['1x1', '1x1', '1x1']);
});

test('x01: a bust with one or with two darts books three darts and no points', opt, () => {
  for (const darts of [[[20, 3]], [[1, 1], [20, 3]]]) {
    const s = onForty(); const T = s.T;
    const booked = () => { const p = T.pStat(T.runde[0]); return [p.darts, p.punkte]; };
    const [vorher, punkte] = booked();
    wirf(T, ...darts);
    T.frageOk();
    assert.deepEqual(booked(), [vorher + 3, punkte], `bust with ${darts.length} dart(s)`);
  }
});

test('x01: BACK onto a visit that a correction had ended asks the bust question again', opt, () => {
  const s = onForty(); const T = s.T;
  wirf(T, [1, 1], [1, 1], [1, 1]);
  T.korrigieren(1, { n: 20, m: 3 });   // bust at dart 2, no question before OK
  T.korrigieren(0, { n: 2, m: 1 });    // second correction: its undo step holds the bust visit without a question
  ok(s);
  T.frageKorr();                       // KORRIGIEREN on the question, then BACK takes back the second correction
  T.zurueck();
  assert.equal(T.spiel().offen?.art, 'bust');
});

test('x01: the highest finish stays when a later leg is checked out with less', opt, () => {
  const s = onForty(); const T = s.T;
  T.EINST.legs = 3;
  const finish = () => T.pStat(T.runde[0]).hochCo;
  wirf(T, [20, 2]); T.frageOk();                                // leg 1: P1 finishes 40
  assert.equal(finish(), 40);
  wirf(T, MISS, MISS, MISS); T.aufnahmeEnde(true);              // leg 2 starts with P2
  wirf(T, [20, 3], [20, 3], [18, 1]); T.aufnahmeEnde(true);     // P1: 170 - 138 = 32
  wirf(T, MISS, MISS, MISS); T.aufnahmeEnde(true);
  wirf(T, [16, 2]); T.frageOk();                                // leg 2: P1 finishes 32
  assert.equal(T.pStat(T.runde[0]).legsGewonnen, 2);
  assert.equal(finish(), 40);
});
