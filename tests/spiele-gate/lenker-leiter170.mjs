// Dart picker for leiter170: the picker of 121 for the attempt of the seat on turn (against: the remaining score of that seat).
import { waehle121, MODI_121 } from './lenker-121.mjs';

export const MODI_LEITER170 = MODI_121;

export function waehleLeiter170({ z, next, modus, cfg }) {
  const je = (v) => (Array.isArray(v) ? v[z.turn] : v);
  const rest = je(z.remaining), rung = je(z.rung);
  return waehle121({ z: { ...z, remaining: rest, target: rung }, next, modus, cfg: { ...cfg, fail: null } });
}
