// Shared by the page tests of BACK and corrections: the real page in the stub-DOM harness (tests/seite-lauf.mjs) with the state the tests read.
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';

const SPIELSTAND_JS = lies('assets/spielstand.js');
export const ENDE = `\n;globalThis.__T={ get G(){return G}, get runde(){return runde}, get dranIdx(){return dranIdx}, set dranIdx(v){dranIdx=v}, set AUSLOS(v){ if(typeof AUSLOS!=='undefined') AUSLOS=v },
  zurueck, dart, korrigieren, stand, botStopp, set BOTS(v){BOTS=v}, get GS(){return typeof GS==='undefined'?null:GS}, get sieger(){return sieger}, get korrOffen(){return korrOffen},
  get gesperrt(){return gesperrt}, get botHalt(){return botHalt}, get EINST(){return EINST}, get spielLaeuft(){return spielLaeuft},
  get TW(){return typeof TW==='undefined'?null:TW}, get WUERFE(){return typeof WUERFE==='undefined'?null:WUERFE} };`;

export const A = { n: 1, m: 1, x: 10, y: -90 }, B = { n: 5, m: 1, x: -30, y: -80 }, C = { n: 20, m: 3, x: 2, y: -130 }, D = { n: 19, m: 1, x: 1, y: 100 };
export const nm = (liste) => Array.from(liste, (d) => `${d.n}x${d.m}`);

// bots: number of bots next to the human; speicher: localStorage of an earlier load (a page reload)
export function start(page, { bots = 1, speicher = {}, ohneStart = false } = {}) {
  const s = ladeSeite({ datei: `${page}.html`, pfad: `/${page}`, ende: ENDE, speicher, elemente: { stat: element({ hidden: true }) },
    vorher: (f) => vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' }) });
  const T = s.T;
  if (!ohneStart) {
    for (let i = 0; i < bots; i++) s.elemente.sBot.onclick();   // the + BOT button of the setup dialog
    s.elemente.sLos.onclick();
    T.AUSLOS = null; T.botStopp();
    // Killer draws the numbers at random; fixed ones keep the darts A to D away from every seat's own number
    if (page === 'killer') T.runde.forEach((p, i) => { p.zahl = [3, 4, 6, 7, 8, 9, 10, 11][i]; });
  }
  return { s, T };
}
export const wuerfe = (T) => (T.TW || T.WUERFE).length;
// Everything BACK has to bring back: state of the seats, throw list, darts of the visit
export const bild = (T) => JSON.stringify({ stand: T.stand(), wuerfe: wuerfe(T), aufnahme: nm(T.G.aufnahme) });
export const wirf = (T, ...liste) => liste.forEach((f) => T.dart({ ...f }));
// A correction as the player makes it: tap the dart, tap the new field, then OK
export const korrigiere = (s, T, i, f) => { T.korrigieren(i, { ...f }); s.klick('btnNext'); };
