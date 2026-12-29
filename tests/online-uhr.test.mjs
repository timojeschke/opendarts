// x01.html: arrow clock in the online match (60 s per arrow, then exactly one miss).
// The pure function uhrTakt runs with fake time without a DOM; the tick in the online block is checked for its conditions.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, konstante, lies } from './hilfe.mjs';

const code = inlineSkripte(lies('x01.html')).map((s) => s.code).join('\n');
const quelle = [konstante(code, 'ONLINE_PFEIL_MS'), funktion(code, 'uhrTakt'), konstante(code, 'uhrSekunden')].join('\n')
  + '\n({ ONLINE_PFEIL_MS, ONLINE_UHR_KNAPP_MS, uhrTakt, uhrSekunden })';
const { ONLINE_PFEIL_MS, ONLINE_UHR_KNAPP_MS, uhrTakt, uhrSekunden } = vm.runInNewContext(quelle);

// Fake time: a device with a tick every 250 ms; z returns the page state at each tick. Counts the miss throws.
function lauf(z, dauerMs, start = { st: null, jetzt: 1000 }) {
  let { st, jetzt } = start, misses = 0;
  if (!st) st = uhrTakt(null, typeof z === 'function' ? z(0) : z, jetzt).st;   // erster Takt: Uhr startet
  for (let t = 0; t < dauerMs; t += 250) {
    jetzt += 250;
    const r = uhrTakt(st, typeof z === 'function' ? z(t) : z, jetzt);
    st = r.st; if (r.miss) misses++;
  }
  return { st, jetzt, misses };
}
const werfer = { key: '0/1/0', aktiv: true, pause: false, eigen: true };

test('Online-Zug ohne Wurf: nach 60 s genau ein Miss, danach läuft die Uhr neu', () => {
  assert.equal(ONLINE_PFEIL_MS, 60000);
  assert.equal(lauf(werfer, 59750).misses, 0, 'vor Ablauf kein Miss');
  assert.equal(lauf(werfer, 60000).misses, 1, 'bei 0 genau ein Miss');
  const l = lauf(werfer, 60000);
  assert.equal(uhrSekunden(l.st), 60, 'nach dem Miss wieder voll');
  assert.equal(lauf(werfer, 119750).misses, 1, 'nicht doppelt innerhalb der nächsten 60 s');
  assert.equal(lauf(werfer, 120000).misses, 2, 'der nächste Pfeil hat wieder 60 s');
});

test('Jeder Pfeil und Zugwechsel startet die Uhr neu', () => {
  let l = lauf(werfer, 50000);
  l = lauf({ ...werfer, key: '0/1/1' }, 50000, l);   // Arrow thrown: key changes, 50 s later still no miss
  assert.equal(l.misses, 0);
  assert.equal(uhrSekunden(l.st), 11, 'seit dem Pfeil sind knapp 50 s vergangen');
  assert.equal(uhrSekunden(uhrTakt(l.st, { ...werfer, key: '1/1/0', eigen: false }, l.jetzt + 250).st), 60, 'Zugwechsel: volle Zeit');
});

test('Gegner am Zug: nur Anzeige, nie ein Miss, auch nicht bei 0', () => {
  const l = lauf({ ...werfer, eigen: false }, 90000);
  assert.equal(l.misses, 0);
  assert.equal(uhrSekunden(l.st), 0);
});

test('Offener Dialog oder 3 Pfeile in der Aufnahme: Uhr steht, kein Miss', () => {
  for (const z of [{ ...werfer, pause: true }, { ...werfer, key: '0/1/3', pause: true }]) {
    const l = lauf(z, 300000);
    assert.equal(l.misses, 0);
    assert.equal(uhrSekunden(l.st), 60, 'Rest bleibt stehen');
  }
  // Dialog opens after 20 s, open for 100 s, then closes: 40 s remain
  let l = lauf(werfer, 20000);
  l = lauf({ ...werfer, pause: true }, 100000, l);
  assert.equal(l.misses, 0);
  assert.equal(uhrSekunden(l.st), 40);
  assert.equal(lauf(werfer, 39750, l).misses, 0);
  assert.equal(lauf(werfer, 40000, l).misses, 1);
});

test('Lokales Spiel und Zeit ohne laufendes Match: aktiv=false zählt nicht, kein Miss', () => {
  const l = lauf({ ...werfer, aktiv: false }, 300000);
  assert.equal(l.misses, 0);
  assert.equal(uhrSekunden(l.st), 60);
});

test('Anzeige wird rot ab 10 s Rest', () => {
  assert.equal(ONLINE_UHR_KNAPP_MS, 10000);
  assert.ok(uhrSekunden(lauf(werfer, 49750).st) * 1000 > ONLINE_UHR_KNAPP_MS);
  assert.ok(lauf(werfer, 50000).st.rest <= ONLINE_UHR_KNAPP_MS);
});

test('Einbindung: Uhr und Miss existieren nur im Online-Block, nicht im lokalen Spiel', () => {
  const online = code.indexOf('window.ONLINE={');
  assert.ok(online > 0);
  assert.equal(code.indexOf('uhrTakt(', online) > online, true, 'Takt steht hinter dem Online-Einstieg');
  assert.equal(code.indexOf('setInterval(uhrLauf'), code.lastIndexOf('setInterval(uhrLauf'), 'Takt nur einmal gestartet');
  assert.ok(code.indexOf('setInterval(uhrLauf') > online, 'Takt nur im Online-Block');
  const lauf0 = funktion(code, 'uhrLauf');
  for (const bed of ['matchStatus===\'laeuft\'', '!beendet', '!nachspielen', '!einspielend', '!!s.offen', 'gesperrt', 's.aufnahme.length>=3', 'eigen:!p.fern'])
    assert.ok(lauf0.includes(bed), 'Bedingung fehlt: ' + bed);
  assert.ok(lauf0.includes('dart({n:0,m:0})'), 'Miss über dart() wie der MISS-Knopf');
  assert.ok(!/innerHTML/.test(lauf0), 'Anzeige nur per textContent');
});
