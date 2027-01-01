// Shared layout rules of all pages (layout findings, 6 viewports): minimum size of the −/+ buttons,
// wrapping header navigation, menu without a cut-off list, delta without overlap. The rules are in the asset files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

const SPIELSEITEN = ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01'];
const FEIN = 'assets/vollbild.css';

function feinschliff() {
  const css = lies(FEIN);
  const i = css.indexOf('Layout-Feinschliff');
  assert.ok(i >= 0, 'Abschnitt Layout-Feinschliff fehlt');
  return css.slice(i);
}

test('Bot-Stärke, Zahl-Knöpfe (−/+) und Entfernen-Knöpfe (×) haben mindestens 44x44 px', () => {
  const css = feinschliff();
  assert.match(css, /\.sp-cp button,\.sp-st button,\.sp-weg,\.bot-weg,\.ich-weg,\.frueh\{min-width:44px;min-height:44px\}/);
  assert.match(css, /\.neu-zeile button\{min-width:44px\}/);
});

test('Einstellungsknopf hat auf dem Handy mindestens 44 px Breite', () => {
  assert.match(feinschliff(), /@media \(max-width:560px\)\{#btnEinst\{min-width:44px/);
});

test('Kopfnavigation der Konto-Seiten bricht um statt über den Rand zu ragen', () => {
  const css = lies('assets/konto.css');
  const regel = css.match(/\.kopf-rechts\{[^}]*\}/)[0];
  assert.match(regel, /flex-wrap:wrap/);
  assert.match(regel, /min-width:0/);
  assert.match(feinschliff(), /\.kopfleiste:has\(>\.kopf-rechts\)\{height:auto;min-height:/);
});

test('Konto-Band: Links und Knöpfe haben mindestens 44 px Höhe', () => {
  const js = lies('assets/konto.js');
  assert.match(js, /#kontoBand a\{[^}]*min-height:44px/);
  assert.match(js, /#kontoBand button\{[^}]*min-height:44px/);
});

test('Menüseiten: Liste wird nicht im Inhaltsbereich abgeschnitten', () => {
  assert.match(feinschliff(), /\.app>main:has\(>\.liste\)\{overflow:visible\}/);
});

test('x01: Delta steht im Fluss und liegt nicht über Rest und Checkout', () => {
  const css = feinschliff();
  assert.match(css, /\.stand:has\(>\.ziel\)>\.delta\{position:relative;/);
  assert.match(css, /\.stand:has\(>\.ziel\)>\.rest\{order:2\}/);
});

test('Cricket-Kopf und Bot-Namen brechen auf dem Handy um, statt Text abzuschneiden', () => {
  const css = feinschliff();
  assert.match(css, /\.ck-n\{white-space:normal;overflow:visible/);
  assert.match(css, /\.bot-name\{font-size:20px;line-height:1\.1;white-space:normal/);
});

test('Zahlengruppen und kurze Beschriftungen („4 / 10“, „CHECKOUT-QUOTE“) brechen nie um', () => {
  const css = feinschliff();
  assert.match(css, /\.kennzahl small,\.kennzahl b,\.wert small,\.wert b,\.pfeile \.zaehler\{white-space:nowrap\}/);
  assert.match(lies(FEIN), /\.werte\{grid-template-columns:repeat\(4,minmax\(max-content,1fr\)\)\}/);
});

test('Bot-Zeile im Handy-Setup: Name „BOT 50+“ bleibt einzeilig', () => {
  const css = feinschliff();
  assert.match(css, /div\.sp-zeile\.bot\{grid-template-columns:44px minmax\(max-content,1fr\) auto auto/);
  assert.match(css, /div\.sp-zeile\.bot \.bot-name\{white-space:nowrap/);
});

test('Killer: Bot-Stärke-Stepper ist so hoch wie die Nummernknöpfe (44 px)', () => {
  const css = feinschliff();
  assert.match(css, /\.sp-st button\{min-height:44px\}/);
  assert.match(css, /\.sp-st b\{font-size:20px;line-height:44px\}/);
});

test('Statistik-Kopfzahl: Abstand zwischen Beschriftung und „Ø“-Zahl', () => {
  assert.match(feinschliff(), /\.st-hero small\+b\{margin-top:\.1em\}/);
});

test('Trenner in umbrechenden Zeilen sind Schatten und werden am Zeilenanfang abgeschnitten', () => {
  const css = feinschliff();
  // last-throws list: every entry starts flush, its bar lies in the room of the predecessor and is clipped at a row start
  assert.match(css, /\.reihe span\{position:relative;padding:0 24px 0 0\}/);
  assert.match(css, /\.reihe span\+span\{border-left:0;padding-left:0\}/);
  assert.match(css, /\.reihe span\+span::before\{content:"";position:absolute;left:-12px;/);
  assert.match(css, /\.app \.weg \.co\{clip-path:inset\(-8px 0 -8px \.5px\)\}/);
  assert.match(css, /\.app \.weg \.co span\+span\{border-left:0;margin-left:0;box-shadow:-2px 0 0 /);
  assert.match(css, /\.app \.tafel-stand\{clip-path:/);
  assert.match(css, /\.app \.tafel-stand \.ts\+\.ts\{border-left:0;box-shadow:/);
  assert.match(css, /\.kat \.kspiele\{clip-path:/);
  assert.match(css, /\.kat \.kspiele span\+span\{border-left:0;margin-left:0;box-shadow:/);
});

test('Konto-Seiten: Kopfnavigation und Zeitraum-Segmente zeigen keinen Balken allein am Zeilenrand', () => {
  const css = lies('assets/konto.css');
  assert.match(css, /\.kopf-rechts\{clip-path:inset\(-8px 0\)\}/);
  assert.match(css, /\.kopf-rechts>\*\{border-right:1px solid var\(--linie2\);margin-right:-1px\}/);
  assert.match(css, /\.segmente\{overflow:hidden\}/);
  assert.match(css, /\.segmente button\{margin-left:-1px\}/);
});

test('Startseite: Fußzeile liegt über dem Hinweisband „Nicht angemeldet“', () => {
  assert.match(feinschliff(), /body:has\(>#kontoBand\) \.app>footer\{margin-bottom:80px\}/);
});

test('Cricket: „CUT-THROAT“ in der Erklärung bricht nicht am Bindestrich', () => {
  const html = lies('cricket.html');
  assert.match(html, /<span class="nb">CUT-THROAT<\/span>/);
  assert.match(html, /\.erklaerung \.nb\{white-space:nowrap\}/);
});

test('Farben im Feinschliff bleiben in der Palette', () => {
  const css = feinschliff();
  const farben = css.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  for (const f of farben) assert.match(f.toLowerCase(), /^#(d8151a|00801f|000|000000|fff|ffffff)$/);
});

test('Trainingsdaten-Anzeige (DATEN-Punkt): eine gemeinsame Regel, Text und Trenner erst ab 1101 px, darunter enger Abstand', () => {
  const css = feinschliff();
  assert.match(css, /@media \(max-width:1100px\)\{\.td-d1 span,#kopfTdTr\{display:none\}\.td-d1\{margin-inline:-12px\}\}/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\.td-d1\.blink i\{/);
  assert.equal(css.match(/^\.td-d1\{/gm).length, 1, 'die Grundregel steht genau einmal');
});

for (const name of SPIELSEITEN) {
  test(`${name}.html: DATEN-Punkt ohne eigene CSS-Regeln (stehen in vollbild.css)`, () => {
    assert.doesNotMatch(lies(`${name}.html`), /\.td-d1\b[^"']*\{|@keyframes tdblink/);
    assert.match(lies(`${name}.html`), /id="kopfTd"/);
  });
  test(`${name}.html: lädt vollbild.css (gemeinsame Layout-Regeln)`, () => {
    assert.match(lies(`${name}.html`), /assets\/vollbild\.css/);
  });
}

test('Statusanzeige: Leuchten des Lämpchens wird links nicht abgeschnitten (alle Spielseiten)', () => {
  // .status clips (overflow:hidden); the 8 px shadow of the lamp needs 8 px inner padding, balanced by a negative outer margin
  assert.match(lies(FEIN), /\.status\{padding-left:8px;margin-left:-8px\}/);
  for (const seite of SPIELSEITEN) {
    const html = lies(`${seite}.html`);
    assert.match(html, /\.status i\.an\{[^}]*box-shadow:0 0 8px/, `${seite}: Lämpchen-Schatten geändert, Innenabstand prüfen`);
    assert.match(html, /\.status\{min-width:0;overflow:hidden\}/, `${seite}: Status-Clip geändert`);
    assert.match(html, /assets\/vollbild\.css/, `${seite}: lädt vollbild.css nicht`);
  }
});

test('x01 Ausbullen: Scheibe lässt Platz für das Band, beide überlappen nicht', () => {
  const html = lies('x01.html');
  assert.match(html, /#ausDlg \.aus-brett\{[^}]*width:min\(100%,62dvh,calc\(100dvh - 16px - var\(--aus-platz,0px\)\)\)/);
  assert.match(html, /ausBrettPlatz\(bp\+\$\('ergBand'\)\.offsetHeight\+AUS_BAND_ABSTAND\)/);
});
