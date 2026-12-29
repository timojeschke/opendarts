// Description of random for the gate (see spiel-leiter170.mjs).
import { konfigRandom, ABDECKUNG_RANDOM } from './konfig-random.mjs';
import { waehleRandom, MODI_RANDOM } from './lenker-random.mjs';
import { FEHLER_RANDOM, KEINE_FEHLER_RANDOM } from './fehler-random.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { endeGehalten as endeUnterschied, bleibt, bleibtOder, rundeWeiter, ergebnisFolgt } from './ende-anzeige.mjs';
import { sitzungFelder, SITZUNG_AUFGESCHOBEN, SITZUNG_PLAIN } from './sitzung-felder.mjs';
import { UNDO_GESCHLOSSEN } from './undo-geschlossen.mjs';
import { korrekturAufEins } from './korrektur-eins.mjs';

// A game with endless rounds is stopped by S2 after this many inputs.
const EINGABEN_MAX = 300;
// The list of attempts of this page holds 300 entries.
const VERLAUF_GRENZE = 300;
// Until OK the page has not yet counted the end of an attempt (known deviation result-at-ok).
const AUFGESCHOBEN = ['attemptResult', 'open', 'checks', 'dartsChecks', 'attempts', 'round', 'over', 'ranking', 'winner', 'turn', 'target', ...SITZUNG_AUFGESCHOBEN];
// What the page shows after the OK that ended the game (known deviation game-end-display): no question is open any more, the last visit,
// the round and the target stay as they were before that OK (`vorher`), the results of the seats stay or go.
const REGELN_ENDE = { attemptResult: ergebnisFolgt, bust: bleibt, round: bleibt, target: bleibt, visit: bleibt, visitStart: bleibt };
const endeGehalten = (vorher, app) => endeUnterschied(vorher, app, REGELN_ENDE);

const ENDE_ANZEIGE = ['attemptResult', 'bust', 'round', 'target', 'visit', 'visitStart'];

// The attempt result of the seat on turn: one value together, one per seat against.
const ergebnisAmZug = (z) => (Array.isArray(z.attemptResult) ? z.attemptResult[z.turn] : z.attemptResult);

export default {
  ...modellSpiel('random', ['target', 'remaining', 'dartsUsed', 'visit', 'visitStart', 'bust', 'attemptResult', 'open', 'turn', 'starter', 'round', 'checks', 'dartsChecks', 'attempts', ...SITZUNG_PLAIN, 'over', 'ranking', 'winner'], ['asked'], { asked: (z) => !z.corr && !z.filled && (z.bust || ergebnisAmZug(z) !== null), ...sitzungFelder(VERLAUF_GRENZE) }, ['attempts', 'thrown', ...SITZUNG_AUFGESCHOBEN]),
  ...UNDO_GESCHLOSSEN,
  konfig: konfigRandom, abdeckung: ABDECKUNG_RANDOM, lenker: waehleRandom, modi: MODI_RANDOM, fehler: FEHLER_RANDOM, keineFehler: KEINE_FEHLER_RANDOM,
  // The page draws by chance: the model gets the list the adapter fed to the page.
  optionen: (cfg, sicht) => ({ ...cfg, draws: sicht.ziehungen() }),
  endeGehalten,
  eingabenMax: EINGABEN_MAX, korrekturZiel: korrekturAufEins,
  aufnahmeEnde: (z) => z.over || z.visit.length === 3 || z.bust || ergebnisAmZug(z) !== null,
  haltePause: (z) => !z.over && (z.bust || ergebnisAmZug(z) !== null),
  // While a correction is open the page has not asked its question yet: it shows no result and has not applied it.
  // The end band names the first place when the seats play against each other; else it names nobody.
  endeAktionen: true,
  korrOkVorWeiter: true,   // see versuch-spiel.mjs
  bandSoll: (z) => (Array.isArray(z.ranking) && z.ranking.length > 1 ? z.ranking[0] : null),
  offeneKorrektur: true,   // the model knows the open correction (fixopen, ok); S2 leaves a correction open until a later input
  zufallKorrOffen: true,
  korrOffenFelder: (z) => (ergebnisAmZug(z) !== null ? AUFGESCHOBEN : []),
  aufgeschoben: (z, app) => (app.over ? ENDE_ANZEIGE : ergebnisAmZug(app) !== null ? AUFGESCHOBEN : z.over ? ENDE_ANZEIGE : []),
};
