// Description of doppelrunde for the gate (see spiel-atc.mjs).
import { konfigDoppelrunde, ABDECKUNG_DOPPELRUNDE } from './konfig-doppelrunde.mjs';
import { waehleDoppelrunde, MODI_DOPPELRUNDE } from './lenker-doppelrunde.mjs';
import { FEHLER_DOPPELRUNDE, KEINE_FEHLER_DOPPELRUNDE } from './fehler-doppelrunde.mjs';
import { inhaltSoll, endeSoll } from './inhalt-doppelrunde.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { sollSpuren } from './statistik.mjs';
import { AUSNAHMEN_ENDE } from './ausnahmen-ende.mjs';
import { UNDO_GESCHLOSSEN } from './undo-geschlossen.mjs';
import { ENDE_AKTIONEN } from './ende-aktionen.mjs';

export default {
  ...UNDO_GESCHLOSSEN,
  ...ENDE_AKTIONEN,
  partieTags: [...UNDO_GESCHLOSSEN.partieTags, ...ENDE_AKTIONEN.partieTags],
  ...modellSpiel('doppelrunde', ['targets', 'position', 'target', 'dartsOnTarget', 'hits', 'darts', 'visit', 'turn', 'round', 'over', 'ranking', 'winner'], ['turn']),
  offeneKorrektur: 'fix',   // the page keeps a correction open until OK and decides then; the model takes every fix at once, nothing is compared inside the correction mode
  verdeckteKorrektur: true,
  inhaltSoll, endeSoll,
  aufnahmeEnde: (z) => z.over || z.visitOver,
  ausnahmen: AUSNAHMEN_ENDE,
  // The end question names the first place when several seats play against each other.
  bandSoll: (z) => (z.options.players > 1 && z.options.mode === 'against' && z.ranking ? z.ranking[0] : null),
  // Session values per seat: throw list, darts and what else the page books (statistik.mjs).
  statistikSoll: (z) => ({ wuerfe: sollSpuren(z, z.options.players ?? 1), darts: [].concat(z.darts) }),
  ohneStatistik: { punkte: 'the game has no points, only hits and darts (compared as state fields and by the content check)', aufnahmen: 'the page keeps no visit list in this game; its history list is compared by the content check (inhalt-pruefung.mjs, planted errors in fehler-doppelrunde.mjs)', runde: 'the round is a field of the state and compared there', siege: 'the page keeps no win count in this game: it shows the ranking and stores only the best result (nothing a page test could cover)' },
  konfig: konfigDoppelrunde, abdeckung: ABDECKUNG_DOPPELRUNDE, lenker: waehleDoppelrunde, modi: MODI_DOPPELRUNDE, fehler: FEHLER_DOPPELRUNDE, keineFehler: KEINE_FEHLER_DOPPELRUNDE,
  // The page draws the random order by itself: the model gets what the page drew.
  optionen: (cfg, sicht) => (cfg.order === 'random' ? { ...cfg, targets: sicht.ziehungen() } : { ...cfg }),
};
