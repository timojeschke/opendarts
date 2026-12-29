// Dart picker for x01 games. It reads the model state to aim (a player aims at the finish), but a dart is always
// one the board can produce. A "mode" changes the odds so that rare situations happen often: bust by 1, overshoot,
// finish without double, all misses, bull, the opening double of double-in.
import { MISS, dartMitWert, zufallsDart } from './darts.mjs';
import { pick, chance } from './zufall.mjs';

export const MODI_X01 = ['knapp', 'bust1', 'ueber', 'ohnedoppel', 'fehl', 'bull', 'oeffnen', 'doppel'];

// Odds per mode. pFin: take the finishing dart when the score is finishable; fehlStart: darts that are all misses at the start.
const BASIS = { pMiss: 0.07, pFeld: 0.09, pFin: 0.5, pBust1: 0, pUeber: 0, pOhne: 0, pBull: 0, pOeffnen: 0.5, fehlStart: 0 };
const MODUS = {
  frei: {},
  knapp: { pMiss: 0.02, pFeld: 0.02, pFin: 0.92 },
  bust1: { pBust1: 0.8, pFin: 0.6 },
  ueber: { pUeber: 0.8, pFin: 0.5 },
  ohnedoppel: { pOhne: 0.8, pFin: 0.5 },
  fehl: { pMiss: 0.4, fehlStart: 12, pFin: 0.8 },
  bull: { pBull: 0.7, pFin: 0.7 },
  oeffnen: { pOeffnen: 0.12, pFin: 0.8 },
  doppel: { pFin: 0.95, pMiss: 0.01, pFeld: 0.01 },
};
const RINGE_AUS = { double: [2], master: [2, 3], single: [1, 2, 3] };

// The single dart that ends the leg from r, or null.
function schlussDart(r, out) { return dartMitWert(r, RINGE_AUS[out]); }

// A dart that scores v without ending anything: any ring that is not an out ring when possible.
function nichtSchluss(v, out) {
  const ringe = [1, 2, 3].filter((m) => !RINGE_AUS[out].includes(m));
  return dartMitWert(v, ringe.length ? ringe : [1]);
}

// Aim at a rest that leaves a good finish.
function aufbau(r, next) {
  if (r > 170) return pick(next, [{ n: 20, m: 3 }, { n: 20, m: 3 }, { n: 19, m: 3 }, { n: 18, m: 3 }, { n: 20, m: 1 }, { n: 25, m: 2 }]);
  if (r > 60) return pick(next, [{ n: 20, m: 3 }, { n: 19, m: 3 }, { n: 18, m: 3 }, { n: 17, m: 3 }]);
  const ziel = pick(next, [40, 32, 16, 36, 24, 20, 8]);
  const v = r - ziel;
  // A rest of 3 or 4 with no dart that leaves a double: take the single that leaves 2, else the game never ends (a single 3 is a bust).
  return (v >= 1 && dartMitWert(v, [1, 2, 3])) || { n: Math.min(20, Math.max(1, r - 2)), m: 1 };
}

export function waehleX01(ctx) {
  const { z, cfg, next, modus, darts } = ctx;
  const o = { ...BASIS, ...MODUS[modus] };
  const p = z.turn, r = z.remaining[p], offen = z.opened[p];
  if (darts < o.fehlStart) return { ...MISS };
  // The opening visit of a 170 double-in double-out leg: D25, T20, T20 hits 170 with a treble, a bust that undoes the opening double (X-13).
  if (modus === 'oeffnen' && cfg.start === 170 && cfg.in === 'double' && cfg.out === 'double' && z.darts < 3 && r === 170 && !offen) return { n: 25, m: 2 };
  if (modus === 'oeffnen' && cfg.start === 170 && cfg.in === 'double' && cfg.out === 'double' && z.darts > 0 && z.darts < 3 && z.remaining[p] <= 170 && z.opened[p] && chance(next, 0.6)) return { n: 20, m: 3 };
  if (chance(next, o.pMiss)) return { ...MISS };
  if (chance(next, o.pFeld)) return zufallsDart(next);
  if (!offen) return chance(next, o.pOeffnen) ? { n: pick(next, [20, 16, 8, 25, 10, 12, 1, 5]), m: 2 } : { n: pick(next, [20, 19, 5, 1]), m: 1 };
  if (chance(next, o.pBull)) return chance(next, 0.5) ? { n: 25, m: 2 } : { n: 25, m: 1 };
  const fin = schlussDart(r, cfg.out);
  if (r <= 60 && chance(next, o.pBust1) && r >= 3) { const d = dartMitWert(r - 1, [1, 2, 3]); if (d) return d; }
  if (r <= 40 && chance(next, o.pUeber)) return { n: 20, m: 3 };
  if (r <= 60 && cfg.out !== 'single' && chance(next, o.pOhne)) { const d = nichtSchluss(r, cfg.out); if (d) return d; }
  if (fin && chance(next, o.pFin)) return fin;
  return aufbau(r, next);
}
