// Description of killer for the gate (see spiel-atc.mjs).
import { konfigKiller, ABDECKUNG_KILLER } from './konfig-killer.mjs';
import { waehleKiller, MODI_KILLER } from './lenker-killer.mjs';
import { FEHLER_KILLER, KEINE_FEHLER_KILLER } from './fehler-killer.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { AUSNAHMEN_ENDE } from './ausnahmen-ende.mjs';
import { bilanzKiller, sollKiller } from './statistik.mjs';

export default {
  ...modellSpiel('killer', ['number', 'lives', 'hits', 'killer', 'out', 'dartsThrown', 'visit', 'turn', 'over', 'winner']),
  offeneKorrektur: true,   // the page keeps the darts after a correction until OK (K-15)
  bilanz: bilanzKiller, statistikSoll: sollKiller,   // the throw list (statistik.mjs)
  statistikOptionen: { players: 2, draws: [1, 2] },
  ohneStatistik: { darts: 'compared as dartsThrown', punkte: 'killer scores no points' },
  // the winning dart of a player waits for OK (end-needs-ok); no example has darts behind a win made by correction (nurS2: S1 need not see it)
  ausnahmen: { ...AUSNAHMEN_ENDE, endeAufnahmeSteht: Object.assign((...a) => AUSNAHMEN_ENDE.endeAufnahmeSteht(...a), { nurS2: true }) },
  konfig: konfigKiller, abdeckung: ABDECKUNG_KILLER, lenker: waehleKiller, modi: MODI_KILLER, fehler: FEHLER_KILLER, keineFehler: KEINE_FEHLER_KILLER,
  // The page draws the numbers by itself (numbers "random"): the model gets what the page drew.
  optionen: (cfg, sicht) => ({ ...cfg, draws: sicht.ziehungen() }),
  // The visit of a seat that puts itself out ends by itself on the page (K-08); the model needs next for it, like for every visit.
  aufnahmeEnde: (z) => z.over || z.visit.length === 3 || z.out[z.turn],
  // Pause of the page after a seat put itself out, also with the third dart (known deviation undo-fix-during-pause).
  haltePause: (z) => !z.over && z.out[z.turn],
};
