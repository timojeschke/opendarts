// Game set-ups for 121 and 61 (see konfig-atc.mjs). The first games walk through every value of every setting.
import { wert } from './konfig.mjs';
import { chance } from './zufall.mjs';

const DARTS = [9, 3, 6, 12, 15, 21, 30];
const FAIL = ['minus', 'cp'];
const PLUS = [1, 5, 10];
const SPIELER = [1, 2, 3, 4, 5, 6, 7, 8];
const DARTS_HOCH = [9, 3, 6, 12, 15, 18, 21, 24, 27, 30];

const GANG_ZIEL_170 = 0.5, WALK = 10;
// The mode "sicher" in half of the games after the walk: plus 10 with the failure mode "cp" and 9 darts, so the sure checks reach the target 170 and check there.
export const konfig121 = (g, next, modus) => {
  const cfg = { darts: wert(g, next, DARTS), fail: wert(g, next, FAIL), plus: wert(g, next, PLUS), players: wert(g, next, SPIELER) };
  if (modus === 'sicher' && g >= WALK && chance(next, GANG_ZIEL_170)) Object.assign(cfg, { darts: 9, fail: 'cp', plus: 10 });
  return cfg;
};
export const ABDECKUNG_121 = { darts: DARTS, fail: FAIL, plus: PLUS, players: SPIELER };

// The mode "fehl" plays 3 darts: a failure costs two inputs, so the game falls to the lowest target (S-18).
export const konfig61 = (g, next, modus) => ({ darts: modus === 'fehl' ? 3 : wert(g, next, DARTS), dartsHigh: wert(g, next, DARTS_HOCH), plus: wert(g, next, [10, 1, 5]), players: wert(g, next, SPIELER) });
export const ABDECKUNG_61 = { darts: DARTS, dartsHigh: DARTS_HOCH, plus: PLUS, players: SPIELER };
