// The x01 page adapter in the engine (partie.mjs), for paths random games reach rarely. Real page code against the rule model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { legeKopieAn, raeume } from './kopie.mjs';
import { s8 } from './s8-fehler.mjs';
import { FEHLER_X01 } from './fehler-x01.mjs';

const CFG = { start: 170, out: 'double', in: 'straight', legs: 1, sets: 0, players: 2 };
const BULL = { n: 25, m: 2 };
const MISSED_BULL = { i: 2, dart: { n: 0, m: 0 } };
const WURZEL = fileURLToPath(new URL('../..', import.meta.url));

// The gate of another tree: its adapter loads the pages of that tree.
async function gateAus(wurzel) {
  const modul = (name) => import(pathToFileURL(join(wurzel, 'tests/spiele-gate', name)));
  const [spiele, modelle, partie] = await Promise.all(['spiele.mjs', 'modelle.mjs', 'partie.mjs'].map(modul));
  return { beschreibung: spiele.beschreibung, ladeModell: modelle.ladeModell, Partie: partie.Partie };
}

const OHNE_FRAGE = FEHLER_X01.find((f) => f.id === 'x01-undo-offene-korrektur-ohne-frage');

// wurzel: the repository or a copy of it with a planted error
async function partieVorMatchdart(wurzel = WURZEL) {
  const { beschreibung, ladeModell, Partie } = await gateAus(wurzel);
  const def = await beschreibung('x01'), sicht = (await def.adapter()).neuesSpiel(CFG, () => 0.5);
  const partie = new Partie({ def, modell: await ladeModell('x01'), sicht, optionen: def.optionen(CFG, sicht) });
  for (let i = 0; i < 2; i++) assert.equal(partie.wurf({ n: 20, m: 3 }), null);
  return partie;
}

// BACK brings the deciding question back while the player is still correcting: pressing OK there is not part of the BACK.
test('x01: BACK onto the question that decides the match leaves the correction open', async () => {
  const partie = await partieVorMatchdart();
  const nochmal = () => ({ i: 2, dart: { n: 1, m: 1 } });
  assert.equal(partie.wurfMitKorrektur(BULL, MISSED_BULL, ['zurueck', nochmal]), null);
  assert.equal(partie.zustand.winner, null);
});

test('x01: BACK in the open correction is red at once when the match question does not come back', async () => {
  const kopie = legeKopieAn([OHNE_FRAGE]);
  try {
    const partie = await partieVorMatchdart(kopie);
    const diff = partie.wurfMitKorrektur(BULL, MISSED_BULL, ['zurueck']);
    assert.equal(diff?.feld, 'matchFrage');
    assert.equal(partie.protokoll.slice(-1)[0], 'BACK-OFFEN', 'found at the BACK, not after the OK');
  } finally { raeume(kopie); }
});

// One S2 game is far too few to reach this by chance: the fixed example of S1 has to find it.
test('x01: S1 alone finds a question that BACK in the open correction does not bring back', async () => {
  const r = await s8('x01', { partien: 1, seed: 424242, jobs: 1, liste: [OHNE_FRAGE] });
  assert.ok(r.ergebnisse[0].durch.includes('S1'), JSON.stringify(r.ergebnisse[0]));
});
