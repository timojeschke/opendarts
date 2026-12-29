// Profile: badges and collections (profil.html, assets/konto.js, assets/konto.css variables).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { inlineSkripte, funktion, konstante, lies } from './hilfe.mjs';
import { SpracheDe as Sprache } from './sprache-de.mjs';

const seite = lies('profil.html');
const skript = inlineSkripte(seite).find((s) => s.code.includes('function abzeichenZeigen')).code;
const alle = inlineSkripte(seite).map((s) => s.code).join('\n');
const ABSCHNITT = skript.slice(skript.indexOf('// ---------- Abzeichen und Sammlungen'), skript.indexOf('// ---------- Freunde ----------'));

class El {
  constructor(tag) { this.tag = tag; this.kinder = []; this.text = ''; this.attr = {}; this.hidden = false; this.className = ''; this.style = {}; }
  set textContent(v) { this.kinder = []; this.text = String(v); }
  get textContent() { return this.text + this.kinder.map((k) => k.textContent).join(''); }
  append(...x) { x.forEach((k) => { if (typeof k === 'string') this.text += k; else this.kinder.push(k); }); }
  appendChild(k) { this.kinder.push(k); return k; }
  setAttribute(n, v) { this.attr[n] = String(v); }
}
const gleich = (ist, soll) => assert.equal(JSON.stringify(ist), JSON.stringify(soll));
const fluss = async () => { for (let i = 0; i < 4; i++) await new Promise((r) => setImmediate(r)); };

const SCORE_UNMOEGLICH = [163, 166, 169, 172, 173, 175, 176, 178, 179];
const FINISH_UNMOEGLICH = [159, 162, 163, 165, 166, 168, 169];
const zahl = (n, wert, stufe, naechste) => ({ id: n, name: n, art: 'zahl', wert, stufen: [1, 10, 50, 100], stufe, naechste });
const sammlungen = (score, finish) => ({
  score: { erreicht: score, moeglich: 172, von: 0, bis: 180, unmoeglich: SCORE_UNMOEGLICH },
  finish: { erreicht: finish, moeglich: 162, von: 2, bis: 170, unmoeglich: FINISH_UNMOEGLICH },
});

function baue(konto = { abzeichen: async () => ({ abzeichen: [] }) }) {
  const ids = ['abzListe', 'abzLeer', 'mAbz', 'abSamm', 'sammLeer', 'sammScore', 'sammScoreZ', 'sammFinish', 'sammFinishZ',
    'abFListe', 'abFLeer', 'mAbF', 'abName'];
  const el = Object.fromEntries(ids.map((i) => [i, new El('div')]));
  const geoeffnet = [];
  const ctx = { document: { createElement: (t) => new El(t) }, Konto: konto, EL: el, geoeffnet, console, Sprache };
  vm.createContext(ctx);
  const namen = ['ael', 'abzErreicht', 'abzAngefangen', 'abzProzent', 'abzTexte', 'abzZeile', 'abzListeZeigen', 'sammlungZeigen', 'abzeichenZeigen'];
  const code = `const $=id=>EL[id];const ICH={konto:'tom'};const offen=id=>geoeffnet.push(id);\n${konstante(alle, 'komma')}\nlet abzNr=0;\n`
    + `${namen.map((n) => funktion(alle, n)).join('\n')}\nasync ${funktion(skript, 'abzeichenLaden')}\nasync ${funktion(skript, 'freundAbzeichen')}\n`
    + `({abzTexte,abzProzent,abzZeile,abzListeZeigen,sammlungZeigen,abzeichenZeigen,abzeichenLaden,freundAbzeichen,setKonto:k=>{ICH.konto=k}})`;
  return { el, geoeffnet, ...vm.runInContext(code, ctx, { filename: 'profil.html' }) };
}

test('profil.html: Bereiche Abzeichen und Sammlungen, Sammlungen anfangs versteckt', () => {
  assert.match(seite, /<section class="abschnitt" id="abAbz"><h2>ABZEICHEN<\/h2>/);
  assert.match(seite, /<section class="abschnitt" id="abSamm" hidden><h2>SAMMLUNGEN<\/h2>/);
  assert.match(seite, /id="sammScore"/);
  assert.match(seite, /id="sammFinish"/);
  assert.match(seite, /id="dlgAbzeichen"/);
  assert.match(seite, /bereit\(abzeichenLaden\(\),frLaden\(\)/, 'Start lädt die Abzeichen');
  assert.match(seite, /\[Sprache\.t\('ABZEICHEN'\),\(\)=>freundAbzeichen\(k\)\]/, 'Freundesliste hat den Knopf ABZEICHEN');
});

test('Abzeichen-Code schreibt nie mit innerHTML und nutzt nur createElement/textContent', () => {
  assert.ok(ABSCHNITT.length > 500);
  assert.doesNotMatch(ABSCHNITT.replace(/^\/\/.*$/gm, ''), /innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
});

test('Abzeichen-CSS: nur bestehende Farbvariablen, keine Hex-Farben, Raster mit auto-fill, Knöpfe ohne neue Optik', () => {
  const css = seite.slice(seite.indexOf('/* Abzeichen und Sammlungen */'), seite.indexOf('</style>'));
  assert.ok(css.length > 300);
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b|rgba?\(|gold|silber|bronze/i);
  assert.match(css, /\.abz\{display:grid;grid-template-columns:repeat\(auto-fill,/);
  assert.match(css, /\.samm-raster\{display:grid;grid-template-columns:repeat\(auto-fill,/);
  const erlaubt = new Set(['weiss', 'schwarz', 'rot', 'gruen', 'grau', 'grau2', 'linie', 'linie2', 'hl', 'zahl']);
  for (const m of css.matchAll(/var\(--([a-z0-9]+)\)/g)) assert.ok(erlaubt.has(m[1]), `Variable --${m[1]}`);
});

test('konto.js: abzeichen(name) ruft GET abzeichen/<name> und ist exportiert', () => {
  const js = lies('assets/konto.js');
  assert.match(js, /const abzeichen = name => anfrage\('GET', 'abzeichen\/' \+ encodeURIComponent\(name\)\)/);
  assert.match(js, /kontoProfil, abzeichen, bildHochladen/);
});

test('Stufen: Zahl, nächste Stufe und Fortschritt (ohne Gold/Silber)', () => {
  const { abzTexte, abzProzent } = baue();
  gleich(abzTexte(zahl('180er', 12, 10, 50)), [10, '12 · NÄCHSTE STUFE 50']);
  assert.equal(abzProzent(zahl('180er', 12, 10, 50)), 5);        // (12 − 10) of 40
  gleich(abzTexte(zahl('180er', 0, null, 1)), ['–', '0 · NÄCHSTE STUFE 1']);
  assert.equal(abzProzent(zahl('180er', 0, null, 1)), 0);
  gleich(abzTexte(zahl('180er', 120, 100, null)), [100, '120 · HÖCHSTE STUFE']);
  assert.equal(abzProzent(zahl('180er', 120, 100, null)), 100);
  assert.equal(abzProzent(zahl('legs', 9, null, 10)), 90);
});

test('Ja/nein-Abzeichen und Doppelquote', () => {
  const { abzTexte, abzProzent } = baue();
  gleich(abzTexte({ art: 'ja', wert: 0 }), ['–', 'NOCH NICHT GESCHAFFT']);
  gleich(abzTexte({ art: 'ja', wert: 3 }), ['JA', '3× GESCHAFFT']);
  assert.equal(abzProzent({ art: 'ja', wert: 3 }), 100);
  const q = (versuche, treffer, wert, stufe, naechste) => ({ art: 'quote', versuche, treffer, wert, stufe, naechste, min_versuche: 30 });
  gleich(abzTexte(q(12, 6, 50, null, 25)), ['–', '6 / 12 · WERTUNG AB 30 VERSUCHEN']);   // no level under 30 attempts
  assert.equal(abzProzent(q(12, 6, 50, null, 25)), 40);
  gleich(abzTexte(q(40, 14, 35, 33, 40)), ['33 %', '35,0 % · NÄCHSTE STUFE 40\u00a0%']);   // the text built through t() keeps number and % sign together (assets/sprache.js)
  assert.equal(abzProzent(q(40, 14, 35, 33, 40)), 87);
});

test('Liste: je Abzeichen Name, Stufe, Fortschrittsbalken; Leerzustand nur ohne Fortschritt', () => {
  const { el, abzeichenZeigen } = baue();
  abzeichenZeigen({ abzeichen: [zahl('180er', 0, null, 1), { id: 'bull', name: 'Bull-Finish', art: 'ja', wert: 0 }] });
  assert.equal(el.abzListe.kinder.length, 2);
  assert.equal(el.abzLeer.hidden, false, 'nichts erreicht: Hinweis sichtbar');
  const z = el.abzListe.kinder[0];
  assert.equal(z.className, 'abz-zeile');
  assert.equal(z.kinder[0].kinder[0].textContent, '180er');
  assert.equal(z.kinder[2].kinder[0].style.width, '0%');
  abzeichenZeigen({ abzeichen: [zahl('180er', 3, 1, 10)] });
  assert.equal(el.abzLeer.hidden, true);
  assert.equal(el.abzListe.kinder[0].className, 'abz-zeile da');
  assert.equal(el.abzListe.kinder[0].kinder[2].kinder[0].style.width, '22%');   // (3 − 1) of 9
});

test('Texte aus der API landen nur als Text (Markup bleibt wirkungslos)', () => {
  const { el, abzeichenZeigen } = baue();
  abzeichenZeigen({ abzeichen: [zahl('<img src=x onerror=alert(1)>', 1, 1, 10)] });
  const z = el.abzListe.kinder[0];
  assert.equal(z.kinder[0].kinder[0].textContent, '<img src=x onerror=alert(1)>');
  assert.equal(z.kinder[0].kinder[0].tag, 'b');
  assert.equal(z.kinder[0].kinder[0].kinder.length, 0);
});

test('Sammlungen: 172 Score-Felder und 162 Finish-Felder, erreicht gefüllt, Zähler x / n', () => {
  const { el, abzeichenZeigen } = baue();
  abzeichenZeigen({ abzeichen: [], sammlungen: sammlungen([0, 60, 180], [2, 40, 170]) });
  assert.equal(el.abSamm.hidden, false);
  assert.equal(el.sammScore.kinder.length, 172);
  assert.equal(el.sammFinish.kinder.length, 162);
  assert.equal(el.sammScoreZ.textContent, '3 / 172');
  assert.equal(el.sammFinishZ.textContent, '3 / 162');
  const werte = (box) => box.kinder.map((k) => +k.textContent);
  for (const n of SCORE_UNMOEGLICH) assert.ok(!werte(el.sammScore).includes(n), `Score ${n} gibt es nicht`);
  for (const n of FINISH_UNMOEGLICH) assert.ok(!werte(el.sammFinish).includes(n), `Finish ${n} gibt es nicht`);
  assert.equal(werte(el.sammScore)[0], 0);
  assert.equal(werte(el.sammFinish)[0], 2);
  const da = el.sammScore.kinder.filter((k) => k.className === 'samm da').map((k) => +k.textContent);
  gleich(da, [0, 60, 180]);
  assert.equal(el.sammScore.kinder.find((k) => k.textContent === '61').className, 'samm');
  assert.equal(el.sammScore.kinder.find((k) => k.textContent === '60').attr['aria-label'], '60 erreicht');
  assert.equal(el.sammLeer.hidden, true);
});

test('Sammlungen leer: Hinweis sichtbar; ohne Sammlungen (Freund) bleibt der Bereich weg', () => {
  const { el, abzeichenZeigen } = baue();
  abzeichenZeigen({ abzeichen: [], sammlungen: sammlungen([], []) });
  assert.equal(el.sammLeer.hidden, false);
  assert.equal(el.sammScoreZ.textContent, '0 / 172');
  abzeichenZeigen({ abzeichen: [] });
  assert.equal(el.abSamm.hidden, true);
});

test('Laden: immer das angemeldete Konto, Fehler zeigt Meldung, alter Abruf überschreibt nichts', async () => {
  const aufrufe = [];
  const { el, abzeichenLaden, setKonto } = baue({ abzeichen: async (k) => { aufrufe.push(k); return { abzeichen: [zahl('180er', 1, 1, 10)] }; } });
  await abzeichenLaden(); await fluss();
  setKonto('anna'); await abzeichenLaden(); await fluss();
  gleich(aufrufe, ['tom', 'anna']);
  assert.equal(el.abzListe.kinder.length, 1);
  const kaputt = baue({ abzeichen: async () => { throw Object.assign(new Error('x'), { code: 500 }); } });
  await kaputt.abzeichenLaden(); await fluss();
  assert.equal(kaputt.el.mAbz.textContent, 'Abzeichen konnten nicht geladen werden.');
  assert.equal(kaputt.el.abSamm.hidden, true);
  const zuViel = baue({ abzeichen: async () => { throw Object.assign(new Error('x'), { code: 429 }); } });
  await zuViel.abzeichenLaden(); await fluss();
  assert.equal(zuViel.el.mAbz.textContent, 'Zu viele Anfragen, bitte kurz warten.');
});

test('Freundesansicht: Dialog zeigt nur Abzeichen des Freundes, nie Sammlungen', async () => {
  const aufrufe = [];
  const { el, geoeffnet, freundAbzeichen } = baue({ abzeichen: async (k) => { aufrufe.push(k); return { konto: k, abzeichen: [zahl('180er', 1, 1, 10)] }; } });
  await freundAbzeichen({ name: 'anna', spitzname: 'Annie', anzeigename: 'Anna' }); await fluss();
  gleich(aufrufe, ['anna']);
  gleich(geoeffnet, ['dlgAbzeichen']);
  assert.equal(el.abName.textContent, 'Annie');
  assert.equal(el.abFListe.kinder.length, 1);
  assert.equal(el.sammScore.kinder.length, 0, 'Sammlungen des Freundes werden nie gezeigt');
  const nichts = baue({ abzeichen: async () => { throw Object.assign(new Error('nf'), { code: 404 }); } });
  await nichts.freundAbzeichen({ name: 'weg', anzeigename: 'Weg' }); await fluss();
  assert.equal(nichts.el.mAbF.textContent, 'Diese Abzeichen sind nicht sichtbar.');
});
