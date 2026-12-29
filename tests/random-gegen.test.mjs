// Logic test for random.html, AGAINST EACH OTHER mode: take turns after every turn, one shared number per round.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, lies } from './hilfe.mjs';

const html = lies('random.html');
const code = inlineSkripte(html).map((s) => s.code).join('\n');
const quelle = `let runde=[], dranIdx=0, G=null, GR=null, modus='gegen'; const E=()=>({ modus }), PS=new Map(), pStat=(p)=>{ if(!PS.has(p)) PS.set(p,{ vers:0, darts:0, serie:2 }); return PS.get(p) };
${funktion(code, 'neuesSpiel')}\n${funktion(code, 'rundeStarten')}\n${funktion(code, 'naechster')}\n${funktion(code, 'legVerloren')}
({ start(n,ziel,dran){ runde=Array.from({length:n},(_,i)=>({name:'S'+i})); dranIdx=dran||0; rundeStarten(ziel) },
   dran(i){ dranIdx=i; G=GR[i] }, naechster, legVerloren, stat:(i)=>pStat(runde[i]), ist:()=>({ dranIdx, G, GR }), modus(m){ modus=m } })`;
const C = vm.runInNewContext(quelle);

test('Eine gemeinsame Zahl, je Spieler ein eigenes Spiel mit eigenem Rest und Dartkonto', () => {
  C.start(3, 97);
  const { GR, G } = C.ist();
  assert.equal(GR.length, 3);
  assert.deepEqual(Array.from(GR, (g) => g.ziel), [97, 97, 97]);
  assert.equal(new Set(GR).size, 3, 'drei getrennte Spiele');
  assert.equal(G, GR[0], 'G ist das Spiel des Spielers, der dran ist');
});

test('Reihum: nach Spieler 1 ist Spieler 2 dran, danach wieder Spieler 1', () => {
  C.start(2, 97);
  assert.equal(C.naechster(), 1);
  C.dran(1);
  assert.equal(C.naechster(), 0);
});

test('Fertige Spieler werden übersprungen, ohne Rest keiner mehr (neue Runde)', () => {
  C.start(3, 97);
  C.ist().GR[1].fertig = true;
  assert.equal(C.naechster(), 2, 'Spieler 2 ist fertig, weiter mit Spieler 3');
  C.dran(2);
  assert.equal(C.naechster(), 0);
  C.ist().GR[0].fertig = true;
  assert.equal(C.naechster(), null, 'nur der Werfer selbst übrig: kein Wechsel');
});

test('Check gewinnt das Leg: die anderen haben die Zahl verloren, keiner wirft mehr darauf', () => {
  C.start(3, 140);
  C.ist().GR[1].benutzt = 6; C.ist().GR[2].benutzt = 3; C.ist().GR[2].fertig = true;
  C.ist().GR[0].fertig = true;
  C.legVerloren();
  assert.equal(C.naechster(), null, 'neue Zahl statt weiterwerfen');
  assert.deepEqual({ ...C.stat(1) }, { vers: 1, darts: 6, serie: 0 }, 'Verlierer: Versuch und Darts gezählt, Serie weg');
  assert.equal(C.stat(2).vers, 0, 'wer schon fertig war, zählt nicht doppelt');
});

test('Start der Runde bei einem anderen Spieler: Reihenfolge läuft von dort weiter', () => {
  C.start(3, 61, 2);
  assert.equal(C.ist().G, C.ist().GR[2]);
  assert.equal(C.naechster(), 0);
});

test('ZUSAMMEN: kein eigenes Spiel je Spieler', () => {
  C.modus('zusammen');
  C.start(2, 97);
  assert.equal(C.ist().GR, null);
  assert.equal(C.naechster(), null);
  C.modus('gegen');
});

test('random.html: Aufnahme wechselt im Modus gegen den Spieler, Ergebnis geht reihum und rotiert den Beginn', () => {
  const ende = funktion(code, 'aufnahmeEnde');
  assert.match(ende, /if\(E\(\)\.modus==='gegen'\)\{ const n=naechster\(\); if\(n!=null\)\{ dranIdx=n; G=GR\[n\]; w=true \} \} else w=wechsel\(\);/);
  const erg = funktion(code, 'ergebnis');
  assert.match(erg, /s\.fertig=true; if\(gegen&&ok\) legVerloren\(\); const nx=gegen\?naechster\(\):null, neueRunde=gegen\?nx==null:true;/);
  assert.match(erg, /rundeStart=\(rundeStart\+1\)%runde\.length; dranIdx=rundeStart; rundeStarten\(zufall\(\)\)/);
  assert.match(erg, /dranIdx=nx; G=GR\[nx\]/);
  assert.doesNotMatch(erg, /neuesSpiel\(neueRunde\?zufall\(\):G\.ziel\)/, 'keine alte Ziel-Übernahme nach dem Spieler mehr');
});

test('random.html: Rückgängig sichert und stellt alle Spiele der Runde wieder her', () => {
  assert.match(funktion(code, 'snap'), /gr:GR/);
  assert.match(funktion(code, 'zurueck'), /GR=z\.gr\|\|null; G=GR\?GR\[z\.dran\]:z\.g;/);
});

test('random.html: Erklärtext nennt die neue Reihenfolge', () => {
  const m = html.match(/gegen:(?:Sprache\.t\()?'([^']*)'/);
  assert.match(m[1], /wechseln sich nach jeder Aufnahme ab/);
  assert.match(m[1], /Wer zuerst checkt, gewinnt die Zahl wie ein Leg/);
});
