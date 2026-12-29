// One-time question "Trainingsdaten teilen?", assets/td-frage.js on the start page and game selection.
// Tested with the real script and a small dummy DOM; account and API are dummies (GET/PUT /api/ich/trainingsdaten).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const TAG = 24 * 3600 * 1000;
const fluss = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

// ich: reply of /api/ich (null = not signed in); api: state of the consent on the server; spiel: page has #einst (game page)
function laden({ ich = { konto: 'tom', anzeigename: 'Tom' }, an = false, speicher = {}, jetzt = 1_800_000_000_000, put = null, spiel = false, getFehler = false } = {}) {
  const ls = { ...speicher }, ids = {}, anfragen = [], zeitgeber = [], tasten = [];
  const knopf = (id) => (ids[id] ||= { id, disabled: false, hidden: false, textContent: '', onclick: null, focus() { ids.fokus = id; } });
  ['tdfJa', 'tdfNein', 'tdfSpaeter', 'tdfZu', 'tdfMeldung'].forEach(knopf);
  const schleier = { id: '', hidden: true, innerHTML: '', setAttribute() {}, querySelectorAll: () => ['tdfJa', 'tdfNein', 'tdfSpaeter', 'tdfZu'].map(knopf) };
  const zustand = { an };
  const ctx = {
    localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } },
    document: { readyState: 'complete', head: { appendChild() {} }, body: { appendChild(e) { ids.tdfSchleier = e; } },
      createElement: () => schleier, getElementById: (id) => (id === 'einst' ? (spiel ? {} : null) : id === 'tdfSchleier' ? schleier : ids[id] || null),
      addEventListener: (t, f) => { if (t === 'keydown') tasten.push(f); }, removeEventListener() {} },
    Dialog: { oeffnen: (e) => { e.hidden = false; }, schliessen: (e) => { e.hidden = true; } },
    setTimeout: (f, ms) => { zeitgeber.push({ f, ms }); return zeitgeber.length; }, clearTimeout() {}, JSON, Date: { now: () => jetzt }, Promise,
    Konto: { aktiv: true, ich: async () => ich,
      _anfrage: async (m, p, d) => {
        anfragen.push({ m, p, d });
        if (m === 'GET' && p === 'ich/trainingsdaten') { if (getFehler) throw Object.assign(new Error('x'), { code: 0 }); return { an: zustand.an, fassung: 1, anzahl: 0 }; }
        if (m === 'PUT' && p === 'ich/trainingsdaten') { if (put) return put(d); zustand.an = d.an; return { an: d.an }; }
        throw new Error('unerwartet ' + m + ' ' + p); } },
  };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(lies('assets/td-frage.js'), ctx, { filename: 'assets/td-frage.js' });
  const sichtbar = () => schleier.hidden === false;
  return { ctx, ls, ids, anfragen, zeitgeber, tasten, schleier, sichtbar, zustand,
    async zeigen() { await fluss(); zeitgeber.filter((z) => z.ms >= 800).forEach((z) => z.f()); await fluss(); this.entsperren(); },
    entsperren() { zeitgeber.filter((z) => z.ms === 700 && !z.fertig).forEach((z) => { z.fertig = true; z.f(); }); },
    roh: zeitgeber };
}

test('Dialog erscheint für Angemeldete ohne Entscheidung, erst nach kurzer Ruhe, und fragt nach dem Text des Profils', opt, async () => {
  const t = laden();
  await fluss(); assert.equal(t.sichtbar(), false, 'nicht sofort');
  assert.ok(t.zeitgeber.some((z) => z.ms >= 500), 'verzögert');
  await t.zeigen(); assert.equal(t.sichtbar(), true);
  assert.match(t.schleier.innerHTML, /Trainingsdaten <em>teilen\?<\/em>/);
  for (const knopf of ['JA, TEILEN', 'NEIN', 'SPÄTER']) assert.ok(t.schleier.innerHTML.includes('>' + knopf + '<'), knopf);
  assert.equal(t.ids.fokus, 'tdfSpaeter', 'Fokus auf der neutralen Antwort, Enter stimmt nie zu');
  // Text matches the profile in content: the explanatory sentence is verbatim in both
  const profil = lies('profil.html').match(/<p class="td-text">([^<]+)<\/p>/)[1];
  assert.ok(t.schleier.innerHTML.includes(profil), 'gleicher Erklärtext wie im Profil');
  assert.match(t.schleier.innerHTML, /jederzeit im Profil/, 'sagt, dass die Entscheidung im Profil änderbar ist');
});

test('„Später“ unterdrückt die Frage 7 Tage, danach fragt sie wieder', opt, async () => {
  const t = laden(); await t.zeigen();
  t.ids.tdfSpaeter.onclick(); assert.equal(t.sichtbar(), false);
  const o = JSON.parse(t.ls['tjdarts.tdfrage.tom']);
  assert.deepEqual([o.fassung, o.antwort, o.bis], [1, 'spaeter', 1_800_000_000_000 + 7 * TAG]);
  const nochmal = laden({ speicher: t.ls }); await nochmal.zeigen();
  assert.equal(nochmal.sichtbar(), false, 'nächster Seitenaufruf: ruhig');
  assert.equal(nochmal.anfragen.length, 0, 'nicht einmal ein Abruf');
  const fast = laden({ speicher: t.ls, jetzt: 1_800_000_000_000 + 7 * TAG - 1000 }); await fast.zeigen(); assert.equal(fast.sichtbar(), false);
  const spaet = laden({ speicher: t.ls, jetzt: 1_800_000_000_000 + 7 * TAG + 1000 }); await spaet.zeigen(); assert.equal(spaet.sichtbar(), true, 'nach 7 Tagen wieder');
});

test('„×“ und Escape zählen wie „Später“', opt, async () => {
  for (const wie of ['zu', 'esc']) {
    const t = laden(); await t.zeigen(); assert.equal(t.sichtbar(), true);
    if (wie === 'zu') t.ids.tdfZu.onclick(); else t.tasten.forEach((f) => f({ key: 'Escape' }));
    assert.equal(t.sichtbar(), false, wie); assert.equal(JSON.parse(t.ls['tjdarts.tdfrage.tom']).antwort, 'spaeter');
  }
});

test('„Ja, teilen“ schreibt die Einwilligung (PUT wie der Profilschalter) und die Frage kommt nie wieder', opt, async () => {
  const t = laden(); await t.zeigen();
  t.ids.tdfJa.onclick(); await fluss();
  assert.deepEqual(JSON.parse(JSON.stringify(t.anfragen.filter((a) => a.m === 'PUT').map((a) => [a.p, a.d]))), [['ich/trainingsdaten', { an: true, fassung: 1 }]]);
  assert.equal(t.sichtbar(), false); assert.equal(t.zustand.an, true);
  const wieder = laden({ speicher: t.ls, an: true }); await wieder.zeigen(); assert.equal(wieder.sichtbar(), false);
});

test('„Nein“ schreibt die Ablehnung (PUT an=false) und die Frage kommt für diese Fassung nie wieder', opt, async () => {
  const t = laden(); await t.zeigen();
  t.ids.tdfNein.onclick(); await fluss();
  assert.deepEqual(JSON.parse(JSON.stringify(t.anfragen.filter((a) => a.m === 'PUT').map((a) => a.d))), [{ an: false, fassung: 1 }]);
  assert.equal(t.sichtbar(), false); assert.equal(JSON.parse(t.ls['tjdarts.tdfrage.tom']).antwort, 'nein');
  const wieder = laden({ speicher: t.ls }); await wieder.zeigen(); assert.equal(wieder.sichtbar(), false); assert.equal(wieder.anfragen.length, 0);
  // a new version of the text asks again
  const neu = laden({ speicher: { 'tjdarts.tdfrage.tom': JSON.stringify({ fassung: 0, antwort: 'nein' }) } }); await neu.zeigen(); assert.equal(neu.sichtbar(), true);
});

test('Im Profil widerrufene Zustimmung (lokal „ja“, Server an=false) wird nicht erneut erfragt', opt, async () => {
  const t = laden({ speicher: { 'tjdarts.tdfrage.tom': JSON.stringify({ fassung: 1, antwort: 'ja' }) } }); await t.zeigen(); assert.equal(t.sichtbar(), false);
});

test('Schlägt das Speichern fehl, bleibt der Dialog offen und nennt den Grund; es wird nichts gemerkt', opt, async () => {
  for (const [code, text] of [[500, /nicht geklappt/], [409, /Text hat sich geändert/], [429, /Zu viele/]]) {
    const t = laden({ put: () => { throw Object.assign(new Error('x'), { code }); } }); await t.zeigen();
    t.ids.tdfJa.onclick(); await fluss();
    assert.equal(t.sichtbar(), true, String(code)); assert.match(t.ids.tdfMeldung.textContent, text);
    assert.equal(t.ids.tdfJa.disabled, false, 'wieder bedienbar'); assert.equal('tjdarts.tdfrage.tom' in t.ls, false);
  }
});

test('Gäste, Nicht-Angemeldete, gekoppelte Geräte und Spielseiten sehen den Dialog nie', opt, async () => {
  const faelle = { 'nicht angemeldet': { ich: null }, 'ohne Konto (Gast)': { ich: { anzeigename: 'Gast' } }, 'gekoppeltes Gerät': { ich: { konto: 'tom', geraet: true } }, 'Spielseite': { spiel: true } };
  for (const [name, o] of Object.entries(faelle)) {
    const t = laden(o); await t.zeigen(); assert.equal(t.sichtbar(), false, name); assert.equal(t.anfragen.filter((a) => a.m === 'PUT').length, 0, name);
  }
});

test('Schon zugestimmt oder Server nicht erreichbar: keine Frage', opt, async () => {
  const a = laden({ an: true }); await a.zeigen(); assert.equal(a.sichtbar(), false);
  const b = laden({ getFehler: true }); await b.zeigen(); assert.equal(b.sichtbar(), false);
});

test('Fassung steht in td-frage.js, profil.html und der API gleich', opt, () => {
  const api = Number(lies('api/trainingsdaten.py').match(/^TD_VERSION = (\d+)/m)[1]);
  assert.equal(Number(lies('profil.html').match(/const TD_FASSUNG=(\d+);/)[1]), api);
  assert.equal(Number(lies('assets/td-frage.js').match(/const TD_FASSUNG = (\d+);/)[1]), api);
});

test('Nur Startseite und Spielauswahl laden die Frage, keine Spielseite', opt, () => {
  for (const s of ['index', 'checkout', 'scoring', 'party']) {
    const h = lies(s + '.html');
    assert.ok(h.includes('<script src="assets/td-frage.js"></script>'), s);
    assert.ok(h.indexOf('assets/konto.js') > 0 && h.indexOf('assets/konto.js') < h.indexOf('assets/td-frage.js'), s + ': konto.js zuerst');
  }
  for (const s of ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01', 'profil', 'login', 'gast', 'verwaltung'])
    assert.ok(!lies(s + '.html').includes('td-frage.js'), s);
});

test('Sperre: die Knöpfe sind nach dem Einblenden 700 ms tot, ein früher Tap löst kein PUT aus, danach schon', opt, async () => {
  const t = laden(); await fluss(); t.zeitgeber.filter((z) => z.ms >= 800).forEach((z) => z.f()); await fluss();
  assert.equal(t.sichtbar(), true);
  assert.ok(['tdfJa', 'tdfNein', 'tdfSpaeter', 'tdfZu'].every((i) => t.ids[i].disabled === true), 'alle vier gesperrt');
  assert.ok(t.zeitgeber.some((z) => z.ms === 700), 'Sperre dauert 700 ms');
  t.ids.tdfJa.onclick(); t.ids.tdfNein.onclick(); t.ids.tdfSpaeter.onclick(); t.ids.tdfZu.onclick(); await fluss();
  t.tasten.forEach((f) => f({ key: 'Escape' }));
  assert.equal(t.anfragen.filter((a) => a.m === 'PUT').length, 0, 'kein PUT in der Sperre');
  assert.equal(t.sichtbar(), true); assert.equal(t.ls['tjdarts.tdfrage.tom'], undefined, 'auch kein „Später“ gespeichert');
  t.entsperren();
  assert.ok(['tdfJa', 'tdfNein', 'tdfSpaeter', 'tdfZu'].every((i) => t.ids[i].disabled === false), 'danach frei');
  assert.equal(t.ids.fokus, 'tdfSpaeter');
  t.ids.tdfJa.onclick(); await fluss();
  assert.equal(t.anfragen.filter((a) => a.m === 'PUT').length, 1, 'danach geht das PUT');
});

test('Handy-Ansicht: JA, TEILEN steht per order unten, DOM-Reihenfolge und Fokus bleiben', opt, () => {
  const q = lies('assets/td-frage.js');
  assert.match(q, /@media \(max-width:520px\)\{[^']*#tdfSchleier \.knoepfe \.rot\{order:1/);
  assert.ok(q.indexOf('id="tdfJa"') < q.indexOf('id="tdfNein"'), 'DOM: Ja bleibt zuerst');
  assert.match(q, /el\('tdfSpaeter'\)\.focus\(\)/);
});
