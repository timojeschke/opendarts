// UI states and motion: shared files are linked everywhere, tokens are defined once, every :hover rule sits in a hover-capable media query.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const wurzel = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const lies = rel => fs.readFileSync(path.join(wurzel, rel), 'utf8');
const seiten = fs.readdirSync(wurzel).filter(f => f.endsWith('.html') && lies(f).includes('assets/opendarts.css'));
const OHNE_DIALOG = new Set(['verwaltung.html']);   // key figures only, the page has no dialog

test('every page with opendarts.css loads spiel-gemeinsam.css right after it and dialog-baustein.js', () => {
  assert.ok(seiten.length >= 23, 'pages found: ' + seiten.length);
  for (const f of seiten) {
    const h = lies(f);
    assert.match(h, /<link rel="stylesheet" href="\/?assets\/opendarts\.css">\s*<link rel="stylesheet" href="\/?assets\/spiel-gemeinsam\.css">/, f + ': spiel-gemeinsam.css must follow opendarts.css');
    if (!OHNE_DIALOG.has(f)) assert.match(h, /<script src="\/?assets\/dialog-baustein\.js" defer><\/script>/, f + ': dialog-baustein.js missing');
  }
});

test('motion tokens: --ease defined once in opendarts.css, --kurve is only an alias', () => {
  const css = lies('assets/opendarts.css');
  assert.match(css, /--ease:cubic-bezier\(\.22,1,\.36,1\)/);
  assert.match(css, /--kurve:var\(--ease\)/);
  for (const t of ['--dauer-druck', '--dauer-hover', '--dauer-wechsel', '--dauer-max', '--schatten-knopf', '--skelett']) assert.ok(css.includes(t + ':'), t);
  for (const f of fs.readdirSync(path.join(wurzel, 'assets')).filter(x => x.endsWith('.css') && x !== 'opendarts.css'))
    assert.doesNotMatch(lies('assets/' + f), /--kurve:|--ease:/, f + ' redefines a motion token');
  assert.match(css, /prefers-reduced-motion:reduce\)\{:root\{--dauer-druck:\.01ms/);
});

// Remove every hover-guard block (balanced braces), what remains must not contain :hover
function ohneHoverSchutz(css) {
  let out = css, m;
  const start = /@media[^{]*\(hover:\s*hover\)[^{]*\{/;
  while ((m = start.exec(out))) {
    let d = 1, k = m.index + m[0].length;
    while (k < out.length && d) { if (out[k] === '{') d++; else if (out[k] === '}') d--; k++; }
    out = out.slice(0, m.index) + out.slice(k);
  }
  return out.replace(/\/\*[\s\S]*?\*\//g, '');
}
test('no unguarded :hover rule in page styles, shared CSS and the JS-built dialogs (sticky hover on touch)', () => {
  const dateien = [...seiten, ...fs.readdirSync(path.join(wurzel, 'assets')).filter(f => /\.(css|js)$/.test(f)).map(f => 'assets/' + f)];
  const verstoesse = [];
  for (const f of dateien) {
    if (f === 'assets/erkennung.js') continue;
    const text = lies(f);
    const bloecke = f.endsWith('.html') ? [...text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(m => m[1])
      : f.endsWith('.css') ? [text] : [...text.matchAll(/`([^`]*:hover[^`]*)`/g)].map(m => m[1]).concat(text.match(/'[^']*:hover[^']*'/g) || []);
    for (const b of bloecke) if (/:hover/.test(ohneHoverSchutz(b))) verstoesse.push(f);
  }
  assert.deepEqual([...new Set(verstoesse)], []);
});

test('dialog module: Esc, focus trap, aria-modal, inert, scroll lock and focus return are implemented', () => {
  const js = lies('assets/dialog-baustein.js');
  for (const s of ["'Escape'", "'Tab'", 'aria-modal', 'inert', 'dialog-offen', 'focus(']) assert.ok(js.includes(s), s);
});

test('dialog module: opening focuses [autofocus], then the first input/select/textarea, then .pri, then the first focusable that is not the close button, last the close button', () => {
  const js = lies('assets/dialog-baustein.js');
  const i = js.indexOf("k.querySelector('[autofocus]')");
  assert.ok(i > 0, 'autofocus rule missing');
  const regel = js.slice(i, js.indexOf('.focus({ preventScroll', i));
  const stellen = ["[autofocus]", "matches('input:not([readonly]),select,textarea')", "matches('.pri')", "!x.matches('[data-zu],.zu')", 'ziele[0]'].map(t => regel.indexOf(t));
  assert.ok(stellen.every(n => n >= 0), 'rule part missing: ' + stellen);
  assert.deepEqual([...stellen].sort((a, b) => a - b), stellen, 'order of the focus rule');
});

test('pages leave the dialog focus to the module: no own focus in offen(), touch never gets a text field first', () => {
  const zeile = lies('assets/seite-profil-basis.js').split('\n').find(z => z.startsWith('function offen(id)'));
  assert.ok(zeile && !zeile.includes('.focus('));
  assert.match(lies('assets/dialog-baustein.js'), /ziele = fokusbare\(k\)\.filter\(x => !touch \|\| !x\.matches\(feld\)\)/);
});

test('error card default text follows the template (Empty/Error A) and has an English entry', () => {
  assert.match(lies('assets/zustand-karte.js'), /Die Daten konnten nicht geladen werden\. Prüfe deine Verbindung und versuche es noch einmal\./);
  assert.match(lies('assets/sprache-en.js'), /"Die Daten konnten nicht geladen werden\. Prüfe deine Verbindung und versuche es noch einmal\.": "The data could not be loaded/);
});

test('profile: the loading state shows the real section headings (template Loading A)', () => {
  const laden = lies('profil.html').match(/<div class="sk-profil"[\s\S]*?\n  <\/div>/)[0];
  assert.deepEqual([...laden.matchAll(/<h2[^>]*>([^<]+)</g)].map(m => m[1]), ['HEATMAP', 'HÄUFIGSTE FELDER', 'LETZTE SPIELE']);
});

test('profile: a failed start ends in the error card, not in endless placeholders', () => {
  assert.match(lies('assets/seite-profil.js'), /\}\)\(\)\s*\.catch\([\s\S]{0,160}contains\('laedt'\)\) ausfallZeigen\(\)/);
});

test('profile: the load error card sits inside the ÜBERBLICK section, under its screen reader heading', () => {
  assert.match(lies('profil.html'), /<h2 class="nur-vorlesen">ÜBERBLICK<\/h2><div class="meldung" id="mLaden"><\/div>/);
});

test('empty and error cards: the retry button calls the retry function', () => {
  const js = lies('assets/zustand-karte.js');
  assert.match(js, /ERNEUT VERSUCHEN/); assert.match(js, /erneut\)/);
  for (const f of ['assets/seite-profil.js', 'assets/seite-verwaltung.js']) assert.match(lies(f), /Zustand\.fehler\(.*erneut/, f);
});

test('login: busy button keeps its label (class laedt), fields get aria-invalid, captcha errors are not "server not reachable"', () => {
  const js = lies('assets/seite-login.js');
  assert.match(js, /classList\.add\('laedt'\)/);
  assert.match(js, /aria-invalid/);
  assert.match(js, /x\.message==='captcha'\|\|x\.message==='kein-crypto'/);
  assert.doesNotMatch(js, /knopf\.textContent=laeuft/);
});

test('start button of the setup dialog: stays sticky, and its footer bar uses ::after because ::before is the hover fill', () => {
  const css = lies('assets/spiel-gemeinsam.css');
  const basis = css.indexOf('position:relative;isolation:isolate'), haftet = css.indexOf('.dialog:not(#_):not(#__):not(#___) .inhalt>.los:not(.raus){position:sticky}');
  assert.ok(basis > 0 && haftet > basis, 'sticky rule missing or before the base rule');
  const vollbild = lies('assets/vollbild.css');
  assert.match(vollbild, /#setup \.inhalt>\.los::after\{/);
  assert.doesNotMatch(vollbild, /\.los::before/);
});
