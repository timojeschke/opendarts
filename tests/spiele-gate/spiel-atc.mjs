// Description of atc (Around the Clock) for the gate (see spiel-x01.mjs).
import { konfigAtc, ABDECKUNG_ATC } from './konfig-atc.mjs';
import { waehleAtc, MODI_ATC } from './lenker-atc.mjs';
import { FEHLER_ATC, KEINE_FEHLER_ATC } from './fehler-atc.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { AUSNAHMEN_ENDE } from './ausnahmen-ende.mjs';

export default {
  ...modellSpiel('atc', ['targets', 'position', 'target', 'darts', 'visit', 'turn', 'over', 'winner']),
  offeneKorrektur: true,   // the page keeps the darts after a correction until OK (A-12)
  ausnahmen: AUSNAHMEN_ENDE,   // the winning dart of a player waits for OK (end-needs-ok)
  konfig: konfigAtc, abdeckung: ABDECKUNG_ATC, lenker: waehleAtc, modi: MODI_ATC, fehler: FEHLER_ATC, keineFehler: KEINE_FEHLER_ATC,
  // The page draws the random order by itself: the model gets what the page drew.
  optionen: (cfg, sicht) => (cfg.order === 'random' ? { ...cfg, draws: sicht.ziehungen() } : { ...cfg }),
};
