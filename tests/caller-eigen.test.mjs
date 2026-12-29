// Own callers (assets/caller-zip.js, caller-eigen.js): ZIP reader, allowlist, file header, limits, malicious ZIPs and inclusion in caller.js.
// Browser parts (IndexedDB, Web Audio, UI) are tested by tests/e2e_caller.py in the real browser; here everything runs that can be tested without a browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { deflateRawSync } from 'node:zlib';
import { join } from 'node:path';
import { REPO } from './hilfe.mjs';

const MB = 1024 * 1024;
const quelle = (n) => readFileSync(join(REPO, 'assets', n), 'utf8');

// The modules run in the same realm as the test (new Function) so that deepEqual can compare arrays and objects
function ladeModule(ueberschreibe = {}) {
  const fenster = {}, namen = Object.keys(ueberschreibe);
  for (const n of ['caller-zip.js', 'caller-eigen.js']) new Function('window', ...namen, quelle(n))(fenster, ...namen.map((k) => ueberschreibe[k]));
  return { ZIP: fenster.CALLER_ZIP, EIGEN: fenster.CALLER_EIGEN };
}
const { ZIP, EIGEN } = ladeModule();

// ---- Test material: own, generated tones and ZIP files ----
function wav(sekunden, rate = 8000) {
  const n = Math.round(sekunden * rate), b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(8000 * Math.sin(i / 8)), 44 + i * 2);
  return b;
}
// Dummy for decodeAudioData: reads the duration from the WAV header, anything else "cannot be decoded"
const dekodiere = async (b) => {
  if (b[0] !== 0x52) throw new Error('nicht dekodierbar');
  return (b.length - 44) / (Buffer.from(b).readUInt32LE(24) * 2);
};
const crc = (b) => ZIP.crc32(b);
function zip(eintraege, { endeAnzahl, endeFlags } = {}) {
  const teile = [], zentral = []; let off = 0;
  for (const e of eintraege) {
    const name = Buffer.from(e.name), daten = Buffer.from(e.daten ?? ''), methode = e.methode ?? 8;
    const komp = methode === 8 ? deflateRawSync(daten) : daten;
    const lokal = Buffer.alloc(30); lokal.writeUInt32LE(0x04034b50, 0); lokal.writeUInt16LE(20, 4); lokal.writeUInt16LE(methode, 8); lokal.writeUInt32LE(komp.length, 18); lokal.writeUInt32LE(daten.length, 22); lokal.writeUInt16LE(name.length, 26);
    const z = Buffer.alloc(46); z.writeUInt32LE(0x02014b50, 0); z.writeUInt16LE(20, 4); z.writeUInt16LE(20, 6); z.writeUInt16LE(e.flags ?? 0, 8); z.writeUInt16LE(methode, 10);
    z.writeUInt32LE(e.crc ?? crc(daten), 16); z.writeUInt32LE(komp.length, 20); z.writeUInt32LE(e.groesse ?? daten.length, 24); z.writeUInt16LE(name.length, 28); z.writeUInt32LE(off, 42);
    teile.push(lokal, name, komp); zentral.push(z, name); off += 30 + name.length + komp.length;
  }
  const zb = Buffer.concat(zentral), ende = Buffer.alloc(22);
  ende.writeUInt32LE(0x06054b50, 0); ende.writeUInt16LE(endeAnzahl ?? eintraege.length, 8); ende.writeUInt16LE(endeAnzahl ?? eintraege.length, 10); ende.writeUInt32LE(zb.length, 12); ende.writeUInt32LE(off, 16);
  void endeFlags;
  return new Uint8Array(Buffer.concat([...teile, zb, ende]));
}
const eintrag = (name, daten) => ({ name, groesse: daten.length, lesen: async () => new Uint8Array(daten) });
const grund = (erg, name) => erg.abgelehnt.find((a) => a.name === name)?.grund;

// ---- Allowlist ----
test('Allowlist: 186 Pflichtnamen und 32 optionale', () => {
  assert.equal(EIGEN.PFLICHT.length, 186);
  assert.equal(EIGEN.OPTIONAL.length, 32);
  assert.equal(new Set([...EIGEN.PFLICHT, ...EIGEN.OPTIONAL]).size, 218);
});

test('zuordnen: gültige Namen, Varianten, Groß-/Kleinschreibung und Pfade nur über den Basisnamen', () => {
  const z = (n) => EIGEN.zuordnen(n);
  assert.deepEqual(z('180.mp3'), { key: '180', idx: 0 });
  assert.deepEqual(z('GameOn.WAV'.toLowerCase()), { key: 'gameon', idx: 0 });
  assert.deepEqual(z('GAMEON+2.OGG'), { key: 'gameon', idx: 2 });
  assert.deepEqual(z('caller/stimme/you_require+1.mp3'), { key: 'you_require', idx: 1 });
  assert.deepEqual(z('C:\\x\\leg_15.wav'), { key: 'leg_15', idx: 0 });
  assert.deepEqual(z('gameshot_l3_n.mp3'), { key: 'gameshot_l3_n', idx: 0 });
  assert.deepEqual(z('../../../etc/60.mp3'), { key: '60', idx: 0 }, 'Traversal-Name wird nur über den Basisnamen zugeordnet');
  assert.deepEqual(z('..\\..\\evil\\60.mp3'), { key: '60', idx: 0 });
});

test('zuordnen: alles außerhalb der Allowlist wird abgelehnt, Systemmüll still übergangen', () => {
  const z = (n) => EIGEN.zuordnen(n);
  for (const n of ['181.mp3', '-1.mp3', '060.mp3', '1e2.mp3', 'leg_16.mp3', 'leg_0.mp3', 'gameshot_l16_n.mp3', 'matchon.mp3', 'set_1.mp3', 'bulling_end.mp3', 'gameon+3.mp3', 'gameon+.mp3', 'x.mp3', 'gameon.mp3.exe']) assert.ok(z(n).grund, n);
  assert.equal(z('gameon.exe').grund.code, 'endung');
  assert.equal(z('gameon.svg').grund.code, 'endung');
  assert.equal(z('gameon.m4a').grund.code, 'endung');
  assert.equal(z('gameon').grund.code, 'endung');
  assert.equal(z('60.mp3\u0000.exe').grund.code, 'endung');
  for (const n of ['__MACOSX/60.mp3', 'a/__MACOSX/._60.mp3', '.DS_Store', '._60.mp3', 'Thumbs.db', 'x/desktop.ini', 'ordner/']) assert.ok(z(n).ignoriert, n);
});

// ---- Dateikopf ----
test('kopf: MP3 (ID3, Frame-Sync), WAV, OGG; sonst nichts', () => {
  const fuell = (...b) => new Uint8Array([...b, ...new Uint8Array(20)]);
  assert.equal(EIGEN.kopf(fuell(0x49, 0x44, 0x33, 4)), 'mp3');
  assert.equal(EIGEN.kopf(fuell(0xff, 0xfb, 0x90)), 'mp3');
  assert.equal(EIGEN.kopf(fuell(0xff, 0xf3, 0x90)), 'mp3');
  assert.equal(EIGEN.kopf(new Uint8Array(wav(0.1))), 'wav');
  assert.equal(EIGEN.kopf(fuell(0x4f, 0x67, 0x67, 0x53)), 'ogg');
  assert.equal(EIGEN.kopf(fuell(0xff, 0xe1)), null, 'Frame-Sync ohne gültige Version/Layer');
  assert.equal(EIGEN.kopf(fuell(0xff, 0x00)), null);
  assert.equal(EIGEN.kopf(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
  assert.equal(EIGEN.kopf(new TextEncoder().encode('<html><script>alert(1)</script></html>')), null);
  assert.equal(EIGEN.kopf(new TextEncoder().encode('RIFF....AVI LIST')), null, 'RIFF ohne WAVE');
  assert.equal(EIGEN.kopf(new Uint8Array(3)), null);
});

test('name: auf 40 Zeichen gekürzt, Steuerzeichen und Umlenkzeichen raus, ZIP-Endung ab, nie leer', () => {
  assert.equal(EIGEN.name('x'.repeat(100)).length, 40);
  assert.equal(EIGEN.name('Testcaller-Zwei.ZIP'), 'Testcaller-Zwei');
  assert.equal(EIGEN.name('a\nb\u0000c\u202eD'), 'a b c D');
  assert.equal(EIGEN.name('😀'.repeat(50)).length, 80, '40 Zeichen, nicht 40 UTF-16-Einheiten');
  assert.equal(EIGEN.name('<img src=x onerror=alert(1)>'), '<img src=x onerror=alert(1)>', 'bleibt Text, wird nie als HTML ausgegeben');
  assert.equal(EIGEN.name('   '), 'Eigener Caller');
  assert.equal(EIGEN.name(undefined), 'Eigener Caller');
});

// ---- Checks ----
const gutSatz = () => EIGEN.PFLICHT.map((k) => eintrag(k + '.wav', wav(0.2)));

test('pruefe: vollständiger Satz mit Varianten und optionalen Dateien', async () => {
  const e = [...gutSatz(), eintrag('gameon+1.wav', wav(0.2)), eintrag('leg_3.wav', wav(0.2)), eintrag('gameshot_l3_n.wav', wav(0.2)), eintrag('bulling_start.wav', wav(0.2))];
  const erg = await EIGEN.pruefe(e, { dekodiere });
  assert.equal(erg.pflicht, 186); assert.deepEqual(erg.fehlend, []); assert.deepEqual(erg.abgelehnt, []);
  assert.equal(erg.optional, 3); assert.ok(erg.angenommen.has('gameon+1'));
});

test('pruefe: fehlende Ansagen werden genannt, abgelehnte mit Grund, Müll still übergangen', async () => {
  const e = gutSatz().filter((x) => !['13.wav', 'busted.wav'].includes(x.name)).filter((x) => x.name !== '180.wav');
  e.push(eintrag('180.mp3', new TextEncoder().encode('kein audio, nur Text mit genug Länge')), eintrag('readme.txt', Buffer.from('x')), eintrag('__MACOSX/._5.wav', wav(0.1)), eintrag('bulling_start.wav', wav(11)));
  const erg = await EIGEN.pruefe(e, { dekodiere });
  assert.equal(erg.pflicht, 183);
  assert.deepEqual(erg.fehlend, ['13', '180', 'busted']);
  assert.equal(grund(erg, '180.mp3').code, 'kopf');
  assert.equal(grund(erg, 'readme.txt').code, 'endung');
  assert.deepEqual(grund(erg, 'bulling_start.wav'), { code: 'lang', sek: 11 });
  assert.equal(erg.abgelehnt.length, 3, '__MACOSX bleibt still');
});

test('pruefe: Dekodierversuch lehnt beschädigte Datei mit gültigem Kopf ab', async () => {
  const kaputt = wav(0.1);   // valid header, but the browser cannot decode it
  const erg = await EIGEN.pruefe([eintrag('5.wav', kaputt)], { dekodiere: async () => { throw new Error('x') } });
  assert.equal(erg.abgelehnt[0].grund.code, 'dekodieren'); assert.equal(erg.pflicht, 0);
  const stumm = await EIGEN.pruefe([eintrag('5.wav', wav(0.1))], { dekodiere: async () => 0 });
  assert.equal(stumm.abgelehnt[0].grund.code, 'dekodieren');
});

test('pruefe: Höchstlänge 10 s gilt, genau 10 s noch nicht', async () => {
  const erg = await EIGEN.pruefe([eintrag('1.wav', wav(10)), eintrag('2.wav', wav(10.5))], { dekodiere });
  assert.equal(erg.pflicht, 1); assert.deepEqual(erg.abgelehnt[0].grund, { code: 'lang', sek: 11 });
});

test('pruefe: Datei über 2 MB wird abgelehnt, ohne sie zu lesen', async () => {
  let gelesen = false;
  const gross = { name: '7.wav', groesse: 2 * MB + 1, lesen: async () => { gelesen = true; return new Uint8Array(2 * MB + 1) } };
  const lueg = { name: '8.wav', groesse: 10, lesen: async () => new Uint8Array(Buffer.concat([wav(0.1), Buffer.alloc(2 * MB)])) };   // size field lies
  const erg = await EIGEN.pruefe([gross, lueg, eintrag('9.wav', Buffer.concat([wav(0.1), Buffer.alloc(2 * MB - 3000)]))], { dekodiere: async () => 1 });
  assert.equal(gelesen, false);
  assert.equal(grund(erg, '7.wav').code, 'zu-gross');
  assert.equal(grund(erg, '8.wav').code, 'zu-gross', 'falsche Größenangabe: tatsächliche Länge zählt');
  assert.equal(erg.pflicht, 1, 'knapp unter 2 MB ist erlaubt');
});

test('pruefe: höchstens 60 MB je Caller, der Rest wird mit Grund abgelehnt', async () => {
  const f = Buffer.concat([wav(0.1), Buffer.alloc(1900000)]);
  const e = Array.from({ length: 35 }, (_, i) => eintrag(i + '.wav', f));
  const erg = await EIGEN.pruefe(e, { dekodiere: async () => 1 });
  assert.ok(erg.bytes <= 60 * MB, 'Summe ' + erg.bytes);
  assert.equal(erg.pflicht, 33); // 33 × 1.9 MB = 59,8 MB (60 MB = 62.914.560 Byte)
  assert.equal(erg.abgelehnt.length, 2); assert.equal(erg.abgelehnt[0].grund.code, 'summe');
});

test('pruefe: Doppelte Zuordnung (5.mp3 und 5.wav) und gleiche Varianten werden abgelehnt', async () => {
  const erg = await EIGEN.pruefe([eintrag('5.wav', wav(0.1)), eintrag('sub/5.wav', wav(0.1)), eintrag('5+1.wav', wav(0.1)), eintrag('5+3.wav', wav(0.1))], { dekodiere });
  assert.equal(erg.angenommen.size, 2); assert.equal(erg.abgelehnt.map((a) => a.grund.code).sort().join(), 'doppelt,name');
});

test('pruefe: mehr als 400 Einträge werden als Ganzes abgewiesen', async () => {
  const e = Array.from({ length: 401 }, (_, i) => eintrag('x' + i + '.wav', wav(0.1)));
  assert.equal((await EIGEN.pruefe(e, { dekodiere })).fehler, 'zu-viele');
  assert.equal((await EIGEN.pruefe(e.slice(0, 400), { dekodiere })).fehler, undefined);
});

test('pruefe: Anzeigename bleibt Basisname, höchstens 60 Zeichen, Pfad-Traversal ist harmlos', async () => {
  const erg = await EIGEN.pruefe([eintrag('../../../etc/passwd/' + 'a'.repeat(100) + '.wav', wav(0.1)), eintrag('../../60.wav', wav(0.1))], { dekodiere });
  assert.equal(erg.abgelehnt[0].name.length, 60); assert.ok(!erg.abgelehnt[0].name.includes('/'));
  assert.ok(erg.angenommen.has('60+0'));
});

test('pruefe: Abbruch und Fortschritt', async () => {
  let n = 0; const schritte = [];
  const erg = await EIGEN.pruefe(gutSatz().slice(0, 20), { dekodiere, abbruch: () => n++ >= 5, fortschritt: (i, ges) => schritte.push([i, ges]) });
  assert.equal(erg.abgebrochen, true); assert.deepEqual(schritte[0], [0, 20]);
  const voll = []; await EIGEN.pruefe(gutSatz().slice(0, 3), { dekodiere, fortschritt: (i, g) => voll.push([i, g]) });
  assert.deepEqual(voll.at(-1), [3, 3]);
});

// ---- ZIP-Leser ----
async function alleLesen(zipBytes, grenzen) {
  const aus = [];
  for (const e of ZIP.oeffnen(zipBytes, grenzen)) { try { aus.push([e.name, Buffer.from(await e.lesen())]) } catch (f) { aus.push([e.name, f.code]) } }
  return aus;
}

test('ZIP: gespeicherte und deflate-komprimierte Einträge werden gelesen, Ordnereinträge übersprungen', async () => {
  const a = wav(0.3), b = wav(0.2);
  const z = zip([{ name: 'ordner/', daten: '', methode: 0 }, { name: 'ordner/1.wav', daten: a, methode: 8 }, { name: '2.wav', daten: b, methode: 0 }]);
  const aus = await alleLesen(z);
  assert.equal(aus.length, 2);
  assert.ok(aus[0][1].equals(a)); assert.ok(aus[1][1].equals(b));
});

test('ZIP: kompletter Weg Leser → Prüfung → Zuordnung', async () => {
  const z = zip(EIGEN.PFLICHT.map((k) => ({ name: 'caller/' + k + '.wav', daten: wav(0.1) })));
  const erg = await EIGEN.pruefe(ZIP.oeffnen(z), { dekodiere });
  assert.equal(erg.pflicht, 186); assert.deepEqual(erg.abgelehnt, []);
});

test('ZIP bösartig: Pfad-Traversal-Namen werden nur über den Basisnamen zugeordnet', async () => {
  const z = zip([{ name: '../../../../tmp/evil.wav', daten: wav(0.1) }, { name: '/etc/cron.d/60.wav', daten: wav(0.1) }, { name: '..\\..\\Windows\\1.wav', daten: wav(0.1) }]);
  const erg = await EIGEN.pruefe(ZIP.oeffnen(z), { dekodiere });
  assert.deepEqual([...erg.angenommen.keys()].sort(), ['1+0', '60+0']);
  assert.equal(erg.abgelehnt.length, 1); assert.equal(erg.abgelehnt[0].name, 'evil.wav'); assert.equal(erg.abgelehnt[0].grund.code, 'name');
});

test('ZIP bösartig: zu viele Einträge (401) werden vor dem Entpacken abgewiesen', () => {
  const z = zip(Array.from({ length: 401 }, (_, i) => ({ name: i + '.wav', daten: 'x', methode: 0 })));
  assert.throws(() => ZIP.oeffnen(z), { code: 'zu-viele' });
  assert.equal(ZIP.oeffnen(zip(Array.from({ length: 400 }, (_, i) => ({ name: i + '.wav', daten: 'x', methode: 0 })))).length, 400);
});

test('ZIP bösartig: Eintragszahl im Ende-Satz lügt (65535) → nicht gelesen', () => {
  assert.throws(() => ZIP.oeffnen(zip([{ name: '1.wav', daten: 'x' }], { endeAnzahl: 0xffff })), { code: 'zip64' });
  assert.throws(() => ZIP.oeffnen(zip([{ name: '1.wav', daten: 'x' }], { endeAnzahl: 399 })), { code: 'kaputt' });
});

test('ZIP bösartig: Zip-Bombe, ehrliche Größenangabe → abgelehnt, ohne zu entpacken', async () => {
  const z = zip([{ name: '1.wav', daten: Buffer.alloc(300 * MB) }]);
  assert.ok(z.length < 400 * 1024, 'komprimiert klein: ' + z.length);
  assert.deepEqual((await alleLesen(z))[0][1], 'zu-gross');
});

test('ZIP bösartig: Zip-Bombe, gelogene Größenangabe → der Entpacker bricht bei 2 MB ab', async () => {
  const z = zip([{ name: '1.wav', daten: Buffer.alloc(300 * MB), groesse: 1000 }]);
  let unpacked = 0;
  class CountingStream {
    constructor(format) {
      const inner = new DecompressionStream(format);
      const counter = new TransformStream({ transform(chunk, out) { unpacked += chunk.length; out.enqueue(chunk) } });
      this.writable = inner.writable; this.readable = inner.readable.pipeThrough(counter);
    }
  }
  const [entry] = ladeModule({ DecompressionStream: CountingStream }).ZIP.oeffnen(z);
  await assert.rejects(entry.lesen(), { code: 'zu-gross' });
  assert.ok(unpacked > 2 * MB && unpacked < 4 * MB, 'stops soon after 2 MB instead of unpacking all 300 MB: ' + unpacked);
});

test('ZIP bösartig: viele kleine Bomben sprengen die Gesamtgrenze 60 MB (entpackt) nicht', async () => {
  const eins = Buffer.alloc(1900000);
  const z = zip(Array.from({ length: 60 }, (_, i) => ({ name: i + '.wav', daten: eins })));
  const aus = await alleLesen(z, { maxGesamt: 60 * MB });
  const gelesen = aus.filter(([, d]) => Buffer.isBuffer(d));
  assert.ok(gelesen.reduce((s, [, d]) => s + d.length, 0) <= 60 * MB);
  assert.equal(gelesen.length, 33);
  assert.equal(aus.at(-1)[1], 'zu-gesamt');
});

test('ZIP bösartig: verschlüsselt, unbekannte Kompression, falsche Prüfsumme, abgeschnitten', async () => {
  const aus = await alleLesen(zip([{ name: 'a.wav', daten: 'abc', flags: 1 }, { name: 'b.wav', daten: 'abc', methode: 12 }, { name: 'c.wav', daten: 'abc', crc: 1234 }, { name: 'd.wav', daten: 'abc' }]));
  assert.deepEqual(aus.map((a) => (Buffer.isBuffer(a[1]) ? 'ok' : a[1])), ['verschluesselt', 'methode', 'kaputt', 'ok']);
  const z = zip([{ name: 'a.wav', daten: wav(0.2) }]);
  assert.throws(() => ZIP.oeffnen(z.slice(0, z.length - 30)), { code: 'kein-zip' });
  assert.throws(() => ZIP.oeffnen(new Uint8Array(100)), { code: 'kein-zip' });
  assert.throws(() => ZIP.oeffnen(new Uint8Array(5)), { code: 'kein-zip' });
  assert.throws(() => ZIP.oeffnen(new TextEncoder().encode('<html>PK</html>'.repeat(5))), { code: 'kein-zip' });
});

test('ZIP bösartig: Offsets außerhalb der Datei und beschädigter Deflate-Strom ergeben Fehler, keinen Absturz', async () => {
  const z = zip([{ name: 'a.wav', daten: wav(0.2) }]);
  const ende = z.length - 22, zentral = new DataView(z.buffer).getUint32(ende + 16, true);
  const weit = z.slice(); new DataView(weit.buffer).setUint32(zentral + 42, 0x7fffffff, true);
  assert.deepEqual(await alleLesen(weit), [['a.wav', 'kaputt']], 'lokaler Header außerhalb der Datei');
  const gross = z.slice(); new DataView(gross.buffer).setUint32(zentral + 20, 0x7ffffff0, true);
  assert.deepEqual(await alleLesen(gross), [['a.wav', 'kaputt']], 'Länge der Daten reicht über das Dateiende');
  const strom = z.slice(); for (let i = 40; i < 60; i++) strom[i] = 0xff;
  assert.deepEqual(await alleLesen(strom), [['a.wav', 'kaputt']], 'Deflate-Strom zerstört');
  const verz = z.slice(); new DataView(verz.buffer).setUint32(ende + 16, z.length + 100, true);
  assert.throws(() => ZIP.oeffnen(verz), { code: 'kaputt' }, 'Verzeichnis außerhalb');
});

test('ZIP: ohne DecompressionStream meldet der Leser „kein-browser“ statt zu raten', () => {
  const { ZIP: z2 } = ladeModule({ DecompressionStream: undefined });
  assert.throws(() => z2.oeffnen(zip([{ name: '1.wav', daten: 'x' }])), { code: 'kein-browser' });
});

// ---- Inclusion and security of the sources ----
test('Sicherheit: die neuen Skripte senden nichts, erzeugen kein HTML aus Namen und nutzen keine Blob-URLs', () => {
  for (const n of ['caller-zip.js', 'caller-eigen.js', 'caller-wahl.js']) {
    const q = quelle(n).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const verboten of [/\bfetch\s*\(/, /XMLHttpRequest/, /sendBeacon/, /WebSocket/, /\.innerHTML/, /outerHTML/, /insertAdjacentHTML/, /document\.write/, /\beval\s*\(/, /new Function/, /createObjectURL/, /importScripts/, /localStorage/]) {
      assert.doesNotMatch(q, verboten, n + ' enthält ' + verboten);
    }
  }
  assert.match(quelle('caller-zip.js'), /DecompressionStream\('deflate-raw'\)/);
});

function ladeCallerMitEigenem({ gewaehlt, kopf }) {
  const fenster = {}, gespielt = [], url = [];
  fenster.CALLER_EIGEN = { alle: async () => kopf, spiele: async (...a) => { gespielt.push(a) } };
  class Audio { constructor(u) { url.push(u) } play() { return Promise.resolve() } }
  const kontext = {
    window: fenster, Audio, Math, setTimeout, clearTimeout, localStorage: { getItem: () => gewaehlt, setItem() {} }, fetch: () => Promise.resolve({ ok: false }), // Timer for the watchdog
    document: { head: { appendChild: (s) => queueMicrotask(() => s.onload()) }, createElement: () => ({}) },
  };
  vm.runInNewContext(quelle('caller.js'), kontext);
  return { caller: fenster.CALLER, gespielt, url };
}
// Modules load in microtasks, so all of them are done before any timer fires, however slow the machine is.
const warte = () => new Promise((f) => setTimeout(f, 0));
// Waits for a state instead of a guessed time; the limit only ends a test that would hang.
async function until(reached, what) {
  const limit = Date.now() + 10000;
  while (!reached()) {
    if (Date.now() > limit) throw new Error('not reached: ' + what);
    await new Promise((f) => setTimeout(f, 1));
  }
}
const KOPF = { id: 'eigen-abc123', name: 'Test', pflicht: 3, bytes: 10, ansagen: { 60: [0], 40: [0, 1], busted: [0], you_require: [0], gameshot: [0], leg_3: [0] } };

test('caller.js: gewählter eigener Caller spielt über Web Audio, Server-Weg (Audio) bleibt unberührt', async () => {
  const { caller, gespielt, url } = ladeCallerMitEigenem({ gewaehlt: 'eigen-abc123', kopf: [KOPF] });
  caller.sage('60', 0.5);
  await warte();
  assert.deepEqual(gespielt, [['eigen-abc123', '60', 0, 0.5]]);
  assert.deepEqual(url, [], 'kein Server-Audio für eine eigene Stimme');
});

test('caller.js: eigener Caller: fehlende Zahl wird übersprungen, fehlende Nicht-Zahl macht still, you require folgt mit Zahl', async () => {
  const { caller, gespielt } = ladeCallerMitEigenem({ gewaehlt: 'eigen-abc123', kopf: [KOPF] });
  caller.sage('Game on!', 1); caller.sage('Bull off', 1); caller.sage('99', 1);
  await warte();
  assert.deepEqual(gespielt, [], 'gameon, bulling_start, 99 fehlen: still');
  caller.sage('Tom, you require 40', 1);
  await warte(); await warte();
  assert.deepEqual(gespielt.map((g) => g[1]), ['you_require', '40']);
  assert.ok([0, 1].includes(gespielt[1][2]));
});

test('caller.js: Leg-Ansage eines eigenen Callers fällt auf „Game shot“ und „n-tes Leg“ zurück', async () => {
  const { caller, gespielt } = ladeCallerMitEigenem({ gewaehlt: 'eigen-abc123', kopf: [KOPF] });
  caller.sage('Game shot, and the 3rd leg!', 1);
  await warte(); await warte();
  assert.deepEqual(gespielt.map((g) => g[1]), ['gameshot', 'leg_3']);
});

test('caller.js: unbekannte eigene ID (gelöscht) bleibt still', async () => {
  const { caller, gespielt } = ladeCallerMitEigenem({ gewaehlt: 'eigen-geloescht', kopf: [KOPF] });
  caller.sage('60', 1); await warte();
  assert.deepEqual(gespielt, []);
});

// ---- Duration from the file header, before decoding ----
function wavRoh(rate, datenBytes) {   // 8 bit mono: byte rate equals sample rate; payload only zeros
  const b = Buffer.alloc(44 + datenBytes);
  b.write('RIFF', 0); b.writeUInt32LE(36 + datenBytes, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34); b.write('data', 36); b.writeUInt32LE(datenBytes, 40);
  return b;
}
function ogg(rate, granule) {
  const kopfSeite = Buffer.alloc(27 + 1 + 30); kopfSeite.write('OggS', 0); kopfSeite[5] = 2; kopfSeite[26] = 1; kopfSeite[27] = 30;
  kopfSeite[28] = 1; kopfSeite.write('vorbis', 29); kopfSeite[39] = 1; kopfSeite.writeUInt32LE(rate, 40);
  const ende = Buffer.alloc(27); ende.write('OggS', 0); ende[5] = 4; ende.writeBigUInt64LE(BigInt(granule), 6);
  return Buffer.concat([kopfSeite, Buffer.alloc(40), ende]);
}
function mp3(laenge, { frames, tag = 'Xing' } = {}) {   // MPEG-1 Layer III, 32 kbit/s, 44,1 kHz, mono
  const b = Buffer.alloc(laenge); b[0] = 0xff; b[1] = 0xfb; b[2] = 0x10; b[3] = 0xc4;
  if (frames !== undefined) { b.write(tag, 21); b.writeUInt32BE(1, 25); b.writeUInt32BE(frames, 29) }
  return b;
}
const nieDekodieren = () => { throw new Error('darf nicht dekodiert werden') };

test('Dauer schätzen: WAV aus der Byte-Rate, OGG aus der Granule-Position, MP3 aus Xing-Bildzahl oder Bitrate', () => {
  assert.equal(EIGEN.dauerSchaetzen(wav(3), 'wav'), 3);
  assert.equal(EIGEN.dauerSchaetzen(wavRoh(8000, 80000), 'wav'), 10);
  assert.equal(EIGEN.dauerSchaetzen(ogg(8000, 800000), 'ogg'), 100);
  assert.equal(Math.round(EIGEN.dauerSchaetzen(mp3(1500000), 'mp3')), 375, '1,5 MB bei 32 kbit/s');
  assert.equal(Math.round(EIGEN.dauerSchaetzen(mp3(1000, { frames: 1000 }), 'mp3')), 26, 'Xing: 1000 Bilder zu 1152 Werten bei 44,1 kHz');
  assert.equal(Math.round(EIGEN.dauerSchaetzen(mp3(1000, { frames: 100, tag: 'Info' }), 'mp3') * 10), 26, 'Info-Header wie Xing');
});

test('Dauer schätzen: unlesbare Köpfe ergeben null statt Fehler', () => {
  assert.equal(EIGEN.dauerSchaetzen(Buffer.from('RIFF....WAVEjunkjunkjunkjunkjunk'), 'wav'), null);
  assert.equal(EIGEN.dauerSchaetzen(Buffer.concat([Buffer.from('OggS'), Buffer.alloc(40)]), 'ogg'), null);
  assert.equal(EIGEN.dauerSchaetzen(Buffer.from([0xff, 0xfb, 0xf0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 'mp3'), null, 'Bitrate-Index 15 ist ungültig');
  assert.equal(EIGEN.dauerSchaetzen(wavRoh(0, 100), 'wav'), null, 'Byte-Rate 0');
});

test('pruefe: lange Datei mit niedriger Rate unter 2 MB wird vor dem Dekodieren abgelehnt', async () => {
  const lang = wavRoh(8000, 1900000);   // 237 s, but under 2 MB
  assert.ok(lang.length < 2 * MB);
  const erg = await EIGEN.pruefe([eintrag('1.wav', lang), eintrag('2.mp3', mp3(1500000)), eintrag('3.ogg', ogg(8000, 800000)), eintrag('4.mp3', mp3(1000, { frames: 1000 }))], { dekodiere: nieDekodieren });
  assert.equal(erg.pflicht, 0);
  assert.deepEqual(erg.abgelehnt.map((a) => [a.name, a.grund.code, a.grund.sek]), [['1.wav', 'lang', 238], ['2.mp3', 'lang', 375], ['3.ogg', 'lang', 100], ['4.mp3', 'lang', 27]]);
});

test('pruefe: kurze Datei passiert die Schätzung, decodeAudioData bleibt die Zweitprüfung', async () => {
  const luege = wavRoh(8000, 8000);   // Header says 1 s, the decoder finds 30 s
  const erg = await EIGEN.pruefe([eintrag('1.wav', luege)], { dekodiere: async () => 30 });
  assert.deepEqual(erg.abgelehnt[0].grund, { code: 'lang', sek: 30 });
});

// ---- IndexedDB dummy: check records, transactions, limits ----
function fakeIdb({ caller = [], ansagen = {}, abbruch = null, fehlerDavor = false } = {}) {
  const speicher = { caller: new Map(caller.map((k, i) => [typeof k.id === 'string' ? k.id : 'x' + i, k])), ansagen: new Map(Object.entries(ansagen)) };
  const spaeter = (f) => setTimeout(f, 1);
  const anfrage = (wert) => { const r = {}; spaeter(() => { r.result = wert(); r.onsuccess && r.onsuccess() }); return r };
  const protokoll = { aborts: 0, geschrieben: [] };
  const db = {
    close() {},
    createObjectStore() {},
    transaction() {
      const tx = { error: null, ops: [] };
      tx.objectStore = (n) => ({
        getAll: () => anfrage(() => [...speicher[n].values()]),
        get: (k) => anfrage(() => speicher[n].get(k)),
        put: (v, k) => tx.ops.push(() => { speicher[n].set(k ?? v.id, v); protokoll.geschrieben.push(n + ':' + (k ?? v.id)) }),
        delete: (b) => tx.ops.push(() => { if (typeof b === 'string') speicher[n].delete(b); else for (const key of [...speicher[n].keys()]) if (key >= b.von && key <= b.bis) speicher[n].delete(key) }),
      });
      tx.abort = () => { protokoll.aborts++ };
      spaeter(() => {
        if (fehlerDavor && tx.onerror) tx.onerror({});   // a request error alone does not reject
        if (abbruch) { tx.error = abbruch; tx.onabort && tx.onabort() } else { tx.ops.forEach((f) => f()); tx.oncomplete && tx.oncomplete() }
      });
      return tx;
    },
  };
  const indexedDB = { open() { const r = { result: db }; spaeter(() => { r.onupgradeneeded && r.onupgradeneeded(); r.onsuccess && r.onsuccess() }); return r } };
  return { indexedDB, IDBKeyRange: { bound: (von, bis) => ({ von, bis }) }, speicher, protokoll, db };
}
const KOPF1 = { id: 'eigen-0123456789ab', name: 'Gut', angelegt: 5, pflicht: 2, optional: 0, bytes: 100, ansagen: { 1: [0], 2: [0, 1, 2] } };

test('alle: jeder Datensatz wird einzeln geprüft, kaputte werden übersprungen und bleiben löschbar', async () => {
  const kaputt = [
    { ...KOPF1, id: 'eigen-aaaaaaaaaaaa', name: 'A', ansagen: { evil: [0] } },                 // key not in the allowlist
    { ...KOPF1, id: 'eigen-bbbbbbbbbbbb', name: 'B', ansagen: { 1: 'x' } },                    // value not an array
    { ...KOPF1, id: 'eigen-cccccccccccc', name: 'C', ansagen: { 1: [0, 1, 2, 0] } },            // too many entries
    { ...KOPF1, id: 'eigen-dddddddddddd', name: 'D', ansagen: { 1: [7] } },                    // variant outside 0 to 2
    { ...KOPF1, id: 'eigen-eeeeeeeeeeee', name: 'E', pflicht: NaN },
    { ...KOPF1, id: 'eigen-ffffffffffff', name: 'F', bytes: Infinity },
    { ...KOPF1, id: 'eigen-0000000000zz', name: 'G' },                                         // Id-Form falsch
    { ...KOPF1, id: '../../x', name: 'H' },
    { ...KOPF1, id: 'eigen-111111111111', name: 'I', ansagen: null },
    { id: 42, name: 'ohne Textschlüssel' },
  ];
  const f = fakeIdb({ caller: [KOPF1, { ...KOPF1, id: 'eigen-999999999999', name: 'Lang‮' + 'x'.repeat(100), angelegt: 9 }, ...kaputt], ansagen: { 'eigen-aaaaaaaaaaaa/1+0': { typ: 'wav' } } });
  const { EIGEN: E } = ladeModule(f);
  const liste = await E.alle();
  const gut = liste.filter((k) => !k.kaputt);
  assert.deepEqual(gut.map((k) => k.id), ['eigen-0123456789ab', 'eigen-999999999999']);
  assert.deepEqual(gut[0].ansagen, { 1: [0], 2: [0, 1, 2] });
  assert.equal(gut[1].name, 'Lang ' + 'x'.repeat(35), 'Name läuft erneut durch name(): Umlenkzeichen weg, 40 Zeichen');
  const leichen = liste.filter((k) => k.kaputt);
  assert.equal(leichen.length, 9, 'neun kaputte mit Textschlüssel, der mit Zahlschlüssel fällt weg');
  assert.ok(leichen.every((k) => k.name === 'Beschädigter Caller' && k.pflicht === 0 && Object.keys(k.ansagen).length === 0));
  await E.loeschen('eigen-aaaaaaaaaaaa');
  assert.ok(!f.speicher.caller.has('eigen-aaaaaaaaaaaa') && !f.speicher.ansagen.has('eigen-aaaaaaaaaaaa/1+0'), 'Kopf und Ansagen weg');
  assert.ok(f.speicher.caller.has('eigen-0123456789ab'), 'andere Caller bleiben');
});

const ergebnisEins = () => ({ angenommen: new Map([['1+0', { key: '1', idx: 0, typ: 'wav', daten: new Uint8Array([1, 2, 3]) }]]), pflicht: 1, optional: 0, bytes: 3 });

test('speichern: ein Anfragefehler allein lehnt nicht ab, QuotaExceededError aus onabort kommt als Fehler an', async () => {
  const gut = fakeIdb({ fehlerDavor: true });
  const k = await ladeModule(gut).EIGEN.speichern('Neu.zip', ergebnisEins());
  assert.match(k.id, /^eigen-[0-9a-f]{12}$/); assert.equal(k.name, 'Neu');
  const quota = new DOMException('voll', 'QuotaExceededError');
  const voll = fakeIdb({ abbruch: quota });
  await assert.rejects(ladeModule(voll).EIGEN.speichern('X', ergebnisEins()), (f) => f.name === 'QuotaExceededError');
  assert.equal(voll.speicher.caller.size, 0, 'abgebrochen: nichts halb gespeichert');
  const ohneGrund = fakeIdb({ abbruch: undefined, fehlerDavor: false });
  const lesen = ohneGrund.db.transaction;
  ohneGrund.db.transaction = (n) => { if (!Array.isArray(n)) return lesen(n); const tx = { objectStore: () => ({ put() {} }) }; setTimeout(() => tx.onabort(), 1); return tx };
  await assert.rejects(ladeModule(ohneGrund).EIGEN.speichern('X', ergebnisEins()), { message: 'abgebrochen' });
});

test('speichern: zu wenig Platz laut storage.estimate() wird vor dem Schreiben gemeldet', async () => {
  const f = fakeIdb();
  const navigator = { storage: { estimate: async () => ({ quota: 1000, usage: 999 }), persist: async () => true } };
  await assert.rejects(ladeModule({ ...f, navigator }).EIGEN.speichern('X', ergebnisEins()), (e) => e.name === 'QuotaExceededError');
  assert.deepEqual(f.protokoll.geschrieben, []);
});

test('speichern: nach dem Speichern wird persistenter Speicher angefragt; höchstens 10 eigene Caller', async () => {
  let persist = 0;
  const navigator = { storage: { estimate: async () => ({ quota: 1e9, usage: 0 }), persist: async () => { persist++; return true } } };
  const f = fakeIdb();
  const { EIGEN: E } = ladeModule({ ...f, navigator });
  await E.speichern('A', ergebnisEins());
  assert.equal(persist, 1);
  for (let i = 1; i < 10; i++) await E.speichern('C' + i, ergebnisEins());
  assert.equal((await E.alle()).length, 10);
  await assert.rejects(E.speichern('elfter', ergebnisEins()), { code: 'zu-viele-caller' });
  assert.equal((await E.alle()).length, 10);
});

test('speichern: wirft das Schreiben selbst, bricht die Transaktion ab und es bleibt kein offenes Versprechen', async () => {
  const f = fakeIdb();
  const gemeldet = []; const h = (e) => gemeldet.push(e); process.on('unhandledRejection', h);
  const echt = f.db.transaction;
  f.db.transaction = (...a) => { const tx = echt(...a), os = tx.objectStore; tx.objectStore = (n) => { const o = os(n); if (n === 'ansagen') o.put = () => { throw new Error('Schreiben geht nicht') }; return o }; return tx };
  await assert.rejects(ladeModule(f).EIGEN.speichern('X', ergebnisEins()), { message: 'Schreiben geht nicht' });
  await new Promise((r) => setTimeout(r, 20)); process.off('unhandledRejection', h);
  assert.equal(f.protokoll.aborts, 1); assert.deepEqual(gemeldet, []);
});

test('Datenbank: versionchange und close setzen den Zwischenspeicher zurück', async () => {
  let geoeffnet = 0;
  const f = fakeIdb(); const echt = f.indexedDB.open;
  f.indexedDB.open = (...a) => { geoeffnet++; return echt(...a) };
  const { EIGEN: E } = ladeModule(f);
  await E.alle(); await E.alle(); assert.equal(geoeffnet, 1);
  f.db.onversionchange(); await E.alle(); assert.equal(geoeffnet, 2);
  f.db.onclose(); await E.alle(); assert.equal(geoeffnet, 3);
});

// ---- Playback: wait for the context and abort ----
function fakeKontext({ zustand = 'running' } = {}) {
  const k = { state: zustand, gestartet: [], gestoppt: [], resumeAufrufe: 0, freigeben: null };
  k.resume = () => { k.resumeAufrufe++; return new Promise((ok) => { k.freigeben = () => { k.state = 'running'; ok() } }) };
  k.decodeAudioData = async () => ({ duration: 2 });
  k.createGain = () => ({ gain: {}, connect() {} });
  k.createBufferSource = () => { const q = { connect() {}, start() { k.gestartet.push(q) }, stop() { k.gestoppt.push(q) } }; return q };
  k.destination = {};
  return k;
}
test('Wiedergabe: ein suspendierter Kontext wird abgewartet, erst danach startet die Ansage', async () => {
  const k = fakeKontext({ zustand: 'suspended' });
  const fenster = {}; const f = fakeIdb({ ansagen: { 'eigen-0123456789ab/60+0': { typ: 'wav', daten: new ArrayBuffer(8) } } });
  class AudioContext { constructor() { return k } }
  fenster.AudioContext = AudioContext;
  for (const n of ['caller-zip.js', 'caller-eigen.js']) new Function('window', 'indexedDB', 'IDBKeyRange', quelle(n))(fenster, f.indexedDB, f.IDBKeyRange);
  const fertig = fenster.CALLER_EIGEN.spiele('eigen-0123456789ab', '60', 0, 1);
  await until(() => k.resumeAufrufe > 0, 'resume() called');
  assert.equal(k.resumeAufrufe, 1);
  assert.equal(k.gestartet.length, 0, 'vor resume() nichts gestartet');
  k.freigeben(); await until(() => k.gestartet.length > 0, 'announcement started');
  assert.equal(k.gestartet.length, 1);
  fenster.CALLER_EIGEN.stoppe();
  await fertig;
  assert.equal(k.gestoppt.length, 1, 'stoppe beendet die laufende Quelle');
});

test('Wiedergabe: stoppe macht eine noch auf den Kontext wartende Ansage unwirksam', async () => {
  const k = fakeKontext({ zustand: 'suspended' });
  const fenster = {}; const f = fakeIdb({ ansagen: { 'eigen-0123456789ab/60+0': { typ: 'wav', daten: new ArrayBuffer(8) } } });
  fenster.AudioContext = class { constructor() { return k } };
  for (const n of ['caller-zip.js', 'caller-eigen.js']) new Function('window', 'indexedDB', 'IDBKeyRange', quelle(n))(fenster, f.indexedDB, f.IDBKeyRange);
  const fertig = fenster.CALLER_EIGEN.spiele('eigen-0123456789ab', '60', 0, 1);
  await until(() => k.resumeAufrufe > 0, 'resume() called');
  fenster.CALLER_EIGEN.stoppe();
  k.freigeben(); await fertig;
  assert.equal(k.gestartet.length, 0, 'abgebrochene Ansage startet nicht verspätet');
});
