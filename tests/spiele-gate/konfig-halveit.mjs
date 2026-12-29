// Game set-ups for halveit (see konfig-atc.mjs). The random list is drawn by the page.
import { wert } from './konfig.mjs';
import { SPIELER, spielerWahl } from './konfig-spieler.mjs';

const LISTEN = ['standard', 'random'];
const STARTS = [40, 0];

export function konfigHalveit(g, next, modus) {
  const cfg = { list: wert(g, next, LISTEN), start: wert(g, next, STARTS), players: spielerWahl(g, next) };
  if (modus === 'gleich' && cfg.players < 2) cfg.players = 2;   // a draw needs two seats
  return cfg;
}
export const ABDECKUNG_HALVEIT = { list: LISTEN, start: STARTS, players: SPIELER };
