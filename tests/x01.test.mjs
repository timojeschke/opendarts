// Logic test for x01.html: bust rules, remainders without a finish (bogeys) and checkout suggestion per out rule.
// The pure functions are cut out of the page script and run in a VM without a DOM.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, konstante, lies } from './hilfe.mjs';
import { SpracheDe } from './sprache-de.mjs';

const code = inlineSkripte(lies('x01.html')).map((s) => s.code).join('\n');
const quelle = [
  konstante(code, 'ALLE'), konstante(code, 'DOPPEL_PRIO'),
  funktion(code, 'wert'), funktion(code, 'txt'), funktion(code, 'kannBeenden'), funktion(code, 'minFinish'), funktion(code, 'maxFinish'),
  funktion(code, 'dartErgebnis'), funktion(code, 'dartsTabelle'), funktion(code, 'bogeys'), funktion(code, 'finPrio'), funktion(code, 'vorschlag'), funktion(code, 'vorschlagX'),
].join('\n') + '\n({ ALLE, wert, txt, dartErgebnis, bogeys, vorschlagX })';
const { ALLE, wert, txt, dartErgebnis, bogeys, vorschlagX } = vm.runInNewContext(quelle);
const f = (n, m) => ({ n, m });
const weg = (r, u, out) => (vorschlagX(r, u, out) || []).map(txt).join(' ');

test('Double-Out: Reste ohne Finish bis 170 sind genau 159, 162, 163, 165, 166, 168, 169', () => {
  assert.deepEqual([...bogeys('double')], [159, 162, 163, 165, 166, 168, 169]);
});

test('Master-Out: Reste ohne Finish stimmen mit einer unabhängigen Rechnung überein', () => {
  const D = [];
  for (let n = 1; n <= 20; n++) for (const m of [1, 2, 3]) D.push({ n, m });
  D.push({ n: 25, m: 1 }, { n: 25, m: 2 });
  const W = (d) => d.n * d.m, ende = (d) => d.m === 2 || d.m === 3;
  const erwartet = [];
  for (let r = 2; r <= 180; r++) {
    let geht = false;
    for (const z of D.filter(ende)) {
      if (W(z) === r) geht = true;
      for (const a of D) {
        if (r - W(a) >= 2 && W(a) + W(z) === r) geht = true;
        for (const b of D) if (r - W(a) >= 2 && r - W(a) - W(b) >= 2 && W(a) + W(b) + W(z) === r) geht = true;
      }
      if (geht) break;
    }
    if (!geht) erwartet.push(r);
  }
  assert.deepEqual([...bogeys('master')], erwartet);
});

test('Bust-Regeln', () => {
  assert.equal(dartErgebnis(3, f(2, 1), 'double'), 'bust', 'Double-Out: Rest 1 ist Bust');
  assert.equal(dartErgebnis(2, f(2, 1), 'double'), 'bust', 'Double-Out: 0 mit Single ist Bust');
  assert.equal(dartErgebnis(2, f(1, 2), 'double'), 'check');
  assert.equal(dartErgebnis(40, f(20, 3), 'double'), 'bust', 'überworfen');
  assert.equal(dartErgebnis(2, f(2, 1), 'single'), 'check', 'Single-Out: jeder Dart beendet');
  assert.equal(dartErgebnis(2, f(1, 1), 'single'), 'weiter', 'Single-Out: Rest 1 ist spielbar');
  assert.equal(dartErgebnis(3, f(1, 3), 'master'), 'check', 'Master-Out: Triple beendet');
  assert.equal(dartErgebnis(4, f(3, 1), 'master'), 'bust', 'Master-Out: Rest 1 ist nicht beendbar');
});

test('Checkout-Vorschlag je Out-Regel', () => {
  assert.equal(weg(170, 3, 'double'), 'T20 T20 Bull');
  assert.equal(weg(2, 3, 'double'), 'D1');
  assert.equal(weg(50, 1, 'double'), 'Bull');
  assert.equal(weg(3, 1, 'master'), 'T1');
  assert.equal(vorschlagX(169, 3, 'double'), null, '169 ist kein Finish');
  assert.equal(vorschlagX(171, 3, 'double'), null);
});

test('Vorschlag: für jeden Rest Summe, letzter Dart beendet, höchstens die übrigen Darts', () => {
  for (const out of ['double', 'master', 'single']) {
    for (let r = 2; r <= 180; r++) {
      for (const u of [1, 2, 3]) {
        const v = vorschlagX(r, u, out);
        if (!v) continue;
        assert.ok(v.length <= u, `${out} ${r}/${u}: zu viele Darts`);
        assert.equal(v.reduce((s, d) => s + wert(d), 0), r, `${out} ${r}/${u}: Summe`);
        assert.notEqual(dartErgebnis(wert(v.at(-1)), v.at(-1), out), 'bust', `${out} ${r}/${u}: letzter Dart beendet nicht`);
      }
    }
  }
});

// Bull-off: pure scoring without a DOM, rule "mm" (WDF rule, PDC practice) and "pdc" (only the ring counts)
// JSON round trip: results from the VM have a different prototype than objects of this test
const bullRangVm = vm.runInNewContext(`${funktion(code, 'bullRang')}\nbullRang`);
const bewerte = (w, regel) => JSON.parse(JSON.stringify(bullRangVm(w, regel)));
const bullRang = (w) => bewerte(w, 'mm');
const pdc = (w) => bewerte(w, 'pdc');
const b50 = { art: 'bull', mm: null }, b25 = { art: '25', mm: null };
const weit = (mm) => ({ art: 'daneben', mm });

test('Ausbullen: klarer Sieger über den kleineren Abstand', () => {
  assert.deepEqual(bullRang([weit(38), weit(12), weit(60)]), { sieger: 1, nochmal: null, frage: null });
});

test('Ausbullen: Bull schlägt 25, 25 schlägt 3 mm daneben', () => {
  assert.deepEqual(bullRang([b25, b50]), { sieger: 1, nochmal: null, frage: null });
  assert.deepEqual(bullRang([weit(3), b25]), { sieger: 1, nochmal: null, frage: null });
});

test('Ausbullen: zwei Bull gleich, dann nochmal in umgekehrter Reihenfolge', () => {
  assert.deepEqual(bullRang([b50, b50]), { sieger: null, nochmal: [1, 0], frage: null });
  assert.deepEqual(bullRang([b25, b25]), { sieger: null, nochmal: [1, 0], frage: null });
});

test('Ausbullen: zwei 25 und ein Bull, das Bull gewinnt ohne Wiederholung', () => {
  assert.deepEqual(bullRang([b25, b25, b50]), { sieger: 2, nochmal: null, frage: null });
});

test('Ausbullen: drei Spieler, zwei 25 vorn, nur diese zwei werfen nochmal (umgekehrt)', () => {
  assert.deepEqual(bullRang([b25, weit(20), b25]), { sieger: null, nochmal: [2, 0], frage: null });
});

test('Ausbullen: mehrere daneben ohne Abstand ergeben die Frage, mit Abstand entscheidet er', () => {
  assert.deepEqual(bullRang([weit(null), weit(null)]), { sieger: null, nochmal: null, frage: [0, 1] });
  assert.deepEqual(bullRang([weit(null), weit(15), weit(null)]), { sieger: null, nochmal: null, frage: [0, 1, 2] });
  assert.deepEqual(bullRang([weit(null), b25]), { sieger: 1, nochmal: null, frage: null });
  assert.deepEqual(bullRang([weit(10), weit(10)]), { sieger: null, nochmal: null, frage: [0, 1] });
});

test('Ausbullen PDC: Inner Bull schlägt Outer Bull, Outer Bull schlägt außerhalb, Abstände zählen nicht', () => {
  assert.deepEqual(pdc([b25, b50]), { sieger: 1, nochmal: null, frage: null });
  assert.deepEqual(pdc([weit(3), b25]), { sieger: 1, nochmal: null, frage: null });
  assert.deepEqual(pdc([weit(38), weit(12), b25, weit(null)]), { sieger: 2, nochmal: null, frage: null });
  assert.deepEqual(pdc([b50, b25, weit(1)]), { sieger: 0, nochmal: null, frage: null });
});

test('Ausbullen PDC: gleicher Ring heißt nochmal (umgekehrt), nur die Besten, nie eine Frage', () => {
  assert.deepEqual(pdc([b50, b50]), { sieger: null, nochmal: [1, 0], frage: null });
  assert.deepEqual(pdc([b25, weit(20), b25]), { sieger: null, nochmal: [2, 0], frage: null });
  assert.deepEqual(pdc([b50, b25, b50]), { sieger: null, nochmal: [2, 0], frage: null });
});

test('Ausbullen PDC: alle außerhalb heißt nochmal, auch mit unterschiedlichem oder ohne Abstand', () => {
  assert.deepEqual(pdc([weit(10), weit(40)]), { sieger: null, nochmal: [1, 0], frage: null });
  assert.deepEqual(pdc([weit(null), weit(null), weit(15)]), { sieger: null, nochmal: [2, 1, 0], frage: null });
});

test('Ausbullen: ohne Regel gilt PDC, nur „mm“ nutzt Abstand und Frage', () => {
  assert.deepEqual(bewerte([weit(38), weit(12)]), { sieger: null, nochmal: [1, 0], frage: null });
  assert.deepEqual(bewerte([weit(38), weit(12)], 'mm'), { sieger: 1, nochmal: null, frage: null });
});

test('x01.html: Ausbullen-Regel gespeichert, nur bei AUSBULLEN sichtbar, PDC als Standard', () => {
  const html = lies('x01.html');
  assert.match(html, /bullRegel:'pdc'/, 'Standard PDC');
  assert.match(html, /bullRegel:EINST\.bullRegel/, 'wird gespeichert');
  assert.match(html, /'setsWahl','anwurf','bullRegel'/, 'wird geladen');
  assert.match(html, /<div class="abschnitt" id="sBullRegelTeil" hidden>[\s\S]*?<div class="segmente text" id="sBullRegel"><button data-v="pdc">PDC<\/button><button data-v="mm">MILLIMETER<\/button>/);
  assert.match(html, /\$\('sBullRegelTeil'\)\.hidden=E\(\)\.anwurf!=='bull'/, 'nur bei AUSBULLEN');
  assert.match(html, /einstWahl\('#sBullRegel','bullRegel',false\)/);
  assert.ok(!/AUS_ZOOM/.test(html), 'kein Zoom mehr: ganze Scheibe');
  assert.match(html, /id="ausBrett" viewBox="-240 -240 480 480"/, 'ganze Scheibe');
});

test('x01.html: nach dem Ausbullen steht „X beginnt“, Game on erst nach dem Ziehen', () => {
  const html = lies('x01.html');
  assert.match(html, /if\(!nachBull\) return gameOn\(\);/, 'ohne Ausbullen sofort Game on');
  assert.match(html, /meldung\('set',Sprache\.t\('\{name\} beginnt',\{name:`<span data-t-aus>\$\{esc\(P\(\)\.name\)\}<\/span>`\}\)/, 'Band mit dem Anwerfer, Name vor der Übersetzung geschützt');
  assert.match(html, /function bmGezogen\(\)\{ if\(anwurfWartet\) return kalBeiZiehen\(anwurfGezogen,\(\)=>\[anwurfWartet\]\);/, 'Ziehen startet das Spiel, nach einer vorgemerkten Kalibrierung');
  assert.match(html, /setInterval\(\(\)=>\{ if\(!spielLaeuft\|\|spielVorbei\|\|anwurfWartet\|\|/, 'Bots warten auf das Band');
  assert.match(html, /<svg class="aus-brett" id="ausBrett"/, 'Scheibe im Ausbullen-Dialog');
});

test('x01.html: Kopf zeigt den Modus, Legs und Sets vor Startwert und Out', () => {
  const html = lies('x01.html');
  const kopf = html.slice(html.indexOf('<header class="kopfleiste">'), html.indexOf('</header>'));
  assert.match(kopf, /<div class="modus-block">\s*<div class="modus">[\s\S]*?<\/div>\s*<div class="modus-info" id="modusInfo"><\/div>/);
  assert.match(html, /function modusInfo\(\)\{ return \[mitSets\(\)\?Sprache\.t\('FIRST TO \{sets\} SETS · JE \{legs\} LEGS',\{sets:E\(\)\.sets,legs:E\(\)\.legs\}\):Sprache\.einzahl\(`FIRST TO \$\{E\(\)\.legs\} LEGS`\),E\(\)\.start,OUT_NAME\[E\(\)\.out\]\]\.join/, 'Legs/Sets zuerst, damit die Ellipse nur das Ende kürzt');
  assert.match(html, /function zeigen\(\)\{[^\n]*\$\('modusInfo'\)\.textContent=modusInfo\(\);/, 'bei jeder Anzeige, also auch nach einer Online-Einladung');
});

for (const name of ['x01', '61', '121', 'leiter170', 'random']) {
  test(`${name}.html: Game shot auch dann sofort, wenn erst die Korrektur zum Check führt`, () => {
    const html = lies(`${name}.html`);
    const stellen = html.match(/[^\n]*frageStellen\('check'[^\n]*/g);
    assert.equal(stellen.length, 2, 'Wurf und Korrektur');
    for (const z of stellen) assert.match(z, /gameShot\(/, z.trim().slice(0, 80));
  });
}

test('vollbild.css: Korrektur-Zelle stapelt Hinweis und Zahl nach der Zellhöhe', () => {
  const css = lies('assets/vollbild.css');
  assert.match(css, /\.wurf\{container-type:size\}/);
  assert.match(css, /\.wurf\.korr::before\{position:static;[^}]*font-size:clamp\(8px,16cqh,12px\)\}/, 'nicht mehr absolut über der Zahl');
  assert.match(css, /\.wurf\.korr b\{margin-top:0;font-size:clamp\(14px,42cqh,30px\)\}/);
});

test('vollbild.css: Kopf bleibt mit Erkennungs-Knöpfen bis Tablet hochkant in der Breite', () => {
  const css = lies('assets/vollbild.css');
  assert.match(css, /@media \(max-width:900px\)\{#btnEinst span\{display:none\}\}/);
  assert.match(css, /@media \(max-width:760px\)\{\.status span\{display:none\}\}/);
});

test('x01.html: große Zahlen in der Spielerliste sitzen mittig in der Zeile', () => {
  const html = lies('x01.html');
  assert.match(html, /\.rl-zeile\{[^}]*align-items:center\}/);
  assert.match(html, /\.rl-zeile span\.s,\.rl-zeile span\.l,\.rl-zeile span\.r\{transform:translateY\(\.1em\)\}/, 'Ziffern ohne Unterlänge sitzen sonst zu hoch');
});

for (const name of ['x01', '61', '121', 'leiter170', 'random']) {
  test(`${name}.html: Korrektur einer vollen Aufnahme zeigt das Band mit der neuen Punktzahl`, () => {
    const html = lies(`${name}.html`);
    const korr = html.slice(html.indexOf('function korrigieren('), html.indexOf('function aufnBand('));
    // Only after OK (korrOk → korrFertig), no longer immediately after the correction; behaviour in tests/korrektur-ok.test.mjs
    assert.match(korr, /korrStart\(korrFertig\) \}/);
    assert.match(korr, /function korrFertig\(\)\{[\s\S]*if\(s\.aufnahme\.length===3\) aufnBand\(\) \}/);
  });
}

for (const name of ['x01', '61', '121', 'leiter170', 'random', 'bobs27', 'doppelrunde', '100darts', 't20', 'halveit', 'killer', 'cricket', 'atc', 'shanghai', 'baseball']) {
  test(`${name}.html: zweiter Tipp auf das gewählte Dart-Feld einer vollen Aufnahme hebt die Korrektur nicht auf`, () => {
    const html = lies(`${name}.html`);
    const klick = html.slice(html.indexOf("$('wuerfe').onclick="), html.indexOf("$('wuerfe').onclick=") + 600);
    assert.match(klick, /if\((!AUSLOS&&)?korrIdx===i&&(spiel\(\)|G)\.aufnahme\.length>=3(&&!spiel\(\)\.offen)?\) return;/);
  });
}

for (const name of ['x01', '61', '121', 'leiter170', 'random', 'bobs27', 'doppelrunde', '100darts', 't20', 'halveit', 'killer', 'cricket', 'atc', 'shanghai', 'baseball']) {
  test(`${name}.html: Zustandsliste nach dem Ziehen nennt nur deklarierte Variablen, sonst bleibt das Band nach der Kalibrierung stehen`, () => {
    const html = lies(`${name}.html`);
    const listen = [...html.matchAll(/kalBeiZiehen\([\s\S]{0,300}?,\s*\(\)=>\[([^\]]*)\]\)/g)].map((m) => m[1]);
    assert.ok(listen.length > 0);
    for (const liste of listen) {
      for (const n of new Set(liste.match(/(?<![.\w])[A-Za-z_]\w*/g))) {
        assert.match(html, new RegExp(`(?:let|const|var|function)\\s+(?:[^;]*?[,\\s])?${n}\\b`), `${n} ist nicht deklariert`);
      }
    }
  });
}

for (const name of ['x01', '61', '121', 'leiter170', 'random', 'bobs27', 'doppelrunde', '100darts', 't20', 'halveit', 'killer', 'cricket', 'atc', 'shanghai', 'baseball']) {
  test(`${name}.html: Kopf hat Kalibrieren und Zurücksetzen neben dem Zahnrad, nur mit eingeschalteter Kamera`, () => {
    const html = lies(`${name}.html`);
    const kopf = html.slice(html.indexOf('<header class="kopfleiste">'), html.indexOf('</header>'));
    assert.match(kopf, /<div class="kopf-bm" id="kopfBm" hidden>[\s\S]*id="kopfKal"[\s\S]*id="kopfReset"[\s\S]*<\/div>\s*<button class="textknopf" id="btnEinst"/);
    assert.match(kopf, /id="btnEinst"[^>]*>\s*<svg[^>]*><path d="M12\.22 2h-\.44/, 'Zahnrad statt Sonne');
    assert.match(kopf, /id="kopfReset"[^>]*><svg[^>]*><rect [^>]*fill="currentColor"\/><\/svg>/, 'Zurücksetzen als Stopp-Symbol, nicht als Rückpfeil');
    assert.match(html, /\$\('kopfKal'\)\.onclick=\(\)=>\$\('bmKal'\)\.click\(\); \$\('kopfReset'\)\.onclick=\(\)=>\$\('bmReset'\)\.click\(\);/);
    assert.match(html, /function kam\(led,text\)\{[^}]*\$\('kopfBm'\)\.hidden=\+E\(\)\.kam!==1 \}/);
    assert.match(html, /document\.addEventListener\('DOMContentLoaded',\(\)=>\{ \$\('kopfBm'\)\.hidden=\+E\(\)\.kam!==1 \}\);/, 'Start erst nach dem Skript, E steht teils weiter unten');
  });
}

test('killer.html: Korrektur einer vollen Aufnahme ohne Treffer zeigt wieder das Band mit OK', () => {
  const html = lies('killer.html');
  const korr = html.slice(html.indexOf('function korrigieren('), html.indexOf('function zurueck('));
  assert.match(korr, /if\(G\.aufnahme\.length===3&&!\(G\.ev\[i\]\|\|\[\]\)\.length\) aufnBand\(\) \}/);
});

test('x01.html: Leg-Banner zeigt groß den Legstand, klein Darts und Checkout, ohne OK-Hinweis (Banner A)', () => {
  const html = lies('x01.html');
  assert.match(html, /<em class="b-stand">\$\{legStand\}<\/em><em class="b-info">\$\{korrigiert\}/);
  assert.match(html, /const text=art==='check'\?checkText\(s,p,ps,korrigiert\):/, 'OK-Hinweis nur noch beim Bust');
});

test('x01.html: Tabelle zählt den Rest des Werfers pro Pfeil mit', () => {
  assert.match(lies('x01.html'), /<span class="r">\$\{x===p\?spiel\(\)\.rest:y\.rest\}<\/span>/);
});

// No trivial operating hints in the start windows; the aria-label of the × buttons stay.
for (const seite of ['x01', '61', '121', '100darts', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20']) {
  test(`${seite}.html: Überschrift nur „SPIELER“, kein Tooltip „Antippen: mitspielen lassen“`, () => {
    const html = lies(`${seite}.html`);
    assert.ok(html.includes('<div class="lbl">SPIELER</div>'), 'Überschrift SPIELER');
    assert.ok(!html.includes('NIMMT RAUS'), 'kein „× nimmt raus“');
    assert.ok(!html.includes('Antippen: mitspielen lassen'), 'kein Antippen-Tooltip');
    assert.ok(html.includes("Sprache.t('Mitspielen lassen')") && html.includes("Sprache.t('Aus diesem Spiel nehmen')") || seite !== 'x01', 'aria-label bleiben');
  });
}

// Bull-off, template C "Sequence": band texts purely without a DOM
const ausQuelle = ['ausMmText', 'ausWertText', 'ausWurfBand', 'ausNamen', 'ausGleichBand', 'ausWirftBand', 'ausSiegBand'].map((n) => funktion(code, n)).join('\n')
  + '\n({ ausWurfBand, ausGleichBand, ausWirftBand, ausSiegBand })';
const aus = vm.runInNewContext(ausQuelle, { R: { bo: 15.9 }, Sprache: SpracheDe });
const band = (b) => JSON.parse(JSON.stringify(b));
const daneben = (mm) => ({ art: 'daneben', mm });

test('Ausbullen-Band: Bull heißt „HAT BULL GEWORFEN“ mit Wert BULL, nie „BULL · 25“', () => {
  assert.deepEqual(band(aus.ausWurfBand('Gast', b50, false)), { art: 'ausok', titel: 'BULL', text: 'GAST HAT BULL GEWORFEN' });
  assert.ok(!/25/.test(JSON.stringify(aus.ausWurfBand('Gast', b50, true))));
});

test('Ausbullen-Band: ein Treffer auf 25 heißt „HAT 25 GEWORFEN“ mit Wert 25', () => {
  assert.deepEqual(band(aus.ausWurfBand('Gast', b25, true)), { art: 'ausok', titel: '25', text: 'GAST HAT 25 GEWORFEN' });
});

test('Ausbullen-Band: daneben zeigt Millimeter nur bei der Regel mm (Abstand zum Bull-Ring), sonst DANEBEN', () => {
  assert.deepEqual(band(aus.ausWurfBand('Tom', daneben(15.9 + 14), true)), { art: 'ausnein', titel: '14 MM DANEBEN', text: 'TOM HAT GEWORFEN' });
  assert.equal(aus.ausWurfBand('Tom', daneben(15.9 + 14), false).titel, 'DANEBEN', 'PDC-Regel: keine Millimeter');
  assert.equal(aus.ausWurfBand('Tom', daneben(null), true).titel, 'DANEBEN', 'ohne Abstand (Knopf)');
  assert.equal(aus.ausWurfBand('Tom', daneben(16), true).titel, '1 MM DANEBEN', 'nie 0 MM');
});

test('Ausbullen-Band: Gleichstand nennt die Gleichen und die umgekehrte Reihenfolge', () => {
  assert.deepEqual(band(aus.ausGleichBand(['Tom', 'Gast'], b25, false)), { art: 'ausgleich', titel: 'GLEICHSTAND – NOCHMAL', text: 'TOM UND GAST HABEN 25 · UMGEKEHRTE REIHENFOLGE' });
  assert.equal(aus.ausGleichBand(['Tom', 'Gast', 'Lena'], b50, false).text, 'TOM, GAST UND LENA HABEN BULL · UMGEKEHRTE REIHENFOLGE');
  assert.equal(aus.ausGleichBand(['Tom', 'Gast'], daneben(30), false).text, 'TOM UND GAST HABEN DANEBEN · UMGEKEHRTE REIHENFOLGE');
});

test('Ausbullen-Band: Wirft und Sieger', () => {
  assert.deepEqual(band(aus.ausWirftBand('Tom', 0, 2)), { art: 'auswirft', titel: 'TOM WIRFT', text: 'AUSBULLEN · SPIELER 1 VON 2' });
  assert.deepEqual(band(aus.ausSiegBand('Gast', '25')), { art: 'ausok', titel: 'GAST FÄNGT AN', text: 'AUSBULLEN GEWONNEN · 25' });
  assert.equal(aus.ausSiegBand('Gast', '').text, 'AUSBULLEN GEWONNEN', 'Sieg nach der Frage hat keinen Wurfwert');
});

test('x01.html: Ausbullen läuft über das Banner-System, Takt in benannten Konstanten, Caller spricht Anfang und Ende', () => {
  const html = lies('x01.html');
  assert.match(html, /const AUS_BOT_MS=900, AUS_INTRO_MS=2500, AUS_ERG_MS=3200, AUS_GLEICH_MS=4000, AUS_BEGINNT_MS=3200/);
  assert.match(html, /meldung\(b\.art,`<span>\$\{esc\(b\.titel\)\}<\/span>`/, 'Bänder über meldung()');
  for (const art of ['ausintro', 'auswirft', 'ausok', 'ausnein', 'ausgleich']) assert.match(html, new RegExp(`\\.ergebnis \\.${art}[{,]`), `Band-Art ${art}`);
  assert.match(html, /sage\('Bull off'\)/, 'Start');
  assert.match(html, /sage\(`\$\{ausName\(pi\)\} to throw first`\)/, 'Ende');
  assert.match(html, /if\(demo==='ausbullen'\) ausDemo\(\)/, 'Demo für Screenshots');
  assert.match(html, /id="ausWurf"><span>\$\{Sprache\.t\('Keine Kamera\? Von Hand:'\)\}<\/span>/, 'Handweg unter dem Band');
  assert.match(html, /ausDlg\.tabIndex=-1;/, 'Dialog selbst ist fokussierbar');
  assert.match(html, /ausDlg\.focus\(\) \}/, 'Fokus auf dem Dialog, nicht auf ABBRECHEN');
  assert.ok(!/\$\('ausAbbruch'\)\.focus\(\)/.test(html), 'Enter/Leertaste bricht nicht ab');
});

// Bull-off: phase logic from x01.html in a VM with fake DOM and fake timers (behaviour, not source text)
const AUS_FUNKTIONEN = ['bullRang', 'ausWerNaechst', 'ausPhase', 'ausTakt', 'ausWeiter', 'ausGleichEnde', 'ausBereit', 'ausWurf', 'ausEingabe', 'ausEntschieden', 'ausSchliessen', 'anwurfTimerAus', 'ausbullenStart', 'ausbullenKamera', 'ausWertText', 'ausMmText', 'ausZiehWache', 'ausGezogen', 'ausSiegEnde'];
const AUS_KONSTANTEN = ['AUS_BOT_MS', 'AUS_ZIEH_PRUEF_MS', 'ausMenschDran', 'ausArt', 'ausName', 'ausMitMm'];
const ausPhasenQuelle = `let AB=null, kamWuerfe=0, mTimer=null, mTimer2=null, D=null, BOTS=[], bmBasis=true, bmLetzterZeit=0, bmLetzter=null, anwurfWartet=false, anwurfTimer=0, bullGetippt=false, wartenAufZiehen=false;
const BM_TOT_MS=6000;
const ausDlg={ classList:{add(){},remove(){}}, focus(){ log.push('fokus:dialog') } };
${AUS_KONSTANTEN.map((n) => konstante(code, n)).join('\n')}
${AUS_FUNKTIONEN.map((n) => funktion(code, n)).join('\n')}
({ start(humans,bots){ D={mit:humans.map((_,i)=>i),profile:humans}; BOTS=bots; kamWuerfe=0; ausbullenStart() },
   ab:()=>AB, kamera:ausbullenKamera, eingabe:ausEingabe, verbindung:(an)=>{ bmBasis=an }, lebt:()=>{ bmLetzterZeit=Date.now() }, schliessen:ausSchliessen, kamZaehler:()=>kamWuerfe })`;

function ausWelt({ regel = 'pdc', kam = false } = {}) {
  const log = [], geplant = new Map(), alleRueckrufe = [];
  let jetzt = 0, nr = 0;
  const setTimeout = (fn, ms) => { const id = ++nr; geplant.set(id, { fn, an: jetzt + ms }); alleRueckrufe.push(fn); return id; };
  const clearTimeout = (id) => { geplant.delete(id); };
  const attrappe = () => new Proxy(function () {}, { get: (_, k) => (k === 'classList' ? { add() {}, remove() {}, toggle() {}, contains: () => false } : k === 'style' ? { setProperty() {} } : attrappe()), apply: () => attrappe(), set: () => true });
  const sandbox = {
    log, R: { bo: 15.9 }, Sprache: SpracheDe, setTimeout, clearTimeout, E: () => ({ bullRegel: regel }), $: attrappe, window: { bmBelegt: () => false }, bmBelegt: () => false,
    document: { documentElement: { classList: { add() {}, remove() {} } } },
    sage: (t) => log.push('sage:' + t), spielGehtLos: (i, b) => log.push(`los:${i}:${b}`), botNamen() {}, ausZeigen() {}, ausBandZeigen() {},
    kameraAktiv: () => kam, Date: { now: () => 1e9 + jetzt }, botWurf: () => ({ x: 0, y: 0 }), bmTakeoutLaeuft: () => false, feldAusMm: () => ({ n: 25, m: 2 }), feldAusBM: (t) => t,
  };
  const welt = vm.runInNewContext(ausPhasenQuelle, sandbox);
  const vor = (ms) => { const bis = jetzt + ms; for (;;) { const f = [...geplant.entries()].filter(([, t]) => t.an <= bis).sort((x, y) => x[1].an - y[1].an)[0]; if (!f) break; geplant.delete(f[0]); jetzt = f[1].an; f[1].fn(); } jetzt = bis; };
  const mensch = (name) => ({ name, bot: false }), bot = (name) => ({ name, bot: true, stufe: 1 });
  const phase = () => welt.ab().phase, arten = () => [...welt.ab().w.map((w) => w.art)], kreis = () => [...welt.ab().kreis];
  const zumWurf = () => vor(2500);   // Intro vorbei
  return { welt, log, vor, mensch, bot, phase, arten, kreis, zumWurf, offeneTimer: () => geplant.size, alleRueckrufe };
}
const T = { INTRO: 2500, ERG: 3200, GLEICH: 4000, BEGINNT: 3200, BOT: 900 };

test('Ausbullen-Logik: ein Wurf während des Ergebnis-Bands zählt genau einmal und schaltet zum nächsten Werfer', () => {
  const t = ausWelt();
  t.welt.start([t.mensch('Tom'), t.mensch('Gast')], []);
  assert.equal(t.phase(), 'intro');
  t.zumWurf(); assert.equal(t.phase(), 'wirft');
  assert.equal(t.welt.eingabe('25', null), true); assert.equal(t.phase(), 'erg');
  assert.equal(t.welt.eingabe('bull', null), true, 'Wurf im Band wird angenommen');
  assert.deepEqual(t.arten(), ['25', 'bull'], 'je Wurf einmal');
  t.vor(T.ERG); assert.equal(t.phase(), 'sieg');
  t.vor(T.BEGINNT);
  assert.deepEqual(t.log.filter((l) => l.startsWith('los:')), ['los:1:true'], 'Spiel startet einmal, Gast (Bull) fängt an');
  assert.equal(t.log.filter((l) => l.startsWith('sage:')).length, 2, 'Bull off und ein Ende');
  assert.equal(t.welt.ab(), null);
});

test('Ausbullen-Logik: Gleichstand mit zwei Spielern wirft in umgekehrter Reihenfolge nochmal', () => {
  const t = ausWelt();
  t.welt.start([t.mensch('Tom'), t.mensch('Gast')], []); t.zumWurf();
  t.welt.eingabe('bull', null); t.vor(T.ERG); t.welt.eingabe('bull', null); t.vor(T.ERG);
  assert.equal(t.phase(), 'gleich'); assert.deepEqual([...t.welt.ab().neu], [1, 0]);
  t.vor(T.GLEICH);
  assert.equal(t.phase(), 'wirft'); assert.deepEqual(t.kreis(), [1, 0]); assert.equal(t.welt.ab().runden, 2); assert.equal(t.welt.ab().alt.length, 2);
  t.welt.eingabe('25', null); t.vor(T.ERG); t.welt.eingabe('bull', null); t.vor(T.ERG);
  assert.equal(t.phase(), 'sieg'); assert.equal(t.welt.ab().sieger, 0, 'Tom (2. in der neuen Reihenfolge) gewinnt mit Bull');
});

test('Ausbullen-Logik: Gleichstand mit drei Spielern lässt nur die Spitzengruppe nochmal werfen', () => {
  const t = ausWelt();
  t.welt.start([t.mensch('A'), t.mensch('B'), t.mensch('C')], []); t.zumWurf();
  for (const art of ['bull', 'daneben', 'bull']) { t.welt.eingabe(art, null); t.vor(T.ERG); }
  assert.equal(t.phase(), 'gleich'); t.vor(T.GLEICH);
  assert.deepEqual(t.kreis(), [2, 0], 'B wirft nicht mehr, C vor A');
  t.welt.eingabe('25', null); t.vor(T.ERG); t.welt.eingabe('bull', null); t.vor(T.ERG);
  assert.equal(t.welt.ab().sieger, 0);
});

test('Ausbullen-Logik: ein Wurf während des Gleichstand-Bands wird angenommen (erster der Wiederholung)', () => {
  const t = ausWelt();
  t.welt.start([t.mensch('Tom'), t.mensch('Gast')], []); t.zumWurf();
  t.welt.eingabe('bull', null); t.vor(T.ERG); t.welt.eingabe('bull', null); t.vor(T.ERG);
  assert.equal(t.phase(), 'gleich');
  assert.equal(t.welt.eingabe('25', null), true);
  assert.deepEqual(t.kreis(), [1, 0]); assert.deepEqual(t.arten(), ['25']); assert.equal(t.phase(), 'erg');
  t.vor(T.GLEICH); assert.deepEqual(t.arten(), ['25'], 'altes Gleichstand-Band löst nichts mehr aus');
});

test('Ausbullen-Logik: Abbrechen leert alle Timer, danach löst kein verzögerter Rückruf mehr etwas aus', () => {
  for (const bisPhase of ['intro', 'erg', 'gleich', 'sieg']) {
    const t = ausWelt();
    t.welt.start([t.mensch('Tom'), t.mensch('Gast')], []);
    if (bisPhase !== 'intro') { t.zumWurf(); t.welt.eingabe(bisPhase === 'gleich' ? 'bull' : '25', null); }
    if (bisPhase === 'gleich' || bisPhase === 'sieg') { t.vor(T.ERG); t.welt.eingabe(bisPhase === 'gleich' ? 'bull' : 'bull', null); t.vor(T.ERG); }
    assert.equal(t.phase(), bisPhase === 'erg' ? 'erg' : bisPhase);
    t.welt.schliessen();
    assert.equal(t.offeneTimer(), 0, `${bisPhase}: Timer leer`); assert.equal(t.welt.ab(), null);
    const vorher = t.log.length;
    t.vor(60000);
    for (const fn of t.alleRueckrufe) fn();   // also force already cleared callbacks: protection via AB===a
    assert.equal(t.log.length, vorher, `${bisPhase}: nach dem Abbruch keine Wirkung`);
    assert.equal(t.welt.ab(), null);
  }
});

test('Ausbullen-Logik: ein Kamera-Wurf, wenn ein Bot dran ist, wird ignoriert; der Bot wirft selbst', () => {
  const t = ausWelt();
  t.welt.start([t.mensch('Tom')], [t.bot('Bot')]); t.zumWurf();
  t.welt.kamera(1, [{ n: 25, m: 2, x: 0, y: 0 }]);
  assert.deepEqual(t.arten(), ['bull'], 'Tom zählt');
  t.welt.kamera(2, [{ n: 25, m: 2, x: 0, y: 0 }, { n: 25, m: 1, x: 5, y: 5 }]);
  assert.deepEqual(t.arten(), ['bull'], 'Bot ist dran (Band): Kamera-Wurf bleibt draußen');
  assert.equal(t.welt.kamZaehler(), 2, 'Zähler läuft trotzdem weiter');
  t.vor(T.ERG); assert.equal(t.phase(), 'wirft');
  t.welt.kamera(3, [{}, {}, { n: 25, m: 1, x: 5, y: 5 }]);
  assert.deepEqual(t.arten(), ['bull'], 'Bot ist dran (Wirft): ignoriert');
  assert.equal(t.welt.eingabe('25', null), false, 'auch Eingabe von Hand nicht');
  t.vor(T.BOT); assert.deepEqual(t.arten(), ['bull', 'bull'], 'Bot wirft nach seinem Takt');
});

test('Ausbullen-Logik: zwei Pfeile im selben Kamera-Update gehen an Werfer A und B, nicht doppelt', () => {
  const t = ausWelt();
  t.welt.start([t.mensch('Tom'), t.mensch('Gast')], []); t.zumWurf();
  t.welt.kamera(2, [{ n: 25, m: 2, x: 1, y: 2 }, { n: 25, m: 1, x: 5, y: 6 }]);
  const w = t.welt.ab().w;
  assert.deepEqual(t.arten(), ['bull', '25']);
  assert.deepEqual([w[0].x, w[0].y, w[1].x, w[1].y], [1, 2, 5, 6], 'jeder Pfeil genau einmal');
  assert.deepEqual(t.kreis(), [0, 1]); assert.equal(t.welt.kamZaehler(), 2);
  t.welt.kamera(2, [{ n: 25, m: 2, x: 1, y: 2 }, { n: 25, m: 1, x: 5, y: 6 }]);
  assert.equal(t.welt.ab().w.length, 2, 'dasselbe Update nochmal zählt nicht');
});

test('Ausbullen-Logik: die Regel mm entscheidet über den Abstand, PDC über den Ring (Wertung nach dem Band)', () => {
  for (const [regel, erwartet] of [['mm', 'sieg'], ['pdc', 'gleich']]) {
    const t = ausWelt({ regel });
    t.welt.start([t.mensch('Tom'), t.mensch('Gast')], []); t.zumWurf();
    t.welt.eingabe('daneben', { x: 40, y: 0 }); t.vor(T.ERG); t.welt.eingabe('daneben', { x: 30, y: 0 }); t.vor(T.ERG);
    assert.equal(t.phase(), erwartet, regel);
  }
});

// The next player comes only after pulling
function ausKam(opt = {}) { const t = ausWelt({ kam: true, ...opt }); t.welt.lebt(); t.lebt = (ms) => { for (let i = 0; i < ms; i += 500) { t.welt.lebt(); t.vor(500); } }; return t; }   // alive: the recognition keeps reporting states
const BULL = { n: 25, m: 2, x: 0, y: 0 };

test('Ausbullen-Ziehen: nach dem Kamera-Wurf bleibt das Ergebnis stehen, der Nächste kommt erst nach Takeout', () => {
  const t = ausKam();
  t.welt.start([t.mensch('Tom'), t.mensch('Gast')], []); t.zumWurf();
  t.welt.kamera(1, [BULL]); assert.equal(t.phase(), 'erg'); assert.equal(t.welt.ab().zieh, true, 'wartet aufs Ziehen');
  t.lebt(60000); assert.equal(t.phase(), 'erg', 'auch nach langer Zeit kein Weiter ohne Ziehen');
  t.welt.kamera(2, [BULL, { n: 25, m: 1, x: 5, y: 5 }]); assert.deepEqual(t.arten(), ['bull'], 'zweiter Pfeil vor dem Ziehen zählt nicht');
  t.welt.kamera(0, []);
  assert.equal(t.welt.ab().zieh, false); assert.equal(t.phase(), 'wirft', 'nach dem Ziehen kommt der Nächste');   // pulled after the minimum time
  assert.deepEqual(t.arten(), ['bull']);
});

test('Ausbullen-Ziehen: gegen den Bot wirft der Bot erst nach dem Takeout', () => {
  const t = ausKam();
  t.welt.start([t.mensch('Tom')], [t.bot('Bot')]); t.zumWurf();
  t.welt.kamera(1, [BULL]); assert.equal(t.phase(), 'erg');
  t.lebt(20000); assert.deepEqual(t.arten(), ['bull'], 'Bot wirft nicht, solange der Dart steckt'); assert.equal(t.phase(), 'erg');
  t.welt.kamera(0, []); assert.equal(t.phase(), 'wirft');
  t.vor(T.BOT - 1); assert.deepEqual(t.arten(), ['bull']);
  t.vor(1); assert.deepEqual(t.arten(), ['bull', 'bull'], 'Bot wirft nach dem Takeout und seinem Takt');
});

test('Ausbullen-Ziehen: getippter Wurf kennt kein Ziehen, es geht nach der kurzen Pause weiter', () => {
  const t = ausKam();
  t.welt.start([t.mensch('Tom'), t.mensch('Gast')], []); t.zumWurf();
  t.welt.eingabe('bull', null); assert.equal(t.welt.ab().zieh, false);
  t.vor(T.ERG); assert.equal(t.phase(), 'wirft');
});

test('Ausbullen-Ziehen: ohne aktive Kamera zählt ein Kamera-Wurf ohne Warten', () => {
  const t = ausWelt({ kam: false });
  t.welt.start([t.mensch('Tom'), t.mensch('Gast')], []); t.zumWurf();
  t.welt.kamera(1, [BULL]); assert.equal(t.welt.ab().zieh, false);
  t.vor(T.ERG); assert.equal(t.phase(), 'wirft');
});

test('Ausbullen-Ziehen: Reset der Erkennung (Würfe 0 ohne Takeout) und Verbindungsverlust zählen als gezogen', () => {
  const a = ausKam();
  a.welt.start([a.mensch('Tom'), a.mensch('Gast')], []); a.zumWurf();
  a.welt.kamera(1, [BULL]); a.welt.kamera(0, []); a.lebt(T.ERG); assert.equal(a.phase(), 'wirft', 'Reset heißt gezogen');
  const b = ausKam();
  b.welt.start([b.mensch('Tom'), b.mensch('Gast')], []); b.zumWurf();
  b.welt.kamera(1, [BULL]); b.lebt(5000); assert.equal(b.phase(), 'erg', 'Verbindung steht, es wird gewartet');
  b.welt.verbindung(false); b.vor(600); assert.equal(b.phase(), 'wirft', 'Verbindung weg: nicht ewig warten');
});

test('Ausbullen-Ziehen: Hinweis PFEILE ZIEHEN steht im Quelltext am Ausbull-Hinweis', () => {
  assert.match(lies('x01.html'), /const hw=a\.hinweis\|\|\(a\.zieh\?Sprache\.t\('PFEILE ZIEHEN'\):''\)/);
});

// Back works during a bot turn, and after Back or a correction the bot does not throw on immediately.
test('x01.html: Zurück geht im Bot-Zug, danach hält der Bot bis OK', () => {
  const html = lies('x01.html');
  assert.match(html, /\$\('btnUndo'\)\.onclick=\(\)=>\{ if\(spielLaeuft&&P\(\)\.fern\) return;/, 'Zurück nur bei Fernspielern gesperrt');
  assert.match(html, /\|\|bmBelegt\(\)\|\|botHalt\) return;/, 'Bot-Takt wartet bei Halt');
  assert.match(html, /function korrOk\(\)\{[^\n]*botAnhalten\(\)/, 'Korrektur hält den Bot an');
  assert.match(html, /if\(botHalt&&spielLaeuft&&P\(\)\.bot&&!botFrage\(\)\) return botWeiter\(\);/, 'OK setzt fort, außer eine zurückgeholte Frage ist offen');
});
