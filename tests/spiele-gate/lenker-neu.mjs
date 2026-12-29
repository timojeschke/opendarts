// Shared helpers of the dart pickers of atc, killer, shanghai and baseball: a mode changes the odds so that rare situations happen often.
import { MISS } from './darts.mjs';
import { chance, pick } from './zufall.mjs';

const BULL = 25;
export const NUMMERN = Array.from({ length: 20 }, (_, i) => i + 1);

// Ring by weights [single, double, treble]; the bull has no treble.
export function ringWahl(next, gewichte, bull = false) {
  const u = next();
  const m = u < gewichte[0] ? 1 : u < gewichte[0] + gewichte[1] ? 2 : 3;
  return bull ? Math.min(2, m) : m;
}

// A dart of the odds o = { pMiss, pFeld, ring } at the number `ziel`: a miss, any other field, or the target with a ring.
export function wurfNach(next, o, ziel, ringFest = null) {
  if (chance(next, o.pMiss)) return { ...MISS };
  if (chance(next, o.pFeld)) {
    const n = pick(next, [...NUMMERN, BULL].filter((x) => x !== ziel));
    return { n, m: ringWahl(next, o.ring, n === BULL) };
  }
  return { n: ziel, m: ringFest ?? ringWahl(next, o.ring, ziel === BULL) };
}
