// "Game shot!" is announced once per check. A check, a correction that takes it away, then BACK and OK gave the call twice in 121, 61 and random:
// BACK forgot that the check had been announced although the restored state asks the check question again. The real page code runs in the stub DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { rng } from './spiele-gate/zufall.mjs';
import * as leiter from './spiele-gate/seite-leiter170.mjs';
import * as zufall from './spiele-gate/seite-random.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ get G(){return G}, sitzung, dart, korrigieren, frageKorr, frageNachholen, set gameShotGesagt(v){ gameShotGesagt=v }, spiel, get gesperrt(){return gesperrt}, set gesperrt(v){ gesperrt=v }, get korrOffen(){return korrOffen} };`;
const MISS = { n: 0, m: 0, x: 0, y: -100 }, D20 = { n: 20, m: 2, x: 0, y: -100 }, D5 = { n: 5, m: 2, x: 0, y: -100 };

function lade(seite) {
  const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  const gesagt = [];
  s.fenster.CALLER = { sage: (text) => gesagt.push(text) };
  s.elemente.sLos.onclick();
  s.T.G.rest = s.T.G.startRest = 40;   // 40 left: D20 is the check
  s.gesagt = () => gesagt.filter((t) => String(t).startsWith('Game shot')).length;
  return s;
}

for (const seite of ['121', '61', 'leiter170', 'random']) {
  test(`${seite}: check, correction to a miss, BACK, OK: "Game shot!" once`, opt, () => {
    const s = lade(seite);
    s.T.dart({ ...D20 });
    assert.equal(s.T.spiel().offen?.art, 'check', 'the check question is open');
    s.T.frageKorr();
    s.T.korrigieren(0, { ...MISS });
    assert.ok(s.T.korrOffen, 'the correction is open');
    s.elemente.btnUndo.onclick();   // BACK takes the correction back: the check is there again
    assert.equal(s.T.spiel().offen?.art, 'check', 'the check question is asked again');
    s.elemente.btnNext.onclick();   // OK books the check
    assert.equal(s.gesagt(), 1, 'one call for one check');
  });
}

// A saved state that holds a visit with a check but no question (an old save, or a state BACK gave back without it): the page asks the question
// again, quietly. The call was made when the check fell, so OK must not announce it a second time.
for (const seite of ['121', '61', 'leiter170', 'random']) {
  test(`${seite}: a check restored without its question is asked quietly, OK does not announce it again`, opt, () => {
    const s = lade(seite);
    s.T.dart({ ...D20 });
    assert.equal(s.gesagt(), 1, 'the check is announced when it falls');
    s.T.spiel().offen = null; s.T.gesperrt = false;   // the state without the question
    s.T.gameShotGesagt = false;                      // as after a reload
    s.T.frageNachholen(true);
    assert.equal(s.T.spiel().offen?.art, 'check', 'the question is asked again');
    assert.equal(s.gesagt(), 1, 'asking again is quiet');
    s.elemente.btnNext.onclick();
    assert.equal(s.gesagt(), 1, 'OK does not announce the old check again');
  });
}

// The check only exists through a correction that is still open: nothing was announced yet, so BACK must not count it as announced.
for (const seite of ['121', '61', 'leiter170', 'random']) {
  test(`${seite}: miss, correct to a check, correct away, BACK, OK, OK: "Game shot!" once`, opt, () => {
    const s = lade(seite);
    s.T.dart({ ...MISS });
    s.T.korrigieren(0, { ...D20 });
    s.T.korrigieren(0, { ...D5 });
    s.elemente.btnUndo.onclick();
    s.elemente.btnNext.onclick();   // OK of the correction
    s.elemente.btnNext.onclick();   // answers the check
    assert.equal(s.gesagt(), 1, 'the check is announced once');
  });
}

// Miss, correct to a check, correct back to a miss, OK, BACK, OK: the check is booked once and must be announced once. BACK gives the state
// back in which nothing was announced yet; the page must not count the call as made. Also after a reload at the end, and against.
const FOLGE = (s) => {
  s.T.dart({ ...MISS });
  s.T.korrigieren(0, { ...D20 });
  s.T.korrigieren(0, { ...MISS });
  s.elemente.btnNext.onclick();   // OK of the correction: the attempt goes on with the miss
  s.elemente.btnUndo.onclick();   // BACK takes it out again: the visit with the check stands, nothing was announced
  s.elemente.btnNext.onclick();
};
for (const seite of ['121', '61', 'leiter170', 'random']) {
  test(`${seite}: miss, check by correction, miss by correction, OK, BACK, OK: one call for the one booked check`, opt, () => {
    const s = lade(seite);
    FOLGE(s);
    assert.equal(s.T.sitzung().checks, 1, 'one check booked');
    assert.equal(s.gesagt(), 1, 'one call');
  });
}

// The same sequence with two players against each other (every player has an attempt of his own): the first player plays, one call.
const GEGEN = {
  leiter170: { adapter: leiter, cfg: { mode: 'against', players: 2, from: 40, to: 40, onlyCheckable: 0, darts: 12, plus: 1, fail: 'stay' } },
  random: { adapter: zufall, cfg: { mode: 'against', players: 2, from: 40, to: 40, onlyCheckable: 0, darts: 12, rounds: 5 } },
};
for (const [seite, k] of Object.entries(GEGEN)) {
  test(`${seite}, two players against: miss, check by correction, miss by correction, OK, BACK, OK: one call`, opt, () => {
    const s = k.adapter.neuesSpiel(k.cfg, rng(1));
    let gesagt = 0;
    s.seite.fenster.CALLER = { sage: (text) => { if (String(text).startsWith('Game shot')) gesagt += 1; } };
    s.wurf({ ...MISS });
    s.korrigiereOffen(0, { ...D20 });
    s.korrigiereOffen(0, { ...MISS });
    s.weiter(); s.zurueck(); s.weiter();
    assert.equal(s.seite.T.sitzung().checks, 1, 'one check booked');
    assert.equal(gesagt, 1, 'one call');
  });
}
