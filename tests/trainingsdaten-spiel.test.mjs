// Training data in the game, at first only x01.html: for every turn of a player with consent the page fetches for each detected dart
// the three camera images of the external recognition (/api/img/cams/{i}?throw=n) and uploads them with the recognition result and final result (POST /api/trainingsdaten).
// The real page code including assets/trainingsdaten.js is tested (tests/seite-lauf.mjs, dummy DOM); only fetch (external recognition and API) is the dummy.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const ENDE = `\n;globalThis.__T={ get G(){return G}, get D(){return D}, get BOTS(){return BOTS}, set kamWuerfe(v){kamWuerfe=v}, set boardDa(v){boardDa=v}, bmZustand, bmUebernehmen, aufnahmeEnde, korrigieren, zurueck, dart, spielGehtLos, tdStart, kam, boardAnzeige, pStat, P, neuerBot, naechster, get runde(){return runde} };`;
const wurf = (name, number, multiplier, x = 0.1, y = 0.2) => ({ segment: { name, number, bed: 'Triple', multiplier }, coords: { x, y } });
const T20 = wurf('T20', 20, 3), S5 = wurf('S5', 5, 1), S1 = wurf('S1', 1, 1);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });
const fluss = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const JPEG = Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 0xFF, 0xD9]);

const antwort = (status, daten, kopf = {}) => ({ ok: status < 400, status, type: 'basic', headers: { get: (k) => (/content-type/i.test(k) ? (daten !== undefined ? 'application/json' : '') : kopf[k.toLowerCase()] ?? null) }, json: async () => daten });
const bild = () => ({ ok: true, status: 200, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => JPEG.buffer.slice(0) });

// opt: an = consent of the own account, post = reply to POST /api/trainingsdaten (number or a function that throws); gast, bot, fremd attach a profile or a bot
async function start({ an = true, post = 201, gast = false, bot = false, fremd = false, speichern = false } = {}) {
  const kopf = { hidden: true }, strich = { hidden: true };
  const elemente = { kopfTd: element(kopf), kopfTdTr: element(strich) };
  const speicher = { 'tjkonto.ich': JSON.stringify({ konto: 'tom', anzeigename: 'Tom' }), 'tjkonto.zuordnung': JSON.stringify({ gast: 'gast1' }) };
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE, elemente, speicher,
    vorher: speichern ? (f) => vm.runInContext(lies('assets/spielstand.js'), f, { filename: 'assets/spielstand.js' }) : null });
  const { T, fenster } = s;
  const log = { bilder: [], posts: [], gets: [], warn: [] };
  fenster.btoa = btoa;
  fenster.console = { warn: (...a) => log.warn.push(a.join(' ')), log() {}, error() {} };
  fenster.fetch = async (url, init = {}) => {
    const u = String(url), m = init.method || 'GET';
    if (u.includes('/api/img/cams/')) { log.bilder.push(u); return bild(); }
    if (u.endsWith('/api/ich')) return antwort(200, { konto: 'tom', anzeigename: 'Tom' });
    if (u.endsWith('/api/ich/trainingsdaten')) { log.gets.push(u); return antwort(200, { an, seit: 1, fassung: 1, anzahl: 0 }); }
    if (u.endsWith('/api/trainingsdaten') && m === 'POST') {
      log.posts.push(JSON.parse(init.body));
      if (typeof post === 'function') return post(log.posts.length);
      return antwort(post, post < 400 ? { id: log.posts.length } : { fehler: 'x' });
    }
    return antwort(404);
  };
  vm.runInContext(lies('assets/trainingsdaten.js'), fenster, { filename: 'assets/trainingsdaten.js' });
  if (gast) T.D.profile.push({ name: 'Gast' });
  if (fremd) T.D.profile.push({ name: 'Fremd' });
  if (bot) T.BOTS.push(T.neuerBot(50));
  await fluss();   // the page start checks the board with the dummy from before (not found): only afterwards "connect" the board
  T.boardDa = true;
  T.bmUebernehmen(zustand([]));
  return { s, T, fenster, log, kopf, strich };
}
const beginnen = async (t, mit, starter = 0) => {
  t.T.D.mit.splice(0, t.T.D.mit.length, ...mit);
  t.T.tdStart();
  await fluss();
  t.T.spielGehtLos(starter);
  await fluss();
};
const aufnahme = async (t, wuerfe) => { t.T.kamWuerfe = 0; t.T.bmZustand(zustand(wuerfe)); await fluss(); };
// Finished visits wait (an undo can still take them back); a new game or the end of the game releases them.
const neuesSpiel = async (t) => { t.fenster.TD.matchStart(); await fluss(); };
const nurEnde = async (t) => { t.T.aufnahmeEnde(true); await fluss(); };
const ende = async (t) => { await nurEnde(t); await neuesSpiel(t); };
// Runs the timers with which the page script notices that the game is over
const spielendePruefen = async (t) => { t.s.timer.filter((x) => !x.aus && x.f.name === 'beobachten').forEach((x) => x.f()); await fluss(); };
const zurueckTaste = async (t) => { t.s.klick('btnUndo'); await fluss(); };
const dekodiert = (b64) => Uint8Array.from(Buffer.from(b64, 'base64'));

test('Einwilligung an: 3 Erkennungs-Würfe geben 9 Bildabrufe mit throw=1..3 und 3 POSTs mit richtigem bm und final', async () => {
  const t = await start(); await beginnen(t, [0]);
  assert.equal(t.log.gets.length, 1, 'Einwilligung des eigenen Kontos wird per GET /ich/trainingsdaten geholt');
  await aufnahme(t, [T20, T20, T20]);
  assert.equal(t.log.bilder.length, 9, '3 Kameras je Dart');
  for (let n = 1; n <= 3; n++) {
    const urls = t.log.bilder.filter((u) => u.includes('throw=' + n + '&'));
    assert.deepEqual(urls.map((u) => u.match(/cams\/(\d)\?/)[1]).sort(), ['0', '1', '2'], 'Kameras 0..2 für Wurf ' + n);
    assert.ok(urls.every((u) => u.startsWith('http://localhost:3180/api/img/cams/') && u.includes('width=1280&height=720')), urls[0]);
  }
  assert.equal(t.log.posts.length, 0, 'hochgeladen wird erst am Ende der Aufnahme');
  await ende(t);
  assert.equal(t.log.posts.length, 3);
  t.log.posts.forEach((p, i) => {
    assert.equal(p.wurf_nr, i + 1);
    assert.equal(p.spieler, 'tom');
    assert.match(p.spiel, /^[a-z0-9]{1,20}$/);
    assert.equal(p.korrigiert, false);
    assert.equal(p.bm.length, 1); assert.equal(p.final.length, 1);
    assert.deepEqual([p.bm[0].n, p.bm[0].m], [20, 3]);
    assert.deepEqual([p.final[0].n, p.final[0].m], [20, 3]);
    assert.equal(p.bilder.length, 3);
    p.bilder.forEach((b) => assert.deepEqual([...dekodiert(b).slice(0, 2)], [0xFF, 0xD8]));
  });
  assert.equal(new Set(t.log.posts.map((p) => p.spiel)).size, 1, 'eine Spiel-ID je Match');
  assert.equal(t.T.pStat(t.T.runde[0]).rest, 501 - 180, 'das Spiel selbst zählt unverändert');
});

test('Korrektur: korrigiert=true und final weicht von bm ab, nur beim geänderten Dart', async () => {
  const t = await start(); await beginnen(t, [0]);
  await aufnahme(t, [T20, S5, S1]);
  t.T.korrigieren(1, { n: 19, m: 1 });
  await ende(t);
  assert.equal(t.log.posts.length, 3);
  const [a, b, c] = t.log.posts;
  assert.equal(b.korrigiert, true);
  assert.deepEqual([b.bm[0].n, b.bm[0].m], [5, 1]);
  assert.deepEqual([b.final[0].n, b.final[0].m], [19, 1]);
  assert.equal(a.korrigiert, false); assert.equal(c.korrigiert, false);
});

test('Ohne Einwilligung: kein Bildabruf, kein POST, kein Punkt', async () => {
  const t = await start({ an: false }); await beginnen(t, [0]);
  await aufnahme(t, [T20, T20, T20]); await ende(t);
  assert.equal(t.log.bilder.length, 0);
  assert.equal(t.log.posts.length, 0);
  assert.equal(t.kopf.hidden, true);
  assert.equal(t.strich.hidden, true);
});

test('Spieler ohne Konto: nichts, auch wenn das eigene Konto eingewilligt hat', async () => {
  const t = await start({ fremd: true }); await beginnen(t, [1]);
  await aufnahme(t, [T20, T20, T20]); await ende(t);
  assert.equal(t.log.bilder.length, 0);
  assert.equal(t.log.posts.length, 0);
  assert.equal(t.kopf.hidden, true, 'kein eingewilligter Spieler im Match');
});

test('Bot und Online-Gegner: nichts, nicht einmal ein Bildabruf', async () => {
  const t = await start({ bot: true }); await beginnen(t, [0], 1);   // the bot starts: throws of the board do not belong to it
  assert.equal(t.T.P().bot, true);
  t.T.bmZustand(zustand([T20])); await fluss();
  assert.equal(t.log.bilder.length, 0);
  assert.equal(t.log.posts.length, 0);
  for (const s of [{ name: 'BOT 50+', bot: true, konto: 'tom' }, { name: 'Gegner', fern: true, konto: 'gast1' }]) {
    t.fenster.TD.wurf(s, 1, 0, { n: 20, m: 3, x: 1, y: 2 }); t.fenster.TD.ende(s, [{ n: 20, m: 3 }]);
  }
  await fluss();
  assert.equal(t.log.bilder.length, 0);
  assert.equal(t.log.posts.length, 0);
});

test('403 bei einem Gast: danach nichts mehr für ihn, der eigene Spieler lädt weiter hoch', async () => {
  const t = await start({ gast: true });
  let nr = 0;
  const alt = t.fenster.fetch;
  t.fenster.fetch = async (u, i = {}) => {
    if (String(u).endsWith('/api/trainingsdaten') && i.method === 'POST') { const b = JSON.parse(i.body); t.log.posts.push(b); return b.spieler === 'gast1' ? antwort(403, { fehler: 'x' }) : antwort(201, { id: ++nr }); }
    return alt(u, i);
  };
  await beginnen(t, [0, 1], 1);   // the guest starts
  assert.equal(t.T.P().name, 'Gast');
  await aufnahme(t, [T20, T20, T20]); await ende(t);
  assert.equal(t.log.bilder.length, 9, 'für den Gast wird es einmal versucht');
  assert.equal(t.log.posts.filter((p) => p.spieler === 'gast1').length, 1, 'nach dem 403 gehen die übrigen Darts nicht mehr raus');
  assert.equal(t.kopf.hidden, false, 'Tom ist eingewilligt, der Punkt bleibt');
  assert.equal(t.T.P().name, 'Tom');
  await aufnahme(t, [T20, S5, S1]); await ende(t);
  assert.equal(t.log.posts.filter((p) => p.spieler === 'tom').length, 3);
  assert.equal(t.log.bilder.length, 18);
  const vor = t.log.bilder.length, posts = t.log.posts.length;
  assert.equal(t.T.P().name, 'Gast');
  await aufnahme(t, [T20, T20, T20]); await ende(t);
  assert.equal(t.log.bilder.length, vor, 'für den Gast kein Bildabruf mehr bis zum Neuladen');
  assert.equal(t.log.posts.length, posts);
});

test('Gast mit Freigabe: nach dem ersten 201 zählt er als eingewilligt', async () => {
  const t = await start({ gast: true });
  await beginnen(t, [1], 0);
  assert.equal(t.kopf.hidden, true, 'bis zum ersten Upload ist die Einwilligung des Gastes unbekannt');
  await aufnahme(t, [T20, T20, T20]); await ende(t);
  assert.equal(t.log.posts.length, 3);
  assert.ok(t.log.posts.every((p) => p.spieler === 'gast1'));
  assert.equal(t.kopf.hidden, false);
});

for (const [name, post] of [['507', 507], ['503', 503], ['Netzfehler', () => { throw new TypeError('netz'); }], ['500', 500], ['413', 413]]) {
  test(`Upload-Fehler (${name}) stört das Spiel nicht: Stand stimmt, kein zweiter Versuch`, async () => {
    const t = await start({ post }); await beginnen(t, [0]);
    await aufnahme(t, [T20, T20, T20]); await ende(t);
    assert.equal(t.T.pStat(t.T.runde[0]).rest, 501 - 180);
    assert.equal(t.T.P().name, 'Tom');
    assert.equal(t.log.posts.length >= 1 && t.log.posts.length <= 3, true);
    const erste = t.log.posts.length;
    await fluss();
    assert.equal(t.log.posts.length, erste, 'nie erneut versuchen');
    await aufnahme(t, [S5, S5, S5]); await ende(t);
    assert.equal(t.T.pStat(t.T.runde[0]).rest, 501 - 180 - 15);
    const laut = ['500', '413'].includes(name) ? 1 : 0;
    assert.equal(t.log.warn.length, laut, laut ? 'einmal je Sitzung in die Konsole' : 'still');
  });
}

// N-B: A 429 with a short Retry-After (rate limit, decode slot busy) does not discard the images right away: at most three attempts per dart.
// The wait is a setTimeout whose callback is the native resolve of a Promise; the page's dummy collects timers, only these run here.
const zu429 = (retry) => () => antwort(429, { fehler: 'x' }, retry === undefined ? {} : { 'retry-after': String(retry) });
const nativ = (x) => /\[native code\]/.test(Function.prototype.toString.call(x.f));
const wartezeiten = (t) => t.s.timer.filter(nativ).map((x) => x.ms);
async function warteEin(t) { await fluss(); const alle = t.s.timer.splice(0), los = alle.filter(nativ); t.s.timer.push(...alle.filter((x) => !los.includes(x))); los.forEach((x) => x.f()); await fluss(); return los.length; }
test('429 mit kurzem Retry-After: der Upload wird wiederholt und gelingt', async () => {
  const t = await start({ post: (n) => (n === 1 ? zu429(7)() : antwort(201, { id: n })) });
  await beginnen(t, [0]);
  await aufnahme(t, [T20]); await ende(t);
  assert.equal(t.log.posts.length, 1);
  assert.deepEqual(wartezeiten(t), [7000], 'wartet so lange, wie der Server sagt');
  assert.equal(await warteEin(t), 1);
  assert.equal(t.log.posts.length, 2, 'ein Versuch mehr');
  assert.deepEqual(t.log.posts[1], t.log.posts[0], 'dieselben Bilder und Daten');
  assert.equal(t.log.warn.length, 0);
});

test('429: höchstens drei Versuche je Dart, danach still verworfen; das Spiel läuft weiter', async () => {
  const t = await start({ post: zu429(0) });
  await beginnen(t, [0]);
  await aufnahme(t, [T20]); await ende(t);
  for (let i = 0; i < 5; i++) await warteEin(t);
  assert.equal(t.log.posts.length, 3, 'kein vierter Versuch');
  assert.equal(t.T.pStat(t.T.runde[0]).rest, 501 - 60);
  assert.equal(t.log.warn.length, 0, 'still');
});

test('429 ohne Retry-After: Standard 5 Sekunden', async () => {
  const t = await start({ post: zu429() });
  await beginnen(t, [0]);
  await aufnahme(t, [T20]); await ende(t);
  assert.deepEqual(wartezeiten(t), [5000]);
});

test('429 mit langem Retry-After (Tageslimit, Fehlzähler) wird nicht wiederholt', async () => {
  const t = await start({ post: zu429(3600) });
  await beginnen(t, [0]);
  await aufnahme(t, [T20]); await ende(t);
  assert.equal(await warteEin(t), 0);
  assert.equal(t.log.posts.length, 1);
});

test('Punkt: sichtbar bei Einwilligung und verbundenem Board, sonst weg; Titel und Beschriftung', async () => {
  const t = await start(); await beginnen(t, [0]);
  assert.equal(t.kopf.hidden, false);
  assert.equal(t.strich.hidden, false, 'Trennstrich geht mit');
  t.T.boardDa = false; t.T.boardAnzeige();
  assert.equal(t.kopf.hidden, true, 'ohne Board kein Punkt');
  t.T.boardDa = true; t.T.bmUebernehmen(zustand([])); t.T.kam('an', 'BEREIT');
  assert.equal(t.kopf.hidden, false, 'Board wieder da');
  if (process.env.DARTS_WURZEL) return;   // built version is condensed: check texts and CSS only in the source
  const html = lies('x01.html');
  assert.match(html, /id="kopfTd"[^>]*title="Trainingsdaten werden gespeichert"[^>]*aria-label="Trainingsdaten werden gespeichert"/);
  assert.match(html, /<span>DATEN<\/span>/);
});

test('Aufblinken beim erfolgreichen Upload, nicht bei einem Fehler', async () => {
  const gut = await start(); await beginnen(gut, [0]);
  const klassen = [];
  const e = gut.s.elemente.kopfTd;
  e.classList = { add: (k) => klassen.push('+' + k), remove: (k) => klassen.push('-' + k) };
  await aufnahme(gut, [T20, T20, T20]); await ende(gut);
  assert.ok(klassen.includes('+blink'));
  const schlecht = await start({ post: 507 }); await beginnen(schlecht, [0]);
  const k2 = [];
  schlecht.s.elemente.kopfTd.classList = { add: (k) => k2.push('+' + k), remove: (k) => k2.push('-' + k) };
  await aufnahme(schlecht, [T20, T20, T20]); await ende(schlecht);
  assert.ok(!k2.includes('+blink'));
});

test('Puffer: höchstens 3 Darts, nach dem Upload leer (zweite Aufnahme lädt nichts Altes hoch)', async () => {
  const t = await start(); await beginnen(t, [0]);
  await aufnahme(t, [T20, T20, T20]); await ende(t);
  assert.equal(t.log.posts.length, 3);
  await ende(t);   // nothing left in the buffer
  assert.equal(t.log.posts.length, 3);
});

test('Gewinn-Dart wird hochgeladen: Check mit dem ersten Dart, nach OK liegt er im Upload', async () => {
  const t = await start(); await beginnen(t, [0]);
  const sp = t.T.G; sp.startRest = sp.rest = 40;
  await aufnahme(t, [wurf('D20', 20, 2)]);
  assert.equal(t.log.posts.length, 0, 'bis zur Bestätigung nichts');
  vm.runInContext('frageOk()', t.fenster); await fluss();
  await neuesSpiel(t);
  assert.equal(t.log.posts.length, 1, 'der checkende Dart fehlt nicht im Upload');
  assert.deepEqual([t.log.posts[0].final[0].n, t.log.posts[0].final[0].m], [20, 2]);
  assert.equal(t.log.posts[0].wurf_nr, 1);
});

// ---------- An image is never linked to the result of another dart ----------
const D20 = wurf('D20', 20, 2), T19 = wurf('T19', 19, 3);
const MISSED_BY_HAND = { n: 19, m: 1 };
const detect = async (t, list) => { t.T.bmZustand(zustand(list)); await fluss(); };
const byHand = async (t, field) => { t.T.dart({ ...field }); await fluss(); };
const correct = async (t, i, field) => { t.T.korrigieren(i, { ...field }); vm.runInContext('korrOk()', t.fenster); await fluss(); };
const linked = (t) => t.log.posts.map((p) => [p.wurf_nr, p.final[0].n]);
const fresh = async () => { const t = await start(); await beginnen(t, [0]); t.T.kamWuerfe = 0; return t; };

test('undo, then a new detected dart: the visit is not uploaded at all', async () => {
  const t = await fresh();
  await detect(t, [T20]); await detect(t, [T20, S5]);
  t.T.zurueck(); await fluss();
  await detect(t, [T20, S5, S1]);
  await ende(t);
  assert.deepEqual(linked(t), []);
});

test('undo without replacement: the collected images of the visit are dropped', async () => {
  const t = await fresh();
  await detect(t, [T20]); await detect(t, [T20, S5]);
  await zurueckTaste(t);
  await ende(t);
  assert.deepEqual(linked(t), []);
});

test('a dart typed before the next detected one shifts the numbers: nothing is uploaded', async () => {
  const t = await fresh();
  await byHand(t, MISSED_BY_HAND);
  await detect(t, [T19]);
  await ende(t);
  assert.deepEqual(linked(t), []);
});

test('a missed dart entered by hand: a corrected detected dart of that visit is not uploaded', async () => {
  const t = await fresh();
  await detect(t, [S5]);                      // the second dart in the board; the first one was not detected
  await correct(t, 0, { n: 20, m: 3 });         // the player puts the first dart into slot 1 ...
  await byHand(t, { n: 5, m: 1 });            // ... and types the second one
  await ende(t);
  assert.deepEqual(linked(t), []);
});

test('a missed last dart entered by hand: the unchanged detected darts are still uploaded', async () => {
  const t = await fresh();
  await detect(t, [T20]); await detect(t, [T20, S5]);
  await correct(t, 0, { n: 20, m: 1 });         // only the ring differs
  await byHand(t, { n: 1, m: 1 });
  await ende(t);
  assert.deepEqual(linked(t), [[2, 5]]);
});

test('the own detection is sent as source of the throw', async () => {
  const t = await fresh();
  t.fenster.ERK = { aktiv: () => 'opendarts', adresse: () => 'localhost:3200' };
  t.fenster.TD.wurf({ name: 'Tom', eigen: true }, 1, 0, { n: 20, m: 3, x: 1, y: 2 });
  t.fenster.TD.ende({ name: 'Tom' }, [{ n: 20, m: 3 }]);
  await neuesSpiel(t);
  await fluss();
  assert.deepEqual(t.log.posts.map((p) => p.quelle), ['opendarts']);
  assert.ok(t.log.bilder.every((u) => u.startsWith('http://localhost:3200/api/img/cams/')), t.log.bilder[0]);
});

test('a correction in a visit with fewer than three detected darts is not uploaded: it may belong to a missed dart', async () => {
  const t = await fresh();
  await detect(t, [S5]);                      // the second dart in the board; nothing is typed for the first one
  await correct(t, 0, { n: 20, m: 3 });
  await ende(t);
  assert.deepEqual(linked(t), []);
});

const T5 = wurf('T5', 5, 3);

for (const [name, reported, corrections] of [
  ['phantom in the second place', [T20, S5, T19], [[1, { n: 19, m: 3 }], [2, { n: 1, m: 1 }]]],
  ['phantom in the first place', [S5, T20, S1], [[0, { n: 20, m: 3 }]]],
  ['double report followed by another dart', [S5, S5, T19], [[1, { n: 19, m: 3 }]]],
  ['double report at the end', [T20, T19, T19], [[2, { n: 1, m: 1 }]]],
  ['a correction to what the place before had reported', [T20, S5, S1], [[1, { n: 20, m: 3 }]]],
]) {
  test(`shifted reports, ${name}: nothing of the visit is uploaded`, async () => {
    const t = await fresh();
    await detect(t, reported);
    for (const [i, field] of corrections) await correct(t, i, field);
    await ende(t);
    assert.deepEqual(linked(t), []);
  });
}

// Finished visits of the own account, told apart by the segment number
const ME = { name: 'Tom', eigen: true };
const visit = async (t, n) => { t.fenster.TD.wurf(ME, 1, 0, { n, m: 1, x: 1, y: 2 }); t.fenster.TD.ende(ME, [{ n, m: 1 }]); await fluss(); };
const visits = async (t, ...list) => { for (const n of list) await visit(t, n); };
const sent = (t) => t.log.posts.map((p) => p.final[0].n);

test('four finished visits are held back, a fifth releases the oldest', async () => {
  const t = await fresh();
  await visits(t, 1, 2, 3, 4);
  assert.deepEqual(sent(t), []);
  await visit(t, 5);
  assert.deepEqual(sent(t), [1]);
  await visit(t, 6);
  assert.deepEqual(sent(t), [1, 2]);
});

test('visits without collected darts and a second end of a visit push nothing out', async () => {
  const t = await fresh();
  await visits(t, 1, 2, 3, 4);
  for (let i = 0; i < 3; i++) t.fenster.TD.ende({ name: 'Next', bot: true }, []);
  t.fenster.TD.ende(ME, [{ n: 4, m: 1 }]);
  await fluss();
  assert.deepEqual(sent(t), []);
});

for (const [name, undo] of [['button', zurueckTaste], ['key', async (t) => { t.s.taste('Backspace'); await fluss(); }]]) {
  test(`undo after the visit (${name}), corrected and ended again: the first version is never uploaded`, async () => {
    const t = await fresh();
    await detect(t, [T20, S5, S1]);
    await nurEnde(t);
    await undo(t);
    assert.equal(t.T.G.aufnahme.length, 2, 'the finished visit is open again');
    await correct(t, 0, { n: 19, m: 1 });
    await ende(t);
    assert.deepEqual(linked(t), []);
  });
}

for (const [name, undo] of [['button', zurueckTaste], ['key', async (t) => { t.s.taste('Backspace'); await fluss(); }]]) {
  test(`undo (${name}) throws every waiting visit away, not only the last one`, async () => {
    const t = await fresh();
    await visits(t, 1, 2, 3);
    await undo(t);
    await neuesSpiel(t);
    assert.deepEqual(sent(t), []);
  });
}

test('x01: undo by button is saved', async () => {
  const t = await start({ speichern: true }); await beginnen(t, [0]);
  t.T.kamWuerfe = 0;
  await detect(t, [T20, S5, S1]);
  await nurEnde(t);
  const stored = () => JSON.stringify(Object.entries(t.s.ls).map(([k, v]) => [k, v.replace(/"saved":\d+/, '')]));
  const before = stored();
  await zurueckTaste(t);
  assert.notEqual(stored(), before);
});

test('game over releases all waiting visits', async () => {
  const t = await fresh();
  await visits(t, 1, 2, 3);
  await spielendePruefen(t);
  assert.deepEqual(sent(t), [], 'the game is still running');
  vm.runInContext('spielVorbei = true', t.fenster);
  await spielendePruefen(t);
  assert.deepEqual(sent(t), [1, 2, 3]);
});

test('a new game releases all waiting visits, each with the game id it belongs to', async () => {
  const t = await fresh();
  await visits(t, 1, 2);
  await neuesSpiel(t);
  await visit(t, 3);
  await neuesSpiel(t);
  assert.deepEqual(sent(t), [1, 2, 3]);
  const [first, second, third] = t.log.posts.map((p) => p.spiel);
  assert.equal(first, second);
  assert.notEqual(second, third);
});

test('waiting visits are uploaded one after the other', async () => {
  const t = await start({ post: () => new Promise(() => {}) }); await beginnen(t, [0]);
  await visits(t, 1, 2);
  await neuesSpiel(t);
  assert.equal(t.log.posts.length, 1);
});

// The session expires (any request answers 401), later another account logs in on the same page
const logOut = async (t) => {
  const real = t.fenster.fetch;
  t.fenster.fetch = async () => antwort(401, { fehler: 'x' });
  await t.fenster.Konto._anfrage('GET', 'ich').catch(() => {});
  t.fenster.fetch = real;
  await fluss();
};
const logInAsOther = async (t, account = 'other') => {
  const real = t.fenster.fetch;
  t.fenster.fetch = async (u, i = {}) => {
    if (String(u).endsWith('/api/login')) return antwort(200, { konto: account });
    if (String(u).endsWith('/api/ich')) return antwort(200, { konto: account, anzeigename: account });
    return real(u, i);
  };
  await t.fenster.Konto.anmelden(account, 'x', false);
  await fluss();
};

test('logged out: the waiting visits are thrown away', async () => {
  const t = await fresh();
  await visits(t, 1, 2);
  await logOut(t);
  await neuesSpiel(t);
  assert.deepEqual(sent(t), []);
});

test('another account: nothing of the old one is uploaded, the new one is collected', async () => {
  const t = await fresh();
  await visits(t, 1, 2);
  await logOut(t);
  await logInAsOther(t);
  await neuesSpiel(t);
  assert.deepEqual(sent(t), []);
  await visit(t, 3);
  await neuesSpiel(t);
  assert.deepEqual(t.log.posts.map((p) => [p.spieler, p.final[0].n]), [['other', 3]]);
});

test('another account without a logout in between: the waiting visits are thrown away', async () => {
  const t = await fresh();
  await visits(t, 1, 2);
  t.fenster.Konto.ich = async () => ({ konto: 'other' });
  await t.fenster.TD.einwilligungLaden();
  await neuesSpiel(t);
  assert.deepEqual(sent(t), []);
});

test('another account: visits already released but not yet uploaded are dropped', async () => {
  let answer = null;
  const t = await start({ post: (k) => (k === 1 ? new Promise((ok) => { answer = ok; }) : antwort(201, { id: k })) }); await beginnen(t, [0]);
  await visits(t, 1, 2);
  await neuesSpiel(t);
  await logOut(t);
  await logInAsOther(t);
  answer(antwort(201, { id: 1 }));
  await fluss();
  assert.deepEqual(sent(t), [1]);
});

test('consent withdrawn during the game: the waiting visits are thrown away', async () => {
  const t = await fresh();
  await visits(t, 1, 2);
  const before = t.fenster.fetch;
  t.fenster.fetch = async (u, i = {}) => (String(u).endsWith('/api/ich/trainingsdaten') ? antwort(200, { an: false }) : before(u, i));
  await t.fenster.TD.einwilligungLaden();
  t.fenster.fetch = before;
  await t.fenster.TD.einwilligungLaden();   // granted again: what was thrown away stays away
  await neuesSpiel(t);
  assert.equal(t.log.posts.length, 0);
});

test('every visit carries its own random id', async () => {
  const t = await fresh();
  await detect(t, [T20, S5, S1]);
  await ende(t);
  t.T.bmZustand(zustand([], 'Takeout'));
  t.T.kamWuerfe = 0;
  await detect(t, [T5]);
  await ende(t);
  const ids = t.log.posts.map((p) => p.aufnahme);
  assert.equal(ids.length, 4);
  ids.forEach((id) => assert.match(id, /^[a-z0-9]{12}$/));
  assert.deepEqual([new Set(ids.slice(0, 3)).size, new Set(ids).size], [1, 2]);
});

test('correction after the check question: the booked result is sent', async () => {
  const t = await fresh();
  const run = async (code) => { vm.runInContext(code, t.fenster); await fluss(); };
  t.T.G.startRest = t.T.G.rest = 46;
  await detect(t, [S5, S1, D20]);
  assert.equal(vm.runInContext('spiel().offen.art', t.fenster), 'check');
  await run('frageKorr()');
  await run('korrigieren(2, { n: 20, m: 1 })');
  await run('korrOk()');
  await ende(t);
  assert.deepEqual(t.log.posts.map((p) => [p.wurf_nr, p.final[0].n, p.final[0].m, p.korrigiert]), [[1, 5, 1, false], [2, 1, 1, false], [3, 20, 1, true]]);
});

// ---------- Undo never links the images of one visit to another ----------
test('a dart dropped by a correction that is taken back is not uploaded as the miss in its place', async () => {
  const t = await fresh(), run = (code) => vm.runInContext(code, t.fenster);
  run('spiel().rest = spiel().startRest = 60; spiel().drin = spiel().startDrin = true');
  await detect(t, [S5, S1, wurf('S20', 20, 1)]);
  await correct(t, 1, { n: 20, m: 3 }); run('if (spiel().offen) frageKorr()');
  await correct(t, 1, { n: 1, m: 1 });
  assert.equal(run('spiel().aufnahme.length'), 2, 'the third dart stays dropped');
  await byHand(t, { n: 0, m: 0 }); await ende(t);
  assert.deepEqual(linked(t), [[1, 5], [2, 1]]);
});

test('undo back into the previous visit: a typed dart gets no images of the undone visit', async () => {
  const t = await fresh();
  await detect(t, [T20, S5, S1]);
  await nurEnde(t);
  t.T.bmZustand(zustand([], 'Takeout'));
  t.T.kamWuerfe = 0;
  await detect(t, [T19, T5, D20]);
  for (let i = 0; i < 4; i++) await zurueckTaste(t);
  assert.equal(t.T.G.aufnahme.length, 2, 'the first visit is open again');
  await byHand(t, MISSED_BY_HAND);
  await ende(t);
  assert.deepEqual(linked(t), []);
});

test('after an undo the next visit is collected as usual', async () => {
  const t = await fresh();
  await detect(t, [T20]);
  await zurueckTaste(t);
  t.T.bmZustand(zustand([], 'Takeout'));
  t.T.kamWuerfe = 0;
  await detect(t, [S5, S1, T19]);
  await ende(t);
  assert.deepEqual(linked(t), [[1, 5], [2, 1], [3, 19]]);
});

// ---------- A stuck or failing upload does not stop the others ----------
// The first POST never gets an answer; it ends only if the page aborts it
function stuckFirstPost(t) {
  const real = t.fenster.fetch, signals = [];
  t.fenster.AbortController = AbortController;
  t.fenster.fetch = async (u, i = {}) => {
    if (!String(u).endsWith('/api/trainingsdaten') || signals.length) return real(u, i);
    signals.push(i.signal);
    t.log.posts.push(JSON.parse(i.body));
    return new Promise((ok, fail) => i.signal?.addEventListener('abort', () => fail(new TypeError('aborted'))));
  };
  return signals;
}
const liveTimeouts = (t) => t.s.timer.filter((x) => !x.aus && x.f.name === 'zeitlimit');

test('a POST without an answer is aborted after the time limit and the next visit follows', async () => {
  const t = await fresh();
  const signals = stuckFirstPost(t);
  await visits(t, 1, 2);
  await neuesSpiel(t);
  assert.deepEqual(sent(t), [1]);
  assert.deepEqual(liveTimeouts(t).map((x) => x.ms), [30000]);
  liveTimeouts(t).forEach((x) => x.f()); await fluss();
  assert.equal(signals[0].aborted, true, 'the request itself is aborted');
  assert.deepEqual(sent(t), [1, 2]);
  assert.equal(liveTimeouts(t).length, 0, 'no time limit left behind');
});

const upTo = (k) => Array.from({ length: k }, (_, i) => i + 1);
for (const [name, count, expected] of [
  ['six waiting uploads are all kept', 7, upTo(7)],
  ['a seventh pushes the oldest one out', 8, [1, 3, 4, 5, 6, 7, 8]],
  ['only the six newest are kept', 12, [1, 7, 8, 9, 10, 11, 12]],
]) {
  test(`behind a slow upload ${name}`, async () => {
    let answer = null;
    const t = await start({ post: (k) => (k === 1 ? new Promise((ok) => { answer = ok; }) : antwort(201, { id: k })) }); await beginnen(t, [0]);
    await visits(t, ...upTo(count));
    await neuesSpiel(t);
    answer(antwort(201, { id: 1 }));
    await fluss();
    assert.deepEqual(sent(t), expected);
  });
}

test('an error while showing a rejected upload does not stop the uploads behind it', async () => {
  const t = await start({ gast: true }); await beginnen(t, [0]);
  const real = t.fenster.fetch;
  let shown = 0;
  t.fenster.fetch = async (u, i = {}) => {
    if (!String(u).endsWith('/api/trainingsdaten') || JSON.parse(i.body).spieler !== 'gast1') return real(u, i);
    Object.defineProperty(t.kopf, 'hidden', { get: () => true, set: () => { throw new Error('dom'); } });
    shown++;
    return antwort(403, { fehler: 'x' });
  };
  const guest = { name: 'Gast', konto: 'gast1' };
  t.fenster.TD.wurf(guest, 1, 0, { n: 9, m: 1 }); t.fenster.TD.ende(guest, [{ n: 9, m: 1 }]);
  await fluss();
  await visit(t, 2);
  await neuesSpiel(t);
  assert.equal(shown, 1, 'the guest upload was rejected');
  assert.throws(() => t.fenster.TD.anzeigen(), /dom/, 'showing the dot fails');
  assert.deepEqual(sent(t), [2]);
});

// ---------- Consent and account are checked again after every wait ----------
function holdBack(t, matches) {
  const real = t.fenster.fetch, held = [];
  t.fenster.fetch = async (u, i = {}) => (matches(String(u)) ? new Promise((ok, fail) => held.push({ ok, fail, run: () => ok(real(u, i)) })) : real(u, i));
  return { held, release: () => { t.fenster.fetch = real; } };
}
const isImage = (u) => u.includes('/api/img/cams/');
const isConsent = (u) => u.endsWith('/api/ich/trainingsdaten');
const withdraw = async (t) => {
  const real = t.fenster.fetch;
  t.fenster.fetch = async (u, i = {}) => (isConsent(String(u)) ? antwort(200, { an: false }) : real(u, i));
  await t.fenster.TD.einwilligungLaden();
  t.fenster.fetch = real;
  await fluss();
};

for (const [name, meanwhile] of [['consent withdrawn', withdraw], ['another account', async (t) => { await logOut(t); await logInAsOther(t); }]]) {
  test(`${name} while the images are still loading: nothing is sent`, async () => {
    const t = await fresh();
    const images = holdBack(t, isImage);
    await detect(t, [T20]);
    await ende(t);
    await meanwhile(t);
    images.release();
    images.held.forEach(({ run }) => run());
    await fluss();
    assert.equal(t.log.posts.length, 0);
  });
}

test('another account during the wait after a 429: no further attempt', async () => {
  const t = await start({ post: zu429(7) }); await beginnen(t, [0]);
  await aufnahme(t, [T20]); await ende(t);
  await logOut(t);
  await logInAsOther(t);
  assert.equal(await warteEin(t), 1);
  assert.equal(t.log.posts.length, 1);
});

// ---------- Late answers about consent and account ----------
test('logout while the consent is loading: the late answer switches nothing on', async () => {
  const t = await fresh();
  const consent = holdBack(t, isConsent);
  t.fenster.TD.einwilligungLaden(); await fluss();
  await logOut(t);
  const server = t.fenster.fetch;
  t.fenster.fetch = async (u, i = {}) => (/\/api\/ich/.test(String(u)) ? antwort(401, { fehler: 'x' }) : server(u, i));   // the session stays expired
  consent.held[0].ok(antwort(200, { an: true }));   // the answer given before the logout arrives only now
  await fluss();
  await detect(t, [T20]);
  await ende(t);
  assert.deepEqual([t.log.bilder.length, t.log.posts.length], [0, 0]);
  consent.release();
  await logInAsOther(t);
  await visit(t, 3);
  await neuesSpiel(t);
  assert.deepEqual(t.log.posts.map((p) => p.spieler), ['other']);
});

test('a late identity answer does not replace the account that logged in meanwhile', async () => {
  const t = await fresh();
  const real = t.fenster.Konto.ich;
  let answer = null;
  t.fenster.Konto.ich = () => new Promise((ok) => { answer = ok; });
  t.fenster.TD.einwilligungLaden();
  t.fenster.Konto.ich = real;
  await logOut(t);
  await logInAsOther(t);
  answer({ konto: 'tom' });
  await fluss();
  await visit(t, 3);
  await neuesSpiel(t);
  assert.deepEqual(t.log.posts.map((p) => p.spieler), ['other']);
});

test('a late failure of an older consent request does not switch the newer answer off', async () => {
  const t = await fresh();
  const consent = holdBack(t, isConsent);
  t.fenster.TD.einwilligungLaden(); await fluss();
  consent.release();
  await t.fenster.TD.einwilligungLaden();
  consent.held[0].fail(new TypeError('netz'));
  await fluss();
  await visit(t, 3);
  await neuesSpiel(t);
  assert.deepEqual(sent(t), [3]);
});

test('a late consent answer of an older request does not undo a newer withdrawal', async () => {
  const t = await fresh();
  const consent = holdBack(t, isConsent);
  t.fenster.TD.einwilligungLaden(); await fluss();
  consent.release();
  await withdraw(t);
  consent.held[0].ok(antwort(200, { an: true }));
  await fluss();
  await detect(t, [T20]);
  assert.equal(t.log.bilder.length, 0);
});

test('a logout discards the running load: its late identity answer asks for nothing more', async () => {
  const t = await fresh();
  const real = t.fenster.Konto.ich;
  let answer = null;
  t.fenster.Konto.ich = () => new Promise((ok) => { answer = ok; });
  t.fenster.TD.einwilligungLaden();
  t.fenster.Konto.ich = real;
  await logOut(t);
  const asked = t.log.gets.length;
  answer({ konto: 'tom' });
  await fluss();
  assert.equal(t.log.gets.length, asked);
});

test('account switch: the old consent does not count for the new account while its own is loading', async () => {
  const t = await fresh();
  t.fenster.Konto.ich = async () => ({ konto: 'other' });
  const consent = holdBack(t, isConsent);
  t.fenster.TD.einwilligungLaden(); await fluss();
  await detect(t, [T20]);
  assert.equal(t.log.bilder.length, 0);
  consent.release();
});

test('logout and the same account again: the visits waiting at the logout stay away', async () => {
  const t = await fresh();
  await visits(t, 1, 2);
  await logOut(t);
  await logInAsOther(t, 'tom');
  await neuesSpiel(t);
  assert.deepEqual(sent(t), []);
});
