// Description of t20 for the gate (see spiel-atc.mjs).
import { konfigT20, ABDECKUNG_T20 } from './konfig-t20.mjs';
import { waehleT20, MODI_T20 } from './lenker-t20.mjs';
import { FEHLER_T20, KEINE_FEHLER_T20 } from './fehler-t20.mjs';
import { inhaltSoll, endeSoll } from './inhalt-t20.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { sollBesuche } from './statistik.mjs';
import { AUSNAHMEN_ENDE } from './ausnahmen-ende.mjs';
import { UNDO_GESCHLOSSEN } from './undo-geschlossen.mjs';
import { ENDE_AKTIONEN_OHNE_KORREKTUR } from './ende-aktionen.mjs';

const nurS2 = (f) => Object.assign((...a) => f(...a), { nurS2: true });

// Only the one count the page is ahead by: the seat at the oche, by one visit.
const zaehltFrueh = (soll, ist) => ist.visitsDone.every((n, i) => n === soll.visitsDone[i] + (i === soll.turn ? 1 : 0));

export default {
  ...UNDO_GESCHLOSSEN,
  ...ENDE_AKTIONEN_OHNE_KORREKTUR,
  partieTags: [...UNDO_GESCHLOSSEN.partieTags, ...ENDE_AKTIONEN_OHNE_KORREKTUR.partieTags],
  ...modellSpiel('t20', ['points', 'fullHits', 'visitsDone', 'visit', 'turn', 'over', 'ranking', 'winner'], ['turn']),
  offeneKorrektur: 'fix',   // the page keeps a correction open until OK and decides then; the model takes every fix at once, nothing is compared inside the correction mode
  verdeckteKorrektur: true,
  // The end band names the winner when the seats play against each other and the game is not a draw; else it names nobody.
  bandSoll: (z) => z.winner ?? null,
  aufnahmeEnde: (z) => z.over || z.visitOver,
  inhaltSoll, endeSoll,
  // The page counts a visit at its third dart, the sheet at OK (known deviation visitsDoneFrueh).
  // The two end exceptions show only in games where OK fills a last visit; no example plays that (nurS2: S1 need not see them).
  ausnahmen: { endeMitOk: nurS2(AUSNAHMEN_ENDE.endeMitOk), endeAufnahmeBleibt: nurS2(AUSNAHMEN_ENDE.endeAufnahmeBleibt), visitsDoneFrueh: (soll, ist) => (soll.visit.length === 3 && zaehltFrueh(soll, ist) ? ['visitsDone'] : []) },
  // Session values per seat: throw list, darts and what else the page books (statistik.mjs).
  statistikSoll: (z) => { const { wuerfe, aufnahmen } = sollBesuche(z), sitze = wuerfe.length, gebucht = [].concat(z.visitsDone).reduce((a, b) => a + b, 0); return { wuerfe, darts: wuerfe.map((l) => l.length), punkte: [].concat(z.points), aufnahmen, runde: z.over ? Math.ceil(gebucht / sitze) : 1 + Math.floor(gebucht / sitze) }; },
  ohneStatistik: { siege: 'the page keeps no win count in this game: it shows the ranking and stores only the best result (nothing a page test could cover)' },
  konfig: konfigT20, abdeckung: ABDECKUNG_T20, lenker: waehleT20, modi: MODI_T20, fehler: FEHLER_T20, keineFehler: KEINE_FEHLER_T20,
};
