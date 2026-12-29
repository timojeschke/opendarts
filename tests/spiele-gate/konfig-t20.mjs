// Game set-ups for t20 (see konfig-atc.mjs). "against" needs two seats.
import { wert } from './konfig.mjs';
import { SPIELER, spielerWahl } from './konfig-spieler.mjs';

const ZIELE = ['T20', 'T19', 'T18', 'B', 'D'];
const AUFNAHMEN = [10, 5, 15, 20, 25, 30, 35, 40, 45, 50];
const JA_NEIN = [1, 0];
const MODI = ['together', 'against'];

export function konfigT20(g, next, modus) {
  const cfg = { target: wert(g, next, ZIELE), visits: wert(g, next, AUFNAHMEN), minus: wert(g, next, JA_NEIN), mode: wert(g, next, MODI), players: spielerWahl(g, next) };
  if (modus === 'gleich' && g >= SPIELER.length) { cfg.players = Math.max(cfg.players, 2); cfg.mode = 'against'; }   // a draw needs two seats
  if (cfg.players === 1) cfg.mode = 'together';
  return cfg;
}
export const ABDECKUNG_T20 = { target: ZIELE, visits: AUFNAHMEN, minus: JA_NEIN, mode: MODI, players: SPIELER };
