// Random startet in GEGENEINANDER. Ein älter gespeicherter Modus (lokal v<3 oder Konto-Sync ohne modusV:3) war meist nur der alte Standard ZUSAMMEN und wird übergangen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung: geprüft wird die Quelle' : false };
const modus = (speicher) => ladeSeite({ datei: 'random.html', pfad: '/random', speicher, ende: '\n;globalThis.__T={ E };' }).T.E().modus;
const einst = (o) => ({ 'tjrandom.einst': JSON.stringify(o) });

for (const [fall, speicher, erwartet] of [
  ['ohne gespeicherte Einstellung', {}, 'gegen'],
  ['alter Stand v:2 mit ZUSAMMEN', einst({ v: 2, modus: 'zusammen', darts: 12 }), 'gegen'],
  ['ganz alter Stand ohne v mit ZUSAMMEN', einst({ modus: 'zusammen' }), 'gegen'],
  ['neuer Stand v:3 mit ZUSAMMEN (bewusst gewählt)', einst({ v: 3, modus: 'zusammen', modusV: 3 }), 'zusammen'],
  ['alter Konto-Sync mit ZUSAMMEN', { 'tjeinst.random': JSON.stringify({ modus: 'zusammen' }) }, 'gegen'],
  ['Konto-Sync mit bewusst gewähltem ZUSAMMEN', { 'tjeinst.random': JSON.stringify({ modus: 'zusammen', modusV: 3 }) }, 'zusammen'],
]) {
  test(`Random-Modus ${fall}: ${erwartet}`, opt, () => assert.equal(modus(speicher), erwartet));
}

test('Gespeicherte Darts aus v:2 gelten weiter', opt, () => {
  const T = ladeSeite({ datei: 'random.html', pfad: '/random', speicher: einst({ v: 2, darts: 12 }), ende: '\n;globalThis.__T={ E };' }).T;
  assert.equal(+T.E().darts, 12);
});
