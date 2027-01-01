// Training data in the game, pages B: Around the Clock, Baseball, Cricket, Killer, Random Checkout, Shanghai, Leiter 170.
// For every detected dart each page fetches the three camera images of the external recognition and uploads them at the end of the turn (see tests/trainingsdaten-spiel.test.mjs for x01).
// The real page code including assets/trainingsdaten.js is tested (tests/seite-lauf.mjs, dummy DOM); only fetch (external recognition and API) is the dummy.
// Kinds: A = atc, baseball, shanghai (turn G, throws WUERFE), B = cricket, killer (turn G, throws TW), C = random, leiter170 (turn spiel(), throws sitzung()).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const KLICK = "$('sLos').onclick()";
const SEITEN = [
  { datei: 'atc.html', art: 'A', los: 'spielStarten()', extra: 'set siegCheck(v){siegCheck=v}' },
  { datei: 'baseball.html', art: 'A', los: 'spielStarten()', extra: 'set siegCheck(v){siegCheck=v}' },
  { datei: 'shanghai.html', art: 'A', los: 'spielStarten()', extra: 'set siegCheck(v){siegCheck=v}' },
  { datei: 'cricket.html', art: 'B', los: KLICK, zwei: true, extra: 'set gewinner(v){gewinner=v}' },
  { datei: 'killer.html', art: 'B', los: 'auslosen(); ' + KLICK, zwei: true, extra: '' },
  { datei: 'random.html', art: 'C', los: KLICK, extra: '' },
  { datei: 'leiter170.html', art: 'C', los: KLICK, extra: '' },
];
const ende = (s) => `\n;globalThis.__T={ get D(){return D}, get BOTS(){return BOTS}, get EINST(){return EINST}, get runde(){return runde}, P, bmZustand, bmUebernehmen, aufnahmeEnde, korrigieren, tdStart, kam, boardAnzeige,`
  + ` set kamWuerfe(v){kamWuerfe=v}, set boardDa(v){boardDa=v}, set dranIdx(v){dranIdx=v}, get dranIdx(){return dranIdx},`
  + ` laenge(){ return ${s.art === 'C' ? 'spiel().aufnahme' : 'G.aufnahme'}.length }, los(){ ${s.los} }, ${s.art === 'C' ? 'spiel, frageOk, neuerBot, setupZeigen,' : ''} ${s.extra} };`;

const wurf = (name, number, multiplier, x = 0.1, y = 0.2) => ({ segment: { name, number, bed: 'Single', multiplier }, coords: { x, y } });
const WUERFE = [wurf('S5', 5, 1), wurf('S1', 1, 1), wurf('D20', 20, 2)];
const FELDER = [[5, 1], [1, 1], [20, 2]];
const zustand = (t, status = 'Throw') => ({ running: true, status, numThrows: t.length, throws: t });
const fluss = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setImmediate(r)); };
const JPEG = Uint8Array.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4, 0xFF, 0xD9]);
const antwort = (status, daten) => ({ ok: status < 400, status, type: 'basic', headers: { get: (k) => (/content-type/i.test(k) && daten !== undefined ? 'application/json' : '') }, json: async () => daten });
const bild = () => ({ ok: true, status: 200, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => JPEG.buffer.slice(0) });

// opt: an = consent of the own account, post = reply to POST /api/trainingsdaten (number or a function that throws),
// zweiter = 'gast' (player without account) | 'bot' | null (default: guest, where the page requires at least two players)
async function start(seite, { an = true, post = 201, zweiter = seite.zwei ? 'gast' : null } = {}) {
  const kopf = { hidden: true }, strich = { hidden: true };
  const elemente = { kopfTd: element(kopf), kopfTdTr: element(strich), stat: element({ hidden: true }) };   // stat = statistics view, closed
  const speicher = { 'tjkonto.ich': JSON.stringify({ konto: 'tom', anzeigename: 'Tom' }) };
  const s = ladeSeite({ datei: seite.datei, pfad: '/' + seite.datei.replace('.html', ''), ende: ende(seite), elemente, speicher,
    vorher: (f) => vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }) });
  const { T, fenster } = s;
  const log = { bilder: [], posts: [], gets: [], warn: [] };
  fenster.btoa = btoa;
  fenster.console = { warn: (...a) => log.warn.push(a.join(' ')), log() {}, error() {} };
  fenster.fetch = async (url, init = {}) => {
    const u = String(url), m = init.method || 'GET';
    if (u.includes('/api/img/cams/')) { log.bilder.push(u); return bild(); }
    if (u.endsWith('/api/ich')) return antwort(200, { konto: 'tom', anzeigename: 'Tom' });
    if (u.endsWith('/api/ich/trainingsdaten')) { log.gets.push(u); return antwort(200, { an, seit: 1, fassung: 2, anzahl: 0 }); }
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
  const profile = [{ name: 'Tom' }];
  if (zweiter === 'gast') profile.push({ name: 'Gast' });
  T.D.profile.splice(0, T.D.profile.length, ...profile);
  T.D.mit.splice(0, T.D.mit.length, ...profile.map((_, i) => i));
  if (zweiter === 'bot') {
    if (seite.art === 'C') T.BOTS.push(T.neuerBot(50));
    else T.BOTS.push({ id: 1, name: 'BOT 50+', stufe: 50 });
  }
  T.tdStart();
  await fluss();
  if (seite.art === 'C') { T.EINST.modus = zweiter === 'bot' ? 'gegen' : 'zusammen'; T.setupZeigen(); }   // enables "SPIEL STARTEN" to match the players
  T.los();
  await fluss();
  if (seite.art === 'C') { const sp = T.spiel(); sp.ziel = sp.rest = sp.startRest = 170; }   // surely no check and no bust with three small throws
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
    assert.equal(t.T.laenge(), 3, 'das Spiel selbst hat alle drei Würfe gebucht');
    assert.equal(t.log.bilder.length, 9, '3 Kameras je Dart');
    for (let k = 1; k <= 3; k++) {
      const urls = t.log.bilder.filter((u) => u.includes('throw=' + k + '&'));
      assert.deepEqual(urls.map((u) => u.match(/cams\/(\d)\?/)[1]).sort(), ['0', '1', '2'], 'Kameras 0..2 für Wurf ' + k);
      assert.ok(urls.every((u) => u.startsWith('http://localhost:3180/api/img/cams/') && u.includes('width=1280&height=720')), urls[0]);
    }
    assert.equal(t.log.posts.length, 0, 'hochgeladen wird erst am Ende der Aufnahme');
    await beenden(t);
    assert.equal(t.T.laenge() === 0 || t.T.P().name !== 'Tom' || n === 'random' || n === 'leiter170', true, 'die Aufnahme ist abgeschlossen');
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

  test(`${n}: Korrektur ergibt korrigiert=true und abweichendes final, nur beim geänderten Dart`, async () => {
    const t = await start(seite);
    await werfen(t);
    t.T.korrigieren(1, { n: 19, m: 1 });
    await beenden(t);
    assert.equal(t.log.posts.length, 3);
    const [a, b, c] = t.log.posts;
    assert.equal(b.korrigiert, true);
    assert.deepEqual([b.bm[0].n, b.bm[0].m], [1, 1]);
    assert.deepEqual([b.final[0].n, b.final[0].m], [19, 1]);
    assert.equal(a.korrigiert, false); assert.equal(c.korrigiert, false);
  });

  test(`${n}: ohne Einwilligung kein Bildabruf, kein POST, kein Punkt`, async () => {
    const t = await start(seite, { an: false });
    await werfen(t); await beenden(t);
    assert.equal(t.log.bilder.length, 0);
    assert.equal(t.log.posts.length, 0);
    assert.equal(t.kopf.hidden, true);
    assert.equal(t.strich.hidden, true);
  });

  test(`${n}: Bot ist dran, nichts: kein Bildabruf, kein POST (auch nicht über die Schnittstelle)`, async () => {
    const t = await start(seite, { zweiter: 'bot' });
    t.T.dranIdx = 1;
    assert.equal(t.T.P().bot, true);
    await werfen(t); await beenden(t);
    assert.equal(t.log.bilder.length, 0);
    assert.equal(t.log.posts.length, 0);
    for (const s of [{ name: 'BOT 50+', bot: true, konto: 'tom' }, { name: 'Gegner', fern: true, konto: 'gast1' }]) {
      t.fenster.TD.wurf(s, 1, 0, { n: 20, m: 3, x: 1, y: 2 }); t.fenster.TD.ende(s, [{ n: 20, m: 3 }]);
    }
    await fluss();
    assert.equal(t.log.bilder.length, 0);
    assert.equal(t.log.posts.length, 0);
  });

  test(`${n}: Mitspieler ohne Konto: nichts; der eigene Spieler im selben Spiel lädt hoch`, async () => {
    const t = await start(seite, { zweiter: 'gast' });
    t.T.dranIdx = 1;
    assert.equal(t.T.P().name, 'Gast');
    await werfen(t); await beenden(t);
    assert.equal(t.log.bilder.length, 0);
    assert.equal(t.log.posts.length, 0);
    assert.equal(t.kopf.hidden, false, 'Tom ist eingewilligt, der Punkt bleibt');
    t.T.dranIdx = 0;
    await werfen(t); await beenden(t);
    assert.equal(t.log.posts.length, 3);
    assert.ok(t.log.posts.every((p) => p.spieler === 'tom'));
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
      assert.equal(t.log.posts.length >= 1 && t.log.posts.length <= 3, true);
      const erste = t.log.posts.length;
      await fluss();
      assert.equal(t.log.posts.length, erste, 'nie erneut versuchen');
      t.T.dranIdx = 0;
      await werfen(t, [wurf('S20', 20, 1)]);
      assert.equal(t.T.laenge(), 1, 'das Spiel nimmt weitere Würfe an');
    });
  }

  if (seite.art === 'C') {
    test(`${n}: Check und Bust: die Aufnahme geht nach der Bestätigung hoch, mit dem gebuchten Dart`, async () => {
      for (const [ziel, w, feld] of [[40, [wurf('D20', 20, 2)], [20, 2]], [40, [wurf('T20', 20, 3)], [20, 3]]]) {
        const t = await start(seite);
        const sp = t.T.spiel(); sp.ziel = sp.rest = sp.startRest = ziel;
        await werfen(t, w);
        assert.equal(t.log.posts.length, 0, 'bis zur Bestätigung nichts');
        t.T.frageOk(); await fluss();
        await neuesSpiel(t);
        assert.equal(t.log.posts.length, 1);
        assert.deepEqual([t.log.posts[0].final[0].n, t.log.posts[0].final[0].m], feld);
      }
    });
    test(`${n}: GEGENEINANDER mit Bot: nur die Darts des Menschen gehen hoch`, async () => {
      const t = await start(seite, { zweiter: 'bot' });
      assert.equal(t.T.EINST.modus, 'gegen');
      await werfen(t); await beenden(t);
      assert.equal(t.log.posts.length, 3);
      assert.ok(t.log.posts.every((p) => p.spieler === 'tom'));
      assert.equal(t.T.P().bot, true, 'danach ist der Bot dran');
      const bilder = t.log.bilder.length;
      await werfen(t); await beenden(t);
      assert.equal(t.log.bilder.length, bilder, 'für den Bot kein Bildabruf');
    });
  } else {
    test(`${n}: Spielende mitten in der Aufnahme: auch der Gewinn-Dart geht hoch`, async () => {
      const t = await start(seite);
      if (n === 'cricket') t.T.gewinner = (sp) => (t.T.laenge() >= 2 ? 0 : -1);
      else if (n === 'killer') t.T.runde[1].raus = true;
      else t.T.siegCheck = () => (t.T.laenge() >= 2 ? { sieger: t.T.runde[0], titel: 'x' } : null);
      await werfen(t);
      await fluss();
      if (n !== 'cricket') {   // the winning dart asks: nothing goes up before the OK
        await spielendePruefen(t);
        assert.equal(t.log.posts.length, 0, 'bis zum OK nichts');
        t.s.klick('btnNext'); await fluss();
      }
      await spielendePruefen(t);
      const erwartet = n === 'killer' ? 1 : 2;
      assert.equal(t.log.posts.length, erwartet, 'jeder gebuchte Dart bis zum Sieg');
      assert.deepEqual(t.log.posts.map((p) => p.wurf_nr), erwartet === 1 ? [1] : [1, 2]);
    });
  }

  // A question that ends the attempt still allows KORRIGIEREN: the visit is reported only after it
  if (seite.art === 'C') {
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
        assert.deepEqual(t.log.posts.map((p) => [p.wurf_nr, p.final[0].n, p.korrigiert]), expected);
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
}
