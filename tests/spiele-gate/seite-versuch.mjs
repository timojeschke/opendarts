// Parts the page adapters of 121, 61, leiter170 and random share. These four pages are one family: one attempt at a number,
// a question after the end of an attempt or a bust (OK / correct), buttons btnNext / btnUndo, globals dart / zurueck / korrigieren.
import { ladeSeite, element } from '../seite-lauf.mjs';

export const kopie = (d) => ({ n: d.n, m: d.m });

// The globals every one of the four pages needs; a page adds its own getters.
export const ENDE_GRUND = 'get runde(){return runde}, get dranIdx(){return dranIdx}, get G(){return G}, get EINST(){return EINST}, get spielLaeuft(){return spielLaeuft}, get gesperrt(){return gesperrt}, get korrOffen(){return korrOffen}, sitzung, spiel, dart, zurueck, korrigieren, frageKorr';

// Loads the page with `spieler` profiles saved under `ablage` and presses the start button.
// opt: { `datei`, `pfad`, `ablage`, `profil` (fields besides the name: one object, or a function of the seat), `spieler`, `ende`, `speicher` (more localStorage), `fenster`, `vorStart` }
export function ladeVersuchsseite({ datei, pfad, ablage, profil = {}, spieler, ende, speicher = {}, fenster, vorStart = null }) {
  const namen = Array.from({ length: spieler }, (_, i) => `P${i + 1}`);
  const seite = ladeSeite({
    datei, pfad, ende: `;globalThis.__T={ ${ende} };`, elemente: { stat: element({ hidden: true }) },
    speicher: { [ablage]: JSON.stringify({ mit: namen.map((_, i) => i), profile: namen.map((name, i) => ({ name, ...(typeof profil === 'function' ? profil(i) : profil) })) }), ...speicher },
    fenster,
  });
  if (vorStart) vorStart(seite.T);
  if (!seite.klick('sLos')) throw new Error('start button handler missing');
  return seite;
}

// The open question of the page ("Check.", "Bust.", "Not checked.") as the model's attempt result: a bust question is no result.
// The page refuses darts and undo until OK: a question stands (check, bust, out), a question after a filling does not hold undo back.
// The session values the gate compares (see sitzung-felder.mjs): attempts, checks, the list of throws with thrower, score before the
// dart and check mark, the list of attempts and the streak. Random has its own checks per seat: it passes mitChecks = false.
export const sitzungsWerte = (T, mitChecks = true) => {
  const st = T.sitzung();
  return {
    attempts: st.versuche, ...(mitChecks ? { checks: st.checks } : {}),
    thrown: st.wuerfe.map((w) => ({ n: w.n, m: w.m, seat: T.runde.findIndex((p) => p.name === w.wer), remaining: w.rest })),
    checkMarks: st.wuerfe.flatMap((w, i) => (w.check ? [i] : [])),
    history: st.verlauf.map((v) => ({ target: v.z, ok: !!v.ok, darts: v.d })),
    streak: st.serie, bestStreak: st.besteSerie,
  };
};

// The number in the end band, found by `muster` (first group), null while the band shows none or another text.
const bandZahl = (seite, muster) => {
  if (!seite.T.spielVorbei) return null;
  laufeTimer(seite);
  const n = muster.exec(String(seite.eigenschaften.ergBand?.innerHTML ?? ''))?.[1];
  return n === undefined ? null : Number(n);
};
// The number of darts the end band shows ("n DARTS", "1 DART" for one dart).
export const bandDarts = (seite) => bandZahl(seite, /(\d+) DARTS?\b/);
// The highest rung the end band names when nobody finished the ladder ("HÖCHSTE SPROSSE n").
export const bandRung = (seite) => bandZahl(seite, /HÖCHSTE SPROSSE (\d+)/);

export const frageOffen = (T, g) => !T.spielVorbei && !!T.gesperrt && !!g.offen && !g.offen.fuell;
export const ergebnisAusFrage = (g) => (g.offen?.art === 'check' ? 'check' : g.offen?.art === 'aus' ? 'failure' : null);

// The input side every page of the family has: one dart, OK, undo, correction.
// A correction after the end of an attempt starts with the page's CORRECT button (frageKorr), then the dart is chosen;
// the correction stays open until OK, which is an input of its own (korrOk); several corrections can come before it.
export function eingabenVersuch(seite) {
  const T = seite.T;
  const taste = (id) => { if (!seite.klick(id)) throw new Error(`no click handler on ${id}`); };
  return {
    wurf(d) { T.dart(kopie(d)); },
    weiter() { taste('btnNext'); },
    zurueck() { taste('btnUndo'); },
    korrigiereOffen(i, d) {
      if (T.gesperrt && T.spiel().offen) T.frageKorr();
      T.korrigieren(i, kopie(d));
    },
    // OK of an open correction: the page closes the correction mode. A correction the page refused leaves nothing to close.
    korrOk() { if (T.korrOffen) taste('btnNext'); },
    korrOffen: () => !!T.korrOffen,
  };
}

// The end routine of the page (spielEnde) is scheduled with a timer. Once the game is over the timers pending at that moment run, once.
export const laufeTimer = (seite) => {
  const n = seite.timer.length;
  for (let i = 0; i < n; i++) { const t = seite.timer[i]; if (!t.aus) { t.aus = true; t.f(); } }
};

// Added to the `ende` string of a page: counts the runs of its end routine.
export const ENDE_ZAEHLER = ', __zaehle: (() => { const alt = spielEnde; spielEnde = function (...a) { globalThis.__spielEnde = (globalThis.__spielEnde || 0) + 1; return alt.apply(this, a); }; return 1; })()';

export function spielEndeZaehler(seite) {
  return () => {
    if (seite.T.spielVorbei) laufeTimer(seite);
    return seite.fenster.__spielEnde || 0;
  };
}

// The place the end band names: its index among the seats, null when it names nobody, undefined while the page shows no end band.
export function bandSieger(seite) {
  return () => {
    if (!seite.T.spielVorbei) return undefined;
    laufeTimer(seite);
    const html = String(seite.eigenschaften.ergBand?.innerHTML ?? '');
    const name = /Sieg\. ([^<]+)</.exec(html)?.[1];
    const i = name === undefined ? -1 : seite.T.runde.findIndex((p) => p.name === name);
    return i < 0 ? null : i;
  };
}
