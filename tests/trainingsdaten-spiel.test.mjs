// Trainingsdaten im Spiel, zuerst nur x01.html: Bei jeder Aufnahme eines Spielers mit Einwilligung holt die Seite je erkanntem Dart
// die drei Kamerabilder der externen Erkennung (/api/img/cams/{i}?throw=n) und lädt sie mit Erkennungs-Ergebnis und endgültigem Ergebnis hoch (POST /api/trainingsdaten).
// Geprüft wird der echte Seitencode samt assets/trainingsdaten.js (tests/seite-lauf.mjs, Attrappen-DOM); nur fetch (externe Erkennung und API) ist die Attrappe.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const ENDE = `\n;globalThis.__T={ get G(){return G}, get D(){return D}, get BOTS(){return BOTS}, set kamWuerfe(v){kamWuerfe=v}, set boardDa(v){boardDa=v}, bmZustand, bmUebernehmen, aufnahmeEnde, korrigieren, zurueck, spielGehtLos, tdStart, kam, boardAnzeige, pStat, P, neuerBot, naechster, get runde(){return runde} };`;
const wurf = (name, number, multiplier, x = 0.1, y = 0.2) => ({ segment: { name, number, bed: 'Triple', multiplier }, coords: { x, y } });
const T20 = wurf('T20', 20, 3), S5 = wurf('S5', 5, 1), S1 = wurf('S1', 1, 1);
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });
const fluss = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const JPEG = Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 0xFF, 0xD9]);

const antwort = (status, daten, kopf = {}) => ({ ok: status < 400, status, type: 'basic', headers: { get: (k) => (/content-type/i.test(k) ? (daten !== undefined ? 'application/json' : '') : kopf[k.toLowerCase()] ?? null) }, json: async () => daten });
const bild = () => ({ ok: true, status: 200, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => JPEG.buffer.slice(0) });

// opt: an = Einwilligung des eigenen Kontos, post = Antwort auf POST /api/trainingsdaten (Zahl oder Funktion, die wirft); gast, bot, fremd hängen ein Profil bzw. einen Bot an
async function start({ an = true, post = 201, gast = false, bot = false, fremd = false } = {}) {
  const kopf = { hidden: true }, strich = { hidden: true };
  const elemente = { kopfTd: element(kopf), kopfTdTr: element(strich) };
  const speicher = { 'tjkonto.ich': JSON.stringify({ konto: 'tom', anzeigename: 'Tom' }), 'tjkonto.zuordnung': JSON.stringify({ gast: 'gast1' }) };
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: ENDE, elemente, speicher });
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
  await fluss();   // der Start der Seite prüft das Board mit der Attrappe von vorher (nicht gefunden): erst danach das Board "anschließen"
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
const ende = async (t) => { t.T.aufnahmeEnde(true); await fluss(); };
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
  const t = await start({ bot: true }); await beginnen(t, [0], 1);   // der Bot beginnt: Würfe des Boards gehören ihm nicht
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
  await beginnen(t, [0, 1], 1);   // der Gast beginnt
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

// N-B: Ein 429 mit kurzem Retry-After (Rate-Limit, Dekodierplatz belegt) verwirft die Bilder nicht gleich: höchstens drei Versuche je Dart.
// Die Wartezeit ist ein setTimeout, dessen Rückruf das native resolve eines Promise ist; die Attrappe der Seite sammelt Timer, hier laufen nur diese.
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
  if (process.env.DARTS_WURZEL) return;   // gebaute Fassung ist verdichtet: Texte und CSS nur in der Quelle prüfen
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
  await ende(t);   // nichts mehr im Puffer
  assert.equal(t.log.posts.length, 3);
});

test('Gewinn-Dart wird hochgeladen: Check mit dem ersten Dart, nach OK liegt er im Upload', async () => {
  const t = await start(); await beginnen(t, [0]);
  const sp = t.T.G; sp.startRest = sp.rest = 40;
  await aufnahme(t, [wurf('D20', 20, 2)]);
  assert.equal(t.log.posts.length, 0, 'bis zur Bestätigung nichts');
  vm.runInContext('frageOk()', t.fenster); await fluss();
  assert.equal(t.log.posts.length, 1, 'der checkende Dart fehlt nicht im Upload');
  assert.deepEqual([t.log.posts[0].final[0].n, t.log.posts[0].final[0].m], [20, 2]);
  assert.equal(t.log.posts[0].wurf_nr, 1);
});
