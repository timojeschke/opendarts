// The button "visit done" with one or two darts counts the missing darts as misses, exactly like the takeout of the board
// (and like x01 with aufnahmeEnde(true)): number of darts and throw list (statistics) of both ways agree.
// The button does not remember the visit for BACK (FUELL stays empty) and holds nothing: no OK between the visit and the turn or the game end.
// The real page code runs in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const PAGES = ['atc', 'killer', 'shanghai', 'baseball', 'cricket'];
const ENDE = `\n;globalThis.__T={ get G(){return G}, get runde(){return runde}, get dranIdx(){return dranIdx}, set dranIdx(v){dranIdx=v}, set AUSLOS(v){ if(typeof AUSLOS!=='undefined') AUSLOS=v },
  bmZustand, bmUebernehmen, zurueck, dart, botStopp, set BOTS(v){BOTS=v}, set boardDa(v){boardDa=v}, get GS(){return typeof GS==='undefined'?null:GS}, get sieger(){return sieger},
  get TW(){return typeof TW==='undefined'?null:TW}, get WUERFE(){return typeof WUERFE==='undefined'?null:WUERFE},
  get SIEGWARTET(){return typeof SIEGWARTET==='undefined'?undefined:SIEGWARTET}, get FUELL(){return FUELL}, get LETZTE(){return LETZTE}, get EINST(){return EINST} };`;
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const S20 = wurf('S20', 20, 1), S5 = wurf('S5', 5, 1);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });

// One human and one bot (atc, killer, shanghai, baseball, cricket all need the bot for a second seat); solo: the human alone (not killer, not cricket)
function start(page, { solo = false, kamera = false } = {}) {
  const s = ladeSeite({ datei: `${page}.html`, pfad: `/${page}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  const T = s.T;
  if (!solo) T.BOTS = [{ id: 1, stufe: 50, name: 'BOT 50+' }];
  if (kamera) { T.boardDa = true; T.bmUebernehmen(zustand([])); }
  s.elemente.sLos.onclick();
  T.AUSLOS = null; T.botStopp();
  return { s, T };
}
const wuerfe = (T) => (T.TW || T.WUERFE).length;
// Darts counted for seat 0: the counter of the page where it has one, otherwise only the throw list
const dartZaehler = (T) => { const p = T.runde[0], n = p.s?.darts ?? p.st?.darts; return typeof n === 'number' ? n : null; };
const dartsEin = (T, liste) => liste.forEach((f) => T.dart({ ...f }));
const EINS = [{ n: 1, m: 1, x: 10, y: -90 }, { n: 5, m: 1, x: -30, y: -80 }];

for (const page of PAGES) {
  for (const anzahl of [1, 2]) {
    test(`${page}: the button with ${anzahl} dart(s) counts the missing darts as misses, like the takeout`, opt, () => {
      const a = start(page);
      dartsEin(a.T, EINS.slice(0, anzahl));
      a.s.klick('btnNext');
      assert.equal(a.T.dranIdx, 1, 'the turn passed');
      assert.equal(wuerfe(a.T), 3, 'three darts in the throw list: the missing ones are misses');
      assert.equal(a.T.FUELL, null, 'the button does not mark the visit as filled by the board');
      assert.equal(a.T.LETZTE, null, 'BACK does not reopen a visit the player closed by the button');

      const b = start(page, { kamera: true });
      b.T.bmZustand(zustand([S20, S5].slice(0, anzahl)));
      b.T.bmZustand(zustand([], 'Takeout'));
      assert.equal(b.T.dranIdx, 1, 'the takeout passed the turn as well');
      assert.equal(wuerfe(b.T), wuerfe(a.T), 'throw list: button and takeout count the same');
      assert.equal(dartZaehler(b.T), dartZaehler(a.T), 'number of darts: button and takeout count the same');
      if (dartZaehler(a.T) !== null) assert.equal(dartZaehler(a.T), 3);
    });
  }

  test(`${page}: the button on a full visit and on an empty one still books three darts`, opt, () => {
    const voll = start(page);
    dartsEin(voll.T, [...EINS, { n: 3, m: 1, x: 1, y: 100 }]);
    voll.s.klick('btnNext');
    assert.equal(wuerfe(voll.T), 3);
    const leer = start(page);
    leer.s.klick('btnNext');
    assert.equal(wuerfe(leer.T), 3, 'an empty visit: three misses, as before');
    assert.equal(leer.T.dranIdx, 1);
  });
}

// Solo game in its last round: the button ends the game at once, no hold until OK (the hold belongs to the takeout of the board only).
for (const [page, setzeLetzte] of [['shanghai', (T) => { T.GS.runde = +T.EINST.runden; }], ['baseball', (T) => { T.GS.inning = 9; }]]) {
  test(`${page}: the button with one dart in the last round ends the game without a hold`, opt, () => {
    const { s, T } = start(page, { solo: true });
    setzeLetzte(T);
    T.dart({ ...EINS[0] });
    s.klick('btnNext');
    assert.equal(T.SIEGWARTET, false, 'no hold');
    assert.ok(T.sieger, 'the game is over');
  });
}
