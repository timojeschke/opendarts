// Freundes-Einladung per QR-Code und Link: Das Token steht nur im Fragment, wird gleich entfernt und nie als HTML eingesetzt.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies, inlineSkripte, funktion, konstante } from './hilfe.mjs';

const TOKEN = 'A'.repeat(8) + 'b'.repeat(8) + '0123456789' + '-_-_-_';   // 32 Zeichen, nur Testwert
const profil = inlineSkripte(lies('profil.html')).map((s) => s.code).join('\n');
const block = (() => {
  const a = profil.indexOf('// ---------- Freund einladen (QR-Code und Link)'), b = profil.indexOf('// ---------- Gerät koppeln');
  assert.ok(a >= 0 && b > a, 'Abschnitt „Freund einladen“ nicht gefunden');
  return profil.slice(a, b);
})();

function lesen() {
  const code = `${konstante(profil, 'FREUND_TOKEN_RE')}\n${funktion(profil, 'freundTokenLesen')}\nreturn freundTokenLesen`;
  return new Function(code)();
}

test('Fragment: gültiges Token wird gelesen, mit und ohne #, auch neben anderen Teilen', () => {
  const lese = lesen();
  assert.equal(TOKEN.length, 32);
  assert.equal(lese(`#freund=${TOKEN}`), TOKEN);
  assert.equal(lese(`freund=${TOKEN}`), TOKEN);
  assert.equal(lese(`#x=1&freund=${TOKEN}&y=2`), TOKEN);
});

test('Fragment: falsche Länge, falsche Zeichen, fremde Namen und Nicht-Text ergeben kein Token', () => {
  const lese = lesen();
  assert.equal(lese(`#freund=${TOKEN.slice(1)}`), '', '31 Zeichen');
  assert.equal(lese(`#freund=${TOKEN}x`), '', '33 Zeichen');
  assert.equal(lese(`#freund=${'ä'.repeat(32)}`), '', 'Umlaute');
  assert.equal(lese(`#freund=${'a'.repeat(31)}%`), '', 'Prozentzeichen');
  assert.equal(lese(`#xfreund=${TOKEN}`), '', 'fremder Name');
  assert.equal(lese(`#c=123456789`), '', 'Gast-Code');
  assert.equal(lese(''), '');
  assert.equal(lese(null), '');
  assert.equal(lese(undefined), '');
});

test('Adresse: freundHashWeg ersetzt den Eintrag ohne Fragment und behält Pfad und Query', () => {
  const aufrufe = [];
  const history = { replaceState: (...a) => aufrufe.push(a) };
  const location = { pathname: '/profil', search: '?konto=timo', hash: `#freund=${TOKEN}` };
  new Function('history', 'location', `${funktion(profil, 'freundHashWeg')}\nfreundHashWeg()`)(history, location);
  assert.equal(aufrufe.length, 1);
  assert.deepEqual(aufrufe[0], [null, '', '/profil?konto=timo']);
  assert.ok(!aufrufe[0].join(' ').includes(TOKEN), 'Token darf nicht in der neuen Adresse stehen');
});

test('Start: Token wird vor dem ersten Netzaufruf gelesen und aus der Adresse entfernt', () => {
  const start = profil.slice(profil.indexOf('// ---------- Start ----------'));
  const lesenPos = start.indexOf('freundTokenLesen(location.hash)'), wegPos = start.indexOf('freundHashWeg()'), ichPos = start.indexOf('Konto.ich(');
  assert.ok(lesenPos >= 0 && wegPos > lesenPos && ichPos > wegPos, 'Reihenfolge: lesen, Adresse säubern, dann Konto.ich');
});

test('Abgemeldet: Weiterleitung zur Anmeldung trägt das Token nur im Fragment', () => {
  const start = profil.slice(profil.indexOf('// ---------- Start ----------'));
  assert.match(start, /location\.replace\(Konto\.loginLink\(\)\+\(freundToken\?'#freund='\+freundToken:''\)\)/);
  const login = lies('login.html');
  assert.match(login, /freund=\(\[A-Za-z0-9_-\]\{32\}\)/, 'login.html liest das Token');
  assert.match(login, /ziel\+'#freund='\+freundToken/, 'login.html hängt es nur ans Ziel /profil an');
  assert.match(login, /\^\\\/profil/, 'nur für /profil');
});

test('Kein innerHTML im Abschnitt, keine Namen oder Tokens in HTML-Text, keine Konsole', () => {
  assert.doesNotMatch(block, /innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
  assert.doesNotMatch(block, /console\./);
  assert.match(block, /\.textContent=/);
  // Anzeigename des Einladenden kommt nur über textContent in die Seite
  assert.match(block, /b\.textContent=name/);
  assert.match(block, /p\.append\(text\[0\],b\);/);
  assert.match(block, /p\.append\(' \(@'\+konto\+'\)'\)/, 'Kontoname nur als Text angehängt');
  assert.match(block, /p\.append\(text\[1\]\)/);
});

test('Farben: der Abschnitt nutzt nur die freigegebenen Farben', () => {
  const css = lies('profil.html').match(/\.fqr\{[\s\S]*?\.knoepfe\.reihe button:nth-child\(n\+2\)\{[^}]*\}/);
  assert.ok(css, 'CSS der Einladung nicht gefunden');
  const erlaubt = new Set(['#fff', '#f3f2ee', '#0c0d0f', '#e3242b', '#0f7a3e']);
  for (const f of css[0].match(/#[0-9a-fA-F]{3,6}\b/g) || []) assert.ok(erlaubt.has(f.toLowerCase()), `Farbe ${f} nicht freigegeben`);
});

test('Dialoge: Annehmen nur per Klick, ABLEHNEN schließt ohne Aufruf, Knopf ANNEHMEN startet mit disabled', () => {
  const html = lies('profil.html');
  assert.match(html, /id="faJa" disabled>ANNEHMEN</);
  assert.match(html, /<button type="button" data-zu id="faNein">ABLEHNEN</);
  assert.match(html, /id="feTeilen" hidden>TEILEN</, 'TEILEN ist ohne navigator.share verborgen');
  assert.match(block, /\$\('feTeilen'\)\.hidden=typeof navigator\.share!=='function'/);
  // Vorschau und Annehmen sind getrennt; Annehmen hängt nur am Klick auf faJa
  assert.match(block, /\$\('faJa'\)\.onclick=async\(\)=>/);
  assert.equal((block.match(/einladungAnnehmen\(/g) || []).length, 1);
});

test('Konto.freunde: Token geht im Body, nie in Pfad oder Query', async () => {
  const aufrufe = [];
  const fenster = { addEventListener() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} } };
  const ctx = {
    window: fenster, location: { protocol: 'https:', pathname: '/', search: '' }, localStorage: fenster.localStorage,
    document: { readyState: 'complete', addEventListener() {} }, crypto: {}, console, setTimeout: () => 0, clearTimeout() {},
    fetch: async (url, init) => {
      aufrufe.push({ url: String(url), methode: init.method, body: init.body });
      return { ok: true, status: 200, type: 'basic', headers: { get: () => 'application/json' }, json: async () => ({ ok: true }) };
    },
  };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  const { freunde } = fenster.Konto;
  await new Promise((fertig) => setImmediate(fertig));   // Aufrufe beim Laden von konto.js abwarten, sie zählen hier nicht
  aufrufe.length = 0;
  await freunde.einladung();
  await freunde.einladungVorschau(TOKEN);
  await freunde.einladungAnnehmen(TOKEN);
  await freunde.einladungenZurueckziehen();
  assert.equal(aufrufe.length, 4);
  assert.deepEqual(aufrufe.map((a) => a.methode), ['POST', 'POST', 'POST', 'DELETE']);
  assert.deepEqual(aufrufe.map((a) => new URL(a.url, 'https://x').pathname.replace(/^.*?(freund-einladung)/, '$1')),
    ['freund-einladung', 'freund-einladung/vorschau', 'freund-einladung/annehmen', 'freund-einladung']);
  for (const a of aufrufe) { assert.ok(!a.url.includes(TOKEN), 'Token in der URL'); assert.ok(!a.url.includes('?'), 'Query in der URL'); }
  assert.deepEqual(JSON.parse(aufrufe[1].body), { token: TOKEN });
  assert.deepEqual(JSON.parse(aufrufe[2].body), { token: TOKEN });
  assert.ok(!aufrufe[0].body.includes(TOKEN));
});

test('Einladungsdialog: Inhaber-Token-Hinweis und Knopf zum Zurückziehen, Rückmeldung nur per textContent', () => {
  const html = lies('profil.html');
  assert.match(html, /JEDER MIT DIESEM LINK WIRD DEIN FREUND · 24 STUNDEN GÜLTIG, EINMAL NUTZBAR/);
  assert.match(html, /<button type="button" id="feZurueck">OFFENE EINLADUNGEN ZURÜCKZIEHEN<\/button>/);
  assert.match(block, /\$\('feZurueck'\)\.onclick=async\(\)=>/);
  assert.equal((block.match(/einladungenZurueckziehen\(/g) || []).length, 1);
  assert.match(lies('assets/konto.js'), /einladungenZurueckziehen: \(\) => anfrage\('DELETE', 'freund-einladung'/);
});

test('Annahme-Dialog: zeigt neben dem Anzeigenamen den Kontonamen (@konto)', () => {
  assert.match(block, /k=String\(v\.konto\|\|''\)\.toUpperCase\(\)/);
  assert.match(block, /faZeigen\(Sprache\.t\('FREUNDSCHAFT MIT \{name\} ANNEHMEN\?',\{name:NAME_PLATZ\}\)\.split\(NAME_PLATZ\),n,Sprache\.t\('ANNEHMEN'\),Sprache\.t\('ABLEHNEN'\),k\)/);
});
