// Shared part of the descriptions of 121 and 61 (see spiel-121.mjs): endless games of attempts at a target.
import { modellSpiel } from './modell-spiel.mjs';
import { korrekturAufEins } from './korrektur-eins.mjs';
import { sitzungFelder, SITZUNG_AUFGESCHOBEN, SITZUNG_PLAIN } from './sitzung-felder.mjs';

// 61 falls 59 targets, and the corrections and undo steps of a steered game add to every failure (measured about 8 inputs per failure, so 59 failures need about 480 inputs and the limit is 600).
const EINGABEN_MAX = 100, EINGABEN_MAX_KURZ = 600, KURZ_DARTS = 3;
const FELDER = ['target', 'remaining', 'dartsUsed', 'visit', 'visitStart', 'bust', 'attemptResult', 'turn', 'highest', 'attempts', 'checks', ...SITZUNG_PLAIN];
// The page counts the attempt only at OK (known deviation result-at-ok).
const ZAEHLER = ['attempts', 'checks', ...SITZUNG_AUFGESCHOBEN];
// The list of attempts of these pages holds 80 entries.
const VERLAUF_GRENZE = 80;

// The page holds a question (check, bust, out) and refuses darts and undo until OK: a result or a bust that no open correction and no filling holds back.
export const FRAGE_OFFEN = { asked: (z) => !z.corr && !z.filled && (z.bust || z.attemptResult !== null) };

// aufgeschoben: the fields the page applies only at OK after the end of an attempt (known deviation result-at-ok).
export function versuchSpiel(game, extraFelder, aufgeschoben) {
  return {
    ...modellSpiel(game, [...FELDER, ...extraFelder], [], { ...FRAGE_OFFEN, ...sitzungFelder(VERLAUF_GRENZE) }, ['attempts', 'checks', 'thrown', ...SITZUNG_AUFGESCHOBEN]),
    // The attempt games have no winner and no end band; leiter170 and random name one and say so in their own description.
    endeAktionen: false,
    // S1 presses OK of an open correction before the OK of the visit (one button, two meanings); x01 needs the OK alone to find a question BACK lost.
    korrOkVorWeiter: true,
    eingabenMax: (o) => (o.darts === KURZ_DARTS ? EINGABEN_MAX_KURZ : EINGABEN_MAX), ohneNachspiel: true,
    // A visit is over after the third dart, after a bust and after the end of an attempt.
    aufnahmeEnde: (z) => z.visit.length === 3 || z.bust || z.attemptResult !== null,
    // The page asks (check, bust, out) after such a dart and holds the question until OK, undo does nothing meanwhile (sheets O-22, S-21).
    haltePause: (z) => z.bust || z.attemptResult !== null,
    korrekturZiel: korrekturAufEins,
    aufgeschoben: (z) => (z.attemptResult !== null ? [...aufgeschoben, ...ZAEHLER] : []),
    // While a correction is open the page has not asked its question yet: it shows no result and has not applied it.
    offeneKorrektur: true,   // the model knows the open correction (fixopen, ok); S2 leaves a correction open until a later input
    zufallKorrOffen: true,
    korrOffenFelder: (z) => (z.attemptResult !== null ? [...aufgeschoben, ...ZAEHLER, 'attemptResult'] : []),
  };
}
