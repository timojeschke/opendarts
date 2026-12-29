// Description of 121 for the gate (see spiel-atc.mjs).
import { konfig121, ABDECKUNG_121 } from './konfig-121.mjs';
import { waehle121, MODI_121 } from './lenker-121.mjs';
import { FEHLER_121, KEINE_FEHLER_121 } from './fehler-121.mjs';
import { UNDO_GESCHLOSSEN } from './undo-geschlossen.mjs';
import { versuchSpiel } from './versuch-spiel.mjs';

export default {
  ...versuchSpiel('121', ['protected'], ['protected', 'highest']),
  ...UNDO_GESCHLOSSEN,
  konfig: konfig121, abdeckung: ABDECKUNG_121, lenker: waehle121, modi: MODI_121, fehler: FEHLER_121, keineFehler: KEINE_FEHLER_121,
};
