// The session statistics of the four attempt games, compared with the model: the list of throws with thrower, score before the dart and
// check mark, the list of attempts (target, result, darts) and the streak of checks. The page counts them at OK (known deviation
// result-at-ok), so the fields that change at the end of an attempt are held back while it stands (SITZUNG_AUFGESCHOBEN).
// Not compared, with the reason: see README, "What is not compared".

// The list of attempts the page keeps: newest first, at most `grenze` entries (121 and 61 keep 80, leiter170 and random 300).
export const sitzungFelder = (grenze) => ({
  thrown: (z) => z.thrown.map(({ n, m, seat, remaining }) => ({ n, m, seat, remaining })),
  checkMarks: (z) => z.thrown.flatMap((w, i) => (w.check ? [i] : [])),
  history: (z) => z.history.slice(0, grenze),
});

// The names of the fields above and of the plain model fields of the streak.
export const SITZUNG_NAMEN = ['thrown', 'checkMarks', 'history', 'streak', 'bestStreak'];
export const SITZUNG_AUFGESCHOBEN = ['checkMarks', 'history', 'streak', 'bestStreak'];
export const SITZUNG_PLAIN = ['streak', 'bestStreak'];
