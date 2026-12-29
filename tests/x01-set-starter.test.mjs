// x01 set starter: within a set the starter changes every leg; the first leg of a new set is started by the seat
// after the starter of the first leg of the previous set. The starter survives undo and a reload.
// Real page code in the stub-DOM harness (tests/seite-lauf.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const SPIELSTAND_JS = lies('assets/spielstand.js'), ONLINE_JS = lies('assets/online.js');
const ENDE = `\n;globalThis.__T={ dart, frageOk, aufnahmeEnde, zurueck, speichern, get runde(){return runde}, get dranIdx(){return dranIdx}, get legStarter(){return legStarter},
  get legNr(){return legNr}, set SATZ_REGEL(v){SATZ_REGEL=v}, get spielVorbei(){return spielVorbei}, pStat, get EINST(){return EINST}, setupZeigen };`;

function load(speicher = {}, suche = '', vorher = () => {}) {
  return ladeSeite({ datei: 'x01.html', pfad: '/x01', suche, ende: ENDE, speicher, elemente: { stat: element({ hidden: true }) },
    vorher: (f) => { vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }); vorher(f); } });
}
// Start 170 with single out: T20, T20, bull wins the leg. Two or three players, two legs per set.
function neuesMatch({ players, legs = 2, sets = 3 }, vorher) {
  const namen = Array.from({ length: players }, (_, i) => `P${i + 1}`);
  const gespeichert = { mit: namen.map((_, i) => i), profile: namen.map((name) => ({ name })),
    einst: { start: 170, out: 'single', inn: 'straight', legs, sets, setsWahl: sets, anwurf: 'reihe', bullRegel: 'pdc', botTempo: 1 } };
  const a = load({ 'tjx01.v1': JSON.stringify(gespeichert) }, '', vorher);
  a.klick('sLos');
  return a;
}
const checkout = (T) => { T.dart({ n: 20, m: 3 }); T.dart({ n: 20, m: 3 }); T.dart({ n: 25, m: 2 }); T.frageOk(); };
const fehlAufnahme = (T) => { for (let i = 0; i < 3; i++) T.dart({ n: 0, m: 0 }); T.aufnahmeEnde(true); };
// The seat at `sitz` wins the leg: the seats before it in the order of play miss their visit
function legGewinnt(T, sitz) {
  while (T.dranIdx !== sitz) fehlAufnahme(T);
  checkout(T);
}

for (const [players, erwartet] of [[2, [0, 1, 1, 0]], [3, [0, 1, 1, 2]]]) {
  test(`x01 ${players} players, 2 legs per set: starter of every leg ${erwartet.join(',')}`, opt, () => {
    const { T } = neuesMatch({ players });
    const starter = [T.legStarter];
    // set 1: seat 0 wins both legs; set 2 starts with the next seat after the first starter of set 1
    legGewinnt(T, 0); starter.push(T.legStarter);
    legGewinnt(T, 0); starter.push(T.legStarter);
    legGewinnt(T, T.legStarter); starter.push(T.legStarter);
    assert.deepEqual(starter, erwartet);
    assert.equal(T.dranIdx, T.legStarter, 'the starter throws first');
  });
}

test('x01: the set starter survives UNDO inside the new set', opt, () => {
  const { T } = neuesMatch({ players: 2 });
  legGewinnt(T, 0); legGewinnt(T, 0);
  assert.equal(T.legStarter, 1);
  T.dart({ n: 5, m: 1 }); T.zurueck();
  assert.equal(T.legStarter, 1);
  assert.equal(T.dranIdx, 1);
});

test('x01: the set starter survives a reload in the new set, the next leg continues the rotation', opt, () => {
  const a = neuesMatch({ players: 2 });
  legGewinnt(a.T, 0); legGewinnt(a.T, 0);
  a.T.dart({ n: 5, m: 1 });
  const b = load(a.ls);
  assert.equal(b.T.legStarter, 1);
  assert.equal(b.T.dranIdx, 1);
  b.T.zurueck();
  legGewinnt(b.T, 1);
  assert.equal(b.T.legStarter, 0, 'second leg of the set: the other seat throws first');
});

test('x01: the setup text names the set rotation only when sets are on', opt, () => {
  const a = load();
  const text = (sets) => { a.T.EINST.sets = sets; a.T.setupZeigen(); return a.elemente.sErkl.textContent; };
  assert.match(text(2), /Der Anwurf wechselt mit jedem Leg und mit jedem Set\./);
  assert.match(text(0), /Der Anwurf wechselt mit jedem Leg\./);
  assert.doesNotMatch(text(0), /jedem Set/);
});

// An online match stored under the old rule (version 1) goes on with it: the starter only alternates every leg, also across sets
test('x01: rule version 1 (old online matches) alternates the starter every leg, also across sets', opt, () => {
  const { T } = neuesMatch({ players: 2 });
  T.SATZ_REGEL = 1;
  const starter = [T.legStarter];
  legGewinnt(T, 0); starter.push(T.legStarter);
  legGewinnt(T, 0); starter.push(T.legStarter);
  legGewinnt(T, T.legStarter); starter.push(T.legStarter);
  assert.deepEqual(starter, [0, 1, 0, 1]);
});

// The page also loads online.js, which states a rule version for online matches. It must not reach a local game.
test('x01: a local game uses the new set rule whatever version online.js states for online matches', opt, () => {
  const { T } = neuesMatch({ players: 2 }, (f) => vm.runInContext(ONLINE_JS, f, { filename: 'assets/online.js' }));
  legGewinnt(T, 0); legGewinnt(T, 0);
  assert.equal(T.legStarter, 1);
});

// Set 1 is won 2:0 by seat 0, who also threw first: rule 1 lets seat 0 start the next set, rule 2 seat 1.
// An API version from before the rule versions sends no `regel` and plays rule 1.
for (const [regel, starter] of [[1, 0], [2, 1], [undefined, 0]]) {
  test(`x01 online: a match the server stores with rule ${regel} starts the next set with seat ${starter}`, opt, async () => {
    const id = 'a'.repeat(32), beimLaden = [];
    const check = [{ n: 20, m: 3 }, { n: 20, m: 3 }, { n: 25, m: 2 }], miss = [{ n: 1, m: 1 }, { n: 1, m: 1 }, { n: 1, m: 1 }];
    const match = { id, status: 'laeuft', ich: 0, spieler: [{ konto: 'a', anzeigename: 'A' }, { konto: 'b', anzeigename: 'B' }], regel, anwurf: 0, ereignis_nr: 3,
      einstellungen: { start: 170, out: 'double', inn: 'straight', legs: 2, sets: 2 },
      aufnahmen: [{ spieler: 0, darts: check }, { spieler: 1, darts: miss }, { spieler: 0, darts: check }] };
    const { T } = load({}, `?online=${id}`, (f) => {
      f.addEventListener = (typ, fn) => { if (typ === 'load') beimLaden.push(fn); };
      f.Online = { api: (methode, pfad) => (pfad === id ? Promise.resolve(match) : new Promise(() => {})) };   // the long poll stays open
    });
    beimLaden.forEach((fn) => fn());
    await new Promise((r) => setImmediate(r));
    assert.equal(T.runde[0].name, 'A', 'the match of the server is loaded');
    assert.equal(T.legNr, 3);
    assert.deepEqual([T.legStarter, T.dranIdx], [starter, starter]);
  });
}
