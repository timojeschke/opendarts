// The list of games: every link of the three menu pages plus x01. A game without a gate line shows as NOT RUN.
import { readFileSync, readdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WURZEL } from './kopie.mjs';

const HIER = dirname(fileURLToPath(import.meta.url));
const BESCHREIBUNG = /^spiel-([\w-]+)\.mjs$/;

const MENUS = ['party', 'scoring', 'checkout'];

export function alleSpiele(wurzel = WURZEL) {
  const namen = ['x01'];
  for (const menu of MENUS) {
    const html = readFileSync(resolve(wurzel, `${menu}.html`), 'utf8');
    for (const m of html.matchAll(/href="\/(party|scoring|checkout)\/([\w-]+)"/g)) {
      if (!namen.includes(m[2])) namen.push(m[2]);
    }
  }
  return namen;
}

// Games with a gate line: the list in the repo says which gates each one has.
export function abdeckung(wurzel = WURZEL) {
  return JSON.parse(readFileSync(resolve(wurzel, 'tests/spiele-gate/abdeckung.json'), 'utf8'));
}

// Rule tags that cannot occur in play, with the reason. The tag minimum does not apply to them.
export function ohneTreffer(wurzel = WURZEL) {
  return JSON.parse(readFileSync(resolve(wurzel, 'tests/spiele-gate/ohne-treffer.json'), 'utf8'));
}

// Differences between page and sheet that are reported and not yet decided. Each entry names the finding it belongs to; the gate
// shows them and turns red when one no longer occurs. Per game: findings (id: text), s1 (example id: { ab: first step, finding }),
// s2 (inputs S2 does not send because of a finding: fruehWeiter, undoNachKorrektur, korrekturKuerzt, pausenSperre, korrNachSpielEnde; flags with def.ausnahmen hide fields instead;
// and aufschub: S2 does not compare the fields def.aufgeschoben names while the page holds a pending result).
export function bekannteAbweichungen(wurzel = WURZEL) {
  return JSON.parse(readFileSync(resolve(wurzel, 'tests/spiele-gate/bekannte-abweichungen.json'), 'utf8'));
}

// Games that have a description file `spiel-<game>.mjs` next to this file. A new game needs its own files only; nothing here lists it.
export const SPIELE_MIT_BESCHREIBUNG = readdirSync(HIER).map((f) => BESCHREIBUNG.exec(f)?.[1]).filter(Boolean).sort();

// The description of one game: fields, state mapping, options, undo kind, page adapter (see README, "Connecting a game").
export async function beschreibung(game) {
  if (!SPIELE_MIT_BESCHREIBUNG.includes(game)) throw new Error(`no description file spiel-${game}.mjs`);
  return (await import(`./spiel-${game}.mjs`)).default;
}
