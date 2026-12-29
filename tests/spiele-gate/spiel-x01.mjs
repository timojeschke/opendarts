// Description of x01 for the gate: what is compared, how the model state becomes the flat shape, which options and
// which page adapter belong to it. The gate engine knows no game by name; everything game-specific is here.
import { konfigX01, optionenX01, STARTS, OUTS, INS, X01_SPIELER } from './konfig.mjs';
import { waehleX01, MODI_X01 } from './lenker-x01.mjs';
import { FEHLER_X01, KEINE_FEHLER_X01 } from './fehler-x01.mjs';
import { bilanzX01, sollX01 } from './statistik.mjs';

export default {
  game: 'x01',
  adapter: () => import('./seite-x01.mjs'),
  // Fields the sheet defines at every moment. After the game is decided "who throws next" and "darts in the visit" are not defined (X-19).
  felder: ['remaining', 'opened', 'legs', 'sets', 'legStarter', 'winner', 'turn', 'darts'],
  nurLaufend: ['turn', 'darts'],
  // Fields the example files state ("darts" is not stated: it only counts darts inside a visit).
  s1Felder: ['remaining', 'opened', 'legs', 'sets', 'legStarter', 'winner', 'turn'],
  beendet: (s) => s.winner !== null,
  endeAktionen: true,
  bandSoll: (z) => z.winner ?? null,
  flach: (s) => ({ remaining: s.remaining, opened: s.opened, legs: s.legs, sets: s.sets, legStarter: s.legStarter, winner: s.winner, turn: s.turn, darts: s.darts }),
  // The page keeps an undo step per dart and correction; a won leg drops them (see partie.mjs).
  undo: 'schritt',
  bilanz: bilanzX01, statistikSoll: sollX01,   // booked darts, points and throw list (statistik.mjs)
  statistikOptionen: { start: 170, out: 'double', in: 'straight', legs: 1, players: 2 },
  // KORRIGIEREN on the question that decides the match: the correction replays the visit, so the win can be taken back (partie.mjs).
  matchKorrektur: true, partieTags: ['X-19/correction'],
  offeneKorrektur: true,   // the page keeps a correction open until OK; the engine replays the visit (nothing is compared while it is open)
  aufnahmeDarts: (z) => z.darts,
  aufnahmeEnde: (z) => z.visitOver || z.legWinner !== null,
  optionenS1: optionenX01,
  konfig: konfigX01,
  optionen: optionenX01,
  abdeckung: { start: STARTS, out: OUTS, in: INS, players: X01_SPIELER, legs: [1, 2, 3, 4, 5, 6, 7, 8, 9], sets: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] },
  lenker: waehleX01,
  modi: MODI_X01,
  fehler: FEHLER_X01,
  keineFehler: KEINE_FEHLER_X01,
};
