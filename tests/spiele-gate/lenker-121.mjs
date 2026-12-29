// Dart picker for 121 and 61: aims at the fewest darts to a check. A mode changes the odds (sure checks, misses, wild throws).
import { MISS, zufallsDart } from './darts.mjs';
import { wurfNach } from './lenker-neu.mjs';
import { chance } from './zufall.mjs';

export const MODI_121 = ['zielen', 'sicher', 'fehl', 'wild', 'bust', 'zielen', 'sicher'];

const BASIS = { pTreffer: 0.5, pMiss: 0.1 };
const MODUS = {
  frei: {},
  zielen: { pTreffer: 0.7, pMiss: 0.05 },
  sicher: { pTreffer: 1, pMiss: 0 },
  fehl: { pTreffer: 0.1, pMiss: 0.8 },
  wild: { pTreffer: 0.2, pMiss: 0.1 },
  bust: { pTreffer: 0.6, pMiss: 0.05 },
};
const BULL = 25;
const MIN = 2, MAX = 170;
const BOARD = (() => {
  const l = [];
  for (let n = 1; n <= 20; n++) for (let m = 1; m <= 3; m++) l.push({ n, m });
  l.push({ n: BULL, m: 1 }, { n: BULL, m: 2 });
  return l;
})();
const wertVon = (d) => d.n * d.m;

// Fewest darts that check r: 1 for a double, else one more than the best way to a smaller remaining score.
const DARTS_BIS = (() => {
  const t = new Array(MAX + 1).fill(Infinity);
  for (let r = MIN; r <= MAX; r++) {
    t[r] = BOARD.some((d) => d.m === 2 && wertVon(d) === r) ? 1 : Math.min(Infinity, ...BOARD.map((d) => (r - wertVon(d) >= MIN ? 1 + t[r - wertVon(d)] : Infinity)));
  }
  return t;
})();

// The dart that leaves the shortest way; ties go to the larger dart.
function besterDart(r) {
  let beste = null, bestWert = Infinity;
  for (const d of BOARD) {
    const rest = r - wertVon(d);
    const w = rest === 0 ? (d.m === 2 ? 0 : Infinity) : rest >= MIN ? DARTS_BIS[rest] : Infinity;
    if (w < bestWert || (w === bestWert && beste && wertVon(d) > wertVon(beste))) { beste = d; bestWert = w; }
  }
  return beste;
}

// A dart that busts at once: it brings R to 0 without a double or to 1; null when no such dart exists.
const bustDart = (r) => BOARD.find((d) => d.m !== 2 && wertVon(d) === r) || BOARD.find((d) => wertVon(d) === r - 1) || null;

export function waehle121({ z, next, modus, cfg }) {
  const o = { ...BASIS, ...MODUS[modus] };
  // "fehl" in a short game: an empty visit and OK, which books three misses.
  if (modus === 'fehl' && cfg.darts === 3) return null;
  if (modus === 'bust' && z.remaining <= 41 && chance(next, 0.5) && bustDart(z.remaining)) return { ...bustDart(z.remaining) };
  if (chance(next, o.pMiss)) return { ...MISS };
  const ziel = besterDart(z.remaining);
  // A miss of the aim: a dart on the same number with another ring, or any dart.
  if (!ziel || !chance(next, o.pTreffer)) return modus === 'wild' ? zufallsDart(next) : wurfNach(next, { pMiss: 0, pFeld: 0.5, ring: [0.5, 0.3, 0.2] }, ziel ? ziel.n : 20);
  return { ...ziel };
}
