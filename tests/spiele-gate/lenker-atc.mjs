// Dart picker for atc: aims at the target of the seat on turn; a mode changes the odds (rings for the jumps, misses for long games).
import { wurfNach } from './lenker-neu.mjs';
import { chance } from './zufall.mjs';

export const MODI_ATC = ['zielen', 'ende', 'fehl', 'ende', 'ring', 'ende', 'ende', 'ende'];

const BASIS = { pMiss: 0.08, pFeld: 0.1, ring: [0.4, 0.3, 0.3], pRing: 0.7 };
const MODUS = {
  frei: {},
  zielen: { pMiss: 0.03, pFeld: 0.02, ring: [0.7, 0.15, 0.15], pRing: 0.9 },
  ring: { pMiss: 0.05, pFeld: 0.03, ring: [0.1, 0.4, 0.5], pRing: 0.5 },
  fehl: { pMiss: 0.45, pFeld: 0.25, ring: [0.4, 0.3, 0.3], pRing: 0.4 },
  ende: { pMiss: 0.02, pFeld: 0.01, ring: [0.05, 0.15, 0.8], pRing: 0.95 },
};
const RING_DES_FELDES = { double: 2, treble: 3 };

export function waehleAtc({ z, next, modus, cfg }) {
  const o = { ...BASIS, ...MODUS[modus] };
  const ring = RING_DES_FELDES[cfg.field];
  // A field that counts one ring only: the target is hit with that ring most of the time.
  return wurfNach(next, o, z.target, ring && chance(next, o.pRing) ? (z.target === 25 ? 2 : ring) : null);
}
