// Gemeinsame Skripte auf Englisch: X-Sprache-Header, Abgleich Konto/Gerät (assets/konto.js), Profil-Schalter und Namensschutz
// (Namen von Spielern und Konten, die zufällig Wörterbuchschlüssel sind, bleiben beim Übersetzen unberührt).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { seite } from './sprache-attrappe.mjs';
import { inlineSkripte, funktion, konstante, lies } from './hilfe.mjs';

const fluss = async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setImmediate(r)); };

// ---------- konto.js mit gemockter API ----------
function ladeKonto({ sprache = { aktuell: 'de' }, speicher = {}, antworten = { statistik: {}, einstellungen: {} }, statusse = {}, wirft = [], protokoll = 'https:', pfad = '/' } = {}) {
  const ls = { ...speicher }, aufrufe = [], gesetzt = [];
  const antwort = (j, status) => ({ ok: status < 400, status, type: 'basic', headers: { get: () => 'application/json' }, json: async () => j });
  const fenster = { addEventListener() {}, localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); }, removeItem: (k) => { delete ls[k]; } } };
  if (sprache) fenster.Sprache = { ...sprache, setze: (c) => gesetzt.push(c) };
  const ctx = {
    window: fenster, location: { protocol: protokoll, pathname: pfad, search: '' }, localStorage: fenster.localStorage,
    document: { readyState: 'complete', addEventListener() {}, createElement: () => ({ classList: { add() {} }, setAttribute() {}, appendChild() {} }) }, crypto: {}, console, setTimeout: () => 0, clearTimeout() {},
    fetch: async (url, init = {}) => {
      aufrufe.push({ url: String(url), methode: init.method, headers: init.headers || {}, body: init.body });
      if (wirft.some((p) => String(url).includes(p))) throw new TypeError('Netz weg');
      const k = Object.keys(antworten).find((p) => String(url).includes(p));
      return antwort(k ? antworten[k] : {}, k ? (statusse[k] || 200) : 404);
    },
  };
  vm.createContext(ctx);
  vm.runInContext(lies('assets/konto.js'), ctx, { filename: 'assets/konto.js' });
  return { Konto: fenster.Konto, ls, aufrufe, gesetzt, fenster };
}
const puts = (a) => a.filter((x) => x.url.endsWith('ich/sprache'));

test('X-Sprache: jede Anfrage an /api/ trägt den Code der Seite (en, de)', async () => {
  for (const code of ['en', 'de']) {
    const { Konto, aufrufe } = ladeKonto({ sprache: { aktuell: code } });
    await Konto._anfrage('GET', 'statistik');
    await Konto._anfrage('PUT', 'einstellungen/x01', { a: 1 });
    await fluss();
    assert.ok(aufrufe.length >= 2);
    for (const a of aufrufe) assert.equal(a.headers['X-Sprache'], code, `${a.methode} ${a.url}`);
  }
});

test('X-Sprache: nur de oder en geht raus (anderer Wert und fehlendes Sprache-Objekt ergeben de)', async () => {
  for (const sprache of [{ aktuell: 'fr' }, { aktuell: undefined }, null]) {
    const { Konto, aufrufe } = ladeKonto({ sprache });
    await Konto._anfrage('GET', 'statistik'); await fluss();
    for (const a of aufrufe) assert.equal(a.headers['X-Sprache'], 'de');
  }
});

test('X-Sprache: auch der Bild-Upload (eigener fetch) sendet den Header', async () => {
  const { Konto, aufrufe } = ladeKonto({ sprache: { aktuell: 'en' }, antworten: { 'ich/bild': { ok: true } } });
  await Konto.bildHochladen({}); await fluss();
  const a = aufrufe.find((x) => x.url.endsWith('ich/bild'));
  assert.equal(a.headers['X-Sprache'], 'en');
});

const ICH = { konto: 'timo', anzeigename: 'Timo' };
const GEWAEHLT_EN = { 'tjdarts.sprache': 'en', 'tjdarts.sprache.quelle': 'profil' };   // Klick im Profil-Schalter

test('Abgleich 1: lokal ausdrücklich gewählt, Konto weicht ab → PUT /ich/sprache, Seite bleibt', async () => {
  const { aufrufe, gesetzt } = ladeKonto({ sprache: { aktuell: 'en' }, speicher: GEWAEHLT_EN, antworten: { '/api/ich': { ...ICH, sprache: 'de' }, 'ich/sprache': { sprache: 'en' } } });
  await fluss();
  const p = puts(aufrufe);
  assert.equal(p.length, 1);
  assert.equal(p[0].methode, 'PUT');
  assert.deepEqual(JSON.parse(p[0].body), { sprache: 'en' });
  assert.equal(p[0].headers['Content-Type'], 'application/json');
  assert.deepEqual(gesetzt, []);
});

test('Abgleich 2b: Gerät übernahm en aus dem Konto, Konto ist jetzt de → Gerät übernimmt de, kein PUT, Merker bleibt weg', async () => {
  const { aufrufe, gesetzt, ls } = ladeKonto({ sprache: { aktuell: 'en' }, speicher: { 'tjdarts.sprache': 'en' }, antworten: { '/api/ich': { ...ICH, sprache: 'de' } } });
  await fluss();
  assert.deepEqual(gesetzt, ['de']);
  assert.equal(puts(aufrufe).length, 0);
  assert.equal(ls['tjdarts.sprache.quelle'], undefined);
});

test('Abgleich 2c: Seite ohne sprache.js (Spielseite) gleicht nie ab: kein PUT, kein Umstellen, X-Sprache aus dem Gerät', async () => {
  for (const [gespeichert, erwartet] of [['en', 'en'], [undefined, 'de']]) {
    const speicher = gespeichert ? { 'tjdarts.sprache': gespeichert, 'tjdarts.sprache.quelle': 'profil' } : {};
    const { Konto, aufrufe, gesetzt } = ladeKonto({ sprache: null, speicher, antworten: { '/api/ich': { ...ICH, sprache: 'en' }, statistik: {} } });
    await fluss(); await Konto._anfrage('GET', 'statistik');
    assert.equal(puts(aufrufe).length, 0, 'kein PUT ' + gespeichert);
    assert.deepEqual(gesetzt, []);
    for (const a of aufrufe) assert.equal(a.headers['X-Sprache'], erwartet, a.url);
  }
});

test('PUT: ein laufender PUT mit demselben Wert wird nicht doppelt gesendet; nach Erfolg ist der Merker weg', async () => {
  const l = ladeKonto({ sprache: { aktuell: 'de' }, speicher: { 'tjkonto.ich': JSON.stringify(ICH) }, antworten: { 'ich/sprache': { sprache: 'en' } } });
  const [a, b] = await Promise.all([l.Konto.spracheSpeichern('en'), l.Konto.spracheSpeichern('en')]);
  assert.equal(puts(l.aufrufe).length, 1);
  assert.deepEqual([a, b], [true, true]);
  assert.equal(l.ls['tjdarts.sprache.quelle'], undefined, 'Konto hat die Wahl');
  await l.Konto.spracheSpeichern('de');
  assert.equal(puts(l.aufrufe).length, 2, 'anderer Wert geht raus');
});

test('PUT: Klick im Profil merkt die Wahl, bis das Konto sie hat (429 behält den Merker)', async () => {
  const l = ladeKonto({ sprache: { aktuell: 'de' }, speicher: { 'tjkonto.ich': JSON.stringify(ICH) }, antworten: { 'ich/sprache': {} }, statusse: { 'ich/sprache': 429 } });
  assert.equal(await l.Konto.spracheSpeichern('en'), false);
  assert.equal(l.ls['tjdarts.sprache.quelle'], 'profil');
});

test('Abgleich 2: nichts gewählt, Konto hat andere Sprache → Seite übernimmt sie (Sprache.setze), kein PUT', async () => {
  const { aufrufe, gesetzt } = ladeKonto({ sprache: { aktuell: 'en' }, antworten: { '/api/ich': { ...ICH, sprache: 'de' } } });
  await fluss();
  assert.deepEqual(gesetzt, ['de']);
  assert.equal(puts(aufrufe).length, 0);
});

test('Abgleich: Konto ohne gewählte Sprache (null) lässt das Gerät in Ruhe: kein Umstellen, kein PUT', async () => {
  for (const aktuell of ['en', 'de']) {
    const { aufrufe, gesetzt, ls } = ladeKonto({ sprache: { aktuell }, antworten: { '/api/ich': { ...ICH, sprache: null } } });
    await fluss();
    assert.deepEqual(gesetzt, [], aktuell);
    assert.equal(puts(aufrufe).length, 0, aktuell);
    assert.equal(ls['tjdarts.sprache'], undefined, aktuell);
  }
});

test('Abgleich: Konto ohne Sprache (null), Gerät ausdrücklich gewählt → PUT, kein Umstellen', async () => {
  const { aufrufe, gesetzt } = ladeKonto({ sprache: { aktuell: 'en' }, speicher: GEWAEHLT_EN, antworten: { '/api/ich': { ...ICH, sprache: null }, 'ich/sprache': { sprache: 'en' } } });
  await fluss();
  assert.equal(puts(aufrufe).length, 1);
  assert.deepEqual(JSON.parse(puts(aufrufe)[0].body), { sprache: 'en' });
  assert.deepEqual(gesetzt, []);
});

test('Abgleich: auf Spielseiten nie neu laden, die Kontosprache wird nur gespeichert und gilt ab dem nächsten Aufruf', async () => {
  for (const pfad of ['/x01', '/x01.html', '/cricket', '/100darts', '/t20.html', '/61', '/party']) {
    const { aufrufe, gesetzt, ls } = ladeKonto({ sprache: { aktuell: 'en' }, pfad, antworten: { '/api/ich': { ...ICH, sprache: 'de' } } });
    await fluss();
    assert.deepEqual(gesetzt, [], pfad + ': kein Sprache.setze (würde neu laden)');
    assert.equal(ls['tjdarts.sprache'], 'de', pfad + ': gespeichert');
    assert.equal(puts(aufrufe).length, 0, pfad);
  }
  for (const pfad of ['/', '/index', '/profil', '/login', '/index.html']) {
    const { gesetzt } = ladeKonto({ sprache: { aktuell: 'en' }, pfad, antworten: { '/api/ich': { ...ICH, sprache: 'de' } } });
    await fluss();
    assert.deepEqual(gesetzt, ['de'], pfad + ': Seiten ohne Spiel übernehmen sofort');
  }
});

test('Abgleich 3: PUT bekommt 429 → still, Sprache bleibt lokal, nichts wird umgestellt', async () => {
  const { Konto, aufrufe, gesetzt, ls } = ladeKonto({ sprache: { aktuell: 'en' }, speicher: GEWAEHLT_EN,
    antworten: { '/api/ich': { ...ICH, sprache: 'de' }, 'ich/sprache': { fehler: 'Zu viele Anfragen.' } }, statusse: { 'ich/sprache': 429 } });
  await fluss();
  assert.equal(puts(aufrufe).length, 1);
  assert.deepEqual(gesetzt, []);
  assert.equal(ls['tjdarts.sprache'], 'en');
  assert.equal((await Konto.ich()).sprache, 'de', 'ich() läuft normal weiter');
  assert.equal(Konto.status, 'online', '429 macht niemanden abgemeldet');
});

test('Abgleich 3b: Netzfehler beim PUT → still', async () => {
  const { aufrufe, gesetzt } = ladeKonto({ sprache: { aktuell: 'en' }, speicher: GEWAEHLT_EN, antworten: { '/api/ich': { ...ICH, sprache: 'de' } }, wirft: ['ich/sprache'] });
  await fluss();
  assert.equal(puts(aufrufe).length, 1);
  assert.deepEqual(gesetzt, []);
});

test('Abgleich: gleiche Sprache oder unbekannter Wert → nichts passiert', async () => {
  for (const konto of ['en', 'fr', undefined]) {
    const { aufrufe, gesetzt } = ladeKonto({ sprache: { aktuell: 'en' }, speicher: GEWAEHLT_EN, antworten: { '/api/ich': { ...ICH, sprache: konto } } });
    await fluss();
    assert.equal(puts(aufrufe).length, 0, String(konto));
    assert.deepEqual(gesetzt, []);
  }
});

test('Abgleich: ohne speicherbare Wahl (Privatmodus) keine Übernahme, sonst Neuladeschleife', async () => {
  const l = ladeKonto({ sprache: { aktuell: 'en' }, antworten: { '/api/ich': { ...ICH, sprache: 'de' } } });
  l.fenster.localStorage.setItem = () => { throw new Error('voll'); };
  await l.Konto.ich(true); await fluss();
  assert.deepEqual(l.gesetzt, []);
});

test('Profil-Schalter: spracheSpeichern sendet PUT, ohne Anmeldung nichts', async () => {
  const an = ladeKonto({ sprache: { aktuell: 'de' }, speicher: { 'tjkonto.ich': JSON.stringify(ICH) }, antworten: { 'ich/sprache': { sprache: 'en' } } });
  assert.equal(await an.Konto.spracheSpeichern('en'), true);
  const p = puts(an.aufrufe).at(-1);
  assert.deepEqual(JSON.parse(p.body), { sprache: 'en' });
  const aus = ladeKonto({ sprache: { aktuell: 'de' } });
  assert.equal(await aus.Konto.spracheSpeichern('en'), false);
  assert.equal(puts(aus.aufrufe).length, 0);
});

// Der echte Klick-Handler aus profil.html: erst PUT (höchstens SPRACHE_WARTE_MS), dann Sprache.setze
function schalterHandler(speichern) {
  const skript = inlineSkripte(lies('profil.html')).find((s) => s.code.includes("$('sprachWahl').onclick")).code;
  const wartezeit = skript.match(/const SPRACHE_WARTE_MS=[^;]+;/)[0];
  const von = skript.indexOf("$('sprachWahl').onclick="), bis = skript.indexOf('Sprache.setze(code) };', von) + 'Sprache.setze(code) };'.length;
  const gesetzt = [], timer = [], gruppe = { onclick: null };
  const ctx = { Konto: { spracheSpeichern: speichern }, Sprache: { setze: (c) => gesetzt.push(c) }, setTimeout: (f, ms) => timer.push({ f, ms }), Promise };
  vm.createContext(ctx);
  vm.runInContext(`const $=()=>G;${wartezeit}\n${skript.slice(von, bis)}`, Object.assign(ctx, { G: gruppe }));
  const klick = (code) => gruppe.onclick({ target: { closest: () => ({ dataset: { sprache: code } }) } });
  return { klick, gesetzt, timer };
}
test('Profil-Schalter: Klick speichert im Konto und stellt danach um', async () => {
  const aufgerufen = [];
  const h = schalterHandler(async (c) => { aufgerufen.push(c); return true; });
  await h.klick('en'); await fluss();
  assert.deepEqual(aufgerufen, ['en']);
  assert.deepEqual(h.gesetzt, ['en']);
});
test('Profil-Schalter: hängt das Konto, wartet die Seite höchstens SPRACHE_WARTE_MS; wirft es, wird trotzdem umgestellt', async () => {
  const h = schalterHandler(() => new Promise(() => {}));
  const l = h.klick('en'); await fluss();
  assert.deepEqual(h.gesetzt, [], 'noch am Warten');
  assert.ok(h.timer.some((t) => t.ms === 1500));
  h.timer.find((t) => t.ms === 1500).f(); await l; await fluss();
  assert.deepEqual(h.gesetzt, ['en']);
  const w = schalterHandler(async () => { throw new Error('x'); });
  await w.klick('de'); await fluss();
  assert.deepEqual(w.gesetzt, ['de']);
});

// ---------- Namensschutz: Spieler „ALLES“ bleibt auf Englisch „ALLES“ ----------
const enSeite = () => { const s = seite({ sprachen: ['en-US'] }); s.laden('sprache.js'); s.laden('sprache-en.js'); s.domGeladen(); return s; };
const NAMEN = ['ALLES', 'AUS', 'ADMIN', 'ANLEGEN', 'ANNEHMEN'];

test('Walker-Gegenprobe: ein Name ohne Schutz wird mitübersetzt, mit data-t-aus nicht', async () => {
  const s = enSeite();
  s.html_('<span>ALLES</span><span data-t-aus>ALLES</span><b data-t-aus><i>ANLEGEN</i></b>');
  await s.mikro();
  assert.deepEqual(s.body.childNodes.map((k) => k.textContent), ['ALL', 'ALLES', 'ANLEGEN']);
});

test('Profil: Spielerliste und Spieldetail zeigen Namen wie ALLES, AUS, ADMIN unverändert', async () => {
  const skript = inlineSkripte(lies('profil.html')).find((x) => x.code.includes('function spieleZeigen')).code;
  const s = enSeite();
  const el = {}; for (const id of ['spiele', 'spT', 'spInhalt', 'mehr']) { el[id] = s.ctx.document.createElement('div'); s.body.appendChild(el[id]); }
  s.ctx.EL = el; s.ctx.Konto = { baender: () => [] };
  const ergLabel = skript.match(/const ERG_LABEL=\{[\s\S]*?\};/)[0];
  const code = `const $=id=>EL[id]; let konto=''; const ICH={konto:'timo',geraet:false};\n${konstante(skript, 'esc')}\n${konstante(skript, 'komma')}\n${konstante(skript, 'datum')}\nconst spielName=g=>String(g||'').toUpperCase();\n${ergLabel}\n${funktion(skript, 'spieleZeigen')}\n${funktion(skript, 'detailZeigen')}\n({spieleZeigen,detailZeigen})`;
  const { spieleZeigen, detailZeigen } = vm.runInContext(code, s.ctx);
  const spieler = NAMEN.map((name, i) => ({ name, konto: i ? null : 'timo', ergebnis: { darts: 9, punkte: 180, sieg: i === 0 } }));
  const spiel = { id: 'a1', start: 1e12, ende: 1.0001e12, spiel: 'x01', modus: '501', spieler, wuerfe: [], aufnahmen: [], gesendet_von: 'timo' };
  spieleZeigen([spiel]); detailZeigen(spiel); await s.mikro();
  const liste = el.spiele.textContent, detail = el.spInhalt.textContent;
  for (const n of NAMEN) { assert.ok(liste.includes(n), `Liste: ${n}`); assert.ok(detail.includes(n), `Detail: ${n}`); }
  assert.ok(liste.includes('ALLES · AUS · ADMIN · ANLEGEN · ANNEHMEN'), liste);
  assert.ok(detail.includes('WINS') || detail.includes('WIN'), `echte UI-Texte werden übersetzt: ${detail}`);
});

test('Profil: Quelltext markiert alle Stellen, die Konto- und Spielernamen setzen', () => {
  const seite_ = lies('profil.html');
  for (const id of ['wer', 'pSpitz', 'pVoll', 'pKonto', 'abName']) assert.match(seite_, new RegExp(`id="${id}"[^>]*data-t-aus`), id);
  assert.match(seite_, /<option value="\$\{esc\(k\.name\)\}" data-t-aus>\$\{esc\(k\.anzeigename\.toUpperCase\(\)\)\}<\/option>/, 'Kontenwahl');
  assert.match(seite_, /<option value="\$\{esc\(k\.name\)\}" data-t-aus>\$\{esc\(k\.anzeigename\)\} \(/, 'Zuordnung');
});

test('Caller-Auswahl: Name eigener Stimmen, Anbieter und Lizenz bleiben unübersetzt, die Oberfläche wird englisch', async () => {
  const s = enSeite();
  s.ctx.CALLER_EIGEN = { PFLICHT: new Array(186), OPTIONAL: new Array(32), GRENZEN: { eintraege: 400, anzahl: 10, caller: 1, datei: 1 } };
  s.laden('caller-wahl.js');
  const box = s.ctx.document.createElement('div'); s.body.appendChild(box);
  const eigen = [{ id: 'eigen-1', eigen: true, name: 'ALLES', pflicht: 186, bytes: 3.4 * 1024 * 1024, ansagen: {} }, { id: 'eigen-2', eigen: true, name: 'AUS', pflicht: 12, bytes: 1e6, ansagen: {} }];
  const server = [{ id: 'en-GB-Brian-Male', stimme: 'Brian', sprache: 'en-GB', anbieter: 'anmelden', lizenz: 'ANNEHMEN', ansagen: 186 }];
  const k = { gewaehlt: () => '', eigene: () => eigen, liste: () => Promise.resolve(server), eigeneLaden: () => Promise.resolve(), aktualisieren: async () => {}, waehle() {}, probe() {},
    sprache: (c) => `${s.sprache().t('ENGLISCH')} (UK)` };
  s.ctx.CALLER_WAHL.bauen(box, k); await s.mikro(); await fluss(); await s.mikro();
  const t = box.textContent;
  assert.ok(t.includes('ALLES') && t.includes('ANNEHMEN') && t.includes('Anmelden'), t);
  assert.ok(!/ALL\b(?!ES)/.test(t) && !t.includes('ACCEPT') && !t.includes('Log in'), `Namen wurden mitübersetzt: ${t}`);
  for (const en of ['INCLUDED', 'CUSTOM · THIS DEVICE ONLY', 'UPLOAD YOUR OWN CALLER', 'ZIP OR FOLDER', 'OFF', 'No caller', '3.4 MB']) assert.ok(t.includes(en), `fehlt ${en}: ${t}`);
  for (const de of ['MITGELIEFERT', 'EIGENEN CALLER HOCHLADEN', 'ZIP ODER ORDNER', 'Kein Caller', 'EIGENE ·']) assert.ok(!t.includes(de), `deutscher Rest ${de}`);
});

test('Konto: Avatar-Initialen sind vom Übersetzen ausgenommen', () => {
  const s = enSeite();
  s.ctx.location.protocol = 'file:'; s.ctx.location.pathname = '/';
  s.laden('konto.js');
  const a = s.ctx.document.createElement('span');
  s.ctx.Konto.avatar(a, { name: 'x', anzeigename: 'Alex Test' });
  assert.equal(a.textContent, 'AT');
  assert.ok(a.hasAttribute('data-t-aus'));
});

// ---------- Rückfall ohne sprache.js (Spielseiten): alles bleibt deutsch, nichts wirft ----------
const ohneSprache = () => seite({ sprachen: ['en-US'] });   // sprache.js wird nicht geladen

test('Caller-Auswahl ohne window.Sprache: Liste mit Server- und eigener Stimme rendert, deutsch, mit Zahlen (mb) und Vorgabenamen', async () => {
  const s = ohneSprache();
  assert.equal(s.sprache(), undefined);
  s.ctx.CALLER_EIGEN = { PFLICHT: new Array(186), OPTIONAL: new Array(32), GRENZEN: { eintraege: 400, anzahl: 10, caller: 1, datei: 1 } };
  s.laden('caller-wahl.js');
  const box = s.ctx.document.createElement('div'); s.body.appendChild(box);
  const eigen = [{ id: 'eigen-1', eigen: true, name: 'Eigener Caller', pflicht: 186, bytes: 3.4 * 1024 * 1024, ansagen: {} }];
  const server = [{ id: 'en-GB-Brian-Male', stimme: 'Brian', sprache: 'en-GB', anbieter: 'Piper', lizenz: 'MIT', ansagen: 186, bytes: 1024 * 1024 }];
  const k = { gewaehlt: () => '', eigene: () => eigen, liste: () => Promise.resolve(server), eigeneLaden: () => Promise.resolve(), aktualisieren: async () => {}, waehle() {}, probe() {}, sprache: () => 'ENGLISCH (UK)' };
  s.ctx.CALLER_WAHL.bauen(box, k); await s.mikro(); await fluss(); await s.mikro();
  const t = box.textContent;
  for (const de of ['MITGELIEFERT', 'Kein Caller', 'BRIAN', 'Eigener Caller', '3,4 MB', 'EIGENEN CALLER HOCHLADEN']) assert.ok(t.includes(de) || t.toUpperCase().includes(de.toUpperCase()), `fehlt ${de}: ${t}`);
});

test('Caller-Auswahl: der gespeicherte Vorgabename „Eigener Caller“ wird erst bei der Anzeige übersetzt', async () => {
  const s = enSeite();
  s.ctx.CALLER_EIGEN = { PFLICHT: new Array(186), OPTIONAL: new Array(32), GRENZEN: { eintraege: 400, anzahl: 10, caller: 1, datei: 1 } };
  s.laden('caller-wahl.js');
  const box = s.ctx.document.createElement('div'); s.body.appendChild(box);
  const eigen = [{ id: 'eigen-1', eigen: true, name: 'Eigener Caller', pflicht: 186, bytes: 1e6, ansagen: {} }, { id: 'eigen-2', eigen: true, name: 'Mein Caller', pflicht: 186, bytes: 1e6, ansagen: {} }];
  const k = { gewaehlt: () => '', eigene: () => eigen, liste: () => Promise.resolve([]), eigeneLaden: () => Promise.resolve(), aktualisieren: async () => {}, waehle() {}, probe() {}, sprache: () => '' };
  s.ctx.CALLER_WAHL.bauen(box, k); await s.mikro(); await fluss(); await s.mikro();
  const t = box.textContent;
  assert.ok(t.includes('Custom caller'), t);
  assert.ok(t.includes('Mein Caller'), 'frei vergebener Name bleibt');
  assert.ok(!t.includes('Eigener Caller'));
});

test('caller-eigen.js speichert den deutschen Schlüssel (Name leer → „Eigener Caller“)', () => {
  const s = enSeite();
  s.laden('caller-eigen.js');
  assert.equal(s.ctx.CALLER_EIGEN.name('  '), 'Eigener Caller');
  assert.equal(s.ctx.CALLER_EIGEN.name('Mein Caller.zip'), 'Mein Caller');
});

test('Jeder geänderte Skript-Rückfall kennt alle benutzten Methoden (t mit Platzhaltern, zahl, datum, aktuell, setze)', () => {
  for (const d of ['caller', 'caller-wahl', 'caller-eigen', 'spieler-neu', 'td-frage', 'erkennung', 'online', 'auswahl']) {
    const q = lies(`assets/${d}.js`);
    const benutzt = new Set([...q.matchAll(/\bSprache\.([a-z]+)/g)].map((m) => m[1]));
    const s = ohneSprache();
    const geladen = vm.runInContext(`(() => { try { ${d === 'auswahl' ? '' : ''} return typeof window.Sprache; } catch (e) { return 'x'; } })()`, s.ctx);
    assert.equal(geladen, 'undefined');
    const fb = q.match(/const Sprache = [^\n]*\n?[^\n]*;\n/)[0];
    const obj = vm.runInNewContext(`(typeof window === 'object' && window.Sprache) || ${fb.replace(/^const Sprache = (\(typeof window === 'object' && window\.Sprache\) \|\| |window\.Sprache \|\| )/, '').replace(/;\s*$/, '')}`, { window: {}, Intl });
    for (const m of benutzt) assert.equal(typeof obj[m] === 'function' || (m === 'aktuell' && obj[m] === 'de'), true, `${d}: Rückfall ohne ${m}`);
    assert.equal(obj.t('{n} von {max}', { n: 1, max: 2 }), '1 von 2', `${d}: Platzhalter`);
  }
});

// ---------- Namensschutz in online.js (Warte-Dialog) und spieler-neu.js ----------
const warteDialog = async (name) => {
  const s = enSeite();
  const eingefuegt = [];
  s.ctx.location.protocol = 'https:';
  s.ctx.fetch = (url) => {
    if (!String(url).endsWith('/einladen')) return new Promise(() => {});   // Ereignis-Abfrage bleibt offen, wie ein Long-Poll
    const j = { id: 'm1', einstellungen: { start: 501, legs: 1, sets: 1, ausgang: 'double', eingang: 'straight' }, ereignis_nr: 0 };
    return Promise.resolve({ ok: true, status: 200, json: async () => j, headers: { get: () => 'application/json' } });
  };
  s.ctx.addEventListener = () => {}; s.ctx.setTimeout = (f) => { eingefuegt.push(f); return 1; };
  s.laden('online.js');
  s.ctx.Online.einladen(name, name);
  await fluss();
  return s;
};
for (const name of ['OK', 'ALLES', 'ADMIN']) {
  test(`Online: Warte-Dialog zeigt den Namen „${name}“ unübersetzt, der Rest ist englisch`, async () => {
    const s = await warteDialog(name);
    await s.mikro();
    const dlg = s.html.getElementById('onlDlg');
    assert.ok(dlg, 'Dialog da');
    const t = dlg.textContent;
    assert.ok(t.includes(name), t);
    assert.ok(t.includes('Waiting') && t.includes('CANCEL'), t);
    assert.ok(!/Warte|ABBRECHEN/.test(t), t);
    if (name === 'OK') assert.ok(/Waiting\s*for OK/.test(t), 'der Name OK bleibt OK: ' + t);
    if (name === 'ALLES') assert.ok(/for ALLES/.test(t) && !/for ALL\b/.test(t), t);
  });
}

test('Spieler hinzufügen: Mitspielername wie „ALLES“ oder „OK“ in der Warnung bleibt unübersetzt', async () => {
  for (const name of ['ALLES', 'OK']) {
    const s = enSeite();
    s.ctx.Konto = { aktiv: true, ich: async () => ({ konto: 'timo' }), loginLink: () => '/login', gast: { code: async () => ({ code: '123456789', gueltig_s: 180 }), status: async () => ({ gast: { name: 'x', anzeigename: name }, kontenFehler: true }) } };
    s.laden('spieler-neu.js');
    s.ctx.SpielerNeu.oeffnen({ mitKonto() {}, ohneKonto() {} });
    // LOKAL → MIT KONTO: Kacheln liegen im Panel; die zweite ruft codeAnsicht
    const schleier = s.html.getElementById('snSchleier');
    assert.ok(schleier);
    const kacheln = []; const sammle = (n) => { if (n.nodeType === 1) { if (n.tagName === 'BUTTON') kacheln.push(n); n.childNodes.forEach(sammle); } };
    sammle(schleier);
    const mit = kacheln.find((b) => /WITH ACCOUNT/.test(b.textContent));
    assert.ok(mit, kacheln.map((b) => b.textContent).join('|'));
    mit.onclick ? mit.onclick({}) : mit._klick && mit._klick();
    for (let i = 0; i < 5; i++) await fluss();
    for (const f of s.timer.splice(0)) await f.f();
    for (let i = 0; i < 5; i++) await fluss();
    await s.mikro();
    const t = schleier.textContent;
    assert.ok(t.includes(`${name} is playing`), `Name bleibt: ${t}`);
  }
});

test('Online: eingehende Einladung zeigt den Absendernamen allein im Feld (OK, ALLES, ANNEHMEN) unübersetzt, die Knöpfe englisch', async () => {
  for (const name of ['OK', 'ALLES', 'ANNEHMEN']) {
    const s = enSeite();
    const zeit = [], beiLaden = [];
    s.ctx.location.protocol = 'https:'; s.ctx.addEventListener = (t, f) => beiLaden.push(f); s.ctx.setTimeout = (f) => { zeit.push(f); return 1; };
    s.ctx.fetch = (url) => Promise.resolve({ ok: true, status: 200, headers: { get: () => 'application/json' },
      json: async () => ({ eingehend: [{ id: 'e1', von: { anzeigename: name }, einstellungen: { start: 501, legs: 1, sets: 0 } }] }) });
    s.laden('online.js');
    beiLaden.forEach((f) => f());   // load: plant pruefen()
    for (const f of zeit.splice(0)) f();   // pruefen() nach dem Laden
    await fluss(); await s.mikro();
    const dlg = s.html.getElementById('onlDlg');
    assert.ok(dlg, 'Dialog da');
    const feld = dlg.querySelector('.o-name');
    assert.equal(feld.textContent, name, 'Name bleibt: ' + dlg.textContent);
    assert.ok(/DECLINE/.test(dlg.textContent) && /ACCEPT/.test(dlg.textContent), dlg.textContent);
  }
});
