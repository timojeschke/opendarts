// 61.html is its own game but uses the same engine as 121.html (mode via the file name).
// Both files must be the same: always copy changes in 121.html to 61.html.
import test from 'node:test';
import assert from 'node:assert/strict';
import { lies } from './hilfe.mjs';

test('61.html ist eine exakte Kopie von 121.html', () => {
  assert.equal(lies('61.html'), lies('121.html'), '121.html nach 61.html kopieren');
});
