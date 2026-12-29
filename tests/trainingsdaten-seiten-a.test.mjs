// Training data in the game, pages A: 61, 121, 100 Darts, Bob's 27, Doppelrunde, Halve-It, T20.
// For every detected dart each page fetches the three camera images of the external recognition and uploads them at the end of the turn (see tests/trainingsdaten-spiel.test.mjs for x01).
// The real page code including assets/trainingsdaten.js is tested (tests/seite-lauf.mjs, dummy DOM); only fetch (external recognition and API) is the dummy.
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

// opt: an = consent of the own account, post = reply to POST /api/trainingsdaten (number or a function that throws)
async function start(seite, { an = true, post = 201 } = {}) {
  const kopf = { hidden: true }, strich = { hidden: true };
  const elemente = { kopfTd: element(kopf), kopfTdTr: element(strich) };
  const speicher = { 'tjkonto.ich': JSON.stringify({ konto: 'tom', anzeigename: 'Tom' }) };
  const s = ladeSeite({ datei: seite.datei, pfad: seite.pfad, ende: ende(seite.los), elemente, speicher,
    vorher: (f) => vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }) });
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
  await fluss();   // the page start checks the board with the dummy from before (not found): only afterwards "connect" the board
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
// Finished visits wait (an undo can still take them back); a new game or the end of the game releases them.
const neuesSpiel = async (t) => { t.fenster.TD.matchStart(); await fluss(); };
const nurEnde = async (t) => { t.T.aufnahmeEnde(true); await fluss(); };
const beenden = async (t) => { await nurEnde(t); await neuesSpiel(t); };
// Runs the timers with which the page script notices that the game is over
const spielendePruefen = async (t) => { t.s.timer.filter((x) => !x.aus && x.f.name === 'beobachten').forEach((x) => x.f()); await fluss(); };
const SPIELSTAND_JS = lies('assets/spielstand.js');
// Stored game states without the time of saving
const gespeichert = (t) => JSON.stringify(Object.entries(t.s.ls).map(([k, v]) => [k, v.replace(/"saved":\d+/, '')]));
const zurueckTaste = async (t) => { t.s.klick('btnUndo'); await fluss(); };
const zurueckRuecktaste = async (t) => { t.s.taste('Backspace'); await fluss(); };
const WEGE = [['button', zurueckTaste], ['key', zurueckRuecktaste]];
const booked = (t) => t.log.posts.map((p) => [p.wurf_nr, p.final[0].n, p.korrigiert]);
const dekodiert = (b64) => Uint8Array.from(Buffer.from(b64, 'base64'));

for (const seite of SEITEN) {
  const n = seite.datei.replace('.html', '');

  for (const [weg, zurueck] of WEGE) {
    test(`${n}: undo by ${weg} after a visit is saved and throws the waiting visit away`, async () => {
      const t = await start(seite);
      await werfen(t);
      await nurEnde(t);
      await werfen(t, [WUERFE[0]]);   // the next visit has started: there is a dart to take back on every page
      const vorher = gespeichert(t);
      assert.ok(vorher.includes('od-spiel'), 'the running game is stored');
      await zurueck(t);
      assert.notEqual(gespeichert(t), vorher, 'the stored state follows the undo');
      await neuesSpiel(t);
      assert.equal(t.log.posts.length, 0);
    });
  }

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
    if (process.env.DARTS_WURZEL) return;   // built version is condensed: check texts only in the source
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

  // Winning dart: If the game ends with the dart itself, the pages book it only after the game end. The upload must still contain it.
  test(`${n}: Gewinn-Dart wird hochgeladen`, async () => {
    const t = await start(seite);
    if (seite.ende === 'ziel') {   // Check with the first dart, it goes up after the confirmation
      const sp = t.T.spiel(); sp.ziel = sp.rest = sp.startRest = 40;
      await werfen(t, [wurf('D20', 20, 2)]);
      assert.equal(t.log.posts.length, 0, 'bis zur Bestätigung nichts');
      t.T.frageOk(); await fluss();
      await neuesSpiel(t);
      assert.equal(t.log.posts.length, 1);
      assert.deepEqual([t.log.posts[0].final[0].n, t.log.posts[0].final[0].m], [20, 2]);
      return;
    }
    if (seite.ende === 'spiel') {   // letzte Aufnahme des Spiels
      t.T.SPIEL.vorbei = () => true;
      await werfen(t); await nurEnde(t);
    } else {   // Game end in the middle of the turn: alleZu() becomes true after the 2nd dart
      t.T.alleZu = () => t.T.spiel().aufnahme.length >= 2;
      await werfen(t, WUERFE.slice(0, 2)); await fluss();   // two darts: the second ends the game; a third would only confirm it
      await nurEnde(t);   // Game end only after OK: the band stays, OK ends the game, then the upload goes
    }
    await spielendePruefen(t);
    const erwartet = seite.ende === 'spiel' ? 3 : 2;
    assert.equal(t.log.posts.length, erwartet, 'jeder gebuchte Dart bis zum Spielende');
    assert.deepEqual(t.log.posts.map((p) => p.wurf_nr), erwartet === 3 ? [1, 2, 3] : [1, 2]);
  });

  // A question that ends the attempt still allows KORRIGIEREN: the visit is reported only after it
  if (seite.ende === 'ziel') {
    for (const [name, darts, field, expected] of [
      ['three detected darts', 3, 17, [[1, 5, false], [2, 17, true], [3, 3, false]]],
      ['the corrected dart leaves no double for the last one, the third is dropped', 3, 18, [[1, 5, false]]],   // 17 left with one dart: only two darts stay booked
      ['two detected darts, the takeout fills the third', 2, 17, [[1, 5, false]]],   // fewer than three: the corrected one is withheld
    ]) {
      test(`${n}: correction after the question "all darts thrown", ${name}`, async () => {
        const t = await start(seite);
        const run = async (code) => { const r = vm.runInContext(code, t.fenster); await fluss(); return r; };
        await run('spiel().rest = spiel().startRest = 40; spiel().benutzt = dartsMax() - 3');   // low enough that a double stays possible up to the last dart
        await werfen(t, [WUERFE[0], WUERFE[1], wurf('S3', 3, 1)].slice(0, darts));   // small enough that the corrected dart leaves no bust
        if (darts < 3) {
          assert.equal(await run('!!spiel().offen'), false, 'no question before the takeout');
          await nurEnde(t);
        }
        assert.equal(await run('spiel().offen && spiel().offen.art'), 'aus', 'the question is open');
        await run('frageKorr()');
        await run(`korrigieren(1, { n: ${field}, m: 1 })`);
        await run('korrOk()');
        await run('if (!spiel().offen) aufnahmeEnde(true)');   // the correction took the filled-in darts back: finishing fills them and asks again
        await run('if (spiel().offen) frageOk()');
        await neuesSpiel(t);
        assert.deepEqual(booked(t), expected);
      });
    }

    test(`${n}: a dart dropped by a correction that is taken back is not uploaded as the miss in its place`, async () => {
      const t = await start(seite);
      const run = async (code) => { const r = vm.runInContext(code, t.fenster); await fluss(); return r; };
      await run('spiel().rest = spiel().startRest = 60');
      await werfen(t, [WUERFE[0], WUERFE[1], wurf('S20', 20, 1)]);
      for (const field of ['{ n: 20, m: 3 }', '{ n: 1, m: 1 }']) await run(`korrigieren(1, ${field}); korrOk(); if (spiel().offen) frageKorr()`);
      assert.equal(await run('spiel().aufnahme.length'), 2, 'the third dart stays dropped');
      await run('dart({ n: 0, m: 0 })');
      await nurEnde(t);
      await run('if (spiel().offen) frageOk()');
      await neuesSpiel(t);
      assert.deepEqual(t.log.posts.map((p) => [p.wurf_nr, p.final[0].n]), [[1, 5], [2, 1]]);
    });
  }

  if (seite.ende === 'bobs27' || seite.ende === 'doppelrunde') {
    test(`${n}: correction after the takeout filled the last visit of the game`, async () => {
      const t = await start(seite);
      const run = async (code) => { vm.runInContext(code, t.fenster); await fluss(); };
      const isOver = async () => vm.runInContext('spielVorbei', t.fenster);
      await run('E().darts = 3; spur().pos = FOLGE.length - 1; spiel().basis = JSON.stringify(spur())');   // a correction replays the visit from this state
      await werfen(t, WUERFE.slice(0, 2));
      await nurEnde(t);   // fills the third dart and asks before the game ends
      await run('korrigieren(1, { n: 18, m: 1 })');
      await run('korrOk()');
      assert.equal(await isOver(), false, 'still waiting for OK');
      await nurEnde(t);   // OK
      assert.equal(await isOver(), true);
      await spielendePruefen(t);
      assert.deepEqual(booked(t), [[1, 5, false]]);
    });
  }

  if (seite.ende === 'doppelrunde') {
    test(`${n}: a dart dropped by a correction that is taken back is not uploaded as the miss in its place`, async () => {
      const t = await start(seite);
      const run = async (code) => { const r = vm.runInContext(code, t.fenster); await fluss(); return r; };
      await run('E().darts = 0; spur().pos = FOLGE.length - 1; spiel().basis = JSON.stringify(spur())');   // the last double: a hit finishes the lane
      await werfen(t, [WUERFE[0], WUERFE[1], wurf('S20', 20, 1)]);
      for (const field of ['{ n: zielVon(spur()), m: 2 }', '{ n: 1, m: 1 }']) await run(`korrigieren(1, ${field}); korrOk()`);
      assert.equal(await run('spiel().aufnahme.length'), 2, 'the third dart stays dropped');
      await run('dart({ n: 0, m: 0 })');
      await nurEnde(t);
      await neuesSpiel(t);
      assert.deepEqual(t.log.posts.map((p) => [p.wurf_nr, p.final[0].n]), [[1, 5], [2, 1]]);
    });
  }
}
