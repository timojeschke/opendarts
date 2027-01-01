// Mobile layout fixes on the 15 game pages: settings tabs, sticky dialog head, touch targets, result band, cut-off text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PAGES = 'x01 cricket killer atc shanghai baseball halveit 100darts t20 61 121 random doppelrunde leiter170 bobs27'.split(' ');
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

for (const page of PAGES) {
  test(`${page}.html loads the result band placement module`, () => {
    const html = read(`${page}.html`), head = html.slice(0, html.indexOf('</head>'));
    assert.match(head, /<script src="assets\/band-platz\.js" defer><\/script>/);
  });
}

test('settings dialog: phone tabs form a 2 x 2 grid, landscape head stays sticky', () => {
  const css = read('assets/einst-b.css');
  assert.match(css, /@media \(max-width:659px\)\{[^@]*\.eb-tabs\{display:grid;grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
  assert.match(css, /@media \(max-width:659px\)\{[^@]*\.eb-tabs \[role=tab\]\{[^}]*padding:0 16px/);
  assert.match(css, /\.dialog>\.titel\{position:sticky;top:0/);
  assert.match(css, /@media \(max-height:520px\) and \(min-width:660px\)\{[^@]*\.eb-nav\{min-height:0;overflow-y:auto/);
});

test('result band is confined to the board stage on phone and tablet', () => {
  const css = read('assets/vollbild.css'), js = read('assets/band-platz.js');
  assert.match(css, /\.ergebnis:not\(\.aus\)\{top:var\(--erg-oben,0px\);left:var\(--erg-links,0px\)/);
  assert.match(js, /--erg-oben/);
  assert.match(js, /--erg-links/);
});

test('a band that is up before the stage has its size is placed again when the stage gets it', () => {
  const vars = {}, observed = [];
  const stage = { rect: { top: 0, left: 0, bottom: 0 }, getBoundingClientRect() { return this.rect } };
  const erg = { style: { setProperty: (name, value) => { vars[name] = value } } };
  const window = { innerWidth: 375, innerHeight: 667, addEventListener() {} };
  window.ResizeObserver = class { constructor(notify) { this.notify = notify } observe(target) { observed.push({ target, notify: this.notify }) } };
  runInNewContext(read('assets/band-platz.js'), { window, ResizeObserver: window.ResizeObserver,
    MutationObserver: class { observe() {} },
    document: { getElementById: () => erg, querySelector: (sel) => (sel.includes('.buehne') ? stage : null) } });
  assert.equal(vars['--erg-oben'], '0px');
  stage.rect = { top: 213, left: 0, bottom: 609 };
  observed.filter(({ target }) => target === stage).forEach(({ notify }) => notify());
  assert.equal(vars['--erg-oben'], '213px');
});

test('score band with KORRIGIEREN/OK stays over the board stage on wide screens (no cover over ENTER)', () => {
  const css = read('assets/vollbild.css');
  assert.match(css, /@media \(min-width:1101px\) and \(min-height:521px\) and \(max-height:900px\)\{\s*\.ergebnis\.leicht:not\(\.aus\)\{top:var\(--erg-oben,0px\);left:var\(--erg-links,0px\);bottom:var\(--erg-unten,0px\)/);
});

// Runs a Python browser check and expects no findings (skipped without its modules, so in CI)
function browserCheck(t, script, modules) {
  const probe = spawnSync('python3', ['-c', 'import ' + modules], { encoding: 'utf8' });
  if (probe.status !== 0) return t.skip('Python modules missing: ' + modules);
  const r = spawnSync('python3', [join(ROOT, 'tests', script)], { encoding: 'utf8', timeout: 880000, maxBuffer: 1 << 26 });
  const last = (r.stdout || '').trim().split('\n').pop();
  let j; try { j = JSON.parse(last) } catch (e) { assert.fail('no output: ' + (r.stderr || '').slice(-800)) }
  assert.deepEqual(j.befunde, []);
}

test('real browser: tabs, sticky head, 44 px targets, band and strip text on all 15 pages (fails without the fixes)', { timeout: 900000 },
  (t) => browserCheck(t, 'e2e_mobil_layout.py', 'playwright'));

// Regression: the shared button rule undid position:sticky and the footer bar of the start button
test('real browser: start button sticks, footer bar and hover fill intact in the start dialog of all 15 pages', { timeout: 900000 },
  (t) => browserCheck(t, 'e2e_startdialog.py', 'playwright, PIL'));

// The trigger sits in the header menu, which is closed again when the dialog ends: the focus fell to the page body
test('real browser: focus returns to the menu button (phone, tablet) or the trigger (desktop) after the password dialog', { timeout: 900000 },
  (t) => browserCheck(t, 'e2e_dialog_focus.py', 'playwright'));
