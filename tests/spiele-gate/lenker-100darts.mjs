// Dart picker for 100darts: aims at the target of the set-up (a treble or the bull; "free" throws anywhere). A mode changes
// the odds: mostly hits, mostly misses, only misses (every seat ends level: a draw).
import { zielWurf, NUR_FEHL } from './lenker-zielen.mjs';
import { zufallsDart } from './darts.mjs';
import { ringWahl } from './lenker-neu.mjs';

export const MODI_100DARTS = ['zielen', 'treffer', 'fehl', 'gleich', 'zielen', 'treffer'];

const RING = [0.4, 0.3, 0.3];
const QUOTE = {
  frei: {},
  zielen: { pMiss: 0.1, pFeld: 0.25 },
  treffer: { pMiss: 0.02, pFeld: 0.05 },
  fehl: { pMiss: 0.5, pFeld: 0.3 },
  gleich: NUR_FEHL,
};

function ziel(next, t) {
  if (t === 'free') return zufallsDart(next);
  if (t === 'B') return { n: 25, m: ringWahl(next, RING, true) };
  return { n: +t.slice(1), m: 3 };
}

export const waehle100darts = ({ next, modus, cfg }) => zielWurf(next, QUOTE[modus], () => ziel(next, cfg.target));
