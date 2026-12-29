// Description of bobs27 for the gate (see spiel-atc.mjs).
import { konfigBobs27, ABDECKUNG_BOBS27 } from './konfig-bobs27.mjs';
import { waehleBobs27, MODI_BOBS27 } from './lenker-bobs27.mjs';
import { FEHLER_BOBS27, KEINE_FEHLER_BOBS27 } from './fehler-bobs27.mjs';
import { inhaltSoll, endeSoll } from './inhalt-bobs27.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { sollSpuren } from './statistik.mjs';
import { AUSNAHMEN_ENDE } from './ausnahmen-ende.mjs';
import { UNDO_GESCHLOSSEN } from './undo-geschlossen.mjs';
import { ENDE_AKTIONEN } from './ende-aktionen.mjs';

export default {
  ...UNDO_GESCHLOSSEN,
  ...ENDE_AKTIONEN,
  partieTags: [...UNDO_GESCHLOSSEN.partieTags, ...ENDE_AKTIONEN.partieTags],
  ...modellSpiel('bobs27', ['score', 'position', 'target', 'visit', 'out', 'finished', 'turn', 'round', 'over', 'ranking', 'winner'], ['turn']),
  offeneKorrektur: 'fix',   // the page keeps a correction open until OK and decides then; the model takes every fix at once, nothing is compared inside the correction mode
  verdeckteKorrektur: true,
  inhaltSoll, endeSoll,
  aufnahmeEnde: (z) => z.over || z.visitOver,
  ausnahmen: AUSNAHMEN_ENDE,
  // The end question names the first place when several seats play against each other (the page always plays bobs27 against).
  bandSoll: (z) => ((z.options.players ?? 1) > 1 && z.ranking ? z.ranking[0] : null),
  // Session values per seat: throw list, darts and what else the page books (statistik.mjs).
  statistikSoll: (z) => { const darts = [].concat(z.position).map((n, i) => 3 * n + (z.turn === i && z.visit.length < 3 ? z.visit.length : 0)); return { wuerfe: sollSpuren(z, darts.length), darts, punkte: [].concat(z.score) }; },
  ohneStatistik: { aufnahmen: 'the page keeps no visit list in this game; its history list is compared by the content check (inhalt-pruefung.mjs, planted errors in fehler-bobs27.mjs)', runde: 'the round is a field of the state and compared there', siege: 'the page keeps no win count in this game: it shows the ranking and stores only the best result (nothing a page test could cover)' },
  konfig: konfigBobs27, abdeckung: ABDECKUNG_BOBS27, lenker: waehleBobs27, modi: MODI_BOBS27, fehler: FEHLER_BOBS27, keineFehler: KEINE_FEHLER_BOBS27,
};
