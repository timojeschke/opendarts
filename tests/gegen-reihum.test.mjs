// Logic test for the AGAINST EACH OTHER mode on the pages with multiple turns per attempt: take turns after every turn.
// leiter170.html was rebuilt; 100darts, t20, halveit, bobs27 and doppelrunde already switch after every turn.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { funktion, inlineSkripte, lies } from './hilfe.mjs';

const html = lies('leiter170.html');
const code = inlineSkripte(html).map((s) => s.code).join('\n');

// aufnahmeEnde and naechsterGegen run in the vm; display, sound and camera are dummies.
const quelle = `let runde=[], dranIdx=0, rundeNr=1, spielVorbei=false, gesperrt=false, G=null, GR=null, modus='gegen', log=[], spaeterTimer=[];
const PS=new Map(); const E=()=>({ modus, von:61, bis:170, nurCheck:0, darts:9 });
function pStat(p){ if(!PS.has(p)) PS.set(p,{ sprosse:61, fertig:false }); return PS.get(p) }
const startSprosse=()=>61, dartsMax=()=>9, P=()=>runde[dranIdx], korrAus=()=>{}, sage=()=>{}, zahlWort=String, meldungWeg=()=>{}, anzeige=String,
  snap=()=>{}, frageErneut=()=>{}, frageStellen=()=>{}, kameraAktiv=()=>false, kamWuerfe=0, ansage=()=>{}, nameWechsel=()=>log.push('name'), zeigen=()=>{},
  nochMoeglich=()=>true, ergebnis=()=>log.push('ergebnis'), spielEnde=()=>log.push('ende'), bestwerteMerken=()=>{}, setTimeout=(f)=>f();
function wechsel(){ if(runde.length<2) return false; dranIdx=(dranIdx+1)%runde.length; return true }
${funktion(code, 'neuesSpiel')}\n${funktion(code, 'spiel')}\n${funktion(code, 'versucheStarten')}\n${funktion(code, 'naechsterGegen')}\n${funktion(code, 'aufnahmeEnde')}\n${funktion(code, 'spielGewonnen')}
({ start(n,m){ modus=m||'gegen'; PS.clear(); log=[]; spielVorbei=false; rundeNr=1; dranIdx=0; runde=Array.from({length:n},(_,i)=>({name:'S'+i})); versucheStarten() },
   wirf(darts){ const s=G; s.aufnahme=darts.slice(); s.benutzt+=darts.length; s.rest-=darts.reduce((a,b)=>a+b,0) },
   ende(){ aufnahmeEnde(false) }, fertig(i){ pStat(runde[i]).fertig=true }, naechsterGegen,
   ist:()=>({ dranIdx, rundeNr, G, GR, log, spielVorbei }) })`;
const C = vm.runInNewContext(quelle);

test('GEGENEINANDER: je Spieler ein eigener Versuch auf der eigenen Sprosse', () => {
  C.start(3);
  const { GR, G } = C.ist();
  assert.equal(GR.length, 3);
  assert.equal(new Set(GR).size, 3);
  assert.equal(G, GR[0]);
});

test('Nach jeder Aufnahme ist der nächste Spieler dran, danach wieder Spieler 1, Rest bleibt je Spieler erhalten', () => {
  C.start(2);
  C.wirf([20, 20, 20]); C.ende();
  let z = C.ist();
  assert.equal(z.dranIdx, 1, 'nach Aufnahme 1 ist Spieler 2 dran');
  assert.equal(z.G, z.GR[1]);
  assert.equal(z.GR[0].rest, 1, 'Spieler 1 hat seinen Rest behalten (61 - 60)');
  assert.equal(z.GR[1].rest, 61);
  C.wirf([1, 1, 1]); C.ende();
  z = C.ist();
  assert.equal(z.dranIdx, 0, 'nach Aufnahme 2 wieder Spieler 1');
  assert.equal(z.rundeNr, 2, 'neue Runde, sobald die Reihenfolge wieder bei Spieler 1 ist');
  assert.equal(z.GR[0].aufnahme.length, 0, 'neue Aufnahme beginnt leer');
  assert.equal(z.GR[0].rest, 1, 'Spieler 1 wirft auf seinem Rest weiter, kein neuer Versuch');
});

test('Wer oben ist, setzt aus', () => {
  C.start(3);
  C.fertig(1);
  C.wirf([1]); C.ende();
  assert.equal(C.ist().dranIdx, 2, 'Spieler 2 ist oben und wird übersprungen');
});

test('Ist nach der vollen Runde jemand oben, endet das Spiel', () => {
  C.start(2);
  C.fertig(0);
  C.wirf([1]); C.ende();
  assert.equal(C.ist().spielVorbei, false, 'Spieler 2 ist noch in dieser Runde dran');
  C.wirf([1]); C.ende();
  const z = C.ist();
  assert.equal(z.spielVorbei, true);
  assert.deepEqual(Array.from(z.log), ['name', 'ende'], 'ein Wechsel auf Spieler 2, dann Ende ohne weiteren Wechsel');
});

test('ZUSAMMEN: unverändert, ein gemeinsamer Versuch und Wechsel nach jeder Aufnahme', () => {
  C.start(2, 'zusammen');
  assert.equal(C.ist().GR, null);
  C.wirf([1]); C.ende();
  assert.equal(C.ist().dranIdx, 1);
});

test('leiter170.html: Versuch-Ende setzt den Versuch des Spielers neu und geht reihum weiter', () => {
  const erg = funktion(code, 'ergebnis');
  assert.match(erg, /if\(GR\) GR\[start\]=neuesSpiel\(naechste\);/);
  assert.match(erg, /dranIdx=i; G=GR\?GR\[i\]:neuesSpiel\(pStat\(P\(\)\)\.sprosse\);/);
  assert.doesNotMatch(erg, /G=neuesSpiel\(pStat\(P\(\)\)\.sprosse\); gesperrt/, 'kein frischer Versuch mehr beim Spielerwechsel');
});

test('leiter170.html: Rückgängig sichert und stellt alle Versuche und die Rundenzahl wieder her', () => {
  assert.match(funktion(code, 'snap'), /rn:rundeNr, g:GR\?null:G, gr:GR/);
  assert.match(funktion(code, 'zurueck'), /GR=z\.gr\|\|null; G=GR\?GR\[z\.dran\]:z\.g;/);
});

test('leiter170.html: Start und Vorschau bauen die Versuche je Spieler', () => {
  assert.match(html, /G=null; versucheStarten\(\);/);
  assert.match(html, /if\(gegen\) versucheStarten\(\); else G=neuesSpiel\(66\);/);
});

test('leiter170.html: Erklärtext nennt den Wechsel nach jeder Aufnahme', () => {
  const m = html.match(/gegen:(?:Sprache\.t\()?'([^']*)'/);
  assert.match(m[1], /wechseln sich nach jeder Aufnahme ab/);
  assert.doesNotMatch(m[1], /wirft reihum, bis er die Sprosse checkt/);
});

// The remaining pages already switch after every turn: the switch is in aufnahmeEnde.
for (const [seite, muster] of [
  ['100darts', /dranIdx=\(dranIdx\+1\)%runde\.length/],
  ['t20', /dranIdx=\(dranIdx\+1\)%runde\.length/],
  ['halveit', /dranIdx=\(dranIdx\+1\)%runde\.length/],
  ['bobs27', /const w=wechsel\(\); G=neueAufnahme\(\)/],
  ['doppelrunde', /const w=wechsel\(\); G=neueAufnahme\(\)/],
]) {
  test(`${seite}.html: wechselt weiter nach jeder Aufnahme`, () => {
    const c = inlineSkripte(lies(`${seite}.html`)).map((s) => s.code).join('\n');
    assert.match(funktion(c, 'aufnahmeEnde'), muster);
  });
}
