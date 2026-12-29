// Shared part of the dart pickers of bobs27, doppelrunde, halveit, t20 and 100darts: aim at a dart; the odds of the mode
// decide how often it is a miss or any other field instead.
import { MISS, zufallsDart } from './darts.mjs';
import { chance } from './zufall.mjs';

const BASIS = { pMiss: 0.1, pFeld: 0.1 };

// aim: () => dart, quote: the odds of the mode ({} keeps the basis).
export function zielWurf(next, quote, aim) {
  const o = { ...BASIS, ...quote };
  if (chance(next, o.pMiss)) return { ...MISS };
  if (chance(next, o.pFeld)) return zufallsDart(next);
  return aim();
}

// The mode "gleich" throws only misses: every seat ends with the same values, the game ends in a draw.
export const NUR_FEHL = { pMiss: 1, pFeld: 0 };
