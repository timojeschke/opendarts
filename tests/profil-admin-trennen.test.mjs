// Admin und Privates getrennt: profil.html zeigt nur das eigene Profil, Admins sehen fremde Statistik nur in der Admin-Ansicht
// (profil.html?konto=<name>, lesend), Spieler am PC ordnen nur eigenes Konto und Gäste dieses Geräts zu, verwaltung.html hat je Konto einen Knopf STATISTIK.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, funktion, konstante, lies } from './hilfe.mjs';

const seite = lies('profil.html');
const verw = lies('verwaltung.html');
const skript = inlineSkripte(seite).find((s) => s.code.includes('function adminZiel')).code;
const code = `${konstante(skript, 'KONTO_NAME')}\n${funktion(skript, 'adminZiel')}\n${funktion(skript, 'zuordKonten')}\n({adminZiel,zuordKonten})`;
const { adminZiel, zuordKonten } = vm.runInContext(code, vm.createContext({ URLSearchParams }), { filename: 'profil.html' });

const tom = { konto: 'tom', anzeigename: 'Tom', admin: true };
const lena = { konto: 'lenamuster', anzeigename: 'Lena', admin: false };
const ALLE = [{ name: 'tom', anzeigename: 'Tom' }, { name: 'lenamuster', anzeigename: 'Lena Muster' }, { name: 'gast', anzeigename: 'Gast' }];
const JETZT = 1_000_000;

test('Punkt 1: profil.html hat kein Dropdown „Profil von“ mehr', () => {
  assert.doesNotMatch(seite, /id="wahlKonto"|id="sKonto"|PROFIL VON/);
  assert.doesNotMatch(seite, /\$\('sKonto'\)|\$\('wahlKonto'\)/);
});

test('Punkt 3: ?konto= gilt nur für Admins, Nicht-Admins und ungültige Namen bekommen das eigene Profil', () => {
  assert.equal(adminZiel('?konto=lenamuster', tom), 'lenamuster');
  assert.equal(adminZiel('?konto=lenamuster', lena), '', 'Nicht-Admin');
  assert.equal(adminZiel('?konto=tom', lena), '', 'Nicht-Admin, auch nicht das eigene');
  assert.equal(adminZiel('', tom), '');
  assert.equal(adminZiel('?konto=', tom), '');
  assert.equal(adminZiel('?konto=A%20B', tom), '', 'ungültiger Name');
  assert.equal(adminZiel('?konto=../x', tom), '');
  assert.equal(adminZiel('?konto=_lena', tom), '', 'Server lehnt führendes Sonderzeichen ab');
  assert.equal(adminZiel('?konto=tom', tom), '', 'eigenes Konto ist das normale Profil');
  assert.equal(adminZiel('?konto=lenamuster', null), '');
});

test('Punkt 3: Admin-Ansicht blendet alles Eigene aus und hat Kopfband und Rückweg', () => {
  assert.match(seite, /id="adminBand"/);
  assert.match(seite, /id="zVerw" href="\/verwaltung"[\s\S]*?ZURÜCK ZUR VERWALTUNG<\/a>/);
  for (const id of ['bKoppeln', 'bPw', 'bAb', 'lVerw', 'abFreunde', 'abGast', 'abZuord', 'abSprache', 'abStimme', 'abTd', 'abGeraete'])
    assert.match(seite, new RegExp(`\\.admin-ansicht #${id}[,{]`), `${id} bleibt sichtbar`);
  assert.match(seite, /\.admin-ansicht \.pk-knoepfe/);
  assert.match(seite, /Sprache\.t\('ADMIN-ANSICHT'\)\+' · '\+String\(k\?k\.anzeigename:konto\)\.toUpperCase\(\)/);
  assert.match(seite, /konto=adminZiel\(location\.search,ICH\);\s*if\(konto\)\{[^}]*return \}/, 'Admin-Ansicht lädt keine Geräte, Freunde, Freigaben');
  const zweig = seite.match(/if\(konto\)\{ adminAnsichtAn\(\);[^\n]*/)[0];
  assert.doesNotMatch(zweig, /geraeteLaden|frLaden|gastLaden|tdLaden|zuordZeigen/);
});

test('Punkt 2: Admin ordnet nur eigenes Konto und Gäste dieses Geräts zu, nie fremde Konten', () => {
  assert.deepEqual(Array.from(zuordKonten(ALLE, tom, {}, JETZT).map((k) => k.name)), ['tom']);
  assert.deepEqual(Array.from(zuordKonten(ALLE, tom, { gast: JETZT + 5 }, JETZT).map((k) => k.name)), ['tom', 'gast']);
  assert.deepEqual(Array.from(zuordKonten(ALLE, tom, { gast: JETZT - 1 }, JETZT).map((k) => k.name)), ['tom'], 'abgelaufener Gast');
  assert.deepEqual(Array.from(zuordKonten(ALLE, tom, null, JETZT).map((k) => k.name)), ['tom']);
  assert.deepEqual(Array.from(zuordKonten([], tom, {}, JETZT).map((k) => k.name)), ['tom'], 'Liste nicht ladbar: eigenes Konto bleibt');
});

test('Punkt 2: Nicht-Admins behalten die Liste des Servers (eigenes Konto plus Gäste)', () => {
  const liste = [{ name: 'lenamuster', anzeigename: 'Lena' }, { name: 'gast', anzeigename: 'Gast' }];
  assert.deepEqual(JSON.parse(JSON.stringify(zuordKonten(liste, lena, {}, JETZT))), liste);
});

test('Punkt 2: das Dropdown „Spieler zuordnen“ füllt sich aus zuordKonten, Zuordnungen bleiben im Browser', () => {
  assert.match(seite, /\$\('zKonto'\)\.innerHTML=zuordKonten\(KONTEN,ICH,gaesteLesen\(\),Date\.now\(\)\)\.map\(/);
  assert.match(seite, /const x=KONTEN\.find\(y=>y\.name===k\)/, 'bestehende Zuordnungen zeigen weiter den Anzeigenamen');
});

test('Punkt 3: verwaltung.html hat je Konto einen Knopf STATISTIK, der die Admin-Ansicht öffnet', () => {
  assert.match(verw, /<button class="knopf klein" data-a="statistik">\$\{esc\(Sprache\.t\('STATISTIK'\)\)\}<\/button>/);
  assert.match(verw, /a==='statistik'\)\{ location\.href='\/profil\?konto='\+encodeURIComponent\(name\); return \}/);
  assert.ok(verw.indexOf("a==='statistik'") < verw.indexOf('b.disabled=true;'), 'Statistik ist reine Navigation');
});
