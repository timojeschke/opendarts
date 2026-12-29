// Game set-ups for random (see konfig-leiter170.mjs). Few rounds and few darts, so that a game ends within the input cap.
import { pick } from './zufall.mjs';
import { wert } from './konfig.mjs';

const MODUS = ['against', 'together'];
const SPIELER = [2, 1, 3, 4, 5, 6, 7, 8];
const DARTS = [9, 3, 6, 12, 15, 21, 30];
const RUNDEN = [5, 0, 10, 15, 20, 25, 30, 35, 40, 45, 50];
const JA_NEIN = [1, 0];
const BOGEY_VON = 159, BOGEY_BIS = 169;
// from / to pairs: the default range first, then short ones, the borders 2 and 170, and the bogeys (159 to 169).
const PAARE = [[61, 170], [2, 2], [2, 40], [100, 106], [159, 169], [170, 170], [40, 50], [99, 110], [158, 163], [130, 133], [2, 12], [155, 160], [41, 60]];

export function konfigRandom(g, next, modus) {
  const mode = wert(g, next, MODUS);
  const cfg = { mode, players: wert(g, next, SPIELER), onlyCheckable: wert(g, next, JA_NEIN), darts: wert(g, next, DARTS), rounds: wert(g, next, RUNDEN) };
  if (mode === 'against') cfg.players = Math.max(2, cfg.players);
  [cfg.from, cfg.to] = g < PAARE.length ? PAARE[g] : pick(next, PAARE);
  // Only bogeys in the range: no number could be drawn when only checkable numbers are asked for.
  if (cfg.from >= BOGEY_VON && cfg.to <= BOGEY_BIS && cfg.from === cfg.to) cfg.onlyCheckable = 0;
  if (modus === 'fehl') cfg.darts = 3;
  if (modus === 'sicher') cfg.rounds = 5;
  return cfg;
}

export const ABDECKUNG_RANDOM = { mode: MODUS, players: SPIELER, onlyCheckable: JA_NEIN, darts: DARTS, rounds: RUNDEN };
