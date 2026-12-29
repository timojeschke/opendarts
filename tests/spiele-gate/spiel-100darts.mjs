// Description of 100darts for the gate (see spiel-atc.mjs).
import { konfig100darts, ABDECKUNG_100DARTS } from './konfig-100darts.mjs';
import { waehle100darts, MODI_100DARTS } from './lenker-100darts.mjs';
import { FEHLER_100DARTS, KEINE_FEHLER_100DARTS } from './fehler-100darts.mjs';
import { inhaltSoll, endeSoll } from './inhalt-100darts.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { sollBesuche } from './statistik.mjs';
import { UNDO_GESCHLOSSEN } from './undo-geschlossen.mjs';
import { ENDE_AKTIONEN_OHNE_KORREKTUR } from './ende-aktionen.mjs';

export default {
  ...UNDO_GESCHLOSSEN,
  ...ENDE_AKTIONEN_OHNE_KORREKTUR,
  partieTags: [...UNDO_GESCHLOSSEN.partieTags, ...ENDE_AKTIONEN_OHNE_KORREKTUR.partieTags],
  ...modellSpiel('100darts', ['points', 'darts', 'inTarget', 'visit', 'turn', 'over', 'ranking', 'winner'], ['turn']),
  offeneKorrektur: 'fix',   // the page keeps a correction open until OK and decides then; the model takes every fix at once, nothing is compared inside the correction mode
  verdeckteKorrektur: true,
  // The end band names the winner when the seats play against each other and the game is not a draw; else it names nobody.
  bandSoll: (z) => z.winner ?? null,
  inhaltSoll, endeSoll,
  aufnahmeEnde: (z) => z.over || z.visitOver,
  // The last visit of a seat has fewer than three darts when the count is not a multiple of three.
  // Session values per seat: throw list, darts and what else the page books (statistik.mjs).
  statistikSoll: (z) => { const { wuerfe, aufnahmen } = sollBesuche(z), darts = [].concat(z.darts), gebucht = darts.reduce((a, d, i) => a + Math.ceil((d - (z.turn === i ? z.visit.length : 0)) / 3), 0); return { wuerfe, darts, punkte: [].concat(z.points), aufnahmen, runde: z.over ? Math.max(1, Math.ceil(gebucht / darts.length)) : 1 + Math.floor(gebucht / darts.length) }; },
  ohneStatistik: { siege: 'the page keeps no win count in this game: it shows the ranking and stores only the best result (nothing a page test could cover)' },
  konfig: konfig100darts, abdeckung: ABDECKUNG_100DARTS, lenker: waehle100darts, modi: MODI_100DARTS, fehler: FEHLER_100DARTS, keineFehler: KEINE_FEHLER_100DARTS,
};
