// Description of cricket for the gate (see spiel-x01.mjs).
import { konfigCricket, optionenCricket, CRICKET_ZAHLEN, CRICKET_VARIANTEN, CRICKET_LIMITS, CRICKET_SPIELER } from './konfig.mjs';
import { waehleCricket, MODI_CRICKET } from './lenker-cricket.mjs';
import { planKorrektur } from './plan-cricket.mjs';
import { FEHLER_CRICKET, KEINE_FEHLER_CRICKET } from './fehler-cricket.mjs';
import { bilanzCricket, sollCricket } from './statistik.mjs';

// The model has no correction event: a correction that wins with an earlier dart drops the later darts (C-16), the engine counts that tag itself.
const TAG_KORREKTUR = 'C-16/correction';
// Expected cricket marks are written sparse ({"20": 3}); the flat state lists the seven numbers in order.
const flachMarks = (marks) => marks.map((m) => CRICKET_ZAHLEN.map((n) => m[n] || 0));

export default {
  game: 'cricket',
  adapter: () => import('./seite-cricket.mjs'),
  felder: ['marks', 'points', 'round', 'winner', 'turn', 'darts', 'dartsThrown'],
  nurLaufend: ['turn', 'darts'],
  s1Felder: ['marks', 'points', 'round', 'winner', 'turn'],
  beendet: (s) => s.winner !== null,
  endeAktionen: true,
  bandSoll: (z) => z.winner ?? null,
  flach: (s) => ({ marks: s.marks.map((m) => CRICKET_ZAHLEN.map((n) => m[n])), points: s.points, round: s.round, winner: s.winner, turn: s.turn, darts: s.darts, dartsThrown: s.dartsThrown }),
  s1Start: (start) => ({ ...start, marks: flachMarks(start.marks) }),
  s1Ueber: (vorher, expect) => ({ ...vorher, ...expect, ...(expect.marks ? { marks: flachMarks(expect.marks) } : {}) }),
  bilanz: bilanzCricket, statistikSoll: sollCricket,   // the throw list (statistik.mjs)
  statistikOptionen: { players: 2, variant: 'standard' },
  ohneStatistik: { darts: 'compared as dartsThrown', punkte: 'compared as points' },
  undo: 'aufnahme',
  aufnahmeDarts: (z) => z.darts,
  aufnahmeEnde: (z) => z.visitOver,
  korrekturTags: (z, gespielt, gesamt) => (z.winner !== null && gespielt < gesamt ? [TAG_KORREKTUR] : []),
  partieTags: [TAG_KORREKTUR],
  optionenS1: optionenCricket,
  konfig: konfigCricket,
  optionen: optionenCricket,
  abdeckung: { variant: CRICKET_VARIANTEN, limit: CRICKET_LIMITS, players: CRICKET_SPIELER },
  lenker: waehleCricket,
  modi: MODI_CRICKET,
  freiNenner: 12,   // the rare endings (C-11 variants, C-14, C-16) need most games steered
  offeneKorrektur: true,   // the page keeps the darts after a correction until OK; the engine replays the visit (nothing is compared while it is open)
  korrektur: planKorrektur,
  fehler: FEHLER_CRICKET,
  keineFehler: KEINE_FEHLER_CRICKET,
};
