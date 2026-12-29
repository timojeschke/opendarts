// Game set-ups for 100darts (see konfig-atc.mjs). "against" needs two seats.
import { wert } from './konfig.mjs';
import { SPIELER, spielerWahl } from './konfig-spieler.mjs';

const ANZAHLEN = [100, ...Array.from({ length: 30 }, (_, i) => (i + 1) * 10).filter((n) => n !== 100)];   // darts per seat: 10 to 300
const ZIELE = ['T20', 'T19', 'B', 'free'];
const MODI = ['together', 'against'];

const DARTS_MAX = 300;   // darts of all seats together once the list is walked through: long games would dominate the run time

export function konfig100darts(g, next, modus) {
  const cfg = { darts: wert(g, next, ANZAHLEN), target: wert(g, next, ZIELE), mode: wert(g, next, MODI), players: spielerWahl(g, next) };
  if (g >= ANZAHLEN.length && cfg.darts * cfg.players > DARTS_MAX) cfg.darts = Math.max(10, Math.floor(DARTS_MAX / cfg.players / 10) * 10);
  if (modus === 'gleich' && g >= SPIELER.length) { cfg.players = Math.max(cfg.players, 2); cfg.mode = 'against'; }   // a draw needs two seats
  if (cfg.players === 1) cfg.mode = 'together';
  return cfg;
}
export const ABDECKUNG_100DARTS = { darts: ANZAHLEN, target: ZIELE, mode: MODI, players: SPIELER };
