// Game set-ups for shanghai (see konfig-atc.mjs). A size cap keeps single games short.
import { wert } from './konfig.mjs';

const RUNDEN = [7, 20];
const JA_NEIN = [1, 0];
const SPIELER = [1, 2, 3, 4, 5, 6, 7, 8];
const SOLO_ANTEIL = 0.8;
const GROESSE_MAX = 60;   // players x rounds

export function konfigShanghai(g, next, modus) {
  const cfg = { rounds: wert(g, next, RUNDEN), shanghaiWins: wert(g, next, JA_NEIN), players: wert(g, next, SPIELER) };
  // The mode "shanghai" aims at a Shanghai: a share of those games is played alone, so the solo end (G-06/solo) is met as often as the others.
  if (modus === 'shanghai' && g >= SPIELER.length && next() < 0.5) { cfg.players = 1; cfg.shanghaiWins = 1; }
  // The solo end by rounds (G-10/solo) has no Shanghai: it comes from the games that play on without a Shanghai, so a share of the miss games is played alone (the all-miss games stay for the draw).
  if (modus === 'fehl' && g >= SPIELER.length && next() < SOLO_ANTEIL) cfg.players = 1;
  if (cfg.players * cfg.rounds > GROESSE_MAX) cfg.players = Math.floor(GROESSE_MAX / cfg.rounds);
  return cfg;
}
export const ABDECKUNG_SHANGHAI = { rounds: RUNDEN, shanghaiWins: JA_NEIN, players: SPIELER };
