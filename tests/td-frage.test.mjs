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
function laden({ ich = { konto: 'tom', anzeigename: 'Tom' }, an = false, speicher = {}, jetzt = 1_800_000_000_000, put = null, spiel = false, profil = false, getFehler = false } = {}) {
  const ls = { ...speicher }, ids = {}, anfragen = [], zeitgeber = [], tasten = [];
  const knopf = (id) => (ids[id] ||= { id, disabled: false, hidden: false, textContent: '', onclick: null, focus() { ids.fokus = id; } });
  ['tdfJa', 'tdfNein', 'tdfSpaeter', 'tdfZu', 'tdfMeldung', 'tdfAlter'].forEach(knopf);
  ids.tdfAlter.checked = false;
  const schleier = { id: '', hidden: true, innerHTML: '', setAttribute() {}, querySelectorAll: (s) => ['tdfJa', 'tdfNein', 'tdfSpaeter', 'tdfZu', ...(s.includes('input') ? ['tdfAlter'] : [])].map(knopf) };
  const zustand = { an };
  const ctx = {
    localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } },
    document: { readyState: 'complete', head: { appendChild() {} }, body: { appendChild(e) { ids.tdfSchleier = e; } },
      createElement: () => schleier,
      getElementById: (id) => (id === 'einst' ? (spiel ? {} : null) : id === 'tdSchalter' ? (profil ? {} : null) : id === 'tdfSchleier' ? schleier : ids[id] || null),
      addEventListener: (t, f) => { if (t === 'keydown') tasten.push(f); }, removeEventListener() {} },
    Dialog: { oeffnen: (e) => { e.hidden = false; }, schliessen: (e) => { e.hidden = true; } },
    setTimeout: (f, ms) => { zeitgeber.push({ f, ms }); return zeitgeber.length; }, clearTimeout() {}, JSON, Date: { now: () => jetzt }, Promise,
    Konto: { aktiv: true, ich: async () => ich,
      _anfrage: async (m, p, d) => {
        anfragen.push({ m, p, d });
        if (m === 'GET' && p === 'ich/trainingsdaten') { if (getFehler) throw Object.assign(new Error('x'), { code: 0 }); return { an: zustand.an, fassung: 2, anzahl: 0 }; }
        if (m === 'PUT' && p === 'ich/trainingsdaten') { if (put) return put(d); zustand.an = d.an; return { an: d.an }; }
        throw new Error('unerwartet ' + m + ' ' + p); } },
  };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(lies('assets/td-frage.js'), ctx, { filename: 'assets/td-frage.js' });
  const sichtbar = () => schleier.hidden === false;
  return { ctx, ls, ids, anfragen, zeitgeber, tasten, schleier, sichtbar, zustand,
    async zeigen() { await fluss(); zeitgeber.filter((z) => z.ms >= 800).forEach((z) => z.f()); await fluss(); this.entsperren(); },
    entsperren() { zeitgeber.filter((z) => z.ms === 700 && !z.fertig).forEach((z) => { z.fertig = true; z.f(); }); },
    roh: zeitgeber,
    haken(an = true) { ids.tdfAlter.checked = an; ids.tdfAlter.onchange(); },
    puts: () => JSON.parse(JSON.stringify(anfragen.filter((a) => a.m === 'PUT').map((a) => a.d))) };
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
  assert.deepEqual([o.fassung, o.antwort, o.bis], [2, 'spaeter', 1_800_000_000_000 + 7 * TAG]);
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
  t.haken(); t.ids.tdfJa.onclick(); await fluss();
  assert.deepEqual(JSON.parse(JSON.stringify(t.anfragen.filter((a) => a.m === 'PUT').map((a) => [a.p, a.d]))), [['ich/trainingsdaten', { an: true, fassung: 2, age_confirmed: true, fuer_konto: 'tom' }]]);
  assert.equal(t.sichtbar(), false); assert.equal(t.zustand.an, true);
  const wieder = laden({ speicher: t.ls, an: true }); await wieder.zeigen(); assert.equal(wieder.sichtbar(), false);
});

test('„Nein“ schreibt die Ablehnung (PUT an=false) und die Frage kommt für diese Fassung nie wieder', opt, async () => {
  const t = laden(); await t.zeigen();
  t.ids.tdfNein.onclick(); await fluss();
  assert.deepEqual(JSON.parse(JSON.stringify(t.anfragen.filter((a) => a.m === 'PUT').map((a) => a.d))), [{ an: false, fassung: 2, fuer_konto: 'tom' }]);
  assert.equal(t.sichtbar(), false); assert.equal(JSON.parse(t.ls['tjdarts.tdfrage.tom']).antwort, 'nein');
  const wieder = laden({ speicher: t.ls }); await wieder.zeigen(); assert.equal(wieder.sichtbar(), false); assert.equal(wieder.anfragen.length, 0);
  // a new version of the text asks again
  const neu = laden({ speicher: { 'tjdarts.tdfrage.tom': JSON.stringify({ fassung: 1, antwort: 'nein' }) } }); await neu.zeigen(); assert.equal(neu.sichtbar(), true);
});

test('Im Profil widerrufene Zustimmung (lokal „ja“, Server an=false) wird nicht erneut erfragt', opt, async () => {
  const t = laden({ speicher: { 'tjdarts.tdfrage.tom': JSON.stringify({ fassung: 2, antwort: 'ja' }) } }); await t.zeigen(); assert.equal(t.sichtbar(), false);
});

test('Schlägt das Speichern fehl, bleibt der Dialog offen und nennt den Grund; es wird nichts gemerkt', opt, async () => {
  for (const [code, text] of [[500, /nicht geklappt/], [409, /Text hat sich geändert/], [429, /Zu viele/]]) {
    const t = laden({ put: () => { throw Object.assign(new Error('x'), { code }); } }); await t.zeigen();
    t.haken(); t.ids.tdfJa.onclick(); await fluss();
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
  for (const s of ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01', 'login', 'gast', 'verwaltung'])
    assert.ok(!lies(s + '.html').includes('td-frage.js'), s);
});

test('Sperre: die Knöpfe sind nach dem Einblenden 700 ms tot, ein früher Tap löst kein PUT aus, danach schon', opt, async () => {
  const t = laden(); await fluss(); t.zeitgeber.filter((z) => z.ms >= 800).forEach((z) => z.f()); await fluss();
  assert.equal(t.sichtbar(), true);
  assert.ok(['tdfJa', 'tdfNein', 'tdfSpaeter', 'tdfZu', 'tdfAlter'].every((i) => t.ids[i].disabled === true), 'alle fünf gesperrt');
  assert.ok(t.zeitgeber.some((z) => z.ms === 700), 'Sperre dauert 700 ms');
  t.ids.tdfJa.onclick(); t.ids.tdfNein.onclick(); t.ids.tdfSpaeter.onclick(); t.ids.tdfZu.onclick(); await fluss();
  t.tasten.forEach((f) => f({ key: 'Escape' }));
  assert.equal(t.anfragen.filter((a) => a.m === 'PUT').length, 0, 'kein PUT in der Sperre');
  assert.equal(t.sichtbar(), true); assert.equal(t.ls['tjdarts.tdfrage.tom'], undefined, 'auch kein „Später“ gespeichert');
  t.entsperren();
  assert.ok(['tdfJa', 'tdfNein', 'tdfSpaeter', 'tdfZu', 'tdfAlter'].every((i) => t.ids[i].disabled === false), 'danach frei');
  assert.equal(t.ids.fokus, 'tdfSpaeter');
  t.haken(); t.ids.tdfJa.onclick(); await fluss();
  assert.equal(t.anfragen.filter((a) => a.m === 'PUT').length, 1, 'danach geht das PUT');
});

test('Handy-Ansicht: JA, TEILEN steht per order unten, DOM-Reihenfolge und Fokus bleiben', opt, () => {
  const q = lies('assets/td-frage.js');
  assert.match(q, /@media \(max-width:520px\)\{[^']*#tdfSchleier \.knoepfe \.rot\{order:1/);
  assert.ok(q.indexOf('id="tdfJa"') < q.indexOf('id="tdfNein"'), 'DOM: Ja bleibt zuerst');
  assert.match(q, /el\('tdfSpaeter'\)\.focus\(\{ preventScroll: true \}\)/);
});

test('Age box: a real labelled checkbox above the buttons', opt, async () => {
  const t = laden(); await t.zeigen();
  const html = t.schleier.innerHTML;
  assert.match(html, /<label class="alter" for="tdfAlter"><input type="checkbox" id="tdfAlter"><span>Ich bin mindestens 16 Jahre alt, oder meine Eltern sind einverstanden\.<\/span><\/label>/);
  assert.ok(html.indexOf('id="tdfAlter"') < html.indexOf('id="tdfJa"'), 'above the buttons');
  assert.match(lies('assets/td-frage.js'), /#tdfSchleier \.alter\{[^}]*min-height:44px/);
});

test('Age box: empty at every opening', opt, async () => {
  const t = laden(); await t.zeigen(); t.haken(); t.ids.tdfSpaeter.onclick();
  t.ctx.TDFrage.oeffnen('tom');
  assert.equal(t.ids.tdfAlter.checked, false);
});

test('Without the tick a Yes sends nothing, keeps the button usable and points at the box', opt, async () => {
  const t = laden(); await t.zeigen();
  t.ids.tdfJa.onclick(); await fluss();
  assert.deepEqual(t.puts(), []);
  assert.equal(t.ids.tdfMeldung.textContent, 'Bitte setze zuerst den Haken.');
  assert.equal(t.ids.fokus, 'tdfAlter');
  assert.equal(t.ids.tdfJa.disabled, false);
  assert.equal(t.sichtbar(), true);
  assert.equal(t.ls['tjdarts.tdfrage.tom'], undefined);
  t.haken();
  assert.equal(t.ids.tdfMeldung.textContent, '', 'the hint goes with the tick');
  t.ids.tdfJa.onclick(); await fluss();
  assert.equal(t.puts().length, 1);
});

test('While a Yes is saved the box is locked, and free again after a failure', opt, async () => {
  let abbrechen;
  const t = laden({ put: () => new Promise((ja, nein) => { abbrechen = nein; }) }); await t.zeigen();
  t.haken(); t.ids.tdfJa.onclick(); await fluss();
  assert.equal(t.ids.tdfAlter.disabled, true);
  abbrechen(Object.assign(new Error('x'), { code: 500 })); await fluss();
  assert.equal(t.ids.tdfAlter.disabled, false);
});

test('Taking the tick away keeps the hint', opt, async () => {
  const t = laden(); await t.zeigen();
  t.ids.tdfJa.onclick(); t.haken(false);
  assert.equal(t.ids.tdfMeldung.textContent, 'Bitte setze zuerst den Haken.');
});

test('No and Later work without the tick, No sends no age', opt, async () => {
  const nein = laden(); await nein.zeigen(); nein.ids.tdfNein.onclick(); await fluss();
  assert.deepEqual(nein.puts(), [{ an: false, fassung: 2, fuer_konto: 'tom' }]);
  assert.equal(nein.sichtbar(), false);
  const spaeter = laden(); await spaeter.zeigen(); spaeter.ids.tdfSpaeter.onclick();
  assert.equal(spaeter.sichtbar(), false);
});

test('A decision for version 1 does not count: yes, no and later are all asked once more', opt, async () => {
  for (const alt of [{ fassung: 1, antwort: 'ja' }, { fassung: 1, antwort: 'nein' }, { fassung: 1, antwort: 'spaeter', bis: 1_800_000_000_000 + TAG }]) {
    const t = laden({ speicher: { 'tjdarts.tdfrage.tom': JSON.stringify(alt) } }); await t.zeigen();
    assert.equal(t.sichtbar(), true, alt.antwort);
    t.ids.tdfNein.onclick(); await fluss();
    const danach = laden({ speicher: t.ls }); await danach.zeigen();
    assert.equal(danach.sichtbar(), false, alt.antwort + ': only once');
  }
});

test('In the profile the question never opens by itself', opt, async () => {
  const t = laden({ profil: true }); await t.zeigen();
  assert.equal(t.sichtbar(), false);
  assert.deepEqual(t.anfragen, []);
});

test('Opened by the switch: resolves with the API answer, or null when closed; Later keeps an earlier No', opt, async () => {
  const nein = JSON.stringify({ fassung: 2, antwort: 'nein' });
  const t = laden({ profil: true, speicher: { 'tjdarts.tdfrage.tom': nein } });
  let ergebnis = t.ctx.TDFrage.oeffnen('tom'); t.entsperren();
  t.ids.tdfSpaeter.onclick();
  assert.equal(await ergebnis, null);
  assert.equal(t.ls['tjdarts.tdfrage.tom'], nein);
  ergebnis = t.ctx.TDFrage.oeffnen('tom'); t.entsperren();
  t.haken(); t.ids.tdfJa.onclick();
  assert.equal((await ergebnis).an, true);
});

test('Consent withdrawn in the profile: the start page does not ask this account again, another account is still asked', opt, async () => {
  const profile = laden({ profil: true });
  await profile.zeigen();
  const { ls: speicher } = profile;
  profile.ctx.TDFrage.widerrufen('tom');
  const same = laden({ speicher }); await same.zeigen();
  assert.equal(same.sichtbar(), false, 'withdrawn is a decision');
  const other = laden({ speicher, ich: { konto: 'anna', anzeigename: 'Anna' } }); await other.zeigen();
  assert.equal(other.sichtbar(), true, 'the decision belongs to one account');
});

test('Another account signed in meanwhile (412): nothing is remembered and the dialog asks to reload', opt, async () => {
  const t = laden({ put: () => { throw Object.assign(new Error('x'), { code: 412 }); } }); await t.zeigen();
  t.haken(); t.ids.tdfJa.onclick(); await fluss();
  assert.equal(t.sichtbar(), true);
  assert.equal(t.ids.tdfMeldung.textContent, 'Inzwischen ist ein anderes Konto angemeldet. Bitte lade die Seite neu.');
  assert.equal(t.ids.tdfJa.disabled, false);
  assert.equal('tjdarts.tdfrage.tom' in t.ls, false);
});
