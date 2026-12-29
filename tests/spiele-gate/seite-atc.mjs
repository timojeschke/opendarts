// Page adapter for atc.html (Around the Clock), same shape as seite-cricket.mjs. The state it returns has the names of the model state.
// The page draws the random target order itself; ziehungen() gives it to the model as the option "draws".
import { ladeSeite, element } from '../seite-lauf.mjs';
import { seededGlobals } from './zufall.mjs';
import { bandSieger } from './band-seite.mjs';

const ENDE = `;globalThis.__T={ get runde(){return runde}, get dranIdx(){return dranIdx}, get sieger(){return sieger}, get G(){return G}, get GS(){return GS},
  get gesperrt(){return gesperrt}, get EINST(){return EINST}, get spielLaeuft(){return spielLaeuft}, get korrOffen(){return korrOffen}, dart, zurueck, korrigieren };`;

const REIHE = { up: 'auf', down: 'ab', random: 'zufall' };
const FELD = { all: 'alle', double: 'doppel', treble: 'triple' };
const ZAHLEN = 20;
const BULL = 25;
const kopie = (d) => ({ n: d.n, m: d.m });

// Random numbers that make the page's shuffle (Fisher-Yates from the back, j = floor(r * (i + 1))) end in the given order.
export function mischZahlen(ziel) {
  const a = Array.from({ length: ZAHLEN }, (_, i) => i + 1), r = [];
  for (let i = ZAHLEN - 1; i > 0; i--) {
    const j = a.indexOf(ziel[i]);
    r.push((j + 0.5) / (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return r;
}

// opt: model options (order, bull, field, jump, players, draws). Without draws the page draws by chance from next.
export function neuesSpiel(opt, next) {
  const namen = Array.from({ length: opt.players ?? 1 }, (_, i) => `P${i + 1}`);
  let gelenkt = null;   // while the start button runs, the page's shuffle takes these numbers
  const zufall = () => (gelenkt && gelenkt.length ? gelenkt.shift() : next());
  const seite = ladeSeite({
    datei: 'atc.html', pfad: '/atc', ende: ENDE, elemente: { stat: element({ hidden: true }) },
    speicher: {
      'tjatc.v1': JSON.stringify({ mit: namen.map((_, i) => i), profile: namen.map((name) => ({ name, siege: 0 })) }),
      'tjatc.v1.einst': JSON.stringify({ reihe: REIHE[opt.order ?? 'up'], bull: opt.bull ?? 1, feld: FELD[opt.field ?? 'all'], springen: opt.jump ?? 1 }),
    },
    fenster: seededGlobals(zufall),
  });
  if (opt.order === 'random' && opt.draws) gelenkt = mischZahlen(opt.draws);
  const ok = seite.klick('sLos');
  gelenkt = null;
  if (!ok) throw new Error('start button handler missing');
  return neueSicht(seite);
}

function neueSicht(seite) {
  const T = seite.T;
  const taste = (id) => { if (!seite.klick(id)) throw new Error(`no click handler on ${id}`); };
  const ziel = (p) => T.GS.folge[p.s.pos] ?? null;
  return {
    // The numbers the page drew (without the bull at the end): the model needs them as "draws".
    ziehungen: () => T.GS.folge.filter((n) => n !== BULL),
    pruefeAufbau(opt) {
      const E = T.EINST, fehler = [];
      const soll = { reihe: REIHE[opt.order ?? 'up'], bull: opt.bull ?? 1, feld: FELD[opt.field ?? 'all'], springen: opt.jump ?? 1 };
      for (const [k, v] of Object.entries(soll)) if (String(E[k]) !== String(v)) fehler.push(`${k}: wanted ${v}, page has ${E[k]}`);
      if (T.runde.length !== (opt.players ?? 1)) fehler.push(`players: wanted ${opt.players ?? 1}, page has ${T.runde.length}`);
      if (opt.draws && T.GS.folge.slice(0, ZAHLEN).join() !== opt.draws.join()) fehler.push(`draws: wanted ${opt.draws.join()}, page has ${T.GS.folge.slice(0, ZAHLEN).join()}`);
      if (!T.spielLaeuft) fehler.push('game not running');
      return fehler;
    },
    band: bandSieger(seite),
    zustand() {
      const p = T.runde[T.dranIdx];
      return {
        targets: T.GS.folge, position: T.runde.map((x) => x.s.pos), target: ziel(p), darts: T.runde.map((x) => x.s.darts),
        visit: T.G.aufnahme.map(kopie), turn: T.dranIdx, over: !!T.sieger, winner: T.sieger ? T.runde.indexOf(T.sieger) : null,
      };
    },
    wurf(d) { T.dart(kopie(d)); },
    weiter() { taste('btnNext'); },
    zurueck() { taste('btnUndo'); },
    korrigiereOffen(i, d) { T.korrigieren(i, kopie(d)); },
    korrOk() { if (T.korrOffen) taste('btnNext'); },
  };
}
