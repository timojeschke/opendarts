// Dart picker for bobs27: aims at the double of the lane's target. A mode changes the odds: the mode "plan" is nearly perfect for
// the top score (the engine sends no undo, fix or early OK in it), misses give an early out, a middling rate the rest.
import { zielWurf } from './lenker-zielen.mjs';

export const MODI_BOBS27 = ['zielen', 'plan', 'fehl', 'gemischt', 'plan', 'zielen'];

const QUOTE = {
  frei: {},
  zielen: { pMiss: 0.3, pFeld: 0.1 },
  plan: { pMiss: 0.002, pFeld: 0.002 },
  fehl: { pMiss: 0.85, pFeld: 0.05 },
  gemischt: { pMiss: 0.5, pFeld: 0.1 },
};

export const waehleBobs27 = ({ z, next, modus }) => zielWurf(next, QUOTE[modus], () => ({ n: z.target, m: 2 }));
