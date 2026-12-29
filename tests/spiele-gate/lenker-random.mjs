// Dart picker for random: the picker of 121 for the attempt of the seat on turn (against: the remaining score of that seat).
import { waehle121, MODI_121 } from './lenker-121.mjs';

export const MODI_RANDOM = MODI_121;

export function waehleRandom({ z, next, modus, cfg }) {
  const rest = Array.isArray(z.remaining) ? z.remaining[z.turn] : z.remaining;
  return waehle121({ z: { ...z, remaining: rest }, next, modus, cfg: { ...cfg, fail: null } });
}
