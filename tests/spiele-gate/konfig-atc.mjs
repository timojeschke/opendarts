// Game set-ups for atc: the first games walk through every value of every setting, later games draw (see konfig.mjs).
import { wert } from './konfig.mjs';

const ORDNUNGEN = ['up', 'down', 'random'];
const FELDER = ['all', 'double', 'treble'];
const SPIELER = [1, 2, 3, 4, 5, 6, 7, 8];
const JA_NEIN = [1, 0];
const SOLO_ANTEIL = 0.35;

export const konfigAtc = (g, next, modus) => {
  const cfg = { order: wert(g, next, ORDNUNGEN), bull: wert(g, next, JA_NEIN), field: wert(g, next, FELDER), jump: wert(g, next, JA_NEIN), players: wert(g, next, SPIELER) };
  // The mode "ende" aims at the clamp of a jump at the end of the list (A-04/end, A-04/bull): jumps need field "all".
  if (modus === 'ende' && g >= ORDNUNGEN.length * FELDER.length) { cfg.field = 'all'; cfg.jump = 1; }
  // A game played alone ends by its own finish (A-09/solo): a share of the aiming games is played alone.
  if ((modus === 'zielen' || modus === 'ring') && g >= SPIELER.length && next() < SOLO_ANTEIL) cfg.players = 1;
  return cfg;
};
export const ABDECKUNG_ATC = { order: ORDNUNGEN, bull: JA_NEIN, field: FELDER, jump: JA_NEIN, players: SPIELER };
