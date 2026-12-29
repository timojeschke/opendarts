// Loads a game page in the stub-DOM harness (tests/seite-lauf.mjs), starts a game and drives the clock by hand.
import { ladeSeite, element } from './seite-lauf.mjs';

const END = `\n;globalThis.__T={ dart, korrigieren, statistikZeigen, said:[], tones:0,
  get runde(){return runde}, get D(){return D}, get seats(){return runde.map((p)=>pStat(p))}, get dran(){return dranIdx}, get rundeNr(){return rundeNr}, get G(){return typeof G==='undefined'?null:G}, get GS(){return typeof GS==='undefined'?null:GS}, get spiel(){return typeof spiel==='function'?spiel():null},
  get SP(){return typeof SP==='undefined'?null:SP}, get FOLGE(){return typeof FOLGE==='undefined'?null:FOLGE}, get EINST(){return EINST},
  get sieger(){return typeof sieger==='undefined'?null:sieger}, get vorbei(){return typeof spielVorbei!=='undefined'&&spielVorbei}, get korrOffen(){return korrOffen}, get gesperrt(){return gesperrt}, set kamWuerfe(n){ kamWuerfe=n },
  get AUSLOS(){return typeof AUSLOS==='undefined'?null:AUSLOS}, set AUSLOS(v){ if(typeof AUSLOS!=='undefined') AUSLOS=v },
  askCorrect(){ frageKorr() }, pruefeSieg(){ return pruefeSieg() }, siegHalten(t){ siegHalten(t) }, auslosWeiter(){ auslosWeiter() },
  aufnahmeEnde(){ aufnahmeEnde() }, ergebnis(ok,sofort){ ergebnis(ok,'',sofort) }, endGame(){ spielEnde(true) }, winLeg(){ legGewonnen() } };
sage=(t)=>{ __T.said.push(t) }; ton=()=>{ __T.tones++ };`;

export function load(page, { draw = false, setup = () => {}, window: extra = {}, demo = '', speicher = {}, vorher = null, start: startGame = true } = {}) {
  let id = 0;
  const timers = new Map(), band = { markup: '', added: '' };
  const erg = element({});
  const ergBand = element({ set innerHTML(v) { band.markup = v; band.added = ''; }, get innerHTML() { return band.markup; },
    insertAdjacentHTML: (where, markup) => { band.added += markup; } });
  // the previews start their game by clicking the start button
  const start = {};
  const sLos = element(Object.assign(start, { click: () => start.onclick() }));
  const s = ladeSeite({ datei: `${page}.html`, pfad: `/${page}`, suche: demo ? `?demo=${demo}` : '', speicher, vorher, ende: END, elemente: { stat: element({ hidden: true }), erg, ergBand, sLos },
    fenster: { setTimeout: (f) => { timers.set(++id, f); return id; }, clearTimeout: (i) => { timers.delete(i); }, ...extra } });
  const T = s.T;
  // the timers pending now; settle() also runs the ones they start
  const fire = () => { for (const [key, f] of [...timers]) if (timers.delete(key)) f(); };
  const settle = () => { for (let round = 0; round < 5; round++) fire(); };
  if (page === 'doppelrunde') { T.EINST.modus = 'zusammen'; T.EINST.darts = 1; }
  if (draw) T.EINST.zahlen = 'werfen';
  setup(T);
  const shown = () => erg.classList.contains('an') && !erg.classList.contains('raus');
  const markup = () => band.markup + band.added;
  if (!startGame) return { s, T, fire, settle, shown, markup };   // a page that restores its game at load
  if (!demo) s.elemente.sLos.onclick();   // a preview starts its own game
  if (!draw) T.AUSLOS = null;
  if (page === 'killer' && !draw && !demo) T.runde.forEach((p, i) => { p.zahl = 3 + i; });
  return { s, T, fire, settle, shown, markup };
}

