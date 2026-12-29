// Game set-ups for killer (see konfig-atc.mjs). The numbers "throw" are given out by throwing on the page, which is not a rule of the sheet: not played.
import { wert } from './konfig.mjs';

const LEBEN = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const MODI = ['collect', 'double'];
const JA_NEIN = [1, 0];
const ZAHLEN = ['random', 'choose'];
const SPIELER = [2, 3, 4, 5, 6, 7, 8];   // the sheet and the page need at least 2 seats

export const konfigKiller = (g, next) => ({
  lives: wert(g, next, LEBEN), mode: wert(g, next, MODI), ownNumber: wert(g, next, JA_NEIN), numbers: wert(g, next, ZAHLEN), players: wert(g, next, SPIELER),
});
export const ABDECKUNG_KILLER = { lives: LEBEN, mode: MODI, ownNumber: JA_NEIN, numbers: ZAHLEN, players: SPIELER };
