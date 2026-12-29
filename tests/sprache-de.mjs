// Test helper: a German `Sprache` for tests that run page scripts in a vm without a DOM.
// Same interface as assets/sprache.js for German: text stays, placeholders {name} are filled, number and date de-DE.
import { seite } from './sprache-attrappe.mjs';

// The singular rule (1 AUFNAHME) comes from the real assets/sprache.js, so that these tests see what the page shows.
const echt = (() => { const s = seite({ sprachen: ['de-DE'] }); s.laden('sprache.js'); return s.sprache(); })();

// Building an Intl formatter is slow and the pages ask for one on every redraw: keep one per set of options.
const formate = new Map();
const formatDatum = (opts) => {
  const schluessel = JSON.stringify(opts ?? null);
  if (!formate.has(schluessel)) formate.set(schluessel, new Intl.DateTimeFormat('de-DE', opts));
  return formate.get(schluessel);
};

export const SpracheDe = {
  aktuell: 'de',
  t: (text, werte) => (werte ? echt.einzahl(text.replace(/\{(\w+)\}/g, (ganz, n) => (n in werte ? String(werte[n]) : ganz))) : text),
  einzahl: (text) => echt.einzahl(text),
  zahl: (n, opts) => new Intl.NumberFormat('de-DE', opts).format(n),
  datum: (d, opts) => formatDatum(opts).format(d instanceof Date ? d : new Date(d)),
  setze() {},
  woerterbuch() {},
};
