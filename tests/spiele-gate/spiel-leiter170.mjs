// Description of leiter170 for the gate (see spiel-atc.mjs).
import { konfigLeiter170, ABDECKUNG_LEITER170 } from './konfig-leiter170.mjs';
import { waehleLeiter170, MODI_LEITER170 } from './lenker-leiter170.mjs';
import { FEHLER_LEITER170, KEINE_FEHLER_LEITER170 } from './fehler-leiter170.mjs';
import { modellSpiel } from './modell-spiel.mjs';
import { endeGehalten as endeUnterschied, startOderRest, bleibtOder, rundeWeiter, ergebnisFolgt } from './ende-anzeige.mjs';
import { FRAGE_OFFEN } from './versuch-spiel.mjs';
import { sitzungFelder, SITZUNG_AUFGESCHOBEN, SITZUNG_PLAIN } from './sitzung-felder.mjs';
import { UNDO_GESCHLOSSEN } from './undo-geschlossen.mjs';
import { korrekturAufEins } from './korrektur-eins.mjs';

// The game can be long (a wide ladder): S2 stops it after this many inputs.
const EINGABEN_MAX = 300;
// The list of attempts of this page holds 300 entries.
const VERLAUF_GRENZE = 300;
// The page applies the end of an attempt only at OK (known deviation result-at-ok): until then these fields keep the old values.
const AUFGESCHOBEN = ['turn', 'rung', 'remaining', 'dartsUsed', 'highest', 'totalDarts', 'done', 'round', 'attempts', 'checks', 'finishDarts', 'bandDarts', 'bandRung', 'bestDarts', 'bestRung', 'over', 'ranking', 'winner', 'seatAttempts', 'seatChecks', ...SITZUNG_AUFGESCHOBEN];

const gegen = (z) => Array.isArray(z.done);
// The darts the end band shows: the winner's darts for the ladder when seats play against each other, else all darts of the seats.
const bandDarts = (z) => {
  if (!z.over) return null;
  if (!gegen(z)) return z.totalDarts;
  return z.ranking.length > 1 ? (z.done[z.ranking[0]] ? z.finishDarts[z.ranking[0]] : null) : 0;
};
// The rung the end band names when it shows no finished ladder: the highest rung of the winner.
const bandRung = (z) => (z.over && gegen(z) && z.ranking.length > 1 && !z.done[z.ranking[0]] ? z.highest[z.ranking[0]] : null);
// The best values the profiles keep after the game (the page writes them in its end routine). Before that the profiles keep what they
// held at the start (presets, else nothing). A seat keeps its best rung unless this game went higher, and its best darts unless the
// darts of its finished ladder are fewer; a profile with no best darts takes them.
const vorher = (z, feld) => z.options.presets?.[feld] ?? Array(z.options.players).fill(0);
const bestRung = (z) => {
  const pre = vorher(z, 'best');
  if (!z.over) return pre;
  return pre.map((b, i) => Math.max(b, gegen(z) ? z.highest[i] : z.highest));
};
const bestDarts = (z) => {
  const pre = vorher(z, 'bestDarts');
  if (!z.over) return pre;
  return pre.map((b, i) => {
    const fertig = gegen(z) ? z.finishDarts[i] : z.totalDarts;   // the darts of the finished ladder, null when the seat is not done
    return fertig && (!b || fertig < b) ? fertig : b;
  });
};

// What the page shows after the OK that ended the game (known deviation game-end-display): the last visit stays or is gone, the round has
// moved on by at most one, the result stays or goes with its question; the start value of the visit may be that of a seat's next attempt.
// `vorher` of `endeGehalten` is the page state before that OK.
const REGELN_ENDE = { attemptResult: ergebnisFolgt, bust: bleibtOder(false), visit: bleibtOder([]), visitStart: startOderRest, round: rundeWeiter };
const endeGehalten = (vorher, app) => endeUnterschied(vorher, app, REGELN_ENDE);

const ENDE_ANZEIGE = ['attemptResult', 'bust', 'round', 'visit', 'visitStart'];

export default {
  ...modellSpiel('leiter170', ['rung', 'remaining', 'dartsUsed', 'visit', 'visitStart', 'bust', 'attemptResult', 'turn', 'highest', 'totalDarts', 'done', 'round', 'attempts', 'checks', ...SITZUNG_PLAIN, 'seatAttempts', 'seatChecks', 'finishDarts', 'over', 'ranking', 'winner'], ['asked'], { ...FRAGE_OFFEN, ...sitzungFelder(VERLAUF_GRENZE), bandDarts, bandRung, bestDarts, bestRung }, ['attempts', 'checks', 'thrown', 'finishDarts', 'seatAttempts', 'seatChecks', ...SITZUNG_AUFGESCHOBEN]),
  ...UNDO_GESCHLOSSEN,
  konfig: konfigLeiter170, abdeckung: ABDECKUNG_LEITER170, lenker: waehleLeiter170, modi: MODI_LEITER170, fehler: FEHLER_LEITER170, keineFehler: KEINE_FEHLER_LEITER170,
  endeGehalten,
  eingabenMax: EINGABEN_MAX, korrekturZiel: korrekturAufEins,
  aufnahmeEnde: (z) => z.over || z.visit.length === 3 || z.bust || z.attemptResult !== null,
  haltePause: (z) => !z.over && (z.bust || z.attemptResult !== null),
  // z: the model state, app: the page state. While the page holds its question the fields above are not compared. After the OK that
  // shows the end of the game the page still differs in the display fields (known deviation game-end-display).
  aufgeschoben: (z, app) => (app.attemptResult !== null ? AUFGESCHOBEN : z.over ? ENDE_ANZEIGE : []),
  // While a correction is open the page has not asked its question yet: it shows no result and has not applied it.
  // The end band names the first place when the seats play against each other; else it names nobody.
  endeAktionen: true,
  korrOkVorWeiter: true,   // see versuch-spiel.mjs
  bandSoll: (z) => (Array.isArray(z.ranking) && z.ranking.length > 1 ? z.ranking[0] : null),
  offeneKorrektur: true,   // the model knows the open correction (fixopen, ok); S2 leaves a correction open until a later input
  zufallKorrOffen: true,
  korrOffenFelder: (z) => (z.attemptResult !== null ? [...AUFGESCHOBEN, 'attemptResult'] : []),
};
