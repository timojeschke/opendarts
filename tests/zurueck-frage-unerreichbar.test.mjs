// Undo onto a visit that ends the attempt because the target is out of reach with the darts left (not a check, not a bust, not the last dart).
// The question of the failed attempt comes back; throwing on is refused until OK. The real page code runs in the stub DOM (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, korrigieren, spiel, get gesperrt(){return gesperrt}, get korrOffen(){return korrOffen}, get EINST(){return EINST} };`;
const W = (n, m) => ({ n, m, x: 0, y: -100 });
const MISS = W(0, 0);
// 3 darts per attempt. 121: 50 are left after two darts, one dart (the bull) reaches it; 49 does not. Else target 61: 40 are left after T7 and a miss, D20 reaches it; 39 does not.
const SPIELE = {
  121: { einst: { darts: 3, dartsHoch: 3 }, wuerfe: [W(20, 3), W(11, 1)], korr: [1, W(12, 1)], zurueck: W(11, 1) },
  61: { einst: { darts: 3, dartsHoch: 3 }, wuerfe: [W(7, 3), MISS], korr: [1, W(1, 1)], zurueck: MISS },
  leiter170: { einst: { von: 61, bis: 61, nurCheck: 0, darts: 3 }, wuerfe: [W(7, 3), MISS], korr: [1, W(1, 1)], zurueck: MISS },
  random: { einst: { von: 61, bis: 61, nurCheck: 0, darts: 3, modus: 'zusammen' }, wuerfe: [W(7, 3), MISS], korr: [1, W(1, 1)], zurueck: MISS },
};

for (const [seite, k] of Object.entries(SPIELE)) {
  test(`${seite}: undo onto a visit that is out of reach asks the question again`, opt, () => {
    const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
    Object.assign(s.T.EINST, k.einst);
    s.elemente.sLos.onclick();
    for (const d of k.wuerfe) s.T.dart({ ...d });
    assert.ok(!s.T.spiel().offen, 'the target is still in reach: no question');
    s.T.korrigieren(k.korr[0], { ...k.korr[1] });
    s.T.korrigieren(k.korr[0], { ...k.zurueck });
    s.elemente.btnNext.onclick();   // OK of the correction
    assert.ok(!s.T.spiel().offen && !s.T.gesperrt, 'back in reach: still no question');
    s.elemente.btnUndo.onclick();
    assert.ok(s.T.spiel().offen && s.T.gesperrt, 'the out-of-reach visit has its question again');
    const darts = s.T.spiel().aufnahme.length;
    s.T.dart({ ...MISS });
    assert.equal(s.T.spiel().aufnahme.length, darts, 'no dart is taken while the question is open');
  });
}
