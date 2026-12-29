// An old saved state can hold a visit that decided its attempt but no question (it was saved after an undo that gave the visit back
// without one). After a reload the page asks the question, and OK books the attempt: a check counts as a check.
// The real page code runs in the stub DOM (tests/seite-lauf.mjs); the saved state is the one the page wrote, changed to that situation.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const ENDE = `\n;globalThis.__T={ dart, frageOk, spiel, sitzung, get gesperrt(){return gesperrt} };`;
const SPIELSTAND_JS = lies('assets/spielstand.js');
const laden = (page, speicher = {}) => ladeSeite({
  datei: `${page}.html`, pfad: `/${page}`, ende: ENDE, elemente: { stat: element({ hidden: true }) }, speicher,
  vorher: (f) => { vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }); },
});
const D20 = { n: 20, m: 2, x: 0, y: -100 }, T20 = { n: 20, m: 3, x: 0, y: -100 };

// The stored state of a game with one dart thrown, with the visit replaced: target 40, the given darts, the given rest, no question.
function altenStand(page, { aufnahme, rest, bust, benutzt }) {
  const a = laden(page);
  a.elemente.sLos.onclick();
  a.T.dart({ n: 1, m: 1, x: 10, y: -90 });
  const key = Object.keys(a.ls).find((k) => k.startsWith('od-spiel-v1-'));
  const o = JSON.parse(a.ls[key]);
  const g = { ziel: 40, rest, benutzt, aufnahme, startRest: 40, bust, liste: [] };
  o.state.g = g;
  if (o.state.gr) o.state.gr = o.state.gr.map(() => ({ ...g }));
  o.state.sitz.wuerfe = aufnahme.map((f) => ({ ...f, nah: 0, wer: 'Spieler 1', rest: 40, ia: 0 }));
  return { ...a.ls, [key]: JSON.stringify(o) };
}

for (const page of ['121', 'leiter170', 'random']) {
  test(`${page}: a saved check visit without its question asks it after the reload; OK books the check`, opt, () => {
    const b = laden(page, altenStand(page, { aufnahme: [D20], rest: 0, bust: false, benutzt: 1 }));
    assert.equal(b.T.spiel().offen?.art, 'check', 'the check question is asked');
    assert.equal(b.T.gesperrt, true, 'the page waits for the answer');
    b.T.frageOk();
    assert.equal(b.T.sitzung().checks, 1, 'the check counts');
    assert.equal(b.T.sitzung().versuche, 1, 'one attempt');
  });
  test(`${page}: a saved bust visit without its question asks it after the reload`, opt, () => {
    const b = laden(page, altenStand(page, { aufnahme: [T20], rest: 40, bust: true, benutzt: 3 }));
    assert.equal(b.T.spiel().offen?.art, 'bust', 'the bust question is asked');
    assert.equal(b.T.gesperrt, true);
  });
}
