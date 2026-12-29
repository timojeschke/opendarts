// The last attempt dart is a miss, OK fills the visit and ends the attempt (question "not checked", opened by the filling).
// Correct the dart, undo, correct again: the second correction takes the filled-in darts back as the first one did.
// The real page code runs in the stub DOM (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, korrigieren, frageKorr, spiel, get gesperrt(){return gesperrt}, get korrOffen(){return korrOffen}, get EINST(){return EINST} };`;
const MISS = { n: 0, m: 0, x: 0, y: -100 };
const SPIELE = {
  121: { darts: 4, dartsHoch: 4 },   // one dart fewer than the limit: the miss alone does not end the attempt, the filling does
  61: { darts: 3, dartsHoch: 3 },
  leiter170: { von: 2, bis: 2, nurCheck: 0, darts: 3 },
  random: { von: 2, bis: 2, nurCheck: 0, darts: 3, modus: 'zusammen' },
};

for (const [seite, einst] of Object.entries(SPIELE)) {
  test(`${seite}: correct after the filling, undo, correct again takes the filled-in darts back again`, opt, () => {
    const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
    Object.assign(s.T.EINST, einst);
    s.elemente.sLos.onclick();
    s.T.dart({ ...MISS });
    s.elemente.btnNext.onclick();
    assert.ok(s.T.spiel().offen && s.T.gesperrt, 'the filling ended the attempt and asks its question');
    assert.equal(s.T.spiel().benutzt, 3);
    s.T.frageKorr();
    s.T.korrigieren(0, { ...MISS });
    assert.equal(s.T.spiel().benutzt, 1, 'the first correction takes the filled-in darts back');
    s.elemente.btnUndo.onclick();
    assert.equal(s.T.spiel().benutzt, 3, 'undo gives the filling back');
    assert.ok(s.T.spiel().offen && s.T.gesperrt, 'with its question');
    s.T.frageKorr();
    s.T.korrigieren(0, { ...MISS });
    assert.equal(s.T.spiel().benutzt, 1, 'the second correction takes them back too');
  });
}
