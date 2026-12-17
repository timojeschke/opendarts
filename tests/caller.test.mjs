// Community-Caller (assets/caller.js): Abbildung der Ansagetexte auf Stimm-Schlüssel und Einbindung in allen Spielseiten.
// Das Stimmpaket selbst liegt nicht im Repo; geprüft wird nur, was ohne Netz und Audio prüfbar ist.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, lies } from './hilfe.mjs';

const SEITEN = ['100darts', '121', '61', 'atc', 'baseball', 'bobs27', 'cricket', 'doppelrunde', 'halveit', 'killer', 'leiter170', 'random', 'shanghai', 't20', 'x01'];

// caller.js läuft ohne DOM; fetch und localStorage sind kleine Attrappen für genau die Grenzen, die beim Laden berührt werden
function ladeCaller({ gewaehlt = null, pakete = null, eigen = null, tts = false, stimmen, verbindung, sitzung = new Map() } = {}) {
  const fenster = {}, gespielt = [], audios = [], uhren = [], geladen = [];
  // gespielt zählt nur play(): Vorladen legt Audio-Objekte an, spielt aber nichts
  class Audio {
    constructor(url) { this.url = url; this.pausiert = false; geladen.push(url); audios.push(this) }
    play() { this.spielt = true; gespielt.push(this.url); return Promise.resolve() }
    pause() { this.pausiert = true }
    removeAttribute(name) { if (name === 'src') this.srcWeg = true }
    load() { this.neuGeladen = true }
  }
  // Uhr zum Vorspulen: der Watchdog läuft ohne echte Wartezeit
  // Die gestaffelte Hintergrund-Vorladung (Start und Takt aus CALLER.konstanten) läuft getrennt, damit sie die Watchdog-Zählungen nicht stört
  const hintergrund = [];
  const setTimeout = (f, ms) => { const K = fenster.CALLER.konstanten; if (ms === K.HINTERGRUND_START_MS || ms === K.HINTERGRUND_TAKT_MS) { hintergrund.push(f); return -1 } uhren.push({ f, ms, aktiv: true }); return uhren.length - 1 };
  const clearTimeout = (i) => { if (uhren[i]) uhren[i].aktiv = false };
  const abrufe = [];
  const fetchAttrappe = (url) => { if (/\.mp3$/.test(url)) { abrufe.push(url); return Promise.resolve({ arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }) } return Promise.resolve(pakete ? { ok: true, json: () => pakete } : { ok: false }) };
  const vorladeLauf = () => { if (hintergrund.length) hintergrund.shift()() }; // ein Schritt je Aufruf
  if (eigen) fenster.CALLER_EIGEN = eigen;
  const gesprochen = [];
  if (tts) { // Attrappe der Sprachsynthese des Browsers
    fenster.SpeechSynthesisUtterance = class { constructor(text) { this.text = text } };
    fenster.speechSynthesis = { getVoices: () => stimmen || [{ lang: 'en-US', name: 'US' }, { lang: 'en-GB', name: 'GB' }], speak: (u) => gesprochen.push(u), cancel() { gesprochen.push('cancel') } };
  }
  if (verbindung) fenster.navigator = { connection: verbindung };
  const kontext = {
    window: fenster, sessionStorage: { getItem: (k) => sitzung.get(k) ?? null, setItem: (k, v) => sitzung.set(k, v), removeItem: (k) => sitzung.delete(k) }, Audio, document: { createElement: () => ({}), head: { appendChild: (el) => queueMicrotask(() => el.onload && el.onload()) } }, Math, setTimeout, clearTimeout,
    localStorage: { getItem: () => gewaehlt, setItem() {} },
    fetch: fetchAttrappe,
  };
  vm.runInNewContext(readFileSync(join(REPO, 'assets', 'caller.js'), 'utf8'), kontext);
  const feuere = () => { const u = uhren.filter((x) => x.aktiv); u.forEach((x) => { x.aktiv = false }); u.forEach((x) => x.f()); return u.length };
  return { caller: fenster.CALLER, sitzung, abrufe, vorladeLauf, gespielt, gesprochen, audios, geladen, uhren, feuere };
}

const FAELLE = [
  ['No score!', ['noscore']],
  ['One hundred and eighty!', ['180']],
  ['60', ['60']],
  ['Tom, you require 40', ['you_require', '40']],
  ['Bust!', ['busted']],
  ['Game shot and the match!', ['matchshot']],
  ['Game shot! 61', ['gameshot']],
  ['Game on!', ['gameon']],
  ['Game shot, and the 3rd leg!', ['gameshot', 'leg_3']],
  ['Game shot, and the 1st leg!', ['gameshot', 'leg_1']],
  ['Game shot, and the 15th leg!', ['gameshot', 'leg_15']],
  ['Game shot, and the third leg', ['gameshot', 'leg_3']],
  ['Game shot, and the match', ['matchshot']],
  ['Game shot, and the 3rd leg to nobody', ['gameshot', 'leg_3']],
  ['Game shot, and the leg', ['gameshot']],
  ['Bull off', ['bulling_start']],
  ['Tom to throw first', ['first_to_throw']],
  ['Tom to throw', []],
  ['181', []],
];

test('caller.js: ohne gespeicherte Wahl spricht Brian samt „you require“', async () => {
  const { caller, gespielt } = ladeCaller({ pakete: [{ id: 'en-GB-Russ-Bray', varianten: { gameon: 1, 121: 1 } }, { id: 'en-GB-Brian-Male', varianten: { gameon: 1, you_require: 1, 121: 1 } }] });
  await caller.liste();
  caller.sage('Tom, you require 121', 1);
  assert.deepEqual(gespielt, ['assets/stimmen/en-GB-Brian-Male/you_require.mp3']);
});

test('caller.js: gespeicherte, inzwischen entfernte Server-Stimme fällt auf Brian zurück', async () => {
  const { caller, gespielt } = ladeCaller({ gewaehlt: 'en-GB-Russ-Bray', pakete: [{ id: 'en-GB-Brian-Male', varianten: { gameon: 1 } }] });
  await caller.liste();
  caller.sage('Game on!', 1);
  assert.deepEqual(gespielt, ['assets/stimmen/en-GB-Brian-Male/gameon.mp3']);
});

test('caller.js: gewählte eigene Stimme wird nicht durch Brian ersetzt', async () => {
  const { caller, gespielt } = ladeCaller({ gewaehlt: 'eigen-abc', pakete: [{ id: 'en-GB-Brian-Male', varianten: { gameon: 1 } }] });
  await caller.liste();
  caller.sage('Game on!', 1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(gespielt, []);
});

test('caller.js: bewusst AUS gewählt bleibt sage stumm', async () => {
  const { caller, gespielt } = ladeCaller({ gewaehlt: '', pakete: [{ id: 'en-GB-Russ-Bray', varianten: { gameon: 1 } }] });
  await caller.liste();
  caller.sage('Game on!', 1);
  assert.deepEqual(gespielt, []);
});

test('profil.html: bindet caller.js ein und baut die Stimmwahl in #stimmeWahl', () => {
  const html = lies('profil.html');
  assert.equal(html.split('<script src="assets/caller.js"></script>').length - 1, 1);
  assert.match(html, /id="stimmeWahl"/);
  assert.match(html, /CALLER\.einbauen\(document\.getElementById\('stimmeWahl'\)\)/);
});

test('caller.js: gewählte Stimme spielt „you require“ und dann die Zahl aus ihrem Ordner', async () => {
  const { caller, gespielt } = ladeCaller({ gewaehlt: 'de-DE-ash-MALE', pakete: [{ id: 'de-DE-ash-MALE', varianten: { you_require: 1 } }, { id: '../boese', varianten: {} }] });
  await caller.liste();
  caller.sage('Tom, you require 40', 1);
  await new Promise((fertig) => setTimeout(fertig, 0));
  assert.equal(gespielt[0], 'assets/stimmen/de-DE-ash-MALE/you_require.mp3');
  assert.equal(gespielt.length, 1, 'die Zahl folgt erst nach dem Ende der ersten Datei');
});

test('caller.js: fehlt dem Paket „you require“, bleibt die Ansage ganz still statt nur die Zahl zu sagen', async () => {
  const { caller, gespielt } = ladeCaller({ gewaehlt: 'en-GB-Russ-Bray', pakete: [{ id: 'en-GB-Russ-Bray', varianten: { gameon: 1 } }] });
  await caller.liste();
  caller.sage('Tom, you require 40', 1);
  caller.sage('Bust!', 1);
  caller.sage('60', 1);
  assert.deepEqual(gespielt, ['assets/stimmen/en-GB-Russ-Bray/60.mp3']);
});

const LEG = (n) => `assets/stimmen/de-DE-ash-MALE/${n}.mp3`;
async function sagt(varianten, text) {
  const { caller, gespielt } = ladeCaller({ gewaehlt: 'de-DE-ash-MALE', pakete: [{ id: 'de-DE-ash-MALE', varianten }] });
  await caller.liste();
  caller.sage(text, 1);
  await new Promise((fertig) => setTimeout(fertig, 0));
  return gespielt;
}

test('caller.js: Leg-Ansage bevorzugt die eine Datei gameshot_l3_n', async () => {
  assert.deepEqual(await sagt({ gameshot: 1, leg_3: 1, gameshot_l3_n: 1 }, 'Game shot, and the 3rd leg!'), [LEG('gameshot_l3_n')]);
});

test('caller.js: ohne gameshot_l3_n kommen „Game shot“ und „Third leg“ nacheinander', async () => {
  const { caller, gespielt } = ladeCaller({ gewaehlt: 'de-DE-ash-MALE', pakete: [{ id: 'de-DE-ash-MALE', varianten: { gameshot: 1, leg_3: 1 } }] });
  await caller.liste();
  caller.sage('Game shot, and the 3rd leg!', 1);
  assert.deepEqual(gespielt, [LEG('gameshot')], 'leg_3 folgt erst nach dem Ende der ersten Datei');
});

test('caller.js: fehlt leg_3, kommt nur „Game shot“ statt Stille', async () => {
  assert.deepEqual(await sagt({ gameshot: 1, leg_1: 1 }, 'Game shot, and the 3rd leg!'), [LEG('gameshot')]);
});

test('caller.js: Leg ohne Paketdatei (über 15) sagt nur „Game shot“', async () => {
  assert.deepEqual(await sagt({ gameshot: 1, gameshot_l3_n: 1 }, 'Game shot, and the 20th leg!'), [LEG('gameshot')]);
});

test('caller.js: Match-Ende bleibt matchshot, auch mit Leg-Dateien', async () => {
  assert.deepEqual(await sagt({ gameshot: 1, matchshot: 1, gameshot_l3_n: 1 }, 'Game shot and the match!'), [LEG('matchshot')]);
});

test('caller.js: Russ Bray ohne Leg-Dateien sagt „Game shot“ (Kopie von matchshot nicht nötig)', async () => {
  assert.deepEqual(await sagt({ gameshot: 1, matchshot: 1 }, 'Game shot, and the 2nd leg!'), [LEG('gameshot')]);
});

test('caller.js: Ausbullen spielt bulling_start, „to throw first“ nur wenn das Paket es hat', async () => {
  assert.deepEqual(await sagt({ bulling_start: 1 }, 'Bull off'), [LEG('bulling_start')]);
  assert.deepEqual(await sagt({ first_to_throw: 1 }, 'Tom to throw first'), [LEG('first_to_throw')]);
  assert.deepEqual(await sagt({ bulling_start: 1 }, 'Tom to throw first'), []);
});

const BRIAN = { id: 'en-GB-Brian-Male', varianten: { gameon: 1, you_require: 1 } };
const NULL_CLIP = 'assets/stimmen/en-GB-Brian-Male/0.mp3';

test('caller.js: „No score“ nimmt zuerst einen Paket-Clip noscore, nie „0“ („Zero“)', async () => {
  const { caller, gespielt, gesprochen } = ladeCaller({ tts: true, pakete: [{ ...BRIAN, varianten: { ...BRIAN.varianten, noscore: 1 } }] });
  await caller.liste();
  caller.sage('No score!', 1);
  assert.deepEqual(gespielt, ['assets/stimmen/en-GB-Brian-Male/noscore.mp3']);
  assert.deepEqual(gesprochen, []);
});

test('caller.js: ohne noscore-Clip spricht die Sprachsynthese „No score“ auf Englisch, nicht „Zero“', async () => {
  const { caller, gespielt, gesprochen } = ladeCaller({ tts: true, pakete: [BRIAN] });
  await caller.liste();
  caller.sage('No score!', 0.5);
  assert.deepEqual(gespielt, [], 'der Clip „0“ sagt „Zero“ und bleibt aus');
  assert.equal(gesprochen.length, 1);
  assert.equal(gesprochen[0].text, 'No score');
  assert.equal(gesprochen[0].lang, 'en-GB');
  assert.equal(gesprochen[0].volume, 0.5);
  assert.equal(gesprochen[0].voice.name, 'GB');
});

test('caller.js: „No score“ per Sprachsynthese reiht sich ein und gibt am Ende die Schlange frei', async () => {
  const { caller, gespielt, gesprochen } = ladeCaller({ tts: true, pakete: [{ ...BRIAN, varianten: { ...BRIAN.varianten, 60: 1 } }] });
  await caller.liste();
  caller.sage('No score!', 1);
  caller.sage('60', 1);
  assert.deepEqual(gespielt, [], '„60“ wartet auf das Ende von „No score“');
  gesprochen[0].onend();
  assert.deepEqual(gespielt, ['assets/stimmen/en-GB-Brian-Male/60.mp3']);
});

test('caller.js: Leg-Ende bricht eine laufende Sprachsynthese ab', async () => {
  const { caller, gesprochen } = ladeCaller({ tts: true, pakete: [{ ...BRIAN, varianten: { ...BRIAN.varianten, gameshot: 1 } }] });
  await caller.liste();
  caller.sage('No score!', 1);
  caller.sage('Game shot!', 1);
  assert.ok(gesprochen.includes('cancel'));
});

test('caller.js: ohne Sprachsynthese und ohne Clip bleibt „0“ der letzte Rückfall', async () => {
  const { caller, gespielt } = ladeCaller({ pakete: [BRIAN] });
  await caller.liste();
  caller.sage('No score!', 1);
  assert.deepEqual(gespielt, [NULL_CLIP]);
});

test('caller.js: deutsche Stimme sagt bei „No score“ ihre „0“ („Null“), nie englische Sprachsynthese', async () => {
  const { caller, gespielt, gesprochen } = ladeCaller({ tts: true, gewaehlt: 'de-DE-Daniel-Male', pakete: [{ id: 'de-DE-Daniel-Male', varianten: {} }] });
  await caller.liste();
  caller.sage('No score!', 1);
  assert.deepEqual(gespielt, ['assets/stimmen/de-DE-Daniel-Male/0.mp3']);
  assert.deepEqual(gesprochen, []);
});

// Audio-Attrappe mit Ende: onended der laufenden Datei auslösen
const beende = (audios, i) => audios[i].onended();
const laeuftNoch = (audios, name) => audios.findIndex((a) => a.spielt && a.url.endsWith('/' + name + '.mp3'));
const SCHNELL = { id: 'en-GB-Brian-Male', varianten: { gameon: 1, you_require: 1, busted: 1, gameshot: 1, matchshot: 1 } };

test('caller.js: Schlange verwirft nie halbe Ansagen: „you require“ läuft, die Zahl bleibt', async () => {
  const { caller, gespielt, audios } = ladeCaller({ pakete: [SCHNELL] });
  await caller.liste();
  caller.sage('Tom, you require 40', 1);
  caller.sage('60', 1); caller.sage('45', 1); caller.sage('26', 1); caller.sage('Bust!', 1); // schnelle Folge wie Bot-Tempo SCHNELL
  beende(audios, laeuftNoch(audios, 'you_require'));
  assert.equal(gespielt[1], 'assets/stimmen/en-GB-Brian-Male/40.mp3', 'die Zahl der laufenden Gruppe fällt nicht weg');
});

test('caller.js: Schlange behält die neueste Ansage und lässt ältere wartende ganz weg', async () => {
  const { caller, gespielt, audios } = ladeCaller({ pakete: [SCHNELL] });
  await caller.liste();
  caller.sage('100', 1);                // läuft
  caller.sage('Tom, you require 40', 1); // wartet (zwei Teile)
  caller.sage('60', 1); caller.sage('45', 1); // ältere wartende fallen als Ganzes weg
  for (let n = 0; n < 4; n++) { const i = audios.findIndex((a) => a.spielt && !a.fertig); if (i < 0) break; audios[i].fertig = true; beende(audios, i) }
  const U = 'assets/stimmen/en-GB-Brian-Male/';
  assert.deepEqual(gespielt, [U + '100.mp3', U + '60.mp3', U + '45.mp3'], 'neueste bleibt, you require samt Zahl fiel ganz weg');
  assert.ok(!gespielt.includes(U + 'you_require.mp3') || gespielt.includes(U + '40.mp3'), 'you require nie ohne Zahl');
});

test('caller.js: Leg-/Match-Ende bricht weiter alles ab, auch eine laufende Gruppe', async () => {
  const { caller, gespielt, audios } = ladeCaller({ pakete: [SCHNELL] });
  await caller.liste();
  caller.sage('Tom, you require 40', 1);
  caller.sage('60', 1);
  caller.sage('Game shot and the match!', 1);
  assert.equal(gespielt.at(-1), 'assets/stimmen/en-GB-Brian-Male/matchshot.mp3');
  const i = audios.findIndex((a) => a.url.endsWith('/you_require.mp3'));
  assert.ok(audios[i].pausiert, 'laufender Clip gestoppt');
  assert.equal(gespielt.length, 2, 'Schlange leer, nur matchshot kam dazu');
});

test('caller.js: der nächste Clip wird beim Start des aktuellen geladen, zwischen „you require“ und Zahl keine Ladepause', async () => {
  const { caller, gespielt, audios } = ladeCaller({ pakete: [SCHNELL] });
  await caller.liste();
  caller.sage('Tom, you require 40', 1);
  assert.deepEqual(gespielt, ['assets/stimmen/en-GB-Brian-Male/you_require.mp3']);
  const zahl = audios.find((a) => a.url.endsWith('/40.mp3'));
  assert.ok(zahl && !zahl.spielt, 'Zahl ist schon geladen (Audio-Objekt, preload auto), spielt aber noch nicht');
  const anzahl = audios.length;
  beende(audios, audios.indexOf(audios.find((a) => a.url.endsWith('/you_require.mp3'))));
  assert.equal(gespielt[1], 'assets/stimmen/en-GB-Brian-Male/40.mp3');
  assert.equal(audios.length, anzahl, 'beim Abspielen wird kein neues Audio-Objekt mehr angelegt');
  assert.ok(zahl.spielt, 'vorgeladenes Objekt spielt');
});

test('caller.js: Hintergrund-Vorladung holt Ansagen und Zahlen 0–180 gestaffelt, erst nach Start', async () => {
  const { caller, abrufe, vorladeLauf } = ladeCaller({ pakete: [SCHNELL] });
  await caller.liste();
  assert.deepEqual(abrufe, [], 'beim Spielstart noch nichts');
  vorladeLauf(); await new Promise((r) => setImmediate(r));
  const U = 'assets/stimmen/en-GB-Brian-Male/';
  assert.equal(abrufe.length, 1, 'ein Abruf je Takt');
  for (let i = 0; i < 400; i++) { vorladeLauf(); await new Promise((r) => setImmediate(r)) }
  assert.ok(abrufe.includes(U + 'you_require.mp3') && abrufe.includes(U + 'gameon.mp3'));
  for (const z of [0, 60, 180]) assert.ok(abrufe.includes(U + z + '.mp3'), 'Zahl ' + z);
  assert.equal(abrufe.length, 5 + 181);
});

test('caller.js: Wahl einer anderen Stimme bricht die alte Hintergrund-Vorladung ab', async () => {
  const { caller, abrufe, vorladeLauf } = ladeCaller({ pakete: [SCHNELL, { id: 'en-GB-Zwei', varianten: { gameon: 1 } }] });
  await caller.liste();
  vorladeLauf(); await new Promise((r) => setImmediate(r));
  assert.equal(abrufe.length, 1);
  caller.waehle('en-GB-Zwei');
  for (let i = 0; i < 5; i++) { vorladeLauf(); await new Promise((r) => setImmediate(r)) }
  assert.ok(abrufe.slice(1).every((u) => u.includes('en-GB-Zwei')), 'nur noch die neue Stimme: ' + abrufe.join());
});

test('caller.js: legText liefert den Text für sage()', () => {
  const { schluessel, legText } = ladeCaller().caller;
  const erwartet = { 1: '1st', 2: '2nd', 3: '3rd', 4: '4th', 11: '11th', 12: '12th', 13: '13th', 21: '21st', 22: '22nd', 101: '101st', 111: '111th' };
  for (const [n, ord] of Object.entries(erwartet)) assert.equal(legText(+n, false), `Game shot, and the ${ord} leg!`);
  assert.equal(legText(3, true), 'Game shot and the match!');
  assert.equal(legText(undefined, true), 'Game shot and the match!');
  assert.equal(legText(0, false), 'Game shot!', 'ungültiges Leg: nur „Game shot“');
  assert.equal(legText(undefined, false), 'Game shot!');
  for (let n = 1; n <= 15; n++) assert.deepEqual([...schluessel(legText(n, false))], ['gameshot', `leg_${n}`]);
  assert.deepEqual([...schluessel(legText(3, true))], ['matchshot']);
});

test('caller.js: Paket-IDs mit Pfadzeichen aus pakete.json werden verworfen', async () => {
  const { caller } = ladeCaller({ pakete: [{ id: '../boese', varianten: {} }, { id: 'en-GB-ash-MALE', varianten: {} }] });
  assert.deepEqual((await caller.liste()).map((p) => p.id), ['en-GB-ash-MALE']);
});

for (const [text, erwartet] of FAELLE) {
  test(`caller.js: „${text}“ → [${erwartet.join(', ')}]`, () => {
    assert.deepEqual([...ladeCaller().caller.schluessel(text)], erwartet);
  });
}

for (const name of SEITEN) {
  test(`${name}.html: bindet assets/caller.js ein, baut die Stimmwahl ein und hat genau ein sage()`, () => {
    const html = lies(`${name}.html`);
    assert.equal(html.split('<script src="assets/caller.js"></script>').length - 1, 1, 'Skript-Einbindung');
    assert.ok(html.includes('CALLER.einbauen()'), 'CALLER.einbauen fehlt');
    assert.equal(html.split('function sage(').length - 1, 1, 'function sage(');
    assert.ok(html.includes('CALLER.sage('), 'sage leitet nicht an CALLER.sage weiter');
    assert.ok(!html.includes('Caller abgeschaltet'), 'alter Abschalt-Vermerk');
    assert.ok(!/CALLER_PFAD|callerDateien|callerSchlange|paketDa\b|OHNE_SCORE|OHNE_REQ|sageBrowser/.test(html), 'toter Alt-Caller-Code');
  });
}

for (const name of ['x01', '61', '121', 'random', 'leiter170']) {
  test(`${name}.html: „Game shot“ kommt beim Check vor der Bestätigung, Bust spielt einen Ton`, () => {
    const html = lies(`${name}.html`);
    assert.match(html, /gameShot\(.*?\); return frageStellen\('check'\)/, 'Game shot vor frageStellen(check)');
    assert.match(html, /bustTon\(\); (sage|sageEreignis)\('?(bust'?,0,')?Bust!'\)/, 'Bust-Ton vor der Bust-Ansage');
    assert.match(html, /(!gameShotGesagt|!\(ok&&gameShotGesagt\))\)? sage\(/, 'Auswertung wiederholt Game shot nicht');
  });
}

test('x01.html: Game shot nennt das Leg im Set wie im Fernsehen, im letzten Leg das Match', () => {
  const html = lies('x01.html');
  assert.match(html, /function legAnsage\(match\)\{ return window\.CALLER&&CALLER\.legText\?CALLER\.legText\(legImSet\(\),match\)/);
  assert.match(html, /darts=s\.aufnahme\.length, ansage=legAnsage\(letztesLeg\(p\)\);/, 'Leg-Nummer vor dem Zählen festhalten');
});

const RUSS = 'assets/stimmen/en-GB-Russ-Bray/';
const RUSS_PAKET = { id: 'en-GB-Russ-Bray', varianten: { gameshot: 1, matchshot: 1, gameshot_l2_n: 1, 60: 1, you_require: 1, gameon: 1 } };
const spielend = (audios, url) => audios.find((a) => a.spielt && a.url === RUSS + url);
const ruhe = () => new Promise((fertig) => setTimeout(fertig, 0));

test('caller.js: Game shot schneidet laufende Ansage und Schlange ab und spielt sofort', async () => {
  const { caller, gespielt, audios } = ladeCaller({ gewaehlt: RUSS_PAKET.id, pakete: [RUSS_PAKET] });
  await caller.liste();
  caller.sage('60', 1); caller.sage('Tom, you require 40', 1); caller.sage('Game on!', 1);
  assert.deepEqual(gespielt, [RUSS + '60.mp3']);
  caller.sage('Game shot! 40', 1);
  assert.deepEqual(gespielt, [RUSS + '60.mp3', RUSS + 'gameshot.mp3']);
  assert.ok(spielend(audios, '60.mp3').pausiert, 'laufende Ansage gestoppt');
  spielend(audios, 'gameshot.mp3').onended();
  await ruhe();
  assert.deepEqual(gespielt, [RUSS + '60.mp3', RUSS + 'gameshot.mp3'], 'verworfene Ansagen kommen nicht nachträglich');
});

test('caller.js: Match-Ende hat Vorrang und verspätetes Ende der abgebrochenen Ansage überspringt nichts', async () => {
  const { caller, gespielt, audios } = ladeCaller({ gewaehlt: RUSS_PAKET.id, pakete: [RUSS_PAKET] });
  await caller.liste();
  caller.sage('60', 1);
  caller.sage('Game shot and the match!', 1);
  caller.sage('Game on!', 1);
  spielend(audios, '60.mp3').onended?.(); // abgebrochen: ohne Wirkung
  assert.deepEqual(gespielt, [RUSS + '60.mp3', RUSS + 'matchshot.mp3'], 'Game on wartet auf das Ende von matchshot');
});

test('caller.js: Überlauf der Schlange verwirft keine Leg-Ende-Ansage', async () => {
  const { caller, gespielt, audios } = ladeCaller({ gewaehlt: RUSS_PAKET.id, pakete: [RUSS_PAKET] });
  await caller.liste();
  caller.sage('Game shot, and the 2nd leg!', 1);
  for (let i = 0; i < 5; i++) caller.sage('Game on!', 1); // beim vierten Eintrag wird geleert
  assert.deepEqual(gespielt, [RUSS + 'gameshot_l2_n.mp3']);
  spielend(audios, 'gameshot_l2_n.mp3').onended();
  assert.equal(gespielt.length, 2);
});

test('caller.js: Watchdog geht weiter, wenn weder onended noch onerror feuern', async () => {
  const { caller, gespielt, feuere } = ladeCaller({ gewaehlt: RUSS_PAKET.id, pakete: [RUSS_PAKET] });
  await caller.liste();
  caller.sage('60', 1); caller.sage('Game on!', 1);
  assert.deepEqual(gespielt, [RUSS + '60.mp3']);
  assert.equal(feuere(), 1, 'ein Watchdog je laufende Ansage');
  assert.deepEqual(gespielt, [RUSS + '60.mp3', RUSS + 'gameon.mp3']);
});

test('caller.js: Watchdog nutzt die bekannte Dauer, sonst etwa 6 s', async () => {
  const { caller, audios, uhren } = ladeCaller({ gewaehlt: RUSS_PAKET.id, pakete: [RUSS_PAKET] });
  await caller.liste();
  caller.sage('60', 1);
  assert.equal(uhren.at(-1).ms, 6000);
  const a = spielend(audios, '60.mp3'); a.duration = 2; a.onloadedmetadata();
  assert.equal(uhren.at(-1).ms, 3000);
  assert.equal(uhren.filter((u) => u.aktiv).length, 1, 'nur ein Watchdog bleibt scharf');
});

test('caller.js: normales Ende stoppt den Watchdog', async () => {
  const { caller, audios, uhren } = ladeCaller({ gewaehlt: RUSS_PAKET.id, pakete: [RUSS_PAKET] });
  await caller.liste();
  caller.sage('60', 1);
  spielend(audios, '60.mp3').onended();
  assert.equal(uhren.filter((u) => u.aktiv).length, 0);
});

test('caller.js: Vorrang stoppt auch eine eigene Stimme, ein hängender Watchdog der alten Ansage bleibt wirkungslos', async () => {
  let stopps = 0; const eigenGespielt = [];
  const ansagen = { 60: [0], gameshot: [0], gameon: [0] };
  const eigen = { alle: async () => [{ id: 'eigen-abc', name: 'x', pflicht: true, bytes: 1, ansagen }], stoppe: () => { stopps++ }, spiele: (id, key) => { eigenGespielt.push(key); return new Promise(() => {}) } };
  const { caller, feuere } = ladeCaller({ gewaehlt: 'eigen-abc', eigen });
  await ruhe(); await ruhe();
  caller.sage('60', 1); caller.sage('Game on!', 1);
  await ruhe();
  caller.sage('Game shot! 40', 1);
  assert.equal(stopps, 1);
  assert.deepEqual(eigenGespielt, ['60', 'gameshot']);
  feuere(); // Watchdog der laufenden eigenen Ansage: danach ist die Schlange leer, „Game on“ kam nie
  assert.deepEqual(eigenGespielt, ['60', 'gameshot']);
});

test('caller.js: ohne matchshot spielt das Match-Ende die gameshot-Datei', async () => {
  assert.deepEqual(await sagt({ gameshot: 1 }, 'Game shot and the match!'), [LEG('gameshot')]);
  assert.deepEqual(await sagt({ gameshot: 1 }, 'Game shot! Tom wins!'), [LEG('gameshot')]);
  assert.deepEqual(await sagt({ gameshot: 1, matchshot: 1 }, 'Game shot! Tom wins!'), [LEG('matchshot')]);
});

test('caller.js: „wins“ löst matchshot nur im Match-Text aus', () => {
  const { schluessel } = ladeCaller().caller;
  assert.deepEqual([...schluessel('Tom wins!')], []);
  assert.deepEqual([...schluessel('Bust! Anna wins')], ['busted']);
  assert.deepEqual([...schluessel('Game shot! Tom wins!')], ['matchshot']);
  assert.deepEqual([...schluessel('Game shot! 61')], ['gameshot']);
});

test('caller.js: lädt matchshot, gameshot und gameshot_l<n>_n vor, nur was die Stimme hat', async () => {
  const { caller, audios, geladen, gespielt } = ladeCaller({ gewaehlt: 'en-GB-Russ-Bray', pakete: [{ id: 'en-GB-Russ-Bray', varianten: { matchshot: 2, gameshot: 1, gameshot_l1_n: 1, gameshot_l3_n: 1, 60: 1, gameon: 1 } }] });
  await caller.liste();
  await ruhe();
  assert.deepEqual([...geladen].sort(), [RUSS + 'gameshot.mp3', RUSS + 'gameshot_l1_n.mp3', RUSS + 'gameshot_l3_n.mp3', RUSS + 'matchshot.mp3'].sort());
  assert.ok(audios.every((a) => a.preload === 'auto'));
  assert.deepEqual(gespielt, [], 'Vorladen spielt nichts');
});

test('caller.js: ohne Paket oder bei AUS wird nichts vorgeladen', async () => {
  const { caller, geladen } = ladeCaller({ gewaehlt: '', pakete: [RUSS_PAKET] });
  await caller.liste(); await ruhe();
  assert.deepEqual(geladen, []);
});

for (const name of ['x01', '61', '121', 'random', 'leiter170']) {
  test(`${name}.html: Rückgängig setzt den Merker gameShotGesagt zurück`, () => {
    const html = lies(`${name}.html`);
    const z = html.slice(html.indexOf('function zurueck()'));
    assert.match(z.slice(0, z.indexOf('\n') + 1), /gameShotGesagt=false/);
  });
}

// Nachbesserungen aus dem Review
test('caller.js: ohne onstart der Sprachsynthese (iOS ohne Nutzergeste) geht es nach TTS_START_MS weiter, mit Clip „0“', async () => {
  const { caller, gespielt, gesprochen, uhren, feuere } = ladeCaller({ tts: true, pakete: [{ ...BRIAN, varianten: { ...BRIAN.varianten, 60: 1 } }] });
  await caller.liste();
  const K = caller.konstanten;
  caller.sage('No score!', 1); caller.sage('60', 1);
  assert.equal(uhren.at(-1).ms, K.TTS_START_MS, 'Start-Watchdog statt 6 s');
  assert.deepEqual(gespielt, []);
  feuere();
  assert.ok(gesprochen.includes('cancel'), 'speak() wird abgebrochen');
  assert.deepEqual(gespielt, [NULL_CLIP], 'Rückfall auf „0“, „60“ wartet dahinter');
});

test('caller.js: kommt onstart, gilt die lange Frist ANSAGE_MAX_MS und der Start-Watchdog ist weg', async () => {
  const { caller, gesprochen, uhren, gespielt } = ladeCaller({ tts: true, pakete: [BRIAN] });
  await caller.liste();
  caller.sage('No score!', 1);
  gesprochen[0].onstart();
  assert.equal(uhren.at(-1).ms, caller.konstanten.ANSAGE_MAX_MS);
  assert.equal(uhren.filter((u) => u.aktiv).length, 1);
  assert.deepEqual(gespielt, []);
});

test('caller.js: keine englische Stimme im Browser → Clip „0“ statt Sprachsynthese', async () => {
  const { caller, gespielt, gesprochen } = ladeCaller({ tts: true, stimmen: [{ lang: 'de-DE', name: 'DE' }], pakete: [BRIAN] });
  await caller.liste();
  caller.sage('No score!', 1);
  assert.deepEqual(gespielt, [NULL_CLIP]);
  assert.deepEqual(gesprochen, []);
});

test('caller.js: keine Stimmen geladen (leere Liste) → Clip „0“', async () => {
  const { caller, gespielt } = ladeCaller({ tts: true, stimmen: [], pakete: [BRIAN] });
  await caller.liste();
  caller.sage('No score!', 1);
  assert.deepEqual(gespielt, [NULL_CLIP]);
});

for (const [name, verbindung] of [['Datensparmodus', { saveData: true }], ['Mobilfunk', { type: 'cellular' }], ['slow-2g', { effectiveType: 'slow-2g' }], ['2g', { effectiveType: '2g' }], ['3g', { effectiveType: '3g' }]]) {
  test(`caller.js: kein Hintergrund-Vorladen bei ${name}`, async () => {
    const { caller, abrufe, vorladeLauf, sitzung } = ladeCaller({ pakete: [SCHNELL], verbindung });
    await caller.liste();
    for (let i = 0; i < 5; i++) { vorladeLauf(); await new Promise((r) => setImmediate(r)) }
    assert.deepEqual(abrufe, []);
    assert.equal(sitzung.size, 0, 'und keine Marke in der Sitzung');
  });
}

test('caller.js: gutes Netz (4g, WLAN) lädt im Hintergrund vor', async () => {
  const { caller, abrufe, vorladeLauf } = ladeCaller({ pakete: [SCHNELL], verbindung: { effectiveType: '4g', type: 'wifi', saveData: false } });
  await caller.liste();
  vorladeLauf(); await new Promise((r) => setImmediate(r));
  assert.equal(abrufe.length, 1);
});

test('caller.js: Hintergrund-Vorladen läuft je Stimme nur einmal pro Sitzung', async () => {
  const sitzung = new Map();
  const erste = ladeCaller({ pakete: [SCHNELL], sitzung });
  await erste.caller.liste();
  erste.vorladeLauf(); await new Promise((r) => setImmediate(r));
  assert.equal(erste.abrufe.length, 1);
  assert.ok([...sitzung.keys()].some((k) => k.includes('en-GB-Brian-Male')), 'Schlüssel trägt den Stimmnamen');
  const zweite = ladeCaller({ pakete: [SCHNELL], sitzung }); // nächste Seite derselben Sitzung
  await zweite.caller.liste();
  zweite.vorladeLauf(); await new Promise((r) => setImmediate(r));
  assert.deepEqual(zweite.abrufe, []);
});

test('caller.js: abgebrochener Lauf (andere Stimme gewählt) markiert die alte Stimme nicht als geladen', async () => {
  const { caller, vorladeLauf, sitzung } = ladeCaller({ pakete: [SCHNELL, { id: 'en-GB-Zwei', varianten: { gameon: 1 } }] });
  await caller.liste();
  vorladeLauf(); await new Promise((r) => setImmediate(r));
  caller.waehle('en-GB-Zwei');
  vorladeLauf(); await new Promise((r) => setImmediate(r)); // alter Lauf merkt den Abbruch
  assert.ok(![...sitzung.keys()].some((k) => k.includes('Brian')));
});

test('caller.js: vorgeladener Clip mit bekannten Metadaten setzt die Frist sofort auf Dauer + Puffer', async () => {
  const { caller, audios, uhren, gespielt } = ladeCaller({ pakete: [SCHNELL] });
  await caller.liste();
  caller.sage('Tom, you require 40', 1);
  const zahl = audios.find((a) => a.url.endsWith('/40.mp3'));
  zahl.readyState = 1; zahl.duration = 2;
  beende(audios, audios.findIndex((a) => a.url.endsWith('/you_require.mp3')));
  assert.ok(zahl.spielt);
  assert.equal(uhren.filter((u) => u.aktiv).at(-1).ms, 2 * 1000 + caller.konstanten.ANSAGE_PUFFER_MS);
  assert.equal(gespielt.length, 2);
});

test('caller.js: ohne Metadaten bleibt es bei ANSAGE_MAX_MS', async () => {
  const { caller, audios, uhren } = ladeCaller({ pakete: [SCHNELL] });
  await caller.liste();
  caller.sage('Tom, you require 40', 1);
  beende(audios, audios.findIndex((a) => a.url.endsWith('/you_require.mp3')));
  assert.equal(uhren.filter((u) => u.aktiv).at(-1).ms, caller.konstanten.ANSAGE_MAX_MS);
});

test('caller.js: verworfene vorgeladene Einträge (kuerzen) verlieren src und laden nicht weiter', async () => {
  const { caller, audios } = ladeCaller({ pakete: [SCHNELL] });
  await caller.liste();
  caller.sage('100', 1);
  caller.sage('Tom, you require 40', 1); // wartet, you_require vorgeladen
  const warte = audios.find((a) => a.url.endsWith('/you_require.mp3'));
  assert.ok(warte);
  caller.sage('60', 1); caller.sage('45', 1); // kürzt: you require fällt als Ganzes weg
  assert.ok(warte.srcWeg, 'src entfernt');
  assert.ok(warte.neuGeladen, 'load() aufgerufen');
});

test('caller.js: Abbrechen durch Leg-Ende entfernt src der wartenden vorgeladenen Clips', async () => {
  const { caller, audios } = ladeCaller({ pakete: [SCHNELL] });
  await caller.liste();
  caller.sage('100', 1);
  caller.sage('Tom, you require 40', 1);
  const warte = audios.find((a) => a.url.endsWith('/you_require.mp3'));
  caller.sage('Game shot and the match!', 1);
  assert.ok(warte.srcWeg, 'src entfernt');
  assert.ok(warte.neuGeladen);
});
