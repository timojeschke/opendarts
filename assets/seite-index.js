// SPDX-License-Identifier: AGPL-3.0-or-later

// Profile link only with a server; name of the logged-in account
if(window.Konto&&Konto.aktiv){ document.getElementById('profilLink').hidden=false; Konto.ich().then(i=>{ if(i&&i.anzeigename) document.getElementById('profilName').textContent=String(i.anzeigename).toUpperCase(); if(!i&&Konto.ichFehler()!==null){ const h=document.getElementById('serverHinweis'); h.textContent=Sprache.t('Server nicht erreichbar. Bitte später nochmal.'); h.hidden=false } }) }
// Locally (start menu, file://) there is no web server: add the .html extension there
if(location.protocol==='file:') document.querySelectorAll('a[href]').forEach(a=>{ const h=a.getAttribute('href'); if(h==='./'||h===''||h==='/') a.setAttribute('href','index.html'); else { const m=h.match(/^\/?(?:(?:checkout|scoring|party)\/)?([\w-]+)(\?.*)?$/); if(m) a.setAttribute('href',m[1]+'.html'+(m[2]||'')) } });
document.querySelectorAll('a.spiel,a.kat').forEach(a=>{ const h=a.getAttribute('href'), q=location.search; if(q) a.setAttribute('href',h+(h.includes('?')?'&'+q.slice(1):q)) });
