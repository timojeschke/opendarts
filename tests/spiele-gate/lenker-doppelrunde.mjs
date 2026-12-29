// Dart picker for doppelrunde: aims at the double of the lane's target. A mode changes the odds: many hits (the game ends,
// a lane closes inside a visit), many misses (the dart limit ends a target), the outer bull on the bull target (no hit), a
// middling rate for the rest.
import { zielWurf } from './lenker-zielen.mjs';

export const MODI_DOPPELRUNDE = ['zielen', 'treffer', 'fehl', 'aussen', 'zielen', 'treffer'];

const QUOTE = {
  frei: {},
  zielen: { pMiss: 0.3, pFeld: 0.1 },
  treffer: { pMiss: 0.05, pFeld: 0.02 },
  fehl: { pMiss: 0.8, pFeld: 0.1 },
  aussen: { pMiss: 0.3, pFeld: 0.05 },
};
// Without a dart limit a game needs hits: the miss mode would never end.
const OHNE_LIMIT = { pMiss: 0.5, pFeld: 0.1 };

export function waehleDoppelrunde({ z, next, modus, cfg }) {
  const quote = modus === 'fehl' && cfg.dartsPerDouble === 0 ? OHNE_LIMIT : QUOTE[modus];
  const aussen = modus === 'aussen' && z.target === 25;
  return zielWurf(next, quote, () => ({ n: z.target, m: aussen ? 1 : 2 }));
}
