// Korrektur: Man kann mehrere Darts nacheinander korrigieren. Das Band (bzw. die Check-/Bust-Abfrage) kommt erst nach OK, nicht nach der ersten Korrektur.
// Hänger: „Aufnahme fertig“ bei leerer Aufnahme (erster Dart daneben, Kamera erkennt ihn nicht) bucht drei Fehlwürfe und gibt weiter.
// Geprüft wird der echte Seitencode jeder Seite mit externer Erkennung (tests/seite-lauf.mjs, Attrappen-DOM).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { htmlDateien, lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const SEITEN = htmlDateien().filter((n) => lies(n).includes('function bmGezogen'));
const MIT_KORREKTUR = SEITEN.filter((n) => n !== 'killer.html');   // Killer beginnt mit der Auslosung; dort ist der Ablauf in killer-wuerfe.test.mjs
const ENDE = `\n;globalThis.__T={ get G(){return G}, set G(v){G=v}, dart, aufnahmeEnde, korrigieren, P, get korrIdx(){return korrIdx}, set korrIdx(v){korrIdx=v},
  get korrOffen(){return typeof korrOffen==='undefined'?undefined:korrOffen}, korrOk: typeof korrOk==='function'?korrOk:null, get meldung(){return meldung}, set meldung(v){meldung=v},
  sitzung: typeof sitzung==='function'?sitzung:null, get WUERFE(){return typeof WUERFE==='undefined'?null:WUERFE}, get TW(){return typeof TW==='undefined'?null:TW} };`;

function start(datei) {
  const speicher = datei === 'random.html' ? { 'tjrandom.einst': JSON.stringify({ v: 3, modus: 'zusammen', modusV: 3 }) } : {};
  const s = ladeSeite({ datei, pfad: '/' + datei.replace('.html', ''), ende: ENDE, elemente: { stat: element({ hidden: true }) }, speicher });
  s.elemente.sLos.onclick();
  const arten = [];
  const alt = s.T.meldung; s.T.meldung = (art, ...r) => { arten.push(art); return alt(art, ...r); };
  return { s, T: s.T, arten };
}
const nWuerfe = (T) => (T.sitzung ? T.sitzung().wuerfe : (T.WUERFE || T.TW)).length;

for (const datei of SEITEN) {
  test(`${datei}: „Aufnahme fertig“ bei leerer Aufnahme bucht 3 Fehlwürfe und gibt weiter (Hänger)`, opt, () => {
    const { s, T } = start(datei);
    const vorher = T.G.aufnahme;
    assert.equal(vorher.length, 0);
    assert.equal(s.klick('btnNext'), true);
    assert.notEqual(T.G.aufnahme, vorher, 'die Aufnahme ist beendet, der Nächste (bzw. dieselbe Person neu) ist dran');
    assert.equal(nWuerfe(T), 3, 'drei Fehlwürfe gebucht');
  });
}

for (const datei of MIT_KORREKTUR) {
  test(`${datei}: nach der Korrektur bleibt der Modus offen, Band erst nach OK, mehrere Darts korrigierbar`, opt, () => {
    const { T, arten } = start(datei);
    for (let i = 0; i < 3; i++) T.dart({ n: 1, m: 1 });
    arten.length = 0;
    const laenge = T.G.aufnahme.length;
    assert.equal(T.korrOffen, false);
    T.korrigieren(0, { n: 2, m: 1 });
    assert.equal(T.korrOffen, true, 'Korrekturmodus bleibt offen');
    assert.deepEqual(arten, [], 'kein Band über der Scheibe während der Korrektur: Dart-Felder und Scheibe bleiben frei');
    T.dart({ n: 5, m: 1 });
    assert.equal(T.G.aufnahme.length, laenge, 'solange der Modus offen ist, zählt kein neuer Dart');
    T.korrigieren(1, { n: 3, m: 1 });
    assert.equal(T.korrOffen, true, 'ein zweiter Dart ist korrigierbar');
    assert.equal(T.G.aufnahme[0].n, 2); assert.equal(T.G.aufnahme[1].n, 3);
    assert.ok(!arten.some((a) => a === 'aufn' || a === 'ok' || a === 'bust'), 'vor OK kein Band, keine Check-/Bust-Abfrage');
    T.korrOk();
    assert.equal(T.korrOffen, false, 'OK beendet die Korrektur');
    assert.ok(arten.includes('aufn') || arten.includes('maxi') || ['100darts.html', 'halveit.html', 't20.html', 'bobs27.html', 'doppelrunde.html'].includes(datei), `nach OK kommt das Band (${arten})`);
  });
}

for (const datei of ['x01.html', '61.html', '121.html', 'leiter170.html', 'random.html']) {
  for (const [art, feld] of [['check', { n: 20, m: 2 }], ['bust', { n: 20, m: 3 }]]) {
    test(`${datei}: ${art === 'check' ? 'Check' : 'Bust'} durch Korrektur wird erst nach OK abgefragt (Game shot erst dann)`, opt, () => {
      const { T, arten } = start(datei);
      const g = T.G; g.rest = g.startRest = 40;   // Rest 40: D20 ist der Check, T20 ein Bust
      for (let i = 0; i < 3; i++) T.dart({ n: 1, m: 1 });
      assert.ok(!g.offen, 'drei Einser: keine Abfrage');
      arten.length = 0;
      T.korrigieren(0, feld);
      assert.equal(T.korrOffen, true);
      assert.ok(!T.G.offen && !arten.includes('ok') && !arten.includes('bust'), 'vor OK keine Abfrage');
      T.korrOk();
      assert.ok(T.G.offen && T.G.offen.art === art || (art === 'bust' && T.G.offen), `nach OK steht die ${art}-Abfrage`);
    });
  }
}

for (const datei of MIT_KORREKTUR) {
  test(`${datei}: Korrekturmodus zeigt Hinweis und OK-Knopf statt Band`, opt, () => {
    const html = lies(datei);
    assert.match(html, /body\.korrmodus \.weg::after\{content:var\(--korr-hint/, 'Hinweis steht in der Zeile des Checkout-Wegs');
    assert.match(html, /body\.korrmodus \.wurf:has\(b:not\(:empty\)\)\{box-shadow/, 'Dart-Felder sind als antippbar hervorgehoben');
    assert.match(html, /function korrBand\(\)\{ meldungWeg\(\); korrModus\(true\) \}/, 'kein Band');
    assert.match(html, /n\.innerHTML=Sprache\.t\('OK'\)/, 'btnNext heißt im Korrekturmodus OK');
    assert.doesNotMatch(html, /meldung\('korr'/);
  });
}
