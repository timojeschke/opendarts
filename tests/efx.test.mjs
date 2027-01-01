// Band effect (bust, 180, checkout) and the bust tone: one shared source (assets/efx.js + assets/efx.css).
// Tests the behaviour: what EFX does with a band and a tone, what the real page scripts hand over on a bust, and that no page
// keeps an own copy (bust tone, sparks, wobble) any more.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { WURZEL, htmlDateien, lies, liesRoh } from './hilfe.mjs';
import { ladeSeite, element } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is checked' : false };
const GAME_PAGES = htmlDateien().filter((n) => /^(x01|61|121|leiter170|random|t20|100darts|halveit|atc|baseball|bobs27|cricket|doppelrunde|killer|shanghai)\.html$/.test(n));
const PAGE_SCRIPTS = readdirSync(join(WURZEL, 'assets')).filter((n) => /^seite-.*\.js$/.test(n));

// Minimal AudioContext that records what is built (nodes, frequencies, gains)
function fakeAudio() {
  const log = { oscillators: [], gains: [], contexts: 0 };
  const param = (wert = 0) => ({ value: wert, starts: [], setValueAtTime(v) { this.starts.push(v) }, exponentialRampToValueAtTime() {}, linearRampToValueAtTime() {}, cancelScheduledValues() {} });
  const node = (extra = {}) => ({ connect(z) { this.ziel = z; return z }, disconnect() {}, ...extra });
  class Ctx {
    constructor() { log.contexts++; this.currentTime = 5; this.sampleRate = 44100; this.state = 'running'; this.destination = node({ ziel: null, name: 'destination' }); }
    resume() { return Promise.resolve() }
    createGain() { const g = node({ gain: param(1) }); log.gains.push(g); return g }
    createOscillator() { const o = node({ type: '', frequency: param(), detune: param(), start(t) { this.startZeit = t }, stop() {} }); log.oscillators.push(o); return o }
    createBiquadFilter() { return node({ type: '', frequency: param(), Q: param(), gain: param() }) }
    createBuffer(k, n) { const d = new Float32Array(n); return { getChannelData: () => d, length: n } }
    createBufferSource() { return node({ buffer: null, start() {}, stop() {} }) }
  }
  return { Ctx, log };
}
const efxQuelle = () => liesRoh('assets/efx.js');
function ladeEfx() {
  const klassen = new Set(), rest = { classList: { add: (k) => klassen.add(k), remove: (...ks) => ks.forEach((k) => klassen.delete(k)), contains: (k) => klassen.has(k) }, offsetWidth: 0 };
  const timers = [];
  const win = { document: { getElementById: (id) => (id === 'rest' ? rest : null) },
    setTimeout: (f, ms) => timers.push({ f, ms }), clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cancelled = true } };
  win.window = win; vm.createContext(win); vm.runInContext(efxQuelle(), win, { filename: 'assets/efx.js' });
  return { EFX: win.EFX, rest, klassen, timers };
}
const band = () => { const k = new Set(); return { k, classList: { add: (x) => k.add(x), contains: (x) => k.has(x) } } };

test('assets/efx.js and assets/efx.css exist; the stylesheet has the band effect and respects reduced motion', () => {
  assert.ok(existsSync(join(WURZEL, 'assets', 'efx.js')) && existsSync(join(WURZEL, 'assets', 'efx.css')));
  const css = liesRoh('assets/efx.css');
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{[^}]*animation:none!important/, 'reduced motion: no animation');
  assert.doesNotMatch(css, /pointer-events:\s*auto/, 'the effect never takes the clicks');
});

test('no band has a bar above or below it', () => {
  const css = liesRoh('assets/efx.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.doesNotMatch(css, /::?(before|after)/, 'no pseudo element');
  assert.doesNotMatch(css, /b2Balken/, 'no bar motion');
});

test('the air under the last element of a band is set in one place: 56px, 44px up to 700px wide, 24px on very flat screens', opt, () => {
  const css = liesRoh('assets/efx.css').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(css, /\.ergebnis\{--band-luft:56px\}\s*@media \(max-width:700px\)\{\.ergebnis\{--band-luft:44px\}\}\s*@media \(max-height:340px\)\{\.ergebnis\{--band-luft:24px\}\}\s*\.ergebnis \.band\{padding-bottom:var\(--band-luft\)\}/);
  // No page and no other stylesheet sets the lower padding of a band again; a shorthand before efx.css in the cascade is overruled by it
  const files = [...GAME_PAGES, 'assets/vollbild.css', 'assets/einst-b.css', 'assets/eingabe-pad.css', 'assets/spiel-gemeinsam.css'];
  const own = files.flatMap((f) => [...liesRoh(f).matchAll(/([^{}]*\.ergebnis[^{}]*\.band[^{}\s]*)\{([^{}]*)\}/g)]
    .filter(([, , body]) => /padding-bottom/.test(body)).map(([, selector]) => `${f}: ${selector.trim()}`));
  assert.deepEqual(own, []);
  assert.equal(GAME_PAGES.length, 15);
  for (const p of GAME_PAGES) {
    const html = liesRoh(p);
    assert.ok(html.indexOf('href="assets/efx.css"') > html.indexOf('</style>'), `${p}: efx.css comes after the page's own band rules`);
  }
});

test('EFX.band marks only the bands bust, 180, checkout and set win; other bands stay as they are', () => {
  const { EFX } = ladeEfx();
  for (const art of ['bust', 'maxi', 'ok', 'set']) { const b = band(); EFX.band(art, b); assert.ok(b.k.has('b2'), art); }
  for (const art of ['aufn', 'dran', 'nein', 'korr', 'pause', '']) { const b = band(); EFX.band(art, b); assert.ok(!b.k.has('b2'), art); }
  assert.doesNotThrow(() => EFX.band('bust', null), 'no band element: no error');
});

test('EFX.restRot colours the remaining score once and does nothing where the page has none', () => {
  const { EFX, klassen } = ladeEfx();
  EFX.restRot(); assert.ok(klassen.has('b2-rot'));
  const win = { document: { getElementById: () => null } }; win.window = win; vm.createContext(win); vm.runInContext(efxQuelle(), win);
  assert.doesNotThrow(() => win.EFX.restRot());
});

test('EFX.restRot cleans up by timer: no red class stays, and the slide-in of the last score does not replay', () => {
  const { EFX, klassen, timers } = ladeEfx(); klassen.add('wechsel');
  EFX.restRot(); EFX.restRot();
  const running = timers.filter((t) => !t.cancelled);
  assert.equal(running.length, 1, 'a second bust replaces the first timer');
  const animationMs = 1000 * Number(liesRoh('assets/efx.css').match(/#rest\.b2-rot\{animation:b2Rest ([\d.]+)s/)[1]);
  assert.ok(running[0].ms >= animationMs, 'the colour animation may finish first');
  running[0].f(); assert.deepEqual([...klassen], []);
});

test('EFX.bustTon: tone at gain 0.56 times the volume, starts a little after now, silent at volume 0', () => {
  const { EFX } = ladeEfx();
  for (const [pegel, erwartet] of [[1, .56], [.5, .28], [.25, .14]]) {
    const { Ctx, log } = fakeAudio(); const c = new Ctx();
    EFX.bustTon(c, pegel);
    assert.equal(log.oscillators.length, 3, 'three voices');
    assert.deepEqual(log.oscillators.map((o) => o.type), ['triangle', 'sine', 'sine']);
    assert.deepEqual(log.oscillators.map((o) => o.frequency.starts[0]), [196, 392, 98], 'G3 with octave and sub');
    assert.equal(log.oscillators[0].startZeit, 5.02, 'starts 20 ms after now');
    const aus = log.gains[0]; assert.ok(Math.abs(aus.gain.value - erwartet) < 1e-9, `gain ${aus.gain.value} for volume ${pegel}`);
    assert.equal(aus.ziel, c.destination, 'goes to the speakers');
  }
  for (const stumm of [0, -1, NaN, undefined]) {
    const { Ctx, log } = fakeAudio(); EFX.bustTon(new Ctx(), stumm);
    assert.equal(log.oscillators.length + log.gains.length, 0, `muted (${stumm}): nothing is built`);
  }
  assert.doesNotThrow(() => EFX.bustTon(null, 1), 'no audio context: no error');
  assert.doesNotThrow(() => EFX.bustTon({ currentTime: 0, createGain() { throw new Error('audio broken') } }, 1), 'a failing tone never stops the game');
});

test('EFX.bustTon renders the same sound offline when given a start time (explicit t0 and output)', () => {
  const { EFX } = ladeEfx(); const { Ctx, log } = fakeAudio(); const c = new Ctx(), aus = { name: 'ziel', connect() {} };
  EFX.bustTon(c, 1, 0, aus);
  assert.equal(log.oscillators[0].startZeit, 0);
  assert.equal(log.gains[0].ziel, aus);
});

for (const name of GAME_PAGES) {
  test(`${name}: loads efx.css and efx.js (before the page script) and hands every band to EFX.band`, opt, () => {
    const roh = liesRoh(name);
    assert.match(roh, /<link rel="stylesheet" href="assets\/efx\.css">/, 'efx.css missing');
    const efx = roh.indexOf('<script src="assets/efx.js"></script>'), seite = roh.search(/<script src="assets\/seite-[\w-]+\.js"><\/script>/);
    assert.ok(efx > 0 && seite > efx, 'efx.js missing or after the page script');
    const js = lies(name);
    assert.match(js, /if\(window\.EFX[^\n]*\) EFX\.band\(art,b\);/, 'meldung() does not call EFX.band');
  });
}

test('no page script has an own bust tone, sparks or wobble any more; the page scripts use EFX for the tone', opt, () => {
  assert.ok(PAGE_SCRIPTS.length >= 15);
  for (const n of PAGE_SCRIPTS) {
    const js = liesRoh(`assets/${n}`);
    assert.doesNotMatch(js, /function bustTon/, `${n}: own bust tone`);
    assert.doesNotMatch(js, /\[\[233,0,\.2\],\[156/, `${n}: copy of the old buzzer`);
    assert.doesNotMatch(js, /funke|funken/, `${n}: sparks`);
    assert.doesNotMatch(js, /wackeln/, `${n}: old wobble`);
    if (/Bust!'/.test(js)) assert.match(js, /EFX\.bustTon\(audio\(\),pegel\(\)\)/, `${n}: bust is called without the shared tone`);
  }
  for (const n of GAME_PAGES) assert.doesNotMatch(liesRoh(n), /\.funke|@keyframes funke|wackeln/, `${n}: dead CSS of the old effects`);
  const efx = efxQuelle();
  assert.doesNotMatch(efx, /bustGlas|maxiPfeile|konfetti|\?efx|efx180|canvas/i, 'old effect code in efx.js');
});

// The real page code (dummy DOM): a bust marks the band, colours the remaining score and plays the shared tone, scaled with the volume.
const ATTEMPT_PAGES = ['random', 'leiter170', '121', '61'];   // a limited number of darts per attempt
const BUST_PAGES = [...ATTEMPT_PAGES, 'x01'];
const pageHooks = (seite) => `\n;globalThis.__T={ get EINST(){return EINST}, bmZustand, bmUebernehmen, set boardDa(v){boardDa=v}, spiel${seite === 'x01' ? '' : ', dartsMax'} };`;
const wurf = (name, number, multiplier) => ({ segment: { name, number, bed: 'SingleOuter', multiplier }, coords: { x: 0.3, y: 0.2 } });
const T20 = wurf('T20', 20, 3);
const zustand = (t) => ({ running: true, status: 'Throw', numThrows: t.length, throws: t });
const bustTones = (log) => log.oscillators.filter((o) => o.frequency.starts[0] === 196 && o.type === 'triangle');
function bustSpielen(seite, laut, { lastVisit = false } = {}) {
  const { Ctx, log } = fakeAudio();
  const speicher = seite === 'random' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {};
  const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: pageHooks(seite), elemente: { stat: element({ hidden: true }) }, speicher,
    vorher: (f) => { f.AudioContext = Ctx; vm.runInContext(efxQuelle(), f, { filename: 'assets/efx.js' }); } });
  const T = s.T; T.EINST.laut = laut;
  T.boardDa = true; T.bmUebernehmen(zustand([])); s.elemente.sLos.onclick();
  if (seite === 'x01') Object.assign(T.spiel(), { rest: 100, startRest: 100 });   // 501 cannot bust in the first visit
  if (lastVisit) Object.assign(T.spiel(), { benutzt: T.dartsMax() - 3, rest: 100, startRest: 100 });   // fixed score: random draws its target
  T.bmZustand(zustand([T20])); T.bmZustand(zustand([T20, T20])); T.bmZustand(zustand([T20, T20, T20]));
  return { s, T, log };
}
for (const seite of BUST_PAGES) {
  test(`${seite}: a bust marks the band, colours the remaining score and plays the shared tone`, opt, () => {
    const { s, T, log } = bustSpielen(seite, 100);
    assert.equal(T.spiel().offen && T.spiel().offen.art, 'bust', 'bust question is up');
    assert.equal(s.elemente.ergBand.className, 'band bust');
    assert.ok(s.elemente.ergBand.classList.contains('b2'), 'band carries the effect');
    assert.ok(s.elemente.rest.classList.contains('b2-rot'), 'remaining score turns red');
    assert.equal(bustTones(log).length, 1, 'the shared bust tone plays exactly once');
    assert.ok(log.gains.some((g) => Math.abs(g.gain.value - .56) < 1e-9), 'at gain 0.56 (volume 100 %)');
  });
  test(`${seite}: muted, the bust still marks the band but plays no tone`, opt, () => {
    const { s, log } = bustSpielen(seite, 0);
    assert.ok(s.elemente.ergBand.classList.contains('b2'));
    assert.equal(log.oscillators.length, 0, 'no sound at volume 0');
  });
}
for (const seite of ATTEMPT_PAGES) {
  test(`${seite}: a bust that ends the attempt plays the shared tone too`, opt, () => {
    const { T, log } = bustSpielen(seite, 100, { lastVisit: true });
    assert.equal(T.spiel().offen && T.spiel().offen.art, 'aus', 'the attempt is over');
    assert.ok(T.spiel().bust, 'because of a bust');
    assert.equal(bustTones(log).length, 1, 'the shared bust tone plays exactly once');
  });
}

// The dummy element answers every querySelector, so the band gets one that looks at its real content
function x01Band(title) {
  const inhalt = {}, ergBand = element(inhalt);
  inhalt.querySelector = (sel) => (sel === '[data-t-aus]' && inhalt.innerHTML.includes('data-t-aus') ? {} : null);
  const s = ladeSeite({ datei: 'x01.html', pfad: '/x01', ende: '\n;globalThis.__T={ meldung };', elemente: { stat: element({ hidden: true }), ergBand },
    vorher: (f) => { vm.runInContext(efxQuelle(), f, { filename: 'assets/efx.js' }); } });
  s.T.meldung('set', title, '', 0);
  return ergBand;
}
test('x01: a set win gets the band effect, the throw-in band "X beginnt" does not', opt, () => {
  assert.ok(x01Band('<span>Set 1. Alex</span>').classList.contains('b2'), 'set win');
  assert.ok(!x01Band('<span data-t-aus>Alex</span> beginnt').classList.contains('b2'), 'throw-in band');
});
