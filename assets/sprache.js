// SPDX-License-Identifier: AGPL-3.0-or-later
// Language switch German/English (window.Sprache). Load synchronously in <head>, before sprache-en.js.
// The German markup stays the source text: the normalised German text is the key in the dictionary.
// With German (or a missing entry) everything stays unchanged. With English a walker translates text nodes and the attributes
// title, aria-label, placeholder, alt; a MutationObserver catches markup inserted later, changed text and changed attributes.
// data-t="key" sets the key, data-t-aus excludes an element with its content (names of players and accounts stay as they are).
// Until the first translation <html> is hidden (emergency exit after 800 ms) so that no German text flashes up.
(function () {
  const SCHLUESSEL = 'tjdarts.sprache';
  const CODES = ['de', 'en'];
  const LOCALE = { de: 'de-DE', en: 'en-GB' };
  const ATTRIBUTE = ['title', 'aria-label', 'placeholder', 'alt'];
  const UEBERSPRINGEN = ['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT'];
  const NOTAUSSTIEG_MS = 800;
  const woerter = Object.create(null);
  const ausgabeText = new WeakMap();   // Text node -> text last set by us
  const ausgabeAttr = new WeakMap();   // Element -> { attribute: last value set }

  function gespeichert() {
    try { const s = window.localStorage.getItem(SCHLUESSEL); return CODES.includes(s) ? s : null; }
    catch (e) { return null; }   // Private mode: access to localStorage can throw, then only the detection counts
  }
  function erkannt() {
    const nav = window.navigator || {};
    const erste = (nav.languages && nav.languages[0]) || nav.language;
    return typeof erste === 'string' && /^de/i.test(erste) ? 'de' : 'en';
  }
  const aktuell = gespeichert() || erkannt();
  const normal = (text) => text.replace(/\s+/g, ' ').trim();

  // Plural nouns that follow a count; after a standalone "1" they take the singular ("1 AUFNAHMEN" -> "1 AUFNAHME").
  // Nouns that are the same in both numbers (TREFFER, SPIELER, LEBEN) need no entry. Keys are upper case.
  const EINZAHL = {
    de: { AUFNAHMEN: 'AUFNAHME', DARTS: 'DART', LEGS: 'LEG', SETS: 'SET', PUNKTE: 'PUNKT', RUNDEN: 'RUNDE', ZIELE: 'ZIEL', SPIELE: 'SPIEL',
      SIEGE: 'SIEG', VERSUCHE: 'VERSUCH', 'WÜRFE': 'WURF', DATEIEN: 'DATEI', CHECKS: 'CHECK', DOPPELN: 'DOPPEL', MARKS: 'MARK', RUNS: 'RUN', ANSAGEN: 'ANSAGE', INNINGS: 'INNING' },
    en: { VISITS: 'VISIT', DARTS: 'DART', LEGS: 'LEG', SETS: 'SET', POINTS: 'POINT', ROUNDS: 'ROUND', TARGETS: 'TARGET', GAMES: 'GAME',
      WINS: 'WIN', ATTEMPTS: 'ATTEMPT', THROWS: 'THROW', FILES: 'FILE', CHECKOUTS: 'CHECKOUT', DOUBLES: 'DOUBLE', HITS: 'HIT', MARKS: 'MARK',
      RUNS: 'RUN', LIVES: 'LIFE', PLAYERS: 'PLAYER', NUMBERS: 'NUMBER', RUNGS: 'RUNG', CALLS: 'CALL', INNINGS: 'INNING' },
  };
  const EINZAHL_MUSTER = new RegExp('(?<![\\d.,])1 (' + Object.keys(EINZAHL[aktuell]).join('|') + ')(?![A-Za-zÄÖÜäöüß])', 'gi');
  // A percent sign belongs to its number: "100 %" never breaks before the sign (no-break space).
  const prozentFest = (text) => text.replace(/(\d) %/g, '$1\u00a0%');
  function einzahl(text) {
    return prozentFest(String(text)).replace(EINZAHL_MUSTER, (ganz, wort) => {
      const eins = EINZAHL[aktuell][wort.toUpperCase()];
      if (wort === wort.toUpperCase()) return '1 ' + eins;
      return '1 ' + (wort[0] === wort[0].toUpperCase() ? eins[0] + eins.slice(1).toLowerCase() : eins.toLowerCase());
    });
  }

  // Marks the place of an inserted text while the wording is corrected (private-use characters never occur in the pages).
  const PLATZ = '\uE000';
  const PLATZ_MUSTER = new RegExp(PLATZ + '(\\d+)' + PLATZ, 'g');
  // A string value is a number when it looks like a signed whole number ("+1", "\u22121", "-1", "7") and its placeholder does not carry a text.
  // Placeholders that carry names or free text stay text even when the text is "1" (a player called "1").
  const ZAHL_MUSTER = /^[+\u2212-]?\d+$/;
  const TEXT_PLATZHALTER = new Set(['name', 'namen', 'wer', 'd', 'text', 'titel', 'liste', 'letzter', 'was', 'host', 'feld', 'ziel', 'wert', 'runde', 'modus', 'wort']);
  function t(text, werte) {
    const treffer = aktuell === 'en' ? (woerter[text] ?? woerter[normal(text)]) : undefined;
    const roh = treffer === undefined ? text : treffer;
    if (!werte) return roh;
    // Singular and no-break space apply to the template and the inserted numbers only: an inserted text (a name such as
    // "Spieler 1" or "100 %") is set in after that step and stays as it is.
    const texte = [];
    const gefuellt = roh.replace(/\{(\w+)\}/g, (ganz, name) => {
      if (!(name in werte)) return ganz;
      const wert = String(werte[name]);
      if (typeof werte[name] === 'number' || (!TEXT_PLATZHALTER.has(name) && ZAHL_MUSTER.test(wert))) return wert;
      texte.push(wert);
      return PLATZ + (texte.length - 1) + PLATZ;
    });
    return einzahl(gefuellt).replace(PLATZ_MUSTER, (ganz, i) => texte[+i]);
  }
  function setze(code) {
    if (!CODES.includes(code)) return;
    try { window.localStorage.setItem(SCHLUESSEL, code); } catch (e) { /* Private mode: nothing saved, after reload the detection applies again */ }
    window.location.reload();
  }
  const zahl = (n, opts) => new Intl.NumberFormat(LOCALE[aktuell], opts).format(n);
  const datum = (d, opts) => new Intl.DateTimeFormat(LOCALE[aktuell], opts).format(d instanceof Date ? d : new Date(d));
  function woerterbuch(eintraege) { Object.assign(woerter, eintraege); }

  // Text node: the key is the trimmed, normalised text; whitespace at the edge is kept.
  function textKnoten(knoten, schluessel) {
    const alt = knoten.nodeValue;
    if (ausgabeText.get(knoten) === alt) return;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(alt);
    if (!m[2]) return;
    const en = woerter[schluessel || normal(m[2])];
    if (en === undefined) return;
    const neu = m[1] + en + m[3];
    ausgabeText.set(knoten, neu);
    if (neu !== alt) knoten.nodeValue = neu;
  }
  function attribute(el) {
    const gemerkt = ausgabeAttr.get(el) || {};
    for (const name of ATTRIBUTE) {
      const alt = el.getAttribute(name);
      if (alt === null || gemerkt[name] === alt) continue;
      const en = woerter[normal(alt)];
      if (en === undefined) continue;
      gemerkt[name] = en;
      if (en !== alt) el.setAttribute(name, en);
    }
    ausgabeAttr.set(el, gemerkt);
  }
  const ausgenommen = (el) => UEBERSPRINGEN.includes(el.tagName) || el.hasAttribute('data-t-aus')
    || (el.hasAttribute('contenteditable') && el.getAttribute('contenteditable') !== 'false');

  function baum(knoten) {
    if (knoten.nodeType === 3) {
      const eltern = knoten.parentNode;
      if (eltern && eltern.nodeType === 1 && !ausgenommen(eltern)) textKnoten(knoten, eltern.getAttribute('data-t'));
      return;
    }
    if (knoten.nodeType !== 1 || ausgenommen(knoten)) return;
    attribute(knoten);
    for (const kind of Array.from(knoten.childNodes)) baum(kind);
  }
  function aenderung(eintrag) {
    if (eintrag.type === 'childList') eintrag.addedNodes.forEach(baum);
    else if (eintrag.type === 'attributes') attribute(eintrag.target);
    else if (eintrag.type === 'characterData') baum(eintrag.target);
  }

  function frei() { window.document.documentElement.hidden = false; }
  function starte() {
    baum(window.document.documentElement);
    // The legal pages have their own English addresses; without JavaScript the German links in the markup stay
    window.document.querySelectorAll('[data-href-en]').forEach((link) => { link.href = link.dataset.hrefEn; });
    if (typeof window.MutationObserver === 'function') {
      const beobachter = new window.MutationObserver((liste) => { liste.forEach(aenderung); beobachter.takeRecords(); });
      beobachter.observe(window.document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTE });
      beobachter.takeRecords();   // do not translate own changes of the first pass again
    }
    frei();
  }

  window.document.documentElement.lang = aktuell;
  window.Sprache = { aktuell, setze, t, einzahl, zahl, datum, woerterbuch };
  if (aktuell === 'en') {
    window.document.documentElement.hidden = true;
    window.setTimeout(frei, NOTAUSSTIEG_MS);
    if (window.document.readyState === 'loading') window.document.addEventListener('DOMContentLoaded', starte);
    else starte();   // loaded late: document is already there, dictionary too
  }
}());
