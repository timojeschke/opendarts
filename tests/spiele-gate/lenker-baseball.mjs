// Dart picker for baseball: aims at the target of the inning. A mode changes the odds: all misses (tie, extra innings), two leaders and the others out.
import { MISS } from './darts.mjs';
import { wurfNach } from './lenker-neu.mjs';
import { chance } from './zufall.mjs';

export const MODI_BASEBALL = ['zielen', 'gleich', 'spitze', 'fehl', 'zielen', 'gleich', 'spitze', 'bull'];

const BASIS = { pMiss: 0.1, pFeld: 0.1, ring: [0.4, 0.3, 0.3] };
const MODUS = {
  frei: {},
  zielen: { pMiss: 0.05, pFeld: 0.03, ring: [0.4, 0.3, 0.3] },
  fehl: { pMiss: 0.7, pFeld: 0.1, ring: [1, 0, 0] },
  bull: { pMiss: 0.05, pFeld: 0.03, ring: [0.4, 0.3, 0.3] },
};
const BULL = 25;

export function waehleBaseball({ z, next, modus, cfg }) {
  const regulaer = z.inning <= cfg.innings;
  // "gleich": all misses in the regular innings, so the game goes to extra innings; there the darts score and one leader remains.
  if (modus === 'gleich' && regulaer) return { ...MISS };
  // "spitze": the first two seats score one run each visit, the others miss: both lead, the rest is out after the last inning.
  if (modus === 'spitze' && regulaer) return z.turn < 2 && z.visit.length === 0 ? { n: z.target, m: 1 } : { ...MISS };
  const o = { ...BASIS, ...MODUS[modus] };
  // "bull": with the option bull on, sometimes a dart on the bull where the target is a number (I-04).
  if (modus === 'bull' && z.target !== BULL && chance(next, 0.4)) return { n: BULL, m: chance(next, 0.5) ? 1 : 2 };
  return wurfNach(next, o, z.target);
}
