// Game set-ups for baseball (see konfig-atc.mjs).
import { wert } from './konfig.mjs';

const INNINGS = [9, 3];
const JA_NEIN = [0, 1];
const EXTRA = ['bull', 'ten'];
const SPIELER = [1, 2, 3, 4, 5, 6, 7, 8];
const SOLO_ANTEIL = 0.25;

export const konfigBaseball = (g, next, modus) => {
  const cfg = { innings: wert(g, next, INNINGS), bull: wert(g, next, JA_NEIN), extra: wert(g, next, EXTRA), players: wert(g, next, SPIELER) };
  // One seat alone ends the game after its innings (I-09/solo): a share of the aiming games is played alone.
  if ((modus === 'zielen' || modus === 'spitze') && g >= SPIELER.length && next() < SOLO_ANTEIL) cfg.players = 1;
  return cfg;
};
export const ABDECKUNG_BASEBALL = { innings: INNINGS, bull: JA_NEIN, extra: EXTRA, players: SPIELER };
