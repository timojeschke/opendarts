// After the OK that ends a game the page of leiter170 and random still shows part of the last visit (known deviation game-end-display, the
// sheets empty it). Instead of leaving these fields out of the comparison, each field has a rule for what the page may show.
const gleich = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// regeln: field -> (value before that OK, value now, the page state now) => allowed. before / app: the page states. null when every rule holds.
export function endeGehalten(vorher, app, regeln) {
  for (const [feld, erlaubt] of Object.entries(regeln)) {
    if (!erlaubt(vorher[feld], app[feld], app)) return { feld, a: app[feld], b: `a value the rule of the field allows (before the OK: ${JSON.stringify(vorher[feld])})` };
  }
  return null;
}

// The value stays as it was, or the page has put the empty value in its place.
export const bleibtOder = (leer) => (vorher, jetzt) => gleich(jetzt, vorher) || gleich(jetzt, leer);
// The value stays as it was.
export const bleibt = (vorher, jetzt) => gleich(jetzt, vorher);
// The start value of the visit stays, or it is the rest of a seat that has begun its next attempt.
export const startOderRest = (vorher, jetzt, app) => gleich(jetzt, vorher) || [app.remaining].flat().includes(jetzt);
// The round counter stays or has moved on by one.
export const rundeWeiter = (vorher, jetzt) => jetzt === vorher || jetzt === vorher + 1;
// The result of an attempt: one value, or one per seat. Each is empty, a check or a failure, and a seat that had its result keeps it.
export const ergebnisFolgt = (vorher, jetzt) => {
  const alle = Array.isArray(jetzt) ? jetzt : [jetzt];
  const frueher = Array.isArray(vorher) ? vorher : [vorher];
  return alle.every((e) => e === null || e === 'check' || e === 'failure') && frueher.every((e, i) => e === null || alle[i] === e || alle[i] === null);
};
