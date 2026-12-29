// Game set-ups for bobs27 (see konfig-atc.mjs).
import { wert } from './konfig.mjs';
import { SPIELER, spielerWahl } from './konfig-spieler.mjs';

const JA_NEIN = [1, 0];
const AUS = ['below', 'zero'];

export function konfigBobs27(g, next, modus) {
  const cfg = { bull: wert(g, next, JA_NEIN), outAt: wert(g, next, AUS), players: spielerWahl(g, next) };
  // The top score needs every dart to hit: a few seats keep these long games short.
  if (modus === 'plan' && g >= SPIELER.length) cfg.players = 1 + (g % 3);
  return cfg;
}
export const ABDECKUNG_BOBS27 = { bull: JA_NEIN, outAt: AUS, players: SPIELER };
