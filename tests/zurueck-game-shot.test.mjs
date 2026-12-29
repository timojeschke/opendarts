// A bust that undo asks again must not use up the announcement of a later check: the caller says "Game shot" once for it.
// The real page code runs in the stub DOM (tests/seite-lauf.mjs); the caller is a recorder.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ get G(){return G}, dart, korrigieren, spiel, get gesperrt(){return gesperrt} };`;
const MISS = { n: 0, m: 0, x: 0, y: -100 };
const T20 = { n: 20, m: 3, x: 0, y: -100 }, D20 = { n: 20, m: 2, x: 0, y: -100 };

for (const seite of ['121', '61', 'leiter170', 'random']) {
  test(`${seite}: bust, correct, undo asks the bust again; a later check is still announced`, opt, () => {
    const s = ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
    const gesagt = [];
    s.fenster.CALLER = { sage: (text) => gesagt.push(text) };
    s.elemente.sLos.onclick();
    s.T.G.rest = s.T.G.startRest = 40;   // 40 left: T20 is a bust, D20 the check
    s.T.dart({ ...MISS });
    s.T.korrigieren(0, { ...T20 });
    s.T.korrigieren(0, { ...MISS });
    s.elemente.btnNext.onclick();   // OK of the correction
    s.elemente.btnUndo.onclick();
    assert.ok(s.T.spiel().offen && s.T.spiel().offen.art === 'bust' && s.T.gesperrt, 'undo asks the bust question again');
    s.elemente.btnNext.onclick();   // answers the bust
    s.T.G.rest = s.T.G.startRest = 40;
    s.T.dart({ ...MISS });
    s.T.korrigieren(0, { ...D20 });
    s.elemente.btnNext.onclick();   // OK of the correction: the check is asked
    assert.equal(s.T.spiel().offen?.art, 'check');
    assert.equal(gesagt.filter((t) => t.startsWith('Game shot')).length, 1, 'the check is announced once');
  });
}
