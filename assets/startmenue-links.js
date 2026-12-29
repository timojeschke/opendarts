// SPDX-License-Identifier: AGPL-3.0-or-later

// Locally (start menu, file://) there is no web server: add the .html extension there
if(location.protocol==='file:') document.querySelectorAll('a[href]').forEach(a=>{ const h=a.getAttribute('href'); if(h==='./'||h===''||h==='/') a.setAttribute('href','index.html'); else { const m=h.match(/^\/?(?:(?:checkout|scoring|party)\/)?([\w-]+)(\?.*)?$/); if(m) a.setAttribute('href',m[1]+'.html'+(m[2]||'')) } });
document.querySelectorAll('a.spiel,a.kat').forEach(a=>{ const h=a.getAttribute('href'), q=location.search; if(q) a.setAttribute('href',h+(h.includes('?')?'&'+q.slice(1):q)) });
