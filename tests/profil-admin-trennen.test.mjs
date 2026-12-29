// Admin and private separated: profil.html shows only the own profile (/verwaltung shows totals only, no profile of anybody),
// players on the PC assign only their own account and guests of this device.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, funktion, lies } from './hilfe.mjs';

const seite = lies('profil.html');
const skripte = inlineSkripte(seite).map((s) => s.code).join('\n');
const zuordKonten = vm.runInContext(`${funktion(skripte, 'zuordKonten')}\nzuordKonten`, vm.createContext({}), { filename: 'profil.html' });

const tom = { konto: 'tom', anzeigename: 'Tom', admin: true };
const lena = { konto: 'lenamuster', anzeigename: 'Lena', admin: false };
const ALLE = [{ name: 'tom', anzeigename: 'Tom' }, { name: 'lenamuster', anzeigename: 'Lena Muster' }, { name: 'gast', anzeigename: 'Gast' }];
const JETZT = 1_000_000;

test('profil.html hat kein Dropdown „Profil von“ mehr', () => {
  assert.doesNotMatch(seite, /id="wahlKonto"|id="sKonto"|PROFIL VON/);
  assert.doesNotMatch(seite, /\$\('sKonto'\)|\$\('wahlKonto'\)/);
});

test('es gibt keine Ansicht fremder Profile mehr, kein Parameter konto erreicht die API', () => {
  assert.doesNotMatch(seite, /adminBand|adminZiel|adminAnsicht|admin-ansicht|id="zVerw"/);
  assert.doesNotMatch(skripte, /URLSearchParams\(\s*location\.search|location\.search\.(get|match|slice|split)/, 'the address cannot choose an account');
  assert.doesNotMatch(skripte, /[?&]konto=|\.set\('konto'|\.append\('konto'|\bkonto:\s*konto\b|\bq\.konto\b/, 'no request carries a konto parameter');
});

test('Admins kommen über eine Einstellungszeile zur Verwaltung, alle anderen sehen sie nicht', () => {
  assert.match(seite, /<a class="zeile" id="rowVerwaltung" href="\/verwaltung" hidden>/);
  assert.match(skripte, /\$\('rowVerwaltung'\)\.hidden=!ICH\.admin/);
});

test('Admin ordnet nur eigenes Konto und Gäste dieses Geräts zu, nie fremde Konten', () => {
  assert.deepEqual(Array.from(zuordKonten(ALLE, tom, {}, JETZT).map((k) => k.name)), ['tom']);
  assert.deepEqual(Array.from(zuordKonten(ALLE, tom, { gast: JETZT + 5 }, JETZT).map((k) => k.name)), ['tom', 'gast']);
  assert.deepEqual(Array.from(zuordKonten(ALLE, tom, { gast: JETZT - 1 }, JETZT).map((k) => k.name)), ['tom'], 'abgelaufener Gast');
  assert.deepEqual(Array.from(zuordKonten(ALLE, tom, null, JETZT).map((k) => k.name)), ['tom']);
  assert.deepEqual(Array.from(zuordKonten([], tom, {}, JETZT).map((k) => k.name)), ['tom'], 'Liste nicht ladbar: eigenes Konto bleibt');
});

test('Nicht-Admins behalten die Liste des Servers (eigenes Konto plus Gäste)', () => {
  const liste = [{ name: 'lenamuster', anzeigename: 'Lena' }, { name: 'gast', anzeigename: 'Gast' }];
  assert.deepEqual(JSON.parse(JSON.stringify(zuordKonten(liste, lena, {}, JETZT))), liste);
});

test('das Dropdown „Spieler zuordnen“ füllt sich aus zuordKonten, Zuordnungen bleiben im Browser', () => {
  assert.match(skripte, /wahl=\$\('zKonto'\)/);
  assert.match(skripte, /zuordKonten\(KONTEN,ICH,gaesteLesen\(\),Date\.now\(\)\)\.forEach\(k=>\{ const o=ael\('option'/);
  assert.match(seite, /const x=KONTEN\.find\(y=>y\.name===k\)/, 'bestehende Zuordnungen zeigen weiter den Anzeigenamen');
});
