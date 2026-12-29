// Description of 61 for the gate (see spiel-atc.mjs). The model has no protected value.
import { konfig61, ABDECKUNG_61 } from './konfig-121.mjs';
import { waehle121, MODI_121 } from './lenker-121.mjs';
import { FEHLER_61, KEINE_FEHLER_61 } from './fehler-61.mjs';
import { UNDO_GESCHLOSSEN } from './undo-geschlossen.mjs';
import { versuchSpiel } from './versuch-spiel.mjs';

export default {
  ...versuchSpiel('61', [], ['highest']),
  ...UNDO_GESCHLOSSEN,
  konfig: konfig61, abdeckung: ABDECKUNG_61, lenker: waehle121, modi: MODI_121, fehler: FEHLER_61, keineFehler: KEINE_FEHLER_61,
};
