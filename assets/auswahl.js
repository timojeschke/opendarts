// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: custom select and date fields instead of browser elements.
   Turns every <select> into a list in the page style (the select stays hidden as the data source, change events stay the same)
   and every <input type="date"> into a text field DD.MM.YYYY (the hidden value stays YYYY-MM-DD). */
(() => {
  'use strict';
  // On pages without sprache.js everything stays German: fallback without a dictionary
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const st = document.createElement('style');
  st.textContent = `
.aw{position:relative;display:inline-block;min-width:180px;max-width:100%}
.aw-knopf{display:flex!important;align-items:center;justify-content:space-between!important;gap:12px;width:100%!important;min-height:50px!important;margin:0!important;padding:0 16px!important;
  background:#14161a!important;border:1px solid var(--rand,#7a7973)!important;color:var(--weiss,#fff)!important;font:400 20px var(--zahl,"Barlow Condensed",Impact,sans-serif)!important;letter-spacing:1.5px!important;cursor:pointer;text-align:left;transform:none!important}
@media (hover:hover) and (pointer:fine){.aw-knopf:hover{border-color:#5a5a5a!important}}
.aw-knopf::after{content:"";width:16px;height:16px;background:currentColor;-webkit-mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 16 16%27%3E%3Cpath d=%27M3 6l5 5 5-5%27 fill=%27none%27 stroke=%27black%27 stroke-width=%272.4%27/%3E%3C/svg%3E") center/contain no-repeat;mask:url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 viewBox=%270 0 16 16%27%3E%3Cpath d=%27M3 6l5 5 5-5%27 fill=%27none%27 stroke=%27black%27 stroke-width=%272.4%27/%3E%3C/svg%3E") center/contain no-repeat;transition:transform .2s cubic-bezier(.22,1,.36,1);flex:none}
.aw.offen .aw-knopf::after{transform:rotate(180deg)}
.aw-liste{position:absolute;left:0;right:0;top:100%;z-index:60;margin:0;padding:0;list-style:none;background:#0c0c0c;border:1px solid var(--linie2,#3a3a3a);border-top:0;max-height:300px;overflow:auto;display:block;opacity:0;visibility:hidden;pointer-events:none;transform:translateY(-4px);transition:opacity .2s cubic-bezier(.22,1,.36,1),transform .2s cubic-bezier(.22,1,.36,1),visibility 0s linear .2s}
.aw.offen .aw-liste{opacity:1;visibility:visible;pointer-events:auto;transform:none;transition:opacity .2s cubic-bezier(.22,1,.36,1),transform .2s cubic-bezier(.22,1,.36,1),visibility 0s var(--kurve)}
@media (prefers-reduced-motion:reduce){.aw-liste{transition:none!important}}
.aw-liste li{padding:12px 16px;font:400 19px var(--zahl,"Barlow Condensed",Impact,sans-serif);letter-spacing:1.5px;color:var(--grau,#b4b3ad);cursor:pointer;border-top:1px solid var(--linie,#262626)}
.aw-liste li.fokus{color:var(--weiss,#fff);background:#17191d}@media (hover:hover) and (pointer:fine){.aw-liste li:hover{color:var(--weiss,#fff);background:#17191d}}
.aw-liste li.an{color:var(--weiss,#fff);box-shadow:inset 3px 0 0 var(--rot,#e3242b)}
.aw-datum{display:block;width:150px!important;min-height:48px;padding:0 12px!important;background:#0c0c0c!important;border:1px solid var(--linie2,#3a3a3a)!important;color:var(--weiss,#fff)!important;
  font:400 20px var(--zahl,"Barlow Condensed",Impact,sans-serif)!important;letter-spacing:1.5px;border-radius:0!important}
.aw-datum.falsch{border-color:var(--rot,#e3242b)!important}
.aw-versteckt{position:absolute!important;width:1px!important;height:1px!important;opacity:0!important;pointer-events:none!important;overflow:hidden!important}
`;
  document.head.appendChild(st);

  function auswahl(sel) {
    if (sel.dataset.aw) return; sel.dataset.aw = '1';
    const box = document.createElement('div'); box.className = 'aw';
    const knopf = document.createElement('button'); knopf.type = 'button'; knopf.className = 'aw-knopf';
    knopf.setAttribute('aria-haspopup', 'listbox'); if (sel.getAttribute('aria-label')) knopf.setAttribute('aria-label', sel.getAttribute('aria-label'));
    const liste = document.createElement('ul'); liste.className = 'aw-liste'; liste.setAttribute('role', 'listbox');
    sel.parentNode.insertBefore(box, sel); box.append(knopf, liste, sel); sel.classList.add('aw-versteckt'); sel.tabIndex = -1;
    let fokus = -1;
    const bauen = () => { liste.textContent = ''; [...sel.options].forEach((o, i) => { const li = document.createElement('li'); li.setAttribute('role', 'option');
        li.textContent = o.textContent; li.dataset.i = i; if (o.hasAttribute('data-t-aus')) li.setAttribute('data-t-aus', '');   // Names (accounts, players) stay untranslated
         if (o.disabled) li.hidden = true; if (i === sel.selectedIndex) li.classList.add('an'); liste.appendChild(li) });
      const o = sel.options[sel.selectedIndex]; knopf.textContent = o ? o.textContent : '';
      if (o && o.hasAttribute('data-t-aus')) knopf.setAttribute('data-t-aus', ''); else knopf.removeAttribute('data-t-aus');
      box.hidden = sel.hidden; box.style.display = sel.style.display === 'none' ? 'none' : '' };
    knopf.setAttribute('aria-expanded', 'false');
    const zeige = an => { box.classList.toggle('offen', an); knopf.setAttribute('aria-expanded', String(an)) };
    const zu = () => { zeige(false); fokus = -1 };
    const waehle = i => { if (i < 0 || i >= sel.options.length) return; if (sel.selectedIndex !== i) { sel.selectedIndex = i; sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true })) } bauen(); zu(); knopf.focus() };
    knopf.addEventListener('click', () => { document.querySelectorAll('.aw.offen').forEach(b => b !== box && b.classList.remove('offen')); bauen(); zeige(!box.classList.contains('offen')) });
    liste.addEventListener('click', e => { const li = e.target.closest('li'); if (li) waehle(+li.dataset.i) });
    knopf.addEventListener('keydown', e => { const n = sel.options.length; if (!n) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!box.classList.contains('offen')) { bauen(); zeige(true); fokus = sel.selectedIndex }
        fokus = Math.max(0, Math.min(n - 1, fokus + (e.key === 'ArrowDown' ? 1 : -1))); [...liste.children].forEach((li, i) => li.classList.toggle('fokus', i === fokus)) }
      else if ((e.key === 'Enter' || e.key === ' ') && box.classList.contains('offen') && fokus >= 0) { e.preventDefault(); waehle(fokus) }
      });
    // Esc closes from anywhere (also when focus sits in the list) and returns focus to the button
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && box.classList.contains('offen')) { zu(); knopf.focus() } });
    document.addEventListener('click', e => { if (!box.contains(e.target)) zu() });
    new MutationObserver(bauen).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
    sel.addEventListener('change', bauen);
    // Value set by script (sel.value = …): update the display
    const d = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    Object.defineProperty(sel, 'value', { configurable: true, get() { return d.get.call(this) }, set(v) { d.set.call(this, v); bauen() } });
    bauen();
  }

  const iso = s => { const m = /^\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*$/.exec(s || ''); if (!m) return null; const d = new Date(+m[3], +m[2] - 1, +m[1]);
    if (d.getDate() !== +m[1] || d.getMonth() !== +m[2] - 1) return null; return `${m[3]}-${String(m[2]).padStart(2, '0')}-${String(m[1]).padStart(2, '0')}` };
  const deutsch = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || ''); return m ? `${m[3]}.${m[2]}.${m[1]}` : '' };
  function datum(inp) {
    if (inp.dataset.aw) return; inp.dataset.aw = '1';
    const t = document.createElement('input'); t.type = 'text'; t.className = 'aw-datum'; t.inputMode = 'numeric'; t.placeholder = Sprache.t('TT.MM.JJJJ'); t.maxLength = 10;
    t.setAttribute('aria-label', inp.getAttribute('aria-label') || Sprache.t('Datum')); t.value = deutsch(inp.value);
    inp.parentNode.insertBefore(t, inp); inp.classList.add('aw-versteckt'); inp.tabIndex = -1;
    const ueber = () => { if (!t.value.trim()) { t.classList.remove('falsch'); if (inp.value) { inp.value = ''; inp.dispatchEvent(new Event('change', { bubbles: true })) } return }
      const v = iso(t.value); t.classList.toggle('falsch', !v); if (v && v !== inp.value) { inp.value = v; inp.dispatchEvent(new Event('input', { bubbles: true })); inp.dispatchEvent(new Event('change', { bubbles: true })) } };
    t.addEventListener('change', ueber); t.addEventListener('blur', ueber); t.addEventListener('keydown', e => { if (e.key === 'Enter') ueber() });
    const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    Object.defineProperty(inp, 'value', { configurable: true, get() { return d.get.call(this) }, set(v) { d.set.call(this, v); if (document.activeElement !== t) t.value = deutsch(v) } });
  }

  const alle = () => { document.querySelectorAll('select').forEach(auswahl); document.querySelectorAll('input[type="date"]').forEach(datum) };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', alle); else alle();
  window.Auswahl = { neu: alle };
})();
