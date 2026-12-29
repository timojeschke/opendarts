// Dart picker for cricket games, same idea as lenker-x01.mjs: it reads the model state to aim and a mode changes the odds.
import { MISS } from './darts.mjs';
import { pick, chance } from './zufall.mjs';
import { CRICKET_ZAHLEN } from './konfig.mjs';
import { planDart } from './plan-cricket.mjs';

// Modes in the order of the slots: the plan modes get many slots because they are the only way to the rare endings of C-11.
export const MODI_CRICKET = ['knapp', 'fehl', 'tot', 'ueber', 'bull', ...Array(11).fill('limit'), ...Array(8).fill('gleich'), ...Array(32).fill('plan')];

// pRing: odds for [single, double, treble]; pScore: aim at a closed number an opponent has open; pFeld: a non-cricket field.
const BASIS = { pMiss: 0.1, pFeld: 0.1, ring: [0.45, 0.2, 0.35], pScore: 0.35, fehlStart: 0 };
const MODUS = {
  frei: {},
  knapp: { pMiss: 0.03, pFeld: 0.02, ring: [0.2, 0.2, 0.6], pScore: 0.15 },
  fehl: { pMiss: 0.6, pFeld: 0.1, ring: [1, 0, 0], pScore: 0 },
  tot: { pMiss: 0.05, pFeld: 0.03, ring: [0.3, 0.2, 0.5], pScore: 0 },
  ueber: { pMiss: 0.03, pFeld: 0.02, ring: [0.1, 0.1, 0.8], pScore: 0.3 },
  bull: { pMiss: 0.05, pFeld: 0.03, ring: [0.3, 0.3, 0.4], pScore: 0.2 },
  limit: { pMiss: 0.82, pFeld: 0.05, ring: [1, 0, 0], pScore: 0 },
  gleich: { pMiss: 1, pFeld: 0, ring: [1, 0, 0], pScore: 0 },
  plan: {},
};

function ringWahl(next, gewichte, bull) {
  const u = next();
  const m = u < gewichte[0] ? 1 : u < gewichte[0] + gewichte[1] ? 2 : 3;
  return bull ? Math.min(2, m === 3 ? 2 : m) : m;
}

export function waehleCricket(ctx) {
  const { z, next, modus, darts } = ctx;
  if (modus === 'plan') {
    const geplant = planDart(ctx.cfg.plan, ctx.cfg.players, z);
    if (geplant !== undefined) return geplant;   // null: the visit of the plan is done
  }
  const o = { ...BASIS, ...MODUS[modus] };
  const p = z.turn;
  const marks = (q, zahl) => z.marks[q][zahl];
  if (chance(next, o.pMiss)) return { ...MISS };
  if (chance(next, o.pFeld)) return { n: 1 + Math.floor(next() * 14), m: 1 + Math.floor(next() * 3) };
  const offen = CRICKET_ZAHLEN.filter((zahl) => marks(p, zahl) < 3);
  const scoring = CRICKET_ZAHLEN.filter((zahl) => marks(p, zahl) >= 3 && z.marks.some((_, q) => q !== p && marks(q, zahl) < 3));
  let ziel;
  // "tot" aims only at 20 for a while so a number is closed by everyone (dead) and points stop; then the game must be able to end.
  if (modus === 'tot' && darts < 80) ziel = 20;
  else if (modus === 'bull' && chance(next, 0.6)) ziel = 25;
  else if (modus === 'ueber' && offen.some((zahl) => marks(p, zahl) > 0) && chance(next, 0.8)) ziel = pick(next, offen.filter((zahl) => marks(p, zahl) > 0));
  else if (scoring.length && chance(next, o.pScore)) ziel = pick(next, scoring);
  else if (offen.length) ziel = pick(next, offen);
  else ziel = pick(next, CRICKET_ZAHLEN);
  return { n: ziel, m: ringWahl(next, o.ring, ziel === 25) };
}
