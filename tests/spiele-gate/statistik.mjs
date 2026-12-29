// The session statistics of a page against the rule model, the same check for every game.
// A game description supplies the model side (def.statistikSoll(modelState) => { field: values per seat }), the page adapter the page side
// (adapter.statistik() => the same). The core compares every field both sides give, after every input of S2:
//   wuerfe  the darts of the seat in the throw list of the session, in order, written '20x3'
//   darts   the darts the page has booked for the seat
//   punkte  the points the page has booked for the seat
//   aufnahmen  the number of entries of the seat in the visit list of the session
//   runde   the round counter of the page (one number, not per seat)
//   siege   the wins the page counts
// x01, cricket and killer: the rule model knows no statistics. def.bilanz keeps a ledger next to the model state (mitBilanz), so BACK
// and corrections, which the engine replays on the model, take the ledger back with them. The practice games need no ledger: their
// models keep a log in the state, which BACK and corrections take back.
// A field only one side gives is a deviation. A field neither side gives must be named in def.ohneStatistik with its reason, and a
// game without any values must be named in OHNE_STATISTIK: nothing is skipped silently, the gate prints the list.
export const STATISTIK_FELDER = ['wuerfe', 'darts', 'punkte', 'aufnahmen', 'runde', 'siege'];

// Games whose description does not supply the values yet. The reason is shown by the gate.
export const OHNE_STATISTIK = {
  atc: 'the description of atc does not supply the session values yet',
  baseball: 'the description of baseball does not supply the session values yet',
  shanghai: 'the description of shanghai does not supply the session values yet',
  // The attempt games keep no score or visit count per seat: the statistics show the throw list with thrower and check marks, the list of
  // attempts and the streak. The gate compares these as fields of the game state after every input (sitzung-felder.mjs), so a second
  // comparison through statistikSoll would read the same page data again.
  121: 'the statistics values (throw list, check marks, list of attempts, streak) are compared as fields of the game state, see sitzung-felder.mjs',
  61: 'the statistics values (throw list, check marks, list of attempts, streak) are compared as fields of the game state, see sitzung-felder.mjs',
  leiter170: 'the statistics values (throw list, check marks, list of attempts, streak) are compared as fields of the game state, see sitzung-felder.mjs',
  random: 'the statistics values (throw list, check marks, list of attempts, streak, checks and darts of checks per seat) are compared as fields of the game state, see sitzung-felder.mjs',
};

// Every value a page keeps for its statistics, by where it sits: player (values per seat), throw (an entry of the throw list),
// leglog (a row of the leg overview). verglichen: the gate compares it, as game state or with STATISTIK_FELDER. ohne: it does not;
// each group says why and names the page test that covers it, null when nothing reads the value. statistik.test.mjs keeps the
// list equal to what the page really keeps.
const X01_TEST = 'tests/x01-match-statistics.test.mjs';
export const SEITEN_FELDER = {
  x01: {
    verglichen: ['player:rest', 'player:drin', 'player:legs', 'player:sets', 'player:darts', 'player:punkte', 'throw:n', 'throw:m', 'throw:wer'],
    ohne: [
      { felder: ['player:f9Punkte', 'player:f9Darts', 'player:legAufn'], grund: 'first 9 is no rule of the game', test: X01_TEST },
      { felder: ['player:b90', 'player:b130', 'player:b170'], grund: 'classes of high visits are no rule of the game', test: X01_TEST },
      { felder: ['player:hochCo', 'player:besteLeg', 'player:legsGewonnen'], grund: 'the ledger keeps no values per leg or match', test: X01_TEST },
      { felder: ['player:legDarts', 'leglog:darts'], grund: 'the ledger does not count darts per leg', test: 'tests/bestes-leg.test.mjs' },
      { felder: ['player:aufnahmen'], grund: 'the ledger keeps no history of visits', test: X01_TEST },
      { felder: ['leglog:set', 'leglog:leg', 'leglog:sieger', 'leglog:co'], grund: 'the model keeps no leg overview', test: X01_TEST },
      { felder: ['throw:rest', 'throw:ia', 'throw:check'], grund: 'of a throw only dart and thrower are compared', test: 'tests/x01-booked-darts.test.mjs' },
      { felder: ['throw:x', 'throw:y', 'throw:nah'], grund: 'positions on the board are no rule of the game', test: X01_TEST },
      { felder: ['throw:fin', 'throw:leg', 'player:finDarts', 'player:checks'], grund: 'written by the page, read by no view and no report', test: null },
    ],
  },
};

const VISIT_DARTS = 3;
const MISS = '0x0';
const WINDOW = 3;   // entries shown around the first difference of a long list
export const dartText = (d) => `${d.n}x${d.m}`;
const jeSitz = (n, wert) => Array.from({ length: n }, wert);
const anhaengen = (liste, sitz, neue) => liste.map((l, i) => (i === sitz ? [...l, ...neue] : l));
const addiere = (liste, sitz, wert) => liste.map((v, i) => (i === sitz ? v + wert : v));

// The rule model with a ledger in its state. The model never sees the ledger: it is taken off before every step.
export function mitBilanz(modell, bilanz) {
  return {
    ...modell,
    start(optionen) { const z = modell.start(optionen); return { ...z, bilanz: bilanz.start(z) }; },
    step(zustand, ereignis) {
      const { bilanz: alt, ...rein } = zustand;
      const neu = modell.step(rein, ereignis);
      return { ...neu, bilanz: bilanz.buche(alt, rein, neu, ereignis) };
    },
  };
}

// x01: a visit is booked when it ends, a winning visit with the darts thrown, every other one with three darts; a bust scores nothing.
// The dart that wins the match ends the visit by itself.
function bucheX01(b, z, sieg) {
  const sitz = z.turn;
  const punkte = sieg ? z.visitStart.remaining : z.bust ? 0 : z.visitStart.remaining - z.remaining[sitz];
  return { wuerfe: anhaengen(b.wuerfe, sitz, z.visit.map(dartText)), darts: addiere(b.darts, sitz, sieg ? z.visit.length : VISIT_DARTS), punkte: addiere(b.punkte, sitz, punkte) };
}
export const bilanzX01 = {
  start: (z) => ({ wuerfe: jeSitz(z.remaining.length, () => []), darts: jeSitz(z.remaining.length, () => 0), punkte: jeSitz(z.remaining.length, () => 0) }),
  buche(b, vorher, nachher, ereignis) {
    if (vorher.winner !== null) return b;
    if (ereignis.type === 'next') return bucheX01(b, vorher, vorher.legWinner !== null);
    return nachher.winner === null ? b : bucheX01(b, { ...nachher, turn: vorher.turn }, true);
  },
};
export const sollX01 = (z) => ({
  wuerfe: z.winner === null ? anhaengen(z.bilanz.wuerfe, z.turn, z.visit.map(dartText)) : z.bilanz.wuerfe,
  darts: z.bilanz.darts, punkte: z.bilanz.punkte,
});

// Games that count every dart of a seat in dartsThrown, fills included: the throw list of a finished visit is as long as that count,
// darts that did not count leave it and the fill adds misses.
const aufLaenge = (liste, laenge) => jeSitz(laenge, (_, i) => liste[i] ?? MISS);
// killer: the model keeps the running visit itself (it knows BACK and corrections), the ledger only keeps the finished visits.
export const bilanzKiller = {
  start: (z) => jeSitz(z.dartsThrown.length, () => []),
  buche(b, vorher, nachher, ereignis) {
    if (ereignis.type !== 'next' || vorher.over) return b;
    const sitz = vorher.turn;
    return b.map((l, i) => (i === sitz ? aufLaenge([...l, ...vorher.visit.map(dartText)], nachher.dartsThrown[sitz]) : l));
  },
};
export const sollKiller = (z) => ({ wuerfe: anhaengen(z.bilanz, z.turn, z.visit.map(dartText)) });
// cricket: the engine replays BACK and corrections, so the ledger takes every dart at once.
export const bilanzCricket = {
  start: (z) => jeSitz(z.dartsThrown.length, () => []),
  buche(b, vorher, nachher, ereignis) {
    if (vorher.winner !== null) return b;
    if (ereignis.type === 'dart') return anhaengen(b, vorher.turn, [dartText(ereignis)]);
    return b.map((l, i) => (i === vorher.turn ? aufLaenge(l, nachher.dartsThrown[i]) : l));
  },
};
export const sollCricket = (z) => ({ wuerfe: z.bilanz });

// A list of the session split by seat. Entries under a name no seat has are kept as one more list, so that they are a difference.
export function jeName(liste, namen) {
  const fremd = liste.filter((x) => !namen.includes(x.wer));
  const sitze = namen.map((name) => liste.filter((x) => x.wer === name));
  return fremd.length ? [...sitze, fremd] : sitze;
}
// The throw list of the session split by seat, as the adapters report it.
export const wurfListen = (liste, namen) => jeName(liste, namen).map((l) => l.map(dartText));

// The model side of t20, halveit and 100darts: the closed visits of a seat (log) and the running visit of the seat to throw.
export function sollBesuche(z) {
  return {
    wuerfe: z.log.map((besuche, sitz) => [...besuche.flat(), ...(z.turn === sitz ? z.visit : [])].map(dartText)),
    aufnahmen: z.log.map((besuche, sitz) => besuche.length + (z.turn === sitz && !z.over && z.visitOver ? 1 : 0)),
  };
}
// The model side of bobs27 and doppelrunde: the log holds every dart with its seat.
export const sollSpuren = (z, sitze) => Array.from({ length: sitze }, (_, sitz) => z.log.filter((d) => d.seat === sitz).map(dartText));

export const hatStatistik = (def) => typeof def.statistikSoll === 'function';

// Fields the ledger of x01, cricket and killer does not book; their descriptions name the other fields they leave out.
const OHNE_BILANZ = {
  aufnahmen: 'the ledger books throws, not a visit list',
  runde: 'the ledger keeps no round counter',
  siege: 'the page counter of wins is not booked; the winner is a state field and compared there',
};

// The first differing seat of a field; of a long list only the part around the first difference.
function sitzUnterschied(feld, a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return JSON.stringify(a) === JSON.stringify(b) ? null : { feld: `statistik.${feld}`, a, b };
  const sitze = Math.max(a.length, b.length);
  for (let s = 0; s < sitze; s++) {
    if (JSON.stringify(a[s]) === JSON.stringify(b[s])) continue;
    if (!Array.isArray(a[s]) || !Array.isArray(b[s])) return { feld: `statistik.${feld}[${s}]`, a: a[s], b: b[s] };
    const k = Array.from({ length: Math.max(a[s].length, b[s].length) }, (_, i) => i).find((i) => a[s][i] !== b[s][i]);
    const teil = (l) => ({ entries: l.length, from: Math.max(0, k - WINDOW), part: l.slice(Math.max(0, k - WINDOW), k + WINDOW) });
    return { feld: `statistik.${feld}[${s}]`, a: teil(a[s]), b: teil(b[s]) };
  }
  return null;
}

// First differing field of page (ist) and model (soll), or null.
export function statistikVergleich(ist, soll) {
  for (const feld of STATISTIK_FELDER) {
    const a = ist?.[feld], b = soll?.[feld];
    if (a === undefined && b === undefined) continue;
    if (a === undefined || b === undefined) return { feld: `statistik.${feld}`, a, b };
    const diff = sitzUnterschied(feld, a, b);
    if (diff) return diff;
  }
  return null;
}

// The difference after one input, null when the game supplies no values or page and model agree.
export function statistikUnterschied(def, sicht, zustand) {
  if (!hatStatistik(def)) return null;
  return statistikVergleich(typeof sicht.statistik === 'function' ? sicht.statistik() : undefined, def.statistikSoll(zustand));
}

// What the check covers for one game: compared fields, fields left out with reason, or the reason for the whole game.
// problems: a field that is neither compared nor explained, a game without values and without a reason.
export function statistikLage(def, modellStart) {   // modellStart: function giving a start state of the model with ledger, used only when the game supplies values
  if (!hatStatistik(def)) {
    const grund = OHNE_STATISTIK[def.game];
    return { verglichen: [], ohne: {}, spiel: grund || null, probleme: grund ? [] : [`${def.game}: no statistics values and no reason in OHNE_STATISTIK`] };
  }
  const soll = def.statistikSoll(modellStart()), ohne = { ...(def.bilanz ? OHNE_BILANZ : {}), ...def.ohneStatistik };
  const verglichen = STATISTIK_FELDER.filter((f) => soll[f] !== undefined);
  const probleme = STATISTIK_FELDER.filter((f) => soll[f] === undefined && !ohne[f]).map((f) => `${def.game}: field ${f} is neither compared nor explained in ohneStatistik`);
  for (const f of verglichen) if (ohne[f]) probleme.push(`${def.game}: field ${f} is compared and also listed in ohneStatistik`);
  return { verglichen, ohne, spiel: null, probleme, seite: SEITEN_FELDER[def.game]?.ohne };
}

export function statistikText(game, lage) {
  if (lage.spiel) return `  ${game} statistics: not compared, ${lage.spiel}`;
  const aus = Object.entries(lage.ohne).map(([f, g]) => `${f} (${g})`);
  const zeilen = [`  ${game} statistics: compared ${lage.verglichen.join(', ') || 'nothing'}${aus.length ? `; not compared: ${aus.join('; ')}` : ''}`];
  for (const g of lage.seite || []) zeilen.push(`  ${game} page values not compared: ${g.felder.join(', ')} (${g.grund}; ${g.test || 'no page test'})`);
  return zeilen.join('\n');
}
