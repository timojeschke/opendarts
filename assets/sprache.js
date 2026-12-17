// SPDX-License-Identifier: AGPL-3.0-or-later
// Sprachumschaltung Deutsch/Englisch (window.Sprache). Synchron im <head> laden, vor sprache-en.js.
// Das deutsche Markup bleibt der Quelltext: der normalisierte deutsche Text ist der Schlüssel im Wörterbuch.
// Bei Deutsch (oder fehlendem Eintrag) bleibt alles unverändert. Bei Englisch übersetzt ein Walker Textknoten und die Attribute
// title, aria-label, placeholder, alt; ein MutationObserver fängt nachträglich eingefügtes Markup, geänderten Text und geänderte Attribute ab.
// data-t="Schlüssel" gibt den Schlüssel vor, data-t-aus schließt ein Element samt Inhalt aus (Namen von Spielern und Konten bleiben, wie sie sind).
// Bis zur ersten Übersetzung ist <html> verborgen (Notausstieg nach 800 ms), damit kein deutscher Text aufblitzt.
(function () {
  const SCHLUESSEL = 'tjdarts.sprache';
  const CODES = ['de', 'en'];
  const LOCALE = { de: 'de-DE', en: 'en-GB' };
  const ATTRIBUTE = ['title', 'aria-label', 'placeholder', 'alt'];
  const UEBERSPRINGEN = ['SCRIPT', 'STYLE', 'TEXTAREA', 'NOSCRIPT'];
  const NOTAUSSTIEG_MS = 800;
  const woerter = Object.create(null);
  const ausgabeText = new WeakMap();   // Textknoten -> zuletzt von uns gesetzter Text
  const ausgabeAttr = new WeakMap();   // Element -> { attribut: zuletzt gesetzter Wert }

  function gespeichert() {
    try { const s = window.localStorage.getItem(SCHLUESSEL); return CODES.includes(s) ? s : null; }
    catch (e) { return null; }   // Privatmodus: Zugriff auf localStorage kann werfen, dann zählt nur die Erkennung
  }
  function erkannt() {
    const nav = window.navigator || {};
    const erste = (nav.languages && nav.languages[0]) || nav.language;
    return typeof erste === 'string' && /^de/i.test(erste) ? 'de' : 'en';
  }
  const aktuell = gespeichert() || erkannt();
  const normal = (text) => text.replace(/\s+/g, ' ').trim();

  function t(text, werte) {
    const treffer = aktuell === 'en' ? (woerter[text] ?? woerter[normal(text)]) : undefined;
    const roh = treffer === undefined ? text : treffer;
    if (!werte) return roh;
    return roh.replace(/\{(\w+)\}/g, (ganz, name) => (name in werte ? String(werte[name]) : ganz));
  }
  function setze(code) {
    if (!CODES.includes(code)) return;
    try { window.localStorage.setItem(SCHLUESSEL, code); } catch (e) { /* Privatmodus: nichts gespeichert, nach dem Neuladen gilt wieder die Erkennung */ }
    window.location.reload();
  }
  const zahl = (n, opts) => new Intl.NumberFormat(LOCALE[aktuell], opts).format(n);
  const datum = (d, opts) => new Intl.DateTimeFormat(LOCALE[aktuell], opts).format(d instanceof Date ? d : new Date(d));
  function woerterbuch(eintraege) { Object.assign(woerter, eintraege); }

  // Textknoten: Schlüssel ist der getrimmte, normalisierte Text; Leerraum am Rand bleibt erhalten.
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
    if (typeof window.MutationObserver === 'function') {
      const beobachter = new window.MutationObserver((liste) => { liste.forEach(aenderung); beobachter.takeRecords(); });
      beobachter.observe(window.document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTE });
      beobachter.takeRecords();   // eigene Änderungen des ersten Durchlaufs nicht erneut übersetzen
    }
    frei();
  }

  window.document.documentElement.lang = aktuell;
  window.Sprache = { aktuell, setze, t, zahl, datum, woerterbuch };
  if (aktuell === 'en') {
    window.document.documentElement.hidden = true;
    window.setTimeout(frei, NOTAUSSTIEG_MS);
    if (window.document.readyState === 'loading') window.document.addEventListener('DOMContentLoaded', starte);
    else starte();   // spät geladen: Dokument ist schon da, Wörterbuch ebenso
  }
}());
