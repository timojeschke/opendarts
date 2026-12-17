// Anforderung: Die Auto-Kalibrierung kam zum falschen Zeitpunkt. Künftig gilt „Nur zwischen Legs“:
// Nach Korrekturen (Brett-Klick, Fehlwurf, Taste M, Korrigieren, Rückgängig) wird nie mehr vorgemerkt. Automatisch kalibriert wird nur am Leg-Ende nach dem Ziehen
// (x01 legGewonnen/kalNachCheck, Checkout-Rückfrage beim Ziehen, Bot/Online-Checkout sofort bei leerem Brett); nach dem letzten Leg bleibt es aus.
// Seiten ohne Legs (61, 121, atc, cricket, killer, shanghai usw.) haben kein Leg-Ende mit Kalibrierung und merken nie vor: nie mitten im Spiel, nur der Knopf von Hand (#kopfKal, #bmKal) bleibt.
// Solange die Auto-Kalibrierung läuft (ab Beginn von ruhig() bis Ende von schritte(), auch bei ausgelassen und fehlgeschlagen), steht das Banner „KALIBRIERT – NICHT WERFEN“ (#kalAnzeige, kein Dialog) mit drehendem Ring (nur transform/opacity, bei reduzierter Bewegung still).
// Automatische Kalibrierung (nur nach dem Ziehen; SPIEL STARTEN kalibriert nicht mehr) zeigt keinen Dialog, nur die Statuszeile oben rechts (kam()).
// Anforderung: Vor einem Spiel zeigt die Seite keinen Wartebildschirm zur Kalibrierung, es genügt die Statuszeile oben rechts;
// nach dem Korrigieren bleibt das Banner bis zum Ende der Kalibrierung stehen, nach dem Herausziehen beginnt sie.
// Solange sie läuft (oder der Dialog offen ist), werfen Bots nicht und Würfe der externen Erkennung gehen nicht ins Spiel: bmBelegt().
// Vormerken (kalVormerken) setzt nur noch x01 am Leg-Ende (legGewonnen/kalNachCheck, Checkout-Rückfrage beim Ziehen); nicht mehr nach Korrekturen.
// Beim Ziehen startet die Kalibrierung sofort; die Zieh-Verarbeitung der Seite (bmGezogen) läuft erst an ihrem Ende, und nur einmal.
// Manuelles Kalibrieren und Neustart aus den Einstellungen (#bmKal, #bmNeu) behalten Rückfrage und Dialog.
// Vor jeder Auto-Kalibrierung prüft ruhig() den Board-Zustand (GET /api/state alle 500 ms): erst nach 3 s am Stück „Throw“ ohne Würfe wird kalibriert,
// nach höchstens 10 s, bei einem Wurf, hängendem Takeout oder nicht erreichbarem Board bleibt sie aus; ein Reset löst nie eine aus.
// Beobachtung: Kalibrierung 26 s nach „Takeout finished“ am Spielstart brachte Phantom-Takeouts (Würfe 0, ca. 45 s ohne Erkennung); die Läufe direkt nach dem Ziehen liefen sauber.
// Beobachtung: Kalibrierung bei „Takeout in progress“ mit Pfeilen und direkt nach „Manual reset“, danach hingen die Takeouts.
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

// Zieh-Verarbeitung der Seite: von „// Ziehen:“ bis vor bmZustand (bmGezogen, bei x01-artigen Seiten samt frageWartet)
function zugCode(html) {
  const code = inlineSkripte(html).map((s) => s.code).join('\n');
  const m = code.match(/\/\/ Ziehen:[^\n]*\n[\s\S]*?(?=function bmZustand\(z\)\{)/);
  assert.ok(m, 'Zieh-Verarbeitung (bmGezogen) nicht gefunden');
  return m[0];
}

// bmZustand der Seite (Kamera-Würfe zählen, Ziehen erkennen), samt Zählern; unverändert aus der Seite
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

// Führt den Warteanzeige-Block und die Zieh-Verarbeitung der Seite aus; Board-Zustand, Spielzustand, fetch und Uhr sind Attrappen.
// haelt: die Kalibrierung hängt, bis loese() gerufen wird. fehler: der Kalibrier-POST scheitert.
// board: Zustand von GET /api/state (Objekt, Funktion der vergangenen Millisekunden oder null = nicht erreichbar); Standard: ruhig.
// Die Uhr ist gefälscht: setTimeout(f, ms) läuft sofort (setImmediate) und stellt sie um ms vor, echte Wartezeiten gibt es nicht.
const RUHIG = { status: 'Throw', numThrows: 0, event: 'Takeout finished' };
function lade(html, { boardDa, kamera = true, setupOffen = false, haelt = false, fehler = false, haengePost = false, langsamPost = 0, board = RUHIG, autoKal = true } = {}) {
  const ids = {}, aufrufe = [], kamLog = [], log = [], postZeiten = [];
  let dlg, anzeige, loese, jetzt = 0, pumpt = false;
  // Nur mit langsamPost: Uhr in richtiger Reihenfolge, der früheste Zeitgeber läuft zuerst (sonst käme der Abbruch nach 60 s vor dem Ende des 20-s-POST)
  const warteschlange = [], pumpe = () => { if (pumpt) return; pumpt = true; setImmediate(() => { pumpt = false; warteschlange.sort((a, b) => a.at - b.at); const h = warteschlange.shift();
    if (h && !h.weg) { jetzt = Math.max(jetzt, h.at); h.f(); } if (warteschlange.length) pumpe(); }); };
  const halt = new Promise((r) => { loese = r; });
  const dok = { createElement: () => { const e = el(); if (dlg) anzeige = e; else dlg = e; return e; }, body: el(), addEventListener() {}, getElementById: (id) => (ids[id] ||= el()) };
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
  ctx.$ = (id) => dok.getElementById(id);  // bmAnzeige/bmKurzWarten (Board) lesen #stat und #setup
  ctx.window = ctx; ctx.Sprache = SpracheDe; ctx.AUTO_KAL = autoKal;  // Ablauf testen; in der App ist er aus
  vm.createContext(ctx);
  vm.runInContext(bmCode(html), ctx);
  // Spielzustand für bmGezogen: Grundzustand = Aufnahme kann beim Ziehen normal beendet werden
  vm.runInContext(`var G={aufnahme:[]}, gesperrt=false, spielLaeuft=true, sieger=null, spielVorbei=false, AUSLOS=null, wartenAufZiehen=false, anwurfWartet=false,
    WUERFE=[], TW=WUERFE, wurfSperre=()=>'', S={offen:null}, spiel=()=>S, P=()=>({bot:false,fern:false}), letztesLeg=()=>false, sitzung=()=>({wuerfe:WUERFE}),
    aufnahmeEnde=()=>{ log.push('ende'); G={aufnahme:[]} }, frageOk=()=>{ log.push('frageOk'); S.offen=null; gesperrt=false; G={aufnahme:[]} },
    ergebnisFertig=()=>{ log.push('ergebnis'); gesperrt=false };`, ctx);
  vm.runInContext(zugCode(html), ctx);
  // Kamera-Würfe: dart() merkt sich das Feld im Protokoll, feldAusBM liefert den Rohwert
  vm.runInContext(`var BM_TOT_MS=6000, kamWuerfe=0, feldAusBM=(t)=>t, dart=(f)=>{ log.push('dart '+f) };`, ctx);
  vm.runInContext(zustandCode(html), ctx);
  // Das Eigenweiterschalten bei hängendem Takeout (Board) hat eigene Tests (ziehen-haengt.test.mjs); hier würde der gefälschte 5-s-Zeitgeber die Uhr dieser Tests verstellen.
  vm.runInContext('bmTakeoutPruefen=()=>false', ctx);
  return { dlg, anzeige, ids, aufrufe, kamLog, log, ctx, loese, postZeiten, kamWuerfe: () => vm.runInContext('kamWuerfe', ctx), zeit: () => jetzt, belegt: () => ctx.bmBelegt(),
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

  // Startet die externe Erkennung mitten in der Kalibrierung neu, bleibt der POST ohne Antwort; ohne Abbruch bliebe die Seite für immer belegt und bmZustand übersprang jeden Wurf
  test(`${seite}: hängt der Kalibrier-POST (externe Erkennung startet neu), bricht er ab und die Seite wird frei`, opt, async () => {
    const { kamLog, vormerken, gezogen, belegt } = lade(lies(seite), { boardDa: true, haengePost: true });
    vormerken(); gezogen();
    await warte(() => !belegt());
    assert.ok(!belegt(), 'nicht mehr belegt');
    assert.deepEqual(kamLog.at(-1), ['aus', 'KALIBRIEREN FEHLGESCHLAGEN']);
  });

  // Der Kalibrier-POST antwortet erst nach „Calibration finished“; eine langsame, aber erfolgreiche Kalibrierung darf nicht abgebrochen werden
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
    ctx.kam('an', 'PFEILE ZIEHEN'); // schon während der Ruheprüfung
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

  // Board: die Auto-Kalibrierung setzte alle drei Kameras auf Standardpunkte, danach endloses „Pfeile ziehen“.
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
    // Spieler-OK / Enter: beendet die Aufnahme selbst (aufnahmeEnde ersetzt G); Spieler tippt: der Wurfzähler wächst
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
      // der Merker ist trotzdem verbraucht: das nächste Ziehen kalibriert nicht noch einmal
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
    gezogen(); // zweite Meldung mitten im Lauf: Merker weg, sofort verarbeitet (wie ohne Kalibrierung), der Lauf startet nicht neu
    loese();
    await warte(() => !belegt());
    await tick();
    assert.equal(posts(aufrufe).length, 1, 'ein Lauf');
    assert.deepEqual(log, ['ende'], 'die verzögerte Verarbeitung sieht den geänderten Zustand und verfällt');
  });

  test(`${seite}: Quelltext: nur Spieler-Eingaben merken vor, bmZustand verarbeitet das Ziehen über bmGezogen`, opt, () => {
    const html = lies(seite);
    const einmal = (re, was) => { const m = html.match(re); assert.ok(m, `${was} nicht gefunden`); return m[0]; };
    // Korrekturen merken nie vor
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
    // Bots, Fern-Gegner, Replays und Demo rufen dart() direkt und merken nie vor
    for (const m of html.matchAll(/^.*(?:botWirft=true|dart\([^)]*,true\)|vonBot=true).*$/gm)) assert.ok(!m[0].includes('kalVormerken'), `Bot-Zeile merkt vor: ${m[0].slice(0, 80)}`);
    const vorkommen = (html.match(/kalVormerken\(\)/g) || []).length;
    // nur x01: kalNachCheck einmal und Leg-Ende beim Ziehen; alle anderen Seiten nie
    const erwartet = seite === 'x01.html' ? 2 : 0;
    assert.equal(vorkommen, erwartet, 'kalVormerken() nur an den erwarteten Stellen');
  });
}

// Seiten mit Rückfrage (Leg-Ende, Bust) und Warten auf das Ziehen: frageOk und ergebnisFertig laufen ebenfalls erst nach der Kalibrierung
for (const seite of SEITEN.filter((n) => lies(n).includes('function frageWartet'))) {
  test(`${seite}: offene Rückfrage: frageOk läuft beim Ziehen genau einmal, mit Kalibrierung erst danach`, opt, async () => {
    const x01 = seite === 'x01.html';
    const l = lade(lies(seite), { boardDa: true, haelt: true });
    const { aufrufe, vormerken, gezogen, belegt, loese, log, ctx } = l;
    vm.runInContext("S.offen={art:'check',info:'',korr:false}; gesperrt=true", ctx);
    if (!x01) vormerken(); // x01 merkt das Leg-Ende beim Ziehen selbst vor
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
    vm.runInContext('gesperrt=false; G={aufnahme:[]}', ctx); // Spieler-OK hat das Band weggenommen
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

// Anforderung: nach jedem Checkout kalibrieren, auch nach dem Bot, aber nie nach dem letzten Leg
test('x01.html: legGewonnen merkt erst nach der Prüfung auf Matchende vor', opt, () => {
  const html = lies('x01.html');
  assert.match(html, /if\(matchGew\)\{[^\n]*return spielEnde\(p\) \}\n  kalNachCheck\(p\);/);
  assert.match(html, /function kalNachCheck\(p\)\{ if\(botWirft&&!p\.bot&&!p\.fern\) return; kalVormerken\(\);/);
  assert.ok(!html.includes('kalJetzt'), 'keine sofortige Kalibrierung mehr (auch nicht beim Ausbullen)');
});

// Spieler-Checkout merkt vor, kalibriert wird beim nächsten Ziehen. Bot- oder Online-Checkout bei leerem Brett kalibriert sofort.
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
  assert.ok(!l.anzeige.hidden, 'Banner läuft');
  await fertig(l);
  assert.equal(posts(l.aufrufe).length, 1);
  assert.deepEqual(l.log, ['frageOk']);
  assert.ok(l.anzeige.hidden);
});

test('x01.html: Checkout-Rückfrage im letzten Leg: Ziehen beendet ohne Kalibrierung', opt, async () => {
  const l = lade(lies('x01.html'), { boardDa: true });
  vm.runInContext("letztesLeg=()=>true; S.offen={art:'check',info:'',korr:false}; gesperrt=true", l.ctx);
  l.gezogen();
  await tick();
  assert.equal(l.aufrufe.length, 0, 'keine Ruheprüfung, keine Kalibrierung');
  assert.deepEqual(l.log, ['frageOk']);
});

// Banner „KALIBRIERT – NICHT WERFEN“
for (const seite of SEITEN) {
  test(`${seite}: Banner steht von der Ruheprüfung bis zum Ende der Kalibrierung und verschwindet danach`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true, haelt: true });
    assert.ok(l.anzeige.hidden, 'vorher unsichtbar');
    assert.match(l.anzeige.innerHTML, /KALIBRIERT – NICHT WERFEN/);
    assert.ok(!/<button/.test(l.anzeige.innerHTML), 'kein Dialog, keine Knöpfe');
    l.vormerken(); l.gezogen();
    assert.ok(!l.anzeige.hidden, 'schon mit Beginn der Ruheprüfung sichtbar');
    await aufPost(l);
    assert.ok(!l.anzeige.hidden, 'während des Kalibrier-POST sichtbar');
    l.loese();
    await fertig(l);
    assert.ok(l.anzeige.hidden, 'danach weg');
  });

  test(`${seite}: Banner verschwindet auch bei ausgelassener und fehlgeschlagener Kalibrierung`, opt, async () => {
    const a = lade(lies(seite), { boardDa: true, board: { status: 'Takeout in progress', numThrows: 0, event: 'Takeout started' } });
    a.vormerken(); a.gezogen();
    assert.ok(!a.anzeige.hidden);
    await fertig(a);
    assert.ok(a.anzeige.hidden, 'ausgelassen: weg');
    assert.ok(a.kamLog.some(([, t]) => t === 'KALIBRIEREN AUSGELASSEN'));
    const f = lade(lies(seite), { boardDa: true, fehler: true });
    f.vormerken(); f.gezogen();
    await fertig(f);
    assert.ok(f.anzeige.hidden, 'fehlgeschlagen: weg');
    assert.deepEqual(f.kamLog.at(-1), ['aus', 'KALIBRIEREN FEHLGESCHLAGEN']);
  });

  test(`${seite}: ohne Vormerken (Korrektur) erscheint kein Banner und es wird nicht kalibriert`, opt, async () => {
    const l = lade(lies(seite), { boardDa: true });
    l.gezogen();
    await tick();
    assert.ok(l.anzeige.hidden);
    assert.equal(posts(l.aufrufe).length, 0);
  });
}

test('Banner-CSS: nur transform/opacity animiert, bei reduzierter Bewegung still, Klicks gehen durch', opt, () => {
  const css = lies('assets/vollbild.css');
  const k = [...css.matchAll(/@keyframes kal(?:Dreh|Puls)\{[^@]*?\}\}?/g)].map((m) => m[0]).join('\n');
  assert.ok(/transform/.test(k) && /opacity/.test(k));
  assert.ok(!/(box-shadow|width|height|top|left|filter)\s*:/.test(k), 'keine anderen Eigenschaften animiert');
  assert.match(css, /prefers-reduced-motion:reduce\)\{\.kal-ring::before,\.kal-ring svg\{animation:none\}/);
  assert.match(css, /\.kal-anzeige\{[^}]*pointer-events:none/);
});

test('Alle Spielseiten mit SPIEL STARTEN sind erfasst', opt, () => assert.equal(SEITEN.length, 15));

// Ruheprüfung (ruhig): Kalibrierung nur bei ruhigem Board und nie nach einem Reset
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
    // 2,5 s ruhig, dann wieder unruhig, dann 2,5 s ruhig: nie 3 s am Stück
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
    l.ctx.aufnahmeEnde(); // Spieler bestätigt selbst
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

// Kamera-Würfe gehen durch die Ruheprüfung nicht verloren: bmZustand lässt sie offen, solange die Seite belegt ist, und liest sie nach dem Lauf nach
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
    // Stand der Seite war höher als das Board nach der Kalibrierung (n<kamWuerfe): läuft wie ein Ziehen, ohne Merker, ohne Schleife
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
    vm.runInContext(`var botWirft=true, kamWuerfe=${kamWuerfe}; ${code}`, l.ctx);   // auch Online-Züge laufen mit botWirft (einspielen)
    vm.runInContext(`kalNachCheck(${JSON.stringify(p)})`, l.ctx);
    await fertig(l);
    return posts(l.aufrufe).length;
  };
  assert.equal(await lauf({ bot: true }, 0), 1, 'Bot-Checkout, Brett leer: sofort');
  assert.equal(await lauf({ fern: true }, 0), 1, 'Online-Gegner checkt, Brett leer: sofort');
  assert.equal(await lauf({ bot: true }, 2), 0, 'eigene Pfeile stecken noch: erst beim Ziehen');
});

// Anforderung: lokal zu zweit nach dem Check direkt nach dem Ziehen kalibrieren. Wer erst OK tippt, startet sonst das Leg, und der Nächste wirft in die Ruheprüfung.
test('x01.html: neues Leg mit steckenden Pfeilen wartet aufs Ziehen, kalibriert und sagt erst danach Game on', opt, async () => {
  const html = lies('x01.html');
  assert.match(html, /if\(wartenAufZiehen&&!runde\.some\(x=>x\.fern\)\)\{ anwurfWartet=true; return meldung\('set'/, 'Online führt der Server, dort kein Halt');
  const l = lade(html, { boardDa: true, haelt: true });
  vm.runInContext("anwurfWartet=true; anwurfLos=()=>{ log.push('game on'); anwurfWartet=false }", l.ctx);
  l.vormerken(); // legGewonnen → kalNachCheck
  l.gezogen();
  await aufPost(l);
  assert.deepEqual(l.log, [], 'kein Game on während der Kalibrierung');
  l.loese();
  await fertig(l);
  assert.deepEqual(l.log, ['game on']);
  assert.equal(posts(l.aufrufe).length, 1);
});
