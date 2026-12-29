// Dart picker for t20: aims at the target of the set-up (a treble, the bull or any double). A mode changes the odds:
// mostly hits, mostly misses, only misses (every seat ends level: a draw).
import { zielWurf, NUR_FEHL } from './lenker-zielen.mjs';
import { ringWahl, NUMMERN } from './lenker-neu.mjs';
import { pick } from './zufall.mjs';

export const MODI_T20 = ['zielen', 'treffer', 'fehl', 'gleich', 'zielen', 'treffer'];

const RING = [0.4, 0.3, 0.3];
const QUOTE = {
  frei: {},
  zielen: { pMiss: 0.2, pFeld: 0.25 },
  treffer: { pMiss: 0.03, pFeld: 0.05 },
  fehl: { pMiss: 0.5, pFeld: 0.3 },
  gleich: NUR_FEHL,
};

function ziel(next, t) {
  if (t === 'B') return { n: 25, m: ringWahl(next, RING, true) };
  if (t === 'D') return { n: pick(next, NUMMERN), m: 2 };
  return { n: +t.slice(1), m: ringWahl(next, [0.2, 0.2, 0.6]) };
}

export const waehleT20 = ({ next, modus, cfg }) => zielWurf(next, QUOTE[modus], () => ziel(next, cfg.target));
