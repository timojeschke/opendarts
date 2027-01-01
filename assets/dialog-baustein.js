// SPDX-License-Identifier: AGPL-3.0-or-later
"use strict";
/* Shared dialog module: one place for the accessibility of every overlay.
   Pages mark an overlay with class "schleier" (or attribute data-dialog) and toggle the class "an"; JS-built dialogs call Dialog.oeffnen/schliessen.
   While an overlay is open the module: sets aria-modal on its [role=dialog], makes the rest of the page inert, locks page scroll, traps Tab,
   closes on Esc (clicks the first [data-zu] or .zu button inside), puts focus into the dialog (first [autofocus], else (mouse only) the first editable input/select/textarea, else .pri, else the first focusable that is not the close button, else the close button) and returns it to the trigger on close (or to the menu button if the trigger sits in a menu that has closed).
   Overlays that manage focus themselves (the settings screen in einst-b.js) carry data-fang-eigen: they only get inert, scroll lock and focus return. */
const Dialog = (() => {
  const FOKUSBAR = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  const SELEKTOR = '.schleier,[data-dialog]';
  const SCHLIESS_MS = 260;                 // just above --dauer-zu (220 ms): the close animation has finished
  const offen = [];                        // open overlays, last = topmost
  const ausloeser = new Map();             // overlay -> element that had focus before
  const inertGesetzt = new Set();
  const bearbeitet = new WeakSet();        // overlays in which the user entered something since they opened
  // The trigger is whatever outside any overlay had focus or was clicked last (Safari does not focus buttons on click);
  // by the time the observer runs, page code has often moved focus into the dialog already.
  let letzter = null;
  const merke = e => { const z = e.target.closest && e.target.closest('button,a,[tabindex],input,select,textarea'); if (z && !z.closest('.schleier,[data-dialog]')) letzter = z };
  document.addEventListener('click', merke, true); document.addEventListener('focusin', merke, true);
  document.addEventListener('input', e => { const s = e.target.closest && e.target.closest(SELEKTOR); if (s) bearbeitet.add(s) }, true);

  const istOffen = el => el.isConnected && !el.hidden && el.classList.contains('an');
  const sichtbar = e => !e.closest('[hidden],[inert]') && (e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const fokusbare = el => Array.from(el.querySelectorAll(FOKUSBAR)).filter(sichtbar);
  const kasten = el => el.querySelector('[role=dialog],.dialog,[data-dialog-box]') || el;

  function inertErneuern() {
    const oben = offen[offen.length - 1];
    inertGesetzt.forEach(e => e.removeAttribute('inert')); inertGesetzt.clear();
    if (!oben) return;
    (function markiere(knoten) {
      for (const kind of knoten.children) {
        if (kind === oben || oben.contains(kind)) continue;
        if (kind.contains(oben)) markiere(kind);
        else if (!kind.hasAttribute('inert') && !kind.hasAttribute('data-ueber-dialog')) {   // a notice may stay usable above a dialog
          kind.setAttribute('inert', ''); inertGesetzt.add(kind) }
      }
    })(document.body);
  }
  function aktivieren(el) {
    if (offen.includes(el)) return;
    ausloeser.set(el, letzter && letzter.isConnected ? letzter : document.activeElement);
    offen.push(el); bearbeitet.delete(el);
    const k = kasten(el); if (k !== el && !k.hasAttribute('aria-modal')) k.setAttribute('aria-modal', 'true');
    document.body.classList.add('dialog-offen');
    inertErneuern();
    if (!k.contains(document.activeElement)) {
      if (!k.hasAttribute('tabindex')) k.setAttribute('tabindex', '-1');
      requestAnimationFrame(() => { if (!offen.includes(el) || el.hasAttribute('data-fang-eigen') || k.contains(document.activeElement)) return;
        // Touch: no text field, the on-screen keyboard would cover the dialog
        const feld = 'input:not([type=checkbox]):not([type=radio]),select,textarea', touch = matchMedia('(pointer:coarse)').matches;
        const ziele = fokusbare(k).filter(x => !touch || !x.matches(feld));
        (k.querySelector('[autofocus]') || ziele.find(x => x.matches('input:not([readonly]),select,textarea')) || ziele.find(x => x.matches('.pri')) || ziele.find(x => !x.matches('[data-zu],.zu')) || ziele[0] || k).focus({ preventScroll: true }) });
    }
  }
  // A trigger inside a menu that has closed meanwhile cannot take focus: the button that opens this menu gets it instead
  function fokusziel(knopf) {
    const erreichbar = e => sichtbar(e) && getComputedStyle(e).visibility === 'visible';   // the header menu hides with visibility, not display
    if (!knopf || !knopf.isConnected || erreichbar(knopf)) return knopf;
    const menue = knopf.closest('[id]:not(button):not(a)');
    return (menue && Array.from(document.querySelectorAll('[aria-controls]')).find(k => k.getAttribute('aria-controls') === menue.id && erreichbar(k))) || knopf;
  }
  function deaktivieren(el) {
    const i = offen.indexOf(el); if (i < 0) return;
    offen.splice(i, 1);
    const vorher = ausloeser.get(el); ausloeser.delete(el);
    if (!offen.length) document.body.classList.remove('dialog-offen');
    inertErneuern();
    const zurueck = fokusziel(vorher);
    if (zurueck && zurueck.isConnected && typeof zurueck.focus === 'function' && (document.activeElement === document.body || el.contains(document.activeElement) || !document.activeElement)) zurueck.focus({ preventScroll: true });
  }
  function abgleichen(el) { if (istOffen(el)) aktivieren(el); else deaktivieren(el) }

  document.addEventListener('keydown', e => {
    const oben = offen[offen.length - 1]; if (!oben || e.defaultPrevented) return;
    if (oben.hasAttribute('data-fang-eigen')) return;
    if (e.key === 'Escape') {
      // Esc in a field closes only while nothing was entered in this dialog; a list or typed text is never lost
      const feld = e.target && e.target.matches && e.target.matches('input,textarea,select,[contenteditable]');
      if (feld && (bearbeitet.has(oben) || e.target.matches('select,[contenteditable]'))) return;
      const zu = oben.querySelector('[data-zu],.zu'); if (!zu) return;
      e.preventDefault(); zu.click(); return;
    }
    if (e.key !== 'Tab' || oben.hasAttribute('data-fang-eigen')) return;
    const liste = fokusbare(kasten(oben)); if (!liste.length) { e.preventDefault(); return }
    const erste = liste[0], letzte = liste[liste.length - 1], aktiv = document.activeElement;
    if (!kasten(oben).contains(aktiv)) { e.preventDefault(); erste.focus() }
    else if (e.shiftKey && aktiv === erste) { e.preventDefault(); letzte.focus() }
    else if (!e.shiftKey && aktiv === letzte) { e.preventDefault(); erste.focus() }
  });

  const beobachter = new MutationObserver(liste => {
    for (const m of liste) {
      if (m.type === 'attributes') { if (m.target.matches(SELEKTOR)) abgleichen(m.target); continue }
      if (!m.addedNodes.length && !m.removedNodes.length) continue;   // cheap early exit: nothing was added or removed
      m.addedNodes.forEach(n => { if (n.nodeType === 1) { if (n.matches(SELEKTOR)) abgleichen(n); n.querySelectorAll && n.querySelectorAll(SELEKTOR).forEach(abgleichen) } });
      m.removedNodes.forEach(n => { if (n.nodeType === 1) offen.filter(o => o === n || n.contains(o)).forEach(deaktivieren) });
    }
  });
  function starten() {
    document.querySelectorAll(SELEKTOR).forEach(abgleichen);
    beobachter.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] });
  }
  if (document.body) starten(); else document.addEventListener('DOMContentLoaded', starten);

  const ohneBewegung = () => matchMedia('(prefers-reduced-motion:reduce)').matches;
  /** Show an overlay (created hidden or detached): the next frame sets "an" so the entry animation runs. */
  function oeffnen(el) {
    if (!el.isConnected) document.body.appendChild(el);
    el.hidden = false;
    void el.offsetWidth;                  // flush styles: the transition starts from the closed state
    el.classList.add('an');
  }
  /** Close with the reverse animation; afterwards hide the overlay or remove it from the page. */
  function schliessen(el, { entfernen = false, fertig } = {}) {
    el.classList.remove('an');
    const ende = () => { if (el.classList.contains('an')) return; if (entfernen) el.remove(); else el.hidden = true; if (fertig) fertig() };
    if (ohneBewegung()) ende(); else setTimeout(ende, SCHLIESS_MS);
  }
  return { oeffnen, schliessen };
})();
