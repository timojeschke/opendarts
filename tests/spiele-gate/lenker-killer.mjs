// Dart picker for killer: a seat that is not a killer aims at its own number, a killer at the number of a seat that is alive.
// A mode changes the odds so that rare situations happen often (rings of the double mode, a killer that hits its own number, dead numbers).
import { MISS } from './darts.mjs';
import { wurfNach, NUMMERN } from './lenker-neu.mjs';
import { pick, chance } from './zufall.mjs';

export const MODI_KILLER = ['sammeln', 'doppel', 'eigen', 'tot', 'fehl', 'sammeln', 'doppel', 'eigen'];

const BASIS = { pMiss: 0.08, pFeld: 0.08, ring: [0.4, 0.3, 0.3], pEigen: 0, pTot: 0 };
const MODUS = {
  frei: {},
  sammeln: { pMiss: 0.03, pFeld: 0.03, ring: [0.2, 0.3, 0.5] },
  doppel: { pMiss: 0.03, pFeld: 0.03, ring: [0.2, 0.7, 0.1] },
  eigen: { pMiss: 0.03, pFeld: 0.02, ring: [0.3, 0.3, 0.4], pEigen: 0.5 },
  tot: { pMiss: 0.03, pFeld: 0.02, ring: [0.3, 0.3, 0.4], pTot: 0.4 },
  fehl: { pMiss: 0.5, pFeld: 0.2, ring: [0.4, 0.3, 0.3] },
};

export function waehleKiller({ z, next, modus }) {
  const o = { ...BASIS, ...MODUS[modus] }, sitz = z.turn, eigene = z.number[sitz];
  // Aim at a number nobody has or at the number of a seat that is out: no effect (K-05).
  if (z.killer[sitz] && chance(next, o.pTot)) {
    const tote = z.number.filter((n, i) => z.out[i] || !z.number.includes(n));
    const frei = NUMMERN.filter((n) => !z.number.includes(n));
    const ziele = [...tote, ...frei];
    if (ziele.length) return wurfNach(next, { ...o, pMiss: 0, pFeld: 0 }, pick(next, ziele));
  }
  if (!z.killer[sitz]) return wurfNach(next, o, eigene);
  if (chance(next, o.pEigen)) return wurfNach(next, { ...o, pMiss: 0, pFeld: 0 }, eigene);
  const ziele = z.number.filter((n, i) => i !== sitz && !z.out[i]);
  if (!ziele.length) return { ...MISS };
  // The seat with the fewest lives first, now and then another.
  const schwach = ziele.reduce((a, n) => (z.lives[z.number.indexOf(n)] < z.lives[z.number.indexOf(a)] ? n : a), ziele[0]);
  return wurfNach(next, o, chance(next, 0.7) ? schwach : pick(next, ziele));
}
