// A correction that leaves exactly one point in the visit: the lower border of a bust (sheet 121 O-06, 61 S-06, leiter170 L-06, random R-06).
// A random dart rarely does this, so the picker of the pages of this family offers it as the target of a correction.
import { dartMitWert, wert } from './darts.mjs';

// The last dart of the visit becomes a dart that brings the remaining score to 1; null when the visit or the score does not allow it.
export function korrekturAufEins(z) {
  const darts = z.visit;
  const je = (v) => (Array.isArray(v) ? v[z.turn] : v);
  if (z.over || !darts.length || z.bust || je(z.attemptResult) !== null) return null;
  const i = darts.length - 1;
  const davor = darts.slice(0, i).reduce((summe, d) => summe + wert(d), 0);
  const dart = dartMitWert(je(z.visitStart) - davor - 1, [1, 2, 3]);
  return dart ? { i, dart } : null;
}
