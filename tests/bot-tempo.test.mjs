// Bot-Wurftempo (Schieberegler SCHNELL bis LANGSAM, Faktor 1 bis 4) im Einstellungsdialog #einst aller Spielseiten mit Bots.
// Verhalten: Regler vorhanden, Schieben wirkt auf die Bot-Pause, Wert bleibt gespeichert, alte Werte 'schnell'/'echt' gelten weiter.
// Ausschnitt aus dem Seitenskript läuft ohne DOM in einer VM.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, lies } from './hilfe.mjs';
import { SpracheDe } from './sprache-de.mjs';

// Seiten mit Bots; 61 und 121 haben keine und bleiben unberührt.
const MIT_BOTS = ['100darts', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01'];
const OHNE_BOTS = ['121', '61', 'checkout', 'gast', 'index', 'login', 'party', 'profil', 'scoring', 'verwaltung'];
const FAKTOR = 2.5, STREUUNG = 700, MIN = 1, MAX = 4;

function regler() { return { value: '', min: '', max: '', step: '', oninput: null, style: { werte: {}, setProperty(k, v) { this.werte[k] = v; } } }; }
const wert = () => ({ textContent: '' });

// Lädt die Tempo-Logik einer Seite in eine VM; `ls` ist der gemeinsame (simulierte) Speicher des Browsers.
function lade(name, ls = {}, gespeichert) {
  const code = inlineSkripte(lies(`${name}.html`)).map((s) => s.code).join('\n');
  const von = code.indexOf('const BOT_ECHT_FAKTOR=');
  const bis = code.indexOf('function einstZeigen(');
  assert.ok(von >= 0 && bis > von, `${name}: Tempo-Logik vor einstZeigen nicht gefunden`);
  let schnitt = code.slice(von, bis);
  if (name === 'x01') {
    // Konstanten und Prüfung stehen bei EINST, botPause bei den Bot-Pausen, Anzeige im Einstellungsfenster
    const konst = code.match(/const BOT_ECHT_FAKTOR=.*;\nconst tempoWert=[^\n]*\n[^\n]*\n/)[0];
    schnitt = code.match(/const komma=.*;/)[0] + '\n' + konst + code.match(/const botPause=.*;/)[0] + '\n' + code.slice(code.indexOf('const tempoText='), bis);
  }
  const el = { eTempo: regler(), eTempoW: wert(), sTempo: regler(), sTempoW: wert() };
  const EINST = { botTempo: gespeichert === undefined ? FAKTOR : gespeichert };
  let gemerkt = 0;
  const ctx = {
    Sprache: SpracheDe,
    el, EINST, E: () => EINST, $: (id) => el[id], einstSpeichern: () => { gemerkt++; }, Math, Number,
    localStorage: { getItem: (k) => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } },
  };
  Object.defineProperty(ctx, 'gemerkt', { get: () => gemerkt });
  ctx.Sprache = SpracheDe;
  vm.createContext(ctx);
  vm.runInContext(schnitt, ctx, { filename: `${name}.html` });
  if (name === 'x01') vm.runInContext(`EINST.botTempo=tempoWert(EINST.botTempo,BOT_ECHT_FAKTOR)`, ctx);
  return ctx;
}
const pause = (ctx, ms) => vm.runInContext(`botPause(${ms})`, ctx);
const schiebe = (r, v) => { r.value = String(v); r.oninput({ target: r }); };
const STANDARD = (name) => (name === 'x01' ? FAKTOR : 1);

for (const name of MIT_BOTS) {
  test(`${name}: #einst enthält den Tempo-Regler SCHNELL bis LANGSAM`, () => {
    const html = lies(`${name}.html`);
    const dialog = html.slice(html.indexOf('id="einst"'), html.indexOf('id="stat"'));
    assert.match(dialog, /<div class="lbl">BOT-WURFTEMPO<\/div>/);
    assert.match(dialog, /<div class="regler tempo"><span class="ende">SCHNELL<\/span><input type="range" id="eTempo" aria-label="Bot-Wurftempo"><span class="ende">LANGSAM<\/span><b id="eTempoW">[^<]+<\/b><\/div>/);
    assert.doesNotMatch(dialog, /data-v="(echt|schnell)"/);
  });

  test(`${name}: Schieben ändert die Bot-Pause, zeigt den Faktor und bleibt gespeichert`, () => {
    const ls = {};
    const ctx = lade(name, ls);
    ctx.tempoZeigen();
    const r = ctx.el.eTempo;
    assert.deepEqual([+r.min, +r.max, +r.step], [MIN, MAX, 0.25]);
    assert.equal(+r.value, STANDARD(name), 'Standard = bisherige Pause der Seite');
    assert.equal(ctx.el.eTempoW.textContent, STANDARD(name) === 1 ? '1×' : '2,5×');

    schiebe(r, 1);
    assert.equal(pause(ctx, 900), 900);
    assert.equal(pause(ctx, 1100), 1100);
    assert.equal(r.style.werte['--wert'], '0%');

    schiebe(r, 2.5);
    for (let i = 0; i < 50; i++) {
      const p = pause(ctx, 900);
      assert.ok(Number.isInteger(p) && p >= 900 * FAKTOR && p <= 900 * FAKTOR + STREUUNG, `f=2,5: ${p}`);
    }
    assert.equal(ctx.el.eTempoW.textContent, '2,5×');
    assert.equal(r.style.werte['--wert'], '50%');

    schiebe(r, 4);
    for (let i = 0; i < 50; i++) {
      const p = pause(ctx, 900);
      assert.ok(Number.isInteger(p) && p >= 3600 && p <= 3600 + 1400, `f=4: ${p}`);
    }
    assert.equal(ctx.el.eTempoW.textContent, '4×');
    assert.equal(r.style.werte['--wert'], '100%');

    schiebe(r, 1.75);
    assert.equal(ctx.el.eTempoW.textContent, '1,75×');
    if (name === 'x01') {
      assert.equal(ctx.EINST.botTempo, 1.75);
      assert.ok(ctx.gemerkt >= 4, 'x01 speichert über einstSpeichern');
    } else {
      assert.equal(ls[`tj${name}.botTempo`], '1.75');
      const neu = lade(name, ls);   // Seite neu laden: gemerkter Wert gilt
      const p = pause(neu, 1000);
      assert.ok(p >= 1750 && p <= 1750 + 350, `Faktor 1,75 bleibt nach dem Neuladen: ${p}`);
    }
  });

  test(`${name}: alte Werte 'schnell'/'echt' werden übernommen, Ungültiges fällt auf den Standard`, () => {
    const mit = (v) => (name === 'x01' ? lade(name, {}, v) : lade(name, { [`tj${name}.botTempo`]: v }));
    assert.equal(pause(mit('schnell'), 900), 900);
    const echt = pause(mit('echt'), 900);
    assert.ok(echt >= 2250 && echt <= 2950, `echt: ${echt}`);
    for (const schlecht of ['x', '', null, {}, NaN, Infinity]) {
      if (name !== 'x01' && typeof schlecht !== 'string' && schlecht !== null) continue;
      const p = pause(mit(schlecht), 1000);
      if (STANDARD(name) === 1) assert.equal(p, 1000, `ungültig ${String(schlecht)}`);
      else assert.ok(p >= 2500 && p <= 3200, `ungültig ${String(schlecht)}: ${p}`);
    }
    // außerhalb des Bereichs wird begrenzt, krumme Werte rasten auf den Schritt ein
    assert.equal(pause(mit('0'), 1000), 1000);
    assert.equal(pause(mit('-3'), 1000), 1000);
    const hoch = pause(mit('9'), 1000);
    assert.ok(hoch >= 4000 && hoch <= 5400, `9 -> 4: ${hoch}`);
    const krumm = pause(mit('1.1'), 1000);
    assert.ok(krumm >= 1000 && krumm <= 1000 + 70, `1,1 -> 1: ${krumm}`);
  });

  test(`${name}: keine feste Bot-Pause am Tempo vorbei`, () => {
    const html = lies(`${name}.html`);
    // Wartezeiten bis 60 s laufen über botPause; längere Werte sperren nur die Bots (Demo, Sichtprüfung).
    const roh = [...html.matchAll(/botNaechste(?:=|,)(?:Math\.max\(botNaechste,)?Date\.now\(\)\+(\d+(?![\d.e])|\()/g)].filter((m) => m[1] === '(' || +m[1] < 60000);
    assert.deepEqual(roh.map((m) => m[0]), []);
    assert.doesNotMatch(html, /SCHNELL\?30:\d/);
  });
}

test('x01: Setup und Einstellungsdialog zeigen denselben Regler-Zustand', () => {
  const ctx = lade('x01');
  ctx.EINST.botTempo = 3.25;
  ctx.tempoZeigen();
  for (const id of ['sTempo', 'eTempo']) assert.equal(+ctx.el[id].value, 3.25, id);
  for (const id of ['sTempoW', 'eTempoW']) assert.equal(ctx.el[id].textContent, '3,25×', id);
  // Schieben im Setup wirkt auf den Dialog und umgekehrt
  schiebe(ctx.el.sTempo, 1.5);
  assert.equal(+ctx.el.eTempo.value, 1.5);
  schiebe(ctx.el.eTempo, 2);
  assert.equal(+ctx.el.sTempo.value, 2);
});

test('x01: Setup enthält den Regler mit SCHNELL links und LANGSAM rechts', () => {
  const html = lies('x01.html');
  assert.match(html, /<div class="abschnitt" id="sTempoTeil" hidden>\s*<div class="lbl">BOT-WURFTEMPO<\/div>\s*<div class="regler tempo"><span class="ende">SCHNELL<\/span><input type="range" id="sTempo" aria-label="Bot-Wurftempo"><span class="ende">LANGSAM<\/span><b id="sTempoW">[^<]+<\/b><\/div>/);
  assert.match(html, /EINST\.botTempo=tempoWert\(EINST\.botTempo,BOT_ECHT_FAKTOR\)/, 'gespeicherter Wert wird beim Laden geprüft');
});

test('Seiten ohne Bots kennen kein Bot-Wurftempo', () => {
  for (const name of OHNE_BOTS) assert.doesNotMatch(lies(`${name}.html`), /eTempo|botTempo|botPause/, name);
});
