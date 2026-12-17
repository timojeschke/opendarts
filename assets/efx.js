// SPDX-License-Identifier: AGPL-3.0-or-later
/* OpenDarts: Effekte für die Bänder (Bust zersplittert, 180).
   Eigenständig, ohne Abhängigkeiten, nur Canvas und CSS. Nichts blockiert die Eingabe (Ebene ohne Pointer-Events).
   Einbindung: <script src="assets/efx.js"></script>, Aufruf in meldung(): window.EFX&&EFX.band(art,band,titel)
   Varianten: Bust A Glas, B Restzahl, C Riss · 180 A Drei Pfeile, B Lichtstrahlen, C Konfetti.
   Wählbar per ?efx=a|b|c und ?efx180=a|b|c, sonst gilt der Standard unten. */
(() => {
  'use strict';
  const ROT = '#e3242b', GRUEN = '#0f7a3e', WEISS = '#FFFFFF';
  const STANDARD = { bust: 'a', maxi: 'a' };
  const q = new URLSearchParams(location.search);
  const wahl = (k, d) => { const v = (q.get(k) || '').toLowerCase(); return /^[abc]$/.test(v) ? v : d };
  const V = { bust: wahl('efx', STANDARD.bust), maxi: wahl('efx180', STANDARD.maxi) };
  const ruhig = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches } catch (e) { return false } };
  const NEIG = -4.1 * Math.PI / 180, SKEW = Math.tan(-9.4 * Math.PI / 180);

  // ---------- CSS ----------
  const st = document.createElement('style');
  st.textContent = `
.efx-schicht{position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:26}
.efx-schicht.unten{z-index:24}
.efx-blitz{position:fixed;inset:0;pointer-events:none;z-index:27;background:#fff;opacity:0;animation:efxBlitz .32s ease-out both}
@keyframes efxBlitz{0%{opacity:.75}100%{opacity:0}}
.ergebnis .band.efx-weg{background:transparent!important;box-shadow:none!important}
.ergebnis .band.efx-weg>:not(.b-logo){visibility:hidden}
.ergebnis .band.efx-verdeckt>*{visibility:hidden}
.ergebnis .band b .efx-z{display:inline-block;animation:efxZiffer .34s cubic-bezier(.2,1.5,.4,1) both}
@keyframes efxZiffer{0%{opacity:0;transform:translateY(-60%) scale(2.2);filter:blur(5px)}100%{opacity:1;transform:none;filter:none}}
.ergebnis .band.efx-glanz::after{content:"";position:absolute;inset:0;pointer-events:none;background:linear-gradient(100deg,transparent 40%,rgba(255,255,255,.55) 50%,transparent 60%);background-size:250% 100%;animation:efxGlanz .7s .45s ease-in-out both}
@keyframes efxGlanz{from{background-position:120% 0}to{background-position:-30% 0}}
@media (prefers-reduced-motion:reduce){.efx-blitz{animation-duration:.6s;opacity:0}.ergebnis .band b .efx-z{animation:none}}
`;
  document.head.appendChild(st);

  // Zeit: normal performance.now(); für Standbilder (Entwürfe, Tests) vorspulbar
  let versatz = 0, eingefroren = false; const jetzt = () => performance.now() + versatz;
  const fehler = [];
  // ---------- Zeichenebenen (oben über dem Band, unten zwischen Spiel und Band) ----------
  const EBENEN = {};
  function ebene(unten) {
    const k = unten ? 'u' : 'o'; let e = EBENEN[k];
    if (!e) { const cv = document.createElement('canvas'); cv.className = 'efx-schicht' + (unten ? ' unten' : ''); cv.setAttribute('aria-hidden', 'true'); document.body.appendChild(cv); e = EBENEN[k] = { cv, g: cv.getContext('2d'), raf: 0, laeufer: new Set() } }
    const d = Math.min(2, devicePixelRatio || 1), w = Math.round(innerWidth * d), h = Math.round(innerHeight * d);
    if (e.cv.width !== w || e.cv.height !== h) { e.cv.width = w; e.cv.height = h }
    return e;
  }
  function starte(fn, unten) {
    const e = ebene(unten); e.laeufer.add(fn);
    if (e.raf) return;
    const { cv, g } = e;
    const tick = (t) => {
      const d = cv.width / innerWidth; g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height);
      for (const f of [...e.laeufer]) { g.setTransform(d, 0, 0, d, 0, 0); g.save(); let weiter = false; try { weiter = f(jetzt(), g) } catch (x) { weiter = false; fehler.push(String(x && x.stack || x)) } g.restore(); if (!weiter) e.laeufer.delete(f) }
      e.raf = e.laeufer.size && !eingefroren ? requestAnimationFrame(tick) : 0;
      if (!e.laeufer.size) { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height) }
    };
    e.raf = eingefroren ? 0 : requestAnimationFrame(tick); e.tick = tick;
  }
  const zufall = (a, b) => a + Math.random() * (b - a);
  const klemme = (x, a, b) => Math.max(a, Math.min(b, x));
  const easeOut = (x) => 1 - Math.pow(1 - klemme(x, 0, 1), 3);
  function blitz() { const b = document.createElement('div'); b.className = 'efx-blitz'; document.body.appendChild(b); setTimeout(() => b.remove(), 700) }
  function stoss(el) { if (el.animate) el.animate({ scale: ['1', '1.035', '1'] }, { duration: 170, easing: 'ease-out' }) }
  function wackel(el) { if (el.animate) el.animate({ translate: ['0 0', '-9px 4px', '8px -5px', '-6px 3px', '5px -2px', '-2px 1px', '0 0'] }, { duration: 420, easing: 'linear' }) }
  function puls(el) { if (el && el.animate) el.animate({ textShadow: ['0 0 0 rgba(255,255,255,0)', '0 0 28px rgba(255,255,255,.85), 0 0 60px rgba(255,255,255,.4)', '0 0 0 rgba(255,255,255,0)'] }, { duration: 900, delay: 200, iterations: 2, easing: 'ease-in-out' }) }
  function klasse(el, k, ms) { el.classList.remove(k); void el.offsetWidth; el.classList.add(k); setTimeout(() => el.classList.remove(k), ms) }
  // Band noch sichtbar? (gleiches Band, nicht im Wegfegen)
  function bandDa(band, token) { const e = band.closest('.ergebnis'); return band.isConnected && band.dataset.efx === token && e && e.classList.contains('an') && !e.classList.contains('raus') }
  // Mitte und Größe des Bands (ungedreht), Drehung -4,1 Grad
  function geo(band) { return { cx: innerWidth / 2, cy: innerHeight / 2 + (band.offsetTop + band.offsetHeight / 2 - (band.parentElement ? band.parentElement.clientHeight / 2 : innerHeight / 2)), w: band.offsetWidth, h: band.offsetHeight } }
  // Punkt im Band (lokal, Mitte = 0,0) auf den Bildschirm
  const aufSchirm = (G, x, y) => ({ x: G.cx + x * Math.cos(NEIG) - y * Math.sin(NEIG), y: G.cy + x * Math.sin(NEIG) + y * Math.cos(NEIG) });

  // Band als Bild nachzeichnen (Hintergrund, Titel, Untertitel), damit die Scherben echt aussehen
  function bandBild(band) {
    const G = geo(band), d = Math.min(2, devicePixelRatio || 1), c = document.createElement('canvas');
    c.width = Math.ceil(G.w * d); c.height = Math.ceil(G.h * d); const x = c.getContext('2d'); x.scale(d, d);
    const cs = getComputedStyle(band); x.fillStyle = cs.backgroundColor || WEISS; x.fillRect(0, 0, G.w, G.h);
    for (const el of band.querySelectorAll(':scope > b, :scope > small')) {
      const s = getComputedStyle(el), fs = parseFloat(s.fontSize) || 40;
      x.save(); x.fillStyle = s.color; x.font = `${s.fontStyle} ${s.fontWeight} ${fs}px ${s.fontFamily}`; x.textAlign = 'center'; x.textBaseline = 'middle';
      if ('letterSpacing' in x) x.letterSpacing = s.letterSpacing === 'normal' ? '0px' : s.letterSpacing;
      const mx = G.w / 2, my = el.offsetTop + el.offsetHeight / 2;
      if (el.tagName === 'B') { x.translate(mx, my); x.transform(1, 0, SKEW, 1, 0, 0); x.fillText((el.textContent || '').toUpperCase(), 0, fs * 0.04) }
      else x.fillText((el.textContent || '').toUpperCase(), mx, my);
      x.restore();
    }
    return { bild: c, G };
  }
  // Polygon an Rechteck abschneiden (Sutherland-Hodgman)
  function abschneiden(poly, x0, y0, x1, y1) {
    const kanten = [[p => p[0] >= x0, (a, b) => { const t = (x0 - a[0]) / (b[0] - a[0]); return [x0, a[1] + t * (b[1] - a[1])] }],
      [p => p[0] <= x1, (a, b) => { const t = (x1 - a[0]) / (b[0] - a[0]); return [x1, a[1] + t * (b[1] - a[1])] }],
      [p => p[1] >= y0, (a, b) => { const t = (y0 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y0] }],
      [p => p[1] <= y1, (a, b) => { const t = (y1 - a[1]) / (b[1] - a[1]); return [a[0] + t * (b[0] - a[0]), y1] }]];
    let aus = poly;
    for (const [innen, schnitt] of kanten) {
      const ein = aus; aus = []; if (!ein.length) break;
      for (let i = 0; i < ein.length; i++) { const a = ein[i], b = ein[(i + 1) % ein.length];
        if (innen(b)) { if (!innen(a)) aus.push(schnitt(a, b)); aus.push(b) } else if (innen(a)) aus.push(schnitt(a, b)) }
    }
    return aus;
  }
  // Risslinien vom Einschlag aus (gezackt), Winkel sortiert
  function risse(n, laenge) {
    const w0 = zufall(0, Math.PI * 2), r = [];
    for (let i = 0; i < n; i++) { const w = w0 + i * Math.PI * 2 / n + zufall(-0.22, 0.22), pkt = [[0, 0]]; let l = 0;
      while (l < laenge) { l += zufall(30, 70); const ww = w + zufall(-0.12, 0.12); pkt.push([Math.cos(ww) * l, Math.sin(ww) * l]) }
      r.push({ w, pkt }) }
    return r.sort((a, b) => a.w - b.w);
  }
  function rissZeichnen(x, rs, anteil, alpha) {
    x.lineJoin = 'round';
    for (const r of rs) { const n = Math.max(1, Math.floor(r.pkt.length * anteil)); x.beginPath(); x.moveTo(r.pkt[0][0], r.pkt[0][1]);
      for (let i = 1; i <= n && i < r.pkt.length; i++) x.lineTo(r.pkt[i][0], r.pkt[i][1]);
      x.strokeStyle = `rgba(255,255,255,${0.9 * alpha})`; x.lineWidth = 3.2; x.stroke(); x.strokeStyle = `rgba(20,20,20,${0.85 * alpha})`; x.lineWidth = 1.4; x.stroke() }
  }
  // Scherben aus Rissen und Ringen um den Einschlag
  function scherben(G, ix, iy, rs) {
    const ringe = [G.h * 0.35, G.h * 0.8, G.h * 1.5, G.w], teile = [];
    for (let i = 0; i < rs.length; i++) { const a = rs[i].w, b = rs[(i + 1) % rs.length].w + (i === rs.length - 1 ? Math.PI * 2 : 0);
      let r0 = 0;
      for (const r1 of ringe) { const poly = []; const st = 3;
        for (let k = 0; k <= st; k++) { const w = a + (b - a) * k / st; poly.push([ix + Math.cos(w) * r1 * zufall(.92, 1.08), iy + Math.sin(w) * r1 * zufall(.92, 1.08)]) }
        for (let k = st; k >= 0; k--) { const w = a + (b - a) * k / st; poly.push([ix + Math.cos(w) * r0, iy + Math.sin(w) * r0]) }
        const p = abschneiden(poly, -G.w / 2, -G.h / 2, G.w / 2, G.h / 2);
        if (p.length >= 3) { const cx = p.reduce((s, q) => s + q[0], 0) / p.length, cy = p.reduce((s, q) => s + q[1], 0) / p.length, dx = cx - ix, dy = cy - iy, l = Math.hypot(dx, dy) || 1;
          const v = zufall(500, 1100) * (r0 === 0 ? 1.2 : r1 > G.h * 2 ? 0.55 : 0.9);
          teile.push({ p, cx, cy, vx: dx / l * v, vy: dy / l * v - zufall(80, 260), vr: zufall(-9, 9), r: 0, x: 0, y: 0 }) }
        r0 = r1 }
    }
    return teile;
  }

  // ---------- Bust ----------
  // Leeres graues Band als Bild (für die Scherben)
  function grauBild(G) {
    const d = Math.min(2, devicePixelRatio || 1), c = document.createElement('canvas');
    c.width = Math.ceil(G.w * d); c.height = Math.ceil(G.h * d); const x = c.getContext('2d'); x.scale(d, d);
    const gr = x.createLinearGradient(0, 0, 0, G.h); gr.addColorStop(0, '#4b4b4b'); gr.addColorStop(.5, '#3b3b3b'); gr.addColorStop(1, '#2f2f2f');
    x.fillStyle = gr; x.fillRect(0, 0, G.w, G.h); x.fillStyle = 'rgba(255,255,255,.07)'; x.fillRect(0, 0, G.w, 3);
    return c;
  }
  // Bust: erst ein leeres graues Band, das reißt und zersplittert; dahinter steht das normale Bust-Band
  function bustGlas(band, token) {
    const ruh = ruhig(), t0 = jetzt(), REIN = 140, RISS = 360, BRUCH = 620, ENDE = 1450;
    const ix = zufall(-60, 60), iy = zufall(-8, 8);
    let G = null, bild = null, rs = null, teile = null, frei = false;
    band.classList.add('efx-verdeckt');
    const freigeben = () => { if (frei) return; frei = true; band.classList.remove('efx-verdeckt');
      for (const el of band.querySelectorAll(':scope > b, :scope > .b-logo')) { el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '' } };
    setTimeout(() => { if (band.dataset.efx === token) freigeben() }, ENDE + 200);   // Sicherung: Inhalt nie dauerhaft verdeckt
    starte((t, x) => {
      const dt = t - t0, meins = band.dataset.efx === token;
      if (dt > ENDE || !band.isConnected || !meins) { if (meins) freigeben(); return false }
      if (!G) { const g0 = geo(band); if (!g0.w || !g0.h) return true; G = g0; bild = grauBild(G) }   // Größe erst, wenn das Band steht
      if (!rs) rs = risse(ruh ? 6 : 9, G.w * 0.55);
      x.translate(G.cx, G.cy); x.rotate(NEIG);
      if (dt < BRUCH || (ruh && dt < 1100)) { // graues Band kommt, dann Einschlag mit Rissen
        const rein = easeOut(dt / REIN), weg = ruh && dt >= BRUCH ? 1 - klemme((dt - BRUCH) / 450, 0, 1) : 1;
        if (ruh && dt >= BRUCH) freigeben();
        x.save(); x.globalAlpha = rein * weg; x.scale(1, 0.85 + 0.15 * rein); x.drawImage(bild, -G.w / 2, -G.h / 2, G.w, G.h);
        if (dt >= RISS) { const k = (dt - RISS) / (BRUCH - RISS); x.beginPath(); x.rect(-G.w / 2, -G.h / 2, G.w, G.h); x.clip(); x.translate(ix, iy);
          if (!ruh) { const gl = x.createRadialGradient(0, 0, 0, 0, 0, 110); gl.addColorStop(0, `rgba(255,255,255,${0.8 * (1 - klemme(k, 0, 1))})`); gl.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gl; x.fillRect(-110, -110, 220, 220) }
          rissZeichnen(x, rs, easeOut(k), 1) }
        x.restore(); return true }
      if (ruh) { freigeben(); return false }
      if (!teile) { teile = scherben(G, ix, iy, rs); freigeben() }
      const s = (dt - BRUCH) / 1000, alpha = 1 - klemme((dt - 1080) / 360, 0, 1);
      for (const p of teile) { const px = p.vx * s, py = p.vy * s + 1600 * s * s, rr = p.vr * s;
        x.save(); x.globalAlpha = alpha; x.translate(px + p.cx, py + p.cy); x.rotate(rr); x.translate(-p.cx, -p.cy);
        x.beginPath(); p.p.forEach((q, i) => i ? x.lineTo(q[0], q[1]) : x.moveTo(q[0], q[1])); x.closePath(); x.save(); x.clip(); x.drawImage(bild, -G.w / 2, -G.h / 2, G.w, G.h);
        const gl = x.createLinearGradient(p.cx - 60, p.cy - 60, p.cx + 60, p.cy + 60); gl.addColorStop(0, 'rgba(255,255,255,.28)'); gl.addColorStop(.5, 'rgba(255,255,255,0)'); gl.addColorStop(1, 'rgba(0,0,0,.18)'); x.fillStyle = gl; x.fill(); x.restore();
        x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 1; x.stroke(); x.restore() }
      return true;
    });
  }
  // Variante B: die große Restzahl zersplittert und fällt, das Band kommt normal
  function restSplitter() {
    const el = document.getElementById('rest'); if (!el || ruhig()) return;
    const r = el.getBoundingClientRect(); if (!r.width) return;
    const s = getComputedStyle(el), fs = parseFloat(s.fontSize) || 160, d = Math.min(2, devicePixelRatio || 1), w = r.width + 40, h = r.height + 20;
    const c = document.createElement('canvas'); c.width = Math.ceil(w * d); c.height = Math.ceil(h * d); const x = c.getContext('2d'); x.scale(d, d);
    x.fillStyle = s.color; x.font = `${s.fontStyle} ${s.fontWeight} ${fs}px ${s.fontFamily}`; x.textAlign = 'right'; x.textBaseline = 'middle'; x.translate(w - 20, h / 2); x.transform(1, 0, SKEW, 1, 0, 0); x.fillText(el.textContent, 0, fs * 0.04);
    const G = { w, h }, rs = risse(8, w), teile = scherben(G, zufall(-w / 6, w / 6), 0, rs), t0 = jetzt(), cx = r.left + r.width / 2 + 10, cy = r.top + r.height / 2;
    el.style.visibility = 'hidden'; setTimeout(() => { el.style.visibility = '' }, 650);
    starte((t, g2) => { const dt = (t - t0) / 1000; if (dt > 1.1) return false; g2.translate(cx, cy);
      for (const p of teile) { g2.save(); g2.globalAlpha = 1 - klemme((dt - .6) / .5, 0, 1); g2.translate(p.vx * dt * .6 + p.cx, p.vy * dt * .4 + 2200 * dt * dt + p.cy); g2.rotate(p.vr * dt); g2.translate(-p.cx, -p.cy);
        g2.beginPath(); p.p.forEach((q, i) => i ? g2.lineTo(q[0], q[1]) : g2.moveTo(q[0], q[1])); g2.closePath(); g2.clip(); g2.drawImage(c, -w / 2, -h / 2, w, h); g2.restore() }
      return true }, true);
  }
  // Variante C: Band bekommt Risse, wackelt, kleine Splitter platzen ab; Risse bleiben, solange das Band steht
  function bustRiss(band, token) {
    const ruh = ruhig(), t0 = jetzt(); let G = null, rs = null, ix = 0, iy = 0, chips = null;
    starte((t, x) => {
      const dt = t - t0; if (dt < 300) return true; if (!bandDa(band, token)) return false;
      if (!G) { G = geo(band); const b = band.querySelector(':scope > b'); ix = zufall(-60, 60); iy = b ? b.offsetTop + b.offsetHeight / 2 - G.h / 2 : 0; rs = risse(11, G.w * 0.55); if (!ruh) wackel(band);
        chips = ruh ? [] : Array.from({ length: 26 }, () => { const w = zufall(0, Math.PI * 2), v = zufall(250, 700); return { x: ix, y: iy, vx: Math.cos(w) * v, vy: Math.sin(w) * v - 200, r: zufall(0, 6), vr: zufall(-12, 12), s: zufall(4, 11), f: Math.random() < .5 ? '#ffffff' : '#d9d9d9' } }) }
      x.translate(G.cx, G.cy); x.rotate(NEIG);
      x.save(); x.beginPath(); x.rect(-G.w / 2, -G.h / 2, G.w, G.h); x.clip(); x.translate(ix, iy); rissZeichnen(x, rs, easeOut((dt - 300) / 260), 1); x.restore();
      const s = (dt - 300) / 1000; if (s < 1.2) for (const c of chips) { x.save(); x.globalAlpha = 1 - klemme(s / 1.1, 0, 1); x.translate(c.x + c.vx * s, c.y + c.vy * s + 1500 * s * s); x.rotate(c.r + c.vr * s);
        x.beginPath(); x.moveTo(-c.s, -c.s * .4); x.lineTo(c.s * .8, -c.s * .6); x.lineTo(c.s * .3, c.s * .7); x.closePath(); x.fillStyle = c.f; x.fill(); x.strokeStyle = 'rgba(0,0,0,.4)'; x.lineWidth = .8; x.stroke(); x.restore() }
      return true;
    });
  }

  // ---------- 180 ----------
  function konfetti(n, quellen, dauer) {
    const ruh = ruhig(); if (ruh) return; const t0 = jetzt(), farben = [ROT, GRUEN, WEISS, ROT, WEISS];
    const st = []; for (const qq of quellen) for (let i = 0; i < n; i++) { const w = qq.w + zufall(-qq.s, qq.s), v = zufall(qq.v * .5, qq.v);
      st.push({ x: qq.x, y: qq.y, vx: Math.cos(w) * v, vy: Math.sin(w) * v, r: zufall(0, 6), vr: zufall(-14, 14), fl: zufall(0, 6), vf: zufall(8, 18), b: zufall(7, 13), h: zufall(4, 7), f: farben[i % farben.length] }) }
    starte((t, x) => { const dt = (t - t0) / 1000; if (dt > dauer) return false;
      for (const p of st) { const zug = Math.exp(-1.6 * dt), px = p.x + p.vx * (1 - zug) / 1.6, py = p.y + p.vy * (1 - zug) / 1.6 + 520 * dt * dt;
        x.save(); x.globalAlpha = 1 - klemme((dt - dauer + .45) / .45, 0, 1); x.translate(px, py); x.rotate(p.r + p.vr * dt); x.scale(1, Math.cos(p.fl + p.vf * dt)); x.fillStyle = p.f; x.fillRect(-p.b / 2, -p.h / 2, p.b, p.h); x.restore() }
      return true });
  }
  function pfeilZeichnen(x, laenge) { // Spitze bei 0,0, Pfeil zeigt nach links unten (Flugrichtung), Länge in px
    const L = laenge; x.lineCap = 'round';
    x.strokeStyle = '#cfcfcf'; x.lineWidth = L * .025; x.beginPath(); x.moveTo(0, 0); x.lineTo(L * .2, 0); x.stroke(); // Spitze
    x.fillStyle = '#2b2b2b'; x.fillRect(L * .2, -L * .045, L * .32, L * .09); // Barrel
    x.fillStyle = '#5a5a5a'; for (let i = 0; i < 5; i++) x.fillRect(L * (.24 + i * .055), -L * .045, L * .018, L * .09); // Grip
    x.strokeStyle = '#111'; x.lineWidth = L * .03; x.beginPath(); x.moveTo(L * .52, 0); x.lineTo(L * .78, 0); x.stroke(); // Schaft
    x.fillStyle = GRUEN; x.beginPath(); x.moveTo(L * .7, 0); x.lineTo(L, -L * .16); x.lineTo(L, 0); x.closePath(); x.fill(); // Flight oben
    x.fillStyle = WEISS; x.beginPath(); x.moveTo(L * .7, 0); x.lineTo(L, L * .16); x.lineTo(L, 0); x.closePath(); x.fill(); // Flight unten
    x.strokeStyle = ROT; x.lineWidth = 2; x.beginPath(); x.moveTo(L * .72, 0); x.lineTo(L, 0); x.stroke();
  }
  function ziffernPunkte(band) { // Mitte jeder Ziffer der Zahl im Band (Bildschirm)
    const b = band.querySelector(':scope > b'), tn = b && document.createTreeWalker(b, NodeFilter.SHOW_TEXT).nextNode(); if (!tn) return [];
    const pk = []; for (let i = 0; i < tn.length; i++) { if (!/\d/.test(tn.data[i])) continue; const r = document.createRange(); r.setStart(tn, i); r.setEnd(tn, i + 1); const q = r.getBoundingClientRect(); pk.push({ x: q.left + q.width * .55, y: q.top + q.height * .22 }) }
    return pk;
  }
  // Variante A: drei Pfeile schlagen nacheinander in die Ziffern ein, dann Blitz und Konfetti; Pfeile stecken, solange das Band steht
  function maxiPfeile(band, token) {
    const ruh = ruhig(), t0 = jetzt(), START = 330, ABST = 150, FLUG = 120; let ziele = null, L = 0, knall = false; const getroffen = [false, false, false];
    starte((t, x) => {
      const dt = t - t0; if (dt < START) return true; if (!bandDa(band, token)) return false;
      if (!ziele) { ziele = ziffernPunkte(band).slice(0, 3); L = Math.max(80, Math.min(150, band.offsetHeight * .5)); if (ziele.length < 3) return false }
      // Pfeile laufen hinter dem Logo durch (Logo bleibt frei)
      const lg = band.querySelector('.b-logo'); if (lg) { const r = lg.getBoundingClientRect(); if (r.width) { x.beginPath(); x.rect(0, 0, innerWidth, innerHeight); x.arc(r.left + r.width / 2, r.top + r.height / 2, r.width / 2, 0, Math.PI * 2, true); x.clip('evenodd') } }
      ziele.forEach((z, i) => {
        const ta = START + i * ABST, a = ruh ? 1 : klemme((dt - ta) / FLUG, 0, 1); if (dt < ta && !ruh) return;
        if (a >= 1 && !getroffen[i]) { getroffen[i] = true; if (!ruh) stoss(band) }
        const w = -0.72 + (i - 1) * 0.2, ab = (1 - easeOut(a)) * 900, wack = a >= 1 && !ruh ? Math.sin((dt - ta - FLUG) / 26) * Math.exp(-(dt - ta - FLUG) / 140) * .06 : 0;
        x.save(); x.translate(z.x + Math.cos(w) * ab, z.y + Math.sin(w) * ab); x.rotate(w + wack); pfeilZeichnen(x, L); x.restore();
        if (a >= 1 && !ruh && dt - ta - FLUG < 180) { const r = (dt - ta - FLUG) / 180; x.save(); x.strokeStyle = `rgba(255,255,255,${1 - r})`; x.lineWidth = 3; x.beginPath(); x.arc(z.x, z.y, 10 + r * 60, 0, Math.PI * 2); x.stroke(); x.restore() }
      });
      if (!knall && dt >= START + 2 * ABST + FLUG + 60) { knall = true; if (!ruh) { blitz(); konfetti(34, [{ x: innerWidth / 2, y: innerHeight / 2, w: -Math.PI / 2, s: Math.PI * .9, v: 1500 }], 1.9) } }
      return true;
    });
  }
  // Variante B: Ziffern schlagen einzeln ein, Lichtstrahlen drehen sich hinter dem Band, Glanz läuft durch
  function maxiStrahlen(band, token) {
    const ruh = ruhig(), b = band.querySelector(':scope > b span') || band.querySelector(':scope > b');
    if (b && !ruh) { const txt = b.textContent; b.innerHTML = [...txt].map((c, i) => `<i class="efx-z" style="font-style:normal;animation-delay:${.12 + i * .13}s">${c}</i>`).join('') }
    if (!ruh) { klasse(band, 'efx-glanz', 1300); setTimeout(blitz, 520) }
    const t0 = jetzt();
    starte((t, x) => { const dt = (t - t0) / 1000; if (!bandDa(band, token) || dt > 6) return false;
      const a = klemme(dt / .4, 0, 1) * (ruh ? .5 : 1), cx = innerWidth / 2, cy = innerHeight / 2, R = Math.hypot(innerWidth, innerHeight);
      x.save(); x.translate(cx, cy); x.rotate(ruh ? 0 : dt * .45);
      for (let i = 0; i < 16; i++) { x.rotate(Math.PI * 2 / 16); const gr = x.createLinearGradient(0, 0, R, 0); gr.addColorStop(0, `rgba(255,255,255,${.28 * a})`); gr.addColorStop(1, 'rgba(255,255,255,0)');
        x.fillStyle = gr; x.beginPath(); x.moveTo(0, 0); x.lineTo(R, -R * .07); x.lineTo(R, R * .07); x.closePath(); x.fill() }
      x.restore(); return true }, true);
  }
  // Variante C: Blitz, Konfetti aus beiden unteren Ecken und der Mitte, Zahl pulsiert
  function maxiKonfetti(band) {
    if (ruhig()) return; blitz(); puls(band.querySelector(':scope > b'));
    konfetti(30, [{ x: 0, y: innerHeight, w: -Math.PI / 3.2, s: .35, v: 2100 }, { x: innerWidth, y: innerHeight, w: -Math.PI + Math.PI / 3.2, s: .35, v: 2100 }, { x: innerWidth / 2, y: innerHeight / 2, w: -Math.PI / 2, s: Math.PI, v: 1300 }], 2.3);
  }

  let zaehler = 0;
  function band(art, el, titel) {
    if (!el) return; const token = String(++zaehler); el.dataset.efx = token; el.classList.remove('efx-weg');
    if (art === 'bust' && /bust/i.test(String(titel || ''))) {
      if (V.bust === 'b') restSplitter(); else if (V.bust === 'c') bustRiss(el, token); else bustGlas(el, token, false);
    } else if (art === 'maxi') {
      if (V.maxi === 'b') maxiStrahlen(el, token); else if (V.maxi === 'c') maxiKonfetti(el); else maxiPfeile(el, token);
    }
  }
  // Standbild nach ms (nur für Entwürfe und Tests): alles anhalten, Zeit vorspulen, ein Bild zeichnen
  function standbild(ms, schritt) {
    eingefroren = true; schritt = schritt || 40;
    for (let z = 0; z < ms; z += schritt) { const d = Math.min(schritt, ms - z);
      for (const e of Object.values(EBENEN)) { if (e.raf) cancelAnimationFrame(e.raf); e.raf = 0 }
      document.getAnimations().forEach(a => { try { a.pause(); a.currentTime = (a.currentTime || 0) + d } catch (x) {} });
      versatz += d; for (const e of Object.values(EBENEN)) if (e.tick && e.laeufer.size) e.tick(0) }
    document.getAnimations().forEach(a => { try { a.pause() } catch (x) {} });
  }
  window.EFX = { band, varianten: V, standbild, fehler, _ebenen: EBENEN };
})();
