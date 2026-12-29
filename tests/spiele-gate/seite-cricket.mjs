// Page adapter for cricket.html, same shape as seite-x01.mjs.
// The page allows 2 to 8 players (start button handler returns below 2 or above 8), so a one-player game cannot be started by a user.
import { ladeSeite, element } from '../seite-lauf.mjs';
import { seededGlobals } from './zufall.mjs';
import { CRICKET_ZAHLEN } from './konfig.mjs';
import { bandSieger } from './band-seite.mjs';
import { wurfListen } from './statistik.mjs';

const ENDE = `;globalThis.__T={ get runde(){return runde}, get dranIdx(){return dranIdx}, get RUNDE(){return RUNDE}, get sieger(){return sieger},
  get G(){return G}, get gesperrt(){return gesperrt}, get EINST(){return EINST}, get spielLaeuft(){return spielLaeuft}, get korrOffen(){return korrOffen}, dart, zurueck, korrigieren, get TW(){return TW} };`;

const SPIELER_MIN = 2;
const SPIELER_MAX = 8;
const kopie = (d) => ({ n: d.n, m: d.m });

export function neuesSpiel(cfg, next) {
  const namen = Array.from({ length: cfg.players }, (_, i) => `P${i + 1}`);
  const seite = ladeSeite({
    datei: 'cricket.html', pfad: '/cricket', ende: ENDE, elemente: { stat: element({ hidden: true }) },
    speicher: {
      'tjcricket.v1': JSON.stringify({ mit: namen.map((_, i) => i), profile: namen.map((name) => ({ name, siege: 0 })) }),
      'tjcricket.einst': JSON.stringify({ variante: cfg.variant, limit: cfg.limit }),
    },
    fenster: seededGlobals(next),
  });
  if (!seite.klick('sLos')) throw new Error('start button handler missing');
  return neueSicht(seite);
}

function neueSicht(seite) {
  const T = seite.T;
  const taste = (id) => { if (!seite.klick(id)) throw new Error(`no click handler on ${id}`); };
  return {
    pruefeAufbau(cfg) {
      const E = T.EINST;
      const fehler = [];
      if (T.runde.length !== cfg.players) fehler.push(`players: wanted ${cfg.players}, page has ${T.runde.length}`);
      if (E.variante !== cfg.variant) fehler.push(`variant: wanted ${cfg.variant}, page has ${E.variante}`);
      if (+E.limit !== cfg.limit) fehler.push(`limit: wanted ${cfg.limit}, page has ${E.limit}`);
      if (!T.spielLaeuft) fehler.push('game not running');
      if (T.dranIdx !== 0 || T.RUNDE !== 1) fehler.push('player 1 does not start round 1');
      return fehler;
    },
    band: bandSieger(seite),
    statistik: () => ({ wuerfe: wurfListen(T.TW, T.runde.map((p) => p.name)) }),
    zustand() {
      return {
        marks: T.runde.map((p) => CRICKET_ZAHLEN.map((n) => p.marks[n] || 0)),
        points: T.runde.map((p) => p.punkte), round: T.RUNDE,
        winner: T.sieger ? T.runde.indexOf(T.sieger) : null, turn: T.dranIdx, darts: T.G.aufnahme.length, dartsThrown: T.runde.map((p) => p.st.darts),
      };
    },
    wurf(d) { T.dart(kopie(d)); },
    // OK / "visit done"; on an empty visit the button books three misses first (the caller logs them).
    weiter() { taste('btnNext'); },
    zurueck() { taste('btnUndo'); },
    korrigiereOffen(i, d) { T.korrigieren(i, kopie(d)); },
    korrOk() { if (T.korrOffen) taste('btnNext'); },   // OK closes the correction mode and checks for a win
  };
}
