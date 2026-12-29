// login.html and seite-login.js: result view after deleting the account (#deaktiviert) and the welcome-back flag on login.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { liesRoh } from './hilfe.mjs';

const html = liesRoh('login.html');
const js = liesRoh('assets/seite-login.js');

test('login.html: Ergebnisansicht ist ein div mit Datum, Hinweis und Knopf, anfangs versteckt', () => {
  assert.match(html, /<div id="dDeaktiviert" hidden>/);
  assert.match(html, /<div class="datum-gross"><b id="dDatum"><\/b><span>DANN IST ALLES GELÖSCHT<\/span><\/div>/);
  assert.match(html, /<button type="button" id="zuAnmelden">ZUR ANMELDUNG<\/button>/);
  assert.match(html, /Willst du es behalten\? Melde dich vorher einfach wieder an\. Dann bricht die Löschung ab\./);
  assert.doesNotMatch(html.slice(html.indexOf('id="dDeaktiviert"'), html.indexOf('rechtslinks" aria-label')), /<form|style=/);
});

test('seite-login.js: Ansicht deaktiviert ohne Fokusfeld, ohne gemerktes Datum Rückfall auf Anmelden', () => {
  assert.match(js, /deaktiviert:\['dDeaktiviert',Sprache\.t\('Konto \|deaktiviert\.'\),null\]/);
  assert.match(js, /if\(name==='deaktiviert'&&!loeschDatum\(\)\) name='anmelden'/);
  assert.match(js, /const f=a\[2\]\?\$\(a\[2\]\):null/);
  assert.match(js, /\$\('zuAnmelden'\)\.onclick=\(\)=>gehe\('anmelden'\)/);
});

test('Anmeldung in der Frist: Merker setzen und nach /profil, sonst wie bisher weiter', () => {
  const stelle = js.indexOf('if(r&&r.loeschung_abgebrochen)');
  assert.ok(stelle > 0);
  const zeile = js.slice(stelle, js.indexOf('weiter() }', stelle));
  assert.ok(zeile.includes("sessionStorage.setItem('tjkonto.willkommen','1')"));
  assert.ok(zeile.includes("sessionStorage.removeItem('tjkonto.loeschung')"));
  assert.ok(zeile.includes("location.replace('/profil'); return"));
  assert.match(js.slice(stelle - 260, stelle), /await Konto\.anmelden\(b,p,/);
});

test('loeschDatum: nur ein gültiges Datum zählt, sonst bleibt die Anmeldung (manipulierter Merker)', () => {
  const zeile = js.split('\n').find((z) => z.startsWith('function loeschDatum()'));
  for (const [wert, erwartet] of [['1767225600000', 1767225600000], ['1e20', 0], ['Infinity', 0], ['abc', 0], [null, 0], ['-5', 0]]) {
    const ctx = { sessionStorage: { getItem: () => wert } };
    vm.createContext(ctx);
    assert.equal(vm.runInContext(`${zeile}; loeschDatum()`, ctx), erwartet, String(wert));
  }
});
