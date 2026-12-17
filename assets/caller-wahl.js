// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: Caller-Auswahl als Liste. Abschnitte MITGELIEFERT und EIGENE · NUR AUF DIESEM GERÄT, je Zeile Auswahlpunkt,
   Probehören („180“) und Lizenz aus pakete.json (Feld lizenz, falls vorhanden); eigene Zeilen mit Löschen samt Rückfrage; darunter EIGENEN CALLER HOCHLADEN
   (ZIP, Ordner oder mehrere Dateien) mit Prüfergebnis. Wird von assets/caller.js nach caller-zip.js und caller-eigen.js geladen: CALLER_WAHL.bauen(box, kern).
   Alle Namen aus Dateien und Paketen laufen nur über textContent, nie über innerHTML. */
(() => {
  'use strict';
  // Auf Seiten ohne sprache.js (Spielseiten) bleibt alles deutsch: Rückfall ohne Wörterbuch
  const Sprache = window.Sprache || { aktuell: 'de', setze() {}, t: (text, werte) => (werte ? text.replace(/\{(\w+)\}/g, (g, n) => (n in werte ? String(werte[n]) : g)) : text),
    zahl: (n, o) => new Intl.NumberFormat('de-DE', o).format(n), datum: (d, o) => new Intl.DateTimeFormat('de-DE', o).format(d) };
  const E = () => window.CALLER_EIGEN, MB = 1024 * 1024, NS = 'http://www.w3.org/2000/svg';
  const SICHTBAR_FEHLEND = 11, SICHTBAR_ABGELEHNT = 5, LANG_AB = 6;
  const SYMBOL = {
    play: ['M7 4.5v15l12-7.5z', 'currentColor', null],
    muell: ['M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3', 'none', 'currentColor'],
    hoch: ['M12 16V4M7 9l5-5 5 5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4', 'none', 'currentColor'],
  };
  const GRUND = {
    endung: () => Sprache.t('ist kein MP3, WAV oder OGG'), name: () => Sprache.t('steht nicht in der Liste der Ansagen'), doppelt: () => Sprache.t('kommt doppelt vor'),
    'zu-gross': () => Sprache.t('ist größer als 2 MB'), kopf: () => Sprache.t('ist kein Audio (Dateikopf passt nicht)'), dekodieren: () => Sprache.t('lässt sich nicht abspielen (Dekodierung schlägt fehl)'),
    lang: (g) => Sprache.t('ist {sek} s lang (Höchstwert 10 s)', { sek: g.sek }), summe: () => Sprache.t('passt nicht mehr in 60 MB je Caller'), 'zu-gesamt': () => Sprache.t('sprengt die Grenze von 60 MB entpackt'),
    verschluesselt: () => Sprache.t('ist verschlüsselt'), methode: () => Sprache.t('nutzt eine nicht unterstützte Kompression'), kaputt: () => Sprache.t('ist beschädigt'), zip64: () => Sprache.t('ist ZIP64 (nicht unterstützt)'),
  };
  const FEHLER = {
    'kein-zip': Sprache.t('Das ist keine gültige ZIP-Datei.'), zip64: Sprache.t('ZIP64-Dateien werden nicht gelesen.'), kaputt: Sprache.t('Die ZIP-Datei ist beschädigt.'),
    'zu-viele': Sprache.t('Mehr als 400 Dateien. Erlaubt sind höchstens 400.'), 'zu-gross-zip': Sprache.t('Die ZIP-Datei ist größer als 60 MB.'),
    'kein-browser': Sprache.t('Dieser Browser entpackt keine ZIP-Dateien. Ordner oder einzelne Dateien wählen.'),
    speicher: Sprache.t('Auf diesem Gerät ist nicht genug Speicherplatz frei.'), 'kein-speicher': Sprache.t('Dieser Browser speichert hier nichts (privates Fenster?).'),
    'zu-viele-caller': Sprache.t('Es sind schon 10 eigene Caller gespeichert. Erst einen löschen.'),
  };

  const CSS = `
.caller-wahl .cw-gruppe{font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:15px;letter-spacing:1.5px;color:var(--grau2,#85847e);margin:16px 0 6px}
.caller-wahl .cw-liste{border:1px solid var(--linie2,#3a3a3a)}
.caller-wahl .cw-liste.lang{max-height:min(62dvh,420px);overflow-y:auto;overscroll-behavior:contain}
.caller-wahl .cw-zeile{position:relative;display:flex;align-items:center;gap:8px;min-height:64px;padding:8px 8px 8px 16px;background:var(--flaeche,#101215)}
.caller-wahl .cw-zeile+.cw-zeile{border-top:1px solid var(--linie,#262626)}
.caller-wahl .cw-zeile.an{background:#17191d;box-shadow:inset 4px 0 0 var(--rot,#e3242b)}
.caller-wahl .cw-wahl{letter-spacing:normal;display:flex;align-items:center;gap:12px;flex:1;min-width:0;align-self:stretch;padding:0;margin:0;border:0;border-radius:0;background:none;text-align:left;color:inherit;font:inherit;cursor:pointer}
.caller-wahl .cw-punkt{flex:none;width:22px;height:22px;border:2px solid var(--grau2,#85847e);border-radius:50%;display:grid;place-items:center}
.caller-wahl .cw-zeile.an .cw-punkt{border-color:var(--rot,#e3242b)} .caller-wahl .cw-zeile.an .cw-punkt::after{content:"";width:10px;height:10px;border-radius:50%;background:var(--rot,#e3242b)}
.caller-wahl .cw-text{flex:1;min-width:0}
.caller-wahl .cw-name{font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:20px;letter-spacing:1.5px;line-height:1.15;color:var(--weiss,#f3f2ee);text-transform:uppercase;overflow-wrap:anywhere}
.caller-wahl .cw-sub{display:block;margin-top:2px;font-size:13px;line-height:1.3;color:var(--grau,#b4b3ad);overflow-wrap:anywhere}
.caller-wahl .cw-sub b{font-weight:600;color:var(--weiss,#f3f2ee)}
.caller-wahl .cw-ikon{flex:none;display:grid;place-items:center;width:44px;height:44px;border:1px solid var(--rand,#7a7973);color:var(--weiss,#f3f2ee);background:#14161a;cursor:pointer;padding:0}
.caller-wahl .cw-ikon.loesch{color:var(--rot-hell,#ff6b70)}
@media (hover:hover) and (pointer:fine){.caller-wahl .cw-ikon:hover:not(:disabled){background:#1d2025}}
.caller-wahl .cw-ikon:disabled{opacity:.35;cursor:default}
.caller-wahl .cw-hoch{display:flex;align-items:center;justify-content:space-between;gap:16px;width:100%;min-height:56px;padding:12px 16px;border:1px solid var(--rand,#7a7973);background:#14161a;font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:20px;letter-spacing:1.5px;color:var(--weiss,#f3f2ee);text-align:left;cursor:pointer}
.caller-wahl .cw-hoch span{flex:1;min-width:0}
.caller-wahl .cw-hoch small{display:block;margin-top:2px;font-size:14px;color:var(--grau,#b4b3ad);letter-spacing:1px}
.caller-wahl .cw-hoch .ico{color:var(--rot,#e3242b)}
.caller-wahl .cw-erg{margin-top:16px;padding:16px;background:#101215;border:1px solid var(--linie2,#3a3a3a);border-left:4px solid #f5b301}
.caller-wahl .cw-erg.ok{border-left-color:var(--gruen-hell,#3ad16a)} .caller-wahl .cw-erg.rot{border-left-color:var(--rot,#e3242b)}
.caller-wahl .cw-erg h3{margin:0 0 4px;font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-weight:400;font-size:24px;letter-spacing:1px;line-height:1.1;text-transform:uppercase;overflow-wrap:anywhere}
.caller-wahl .cw-erg p{margin:6px 0 0;font-size:14px;line-height:1.45;color:var(--grau,#b4b3ad);overflow-wrap:anywhere}
.caller-wahl .cw-erg p b{color:var(--weiss,#f3f2ee);font-weight:600}
.caller-wahl .cw-erg code{font:600 13px/1.4 var(--text,system-ui,sans-serif);color:var(--weiss,#f3f2ee);background:#1d2025;padding:1px 5px;display:inline-block;margin:1px 0}
.caller-wahl .cw-balken{height:8px;background:#333;margin:10px 0 4px}
.caller-wahl .cw-balken i{display:block;height:100%;background:var(--gruen-hell,#3ad16a)}
.caller-wahl .cw-balken.gelb i{background:#f5b301} .caller-wahl .cw-balken.rot i{background:var(--rot,#e3242b)}
.caller-wahl .cw-zahl{font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:17px;letter-spacing:1.5px;color:var(--grau,#b4b3ad)}
.caller-wahl .cw-aktion{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.caller-wahl .cw-aktion button{flex:1 1 150px;min-height:48px;padding:0 16px;border:1px solid var(--linie2,#3a3a3a);background:none;font-family:var(--zahl,"Barlow Condensed",Impact,sans-serif);font-size:18px;letter-spacing:1.5px;color:var(--weiss,#f3f2ee);display:flex;align-items:center;justify-content:center;gap:8px;cursor:pointer}
.caller-wahl .cw-aktion .rot{background:var(--rot,#e3242b);border-color:var(--rot,#e3242b)}
.caller-wahl .cw-frage{display:block;padding:12px 16px;background:#1a0f10;box-shadow:inset 4px 0 0 var(--rot,#e3242b)}
.caller-wahl .cw-frage .cw-name{font-size:19px}
.caller-wahl .cw-frage .cw-sub{margin-bottom:10px}
.caller-wahl button:focus-visible{outline:3px solid rgba(227,36,43,.6);outline-offset:-3px}
.caller-wahl .cw-aus{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}`;

  function el(tag, klasse, text) { const e = document.createElement(tag); if (klasse) e.className = klasse; if (text != null) e.textContent = text; return e }
  // Namen aus Dateien, Paketen und Konten: der Sprach-Walker überspringt sie (ein Name wie „ALLES“ bleibt, wie er ist)
  // Vorgabenamen („Eigener Caller“) liegen deutsch im Speicher und werden erst bei der Anzeige übersetzt
  const roh = (n) => (n === 'Eigener Caller' ? Sprache.t('Eigener Caller') : n === 'Beschädigter Caller' ? Sprache.t('Beschädigter Caller') : n);
  function daten(tag, klasse, text) { const e = el(tag, klasse, text); e.setAttribute('data-t-aus', ''); return e }
  function symbol(art, px) {
    const [d, fuell, strich] = SYMBOL[art], s = document.createElementNS(NS, 'svg'), p = document.createElementNS(NS, 'path');
    s.setAttribute('width', px); s.setAttribute('height', px); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', fuell); s.setAttribute('aria-hidden', 'true');
    if (strich) { s.setAttribute('stroke', strich); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round') }
    p.setAttribute('d', d); s.append(p);
    return s;
  }
  function knopf(klasse, beschriftung, art, klick) {
    const b = el('button', klasse); b.type = 'button'; b.setAttribute('aria-label', beschriftung); b.append(symbol(art, 22)); b.onclick = klick;
    return b;
  }
  const mb = (n) => Sprache.zahl(Math.max(0.1, n / MB), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' MB';
  // Satz aus Textteilen und fett gesetzten Teilen: ['Eigene', ['172 von 186'], '3,4 MB'] → „Eigene · 172 von 186 · 3,4 MB“
  function untertitel(teile) {
    const s = el('span', 'cw-sub');
    teile.forEach((t, i) => { if (i) s.append(' · '); if (Array.isArray(t)) s.append(daten('b', '', t[0])); else if (t && t.daten) s.append(daten('span', '', t.daten)); else s.append(t) });
    return s;
  }

  function bauen(box, k) {
    if (!document.getElementById('callerStil')) { const s = el('style'); s.id = 'callerStil'; s.textContent = CSS; document.head.append(s) }
    const gruppen = el('div'), hoch = el('div'), panel = el('div'), pflichtZahl = E().PFLICHT.length, optZahl = E().OPTIONAL.length;
    hoch.style.marginTop = '16px';
    box.append(gruppen, hoch, panel);
    let server = [], laeuft = null;

    const gewaehlt = () => k.gewaehlt();
    const bekannt = () => server.some((p) => p.id === gewaehlt()) || k.eigene().some((p) => p.id === gewaehlt() && !p.kaputt);

    function zeile(p, aus) {
      const z = el('div', 'cw-zeile'), w = el('button', 'cw-wahl'), t = el('div', 'cw-text');
      z.dataset.id = aus ? '' : p.id;
      w.type = 'button'; w.setAttribute('role', 'radio');
      w.append(el('span', 'cw-punkt'));
      t.append(aus ? el('div', 'cw-name', Sprache.t('AUS')) : daten('div', 'cw-name', p.eigen ? roh(p.name) : String(p.stimme) + ' · ' + k.sprache(p.sprache)), aus ? el('span', 'cw-sub', Sprache.t('Kein Caller')) : untertitel(sub(p)));
      w.append(t);
      if (p && p.kaputt) w.disabled = true;   // beschädigter Datensatz: nur löschbar
      w.onclick = () => { k.waehle(aus ? '' : p.id); markieren() };
      z.append(w);
      const probe = knopf('cw-ikon', Sprache.t('Probehören: {name}', { name: aus ? Sprache.t('AUS') : p.eigen ? roh(p.name) : p.stimme }), 'play', () => k.probe(p));
      if (aus || (p && p.kaputt)) probe.disabled = true;
      z.append(probe);
      if (!aus && p.eigen) z.append(knopf('cw-ikon loesch', Sprache.t('{name} löschen', { name: roh(p.name) }), 'muell', () => frage(z, p)));
      return z;
    }
    function sub(p) {
      if (p.kaputt) return [Sprache.t('Beschädigt, nur löschbar')];
      if (p.eigen) return [Sprache.t('Eigene'), [Sprache.t('{n} von {max}', { n: p.pflicht, max: pflichtZahl })], mb(p.bytes)];
      const lizenz = typeof p.lizenz === 'string' && p.lizenz.trim() ? p.lizenz.trim().slice(0, 40) : '';
      const a = String(p.anbieter || ''), anbieter = a.charAt(0).toUpperCase() + a.slice(1);
      return [...(anbieter ? [{ daten: anbieter }] : []), ...(lizenz ? [[lizenz]] : []), ...(Number.isInteger(p.ansagen) ? [Sprache.t('{n} von {max} Ansagen', { n: p.ansagen, max: pflichtZahl })] : [])];   // ansagen: optionales Feld in pakete.json
    }
    function markieren() {
      const id = bekannt() ? gewaehlt() : '';
      for (const z of gruppen.querySelectorAll('.cw-zeile[data-id]')) {
        const an = z.dataset.id === id;
        z.classList.toggle('an', an); z.querySelector('.cw-wahl').setAttribute('aria-checked', String(an));
      }
    }
    function liste(klasse, beschriftung, zeilen) {
      const l = el('div', 'cw-liste' + (zeilen.length > LANG_AB && klasse ? ' lang' : '')); l.setAttribute('role', 'radiogroup'); l.setAttribute('aria-label', beschriftung); l.append(...zeilen);
      return l;
    }
    function zeichnen() {
      const erste = Sprache.aktuell === 'en' ? 'en' : 'de', loc = erste;   // die Sprache der Oberfläche zuerst, dann nach Sprache und Stimme
      const vorn = (p) => (String(p.sprache || '').toLowerCase().split('-')[0] === erste ? 0 : 1);
      const sort = [...server].sort((a, b) => vorn(a) - vorn(b) || k.sprache(a.sprache).localeCompare(k.sprache(b.sprache), loc) || String(a.stimme).localeCompare(String(b.stimme), loc));
      const eig = k.eigene();
      gruppen.replaceChildren(el('div', 'cw-gruppe', Sprache.t('MITGELIEFERT')), liste(true, Sprache.t('Mitgelieferte Caller'), [zeile(null, true), ...sort.map((p) => zeile(p))]));
      if (eig.length) gruppen.append(el('div', 'cw-gruppe', Sprache.t('EIGENE · NUR AUF DIESEM GERÄT')), liste(false, Sprache.t('Eigene Caller'), eig.map((p) => zeile(p))));
      markieren();
      const an = gruppen.querySelector('.cw-zeile.an');
      if (an && an.parentElement.classList.contains('lang')) an.parentElement.scrollTop = Math.max(0, an.offsetTop - 64);
    }

    // Löschen mit Rückfrage: die Zeile wird durch die Frage ersetzt
    function frage(z, p) {
      const f = el('div', 'cw-zeile cw-frage'), t = el('div', 'cw-text'), a = el('div', 'cw-aktion'), nein = el('button', '', Sprache.t('ABBRECHEN')), ja = el('button', 'rot', Sprache.t('LÖSCHEN'));
      nein.type = ja.type = 'button'; a.style.marginTop = '0';
      t.append(daten('div', 'cw-name', Sprache.t('„{name}“ löschen?', { name: roh(p.name) })), el('span', 'cw-sub', p.kaputt ? Sprache.t('Die beschädigten Daten werden von diesem Gerät entfernt. Auf anderen Geräten ist nichts betroffen.') : Sprache.t('Die {n} Ansagen werden von diesem Gerät entfernt. Auf anderen Geräten ist nichts betroffen.', { n: p.pflicht })));
      a.append(nein, ja); t.append(a); f.append(t); z.replaceWith(f); nein.focus();
      nein.onclick = () => { f.replaceWith(z) };
      ja.onclick = async () => {
        ja.disabled = nein.disabled = true;
        try {
          await E().loeschen(p.id);
          if (gewaehlt() === p.id) k.waehle('');
          await k.aktualisieren(); panel.replaceChildren(); zeichnen();
        } catch (e) { f.replaceWith(z); meldung('rot', Sprache.t('LÖSCHEN FEHLGESCHLAGEN'), [Sprache.t('Der Caller konnte nicht entfernt werden.')]) }
      };
    }

    // ---- Hochladen ----
    const dateiEin = Object.assign(el('input', 'cw-aus'), { type: 'file', multiple: true, accept: '.zip,.mp3,.wav,.ogg,application/zip,audio/mpeg,audio/wav,audio/ogg' });
    const ordnerEin = Object.assign(el('input', 'cw-aus'), { type: 'file', multiple: true }); ordnerEin.setAttribute('webkitdirectory', '');
    for (const i of [dateiEin, ordnerEin]) { i.tabIndex = -1; i.setAttribute('aria-hidden', 'true'); i.onchange = () => { const f = [...i.files]; i.value = ''; if (f.length) pruefen(f) } }
    const hb = el('button', 'cw-hoch'), ht = el('span', '', Sprache.t('EIGENEN CALLER HOCHLADEN')), hs = el('small', '', Sprache.t('ZIP ODER ORDNER'));
    hb.type = 'button'; ht.append(hs); hb.append(symbol('hoch', 22), ht); hb.firstChild.classList.add('ico');
    hb.onclick = () => {
      if (laeuft) return;
      if ('webkitdirectory' in ordnerEin && matchMedia('(pointer:fine)').matches) wahl(); else dateiEin.click();
    };
    hoch.append(hb, dateiEin, ordnerEin);

    function wahl() {
      const p = el('div', 'cw-erg'), a = el('div', 'cw-aktion'), z = el('button', '', Sprache.t('ZIP ODER DATEIEN')), o = el('button', '', Sprache.t('ORDNER')), n = el('button', '', Sprache.t('ABBRECHEN'));
      z.type = o.type = n.type = 'button'; a.style.marginTop = '0';
      p.append(el('h3', '', Sprache.t('WAS SOLL GEPRÜFT WERDEN?')), a); a.append(z, o, n);
      z.onclick = () => { panel.replaceChildren(); dateiEin.click() }; o.onclick = () => { panel.replaceChildren(); ordnerEin.click() }; n.onclick = () => panel.replaceChildren();
      panel.replaceChildren(p); z.focus();
    }
    function meldung(farbe, titel, absaetze) {
      const p = el('div', 'cw-erg ' + farbe); p.setAttribute('role', 'status'); p.append(el('h3', '', titel));
      for (const a of absaetze) p.append(el('p', '', a));
      panel.replaceChildren(p);
    }

    function ladeAnzeige(titel) {
      const p = el('div', 'cw-erg rot'), bar = el('div', 'cw-balken rot'), fuell = el('i'), zahl = el('div', 'cw-zahl'), a = el('div', 'cw-aktion'), n = el('button', '', Sprache.t('ABBRECHEN'));
      p.setAttribute('role', 'status'); bar.setAttribute('aria-hidden', 'true'); bar.append(fuell); n.type = 'button'; a.append(n);
      p.append(daten('h3', '', Sprache.t('PRÜFE „{titel}“', { titel: roh(titel) })), bar, zahl, el('p', '', Sprache.t('Es wird nur auf diesem Gerät geprüft. Nichts geht an den Server.')), a);
      fuell.style.width = '0%'; zahl.textContent = Sprache.t('VORBEREITUNG');
      panel.replaceChildren(p); n.focus();
      return { n, setze: (i, ges) => { fuell.style.width = (ges ? Math.round(100 * i / ges) : 0) + '%'; zahl.textContent = Sprache.t('{i} VON {ges} DATEIEN GEPRÜFT', { i, ges }) } };
    }

    // Name des Callers: ZIP-Name, Ordnername oder (mehrere Dateien) „Eigener Caller“, auf 40 Zeichen gekürzt
    const titelVon = (d) => E().name(d[0].webkitRelativePath ? d[0].webkitRelativePath.split('/')[0] : d.length === 1 && /\.zip$/i.test(d[0].name) ? d[0].name : '');
    const titelAnzeige = (d) => (d.length === 1 && /\.zip$/i.test(d[0].name) ? E().name(d[0].name, true) : titelVon(d));   // beim Prüfen steht der Dateiname samt .zip
    async function eintraege(dateien) {
      const zip = dateien.length === 1 && /\.zip$/i.test(dateien[0].name);
      if (!zip) return { liste: dateien.map((f) => ({ name: f.webkitRelativePath || f.name, groesse: f.size, lesen: () => f.arrayBuffer() })) };
      if (dateien[0].size > E().GRENZEN.caller) throw new Error('zu-gross-zip');
      const liste = window.CALLER_ZIP.oeffnen(new Uint8Array(await dateien[0].arrayBuffer()), { maxEintraege: E().GRENZEN.eintraege, maxDatei: E().GRENZEN.datei, maxGesamt: E().GRENZEN.caller });
      return { liste };
    }

    async function pruefen(dateien) {
      if (laeuft) return;
      const abbruch = { ja: false };
      let anzeige = { n: el('button'), setze() {} };
      laeuft = abbruch; hb.disabled = true;
      try {
        const titel = titelVon(dateien);
        if (dateien.length > E().GRENZEN.eintraege) throw new Error('zu-viele');
        anzeige = ladeAnzeige(titelAnzeige(dateien)); anzeige.n.onclick = () => { abbruch.ja = true };
        if (k.eigene().length >= E().GRENZEN.anzahl) throw new Error('zu-viele-caller');
        const ein = await eintraege(dateien);
        const erg = await E().pruefe(ein.liste, { fortschritt: anzeige.setze, abbruch: () => abbruch.ja });
        ein.liste = null;   // die gelesenen ZIP-Bytes gehören nicht mehr gebraucht: vor dem Speichern freigeben
        if (erg.abgebrochen) { panel.replaceChildren(); return }
        if (erg.fehler) throw new Error(erg.fehler);
        if (erg.pflicht > 0) { await E().speichern(titel, erg); await k.aktualisieren(); zeichnen() }
        ergebnis(erg);
      } catch (e) {
        const code = (e && (e.code || e.message)) || '';
        const speicher = e && e.name === 'QuotaExceededError' ? 'speicher' : code;
        meldung('rot', Sprache.t('NICHT GEPRÜFT'), [FEHLER[speicher] || Sprache.t('Die Auswahl konnte nicht gelesen werden.')]);
      } finally { laeuft = null; hb.disabled = false }
    }

    // Prüfergebnis: gefunden, fehlend (bleibt still), abgelehnt mit Grund, optionale Ansagen
    function ergebnis(erg) {
      const voll = erg.pflicht === pflichtZahl, keine = erg.pflicht === 0, p = el('div', 'cw-erg' + (voll ? ' ok' : keine ? ' rot' : '')), bar = el('div', 'cw-balken' + (voll ? '' : keine ? ' rot' : ' gelb')), fuell = el('i');
      p.setAttribute('role', 'status'); bar.setAttribute('aria-hidden', 'true'); fuell.style.width = (100 * erg.pflicht / pflichtZahl).toFixed(1) + '%'; bar.append(fuell);
      p.append(el('h3', '', Sprache.t('{n} von {max} Ansagen gefunden', { n: erg.pflicht, max: pflichtZahl })), bar);
      if (erg.fehlend.length) {
        const a = el('p'); a.append(el('b', '', Sprache.t('Fehlend ({n})', { n: erg.fehlend.length }) + ': '));
        const zeigen = erg.fehlend.slice(0, SICHTBAR_FEHLEND);
        zeigen.forEach((f, i) => { if (i) a.append(' '); a.append(el('code', '', f)) });
        const rest = erg.fehlend.length - zeigen.length;
        a.append((rest ? ' ' + Sprache.t('und {n} weitere', { n: rest }) : '') + '. ' + Sprache.t('Fehlende Ansagen bleiben still.')); p.append(a);
      }
      if (erg.abgelehnt.length) {
        const a = el('p'); a.append(el('b', '', Sprache.t('Abgelehnt ({n})', { n: erg.abgelehnt.length }) + ': '));
        const zeigen = erg.abgelehnt.slice(0, SICHTBAR_ABGELEHNT);
        zeigen.forEach((r, i) => { if (i) a.append('; '); a.append(daten('code', '', r.name), ' ' + (GRUND[r.grund.code] || GRUND.kaputt)(r.grund)) });
        const rest = erg.abgelehnt.length - zeigen.length;
        a.append((rest ? ' ' + Sprache.t('und {n} weitere', { n: rest }) : '') + '.'); p.append(a);
      }
      if (!keine) p.append(el('p', '', Sprache.t('Optional gefunden: {n} von {max} (Leg-Ansagen, Ausbullen).', { n: erg.optional, max: optZahl })));
      panel.replaceChildren(p);
    }

    k.liste().then((l) => { server = l; zeichnen() });
    k.eigeneLaden().then(zeichnen);
    zeichnen();
  }

  window.CALLER_WAHL = { bauen };
})();
