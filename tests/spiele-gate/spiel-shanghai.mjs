// Description of shanghai for the gate (see spiel-atc.mjs).
import { konfigShanghai, ABDECKUNG_SHANGHAI } from './konfig-shanghai.mjs';
import { waehleShanghai, MODI_SHANGHAI } from './lenker-shanghai.mjs';
import { FEHLER_SHANGHAI, KEINE_FEHLER_SHANGHAI } from './fehler-shanghai.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { AUSNAHMEN_ENDE } from './ausnahmen-ende.mjs';

export default {
  ...modellSpiel('shanghai', ['points', 'dartsThrown', 'round', 'target', 'visit', 'shanghai', 'turn', 'over', 'winner']),
  offeneKorrektur: true,   // the page keeps the darts after a correction until OK
  ausnahmen: AUSNAHMEN_ENDE,   // the winning dart of a player waits for OK (end-needs-ok)
  konfig: konfigShanghai, abdeckung: ABDECKUNG_SHANGHAI, lenker: waehleShanghai, modi: MODI_SHANGHAI, fehler: FEHLER_SHANGHAI, keineFehler: KEINE_FEHLER_SHANGHAI,
};
