// Reload of a game whose last dart is thrown and waits for OK: the stored state is a finished game. After loading it the page must
// ask for the end again; without that the next dart lands on the finished lane and the result (and the winner) can change.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { ladeSpuren } from './seite-spuren.mjs';

const MISS = { n: 0, m: 0 };
const double = (n) => ({ n, m: 2 });
const LANES = 20;
const SPIELSTAND = readFileSync(new URL('../../assets/spielstand.js', import.meta.url), 'utf8');
const mitSpielstand = (fenster) => vm.runInContext(SPIELSTAND, fenster, { filename: 'assets/spielstand.js' });

const SPIELE = {
  bobs27: { datei: 'bobs27.html', ablage: 'tjbobs27.v1', einstAblage: 'tjbobs27.einst', einst: { bull: 0, aus: 'unter' }, letzterDart: 2, wuerfe: (n) => [double(n), MISS, MISS] },
  doppelrunde: { datei: 'doppelrunde.html', ablage: 'tjdoppel.v1', einstAblage: 'tjdoppel.einst', einst: { folge: 'reihe', darts: 3, bull: 0, modus: 'zusammen' }, letzterDart: 1, wuerfe: (n) => [double(n)] },
};

// speicherZusatz given: the page is loaded with the stored game and restores it itself (no press on the start button).
function lade(def, speicherZusatz) {
  return ladeSpuren({ ...def, spieler: 1, next: () => 0.5, vorher: mitSpielstand, speicherZusatz, ohneStart: !!speicherZusatz });
}

// Plays every lane to its last dart (the page then waits for OK). The page does not save while it waits for OK, so the stored
// state is the one before the last dart. A finished state as an older page stored it (after correction, OK, UNDO at the end)
// is built from it: the lanes, the visit and the list of doubles of the finished game.
function bisZumEnde(def) {
  const seite = lade(def), T = seite.T;
  for (let n = 1; n <= LANES; n++) {
    for (const d of def.wuerfe(n)) T.dart({ ...d });
    if (n < LANES && (def.letzterDart === 2 || n % 3 === 0)) seite.klick('btnNext');
  }
  assert.equal(T.endeWartet, true, 'the page waits for OK after the last dart');
  return seite;
}

function fertigGespeichert(seite, name) {
  const schluessel = `od-spiel-v1-${name}`, eintrag = JSON.parse(seite.fenster.localStorage.getItem(schluessel));
  const T = seite.T;
  Object.assign(eintrag.state, { sp: JSON.parse(JSON.stringify(T.SP)), g: JSON.parse(JSON.stringify(T.G)), folge: JSON.parse(JSON.stringify(T.FOLGE)) });
  return { [schluessel]: JSON.stringify(eintrag) };
}

for (const [name, def] of Object.entries(SPIELE)) {
  test(`${name}: a game stored at its end asks for OK again after the reload, a dart then confirms and books nothing`, () => {
    const alt = bisZumEnde(def);
    const neu = lade(def, fertigGespeichert(alt, name)), T = neu.T;
    assert.equal(T.spielLaeuft, true, 'the stored game is restored');
    assert.equal(T.endeWartet, true, 'the end question is back after the reload');
    const vorher = JSON.stringify(T.SP);
    T.dart({ ...MISS });
    assert.equal(JSON.stringify(T.SP), vorher, 'the dart after the reload is not booked on the finished lane');
    assert.equal(T.spielVorbei, true, 'the dart confirmed the end');
  });

  test(`${name}: a game stored at its end ends with OK after the reload`, () => {
    const alt = bisZumEnde(def);
    const neu = lade(def, fertigGespeichert(alt, name));
    neu.klick('btnNext');
    assert.equal(neu.T.spielVorbei, true);
  });
}
