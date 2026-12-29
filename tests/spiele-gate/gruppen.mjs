// CI splits the ready games into groups, one job each, because one job for all games hits its time limit (ci-gruppen.json).
// A game in no group would never be checked, and a missing job would look like a green gate: both are errors here.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { WURZEL } from './kopie.mjs';

export const ciGruppen = () => JSON.parse(readFileSync(resolve(WURZEL, 'tests/spiele-gate/ci-gruppen.json'), 'utf8'));

// Games whose small run takes several minutes each (typical minutes: x01 16 to 25, 100darts 10 to 14, t20 about 5, bobs27 about 4, random about 8, leiter170 about 7, 61 about 6, 121 about 3).
// A job holds at most two of them, so that it stays clearly under its time limit.
export const LANGSAME_SPIELE = ['x01', '100darts', 't20', 'bobs27', '121', '61', 'leiter170', 'random'];
export const LANGSAME_JE_GRUPPE = 2;
export const zuVieleLangsame = (gruppen) => gruppen.map((g, i) => ({ gruppe: i + 1, anzahl: g.filter((x) => LANGSAME_SPIELE.includes(x)).length })).filter((x) => x.anzahl > LANGSAME_JE_GRUPPE);

// The games of group "K/N". N is the number of jobs that really run and must equal the number of groups.
export function spieleDerGruppe(angabe, gruppen, bereit) {
  const treffer = /^(\d+)\/(\d+)$/.exec(angabe || '');
  if (!treffer) throw new Error('--group needs K/N, for example 1/2');
  const [nummer, anzahl] = treffer.slice(1).map(Number);
  if (anzahl !== gruppen.length) throw new Error(`--group: ${anzahl} jobs for ${gruppen.length} groups in ci-gruppen.json`);
  if (nummer < 1 || nummer > anzahl) throw new Error(`--group: there is no group ${nummer} of ${anzahl}`);
  const verteilt = gruppen.flat();
  const fehlt = bereit.filter((g) => !verteilt.includes(g)), fremd = verteilt.filter((g) => !bereit.includes(g));
  const doppelt = verteilt.filter((g, i) => verteilt.indexOf(g) !== i);
  if (fehlt.length || fremd.length || doppelt.length) {
    throw new Error(`ci-gruppen.json does not match the ready games: missing [${fehlt}], not ready [${fremd}], twice [${doppelt}]`);
  }
  if (!gruppen[nummer - 1].length) throw new Error(`--group: group ${nummer} has no games`);
  return gruppen[nummer - 1];
}

// The games one command plays: the asked game, the games of the group, or all. An asked game that the menu does not know stops
// the run; dropping it would leave a green gate that never checked it.
export function spieleDesLaufs({ spiel, gruppe }, { alle, bereit, gruppen }) {
  if (spiel === null && gruppe === null) return alle;
  const verlangt = spiel === null ? spieleDerGruppe(gruppe, gruppen, bereit) : [spiel];
  const unbekannt = verlangt.filter((g) => !alle.includes(g));
  if (unbekannt.length) throw new Error(`unknown game ${unbekannt}`);
  return verlangt;
}
