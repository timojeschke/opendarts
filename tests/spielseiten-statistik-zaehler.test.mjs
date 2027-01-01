// Counters of the statistics that must count once: a win in the profile (killer, baseball, shanghai, atc) and the per-seat counters of atc and shanghai.
// A doubled counter showed in no gate stage and in no earlier page test. The real page code runs in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { neuesSpiel, setze } from './cricket-seite.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const KEYS = { killer: 'tjkiller.v1', baseball: 'tjbaseball.v1', shanghai: 'tjshanghai.v1', atc: 'tjatc.v1' };
const ENDE = `\n;globalThis.__T={ get G(){return G}, get runde(){return runde}, get dranIdx(){return dranIdx}, set dranIdx(v){dranIdx=v}, set AUSLOS(v){ if(typeof AUSLOS!=='undefined') AUSLOS=v },
  dart, zurueck, botStopp, pruefeSieg, get GS(){return typeof GS==='undefined'?null:GS}, get sieger(){return sieger} };`;

// The game started with the default seats plus one bot; seat 0 is human.
function start(page) {
  const s = ladeSeite({ datei: `${page}.html`, pfad: `/${page}`, ende: ENDE, elemente: { stat: element({ hidden: true }) } });
  s.elemente.sBot.onclick();
  s.elemente.sLos.onclick();
  s.T.AUSLOS = null; s.T.botStopp();
  assert.ok(s.T.runde.length >= 2, 'at least two seats');
  assert.ok(!s.T.runde[0].bot, 'seat 0 is the human');
  return s;
}
const siege = (s, page) => JSON.parse(s.ls[KEYS[page]]).profile.map((p) => p.siege);

// Brings the game to the point where the page decides it for seat 0.
const ENTSCHEIDEN = {
  killer: (T) => { T.runde.slice(1).forEach((p) => { p.raus = true; }); },
  baseball: (T) => { T.GS.ende = true; T.runde[0].s.total = 7; },
  shanghai: (T) => { T.runde[0].s.shanghai = true; },
  atc: (T) => { T.runde[0].s.fertig = 14; },
};

for (const page of Object.keys(ENTSCHEIDEN)) {
  test(`${page}: a win counts once in the profile of the winner`, opt, () => {
    const s = start(page);
    ENTSCHEIDEN[page](s.T);
    s.T.pruefeSieg();
    assert.equal(s.T.sieger, null, 'the question first');
    assert.deepEqual(siege(s, page), [0, 0]);
    s.klick('btnNext');   // OK
    assert.equal(s.T.sieger, s.T.runde[0]);
    assert.deepEqual(siege(s, page), [1, 0]);
  });

  test(`${page}: a win counts once, also when BACK was used earlier in the game`, opt, () => {
    const s = start(page);
    s.T.dart({ n: 1, m: 1, x: 10, y: -90 });
    s.T.zurueck();
    ENTSCHEIDEN[page](s.T);
    s.T.pruefeSieg();
    assert.equal(s.T.sieger, null, 'the question first');
    assert.deepEqual(siege(s, page), [0, 0]);
    s.klick('btnNext');   // OK
    assert.equal(s.T.sieger, s.T.runde[0]);
    assert.deepEqual(siege(s, page), [1, 0]);
  });
}

test('cricket: a win counts once, also when BACK was used earlier in the game', opt, () => {
  const s = neuesSpiel(2, 'cut'), T = s.T;
  setze(T.runde[0], { offen: [19], punkte: 0, marks: { 19: 2 } });
  setze(T.runde[1], { offen: [19], punkte: 20 });
  T.dart({ n: 1, m: 1 });
  T.zurueck();
  T.dart({ n: 19, m: 1 });
  assert.equal(T.sieger, T.runde[0]);
  assert.deepEqual(JSON.parse(s.ls['tjcricket.v1']).profile.map((p) => p.siege), [1, 0]);
});

test('atc: every dart counts once in the darts of the seat and once in the darts per number', opt, () => {
  const { T } = start('atc');
  const p = T.runde[0], ziel = T.GS.folge[0];
  T.dart({ n: ziel, m: 1, x: 0, y: 0 });
  T.dart({ n: ziel === 20 ? 19 : 20, m: 1, x: 5, y: -100 });
  const summe = () => Object.values(p.s.proZahl).reduce((a, b) => a + b, 0);
  assert.equal(p.s.darts, 2);
  assert.equal(summe(), 2, 'one entry per dart');
  assert.equal(p.s.proZahl[ziel], 1, 'the dart on the first target counts once for it');
  T.zurueck();
  assert.equal(p.s.darts, 1);
  assert.equal(summe(), 1, 'BACK takes the dart out of the darts per number');
});

test('shanghai: a single counts once, BACK takes it out again', opt, () => {
  const { T } = start('shanghai');
  const p = T.runde[0], r = T.GS.runde;
  T.dart({ n: r, m: 1, x: 0, y: 0 });
  assert.deepEqual([p.s.s, p.s.d, p.s.t], [1, 0, 0]);
  T.dart({ n: r, m: 2, x: 0, y: 0 });
  assert.deepEqual([p.s.s, p.s.d, p.s.t], [1, 1, 0]);
  T.zurueck();
  assert.deepEqual([p.s.s, p.s.d, p.s.t], [1, 0, 0]);
  T.zurueck();
  assert.deepEqual([p.s.s, p.s.d, p.s.t], [0, 0, 0]);
});
