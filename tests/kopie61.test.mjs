// 61.html ist ein eigenes Spiel, nutzt aber dieselbe Engine wie 121.html (Modus über den Dateinamen).
// Beide Dateien müssen gleich sein: Änderungen an 121.html immer nach 61.html kopieren.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

test('61.html ist eine exakte Kopie von 121.html', () => {
  assert.equal(lies('61.html'), lies('121.html'), '121.html nach 61.html kopieren');
});
