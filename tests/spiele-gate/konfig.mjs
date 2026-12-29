// Game set-ups for the random games. The first games walk through every value of every setting so that
// a short run still covers all of them; later games draw at random. A size cap keeps single games short.
import { pick, chance } from './zufall.mjs';
import { PLAN_VARIANTEN, planSpieler } from './plan-cricket.mjs';

export const STARTS = [170, 301, 501, 701, 1001];
export const OUTS = ['double', 'master', 'single'];
export const INS = ['straight', 'double'];
const X01_SPIELER_MAX = 8;
export const CRICKET_ZAHLEN = [15, 16, 17, 18, 19, 20, 25];
export const X01_SPIELER = [1, 2, 3, 4, 5, 6, 7, 8];
export const CRICKET_VARIANTEN = ['standard', 'cut'];
export const CRICKET_LIMITS = [0, 15, 20, 25];
export const CRICKET_SPIELER = [2, 3, 4, 5, 6, 7, 8];   // the page refuses fewer than 2 and more than 8
// legs / sets pairs; sets 0 = off. The page accepts 1 to 9 for both.
const PAARE = [[1, 0], [2, 0], [3, 0], [5, 0], [9, 0], [4, 0], [6, 0], [7, 0], [8, 0], [1, 1], [2, 2], [3, 3], [1, 9], [9, 1], [2, 5], [4, 2], [1, 4], [1, 5], [1, 6], [1, 7], [1, 8], [3, 2], [2, 3], [1, 2], [1, 3]];
const GROESSE_MAX = 36;   // players x legs x sets x start/501: bigger games would dominate the run time without new coverage

// A value of a list: walk through the list for the first games (coverage), then draw.
export const wert = (g, next, liste) => (g < liste.length ? liste[g] : pick(next, liste));

export function konfigX01(g, next, modus) {
  const cfg = { start: wert(g, next, STARTS), out: wert(g, next, OUTS), in: wert(g, next, INS), players: wert(g, next, [1, 2, 3, 4, 5, 6, 7, 8]) };
  [cfg.legs, cfg.sets] = g < PAARE.length ? PAARE[g] : chance(next, 0.55) ? [pick(next, [1, 2, 3, 4, 5]), 0] : pick(next, PAARE);
  if (modus === 'oeffnen') { cfg.in = 'double'; if (chance(next, 0.6)) { cfg.start = 170; cfg.out = 'double'; } }
  if (modus === 'ohnedoppel' && cfg.out === 'single') cfg.out = pick(next, ['double', 'master']);
  const groesse = cfg.players * cfg.legs * Math.max(1, cfg.sets) * (cfg.start / 501);
  if (groesse > GROESSE_MAX) cfg.players = Math.max(1, Math.floor(GROESSE_MAX / (cfg.legs * Math.max(1, cfg.sets) * (cfg.start / 501))));
  return cfg;
}

export function konfigCricket(g, next, modus, planNr) {
  const cfg = { players: wert(g, next, CRICKET_SPIELER), variant: wert(g, next, CRICKET_VARIANTEN), limit: wert(g, next, CRICKET_LIMITS) };
  if (modus === 'limit' || modus === 'gleich') { cfg.limit = pick(next, [15, 20, 25]); cfg.players = modus === 'limit' ? 2 : pick(next, [2, 3, 4]); }
  if (modus === 'plan') {
    cfg.plan = PLAN_VARIANTEN[planNr % PLAN_VARIANTEN.length];
    cfg.players = planSpieler(cfg.plan, next); cfg.variant = cfg.plan === 'correction' ? 'standard' : 'cut'; cfg.limit = 0;
  }
  return cfg;
}

export const optionenX01 = (cfg) => ({ players: cfg.players, start: cfg.start, out: cfg.out, in: cfg.in, legs: cfg.legs, sets: cfg.sets, first: 0 });
export const optionenCricket = (cfg) => ({ players: cfg.players, variant: cfg.variant, limit: cfg.limit });
