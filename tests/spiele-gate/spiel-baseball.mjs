// Description of baseball for the gate (see spiel-atc.mjs).
import { konfigBaseball, ABDECKUNG_BASEBALL } from './konfig-baseball.mjs';
import { waehleBaseball, MODI_BASEBALL } from './lenker-baseball.mjs';
import { FEHLER_BASEBALL, KEINE_FEHLER_BASEBALL } from './fehler-baseball.mjs';
import { modellSpiel } from './modell-spiel.mjs';

export default {
  ...modellSpiel('baseball', ['runs', 'dartsThrown', 'inning', 'target', 'visit', 'out', 'turn', 'over', 'winner']),
  offeneKorrektur: 'fix',   // the page keeps a correction open until OK; nothing is decided inside a visit, so the model takes each fix at once
  konfig: konfigBaseball, abdeckung: ABDECKUNG_BASEBALL, lenker: waehleBaseball, modi: MODI_BASEBALL, fehler: FEHLER_BASEBALL, keineFehler: KEINE_FEHLER_BASEBALL,
};
