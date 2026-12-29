// A reload gives back the state the page showed, when the input came through the BUTTONS (UNDO and OK), not through the functions.
// The pages 121, 61, leiter170 and random keep the game in the browser (assets/spielstand.js); a button that calls the unwrapped
// function would skip the save. The real page code runs in the stub DOM (tests/seite-lauf.mjs); a second load with the same
// localStorage is the reload.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const SEITEN = ['121', '61', 'leiter170', 'random'];
const NAMEN = ['G', 'GR', 'dranIdx', 'rundeNr', 'UNDO', 'SITZ', 'VOR', 'gesperrt', 'spielLaeuft'];
const ENDE = `\n;globalThis.__T={ dart, get runde(){return runde}, get EINST(){return EINST}, get G(){return G}, get gesperrt(){return gesperrt},
  snap(){ const o={}; for(const n of ${JSON.stringify(NAMEN)}){ try{ o[n]=eval(n) }catch(e){} }
    try{ o.runde=runde.map(p=>{ const c={}; for(const k of Object.keys(p)) if(k!=='profil') c[k]=p[k]; return c }) }catch(e){}
    return JSON.parse(JSON.stringify(o)) } };`;
// The clock stands still, so two runs of the same game write identical timestamps.
class FesteZeit extends Date { static now() { return 1.8e12; } }
const SPIELSTAND_JS = lies('assets/spielstand.js');

function lade(seite, speicher = {}) {
  return ladeSeite({ datei: `${seite}.html`, pfad: `/${seite}`, speicher, ende: ENDE, elemente: { stat: element({ hidden: true }) }, fenster: { Date: FesteZeit },
    vorher: (f) => { vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }); } });
}
// plus: the step after a check (121 and 61 climb by it).
function starte(seite, einst = {}) {
  const s = lade(seite);
  Object.assign(s.T.EINST, einst);
  if (['zusammen', 'gegen'].includes(s.T.EINST.modus)) s.T.EINST.modus = 'zusammen';
  s.elemente.sLos.onclick();
  return s;
}
const knopf = (s, id) => s.elemente[id].onclick();
const nachLaden = (s, seite) => lade(seite, s.ls);

// Darts that check the target z in at most three darts: the first combination found, last dart a double.
const BRETT = [];
for (let n = 1; n <= 20; n++) for (let m = 1; m <= 3; m++) BRETT.push({ n, m });
BRETT.push({ n: 25, m: 1 }, { n: 25, m: 2 });
const wert = (d) => d.n * d.m;
function dreiDarts(z) {
  for (const a of BRETT) for (const b of BRETT) for (const c of BRETT.filter((d) => d.m === 2)) if (wert(a) + wert(b) + wert(c) === z) return [a, b, c];
  throw new Error(`no check of ${z} in three darts`);
}
const WURF = (d) => ({ ...d, x: 0, y: -100 });

for (const seite of SEITEN) {
  test(`${seite}: after a dart and the UNDO button the reload gives the state the page showed`, opt, () => {
    const s = starte(seite);
    s.T.dart(WURF({ n: 20, m: 1 }));
    s.T.dart(WURF({ n: 5, m: 1 }));
    const nachDart = s.T.snap();
    knopf(s, 'btnUndo');
    const vorher = s.T.snap();
    assert.notDeepEqual(vorher, nachDart, 'UNDO took a dart back');
    assert.deepEqual(nachLaden(s, seite).T.snap(), vorher);
  });

  test(`${seite}: after a check and the OK button the reload gives the state the page showed`, opt, () => {
    const leiter = seite === 'leiter170' || seite === 'random';
    // random draws its number from the range: a range of one number makes the draw certain.
    const s = starte(seite, seite === 'random' ? { von: 2, bis: 2, nurCheck: 0 } : leiter ? { von: 2, bis: 4, nurCheck: 0 } : {});
    const darts = leiter ? [{ n: 1, m: 2 }] : dreiDarts(s.T.G.ziel);
    for (const d of darts) s.T.dart(WURF(d));
    assert.equal(s.T.gesperrt, true, 'the check opens the question');
    knopf(s, 'btnNext');
    const vorher = s.T.snap();
    assert.deepEqual(nachLaden(s, seite).T.snap(), vorher);
  });
}

for (const seite of ['121', '61']) {
  test(`${seite}: a reload exactly at the target 170 gives the same target and the same state`, opt, () => {
    const s = starte(seite, { plus: 10 });
    for (let i = 0; i < 20 && s.T.G.ziel !== 170; i++) {
      for (const d of dreiDarts(s.T.G.ziel)) s.T.dart(WURF(d));
      knopf(s, 'btnNext');
    }
    assert.equal(s.T.G.ziel, 170, 'the game reaches the target 170');
    const vorher = s.T.snap();
    const b = nachLaden(s, seite);
    assert.deepEqual(b.T.snap(), vorher);
    assert.equal(b.T.G.ziel, 170);
  });
}
