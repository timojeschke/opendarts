// Page adapter for x01.html: loads the real page script in a VM and offers the inputs a player has
// (dart, OK, back, correct) plus the page state in the flat shape of modelle.mjs.
// Set-up goes the way a reload does: saved player list and settings in localStorage, then the real start button handler.
import { ladeSeite, element } from '../seite-lauf.mjs';
import { seededGlobals } from './zufall.mjs';
import { bandSiegerX01 } from './band-seite.mjs';
import { wurfListen } from './statistik.mjs';

// Names handed out to the test. Top-level let/const of the page are not reachable from outside the VM script.
// The checkout hint search (vorschlagX) is a pure function of its arguments and the page calls it on every redraw;
// without a cache it takes most of the run time. The cache changes speed only, never a result. It is shared by all games of
// a run (every game loads the page anew), so each argument combination is searched once.
const VORSCHLAG_CACHE = new Map();
const ENDE = `;{ const orig = vorschlagX, cache = globalThis.__vorschlagCache;
  vorschlagX = function (rest, uebrig, out) { const k = rest + '|' + uebrig + '|' + out; if (!cache.has(k)) cache.set(k, orig(rest, uebrig, out)); return cache.get(k); }; }
globalThis.__T={ get runde(){return runde}, get dranIdx(){return dranIdx}, get legStarter(){return legStarter}, get legNr(){return legNr},
  get spielVorbei(){return spielVorbei}, get matchSieger(){return matchSieger}, get gesperrt(){return gesperrt}, get EINST(){return EINST},
  get UNDO(){return UNDO}, get korrOffen(){return korrOffen}, get spielLaeuft(){return spielLaeuft}, spiel, pStat, dart, frageOk, frageKorr, zurueck, korrigieren, letztesLeg, sitzung };`;

const kopie = (d) => ({ n: d.n, m: d.m });

export function neuesSpiel(cfg, next) {
  const namen = Array.from({ length: cfg.players }, (_, i) => `P${i + 1}`);
  const gespeichert = {
    mit: namen.map((_, i) => i),
    profile: namen.map((name) => ({ name })),
    einst: { start: cfg.start, out: cfg.out, inn: cfg.in, legs: cfg.legs, sets: cfg.sets, setsWahl: cfg.sets || 3, anwurf: 'reihe', bullRegel: 'pdc', botTempo: 1 },
  };
  const seite = ladeSeite({
    datei: 'x01.html', pfad: '/x01', ende: ENDE, elemente: { stat: element({ hidden: true }), stTitel: element({ children: [element(), element()] }) },
    speicher: { 'tjx01.v1': JSON.stringify(gespeichert) }, fenster: { ...seededGlobals(next), __vorschlagCache: VORSCHLAG_CACHE },
  });
  if (!seite.klick('sLos')) throw new Error('start button handler missing');
  return neueSicht(seite);
}

function neueSicht(seite) {
  const T = seite.T;
  const aufnahme = () => T.spiel();
  const aktuell = () => T.runde[T.dranIdx];
  // The last leg of the match ends with its dart: the model has the winner at once, the page after OK. Pressing OK is part of the dart,
  // unless the player presses KORRIGIEREN on that question instead (wurf with offenLassen, then korrigiereOffen).
  // gesperrt: the question is on the screen. A visit brought back by BACK can hold the question without showing it.
  const matchFrage = () => { const a = aufnahme(); return !!(T.gesperrt && a.offen && a.offen.art === 'check' && T.letztesLeg(aktuell())); };
  const schlussLeg = () => { if (matchFrage()) T.frageOk(); };
  const taste = (id) => { if (!seite.klick(id)) throw new Error(`no click handler on ${id}`); };

  return {
    // Proof that the dummy DOM did not just swallow the settings: read them back from the page.
    pruefeAufbau(cfg) {
      const E = T.EINST;
      const fehler = [];
      const soll = { players: cfg.players, start: cfg.start, out: cfg.out, inn: cfg.in, legs: cfg.legs, sets: cfg.sets };
      const ist = { players: T.runde.length, start: +E.start, out: E.out, inn: E.inn, legs: +E.legs, sets: +E.sets };
      for (const k of Object.keys(soll)) if (soll[k] !== ist[k]) fehler.push(`${k}: wanted ${soll[k]}, page has ${ist[k]}`);
      if (!T.spielLaeuft) fehler.push('game not running');
      if (T.runde.some((p) => T.pStat(p).rest !== cfg.start)) fehler.push('start score not set for every player');
      if (T.runde.some((p) => T.pStat(p).drin !== (cfg.in === 'straight'))) fehler.push('double-in flag wrong');
      if (T.dranIdx !== 0 || T.legStarter !== 0 || T.legNr !== 1) fehler.push('first thrower is not seat 0');
      return fehler;
    },
    band: bandSiegerX01(seite),
    zustand() {
      const cur = T.dranIdx, g = aufnahme();
      const winner = T.spielVorbei ? T.runde.indexOf(T.matchSieger) : null;
      // A bust visit keeps the remaining score of the visit start; an opening double of this visit is undone too (X-13).
      // The page books startDrin for a bust (aufnahmeEnde), so that is the opened state that counts.
      return {
        remaining: T.runde.map((p, i) => (i === cur ? g.rest : T.pStat(p).rest)),
        opened: T.runde.map((p, i) => (i === cur ? (g.bust ? g.startDrin : g.drin) : T.pStat(p).drin)),
        legs: T.runde.map((p) => T.pStat(p).legs), sets: T.runde.map((p) => T.pStat(p).sets),
        legStarter: T.legStarter, winner, turn: cur, darts: g.aufnahme.length,
      };
    },
    statistik() {
      return { wuerfe: wurfListen(T.sitzung().wuerfe, T.runde.map((p) => p.name)), darts: T.runde.map((p) => T.pStat(p).darts), punkte: T.runde.map((p) => T.pStat(p).punkte) };
    },
    matchFrage,
    wurf(d, offenLassen) { T.dart(kopie(d)); if (!offenLassen) schlussLeg(); },
    // OK / "visit done". With an empty visit the button books three misses first, so the caller logs them (see weiterEreignisse).
    weiter() { taste('btnNext'); },
    undoSteps: () => T.UNDO.length,
    // korrekturOffen: the engine still holds a correction open (partie.zurueckOffen)
    zurueck(korrekturOffen) {
      // A bust or check prompt blocks back; KORRIGIEREN opens it. Without anything to undo the prompt stays.
      if (aufnahme().offen && T.gesperrt && T.UNDO.length) T.frageKorr();
      T.zurueck();
      // BACK onto the dart that wins the match asks the question again. While correcting, that OK is not part of BACK: the player
      // can still correct on the question, or confirm with KORR-OK.
      if (!korrekturOffen) schlussLeg();
    },
    // A correction stays open until OK (the page allows several); OK is its own input and shows the check or bust prompt.
    korrigiereOffen(i, d) {
      // a dead KORRIGIEREN button leaves the question up: the player cannot correct, so no correction reaches the page
      if (aufnahme().offen && T.gesperrt) { T.frageKorr(); if (T.gesperrt) return; }
      T.korrigieren(i, kopie(d));
    },
    korrOk() {
      if (T.korrOffen) taste('btnNext');
      schlussLeg();
    },
  };
}
