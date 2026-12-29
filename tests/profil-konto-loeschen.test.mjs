// Profile: deleting the own account with 7 days grace (danger zone, dialog, welcome-back banner) against the real page script.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, lies } from './hilfe.mjs';
import { SpracheDe as Sprache } from './sprache-de.mjs';

const seite = lies('profil.html');
const skripte = inlineSkripte(seite).map((s) => s.code);
const skript = skripte.find((c) => c.includes('function loOeffnen'));
const basis = skripte.find((c) => c.includes('function zu(id)'));

class El {
  constructor() { this.text = ''; this.value = ''; this.attr = {}; this.hidden = false; this.disabled = false; this.klassen = new Set(); this.fokus = 0; }
  set textContent(v) { this.text = String(v); }
  get textContent() { return this.text; }
  setAttribute(n, v) { this.attr[n] = String(v); }
  removeAttribute(n) { delete this.attr[n]; }
  focus() { this.fokus++; }
  reset() { this.value = ''; }
  get classList() { return { add: (k) => this.klassen.add(k), remove: (k) => this.klassen.delete(k), contains: (k) => this.klassen.has(k) }; }
}
const IDS = ['loName', 'loPw', 'loOk', 'loKonto', 'loHeute', 'loAm', 'mLoName', 'mLoPw', 'mLoNetz', 'mLoNetzT', 'mLoNetzX', 'fLoeschen', 'bLoeschen', 'willkommen', 'willkommenOk', 'dlgLoeschen'];
const fluss = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };
const Fehler = (code, message, retryAfter = null) => Object.assign(new Error(message || 'HTTP ' + code), { code, retryAfter });

function baue({ loeschen, konto = 'anna', flagge = null } = {}) {
  const el = Object.fromEntries(IDS.map((i) => [i, new El()]));
  const ablage = new Map(flagge ? [['tjkonto.willkommen', flagge]] : []);
  const aufrufe = [], dialoge = [], ziele = [];
  const ctx = {
    EL: el, aufrufe, dialoge, ziele, Number, String, Date, Sprache, ICH: { konto },
    Konto: { kontoLoeschen: async (n, p) => { aufrufe.push([n, p]); return loeschen(n, p); }, loginLink: () => '/login?rd=%2Fprofil' },
    sessionStorage: { getItem: (k) => (ablage.has(k) ? ablage.get(k) : null), setItem: (k, v) => ablage.set(k, String(v)), removeItem: (k) => ablage.delete(k) },
    location: { replace: (u) => ziele.push(u) },
  };
  vm.createContext(ctx);
  const block = skript.slice(skript.indexOf('const LOESCH_FRIST_MS'), skript.indexOf('// ---------- Language'));
  const zu = basis.slice(basis.indexOf('function zu(id)'), basis.indexOf("document.querySelectorAll('.schleier')"));
  const code = `const $=id=>EL[id];
const offen=id=>{ dialoge.push('auf:'+id); EL[id].classList.add('an') };
let faToken=''; const feLeeren=()=>{}, document={ getElementById: id=>EL[id] };
${zu}
${block}
({ICH:()=>ICH,willkommenZeigen,loNameOk,zu})`;
  return { el, aufrufe, dialoge, ziele, ablage, ...vm.runInContext(code, ctx, { filename: 'seite-profil-einstellungen.js' }) };
}
const tippe = (el, name, pw) => { el.loName.value = name; el.loName.oninput(); el.loPw.value = pw; el.loPw.oninput(); };

test('profil.html: Konto löschen am Ende der Einstellungen, Dialog mit Zeitleiste, Namensfeld und gesperrtem Knopf', () => {
  assert.ok(seite.indexOf('id="rowGeraete"') < seite.indexOf('id="abGefahr"'), 'Gefahrenzone nach den Geräten');
  assert.match(seite, /<section class="gruppe gefahr-zone" id="abGefahr" hidden><h2>KONTO LÖSCHEN<\/h2>/);
  assert.match(seite, /<button type="button" class="zeile" id="bLoeschen">[\s\S]*?<b>Konto löschen<\/b><small>Alle Daten werden entfernt\. Du musst das bestätigen\.<\/small>/);
  assert.match(seite, /id="loOk" disabled>KONTO LÖSCHEN/, 'Knopf anfangs gesperrt');
  assert.match(seite, /<label for="loName">TIPPE DEINEN BENUTZERNAMEN: <b id="loKonto" data-t-aus><\/b><\/label>/);
  assert.match(seite, /id="loName"[^>]*autocomplete="off"/);
  assert.match(seite, /id="loPw" type="password" autocomplete="current-password"/);
  for (const t of ['id="loHeute"', '7 TAGE LANG', 'id="loAm"', 'Dein Konto wird gesperrt und du wirst abgemeldet.', 'Eine Anmeldung bricht die Löschung ab.', 'Alle Daten sind endgültig gelöscht: Spiele, Statistik, Freunde und Trainingsaufnahmen.']) assert.ok(seite.includes(t), t);
  assert.match(seite, /id="willkommen" role="status" hidden>/);
});

test('Dialog öffnen: Name und Daten gesetzt, Frist 7 Tage, Knopf gesperrt', () => {
  const { el, dialoge } = baue({ loeschen: async () => ({}) });
  el.bLoeschen.onclick();
  assert.deepEqual(dialoge, ['auf:dlgLoeschen']);
  assert.equal(el.loKonto.text, 'anna');
  const heute = new Date(), spaeter = new Date(+heute + 7 * 86400000), f = (d) => Sprache.datum(d, { day: '2-digit', month: '2-digit', year: 'numeric' });
  assert.equal(el.loHeute.text, 'HEUTE · ' + f(heute));
  assert.equal(el.loAm.text, 'AM ' + f(spaeter));
  assert.equal(el.loOk.disabled, true);
});

test('Knopf bleibt gesperrt, bis der Name stimmt (Groß/Klein und Leerzeichen egal)', () => {
  const { el } = baue({ loeschen: async () => ({}) });
  el.bLoeschen.onclick();
  for (const [eingabe, frei] of [['a', false], ['ann', false], ['annax', false], ['anna', true], ['  AnNa ', true], ['', false]]) {
    el.loName.value = eingabe; el.loName.oninput();
    assert.equal(el.loOk.disabled, !frei, JSON.stringify(eingabe));
  }
});

test('Ohne passenden Namen sendet das Formular nichts', async () => {
  const { el, aufrufe } = baue({ loeschen: async () => ({}) });
  el.bLoeschen.onclick(); tippe(el, 'ben', 'geheim12'); await el.fLoeschen.onsubmit({ preventDefault() {} }); await fluss();
  assert.equal(aufrufe.length, 0);
});

test('Erfolg: Anfrage mit Name und Passwort, Datum gemerkt, Weiterleitung zur Ergebnisseite', async () => {
  const { el, aufrufe, ziele, ablage } = baue({ loeschen: async () => ({ ok: true, loeschen_ab: 1767225600000 }) });
  el.bLoeschen.onclick(); tippe(el, 'Anna', 'geheim12'); await el.fLoeschen.onsubmit({ preventDefault() {} }); await fluss();
  assert.deepEqual(aufrufe, [['Anna', 'geheim12']]);
  assert.equal(ablage.get('tjkonto.loeschung'), '1767225600000');
  assert.deepEqual(ziele, ['/login#deaktiviert']);
});

test('403: Passwort-Fehler am Feld mit aria-invalid, Name bleibt, Eingabe löscht den Fehler', async () => {
  const { el, ziele } = baue({ loeschen: async () => { throw Fehler(403, 'Passwort falsch.'); } });
  el.bLoeschen.onclick(); tippe(el, 'anna', 'falsch'); await el.fLoeschen.onsubmit({ preventDefault() {} }); await fluss();
  assert.equal(el.mLoPw.text, 'Das Passwort stimmt nicht.');
  assert.ok(el.loPw.classList.contains('fehler'));
  assert.equal(el.loPw.attr['aria-invalid'], 'true');
  assert.equal(el.loPw.fokus, 1);
  assert.equal(el.loOk.disabled, false, 'erneut versuchen möglich');
  assert.equal(ziele.length, 0);
  el.loPw.oninput();
  assert.equal(el.mLoPw.text, ''); assert.ok(!el.loPw.classList.contains('fehler')); assert.equal(el.loPw.attr['aria-invalid'], undefined);
});

test('400: Meldung des Servers unter dem Namensfeld', async () => {
  const { el } = baue({ loeschen: async () => { throw Fehler(400, 'Der Benutzername stimmt nicht.'); } });
  el.bLoeschen.onclick(); tippe(el, 'anna', 'x'); await el.fLoeschen.onsubmit({ preventDefault() {} }); await fluss();
  assert.equal(el.mLoName.text, 'Der Benutzername stimmt nicht.');
  assert.ok(el.loName.classList.contains('fehler'));
});

test('Keine Verbindung: Block mit Hinweis, dass nichts verändert wurde, Dialog bleibt', async () => {
  const { el, ziele } = baue({ loeschen: async () => { throw Fehler(0, 'netz'); } });
  el.bLoeschen.onclick(); tippe(el, 'anna', 'geheim12'); await el.fLoeschen.onsubmit({ preventDefault() {} }); await fluss();
  assert.equal(el.mLoNetz.hidden, false);
  assert.equal(el.mLoNetzT.text, 'KEINE VERBINDUNG');
  assert.match(el.mLoNetzX.text, /Dein Konto wurde nicht verändert/);
  assert.equal(el.loOk.disabled, false);
  assert.equal(ziele.length, 0);
});

test('409 zeigt den Servertext, 429 eine Wartemeldung, 401 führt zur Anmeldung', async () => {
  const a = baue({ loeschen: async () => { throw Fehler(409, 'Der letzte aktive Admin kann nicht gelöscht werden.'); } });
  a.el.bLoeschen.onclick(); tippe(a.el, 'anna', 'x'); await a.el.fLoeschen.onsubmit({ preventDefault() {} }); await fluss();
  assert.equal(a.el.mLoNetz.hidden, false); assert.equal(a.el.mLoNetzX.text, 'Der letzte aktive Admin kann nicht gelöscht werden.');
  const b = baue({ loeschen: async () => { throw Fehler(429, 'Zu viele Versuche.', 3600); } });
  b.el.bLoeschen.onclick(); tippe(b.el, 'anna', 'x'); await b.el.fLoeschen.onsubmit({ preventDefault() {} }); await fluss();
  assert.equal(b.el.mLoNetzT.text, 'ZU VIELE VERSUCHE');
  assert.equal(b.el.mLoNetzX.text, 'Bitte versuche es in etwa 60 Minuten nochmal.', 'the account limit locks for an hour');
  const c = baue({ loeschen: async () => { throw Fehler(401, 'abgemeldet'); } });
  c.el.bLoeschen.onclick(); tippe(c.el, 'anna', 'x'); await c.el.fLoeschen.onsubmit({ preventDefault() {} }); await fluss();
  assert.deepEqual(c.ziele, ['/login?rd=%2Fprofil']);
});

test('429 ohne Retry-After sagt „später“, 409 ohne Servertext zeigt kein „HTTP 409“', async () => {
  for (const [fehler, titel, text] of [
    [Fehler(429, 'x', null), 'ZU VIELE VERSUCHE', 'Bitte versuche es später nochmal.'],
    [Fehler(429, 'x', 30), 'ZU VIELE VERSUCHE', 'Bitte versuche es in etwa einer Minute nochmal.'],
    [Fehler(409), 'FEHLGESCHLAGEN', 'Dein Konto wurde nicht verändert. Bitte versuche es gleich nochmal.'],
  ]) {
    const a = baue({ loeschen: async () => { throw fehler; } });
    a.el.bLoeschen.onclick(); tippe(a.el, 'anna', 'x'); await a.el.fLoeschen.onsubmit({ preventDefault() {} }); await fluss();
    assert.equal(a.el.mLoNetzT.text, titel); assert.equal(a.el.mLoNetzX.text, text);
  }
});

test('Während der Anfrage lässt sich der Dialog nicht schließen, danach wieder', async () => {
  let frei; const warte = new Promise((r) => { frei = r; });
  const { el, zu } = baue({ loeschen: async () => { await warte; throw Fehler(0); } });
  el.bLoeschen.onclick(); tippe(el, 'anna', 'geheim12');
  const p = el.fLoeschen.onsubmit({ preventDefault() {} });
  zu('dlgLoeschen');
  assert.equal(el.dlgLoeschen.classList.contains('an'), true, 'Escape or X during the request is ignored');
  frei(); await p; await fluss();
  assert.equal(el.mLoNetz.hidden, false, 'the error is visible in the open dialog');
  zu('dlgLoeschen');
  assert.equal(el.dlgLoeschen.classList.contains('an'), false);
});

test('Während der Anfrage ist der Knopf gesperrt, ein zweiter Abschick löst nichts aus', async () => {
  let frei; const warte = new Promise((r) => { frei = r; });
  const { el, aufrufe } = baue({ loeschen: async () => { await warte; return { ok: true, loeschen_ab: 5 }; } });
  el.bLoeschen.onclick(); tippe(el, 'anna', 'geheim12');
  const p = el.fLoeschen.onsubmit({ preventDefault() {} });
  assert.equal(el.loOk.disabled, true);
  el.fLoeschen.onsubmit({ preventDefault() {} });
  frei(); await p; await fluss();
  assert.equal(aufrufe.length, 1);
});

test('Willkommen-Banner: nur mit Merker, erscheint einmal, OK blendet ihn aus', () => {
  const ohne = baue({ loeschen: async () => ({}) }); ohne.willkommenZeigen();
  assert.equal(ohne.el.willkommen.hidden, true);
  const mit = baue({ loeschen: async () => ({}), flagge: '1' }); mit.willkommenZeigen();
  assert.equal(mit.el.willkommen.hidden, false);
  assert.equal(mit.ablage.has('tjkonto.willkommen'), false, 'a later visit in this tab shows no banner');
  mit.el.willkommenOk.onclick();
  assert.equal(mit.el.willkommen.hidden, true);
});

test('Start: gekoppeltes Gerät sieht die Gefahrenzone nicht, sonst wird sie gezeigt', () => {
  assert.match(skripte.join('\n'), /\$\('abGefahr'\)\.hidden=!!ICH\.geraet/);
});
