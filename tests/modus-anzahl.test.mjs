// ZUSAMMEN/GEGENEINANDER nur mit mindestens zwei Mitspielern: „zusammen und gegeneinander macht ja auch nur Sinn, wenn mehr als ein Spieler da ist.“
// Allein gilt ZUSAMMEN (Einzelspiel); die Wahl für mehrere Spieler bleibt erhalten und kommt mit dem zweiten Spieler zurück.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const MIT_WAHL = ['100darts', 't20', 'leiter170', 'random', 'doppelrunde'];
const ENDE = `\n;globalThis.__T={ get EINST(){return EINST}, get D(){return D}, get BOTS(){return BOTS}, setupZeigen, neuerBot, einstSpeichern };`;

function start(seite, modus, spieler) {
  const abschnitt = element({});
  const s = ladeSeite({ datei: seite + '.html', pfad: '/' + seite, ende: ENDE, elemente: { sModus: element({ parentElement: abschnitt }) } });
  const T = s.T;
  T.D.mit.splice(0, T.D.mit.length, ...Array.from({ length: Math.max(spieler, 2) }, (_, i) => i));
  while (T.D.profile.length < 2) T.D.profile.push({ name: 'Spieler ' + (T.D.profile.length + 1) });
  T.setupZeigen(); T.EINST.modus = modus;
  T.D.mit.splice(spieler);
  T.setupZeigen();
  return { s, T, abschnitt };
}

for (const seite of MIT_WAHL) {
  test(`${seite}: allein keine Moduswahl, intern ZUSAMMEN, Start nicht gesperrt`, opt, () => {
    for (const gespeichert of ['gegen', 'zusammen']) {
      const { s, T, abschnitt } = start(seite, gespeichert, 1);
      assert.equal(abschnitt.hidden, true, 'Auswahl ausgeblendet');
      assert.equal(T.EINST.modus, 'zusammen');
      assert.equal(s.elemente.sLos.disabled, false, 'Start frei');
      assert.equal(s.elemente.sHinweis.textContent, '');
    }
  });

  test(`${seite}: mit zweitem Spieler oder Bot erscheint die Wahl, die frühere Wahl kommt zurück`, opt, () => {
    const { T, abschnitt } = start(seite, 'gegen', 1);
    T.D.mit.push(1); T.setupZeigen();
    assert.equal(abschnitt.hidden, false);
    assert.equal(T.EINST.modus, 'gegen', 'Wahl GEGENEINANDER wiederhergestellt');
    T.D.mit.pop(); T.setupZeigen();
    assert.equal(abschnitt.hidden, true);
    T.BOTS.push(T.neuerBot(50)); T.EINST.modus = 'gegen'; T.setupZeigen();
    assert.equal(abschnitt.hidden, false, 'ein Bot zählt als Mitspieler');
  });

  test(`${seite}: die Wahl ZUSAMMEN mit zwei Spielern bleibt ZUSAMMEN`, opt, () => {
    const { T, abschnitt } = start(seite, 'zusammen', 2);
    assert.equal(abschnitt.hidden, false);
    assert.equal(T.EINST.modus, 'zusammen');
  });

  test(`${seite}: gespeichert wird die Wahl für mehrere Spieler, nicht der Allein-Standard`, opt, () => {
    const { s, T } = start(seite, 'gegen', 1);
    T.einstSpeichern();
    assert.ok(Object.values(s.ls).some((v) => v.includes('"modus":"gegen"')), 'GEGENEINANDER bleibt im Speicher');
    assert.equal(T.EINST.modus, 'zusammen', 'im Spiel gilt allein ZUSAMMEN');
  });
}

for (const seite of ['leiter170', 'random', 'doppelrunde', 'bobs27']) {
  test(`${seite}: die Anzeige im Spiel nennt allein weder ZUSAMMEN noch GEGENEINANDER`, opt, () => {
    const quelle = lies(seite + '.html');
    const zeile = quelle.split('\n').find((l) => l.includes("'GEGENEINANDER':'ZUSAMMEN'") && l.includes('pSub'));
    assert.ok(zeile, 'pSub-Zeile gefunden');
    assert.match(zeile, /runde\.length<2\?/, 'bei einem Spieler fällt der Modus weg');
  });
}

for (const seite of ['100darts', 't20']) {
  test(`${seite}: die Kopfzeile zeigt allein SOLO, auch bei gespeichertem GEGENEINANDER`, opt, () => {
    assert.match(lies(seite + '.html'), /const modusTxt=\(\)=>(?:Sprache\.t\()?runde\.length<2\?(?:Sprache\.t\('SOLO'\)|'SOLO'):/);
  });
}

// Erklärtext im Startfenster: allein steht dort kein „wechseln sich ab“, „Alle spielen“ und kein Sieger.
const ABWECHSELN = /wechseln sich/;
for (const seite of [...MIT_WAHL, 'bobs27']) {
  test(`${seite}: Erklärtext allein ohne Abwechseln und Sieger, mit zwei Spielern unverändert`, opt, () => {
    const allein = start(seite, seite === 'bobs27' ? 'gegen' : 'zusammen', 1).s.elemente.sErkl.textContent;
    assert.ok(allein.length > 40, 'Erklärtext vorhanden');
    assert.doesNotMatch(allein, ABWECHSELN);
    assert.doesNotMatch(allein, /Alle (spielen|klettern)|Die Spieler|Es gewinnt|Jeder spielt für sich/);
    const zu_zweit = start(seite, seite === 'bobs27' ? 'gegen' : 'zusammen', 2).s.elemente.sErkl.textContent;
    if (seite === 'bobs27') assert.match(zu_zweit, /Es gewinnt, wer am Ende/);
    else assert.match(zu_zweit, ABWECHSELN);
    assert.ok(zu_zweit.length > allein.length, 'der Satz fehlt nur allein');
  });
}
test('random: allein bleibt die Dartzahl im Erklärtext', opt, () => {
  assert.match(start('random', 'zusammen', 1).s.elemente.sErkl.textContent, /Du hast standardmäßig 30 Darts\./);
});

test('Startfenster: der Abschnitt vor „Spiel starten“ hat keine eigene Trennlinie, die Fußleiste liefert sie', () => {
  assert.match(lies('assets/vollbild.css'), /#setup \.inhalt>\.abschnitt:has\(\+\.los\)\{border-bottom:0\}/);
});
