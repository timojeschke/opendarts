// Scripted visits that lead a cut game to the rare endings of rule C-11 by real darts: a player who is not throwing wins,
// the thrower wins although an earlier seat qualifies too, or the first of several qualified players in seat order wins.
// The plan "correction" ends a standard game with a correction: the corrected first dart of a complete visit wins, the later darts must not count (C-16).
// The script is a plan per (round, seat). It only needs the game to start; nothing is written into the state.
import { ausText } from './darts.mjs';

export const PLAN_VARIANTEN = ['thrower', 'other', 'seat', 'correction'];
export const planSpieler = (variante, next) => (variante === 'seat' ? 4 + Math.floor(next() * 5) : variante === 'correction' ? 2 : 3);

const GEBER = ['T19', 'S19', 'S19'];   // closes 19 and hands 38 points to every player who has not closed it
const ZAHLEN_A = ['T15', 'T16', 'T17'], ZAHLEN_B = ['T18', 'T19', 'T20'], BULL = ['50', '25', 'M'];

// [round][seat] -> darts of that visit; a missing entry is an empty visit (OK at once).
function skript(variante, spieler) {
  if (variante === 'correction') {
    // Seat 1 scores 38 on 19; seat 0 closes the rest and leaves 20 at two marks. The visit [S20, S20, M] brings 20 points (no win, 38 are ahead);
    // the correction of its first dart to T20 closes 20 with two more marks (40 points) and wins with the first dart.
    return { 1: { 0: ZAHLEN_A, 1: GEBER }, 2: { 0: ['T18', 'T19', '50'] }, 3: { 0: ['25', 'D20', 'M'] }, 4: { 0: ['S20', 'S20', 'M'] } };
  }
  if (variante === 'thrower') {
    return { 1: { 2: GEBER }, 2: { 0: ZAHLEN_A, 1: ZAHLEN_A }, 3: { 0: ZAHLEN_B, 1: ['T18', 'T19', '50'] }, 4: { 0: BULL, 1: ['25', 'D20', 'M'] }, 5: { 1: ['T20'] } };
  }
  if (variante === 'other') {
    return { 1: { 2: GEBER }, 2: { 1: ZAHLEN_A }, 3: { 1: ZAHLEN_B }, 4: { 1: BULL }, 5: { 0: ['T15', 'D15', 'S15'] } };
  }
  return { 1: { [spieler - 1]: GEBER }, 2: { 1: ZAHLEN_A, 2: ZAHLEN_A }, 3: { 1: ZAHLEN_B, 2: ZAHLEN_B }, 4: { 1: BULL, 2: BULL }, 5: { 0: ['T15', 'D15', 'S15'] } };
}

// The next dart of the plan, or null when the visit is done (the caller presses OK). undefined: the plan is over, play freely.
export function planDart(variante, spieler, z) {
  const runde = skript(variante, spieler)[z.round];
  if (z.round > 5) return undefined;
  const besuch = (runde && runde[z.turn]) || [];
  return z.darts < besuch.length ? ausText(besuch[z.darts]) : null;
}

// The correction the plan "correction" makes once: dart 1 of the complete visit in round 4. null: nothing to correct now.
export function planKorrektur(variante, z) {
  if (variante !== 'correction' || z.winner !== null || z.round !== 4 || z.turn !== 0 || z.darts !== 3) return null;
  return { i: 0, dart: ausText('T20') };
}
