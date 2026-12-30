// Profile: section "ANGEMELDET BEI" (approvals as a fellow player) and sending games in the browser (assets/konto.js, profil.html).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, funktion, konstante, lies } from './hilfe.mjs';
import { SpracheDe as Sprache } from './sprache-de.mjs';

const seite = lies('profil.html');
const skript = inlineSkripte(seite).find((s) => s.code.includes('function gastZeigen')).code;

class El {
  constructor(tag) { this.tag = tag; this.kinder = []; this.text = ''; this.attr = {}; this.hidden = false; this.className = ''; this.disabled = false; this.type = ''; }
  set textContent(v) { this.kinder = []; this.text = String(v); }
  get textContent() { return this.text + this.kinder.map((k) => k.textContent).join(''); }
  append(...x) { x.forEach((k) => { if (typeof k === 'string') this.text += k; else this.kinder.push(k); }); }
  appendChild(k) { this.kinder.push(k); return k; }
  setAttribute(n, v) { this.attr[n] = String(v); }
  alle(f, r = []) { if (f(this)) r.push(this); this.kinder.forEach((k) => k.alle(f, r)); return r; }
}
const fluss = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };

function baue(gast) {
  const el = { abGast: new El('section'), gastListe: new El('div'), mGast: new El('div') };
  el.abGast.hidden = true;
  const ctx = { document: { createElement: (t) => new El(t) }, Konto: { gast }, Date, console, EL: el, Sprache };
  vm.createContext(ctx);
  const code = `const $=id=>EL[id];${konstante(skript, 'uhr')}\n${konstante(skript, 'GAST_KULANZ_MS')}\n${funktion(skript, 'gastZeigen')}\nasync ${funktion(skript, 'gastLaden')}\n({gastZeigen,gastLaden})`;
  return { el, ...vm.runInContext(code, ctx, { filename: 'profil.html' }) };
}
const zeilen = (el) => el.gastListe.kinder;
const uhrText = (ms) => 'BIS ' + new Date(ms).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' UHR';

test('profil.html: Abschnitt ANGEMELDET BEI ist anfangs versteckt und hat Liste und Meldung', () => {
  assert.match(seite, /<section class="abschnitt" id="abGast" hidden><h2>ANGEMELDET BEI<\/h2>/);
  assert.match(seite, /id="gastListe"/);
  assert.match(seite, /id="mGast" role="alert"/);
  assert.match(seite, /if\(!ICH\.geraet\) gastLaden\(\)/, 'Gerätesitzungen laden die Freigaben nicht');
});

test('Freigaben: je Zeile Anzeigename, „BIS HH:MM UHR“ und Knopf BEENDEN, Abschnitt sichtbar', async () => {
  const bis = Date.now() + 5 * 3600 * 1000;
  const { el, gastLaden } = baue({ freigaben: async () => ({ freigaben: [{ gastgeber: 'wirt', anzeigename: 'Wirt Eins', bis }, { gastgeber: 'zwei', anzeigename: '', bis: bis + 60000 }] }) });
  await gastLaden();
  assert.equal(el.abGast.hidden, false);
  assert.equal(zeilen(el).length, 2);
  const [a, b] = zeilen(el);
  assert.equal(a.className, 'freigabe');
  assert.equal(a.kinder[0].kinder[0].textContent, 'Wirt Eins');
  assert.equal(a.kinder[0].kinder[1].textContent, uhrText(bis));
  assert.match(a.kinder[0].kinder[1].textContent, /^BIS \d\d:\d\d UHR$/);
  assert.equal(a.kinder[1].textContent, 'BEENDEN');
  assert.equal(a.kinder[1].type, 'button');
  assert.equal(a.kinder[1].attr['aria-label'], 'Freigabe für Wirt Eins beenden');
  assert.equal(b.kinder[0].kinder[0].textContent, 'zwei', 'ohne Anzeigename gilt der Kontoname');
});

test('Freigabe in der Kulanz: Zeile bleibt mit BEENDEN und nennt das Ende der Kulanz', async () => {
  const bis = Date.now() - 3600 * 1000;
  const { el, gastLaden } = baue({ freigaben: async () => ({ freigaben: [{ gastgeber: 'wirt', anzeigename: 'Wirt', bis }] }) });
  await gastLaden();
  const [z] = zeilen(el);
  const ende = new Date(bis + 3 * 3600 * 1000).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  assert.equal(z.kinder[0].kinder[1].textContent, `ABGELAUFEN · LAUFENDES SPIEL ZÄHLT BIS ${ende} UHR`);
  assert.equal(z.kinder[1].textContent, 'BEENDEN');
});

test('Keine Freigabe oder Fehler beim Laden: Abschnitt bleibt ausgeblendet', async () => {
  const leer = baue({ freigaben: async () => ({ freigaben: [] }) });
  leer.el.abGast.hidden = false; await leer.gastLaden();
  assert.equal(leer.el.abGast.hidden, true);
  const kaputt = baue({ freigaben: async () => { throw new Error('netz'); } });
  kaputt.el.abGast.hidden = false; await kaputt.gastLaden();
  assert.equal(kaputt.el.abGast.hidden, true);
  assert.equal(zeilen(kaputt.el).length, 0);
});

test('BEENDEN ruft gast.beenden mit dem Kontonamen, lädt die Liste neu und zeigt Fehler als Meldung', async () => {
  let liste = [{ gastgeber: 'wirt', anzeigename: 'Wirt', bis: 1763000000000 }], fehler = true;
  const beendet = [];
  const { el, gastLaden } = baue({ freigaben: async () => ({ freigaben: liste.slice() }),
    beenden: async (g) => { beendet.push(g); if (fehler) throw Object.assign(new Error('HTTP 500'), { code: 500 }); liste = []; } });
  await gastLaden();
  const knopf = () => zeilen(el)[0].kinder[1];
  knopf().onclick(); await fluss();
  assert.deepEqual(beendet, ['wirt']);
  assert.match(el.mGast.textContent, /nicht geklappt/);
  assert.equal(knopf().disabled, false, 'Knopf ist nach dem Fehler wieder frei');
  fehler = false; knopf().onclick(); await fluss();
  assert.deepEqual(beendet, ['wirt', 'wirt']);
  assert.equal(el.mGast.textContent, '');
  assert.equal(el.abGast.hidden, true, 'ohne Freigabe verschwindet der Abschnitt');
});

test('Namen laufen nur über textContent: Markup im Anzeigenamen bleibt Text', async () => {
  const boese = '<img src=x onerror=alert(1)>';
  const { el, gastLaden } = baue({ freigaben: async () => ({ freigaben: [{ gastgeber: 'x', anzeigename: boese, bis: 1763000000000 }] }) });
  await gastLaden();
  assert.equal(zeilen(el)[0].kinder[0].kinder[0].textContent, boese);
  assert.equal(zeilen(el)[0].alle((e) => e.tag === 'img').length, 0);
  const gastBlock = skript.slice(skript.indexOf('// ---------- Angemeldet bei'), skript.indexOf('// ---------- Gekoppelte Geräte'));
  assert.ok(gastBlock.length > 200, 'Block gefunden');
  assert.doesNotMatch(gastBlock, /innerHTML|insertAdjacentHTML|esc\(/);
});

test('Profil: Knopf BEENDEN erbt .knopf (:active scale .985), neue Regeln bringen keine Farbwerte mit', () => {
  assert.match(lies('assets/konto.css'), /\.knopf:active[^{]*\{transform:scale\(\.985\)\}/);
  assert.match(seite, /class="knopf klein"/);
  const css = seite.slice(seite.indexOf('.freigaben{'), seite.indexOf('.detail-sp{'));
  assert.ok(css.length > 100, 'Regeln gefunden');
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) || [], [], 'nur Variablen, keine neuen Farbwerte');
});

// ---------- konto.js: accounts of fellow players when sending ----------
const lade = (speicher, antworten) => {
  const ls = { ...speicher }, aufrufe = [];
  const antwort = (j, status = 200) => ({ ok: status < 400, status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => j });
  const fenster = { addEventListener() {}, localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } } };
  const ctx = { window: fenster, location: { protocol: 'https:', pathname: '/', search: '' }, localStorage: fenster.localStorage,
    document: { readyState: 'complete', addEventListener() {} }, crypto: {}, console, setTimeout: () => 0, clearTimeout() {}, Date,
    fetch: async (url, init) => {
      aufrufe.push({ url: String(url), methode: init && init.method, body: init && init.body });
      const k = Object.keys(antworten).find((p) => String(url).includes(p));
      return antwort(k ? antworten[k] : {}, k ? 200 : 404);
    } };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  return { Konto: fenster.Konto, ls, aufrufe };
};
const SPIEL = { id: 'a1', spiel: 'x01', modus: '501', start: 1, ende: 2, einstellungen: {}, ergebnis: {}, wuerfe: [], aufnahmen: [],
  spieler: [{ name: 'Wirt', konto: 'wirt' }, { name: 'Lena', konto: 'lena' }] };
const gesendet = (aufrufe) => JSON.parse(aufrufe.find((a) => a.methode === 'POST' && a.url.endsWith('/spiele')).body).spieler.map((s) => s.konto);
const ANTW = { '/ich': { konto: 'wirt', rolle: 'spieler' }, konten: { konten: [{ name: 'wirt', anzeigename: 'Wirt' }] }, spiele: { id: 'a1', neu: true } };
const STD = 3600 * 1000;

test('sending keeps the account of a guest the account list does not name: the server decides', async () => {
  const { Konto, aufrufe } = lade({ 'tjkonto.queue': JSON.stringify([SPIEL]) }, ANTW);
  await Konto.senden();
  assert.deepEqual(gesendet(aufrufe), ['wirt', 'lena']);
});

test('sending as an admin drops an account the account list does not name, the server would refuse the game', async () => {
  const { Konto, aufrufe } = lade({ 'tjkonto.queue': JSON.stringify([SPIEL]), 'tjkonto.ich': JSON.stringify({ konto: 'wirt', admin: true }) }, ANTW);
  await Konto.senden();
  assert.deepEqual(gesendet(aufrufe), ['wirt', null]);
});

test('sending right after the login of an admin asks who this is and drops the unknown account', async () => {
  const host = SPIEL.spieler[0].konto;
  const answers = { ...ANTW, '/ich': { konto: host, admin: true } };
  answers.login = {};
  const { Konto, aufrufe, ls } = lade({ 'tjkonto.queue': JSON.stringify([SPIEL]) }, answers);
  await fluss();
  delete ls['tjkonto.ich'];   // the session has expired: this is what the page does on a 401
  await Konto.anmelden(host);
  await fluss();
  assert.deepEqual(gesendet(aufrufe), [host, null]);
  assert.deepEqual(JSON.parse(ls['tjkonto.queue']), []);
});

test('senden: Spiel, das während des Sendens endet, bleibt in der Warteschlange', async () => {
  const zweites = { ...SPIEL, id: 'b2' };
  let k = null;
  const antw = { ...ANTW, get spiele() { k.Konto.spielSenden(zweites); return { id: 'a1', neu: true }; } };
  k = lade({ 'tjkonto.queue': JSON.stringify([SPIEL]) }, antw);
  await k.Konto.senden();
  assert.deepEqual(JSON.parse(k.ls['tjkonto.queue']).map((d) => d.id), ['b2'], 'a1 gesendet und entfernt, b2 bleibt');
});

test('gast.status merkt den Gast mit Ende der Freigabe (12 h), alte Einträge verschwinden', async () => {
  const alt = { alt: Date.now() - 20 * STD };
  const { Konto, ls } = lade({ 'tjkonto.gaeste': JSON.stringify(alt) }, { 'gast/code': { gast: { name: 'lena', anzeigename: 'Lena' }, gueltig_s: 0 }, konten: { konten: [] } });
  await Konto.gast.status();
  const m = JSON.parse(ls['tjkonto.gaeste']);
  assert.deepEqual(Object.keys(m), ['lena']);
  assert.ok(Math.abs(m.lena - (Date.now() + 12 * STD)) < 5000);
});
