// Description of halveit for the gate (see spiel-atc.mjs).
import { konfigHalveit, ABDECKUNG_HALVEIT } from './konfig-halveit.mjs';
import { waehleHalveit, MODI_HALVEIT } from './lenker-halveit.mjs';
import { FEHLER_HALVEIT, KEINE_FEHLER_HALVEIT } from './fehler-halveit.mjs';
import { inhaltSoll, endeSoll } from './inhalt-halveit.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { sollBesuche } from './statistik.mjs';
import { UNDO_GESCHLOSSEN } from './undo-geschlossen.mjs';
import { ENDE_AKTIONEN_OHNE_KORREKTUR } from './ende-aktionen.mjs';

export default {
  ...UNDO_GESCHLOSSEN,
  ...ENDE_AKTIONEN_OHNE_KORREKTUR,
  partieTags: [...UNDO_GESCHLOSSEN.partieTags, ...ENDE_AKTIONEN_OHNE_KORREKTUR.partieTags],
  ...modellSpiel('halveit', ['targets', 'points', 'halvings', 'visit', 'round', 'target', 'turn', 'over', 'ranking', 'winner'], ['turn']),
  offeneKorrektur: 'fix',   // the page keeps a correction open until OK and decides then; the model takes every fix at once, nothing is compared inside the correction mode
  verdeckteKorrektur: true,
  // The end band names the winner when the seats play against each other and the game is not a draw; else it names nobody.
  bandSoll: (z) => z.winner ?? null,
  inhaltSoll, endeSoll,
  aufnahmeEnde: (z) => z.over || z.visitOver,
  // Session values per seat: throw list, darts and what else the page books (statistik.mjs).
  statistikSoll: (z) => { const { wuerfe, aufnahmen } = sollBesuche(z); return { wuerfe, darts: wuerfe.map((l) => l.length), punkte: [].concat(z.points), aufnahmen }; },
  ohneStatistik: { runde: 'the round is a field of the state and compared there (field round, tests/spiele-gate/s2-partien.mjs)', siege: 'the page keeps no win count in this game: it shows the ranking and stores only the best result (nothing a page test could cover)' },
  konfig: konfigHalveit, abdeckung: ABDECKUNG_HALVEIT, lenker: waehleHalveit, modi: MODI_HALVEIT, fehler: FEHLER_HALVEIT, keineFehler: KEINE_FEHLER_HALVEIT,
  // The page draws the random order by itself: the model gets what the page drew.
  optionen: (cfg, sicht) => (cfg.list === 'random' ? { ...cfg, targets: sicht.ziehungen() } : { ...cfg }),
};
