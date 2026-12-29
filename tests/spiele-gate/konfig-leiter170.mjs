// Game set-ups for leiter170 (see konfig-atc.mjs). Most ladders are short so that a game ends within the input cap.
import { pick } from './zufall.mjs';
import { wert } from './konfig.mjs';

const MODUS = ['together', 'against'];
const SPIELER = [1, 2, 3, 4, 5, 6, 7, 8];
const DARTS = [9, 3, 6, 12, 15, 21, 30];
const PLUS = [1, 5, 10];
const FAIL = ['stay', 'minus', 'start'];
const JA_NEIN = [1, 0];
// from / to pairs: the whole default ladder first, then short ones, with bogeys (159 to 169), the borders 2 and 170, and one rung only.
const PAARE = [[61, 170], [100, 106], [2, 8], [166, 170], [155, 163], [130, 133], [170, 170], [2, 2], [40, 46], [96, 102], [158, 160], [20, 24], [150, 169], [152, 163], [156, 166]];
const SICHER_BREITE = 6;
const PRESET_ANTEIL = 0.5, PRESET_BEST = [0, 2, 170], PRESET_DARTS = [0, 1, 500];   // 0 = nothing yet, 1 and 2 are better than any game, 170 and 500 worse
const FEHL_BOGEY_START = 0.5;
const BOGEY_STARTS = [159, 162, 165, 168];   // a ladder that starts on a bogey: the first rung and every restart skip it when only checkable numbers count
const BOGEY_ENDEN = [163, 166, 169];   // a ladder that ends on a bogey: the last rung is the largest number below it that is no bogey
const GANG_BOGEY_ENDE = 0.5;
export function konfigLeiter170(g, next, modus) {
  const mode = wert(g, next, MODUS);
  const cfg = { mode, players: wert(g, next, SPIELER), onlyCheckable: wert(g, next, JA_NEIN), darts: wert(g, next, DARTS), plus: wert(g, next, PLUS), fail: wert(g, next, FAIL) };
  if (mode === 'against') cfg.players = Math.max(2, cfg.players);
  [cfg.from, cfg.to] = g < PAARE.length ? PAARE[g] : pick(next, PAARE);
  // "sicher": a short ladder from a random rung, so that the ladder is finished and the end of the game is played.
  if (modus === 'sicher') { cfg.from = 2 + Math.floor(next() * 160); cfg.to = cfg.from + Math.floor(next() * SICHER_BREITE); }
  // "sicher" also plays a ladder with a bogey at the top: the game ends on the last rung that is no bogey.
  if (modus === 'sicher' && next() < GANG_BOGEY_ENDE) { cfg.onlyCheckable = 1; cfg.to = pick(next, BOGEY_ENDEN); cfg.from = cfg.to - 2 - Math.floor(next() * SICHER_BREITE); }
  // Profiles that already hold best values: one better than any game can reach, one worse, one empty (the best rung and the best darts keep or take them).
  if (next() < PRESET_ANTEIL) cfg.presets = { best: Array.from({ length: cfg.players }, () => pick(next, PRESET_BEST)), bestDarts: Array.from({ length: cfg.players }, () => pick(next, PRESET_DARTS)) };
  if (modus === 'fehl') cfg.darts = 3;
  // "fehl" also plays a ladder that starts on a bogey: fail "start" or "minus", only checkable numbers, the first failure sends the seat back.
  if (modus === 'fehl' && next() < FEHL_BOGEY_START) { cfg.fail = pick(next, ['start', 'minus']); cfg.onlyCheckable = 1; cfg.from = pick(next, BOGEY_STARTS); cfg.to = 170; }
  return cfg;
}

export const ABDECKUNG_LEITER170 = { mode: MODUS, players: SPIELER, onlyCheckable: JA_NEIN, darts: DARTS, plus: PLUS, fail: FAIL };
