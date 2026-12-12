// 121: „bei 121 soll er sich den Highscore und nicht den Checkpoint merken. Checkpoint ist immer 121 zu Anfang.“
// Der Checkpoint gilt nur im laufenden Spiel: nicht im Profil gespeichert, nicht ans Konto gesendet, nicht aus dem Konto gelesen, keine +/- im Setup.
// 61 ist eine exakte Kopie (tests/kopie61.test.mjs); dort ändert sich nichts am Verhalten.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const ENDE = `\n;globalThis.__T={ get D(){return D}, get runde(){return runde}, get G(){return G}, teamCp, speichern, aufnahmeEnde, get SITZ(){return SITZ} };`;
const html = lies('121.html');

function start(speicher = {}) {
  const s = ladeSeite({ datei: '121.html', pfad: '/121', ende: ENDE, speicher });
  return s;
}

test('121: ein früher gespeicherter Checkpoint wird ignoriert, das Spiel startet bei 121, der Highscore bleibt', opt, () => {
  const s = start({ 'tj121.v1': JSON.stringify({ mit: [0], profile: [{ name: 'Timo', high: 131, cp: 150 }] }) });
  assert.equal(s.T.D.profile[0].high, 131);
  assert.equal(s.T.D.profile[0].cp, 121);
  s.elemente.sLos.onclick();
  assert.equal(s.T.teamCp(), 121);
  assert.equal(s.T.G.ziel, 121, 'neues Spiel beginnt bei 121');
});

test('121: gespeichert werden Name und Highscore, kein Checkpoint', opt, () => {
  const s = start({ 'tj121.v1': JSON.stringify({ mit: [0], profile: [{ name: 'Timo', high: 131 }] }) });
  s.elemente.sLos.onclick();
  s.T.runde[0].cp = 140; s.T.runde[0].high = 140;
  s.T.speichern();
  const profil = JSON.parse(s.ls['tj121.v1']).profile[0];
  assert.deepEqual(profil, { name: 'Timo', high: 140 });
});

test('121: neues Spiel setzt den Checkpoint zurück, auch wenn er im letzten Spiel gestiegen war', opt, () => {
  const s = start({ 'tj121.v1': JSON.stringify({ mit: [0], profile: [{ name: 'Timo', high: 0 }] }) });
  s.elemente.sLos.onclick();
  s.T.runde[0].cp = 130;
  s.elemente.sLos.onclick();   // Setup wieder offen, SPIEL STARTEN: neues Spiel
  assert.equal(s.T.teamCp(), 121);
});

test('121: eine fortgesetzte Session (Neuladen innerhalb der Pause) behält den Checkpoint', opt, () => {
  const sitz = { start: 1000, versuche: 5, verlauf: [], wuerfe: [] };
  const s0 = start({ 'tj121.v1': JSON.stringify({ mit: [0], profile: [{ name: 'Timo', high: 0 }] }) });
  s0.elemente.sLos.onclick();
  s0.T.runde[0].cp = 130; s0.T.speichern();
  const gespeichert = JSON.parse(s0.ls['tj121.v1.sitzung']);
  assert.deepEqual(gespeichert.cp, [130]);
  const s1 = start({ 'tj121.v1': s0.ls['tj121.v1'], 'tj121.v1.sitzung': JSON.stringify({ ...gespeichert, stand: Date.now(), sitz: { ...gespeichert.sitz, ...sitz, start: 1000 } }) });
  s1.elemente.sLos.onclick();
  assert.equal(s1.T.teamCp(), 130);
});

test('121: im Setup gibt es keine Checkpoint-Plus/Minus mehr; Konto bekommt und liefert nur den Highscore', opt, () => {
  assert.doesNotMatch(html, /sp-cp|data-cp|aria-label="Checkpoint (minus|plus)/);
  assert.doesNotMatch(html, /profilSpeichern\([^)]*cp:/);
  assert.doesNotMatch(html, /ergebnis:\(p,i,ws,fort\)=>Object\.assign\(VOR\.cp/);
  assert.doesNotMatch(html, /d\.cp/);
  assert.doesNotMatch(html, /profile:D\.profile\.map\(p=>\(\{ name:p\.name, high:p\.high\|\|0, cp/);
});

test('121: Erklärtext nennt „Checkpoint startet bei 121“, kein „anfangs 121“ mehr', () => {
  assert.match(html, /Der Checkpoint startet bei 121\./);
  assert.doesNotMatch(html, /anfangs 121/);
});

test('61 bleibt die exakte Kopie von 121', () => {
  assert.equal(lies('61.html'), html);
});
