// x01: a checkout is corrected into a bust and confirmed, then UNDO brings the checkout back.
// OK must win the leg exactly once: statistics, leg history and announcements are those of a game without the correction.
// Real page code in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, aufnahmeEnde, frageOk, frageKorr, korrigieren, zurueck, spiel, pStat, get runde(){return runde}, get dranIdx(){return dranIdx},
  get LEGLOG(){return LEGLOG}, get gesperrt(){return gesperrt}, get legNr(){return legNr} };`;

function neuesMatch() {
  const namen = ['P1', 'P2'];
  const gespeichert = { mit: [0, 1], profile: namen.map((name) => ({ name })),
    einst: { start: 170, out: 'single', inn: 'straight', legs: 2, sets: 0, setsWahl: 3, anwurf: 'reihe', bullRegel: 'pdc', botTempo: 1 } };
  const gesagt = [];
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE, speicher: { 'tjx01.v1': JSON.stringify(gespeichert) },
    elemente: { stat: element({ hidden: true }) }, fenster: { CALLER: { sage: (text) => gesagt.push(text), einbauen() {} } } });
  assert.ok(s.klick('sLos'));
  return { ...s, gesagt };
}
const wirf = (T, ...ds) => ds.forEach(([n, m]) => T.dart({ n, m }));
// P1 rests on 30, P2 missed: P1 is up with the checkout S10 S10 S10 (prompt open)
function bisZumCheckout(T) {
  wirf(T, [20, 3], [20, 3], [20, 1]); T.aufnahmeEnde(true);
  wirf(T, [0, 0], [0, 0], [0, 0]); T.aufnahmeEnde(true);
  wirf(T, [10, 1], [10, 1], [10, 1]);
  assert.equal(T.spiel().offen.art, 'check');
}
const stand = (a) => JSON.stringify({ stat: a.T.runde.map((p) => a.T.pStat(p)), log: a.T.LEGLOG, leg: a.T.legNr, dran: a.T.dranIdx });

test('x01: UNDO after a checkout was corrected into a bust brings the checkout back, OK wins the leg once', opt, () => {
  const ohne = neuesMatch(); bisZumCheckout(ohne.T); ohne.T.frageOk();
  const a = neuesMatch(); const T = a.T;
  bisZumCheckout(T);
  T.frageKorr(); T.korrigieren(0, { n: 20, m: 3 });   // 60 > 30: bust
  assert.equal(a.klick('btnNext'), true, 'OK closes the correction');
  assert.equal(T.spiel().offen.art, 'bust');
  T.frageOk();                                         // bust confirmed, P2 is up
  assert.equal(T.dranIdx, 1);
  T.zurueck();
  assert.equal(T.dranIdx, 0, 'back at P1');
  assert.equal(T.spiel().offen?.art, 'check', 'the checkout question is open again');
  const davor = a.gesagt.length;
  T.frageOk();
  assert.deepEqual(a.gesagt.slice(davor), ['Game shot!', 'Game on!'], 'one game shot call, then the next leg');
  assert.equal(T.LEGLOG.length, 1, 'the leg is booked once');
  assert.equal(T.pStat(T.runde[0]).legs, 1);
  assert.equal(T.pStat(T.runde[0]).checks, 1);
  assert.equal(T.legNr, 2, 'the next leg began once');
  assert.equal(T.dranIdx, 1, 'the other seat starts the next leg');
  assert.equal(stand(a), stand(ohne), 'same statistics as without the correction');
});
