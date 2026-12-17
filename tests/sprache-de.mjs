// Testhilfe: ein deutsches `Sprache` für Tests, die Seitenskripte in einer vm ohne DOM ausführen.
// Gleiche Schnittstelle wie assets/sprache.js bei Deutsch: Text bleibt, Platzhalter {name} werden gefüllt, Zahl und Datum de-DE.
export const SpracheDe = {
  aktuell: 'de',
  t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (ganz, n) => (n in werte ? String(werte[n]) : ganz)) : text),
  zahl: (n, opts) => new Intl.NumberFormat('de-DE', opts).format(n),
  datum: (d, opts) => new Intl.DateTimeFormat('de-DE', opts).format(d instanceof Date ? d : new Date(d)),
  setze() {},
  woerterbuch() {},
};
