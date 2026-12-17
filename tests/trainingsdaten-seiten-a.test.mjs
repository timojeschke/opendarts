// Trainingsdaten im Spiel, Seiten A: 61, 121, 100 Darts, Bob's 27, Doppelrunde, Halve-It, T20.
// Jede Seite holt je erkanntem Dart die drei Kamerabilder der externen Erkennung und lädt sie am Aufnahme-Ende hoch (siehe tests/trainingsdaten-spiel.test.mjs für x01).
// Geprüft wird der echte Seitencode samt assets/trainingsdaten.js (tests/seite-lauf.mjs, Attrappen-DOM); nur fetch (externe Erkennung und API) ist die Attrappe.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const KLICK = "$('sLos').onclick()", STARTEN = 'spielStarten()';
const SEITEN = [
  { datei: '61.html', pfad: '/61', los: KLICK, ende: 'ziel' },
  { datei: '121.html', pfad: '/121', los: KLICK, ende: 'ziel' },
  { datei: '100darts.html', pfad: '/100darts', los: STARTEN, ende: 'spiel' },
  { datei: 'bobs27.html', pfad: '/bobs27', los: KLICK, ende: 'bobs27' },
  { datei: 'doppelrunde.html', pfad: '/doppelrunde', los: KLICK, ende: 'doppelrunde' },
  { datei: 'halveit.html', pfad: '/halveit', los: STARTEN, ende: 'spiel' },
  { datei: 't20.html', pfad: '/t20', los: STARTEN, ende: 'spiel' },
];
const ende = (los) => `\n;globalThis.__T={ set alleZu(v){alleZu=v}, get SPIEL(){return SPIEL}, frageOk: () => (typeof frageOk === "function" ? frageOk() : undefined), get D(){return D}, get runde(){return runde}, P, spiel, sitzung, bmZustand, bmUebernehmen, aufnahmeEnde, tdStart, kam, boardAnzeige, set kamWuerfe(v){kamWuerfe=v}, set boardDa(v){boardDa=v}, los(){ ${los} } };`;

const wurf = (name, number, multiplier, x = 0.1, y = 0.2) => ({ segment: { name, number, bed: 'Single', multiplier }, coords: { x, y } });
const WUERFE = [wurf('S5', 5, 1), wurf('S1', 1, 1), wurf('D20', 20, 2)];
const FELDER = [[5, 1], [1, 1], [20, 2]];
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });
const fluss = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const JPEG = Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 0xFF, 0xD9]);
const antwort = (status, daten) => ({ ok: status < 400, status, type: 'basic', headers: { get: (k) => (/content-type/i.test(k) && daten !== undefined ? 'application/json' : '') }, json: async () => daten });
const bild = () => ({ ok: true, status: 200, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => JPEG.buffer.slice(0) });

// opt: an = Einwilligung des eigenen Kontos, post = Antwort auf POST /api/trainingsdaten (Zahl oder Funktion, die wirft)
async function start(seite, { an = true, post = 201 } = {}) {
  const kopf = { hidden: true }, strich = { hidden: true };
  const elemente = { kopfTd: element(kopf), kopfTdTr: element(strich) };
  const speicher = { 'tjkonto.ich': JSON.stringify({ konto: 'tom', anzeigename: 'Tom' }) };
  const s = ladeSeite({ datei: seite.datei, pfad: seite.pfad, ende: ende(seite.los), elemente, speicher });
  const { T, fenster } = s;
  const log = { bilder: [], posts: [], gets: [] };
  fenster.btoa = btoa;
  fenster.console = { warn() {}, log() {}, error() {} };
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
  await fluss();   // der Start der Seite prüft das Board mit der Attrappe von vorher (nicht gefunden): erst danach das Board "anschließen"
  T.boardDa = true;
  T.bmUebernehmen(zustand([]));
  T.D.profile.splice(0, T.D.profile.length, { name: 'Tom' }); T.D.mit.splice(0, T.D.mit.length, 0);
  T.tdStart();
  await fluss();
  T.los();
  await fluss();
  return { s, T, fenster, log, kopf, strich };
}
const werfen = async (t, wuerfe = WUERFE) => { t.T.kamWuerfe = 0; t.T.bmZustand(zustand(wuerfe)); await fluss(); };
const beenden = async (t) => { t.T.aufnahmeEnde(true); await fluss(); };
const dekodiert = (b64) => Uint8Array.from(Buffer.from(b64, 'base64'));

for (const seite of SEITEN) {
  const n = seite.datei.replace('.html', '');

  test(`${n}: Einwilligung an, 3 Erkennungs-Würfe geben 9 Bildabrufe mit throw=1..3 und 3 POSTs mit richtigem bm und final`, async () => {
    const t = await start(seite);
    assert.equal(t.log.gets.length, 1, 'Einwilligung des eigenen Kontos wird per GET /ich/trainingsdaten geholt');
    assert.equal(t.T.P().name, 'Tom');
    await werfen(t);
    assert.equal(t.T.sitzung().wuerfe.length, 3, 'das Spiel selbst hat alle drei Würfe gebucht');
    assert.equal(t.log.bilder.length, 9, '3 Kameras je Dart');
    for (let k = 1; k <= 3; k++) {
      const urls = t.log.bilder.filter((u) => u.includes('throw=' + k + '&'));
      assert.deepEqual(urls.map((u) => u.match(/cams\/(\d)\?/)[1]).sort(), ['0', '1', '2'], 'Kameras 0..2 für Wurf ' + k);
      assert.ok(urls.every((u) => u.startsWith('http://localhost:3180/api/img/cams/') && u.includes('width=1280&height=720')), urls[0]);
    }
    assert.equal(t.log.posts.length, 0, 'hochgeladen wird erst am Ende der Aufnahme');
    await beenden(t);
    assert.equal(t.log.posts.length, 3);
    t.log.posts.forEach((p, i) => {
      assert.equal(p.wurf_nr, i + 1);
      assert.equal(p.spieler, 'tom');
      assert.match(p.spiel, /^[a-z0-9]{1,20}$/);
      assert.equal(p.korrigiert, false);
      assert.deepEqual([p.bm[0].n, p.bm[0].m], FELDER[i], 'bm');
      assert.deepEqual([p.final[0].n, p.final[0].m], FELDER[i], 'final');
      assert.equal(p.bilder.length, 3);
      p.bilder.forEach((b) => assert.deepEqual([...dekodiert(b).slice(0, 2)], [0xFF, 0xD8]));
    });
    assert.equal(new Set(t.log.posts.map((p) => p.spiel)).size, 1, 'eine Spiel-ID je Match');
  });

  test(`${n}: ohne Einwilligung kein Bildabruf, kein POST, kein Punkt`, async () => {
    const t = await start(seite, { an: false });
    await werfen(t); await beenden(t);
    assert.equal(t.T.sitzung().wuerfe.length, 3, 'das Spiel läuft unverändert');
    assert.equal(t.log.bilder.length, 0);
    assert.equal(t.log.posts.length, 0);
    assert.equal(t.kopf.hidden, true);
    assert.equal(t.strich.hidden, true);
  });

  test(`${n}: Punkt sichtbar bei Einwilligung und Board, sonst unsichtbar`, async () => {
    const t = await start(seite);
    assert.equal(t.kopf.hidden, false);
    assert.equal(t.strich.hidden, false, 'Trennstrich geht mit');
    t.T.boardDa = false; t.T.boardAnzeige();
    assert.equal(t.kopf.hidden, true, 'ohne Board kein Punkt');
    t.T.boardDa = true; t.T.bmUebernehmen(zustand([])); t.T.kam('an', 'BEREIT');
    assert.equal(t.kopf.hidden, false, 'Board wieder da');
    if (process.env.DARTS_WURZEL) return;   // gebaute Fassung ist verdichtet: Texte nur in der Quelle prüfen
    const html = lies(seite.datei);
    assert.match(html, /id="kopfTd"[^>]*title="Trainingsdaten werden gespeichert"[^>]*aria-label="Trainingsdaten werden gespeichert"/);
    assert.match(html, /<span>DATEN<\/span>/);
    assert.match(html, /<script src="assets\/trainingsdaten\.js"><\/script>/);
  });

  for (const [name, post] of [['507', 507], ['500', 500], ['Netzfehler', () => { throw new TypeError('netz'); }]]) {
    test(`${n}: Upload-Fehler (${name}) stört das Spiel nicht, kein zweiter Versuch`, async () => {
      const t = await start(seite, { post });
      await werfen(t); await beenden(t);
      assert.equal(t.T.sitzung().wuerfe.length, 3);
      assert.equal(t.log.posts.length >= 1 && t.log.posts.length <= 3, true);
      const erste = t.log.posts.length;
      await fluss();
      assert.equal(t.log.posts.length, erste, 'nie erneut versuchen');
      await werfen(t, [wurf('S20', 20, 1)]);
      assert.equal(t.T.sitzung().wuerfe.length, 4, 'das Spiel nimmt weitere Würfe an');
    });
  }

  // Gewinn-Dart: Endet das Spiel mit dem Dart selbst, buchen die Seiten ihn erst nach dem Spielende. Der Upload muss ihn trotzdem enthalten.
  test(`${n}: Gewinn-Dart wird hochgeladen`, async () => {
    const t = await start(seite);
    if (seite.ende === 'ziel') {   // Check mit dem ersten Dart, nach der Bestätigung geht er hoch
      const sp = t.T.spiel(); sp.ziel = sp.rest = sp.startRest = 40;
      await werfen(t, [wurf('D20', 20, 2)]);
      assert.equal(t.log.posts.length, 0, 'bis zur Bestätigung nichts');
      t.T.frageOk(); await fluss();
      assert.equal(t.log.posts.length, 1);
      assert.deepEqual([t.log.posts[0].final[0].n, t.log.posts[0].final[0].m], [20, 2]);
      return;
    }
    if (seite.ende === 'spiel') {   // letzte Aufnahme des Spiels
      t.T.SPIEL.vorbei = () => true;
      await werfen(t); await beenden(t);
    } else {   // Spielende mitten in der Aufnahme: alleZu() wird nach dem 2. Dart wahr
      t.T.alleZu = () => t.T.spiel().aufnahme.length >= 2;
      await werfen(t, WUERFE.slice(0, 2)); await fluss();   // zwei Darts: der zweite beendet das Spiel; ein dritter würde es nur bestätigen
      await beenden(t);   // Spielende erst nach OK: Das Band bleibt stehen, OK beendet das Spiel, dann geht der Upload
    }
    const erwartet = seite.ende === 'spiel' ? 3 : 2;
    assert.equal(t.log.posts.length, erwartet, 'jeder gebuchte Dart bis zum Spielende');
    assert.deepEqual(t.log.posts.map((p) => p.wurf_nr), erwartet === 3 ? [1, 2, 3] : [1, 2]);
  });
}
