// Description of shanghai for the gate (see spiel-atc.mjs).
import { konfigShanghai, ABDECKUNG_SHANGHAI } from './konfig-shanghai.mjs';
import { waehleShanghai, MODI_SHANGHAI } from './lenker-shanghai.mjs';
import { FEHLER_SHANGHAI, KEINE_FEHLER_SHANGHAI } from './fehler-shanghai.mjs';
import { modellSpiel } from './modell-spiel.mjs';

export default {
  ...modellSpiel('shanghai', ['points', 'dartsThrown', 'round', 'target', 'visit', 'shanghai', 'turn', 'over', 'winner']),
  offeneKorrektur: true,   // the page keeps the darts after a correction until OK
  konfig: konfigShanghai, abdeckung: ABDECKUNG_SHANGHAI, lenker: waehleShanghai, modi: MODI_SHANGHAI, fehler: FEHLER_SHANGHAI, keineFehler: KEINE_FEHLER_SHANGHAI,
};
