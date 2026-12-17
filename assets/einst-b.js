// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: Einstellungen-Dialog „Variante B Seitenleiste“.
   Gemeinsames Modul für alle Spielseiten: baut um #einst Kopf, Seitenleiste (Handy: wischbare Tab-Leiste) und vier Tabs und ordnet die vorhandenen
   Abschnitte beim Aufbau und bei jedem Öffnen nach festen Elementkennungen zu (nie nach Überschriftentext). Die Knoten wandern unverändert, die Ids und
   Handler der Seiten bleiben, auch für Abschnitte aus caller.js (#callerWahl) und erkennung.js (#erkAbschnitt). Ein Tab ohne Abschnitt erscheint nicht.
   Neu im Tab KONTO: Abschnitt SPRACHE wie im Profil (Konto.spracheSpeichern, dann Sprache.setze). Bewegung wie in der Vorlage: Inhalt gleitet 170/280 ms,
   prefers-reduced-motion schaltet sie ab. Lädt nach dem Seitenaufbau (defer); die Spiellogik der Seiten bleibt unberührt. */
(() => {
  'use strict';
  // Auf Seiten ohne sprache.js bleibt alles deutsch (gleicher Rückfall wie caller-wahl.js)
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text) };
  const NS = 'http://www.w3.org/2000/svg';
  const SPRACHE_WARTE_MS = 1500;   // höchstens so lange auf das Konto warten, dann lädt die Seite trotzdem neu (wie profil.html)
  const ABKLINGEN_MS = 170, EINGLEITEN_MS = 280, EINGLEITEN_VERZUG_MS = 60, SPERRE_MS = 400;
  const GLEITWEG_PX = { vertikal: 36, handy: 48 };
  const handy = window.matchMedia('(max-width:719px)');
  const reduziert = window.matchMedia('(prefers-reduced-motion: reduce)');

  const ICON = {
    ton: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7"/>',
    erk: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><circle cx="12" cy="12" r="3.5"/>',
    steuern: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4"/>',
    konto: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
    chev: '<path d="M9 5l7 7-7 7"/>',
    raus: '<path d="M9 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h4M16 8l4 4-4 4M20 12H9"/>',
  };
  // Tabs in fester Reihenfolge; sel nennt die Elemente, an denen ein Abschnitt erkannt wird; rang ordnet die Abschnitte im Tab
  const TABS = [
    { id: 'ton', text: Sprache.t('TON & BOTS'), sel: '#eLaut,#eTempo,#eStimmen,#eCaller,#callerWahl', rang: ['#eLaut', '#callerWahl', '#eTempo'] },
    { id: 'erk', text: Sprache.t('ERKENNUNG'), sel: '#erkAbschnitt,#erkAdressen', rang: ['#erkAbschnitt', '#erkAdressen'] },
    { id: 'steuern', text: Sprache.t('STEUERN'), sel: '#eAktionen', rang: ['#eAktionen'] },
    { id: 'konto', text: Sprache.t('KONTO'), sel: '#eSprache,#eProfil,#eSpiel', rang: ['#eSprache', '#eProfil', '#eSpiel'] },
  ];

  const bekommt = (abschnitt, sel) => abschnitt.matches(sel) || !!abschnitt.querySelector(sel);
  // Tab eines Abschnitts: feste Kennungen, ohne Treffer der Ton-Tab (sicherer Standort statt verlorener Inhalt)
  function tabFuer(abschnitt) {
    const treffer = TABS.find((t) => bekommt(abschnitt, t.sel));
    return treffer ? treffer.id : 'ton';
  }
  function rangVon(tab, abschnitt) {
    const i = tab.rang.findIndex((s) => bekommt(abschnitt, s));
    return i < 0 ? tab.rang.length : i;
  }

  const el = (tag, klasse, text) => { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text != null) e.textContent = text; return e };
  function svg(inhalt, px, klasse) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('width', px); s.setAttribute('height', px); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
    if (klasse) s.setAttribute('class', klasse);
    s.innerHTML = inhalt;
    return s;
  }

  function starte() {
    const schleier = document.getElementById('einst');
    const dialog = schleier && schleier.querySelector('.dialog');
    const titel = dialog && dialog.querySelector('.titel');
    const inhalt = dialog && dialog.querySelector('.inhalt');
    if (!schleier || !dialog || !titel || !inhalt || schleier.classList.contains('einst-b')) return;
    schleier.classList.add('einst-b');

    // ---- Dialog-Semantik: Rolle, modal, Beschriftung durch die Überschrift ----
    dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
    if (!dialog.getAttribute('aria-labelledby')) {
      const h = titel.querySelector('h1,h2,h3');
      if (h) { if (!h.id) h.id = 'ebTitel'; dialog.setAttribute('aria-labelledby', h.id) }
    }

    // ---- Kopf ----
    const logo = el('img', 'eb-logo'); logo.src = 'assets/OpenDarts-Logo.svg'; logo.alt = ''; logo.width = 40; logo.height = 40;
    titel.insertBefore(logo, titel.firstChild);

    // ---- Seitenleiste und Bühne ----
    const nav = el('nav', 'eb-nav'), liste = el('div', 'eb-tabs'), ind = el('i', 'eb-ind'), buehne = el('div', 'eb-buehne'), rumpf = el('div', 'eb-rumpf');
    liste.setAttribute('role', 'tablist'); liste.setAttribute('aria-label', Sprache.t('Einstellungen')); ind.setAttribute('aria-hidden', 'true');
    for (const t of TABS) {
      const knopf = el('button'), pane = el('section', 'eb-pane');
      knopf.type = 'button'; knopf.id = 'ebTab-' + t.id; knopf.setAttribute('role', 'tab'); knopf.setAttribute('aria-controls', 'ebPane-' + t.id);
      knopf.setAttribute('aria-selected', 'false'); knopf.tabIndex = -1; knopf.hidden = true;
      knopf.append(svg(ICON[t.id], 28), el('span', '', t.text));
      pane.id = 'ebPane-' + t.id; pane.setAttribute('role', 'tabpanel'); pane.setAttribute('aria-labelledby', knopf.id); pane.hidden = true;
      t.knopf = knopf; t.pane = pane;
      liste.append(knopf); buehne.append(pane);
    }
    liste.append(ind); nav.append(liste); rumpf.append(nav, buehne); dialog.append(rumpf);

    // ---- Abschnitte, die es nur im Dialog gibt: SPRACHE und SPIEL ----
    const sprache = el('div', 'abschnitt'), spiel = el('div', 'abschnitt');
    sprache.id = 'eSprache'; spiel.id = 'eSpiel';
    const wahl = el('div', 'segmente sprachwahl'), hinweis = el('p', 'hinweis', Sprache.t('Automatisch aus deinem Browser erkannt. Die Wahl gilt für dieses Gerät, die Seite lädt neu.'));
    wahl.id = 'eSprachWahl'; wahl.setAttribute('role', 'group'); wahl.setAttribute('aria-label', Sprache.t('Sprache'));
    for (const [code, name] of [['de', 'DEUTSCH'], ['en', 'ENGLISH']]) {
      const b = el('button', '', name); b.type = 'button'; b.lang = code; b.dataset.sprache = code; b.setAttribute('aria-pressed', 'false'); b.setAttribute('data-t-aus', ''); wahl.append(b);
    }
    sprache.append(el('div', 'lbl', Sprache.t('SPRACHE')), wahl, hinweis);
    spiel.append(el('div', 'lbl', Sprache.t('SPIEL')));
    function spracheZeigen() { for (const b of wahl.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.sprache === Sprache.aktuell)) }
    wahl.onclick = async (e) => {
      const b = e.target.closest('button[data-sprache]'); if (!b) return;
      const code = b.dataset.sprache;
      try {
        if (window.Konto && typeof window.Konto.spracheSpeichern === 'function') await Promise.race([window.Konto.spracheSpeichern(code), new Promise((ok) => setTimeout(ok, SPRACHE_WARTE_MS))]);
      } catch (x) { /* still: die Wahl gilt lokal */ }
      Sprache.setze(code);
    };
    spracheZeigen();

    // ---- Zuordnung ----
    function adressen() {   // Vorlage trennt ERKENNUNG (Quelle) und ADRESSEN (Felder)
      const erk = document.getElementById('erkAbschnitt');
      if (!erk || document.getElementById('erkAdressen')) return;
      const box = el('div', 'abschnitt'), felder = el('div', 'eb-felder');
      box.id = 'erkAdressen'; box.append(el('div', 'lbl', Sprache.t('ADRESSEN')), felder);
      for (const f of Array.from(erk.querySelectorAll('.erk-feld'))) felder.append(f);
      const modus = erk.querySelector('#erkModus'), hint = erk.querySelector('#erkHinweis');
      if (modus && hint) modus.after(hint);
      erk.after(box);
    }
    function aktionen() {   // Knöpfe aus der Seite bekommen Kachelaufbau: Symbol, Titel mit Zeile darunter, Pfeil
      for (const gruppe of document.querySelectorAll('#einst .aktionen')) {
        if (gruppe.classList.contains('stimmen')) continue;
        gruppe.classList.add(gruppe.id === 'eAktionen' ? 'kachel' : 'einzel');
        for (const k of Array.from(gruppe.children)) {
          k.classList.add('aktion');
          if (k.querySelector(':scope > .a-t')) continue;
          const t = el('em', 'a-t');   // kein span: die Seiten suchen mit querySelector('span') den Titel des Knopfs
          for (const teil of Array.from(k.children).filter((x) => x.tagName === 'SPAN' || x.tagName === 'SMALL')) t.append(teil);
          k.append(t, svg(ICON.chev, 22, 'chev'));
        }
      }
    }
    function spielKnopf() {
      const raus = document.getElementById('eRaus');
      if (!raus) return;
      if (raus.parentNode !== spiel) spiel.append(raus);
      if (!raus.querySelector('svg')) raus.insertBefore(svg(ICON.raus, 24), raus.firstChild);
    }
    function zuordnen() {
      adressen(); aktionen(); spielKnopf();
      const lose = Array.from(inhalt.children).filter((k) => k.classList.contains('abschnitt'));
      const alle = [...lose, ...TABS.flatMap((t) => Array.from(t.pane.children)), sprache, spiel];
      const proTab = new Map(TABS.map((t) => [t.id, []]));
      for (const a of alle) { const id = tabFuer(a); proTab.get(id).push(a); a.dataset.einstTab = id }
      for (const t of TABS) {
        const sortiert = proTab.get(t.id).map((a, i) => [a, i]).sort((x, y) => rangVon(t, x[0]) - rangVon(t, y[0]) || x[1] - y[1]).map((x) => x[0]);
        sortiert.forEach((a, i) => { if (t.pane.children[i] !== a) t.pane.insertBefore(a, t.pane.children[i] || null) });
        t.knopf.hidden = sortiert.length === 0;
      }
    }

    // ---- Tabs ----
    const sichtbar = () => TABS.filter((t) => !t.knopf.hidden);
    let aktuell = null;
    const scroller = nav;
    function platziere(sofort) {
      if (!aktuell) return;
      const k = aktuell.knopf;
      ind.style.transform = handy.matches ? 'translateX(' + k.offsetLeft + 'px) scaleX(' + k.offsetWidth / 100 + ')' : 'translateY(' + k.offsetTop + 'px) scaleY(' + k.offsetHeight / 100 + ')';
      if (sofort) { ind.style.transition = 'none'; void ind.offsetWidth; ind.style.transition = '' }
    }
    const lauf = (e, keys, opt) => (reduziert.matches ? null : e.animate(keys, opt));
    function anim(von, nach, richtung, fertig) {
      const h = handy.matches, d = h ? GLEITWEG_PX.handy : GLEITWEG_PX.vertikal, p = (v) => (h ? 'translateX(' + v + 'px)' : 'translateY(' + v + 'px)');
      const a = lauf(von, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: p(-richtung * d) }], { duration: ABKLINGEN_MS, easing: 'ease-in', fill: 'forwards' });
      if (a) a.onfinish = fertig; else fertig();
      lauf(nach, [{ opacity: 0, transform: p(richtung * d) }, { opacity: 1, transform: 'none' }], { duration: EINGLEITEN_MS, delay: EINGLEITEN_VERZUG_MS, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'backwards' });
      von.style.pointerEvents = 'none'; setTimeout(() => { von.style.pointerEvents = '' }, SPERRE_MS);
    }
    function mitteZeigen(k) {
      if (scroller.scrollWidth > scroller.clientWidth + 1) scroller.scrollTo({ left: k.offsetLeft - (scroller.clientWidth - k.offsetWidth) / 2, behavior: reduziert.matches ? 'auto' : 'smooth' });
    }
    function setzeAuswahl(t) {
      aktuell = t;
      for (const x of TABS) { x.knopf.setAttribute('aria-selected', String(x === t)); x.knopf.tabIndex = x === t ? 0 : -1 }
    }
    function gehe(t, fokus) {
      if (t === aktuell) { if (fokus) t.knopf.focus(); return }
      const liste2 = sichtbar(), richtung = liste2.indexOf(t) > liste2.indexOf(aktuell) ? 1 : -1, von = aktuell.pane;
      setzeAuswahl(t);
      if (fokus) t.knopf.focus();
      for (const x of TABS) { x.pane.getAnimations().forEach((a) => a.cancel()); if (x !== t && x.pane !== von) x.pane.hidden = true }
      platziere(false); mitteZeigen(t.knopf);
      t.pane.hidden = false;
      if (reduziert.matches) { von.hidden = true; return }
      anim(von, t.pane, richtung, () => { if (von !== aktuell.pane) von.hidden = true });
    }
    for (const t of TABS) {
      t.knopf.addEventListener('click', () => gehe(t, false));
      t.knopf.addEventListener('keydown', (e) => {
        const l = sichtbar(), i = l.indexOf(t), senkrecht = !handy.matches; let n = null;
        if (e.key === 'ArrowRight' || (senkrecht && e.key === 'ArrowDown')) n = l[(i + 1) % l.length];
        else if (e.key === 'ArrowLeft' || (senkrecht && e.key === 'ArrowUp')) n = l[(i + l.length - 1) % l.length];
        else if (e.key === 'Home') n = l[0];
        else if (e.key === 'End') n = l[l.length - 1];
        if (n) { e.preventDefault(); gehe(n, true) }
      });
    }

    // ---- Öffnen ----
    function oeffnen() {
      zuordnen(); spracheZeigen();
      const erste = sichtbar()[0];
      for (const x of TABS) { x.pane.getAnimations().forEach((a) => a.cancel()); x.pane.hidden = x !== erste; x.pane.style.pointerEvents = '' }
      setzeAuswahl(erste); platziere(true); scroller.scrollLeft = 0; buehne.scrollTop = 0;
      erste.knopf.focus({ preventScroll: true });
    }
    // ---- Fokus im Dialog halten (Tab und Umschalt+Tab zyklisch), beim Schließen zurück zum Auslöser ----
    const FOKUSBAR = 'a[href],button,input,select,textarea,[tabindex]';
    const fokusliste = () => [...dialog.querySelectorAll(FOKUSBAR)].filter((e) => !e.disabled && e.tabIndex >= 0 && !e.closest('[hidden]') && e.getClientRects().length > 0);
    schleier.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab' || !offen) return;
      const l = fokusliste(); if (!l.length) return;
      const erstes = l[0], letztes = l[l.length - 1], aktiv = document.activeElement;
      if (!dialog.contains(aktiv)) { e.preventDefault(); (e.shiftKey ? letztes : erstes).focus(); return }
      if (e.shiftKey && aktiv === erstes) { e.preventDefault(); letztes.focus() }
      else if (!e.shiftKey && aktiv === letztes) { e.preventDefault(); erstes.focus() }
    });
    let offen = false, ausloeser = null;
    const beobachter = new MutationObserver(() => {
      const an = schleier.classList.contains('an');
      if (an && !offen) { ausloeser = document.activeElement && document.activeElement !== document.body && !schleier.contains(document.activeElement) ? document.activeElement : null; oeffnen() }
      else if (!an && offen && ausloeser) { const z = ausloeser; ausloeser = null; if (document.contains(z)) z.focus({ preventScroll: true }) }
      offen = an;
    });
    beobachter.observe(schleier, { attributes: true, attributeFilter: ['class'] });
    // Spät eingebaute Abschnitte (caller.js, erkennung.js) landen zunächst im alten Inhaltsbereich und werden sofort einsortiert
    new MutationObserver(() => zuordnen()).observe(inhalt, { childList: true });
    window.addEventListener('resize', () => { if (offen) platziere(true) });
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (offen) platziere(true) });

    zuordnen();
    setzeAuswahl(sichtbar()[0]); sichtbar()[0].pane.hidden = false;
    if (schleier.classList.contains('an')) { offen = true; oeffnen() }
    window.EINST_B = { tabFuer, tabs: () => sichtbar().map((t) => t.id), gehe: (id) => gehe(TABS.find((t) => t.id === id), false) };
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', starte); else starte();
})();
