// Dart picker for shanghai: aims at the number of the round. A mode changes the odds: one ring per dart for a Shanghai, only misses for a draw.
import { MISS } from './darts.mjs';
import { wurfNach } from './lenker-neu.mjs';
import { chance } from './zufall.mjs';

export const MODI_SHANGHAI = ['zielen', 'shanghai', 'fehl', 'gleich', 'zielen', 'shanghai', 'gleich', 'shanghai', 'fehl'];

const BASIS = { pMiss: 0.1, pFeld: 0.1, ring: [0.4, 0.3, 0.3] };
const MODUS = {
  frei: {},
  zielen: { pMiss: 0.05, pFeld: 0.03, ring: [0.4, 0.3, 0.3] },
  shanghai: { pMiss: 0.02, pFeld: 0.01, ring: [0.4, 0.3, 0.3] },
  fehl: { pMiss: 0.7, pFeld: 0.1, ring: [1, 0, 0] },
};

export function waehleShanghai({ z, next, modus }) {
  if (modus === 'gleich') return { ...MISS };   // every total stays 0: the game ends in a draw (G-10)
  const o = { ...BASIS, ...MODUS[modus] };
  // A Shanghai needs a single, a double and a treble in one visit: aim at a ring that is still missing, most of the time.
  if (modus === 'shanghai' && chance(next, 0.9)) {
    const da = new Set(z.visit.filter((d) => d.n === z.target).map((d) => d.m));
    const fehlt = [1, 2, 3].filter((m) => !da.has(m));
    if (fehlt.length) return wurfNach(next, o, z.target, fehlt[Math.floor(next() * fehlt.length)]);
  }
  return wurfNach(next, o, z.target);
}
