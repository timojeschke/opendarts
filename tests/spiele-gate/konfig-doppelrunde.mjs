// Game set-ups for doppelrunde (see konfig-atc.mjs). "against" needs two seats; the random order is drawn by the page.
import { wert } from './konfig.mjs';
import { SPIELER, spielerWahl } from './konfig-spieler.mjs';

const ORDNUNGEN = ['row', 'popular', 'random'];
const LIMITS = [9, 0, 3, 6, 12, 15, 18, 21, 24, 27, 30];   // darts per double: 0 = until hit
const JA_NEIN = [1, 0];
const MODI = ['together', 'against'];

export function konfigDoppelrunde(g, next, modus) {
  const cfg = { order: wert(g, next, ORDNUNGEN), dartsPerDouble: wert(g, next, LIMITS), bull: wert(g, next, JA_NEIN), mode: wert(g, next, MODI), players: spielerWahl(g, next) };
  if (modus === 'aussen' && g >= SPIELER.length) { cfg.bull = 1; cfg.dartsPerDouble = cfg.dartsPerDouble || 9; }   // the outer bull is thrown at the bull target
  if (cfg.players === 1) cfg.mode = 'together';
  return cfg;
}
export const ABDECKUNG_DOPPELRUNDE = { order: ORDNUNGEN, dartsPerDouble: LIMITS, bull: JA_NEIN, mode: MODI, players: SPIELER };
