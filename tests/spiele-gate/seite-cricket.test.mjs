// The cricket page adapter in the engine (partie.mjs), for paths random games reach rarely. Real page code against the rule model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { legeKopieAn, raeume } from './kopie.mjs';

// BACK during an open correction restores the darts but no longer replays the visit on the board.
const NO_REPLAY = { datei: 'assets/seite-cricket.js', suche: 'rueckNehmen(); abspielen(); if(!korrOffen) pruefeSieg();', ersatz: 'rueckNehmen(); if(!korrOffen){ abspielen(); pruefeSieg(); }' };

test('cricket: taking back the only open correction is compared at once', async () => {
  const kopie = legeKopieAn([NO_REPLAY]);
  try {
    const modul = (name) => import(pathToFileURL(join(kopie, 'tests/spiele-gate', name)));
    const [{ beschreibung }, { ladeModell }, { Partie }] = await Promise.all(['spiele.mjs', 'modelle.mjs', 'partie.mjs'].map(modul));
    const def = await beschreibung('cricket'), cfg = { players: 2, variant: 'standard', limit: 0 };
    const sicht = (await def.adapter()).neuesSpiel(cfg, () => 0.5);
    const partie = new Partie({ def, modell: await ladeModell('cricket'), sicht, optionen: def.optionen(cfg, sicht) });
    assert.equal(partie.wurf({ n: 20, m: 3 }), null);
    assert.equal(partie.korrigiereOffen(0, { n: 19, m: 3 }), null);
    assert.equal(partie.zurueckOffen()?.feld.startsWith('marks'), true);
  } finally { raeume(kopie); }
});
