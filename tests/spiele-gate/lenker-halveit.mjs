// Dart picker for halveit: aims at the target of the round (a number, any double, any treble or the bull). A mode changes
// the odds: mostly hits, mostly misses (halving), only misses (all seats end level: a draw).
import { zielWurf, NUR_FEHL } from './lenker-zielen.mjs';
import { ringWahl, NUMMERN } from './lenker-neu.mjs';
import { pick } from './zufall.mjs';

export const MODI_HALVEIT = ['zielen', 'treffer', 'fehl', 'gleich', 'zielen', 'treffer'];

const RING = [0.4, 0.3, 0.3];
const QUOTE = {
  frei: {},
  zielen: { pMiss: 0.2, pFeld: 0.2 },
  treffer: { pMiss: 0.03, pFeld: 0.05 },
  fehl: { pMiss: 0.5, pFeld: 0.3 },
  gleich: NUR_FEHL,
};

function ziel(next, t) {
  if (t === 'D') return { n: pick(next, NUMMERN), m: 2 };
  if (t === 'T') return { n: pick(next, NUMMERN), m: 3 };
  if (t === 'B') return { n: 25, m: ringWahl(next, RING, true) };
  return { n: t, m: ringWahl(next, RING) };
}

export const waehleHalveit = ({ z, next, modus }) => zielWurf(next, QUOTE[modus], () => ziel(next, z.target));
