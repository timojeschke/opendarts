// Loads the rule models and compares their flat state with the page state field by field.
// What a game compares, and how its model state becomes the flat shape, is in the description file `spiel-<game>.mjs`.
import { pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HIER = dirname(fileURLToPath(import.meta.url));
export const MODELL_DIR = resolve(HIER, '..', 'regelmodell');

// dir lets a counter-check load a deliberately broken copy of the models.
export async function ladeModell(game, dir = MODELL_DIR) {
  const mod = await import(pathToFileURL(resolve(dir, `${game}.mjs`)).href);
  return { start: mod.start, step: mod.step, tags: mod.RULE_TAGS };
}

// Fields a known deviation (bekannte-abweichungen.json, list s2) leaves out of the comparison at this moment: the description
// file names them per deviation in def.ausnahmen (flag -> (expected, page) => fields). Returns field -> flag.
export function ausgenommeneFelder(def, flags, erwartet, ist) {
  const aus = new Map();
  for (const flag of flags) for (const feld of def.ausnahmen?.[flag]?.(erwartet, ist) || []) aus.set(feld, flag);
  return aus;
}

// First differing field or null. a and b are flat states. Fields the sheet leaves undefined once the game is decided
// (def.nurLaufend: who throws next, darts in the visit) are only compared while the game runs.
// ausnahmen: fields not compared now. A Map (field -> flag of a known deviation, see ausgenommeneFelder) or a list of fields.
export function ersterUnterschied(def, a, b, ausnahmen = new Map()) {
  const aus = Array.isArray(ausnahmen) ? new Set(ausnahmen) : ausnahmen;
  const beendet = def.beendet(a) || def.beendet(b);
  for (const feld of def.felder) {
    if (aus.has(feld) || (beendet && def.nurLaufend.includes(feld))) continue;
    if (JSON.stringify(a[feld]) !== JSON.stringify(b[feld])) return { feld, a: a[feld], b: b[feld] };
  }
  return null;
}
