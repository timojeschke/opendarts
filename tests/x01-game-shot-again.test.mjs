// x01: a check that a confirmed correction took away is over. When a second correction makes the visit a check again, it is announced again.
// The real page code runs in the stub DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const END = '\n;globalThis.__T={ get G(){return G}, spiel, dart, korrigieren, frageKorr, korrOk, get gesagt(){return gameShotGesagt} };';
const MISS = { n: 0, m: 0, x: 0, y: -100 }, D20 = { n: 20, m: 2, x: 0, y: -100 };

function checkedVisit() {
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: END, elemente: { stat: element({ hidden: true }) } });
  const said = [];
  s.fenster.CALLER = { sage: (text) => said.push(String(text)) };
  s.elemente.sLos.onclick();
  s.T.G.rest = s.T.G.startRest = 40;   // 40 left: D20 is the check
  s.T.dart({ ...D20 });
  s.T.frageKorr();
  const calls = () => said.filter((t) => t.startsWith('Game shot')).length;
  assert.equal(calls(), 1, 'the check is announced when it falls');
  return { ...s, calls };
}

test('x01: check, corrected to a miss with OK, corrected back to the check with OK: announced again', opt, () => {
  const s = checkedVisit();
  s.T.korrigieren(0, { ...MISS }); s.T.korrOk();
  assert.equal(s.calls(), 1, 'a miss is not announced');
  s.T.korrigieren(0, { ...D20 }); s.T.korrOk();
  assert.equal(s.T.spiel().offen?.art, 'check');
  assert.equal(s.calls(), 2, 'the new check is announced');
});

test('x01: a correction that keeps the check does not announce it again', opt, () => {
  const s = checkedVisit();
  s.T.korrigieren(0, { ...MISS });
  s.T.korrigieren(0, { ...D20 }); s.T.korrOk();   // the miss was never confirmed
  assert.equal(s.T.spiel().offen?.art, 'check');
  assert.equal(s.calls(), 1);
});

test('x01: after a won leg, a check made by a correction in the first visit of the next leg is announced', opt, () => {
  const einst = { mit: [0], profile: [{ name: 'P1' }], einst: { start: 170, out: 'double', inn: 'straight', legs: 3, sets: 0, anwurf: 'reihe' } };
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: END, speicher: { 'tjx01.v1': JSON.stringify(einst) },
    elemente: { stat: element({ hidden: true }) } });
  const said = [];
  s.fenster.CALLER = { sage: (text) => said.push(String(text)) };
  const calls = () => said.filter((t) => t.startsWith('Game shot')).length;
  const T20 = { n: 20, m: 3, x: 0, y: -100 }, BULL = { n: 25, m: 2, x: 0, y: -100 };   // 60 + 60 + 50 = 170
  s.elemente.sLos.onclick();
  s.T.dart({ ...T20 }); s.T.dart({ ...T20 }); s.T.dart({ ...BULL });
  s.elemente.btnNext.onclick();   // confirms the checkout, the next leg starts
  assert.equal(calls(), 1, 'the first leg is announced once');
  s.T.dart({ ...T20 }); s.T.dart({ ...T20 }); s.T.dart({ ...MISS }); s.T.korrigieren(2, { ...BULL }); s.T.korrOk();
  assert.equal(s.T.spiel().offen?.art, 'check');
  assert.equal(calls(), 2, 'the check of the second leg is announced');
});

// An online match: the server holds no visit yet, every reload replays what it holds and puts the darts of the running visit back.
function onlineMatch() {
  const id = 'a'.repeat(32), laden = [];
  const stand = { ich: 0, status: 'laeuft', regel: 2, einstellungen: { start: 170, out: 'double', inn: 'straight', legs: 3, sets: 0 },
    spieler: [{ anzeigename: 'P1', konto: 'p1' }, { anzeigename: 'P2', konto: 'p2' }], anwurf: 0, aufnahmen: [], ereignis_nr: 0 };
  const api = (method, path) => (path === id && method === 'GET' ? Promise.resolve(stand) : new Promise(() => {}));
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', suche: `?online=${id}`, ende: END, elemente: { stat: element({ hidden: true }) },
    vorher: (f) => { f.Online = { api }; f.addEventListener = (art, fn) => { if (art === 'load') laden.push(fn); }; } });
  const said = [];
  s.fenster.CALLER = { sage: (text) => said.push(String(text)) };
  const reload = async () => { laden.forEach((fn) => fn()); await new Promise(setImmediate); };
  return { ...s, reload, stand, calls: () => said.filter((t) => t.startsWith('Game shot')).length };
}

const T20 = { n: 20, m: 3, x: 0, y: -100 }, BULL = { n: 25, m: 2, x: 0, y: -100 };
async function onlineCheck() {
  const s = onlineMatch();
  await s.reload();
  s.T.dart({ ...T20 }); s.T.dart({ ...T20 }); s.T.dart({ ...BULL });
  assert.equal(s.calls(), 1, 'the check is announced');
  return s;
}

test('x01 online: a check that a reload brings back is not announced again, a new one after a correction is', opt, async () => {
  const s = await onlineCheck();
  await s.reload();
  assert.equal(s.T.spiel().offen?.art, 'check');
  assert.equal(s.calls(), 1);
  s.T.korrigieren(2, { ...MISS }); s.T.korrOk();
  s.T.korrigieren(2, { ...BULL }); s.T.korrOk();
  assert.equal(s.calls(), 2);
});

test('x01 online: a visit that begins with a reload holds no call of the one before', opt, async () => {
  const s = await onlineCheck();
  const missed = (spieler) => ({ spieler, darts: [MISS, MISS, MISS], check: false, bust: false, summe: 0, rest: 170 });
  s.stand.aufnahmen = [missed(0), missed(1)];   // another device of this player ended the visit, then the opponent threw
  await s.reload();
  assert.equal(s.T.spiel().aufnahme.length, 0);
  assert.equal(s.T.gesagt, false);
});
