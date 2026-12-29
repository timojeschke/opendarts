// Auto-calibration runs only between legs:
// After corrections (board click, missed throw, key M, correct, undo) nothing is queued. Automatic calibration happens only at the end of a leg after the darts are pulled
// (x01 legGewonnen/kalNachCheck, checkout question when pulling, bot/online checkout immediately with an empty board); after the last leg it stays off.
// Pages without legs (61, 121, atc, cricket, killer, shanghai etc.) have no leg end with calibration and never queue it: never in the middle of a game, only the manual button (#kopfKal, #bmKal) remains.
// While auto-calibration runs (from the start of ruhig() to the end of schritte(), also when skipped or failed), the banner "KALIBRIERT – NICHT WERFEN" is shown (side band 'pause', no dialog).
// Automatic calibration (only after pulling; SPIEL STARTEN does not calibrate) shows no dialog, only the status line at the top right (kam()).
// Before a game the page shows no calibration wait screen, the status line at the top right is enough;
// after a correction the banner stays until calibration has finished; calibration starts after pulling the darts.
// While it runs (or the dialog is open), bots do not throw and throws from the external recognition do not enter the game: bmBelegt().
// Queueing (kalVormerken) is only set by x01 at the end of a leg (legGewonnen/kalNachCheck, checkout question when pulling); not after corrections.
// When pulling, calibration starts immediately; the page's pull handling (bmGezogen) runs only at its end, and only once.
// Manual calibration and restart from the settings (#bmKal, #bmNeu) keep the question and dialog.
// Before every auto-calibration, ruhig() checks the board state (GET /api/state every 500 ms): it calibrates only after 3 s in a row of "Throw" without throws,
// after at most 10 s, with a throw, a stuck takeout or an unreachable board it stays off; a reset never triggers one.
// Calibration 26 s after "Takeout finished" at game start can cause phantom takeouts (throws 0, about 45 s without recognition); directly after pulling it runs clean.
// Calibration during "Takeout in progress" with darts or directly after "Manual reset" makes the takeouts hang.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { htmlDateien, lies, inlineSkripte } from './hilfe.mjs';
import { SpracheDe } from './sprache-de.mjs';

const SEITEN = htmlDateien().filter((n) => lies(n).includes('id="sLos"'));
const GATE = 'bmBelegt()';
const ALT_GATE = "$('bmDlg').classList.contains('an')";
const AUTO_POST = 'POST http://board:3180/api/config/calibration/auto?distortion=true';
const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };

function bmCode(html) {
  const code = inlineSkripte(html).map((s) => s.code).join('\n');
  const m = code.match(/\(\(\)=>\{ const d=document\.createElement\('div'\); d\.className='schleier'; d\.id='bmDlg';[\s\S]*?\n\}\)\(\);/);
  assert.ok(m, 'Warteanzeige-Block nicht gefunden');
  return m[0];
}

// Pull handling of the page: from "// Ziehen:" to before bmZustand (bmGezogen, for x01-like pages including frageWartet)
function zugCode(html) {
  const code = inlineSkripte(html).map((s) => s.code).join('\n');
  const m = code.match(/\/\/ Ziehen:[^\n]*\n[\s\S]*?(?=function bmZustand\(z\)\{)/);
  assert.ok(m, 'Zieh-Verarbeitung (bmGezogen) nicht gefunden');
  return m[0];
}

// bmZustand of the page (count camera throws, detect pulling), including counters; unchanged from the page
function zustandCode(html) {
  const code = inlineSkripte(html).map((s) => s.code).join('\n');
  const m = code.match(/function bmZustand\(z\)\{[\s\S]*?BITTE TIPPEN'(?:\)|,\{[^\n]*?\}\)\)) \} \} \}/);
  assert.ok(m, 'bmZustand nicht gefunden');
  return m[0];
}

function el() {
  const k = new Set(), kinder = {}, hoerer = {};
  return { hidden: false, textContent: '', innerHTML: '', disabled: false, hoerer, focus() {}, appendChild() {},
    classList: { add: (c) => k.add(c), remove: (c) => k.delete(c), contains: (c) => k.has(c) },
    querySelector: (s) => (kinder[s] ||= el()), addEventListener(t, f) { (hoerer[t] ||= []).push(f); } };
}

// Runs the wait-display block and the page's pull handling; board state, game state, fetch and clock are dummies.
// haelt: calibration hangs until loese() is called. fehler: the calibration POST fails.
// board: state of GET /api/state (object, function of the elapsed milliseconds, or null = unreachable); default: calm.
// The clock is fake: setTimeout(f, ms) runs immediately (setImmediate) and advances the clock by ms, there are no real wait times.
const RUHIG = { status: 'Throw', numThrows: 0, event: 'Takeout finished' };
function lade(html, { boardDa, kamera = true, setupOffen = false, haelt = false, fehler = false, haengePost = false, langsamPost = 0, board = RUHIG, autoKal = true } = {}) {
  const ids = {}, aufrufe = [], kamLog = [], log = [], postZeiten = [];
  let dlg, loese, jetzt = 0, pumpt = false;
  // Only with langsamPost: clock in the right order, the earliest timer runs first (otherwise the abort after 60 s would come before the end of the 20 s POST)
  const warteschlange = [], pumpe = () => { if (pumpt) return; pumpt = true; setImmediate(() => { pumpt = false; warteschlange.sort((a, b) => a.at - b.at); const h = warteschlange.shift();
    if (h && !h.weg) { jetzt = Math.max(jetzt, h.at); h.f(); } if (warteschlange.length) pumpe(); }); };
  const halt = new Promise((r) => { loese = r; });
  const dok = { createElement: () => { const e = el(); if (!dlg) dlg = e; return e; }, body: el(), addEventListener() {}, getElementById: (id) => (ids[id] ||= el()) };
  if (setupOffen) dok.getElementById('setup').classList.add('an');
  const ctx = { Sprache: SpracheDe, document: dok, boardDa, kameraAktiv: () => kamera, adresse: () => 'board:3180', kam: (led, text) => kamLog.push([led, text]), einstZu() {},
    fetch: async (url, o = {}) => {
      aufrufe.push(`${o.method || 'GET'} ${url}`);
      if (o.method === 'POST') { postZeiten.push(jetzt); if (haelt) await halt; if (langsamPost) await new Promise((r, nein) => { ctx.setTimeout(r, langsamPost); o.signal.hoerer.push(() => nein(new Error('abgebrochen'))); }); if (haengePost) await new Promise((_, nein) => o.signal.hoerer.push(() => nein(new Error('abgebrochen')))); if (fehler) return { ok: false, status: 500 } }
      else if (!o.method && o.cache !== 'no-store') throw new Error('GET /api/state braucht cache:no-store');
      const z = typeof board === 'function' ? board(jetzt) : board;
      if (!z) throw new Error('nicht erreichbar');
      return { ok: true, json: async () => ({ running: true, ...z }) } },
    Date: { now: () => jetzt }, AbortController: class { signal = { hoerer: [] }; abort() { this.signal.hoerer.forEach((f) => f()); } },
    setTimeout: (f, ms) => { const h = { weg: false, f, at: jetzt + ms };
      if (langsamPost) { warteschlange.push(h); pumpe(); } else setImmediate(() => { if (!h.weg) { jetzt += ms; f(); } }); return h; },
    clearTimeout: (h) => { if (h) h.weg = true; }, log };
  // Page band attrappe: one band element at a time, like the real #ergBand; 'sichtbar' lists the bands currently shown.
  const band = { sichtbar: [], alle: [] };
  const bandKopf = { classList: { contains: (k) => band.sichtbar.length > 0 && band.sichtbar[0].art === k }, querySelector: () => (band.sichtbar.length ? { textContent: band.sichtbar[0].titel } : null) };
  ctx.meldung = (art, titel, text, ms) => { band.sichtbar = [{ art, titel, text, ms }]; band.alle.push(art + ':' + titel); };
  ctx.meldungWeg = () => { band.sichtbar = []; };
  dok.getElementById('ergBand'); ids.ergBand = bandKopf;
  ctx.$ = (id) => dok.getElementById(id);  // bmAnzeige/bmKurzWarten read #stat and #setup
  ctx.window = ctx; ctx.Sprache = SpracheDe; ctx.AUTO_KAL = autoKal;  // Test the flow; in the app it is off
  vm.createContext(ctx);
  vm.runInContext(bmCode(html), ctx);
  // Game state for bmGezogen: base state = the turn can end normally when pulling
  vm.runInContext(`var G={aufnahme:[]}, gesperrt=false, spielLaeuft=true, sieger=null, spielVorbei=false, AUSLOS=null, wartenAufZiehen=false, anwurfWartet=false,
    WUERFE=[], TW=WUERFE, wurfSperre=()=>'', S={offen:null}, spiel=()=>S, P=()=>({bot:false,fern:false}), letztesLeg=()=>false, sitzung=()=>({wuerfe:WUERFE}),
    aufnahmeEnde=()=>{ log.push('ende'); G={aufnahme:[]} }, frageOk=()=>{ log.push('frageOk'); S.offen=null; gesperrt=false; G={aufnahme:[]} },
    ergebnisFertig=()=>{ log.push('ergebnis'); gesperrt=false };`, ctx);
  vm.runInContext(zugCode(html), ctx);
  // Camera throws: dart() remembers the field in the log, feldAusBM returns the raw value
  vm.runInContext(`var BM_TOT_MS=6000, kamWuerfe=0, feldAusBM=(t)=>t, dart=(f)=>{ log.push('dart '+f) };`, ctx);
  vm.runInContext(zustandCode(html), ctx);
  // The self-advance on a stuck takeout has its own tests (ziehen-haengt.test.mjs); here the fake 5 s timer would disturb the clock of those tests.
  vm.runInContext('bmTakeoutPruefen=()=>false', ctx);
  return { dlg, band, ids, aufrufe, kamLog, log, ctx, loese, postZeiten, kamWuerfe: () => vm.runInContext('kamWuerfe', ctx), zeit: () => jetzt, belegt: () => ctx.bmBelegt(),
    vormerken: () => ctx.kalVormerken(), ziehen: (...a) => ctx.kalBeiZiehen(...a), gezogen: () => ctx.bmGezogen(),
    klick: () => (ids.sLos?.hoerer.click || []).forEach((f) => f()) };
}
const warte = async (bed) => { for (let i = 0; i < 200 && !bed(); i++) await new Promise((r) => setImmediate(r)); };
const tick = () => new Promise((r) => setImmediate(r));
const posts = (aufrufe) => aufrufe.filter((a) => a.startsWith('POST'));
const aufPost = (l) => warte(() => posts(l.aufrufe).length > 0);
const fertig = async (l) => { await warte(() => !l.belegt()); await tick(); };

for (const seite of SEITEN) {
  test(`${seite}: SPIEL STARTEN kalibriert nicht (kein POST, kein GET /api/state)`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true });
    l.klick();
    await tick(); await tick();
    assert.equal(l.aufrufe.length, 0, 'keine Anfrage');
    assert.ok(!l.belegt(), 'nicht belegt');
    assert.equal(l.kamLog.length, 0, 'keine Statusänderung');
    assert.ok(!bmCode(lies(seite)).includes('sLos'), 'der Kalibrierblock kennt SPIEL STARTEN nicht');
  });

  test(`${seite}: Ziehen kalibriert einmal, ohne Dialog, nur mit Statuszeile`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true });
    const { dlg, aufrufe, kamLog, belegt } = l;
    l.vormerken(); l.gezogen();
    assert.ok(!dlg.classList.contains('an'), 'kein Dialog');
    assert.ok(belegt(), 'schon die Ruheprüfung belegt die Seite');
    await aufPost(l);
    assert.ok(kamLog.some(([led, t]) => led === 'halb' && t === 'KALIBRIERT ...'));
    assert.ok(aufrufe.slice(0, -1).every((a) => a.startsWith('GET ')), 'vor dem POST nur Zustandsabfragen');
    assert.equal(aufrufe.at(-1), AUTO_POST);
    assert.ok(belegt(), 'während des Laufs belegt');
    await warte(() => !belegt());
    assert.ok(!belegt(), 'danach frei');
    assert.ok(!dlg.classList.contains('an'), 'auch am Ende kein Dialog');
    assert.deepEqual(kamLog.at(-1), ['an', 'BEREIT']);
    assert.equal(posts(aufrufe).length, 1, 'genau eine Kalibrierung');
    assert.ok(kamLog.some(([led, t]) => led === 'halb' && t === 'KALIBRIERT GLEICH ...'), 'Statuszeile während der Ruheprüfung');
  });

  test(`${seite}: scheitert die Kalibrierung, zeigt die Statuszeile den Fehler und gibt frei`, opt, async () => {
    const { dlg, kamLog, vormerken, gezogen, belegt } = lade(lies(seite), { boardDa: true, fehler: true });
    vormerken(); gezogen();
    await warte(() => !belegt());
    assert.ok(!belegt());
    assert.ok(!dlg.classList.contains('an'), 'kein Dialog');
    assert.deepEqual(kamLog.at(-1), ['aus', 'KALIBRIEREN FEHLGESCHLAGEN']);
  });

  // If the external recognition restarts in the middle of calibration, the POST stays without a reply; without an abort the page would stay busy forever and bmZustand skipped every throw
  test(`${seite}: hängt der Kalibrier-POST (externe Erkennung startet neu), bricht er ab und die Seite wird frei`, opt, async () => {
    const { kamLog, vormerken, gezogen, belegt } = lade(lies(seite), { boardDa: true, haengePost: true });
    vormerken(); gezogen();
    await warte(() => !belegt());
    assert.ok(!belegt(), 'nicht mehr belegt');
    assert.deepEqual(kamLog.at(-1), ['aus', 'KALIBRIEREN FEHLGESCHLAGEN']);
  });

  // The calibration POST only replies after "Calibration finished"; a slow but successful calibration must not be aborted
  test(`${seite}: langsamer, aber erfolgreicher Kalibrier-POST (20 s) gilt als gelungen`, opt, async () => {
    const { kamLog, vormerken, gezogen, belegt } = lade(lies(seite), { boardDa: true, langsamPost: 20000 });
    vormerken(); gezogen();
    await warte(() => !belegt());
    assert.deepEqual(kamLog.at(-1), ['an', 'BEREIT']);
    assert.ok(!kamLog.some(([, t]) => t === 'KALIBRIEREN FEHLGESCHLAGEN'));
  });

  test(`${seite}: Kamera-Ereignisse überschreiben die Statuszeile nicht, solange die Kalibrierung läuft`, opt, async () => {
    const { kamLog, vormerken, gezogen, belegt, ctx, loese } = lade(lies(seite), { boardDa: true, haelt: true });
    vormerken(); gezogen();
    ctx.kam('an', 'PFEILE ZIEHEN'); // already during the calm check
    assert.ok(!kamLog.some(([, t]) => t === 'PFEILE ZIEHEN'), 'während des Laufs unterdrückt');
    loese();
    await warte(() => !belegt());
    assert.deepEqual(kamLog.at(-1), ['an', 'BEREIT']);
  });

  test(`${seite}: Bot-Takt und Würfe der externen Erkennung warten über bmBelegt(), nicht über den Dialog allein`, opt, () => {
    const html = lies(seite);
    assert.ok(!html.includes(ALT_GATE), 'keine Prüfung mehr auf den Dialog allein');
    const botTakt = /setInterval\(\(\)=>\{ if\(!spielLaeuft[^\n]*\n/.exec(html);
    const schritt = /const schritt=\(\)=>[^\n]*\n[^\n]*\n/.exec(html);
    if (botTakt || schritt) assert.ok((botTakt || schritt)[0].includes(GATE), 'Bot-Takt prüft bmBelegt()');
    else assert.ok(!html.includes('botNaechste') && !html.includes('botZug'), 'Seite mit Bots ohne erkannten Bot-Takt');
    const eingabe = /if\(bmBelegt\(\)\) break; const f=feldAusBM\(liste\[i\]\);[^\n]*\n[^\n]*\n/.exec(html);
    assert.ok(eingabe && eingabe[0].includes(GATE), 'Wurf der externen Erkennung prüft bmBelegt()');
  });

  test(`${seite}: manuelles Kalibrieren und Neustart zeigen weiter Rückfrage und Dialog`, opt, async () => {
    for (const [knopf, ok, schritte] of [['bmKal', 'BEREIT', 1], ['bmNeu', 'BEREIT', 2]]) {
      const { dlg, ids, aufrufe, kamLog, belegt } = lade(lies(seite), { boardDa: true });
      ids[knopf].onclick();
      assert.ok(dlg.classList.contains('an'), 'Rückfrage offen');
      assert.equal(aufrufe.length, 0, 'noch keine Anfrage vor der Bestätigung');
      assert.ok(belegt(), 'Dialog offen heißt belegt');
      dlg.querySelector('#bmJa').onclick();
      assert.ok(dlg.classList.contains('an'));
      assert.deepEqual(kamLog.at(-1), ['halb', `${knopf === 'bmKal' ? 'KALIBRIEREN' : 'NEU STARTEN'} ...`]);
      await warte(() => kamLog.at(-1)[1] === ok);
      assert.deepEqual(kamLog.at(-1), ['an', ok]);
      assert.equal(aufrufe.filter((a) => !a.includes('/api/state')).length, schritte);
    }
  });
}

for (const seite of SEITEN) {
  test(`${seite}: vorgemerkt + Ziehen kalibriert genau einmal, der Merker ist danach gelöscht`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true });
    const { aufrufe, vormerken, ziehen, belegt } = l;
    vormerken();
    ziehen();
    await aufPost(l);
    assert.deepEqual(posts(aufrufe), [AUTO_POST]);
    await warte(() => !belegt());
    ziehen();
    await tick();
    assert.equal(posts(aufrufe).length, 1, 'zweites Ziehen ohne Vormerken kalibriert nicht');
  });

  // Auto-calibration can set all three cameras to default points; an endless "pull darts" would follow.
  test(`${seite}: AUTO_KAL aus: kalibriert auch vorgemerktes Ziehen nicht und verarbeitet sofort`, opt, () => {
    const { aufrufe, vormerken, gezogen, log } = lade(lies(seite), { boardDa: true, autoKal: false });
    vormerken();
    gezogen();
    assert.equal(aufrufe.length, 0, 'kein Kalibrier-Aufruf');
    assert.deepEqual(log, ['ende'], 'Aufnahme sofort beendet');
  });

  test(`${seite}: Ziehen ohne Vormerken kalibriert nicht und verarbeitet sofort`, opt, () => {
    const { aufrufe, gezogen, log } = lade(lies(seite), { boardDa: true });
    gezogen();
    assert.equal(aufrufe.length, 0);
    assert.deepEqual(log, ['ende'], 'Aufnahme sofort beendet, wie vor der Änderung');
  });

  test(`${seite}: vorgemerkt, aber Erkennung nicht erreichbar oder Kamera aus: keine Kalibrierung, sofort verarbeitet, Merker verfällt`, opt, async () => {
    for (const fall of [{ boardDa: false }, { boardDa: null }, { boardDa: true, kamera: false }]) {
      const { dlg, aufrufe, vormerken, gezogen, log, belegt } = lade(lies(seite), fall);
      vormerken();
      gezogen();
      assert.equal(aufrufe.length, 0, `keine Anfrage bei ${JSON.stringify(fall)}`);
      assert.ok(!dlg.classList.contains('an') && !belegt(), `nichts belegt bei ${JSON.stringify(fall)}`);
      assert.deepEqual(log, ['ende'], `sofort verarbeitet bei ${JSON.stringify(fall)}`);
    }
  });

  test(`${seite}: Würfe und Bots sind während der Kalibrierung gesperrt, danach wieder frei`, opt, async () => {
    const { aufrufe, vormerken, gezogen, belegt, loese } = lade(lies(seite), { boardDa: true, haelt: true });
    vormerken();
    gezogen();
    await tick();
    assert.ok(belegt(), 'belegt, solange die Kalibrierung läuft');
    loese();
    await warte(() => !belegt());
    assert.ok(!belegt());
    assert.equal(posts(aufrufe).length, 1);
  });

  test(`${seite}: Ziehen verarbeitet erst nach dem Ende der Kalibrierung, genau einmal (Erfolg und Fehler)`, opt, async () => {
    for (const fehler of [false, true]) {
      const l = lade(lies(seite), { boardDa: true, haelt: true, fehler });
      const { aufrufe, vormerken, gezogen, belegt, loese, log } = l;
      vormerken();
      gezogen();
      await aufPost(l);
      assert.deepEqual(posts(aufrufe), [AUTO_POST], 'Kalibrierung startet nach der Ruheprüfung');
      await tick(); await tick();
      assert.deepEqual(log, [], 'noch keine Verarbeitung, die Kalibrierung läuft');
      loese();
      await warte(() => log.length > 0);
      await warte(() => !belegt());
      await tick();
      assert.deepEqual(log, ['ende'], `genau eine Verarbeitung nach dem Ende (fehler=${fehler})`);
    }
  });

  test(`${seite}: bestätigt der Spieler während der Kalibrierung selbst, läuft die Verarbeitung nicht doppelt`, opt, async () => {
    // Player OK / Enter: ends the turn itself (aufnahmeEnde replaces G); player taps: the throw counter grows
    for (const aktion of ['ok', 'tippt']) {
      const { aufrufe, vormerken, gezogen, belegt, loese, log, ctx } = lade(lies(seite), { boardDa: true, haelt: true });
      vormerken();
      gezogen();
      await tick();
      if (aktion === 'ok') ctx.aufnahmeEnde(); else ctx.WUERFE.push({ n: 20, m: 1 });
      loese();
      await warte(() => !belegt());
      await tick();
      assert.deepEqual(log, aktion === 'ok' ? ['ende'] : [], `keine zweite Verarbeitung nach Spieler-${aktion}`);
      // the flag is used up anyway: the next pull does not calibrate again
      gezogen();
      await tick();
      assert.equal(posts(aufrufe).length, 1, `kein zweiter Kalibrierlauf nach Spieler-${aktion}`);
    }
  });

  test(`${seite}: bmGezogen läuft nicht doppelt, wenn das Ziehen mehrfach gemeldet wird, während kalibriert wird`, opt, async () => {
    const { aufrufe, vormerken, gezogen, belegt, loese, log } = lade(lies(seite), { boardDa: true, haelt: true });
    vormerken();
    gezogen();
    await tick();
    gezogen(); // second message in the middle of the run: flag gone, processed immediately (as without calibration), the run does not restart
    loese();
    await warte(() => !belegt());
    await tick();
    assert.equal(posts(aufrufe).length, 1, 'ein Lauf');
    assert.deepEqual(log, ['ende'], 'die verzögerte Verarbeitung sieht den geänderten Zustand und verfällt');
  });

  test(`${seite}: Quelltext: nur Spieler-Eingaben merken vor, bmZustand verarbeitet das Ziehen über bmGezogen`, opt, () => {
    const html = lies(seite);
    const einmal = (re, was) => { const m = html.match(re); assert.ok(m, `${was} nicht gefunden`); return m[0]; };
    // Corrections never queue
    assert.match(einmal(/svg\.addEventListener\('click'[^\n]*\n[^\n]*\n[^\n]*\n/, 'Brett-Klick'), /else\{ dart\(f\) \}/);
    assert.match(einmal(/\$\('btnMiss'\)\.onclick=[^\n]*/, 'btnMiss'), /else\{ dart\(\{n:0,m:0\}\) \}/);
    const tasteM = einmal(/e\.key==='m'\|\|e\.key==='M'\)\{ [^\n]{0,40}/, 'Taste M');
    assert.ok(!tasteM.includes('kalVormerken'), 'Taste M merkt nicht vor');
    assert.ok(!/kalVormerken/.test(einmal(/function zurueck\(\)\{[^\n]*/, 'zurueck')), 'zurueck merkt nicht vor');
    assert.ok(!/kalVormerken/.test(einmal(/function korrigieren\(i,f\)\{[^\n]*/, 'korrigieren')), 'korrigieren merkt nicht vor');
    const zweig = einmal(/if\(n<kamWuerfe\)\{[^\n]*/, 'bmZustand n<kamWuerfe');
    assert.match(zweig, /kamWuerfe=n; if\(n===0&&window\.Konto\) Konto\.tempoFrei\([^)]*(?:\(\))?[^)]*\); if\(n===0\) bmGezogen\(\); return \}/, 'Konto.tempoFrei sofort, dann bmGezogen, vor allen return-Zweigen');
    assert.ok(!zweig.includes('aufnahmeEnde') && !zweig.includes('frageOk'), 'keine Verarbeitung mehr direkt im Zweig');
    const zug = zugCode(html);
    assert.match(zug, /kalBeiZiehen\(\(\)=>\{/, 'bmGezogen übergibt die Verarbeitung an kalBeiZiehen');
    assert.match(zug, /aufnahmeEnde\(/);
    // Bots, remote opponents, replays and demo call dart() directly and never queue
    for (const m of html.matchAll(/^.*(?:botWirft=true|dart\([^)]*,true\)|vonBot=true).*$/gm)) assert.ok(!m[0].includes('kalVormerken'), `Bot-Zeile merkt vor: ${m[0].slice(0, 80)}`);
    const vorkommen = (html.match(/kalVormerken\(\)/g) || []).length;
    // x01 only: kalNachCheck once and leg end when pulling; all other pages never
    const erwartet = seite === 'x01.html' ? 2 : 0;
    assert.equal(vorkommen, erwartet, 'kalVormerken() nur an den erwarteten Stellen');
  });
}

// Pages with a question (leg end, bust) and waiting for the pull: frageOk and ergebnisFertig also run only after calibration
for (const seite of SEITEN.filter((n) => lies(n).includes('function frageWartet'))) {
  test(`${seite}: offene Rückfrage: frageOk läuft beim Ziehen genau einmal, mit Kalibrierung erst danach`, opt, async () => {
    const x01 = seite === 'x01.html';
    const l = lade(lies(seite), { boardDa: true, haelt: true });
    const { aufrufe, vormerken, gezogen, belegt, loese, log, ctx } = l;
    vm.runInContext("S.offen={art:'check',info:'',korr:false}; gesperrt=true", ctx);
    if (!x01) vormerken(); // x01 queues the leg end itself when pulling
    gezogen();
    await aufPost(l);
    assert.equal(posts(aufrufe).length, 1, 'Kalibrierung startet nach der Ruheprüfung');
    await tick();
    assert.deepEqual(log, [], 'Banner bleibt, noch kein frageOk');
    loese();
    await warte(() => !belegt());
    await tick();
    assert.deepEqual(log, ['frageOk']);
  });

  test(`${seite}: offene Rückfrage, Spieler drückt OK während der Kalibrierung: kein zweites frageOk`, opt, async () => {
    const { vormerken, gezogen, belegt, loese, log, ctx } = lade(lies(seite), { boardDa: true, haelt: true });
    vm.runInContext("S.offen={art:'bust',info:'',korr:false}; gesperrt=true", ctx);
    vormerken();
    gezogen();
    await tick();
    ctx.frageOk();
    loese();
    await warte(() => !belegt());
    await tick();
    assert.deepEqual(log, ['frageOk'], 'nur das OK des Spielers');
  });

  test(`${seite}: Warten auf das Ziehen nach dem Leg: ergebnisFertig einmal nach der Kalibrierung, wartenAufZiehen sofort gelöscht`, opt, async () => {
    const { vormerken, gezogen, belegt, loese, log, ctx } = lade(lies(seite), { boardDa: true, haelt: true });
    vm.runInContext('wartenAufZiehen=true; gesperrt=true', ctx);
    vormerken();
    gezogen();
    assert.equal(ctx.wartenAufZiehen, false, 'Kamera-Würfe danach nicht mehr durch wartenAufZiehen blockiert');
    await tick();
    assert.deepEqual(log, []);
    loese();
    await warte(() => !belegt());
    await tick();
    assert.deepEqual(log, ['ergebnis']);
  });

  test(`${seite}: Warten auf das Ziehen, Spieler bestätigt selbst während der Kalibrierung: wartenAufZiehen trotzdem gelöscht, keine Doppelverarbeitung`, opt, async () => {
    const { vormerken, gezogen, belegt, loese, log, ctx } = lade(lies(seite), { boardDa: true, haelt: true });
    vm.runInContext('wartenAufZiehen=true; gesperrt=true', ctx);
    vormerken();
    gezogen();
    await tick();
    vm.runInContext('gesperrt=false; G={aufnahme:[]}', ctx); // Player OK removed the band
    loese();
    await warte(() => !belegt());
    await tick();
    assert.deepEqual(log, []);
    assert.equal(ctx.wartenAufZiehen, false);
  });
}

test('x01.html: Leg-Ende beim Ziehen wird vorgemerkt (Rückfrage offen, Spieler am Zug), sonst nicht', opt, async () => {
  const { aufrufe, gezogen, belegt, log, ctx } = lade(lies('x01.html'), { boardDa: true });
  vm.runInContext("S.offen={art:'bust',info:'',korr:false}; gesperrt=true", ctx);
  gezogen();
  assert.equal(aufrufe.length, 0, 'Bust kalibriert nicht');
  assert.deepEqual(log, ['frageOk']);
  const b = lade(lies('x01.html'), { boardDa: true });
  vm.runInContext("P=()=>({bot:true,fern:false}); S.offen={art:'check',info:'',korr:false}; gesperrt=true", b.ctx);
  b.gezogen();
  assert.equal(b.aufrufe.length, 0, 'Bot-Leg kalibriert nicht');
  assert.ok(!b.belegt() && !belegt());
});

// Calibrate after every checkout, also after the bot, but never after the last leg
test('x01.html: legGewonnen merkt erst nach der Prüfung auf Matchende vor', opt, () => {
  const html = lies('x01.html');
  assert.match(html, /if\(matchGew\)\{[^\n]*return spielEnde\(p\) \}\n  kalNachCheck\(p\);/);
  assert.match(html, /function kalNachCheck\(p\)\{ if\(botWirft&&!p\.bot&&!p\.fern\) return; kalVormerken\(\);/);
  assert.ok(!html.includes('kalJetzt'), 'keine sofortige Kalibrierung mehr (auch nicht beim Ausbullen)');
});

// Player checkout queues, calibration happens at the next pull. Bot or online checkout with an empty board calibrates immediately.
test('x01.html: Spieler-Checkout merkt vor, beim nächsten Ziehen läuft die Kalibrierung', opt, async () => {
  const code = lies('x01.html').match(/function kalNachCheck\(p\)\{[^\n]*\}/)[0];
  const lauf = async (botWirft, p) => {
    const l = lade(lies('x01.html'), { boardDa: true });
    vm.runInContext(`var botWirft=${botWirft}, kamWuerfe=0; ${code}`, l.ctx);
    vm.runInContext(`kalNachCheck(${JSON.stringify(p)})`, l.ctx);
    await tick();
    assert.equal(l.aufrufe.length, 0, 'Vormerken kalibriert nie sofort');
    l.gezogen();
    await fertig(l);
    return posts(l.aufrufe).length;
  };
  assert.equal(await lauf(false, { bot: false }), 1, 'Spieler-Checkout ohne Bots');
  assert.equal(await lauf(true, { bot: false }), 0, 'Spieler-Checkout, Bots werfen: nicht vorgemerkt');
});

test('x01.html: Checkout-Rückfrage beim Ziehen, Spieler am Zug, nicht letztes Leg: kalibriert (Leg-Ende)', opt, async () => {
  const l = lade(lies('x01.html'), { boardDa: true });
  vm.runInContext("S.offen={art:'check',info:'',korr:false}; gesperrt=true", l.ctx);
  l.gezogen();
  await aufPost(l);
  assert.equal(l.band.sichtbar.length, 1, 'Banner läuft');
  await fertig(l);
  assert.equal(posts(l.aufrufe).length, 1);
  assert.deepEqual(l.log, ['frageOk']);
  assert.equal(l.band.sichtbar.length, 0);
});

test('x01.html: Checkout-Rückfrage im letzten Leg: Ziehen beendet ohne Kalibrierung', opt, async () => {
  const l = lade(lies('x01.html'), { boardDa: true });
  vm.runInContext("letztesLeg=()=>true; S.offen={art:'check',info:'',korr:false}; gesperrt=true", l.ctx);
  l.gezogen();
  await tick();
  assert.equal(l.aufrufe.length, 0, 'keine Ruheprüfung, keine Kalibrierung');
  assert.deepEqual(l.log, ['frageOk']);
});

// Banner "KALIBRIERT – NICHT WERFEN"
for (const seite of SEITEN) {
  test(`${seite}: Banner steht von der Ruheprüfung bis zum Ende der Kalibrierung und verschwindet danach`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true, haelt: true });
    assert.equal(l.band.sichtbar.length, 0, 'vorher unsichtbar');
    l.vormerken(); l.gezogen();
    assert.equal(l.band.sichtbar.length, 1, 'schon mit Beginn der Ruheprüfung sichtbar');
    assert.deepEqual(l.band.sichtbar.map((b) => [b.art, b.titel, b.ms]), [['pause', 'KALIBRIERT – NICHT WERFEN', 0]], 'ein Seitenband wie BOT PAUSIERT, gehalten');
    await aufPost(l);
    assert.equal(l.band.sichtbar.length, 1, 'während des Kalibrier-POST sichtbar');
    l.loese();
    await fertig(l);
    assert.equal(l.band.sichtbar.length, 0, 'danach weg');
  });

  test(`${seite}: Banner verschwindet auch bei ausgelassener und fehlgeschlagener Kalibrierung`, opt, async () => {
    const a = lade(lies(seite), { boardDa: true, board: { status: 'Takeout in progress', numThrows: 0, event: 'Takeout started' } });
    a.vormerken(); a.gezogen();
    assert.equal(a.band.sichtbar.length, 1);
    await fertig(a);
    assert.equal(a.band.sichtbar.length, 0, 'ausgelassen: weg');
    assert.ok(a.kamLog.some(([, t]) => t === 'KALIBRIEREN AUSGELASSEN'));
    const f = lade(lies(seite), { boardDa: true, fehler: true });
    f.vormerken(); f.gezogen();
    await fertig(f);
    assert.equal(f.band.sichtbar.length, 0, 'fehlgeschlagen: weg');
    assert.deepEqual(f.kamLog.at(-1), ['aus', 'KALIBRIEREN FEHLGESCHLAGEN']);
  });

  test(`${seite}: ohne Vormerken (Korrektur) erscheint kein Banner und es wird nicht kalibriert`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true });
    l.gezogen();
    await tick();
    assert.equal(l.band.sichtbar.length, 0);
    assert.equal(posts(l.aufrufe).length, 0);
  });
}

// One calibration banner per page: only the page band, no second overlay (markup, CSS, JS) left over
for (const seite of SEITEN) {
  test(`${seite}: genau ein Kalibrier-Banner, über das Seitenband, ohne eigenes Overlay`, opt, async () => {
    const html = lies(seite);
    assert.ok(!/kal-anzeige|kalAnzeige|kal-box|kal-ring|kal-text/.test(html), 'kein eigenes Overlay-Markup');
    assert.equal((html.match(/Sprache\.t\('KALIBRIERT – NICHT WERFEN'\)/g) || []).length, 1, 'ein Text, einmal');
    const l = lade(html, { boardDa: true, haelt: true });
    l.vormerken(); l.gezogen();
    await aufPost(l);
    assert.equal(l.band.sichtbar.length, 1, 'genau ein sichtbares Banner');
    assert.equal(l.band.alle.length, 1, 'genau ein Banner je Lauf aufgebaut');
    l.loese(); await fertig(l);
    assert.equal(l.band.sichtbar.length, 0);
  });
  test(`${seite}: ohne window.AUTO_KAL kein Banner`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true, autoKal: false });
    l.vormerken(); l.gezogen(); await tick();
    assert.equal(l.band.alle.length, 0);
  });
}

test('Kalibrier-Overlay-CSS ist entfernt', opt, () => {
  for (const f of ['assets/vollbild.css', 'assets/opendarts.css']) assert.ok(!/kal-(anzeige|box|ring|text)|kalDreh|kalPuls/.test(lies(f)), f);
});

test('Kalibrier-Banner hat eine englische Fassung', opt, () => assert.match(lies('assets/sprache-en.js'), /"KALIBRIERT – NICHT WERFEN": "CALIBRATING – DO NOT THROW"/));

test('Alle Spielseiten mit SPIEL STARTEN sind erfasst', opt, () => assert.equal(SEITEN.length, 15));

// Calm check (ruhig): calibration only with a calm board and never after a reset
const RESET = { status: 'Throw', numThrows: 0, event: 'Manual reset' };
const ausgelassen = (l) => { assert.equal(posts(l.aufrufe).length, 0, 'keine Kalibrierung'); assert.deepEqual(l.kamLog.at(-1), ['halb', 'KALIBRIEREN AUSGELASSEN']); assert.ok(!l.belegt(), 'danach frei'); };

for (const seite of SEITEN) {
  test(`${seite}: Reset-Ereignis nach dem Ziehen löst keine Kalibrierung aus, still weiter, Merker gelöscht`, opt, async () => {
    for (const event of ['Manual reset', 'Reset', 'manual RESET']) {
      const l = lade(lies(seite), { boardDa: true, board: { ...RESET, event } });
      l.vormerken();
      l.gezogen();
      assert.ok(l.belegt(), 'Ruheprüfung belegt');
      await fertig(l);
      assert.equal(posts(l.aufrufe).length, 0, `keine Kalibrierung bei ${event}`);
      assert.ok(!l.kamLog.some(([, t]) => /KALIBRIER/.test(t)), 'keine Kalibrier-Statusmeldung (nur das normale Kamera-Ereignis)');
      assert.deepEqual(l.log, ['ende'], 'Zieh-Verarbeitung läuft trotzdem, genau einmal');
      assert.equal(l.zeit(), 0, 'sofort entschieden, nicht erst nach der Ruhezeit');
      const vorher = l.aufrufe.length;
      l.gezogen(); await fertig(l);
      assert.equal(l.aufrufe.length, vorher, 'Merker gelöscht: kein weiterer Lauf');
    }
  });

  test(`${seite}: Takeout mit Würfen (Pfeile stecken) löst beim Ziehen keine Kalibrierung aus`, opt, async () => {
    for (const n of [3, 2, 1]) {
      const takeout = { status: 'Takeout in progress', numThrows: n, event: 'Takeout started' };
      const b = lade(lies(seite), { boardDa: true, board: takeout });
      b.vormerken(); b.gezogen();
      await fertig(b);
      ausgelassen(b);
      assert.ok(b.zeit() < 1000, 'bricht sofort ab, wartet nicht');
      assert.deepEqual(b.log, ['ende']);
    }
  });

  test(`${seite}: fällt während der Ruhe ein Wurf, wird nicht kalibriert; die Zieh-Verarbeitung läuft einmal`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true, board: (t) => (t < 1500 ? RUHIG : { ...RUHIG, numThrows: 1 }) });
    l.vormerken(); l.gezogen();
    await fertig(l);
    ausgelassen(l);
    assert.deepEqual(l.log, ['ende']);
    assert.ok(l.zeit() < 3000);
  });

  test(`${seite}: erst nach 3 s ununterbrochener Ruhe wird kalibriert (Takt 500 ms), mit Statuszeile „KALIBRIERT GLEICH ...“`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true });
    l.vormerken(); l.gezogen();
    await warte(() => l.kamLog.length > 0);
    assert.deepEqual(l.kamLog[0], ['halb', 'KALIBRIERT GLEICH ...']);
    assert.ok(l.belegt(), 'während der Ruheprüfung belegt');
    assert.equal(posts(l.aufrufe).length, 0);
    await aufPost(l);
    assert.deepEqual(l.postZeiten, [3000]);
    assert.equal(l.aufrufe.filter((a) => a.startsWith('GET ')).length, 7, 'Lesungen bei 0, 500 ... 3000 ms');
    await fertig(l);
    assert.deepEqual(l.log, ['ende'], 'weiter() erst nach der Kalibrierung');
    assert.deepEqual(l.kamLog.at(-1), ['an', 'BEREIT']);
  });

  test(`${seite}: Unterbrechung der Ruhe startet die 3 s neu; Status „THROW“ gilt unabhängig von der Schreibweise`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true, board: (t) => (t < 1500 ? { ...RUHIG, status: 'Takeout in progress' } : { ...RUHIG, status: 'THROW' }) });
    l.vormerken(); l.gezogen();
    await aufPost(l);
    assert.deepEqual(l.postZeiten, [4500]);
    await fertig(l);
  });

  test(`${seite}: hängender Takeout (nie ruhig) oder unruhiges Board: nach höchstens 10 s ausgelassen, normal weiter`, opt, async () => {
    const haengt = lade(lies(seite), { boardDa: true, board: { ...RUHIG, status: 'Takeout in progress', event: 'Takeout started' } });
    haengt.vormerken(); haengt.gezogen();
    await fertig(haengt);
    ausgelassen(haengt);
    assert.ok(haengt.zeit() >= 10000 && haengt.zeit() <= 10500, `Wartezeit ${haengt.zeit()} ms`);
    assert.deepEqual(haengt.log, ['ende']);
    // 2.5 s calm, then restless again, then 2.5 s calm: never 3 s in a row
    const flattert = lade(lies(seite), { boardDa: true, board: (t) => (t % 3000 < 2500 ? RUHIG : { ...RUHIG, status: 'Takeout in progress' }) });
    flattert.vormerken(); flattert.gezogen();
    await fertig(flattert);
    ausgelassen(flattert);
    assert.deepEqual(flattert.log, ['ende']);
  });

  test(`${seite}: externe Erkennung nicht erreichbar oder ohne Antwort: ausgelassen, normal weiter`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true, board: null });
    l.vormerken(); l.gezogen();
    await fertig(l);
    ausgelassen(l);
    assert.deepEqual(l.log, ['ende']);
  });

  test(`${seite}: ausgelassene Kalibrierung: Spieler ändert währenddessen etwas, dann läuft die Zieh-Verarbeitung nicht doppelt`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true, board: null });
    l.vormerken(); l.gezogen();
    l.ctx.aufnahmeEnde(); // Player confirms by themselves
    await fertig(l);
    assert.deepEqual(l.log, ['ende']);
  });
}

test('Der Kalibrierblock ist in allen 15 Spielseiten identisch (eine übersetzte Fassung)', opt, () => {
  const basis = bmCode(lies('x01.html'));
  assert.ok(basis.includes('Sprache.t('), 'die Fassung ist übersetzt');
  for (const seite of SEITEN) assert.equal(bmCode(lies(seite)), basis, `${seite} weicht ab`);
  assert.match(basis, /const KAL_RUHE_MS=3000, KAL_RUHE_MAX_MS=10000, KAL_TAKT_MS=500/);
});

test('Jeder Auto-Kalibrierpfad geht durch autoKal (und damit durch die Ruheprüfung); nur der Dialog ruft schritte direkt', opt, () => {
  for (const seite of SEITEN) {
    const code = bmCode(lies(seite));
    assert.deepEqual([...code.matchAll(/schritte\(([^)]*)\)/g)].map((m) => m[1]).sort(), ['AKT.kal', 'a', 'a'], `${seite}: schritte() nur aus autoKal und los() (plus die Definition)`);
    assert.equal([...code.matchAll(/autoKal\(/g)].length, 1, `${seite}: genau ein Aufrufer (Ziehen)`);
    assert.match(code, /kameraAktiv\(\)\?autoKal\(\):null/);
    assert.ok(!code.includes('autoKal(true)') && !code.includes('autoKal(false)'), `${seite}: autoKal hat keinen Parameter mehr`);
    assert.ok(!/sLos|los0/.test(code), `${seite}: keine Kalibrierung bei SPIEL STARTEN`);
  }
});

// Camera throws are not lost through the calm check: bmZustand leaves them open while the page is busy and reads them after the run
const DART = (n) => ({ status: 'Throw', numThrows: n, event: 'Throw detected', throws: ['T20', 'S5', 'D1'].slice(0, n) });

for (const seite of SEITEN) {
  test(`${seite}: Dart während der Ruheprüfung nach dem Ziehen wird nach dem Leg-Abschluss gezählt`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true, board: (t) => (t < 500 ? RUHIG : DART(2)) });
    l.vormerken();
    l.gezogen();
    await warte(() => l.kamLog.length > 0);
    l.ctx.bmZustand(DART(1));
    l.ctx.bmZustand(DART(2)); // zwei Darts, beide offen
    assert.equal(l.kamWuerfe(), 0);
    await fertig(l);
    assert.equal(posts(l.aufrufe).length, 0, 'keine Kalibrierung');
    assert.deepEqual(l.log, ['ende', 'dart T20', 'dart S5'], 'erst die Verarbeitung des Ziehens, dann die offenen Würfe in Reihenfolge');
    assert.equal(l.kamWuerfe(), 2);
  });

  test(`${seite}: nach echter Kalibrierung keine Doppelzählung und keine neue Kalibrierung`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true });
    l.vormerken();
    l.gezogen();
    await fertig(l);
    assert.equal(posts(l.aufrufe).length, 1);
    assert.deepEqual(l.log, ['ende'], 'nur die Verarbeitung des Ziehens');
    assert.equal(l.kamWuerfe(), 0);
    // Page state was higher than the board after calibration (n<kamWuerfe): runs like a pull, without flag, without loop
    const k = lade(lies(seite), { boardDa: true });
    vm.runInContext('kamWuerfe=2', k.ctx);
    k.vormerken(); k.gezogen();
    await fertig(k);
    await tick(); await tick();
    assert.equal(posts(k.aufrufe).length, 1, 'genau eine Kalibrierung, keine zweite durch das Nachholen');
    assert.equal(k.kamWuerfe(), 0);
    assert.ok(k.aufrufe.filter((a) => a.startsWith('GET ')).length <= 9, 'Lesungen der Ruheprüfung plus eine zum Nachholen, keine Schleife');
  });

  test(`${seite}: Würfe während des Dialogs bleiben ebenfalls offen`, opt, () => {
    const l = lade(lies(seite), { boardDa: true });
    l.ids.bmKal.onclick(); // Dialog offen = belegt
    l.ctx.bmZustand(DART(1));
    assert.deepEqual(l.log, []);
    assert.equal(l.kamWuerfe(), 0);
  });
}

test('x01.html: Checkout von Bot oder Online-Gegner kalibriert sofort, solange kein eigener Pfeil steckt', opt, async () => {
  const code = lies('x01.html').match(/function kalNachCheck\(p\)\{[^\n]*\}/)[0];
  const lauf = async (p, kamWuerfe) => {
    const l = lade(lies('x01.html'), { boardDa: true });
    vm.runInContext(`var botWirft=true, kamWuerfe=${kamWuerfe}; ${code}`, l.ctx);   // online turns also run with botWirft (einspielen)
    vm.runInContext(`kalNachCheck(${JSON.stringify(p)})`, l.ctx);
    await fertig(l);
    return posts(l.aufrufe).length;
  };
  assert.equal(await lauf({ bot: true }, 0), 1, 'Bot-Checkout, Brett leer: sofort');
  assert.equal(await lauf({ fern: true }, 0), 1, 'Online-Gegner checkt, Brett leer: sofort');
  assert.equal(await lauf({ bot: true }, 2), 0, 'eigene Pfeile stecken noch: erst beim Ziehen');
});

// Two local players calibrate right after pulling after the check. Whoever taps OK first would otherwise start the leg, and the next player throws into the calm check.
test('x01.html: neues Leg mit steckenden Pfeilen wartet aufs Ziehen, kalibriert und sagt erst danach Game on', opt, async () => {
  const html = lies('x01.html');
  assert.match(html, /if\(wartenAufZiehen&&!runde\.some\(x=>x\.fern\)\)\{ anwurfWartet=true; return anwurfBand\(\)/, 'Online führt der Server, dort kein Halt');
  const l = lade(html, { boardDa: true, haelt: true });
  vm.runInContext("anwurfWartet=true; anwurfLos=()=>{ log.push('game on'); anwurfWartet=false }; anwurfGezogen=()=>anwurfLos()", l.ctx);   // no minimum time pending at a new leg
  l.vormerken(); // legGewonnen → kalNachCheck
  l.gezogen();
  await aufPost(l);
  assert.deepEqual(l.log, [], 'kein Game on während der Kalibrierung');
  l.loese();
  await fertig(l);
  assert.deepEqual(l.log, ['game on']);
  assert.equal(posts(l.aufrufe).length, 1);
});
