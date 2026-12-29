// "Spieler hinzufügen": dialog LOCAL/ONLINE and fellow players with an account via QR (assets/spieler-neu.js, assets/vendor/qrcode.js).
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, htmlDateien, lies } from './hilfe.mjs';

const spielSeiten = () => htmlDateien().filter((n) => /\$\(["']sNeu["']\)\.onclick/.test(lies(n)));

test('Alle 15 Spielseiten mit „Spieler hinzufügen“ laden QR-Erzeuger und Dialog nach konto.js', () => {
  const seiten = spielSeiten();
  assert.equal(seiten.length, 15, 'erwartet: ' + seiten.join(', '));
  for (const n of seiten) {
    const q = lies(n);
    const k = q.indexOf('assets/konto.js'), qr = q.indexOf('assets/vendor/qrcode.js'), sn = q.indexOf('assets/spieler-neu.js');
    assert.ok(k >= 0 && qr > k && sn > qr, n + ': Reihenfolge konto.js, qrcode.js, spieler-neu.js');
    assert.equal((q.match(/<script[^>]*assets\/spieler-neu\.js/g) || []).length, 1, n + ' lädt spieler-neu.js einmal');
  }
});

test('Spielseiten: Klick auf „Spieler hinzufügen“ öffnet den Dialog, profilNeu(name) legt das Profil an, ohne Konto bleibt es wie vorher', () => {
  for (const n of spielSeiten()) {
    const q = lies(n);
    assert.equal(q.split('SpielerNeu.oeffnen(').length - 1, 1, n + ' öffnet den Dialog einmal');
    assert.match(q, /function profilNeu\(\w+\)\{/, n + ' hat profilNeu(name)');
    assert.match(q, /ohneKonto:\(\)=>profilNeu\(\)/, n + ': ohne Konto = altes Verhalten');
    assert.match(q, /mitKonto:\(n,k\)=>profilNeu\(Konto\.gastProfil\(n,k,D\.profile\.map\(p=>p\.name\)\)\)/, n + ': mit Konto übergibt Anzeige- und Kontoname an gastProfil');
    assert.match(q, /neuesProfil\(\w+\|\|["']Spieler ["']\+\(D\.profile\.length\+1\)\)/, n + ': Standardname bleibt „Spieler n“');
    assert.equal(/online:\(\)=>/.test(q), n === 'x01.html', n + ': Online-Zweig nur bei X01');
  }
});

test('QR-Erzeuger: unveränderte MIT-Fassung 1.4.4 mit Lizenztext, Build kopiert sie unverändert', () => {
  const quelle = readFileSync(join(REPO, 'assets/vendor/qrcode.js'));
  assert.equal(createHash('sha256').update(quelle).digest('hex'), '18ae399f81182bc9de916e9c77b195df20cc58d6f2d55a62b085a299f1bf1780');
  assert.match(lies('assets/vendor/LICENSE-qrcode-generator.txt'), /MIT License[\s\S]*Kazuhiko Arase/);
  assert.deepEqual(readFileSync(join(REPO, 'assets/vendor/qrcode.js')), Buffer.from(lies('assets/vendor/qrcode.js')), 'Fassung im geprüften Ordner ist gleich');
});

test('QR-Erzeuger: die Adresse mit Code ergibt eine lesbare Matrix', () => {
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(lies('assets/vendor/qrcode.js'), ctx);
  const qr = (ctx.window.qrcode || ctx.qrcode)(0, 'M');
  qr.addData('https://app.opendarts.eu/gast#c=123456789'); qr.make();
  const n = qr.getModuleCount();
  assert.ok(n >= 25 && n <= 41 && (n - 17) % 4 === 0, 'Modulzahl ' + n);
  assert.ok(qr.isDark(0, 0) && qr.isDark(0, n - 1) && qr.isDark(n - 1, 0), 'Suchmuster in drei Ecken');
});

function ladeDialog(Konto, extra = {}) {
  const ctx = { Konto, window: { Konto }, document: {}, Dialog: { oeffnen() {}, schliessen: (e, o) => { if (o && o.entfernen) e.remove(); } }, location: { origin: 'https://x.test', host: 'x.test' }, console, setTimeout, clearTimeout, setInterval, clearInterval, ...extra };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/spieler-neu.js'), ctx, { filename: 'assets/spieler-neu.js' });
  return ctx.window.SpielerNeu;
}

test('Ohne Server (Startmenü-Kopie, file://) läuft ohneKonto sofort, ohne Fenster', () => {
  const SpielerNeu = ladeDialog({ aktiv: false });
  let ohne = 0, mit = 0;
  SpielerNeu.oeffnen({ ohneKonto: () => { ohne++; }, mitKonto: () => { mit++; } });
  assert.deepEqual([ohne, mit], [1, 0]);
});

test('Ohne Angaben oder ohne Konto-Modul bricht oeffnen nicht ab', () => {
  assert.doesNotThrow(() => ladeDialog({ aktiv: false }).oeffnen());
  const ctx = { window: {}, document: {}, location: {}, console }; vm.createContext(ctx);
  vm.runInContext(lies('assets/spieler-neu.js'), ctx);
  let ohne = 0;
  ctx.window.SpielerNeu.oeffnen({ ohneKonto: () => { ohne++; } });
  assert.equal(ohne, 1);
});

test('spieler-neu.js: Fremdtext nur per textContent, kein innerHTML, kein Browser-Speicher, kein console.log', () => {
  const q = readFileSync(join(REPO, 'assets/spieler-neu.js'), 'utf8');
  assert.doesNotMatch(q, /innerHTML|insertAdjacentHTML|document\.write|localStorage|sessionStorage|console\./);
});

// ---------- Behaviour of the dialog: small DOM substitute, node:test mock.timers, account substitute with a script for status() ----------
class El {
  constructor(tag) { this.tag = tag; this.kinder = []; this.text = ''; this.attr = {}; this.klassen = new Set(); this.eltern = null; this.hidden = false; this.id = '' }
  set className(v) { this.klassen = new Set(String(v).split(/\s+/).filter(Boolean)) }
  get className() { return [...this.klassen].join(' ') }
  get classList() { const k = this.klassen; return { add: (x) => k.add(x), remove: (x) => k.delete(x), contains: (x) => k.has(x), toggle: (x, an = !k.has(x)) => { an ? k.add(x) : k.delete(x); return an } } }
  set textContent(v) { this.kinder.forEach((k) => { k.eltern = null }); this.kinder = []; this.text = String(v) }
  get textContent() { return this.text + this.kinder.map((k) => k.textContent).join('') }
  append(...x) { x.forEach((k) => { if (typeof k === 'string') this.text += k; else { k.eltern = this; this.kinder.push(k) } }) }
  appendChild(k) { this.append(k); return k }
  remove() { if (this.eltern) this.eltern.kinder = this.eltern.kinder.filter((k) => k !== this); this.eltern = null }
  setAttribute(n, v) { this.attr[n] = String(v) }
  focus() {} closest() { return null } querySelectorAll() { return [] } addEventListener() {}
  finde(f) { if (f(this)) return this; for (const k of this.kinder) { const r = k.finde(f); if (r) return r } return null }
}
function baueSeite() {
  const head = new El('head'), body = new El('body'), tasten = [];
  const document = { head, body, activeElement: null, createElement: (t) => new El(t), createElementNS: (_, t) => new El(t), contains: () => true,
    getElementById: (id) => head.finde((e) => e.id === id) || body.finde((e) => e.id === id),
    addEventListener: (t, f) => { if (t === 'keydown') tasten.push(f) }, removeEventListener: (t, f) => { const i = tasten.indexOf(f); if (i >= 0) tasten.splice(i, 1) } };
  const esc = () => tasten.slice().forEach((f) => f({ key: 'Escape', preventDefault() {}, stopPropagation() {} }));
  return { document, esc, body_overlays: () => body.kinder.filter((e) => e.id === 'snSchleier').length, offen: () => !!document.getElementById('snSchleier'), zeit: () => body.finde((e) => e.className.includes('sn-zeit')),
    klick: (text) => { const b = body.finde((e) => e.tag === 'button' && e.textContent.startsWith(text)); assert.ok(b, 'Knopf ' + text); b.onclick() } };
}
const fehler = (code, text) => Object.assign(new Error(text || 'HTTP ' + code), { code });
const fluss = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)) };   // setImmediate is not mocked
const PAULA = { gast: { name: 'paula', anzeigename: 'Paula Beispiel' }, gueltig_s: 0 }, LEER = { gast: null, gueltig_s: 100 };

// Opens the dialog up to the code view. statusFn(n) returns a reply or throws; n counts from 1.
async function codeAnsicht(t, statusFn, gueltig_s = 180) {
  mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'] }); t.after(() => mock.timers.reset());
  const seite = baueSeite(), aufrufe = { status: 0, mit: [] };
  const Konto = { aktiv: true, ich: async () => ({ konto: 'tom' }), loginLink: () => '/login',
    gast: { code: async () => ({ code: '123456789', gueltig_s }), status: async () => statusFn(++aufrufe.status) } };
  const SpielerNeu = ladeDialog(Konto, { document: seite.document, Date: { now: () => Date.now() } });
  SpielerNeu.oeffnen({ ohneKonto() {}, mitKonto: (...a) => aufrufe.mit.push(a) });
  seite.klick('MIT KONTO'); await fluss();
  assert.match(seite.zeit().textContent, /GÜLTIG NOCH/, 'Code-Ansicht steht');
  return { seite, aufrufe, schritt: async (ms) => { mock.timers.tick(ms); await fluss() } };
}

test('Dialog: Annahme beendet die Abfrage, schließt und ruft mitKonto mit Anzeige- und Kontoname', async (t) => {
  const { seite, aufrufe, schritt } = await codeAnsicht(t, (n) => (n < 2 ? LEER : PAULA));
  await schritt(2000); assert.equal(aufrufe.mit.length, 0, 'noch keiner da'); assert.ok(seite.offen());
  await schritt(2000);
  assert.deepEqual(aufrufe.mit, [['Paula Beispiel', 'paula']]);
  assert.equal(seite.offen(), false, 'Dialog zu');
  const n = aufrufe.status; await schritt(30000);
  assert.equal(aufrufe.status, n, 'keine Abfrage mehr nach der Annahme'); assert.equal(aufrufe.mit.length, 1);
});

test('Dialog: Code läuft ab, dann CODE ABGELAUFEN und keine Abfrage mehr', async (t) => {
  const { seite, aufrufe, schritt } = await codeAnsicht(t, () => LEER);
  for (let i = 0; i < 180; i++) await schritt(1000);
  assert.equal(seite.zeit().textContent, 'CODE ABGELAUFEN'); assert.ok(seite.zeit().classList.contains('knapp'));
  const n = aufrufe.status; await schritt(60000);
  assert.equal(aufrufe.status, n, 'Abfrage steht'); assert.equal(aufrufe.mit.length, 0); assert.ok(seite.offen(), 'Fenster bleibt für NEUER CODE');
});

test('Dialog: 401 beim Abfragen bricht ab mit „Abgemeldet – bitte neu anmelden“', async (t) => {
  const { seite, aufrufe, schritt } = await codeAnsicht(t, (n) => { if (n >= 2) throw fehler(401, 'abgemeldet'); return LEER });
  await schritt(2000); await schritt(2000);
  assert.equal(seite.zeit().textContent, 'Abgemeldet – bitte neu anmelden');
  const n = aufrufe.status; await schritt(60000);
  assert.equal(aufrufe.status, n, 'Abfrage steht'); assert.equal(aufrufe.mit.length, 0);
});

test('Dialog: 429 macht weiter, aber seltener', async (t) => {
  const { aufrufe, schritt } = await codeAnsicht(t, (n) => { if (n === 1) throw fehler(429, 'Zu viele Anfragen'); return n === 2 ? PAULA : LEER });
  await schritt(2000); assert.equal(aufrufe.status, 1);
  await schritt(4000); assert.equal(aufrufe.status, 1, 'nach 429 nach 4 s noch keine neue Abfrage');
  await schritt(4000); assert.equal(aufrufe.status, 2, 'später geht es weiter');
  assert.deepEqual(aufrufe.mit, [['Paula Beispiel', 'paula']]);
});

test('Dialog: Esc schließt und stoppt Abfrage und Zeitgeber', async (t) => {
  const { seite, aufrufe, schritt } = await codeAnsicht(t, () => LEER);
  await schritt(2000); const n = aufrufe.status; assert.ok(n >= 1);
  seite.esc(); assert.equal(seite.offen(), false);
  await schritt(60000);
  assert.equal(aufrufe.status, n, 'nach Esc keine Abfrage'); assert.equal(aufrufe.mit.length, 0);
});

test('Dialog: Die letzte Abfrage vor dem Ablauf fängt eine späte Annahme ab', async (t) => {
  // The code is valid for 179 s, the queries run on even seconds: the acceptance comes after the last regular query (178 s).
  let start = null;
  const { seite, aufrufe, schritt } = await codeAnsicht(t, () => (start !== null && Date.now() - start > 178500 ? PAULA : LEER), 179);
  start = Date.now();
  for (let i = 0; i < 178; i++) await schritt(1000);
  assert.equal(aufrufe.mit.length, 0, 'bis 178 s noch nichts');
  const vorher = aufrufe.status;
  await schritt(1000);
  assert.deepEqual(aufrufe.mit, [['Paula Beispiel', 'paula']], 'Annahme in letzter Abfrage übernommen, nicht abgelaufen');
  assert.equal(aufrufe.status, vorher + 1, 'genau eine zusätzliche Abfrage'); assert.equal(seite.offen(), false);
});

test('Dialog: Kontenliste nicht ladbar, der Mitspieler wird trotzdem angelegt und die Warnung steht sichtbar im Fenster', async (t) => {
  const { seite, aufrufe, schritt } = await codeAnsicht(t, () => ({ ...PAULA, kontenFehler: true }));
  await schritt(2000);
  assert.deepEqual(aufrufe.mit, [['Paula Beispiel', 'paula']]);
  assert.ok(seite.offen(), 'Fenster bleibt stehen'); assert.match(seite.document.body.textContent, /Kontenliste ließ sich nicht laden/);
  seite.klick('OK'); assert.equal(seite.offen(), false);
});

test('Konto.gastProfil: Anzeigename, bei Kollision „Name (konto)“ und Zähler, Zuordnung fest auf den Kontonamen', () => {
  const ls = {}, fenster = { addEventListener() {}, localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v) }, removeItem: (k) => { delete ls[k] } } };
  const ctx = { window: fenster, location: { protocol: 'file:', pathname: '/', search: '' }, localStorage: fenster.localStorage, document: { readyState: 'complete', addEventListener() {} }, crypto: {}, console, setTimeout: () => 0, clearTimeout() {}, fetch: async () => { throw new Error('offline') } };
  vm.createContext(ctx); vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  const K = fenster.Konto;
  assert.equal(K.gastProfil('Paula', 'paula', ['Tom']), 'Paula'); assert.equal(K.kontoFuer('Paula'), 'paula');
  assert.equal(K.gastProfil('Paula', 'paula2', ['Tom', 'paula']), 'Paula (paula2)'); assert.equal(K.kontoFuer('Paula (paula2)'), 'paula2', 'zweiter Gast gleichen Namens bekommt sein eigenes Konto');
  assert.equal(K.kontoFuer('Paula'), 'paula', 'erstes Profil bleibt beim ersten Konto');
  const lang = K.gastProfil('Ein sehr langer Anzeigename hier', 'x1', ['Ein sehr langer Anzeigenam']); assert.ok(lang.length <= 24 && lang !== 'Ein sehr langer Anzeigenam', lang);
  assert.equal(K.gastProfil('', 'l7', []), 'l7', 'ohne Anzeigename gilt der Kontoname');
  assert.equal(K.gastProfil('Gleich', 'a', ['gleich', 'Gleich (a)']), 'Gleich (2)', 'auch „Name (konto)“ belegt: Zähler');
});

test('Dialog: Wiederöffnen während der Schließ-Animation klappt (Sperre fällt beim Schließen, nicht beim Entfernen)', () => {
  const seite = baueSeite();
  const Konto = { aktiv: true, loginLink: () => '/login', ich: async () => ({ konto: 'tom' }) };
  const SpielerNeu = ladeDialog(Konto, { document: seite.document, Dialog: { oeffnen() {}, schliessen() {} } });   // the overlay stays in the DOM, as during the animation
  SpielerNeu.oeffnen({ ohneKonto() {} });
  assert.equal(seite.body_overlays(), 1);
  seite.esc();
  SpielerNeu.oeffnen({ ohneKonto() {} });
  assert.equal(seite.body_overlays(), 2, 'zweites Fenster trotz noch sichtbarem altem');
  SpielerNeu.oeffnen({ ohneKonto() {} });
  assert.equal(seite.body_overlays(), 2, 'offenes Fenster sperrt weiter');
});
