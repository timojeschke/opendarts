// Leave game button in the settings dialog: assets/einst-b.js moves #eRaus into the head, left of the close button.
// With a running game the confirmation #verlDlg stays open, without one it is answered at once (straight to the statistics).
// YES uses the existing leave path of the page, NO keeps the page as it is. The real scripts run in a VM with a dummy DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';
import { SpracheDe } from './sprache-de.mjs';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = ['x01', 'cricket', 'killer', 'atc', 'shanghai', 'baseball', 'halveit', '100darts', 't20', '61', '121', 'random', 'doppelrunde', 'leiter170', 'bobs27'];

// Button stub that records its listeners and counts clicks
function knopf(extra = {}) {
  const klassen = new Set(), ls = [];
  return Object.assign({ klicks: 0, ls, attr: {}, kinder: [],
    classList: { add: (...a) => a.forEach((x) => klassen.add(x)), remove: (...a) => a.forEach((x) => klassen.delete(x)), contains: (x) => klassen.has(x), toggle() {} },
    addEventListener(typ, fn) { if (typ === 'click') ls.push(fn); }, setAttribute(k, v) { this.attr[k] = v; }, replaceChildren(...k) { this.kinder = k; },
    click() { this.klicks++; for (const fn of ls) fn({}); } }, extra);
}

// Loads einst-b.js with the three elements of the leave game flow as stubs; everything else is a dummy
function ladeModul(zustand) {
  const raus = knopf(), ja = knopf(), dlg = knopf(), zu = knopf(), eingefuegt = [];
  const titel = element({ insertBefore: (n, vor) => { eingefuegt.push([n, vor]); }, querySelector: () => zu });
  const ids = { eRaus: raus, verlJa: ja, verlDlg: dlg };
  const schleier = element({ classList: { contains: () => false, add() {}, remove() {} }, querySelector: (s) => (s === '.dialog' ? dialog : null), addEventListener() {} });
  const dialog = element({ querySelector: (s) => (s === '.titel' ? titel : s === '.inhalt' ? element() : null), setAttribute() {}, getAttribute: () => 'x', append() {} });
  const doc = { readyState: 'complete', getElementById: (id) => (id === 'einst' ? schleier : id in ids ? ids[id] : element()), createElement: () => element(), createElementNS: () => element(),
    querySelector: () => element(), querySelectorAll: () => [], addEventListener() {}, fonts: null, contains: () => true, activeElement: null, body: element() };
  const fenster = { Sprache: SpracheDe, document: doc, matchMedia: () => ({ matches: false, addEventListener() {} }), MutationObserver: class { observe() {} }, addEventListener() {}, location: { search: '' }, URLSearchParams, ...zustand };
  fenster.window = fenster;
  vm.createContext(fenster);
  vm.runInContext(lies('assets/einst-b.js'), fenster, { filename: 'assets/einst-b.js' });
  return { raus, ja, dlg, titel, zu, eingefuegt, fenster };
}
const frageOffen = (dlg) => dlg.classList.add('an');

test('A1: der Knopf sitzt im Kopf links vom Schließen-Knopf, nicht mehr unter KONTO', opt, () => {
  const m = ladeModul({ spielLaeuft: true });
  const dazu = m.eingefuegt.filter(([n]) => n === m.raus);
  assert.equal(dazu.length, 1, 'genau einmal in den Kopf eingefügt');
  assert.equal(dazu[0][1], m.zu, 'vor dem X');
  assert.ok(m.raus.classList.contains('eb-raus'));
  assert.equal(m.raus.attr['aria-label'], 'SPIEL VERLASSEN');
  assert.doesNotMatch(lies('assets/einst-b.js'), /eSpiel/, 'der Abschnitt SPIEL unter KONTO entfällt');
});

test('A1: laufendes Spiel: die Rückfrage bleibt offen, es wird nicht verlassen', opt, () => {
  const m = ladeModul({ spielLaeuft: true, spielVorbei: false });
  frageOffen(m.dlg); m.raus.click();
  assert.equal(m.ja.klicks, 0);
  assert.ok(m.dlg.classList.contains('an'));
});

test('A1: Spiel vorbei oder nicht gestartet: ohne Rückfrage direkt zur Statistik (JA wird sofort gedrückt)', opt, () => {
  for (const z of [{ spielLaeuft: false }, { spielLaeuft: true, spielVorbei: true }, { spielLaeuft: true, sieger: { name: 'A' } }]) {
    const m = ladeModul(z);
    frageOffen(m.dlg); m.raus.click();
    assert.equal(m.ja.klicks, 1, JSON.stringify(z));
  }
});

test('A1: Online-Match vor dem Laden des Spielstands: die Rückfrage bleibt offen (Aufgeben nur nach JA)', opt, () => {
  const m = ladeModul({ spielLaeuft: false, location: { search: '?online=' + 'a'.repeat(32) } });
  frageOffen(m.dlg); m.raus.click();
  assert.equal(m.ja.klicks, 0);
});

test('A1: ohne offene Rückfrage wird nichts gedrückt', opt, () => {
  const m = ladeModul({ spielLaeuft: false });
  m.raus.click();
  assert.equal(m.ja.klicks, 0);
});

// The page's own flow: the click opens the confirmation, YES takes the existing path (statistics), NO leaves the game untouched
for (const seite of SEITEN) {
  test(`${seite}: Klick auf SPIEL VERLASSEN fragt, JA nimmt den vorhandenen Weg, NEIN lässt alles`, opt, () => {
    const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: '\n;globalThis.__T={};' });
    let statistik = 0;
    s.fenster.statistikZeigen = () => { statistik++; };   // the leave path of the page ends here
    assert.ok(s.klick('sLos'), 'Spiel gestartet');
    assert.ok(s.klick('eRaus'), 'eRaus hat den Klick der Seite');
    assert.equal(statistik, 0, 'die Statistik wartet auf die Antwort');
    assert.ok(s.klick('verlNein'));
    assert.equal(statistik, 0, 'NEIN: Spiel läuft weiter, kein Verlassen');
    s.klick('eRaus'); assert.ok(s.klick('verlJa'));
    assert.equal(statistik, 1, 'JA: vorhandener Verlassen-Weg (Statistik)');
  });
}

test('Alle 15 Spielseiten tragen den Knopf im Dialog und die neue Rückfrage-Überschrift', opt, () => {
  for (const seite of SEITEN) {
    assert.match(lies(`${seite}.html`), /id="eRaus"/, seite);
    assert.match(lies(`${seite}.html`), /assets\/einst-b\.js/, seite);
  }
  const en = lies('assets/sprache-en.js');
  assert.ok(en.includes('"Spiel wirklich| verlassen?": "Really leave| game?"'));
  assert.ok(en.includes('"<span>Spiel wirklich</span> verlassen?": "<span>Really leave</span> game?"'));
});
