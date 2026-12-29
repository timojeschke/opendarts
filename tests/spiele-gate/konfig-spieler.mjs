// Seats of a game for bobs27, doppelrunde, halveit, t20 and 100darts. The first games walk through 1 to 8 (coverage, the eight-seat
// limit); later games draw mostly small tables: a game costs the page more than it costs the model, so big tables dominate the run time.
import { pick } from './zufall.mjs';

export const SPIELER = [1, 2, 3, 4, 5, 6, 7, 8];
const KLEIN = [1, 1, 2, 2, 3, 4];

export const spielerWahl = (g, next) => (g < SPIELER.length ? SPIELER[g] : pick(next, KLEIN));
