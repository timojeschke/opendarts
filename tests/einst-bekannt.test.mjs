// Remembered settings ('tjeinst.<game>', the same values the account stores) are only taken over when the game knows them.
// An unknown value leaves the default, every value the setup offers is still accepted.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ladeSeite } from './seite-lauf.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is checked' : false };
const ENDE = '\n;globalThis.__T={ get EINST(){return EINST} };';
const range = (from, to, step) => Array.from({ length: (to - from) / step + 1 }, (_, i) => from + i * step);
const BOGUS_TEXT = ['zzz'];
const BOGUS_NUMBER = [-7, 2.5, 1000];

const X01 = { start: [170, 301, 501, 701, 1001], out: ['double', 'master', 'single'], inn: ['straight', 'double'], legs: range(1, 9, 1), sets: range(0, 9, 1), setsWahl: range(1, 9, 1), anwurf: ['reihe', 'bull'], bullRegel: ['pdc', 'mm'], botTempo: range(1, 4, 0.25) };
const CHECKOUT = { darts: range(3, 30, 3), dartsHoch: range(3, 30, 3), fail: ['minus', 'cp', 'bleib'], plus: [1, 5, 10], minus: [1] };
const LADDER = { von: [2, 61, 170], bis: [61, 100, 170], nurCheck: [0, 1], plus: [1, 5, 10], fail: ['bleib', 'minus', 'start'], darts: range(3, 30, 3), runden: [0], modus: ['zusammen', 'gegen'] };

// game -> page file and the values the setup can produce
const GAMES = {
  '100darts': { known: { anzahl: range(10, 300, 10), ziel: ['T20', 'T19', 'B', 'frei'], modus: ['zusammen', 'gegen'] } },
  121: { known: CHECKOUT },
  61: { known: CHECKOUT },
  atc: { known: { reihe: ['auf', 'ab', 'zufall'], bull: [0, 1], feld: ['alle', 'doppel', 'triple'], springen: [0, 1] } },
  baseball: { known: { innings: [3, 9], bull: [0, 1], extra: ['bull', '10'] } },
  bobs27: { known: { bull: [0, 1], aus: ['unter', 'null'], modus: ['zusammen', 'gegen'] } },
  cricket: { known: { variante: ['standard', 'cut'], limit: [0, 15, 20, 25] } },
  doppelrunde: { known: { folge: ['reihe', 'beliebt', 'zufall'], darts: range(0, 30, 3), bull: [0, 1], modus: ['zusammen', 'gegen'] } },
  halveit: { known: { liste: ['standard', 'zufall'], start: [0, 40] } },
  killer: { known: { leben: range(1, 10, 1), modus: ['doppel', 'sammeln'], eigen: [0, 1], zahlen: ['zufall', 'waehlen', 'werfen'] } },
  // `von` and `bis` are limited to 2..170 by the page: a whole number outside lands on the limit
  leiter170: { known: LADDER, limited: { von: { '-7': 2, 1000: 170 }, bis: { '-7': 61 } } },
  random: {
    known: { von: [2, 61, 170], bis: [61, 100, 170], nurCheck: [0, 1], darts: range(3, 30, 3), runden: range(0, 50, 5), modus: ['zusammen', 'gegen'], modusV: [0, 3] },
    limited: { von: { '-7': 2, 1000: 170 }, bis: { '-7': 61 } },
    with: { modus: { modusV: 3 } },   // without the marker the page replaces the mode with its default
  },
  shanghai: { known: { runden: [7, 20], shanghai: [0, 1] } },
  t20: { known: { ziel: ['T20', 'T19', 'T18', 'B', 'D'], aufn: range(5, 50, 5), minus: [0, 1], modus: ['zusammen', 'gegen'] } },
  // the bot tempo is limited to 1..4 in the same way
  x01: { known: X01, limited: { botTempo: { '-7': 1, 1000: 4 } }, with: { setsWahl: { sets: 0 } } },
};

function settings(game, stored) {
  const speicher = stored ? { [`tjeinst.${game}`]: JSON.stringify(stored) } : {};
  return ladeSeite({ datei: `${game}.html`, pfad: `/${game}`, ende: ENDE, speicher }).T.EINST;
}

// Both directions in one test: what is wrongly kept and what is wrongly refused
for (const [game, { known, limited = {}, with: extra = {} }] of Object.entries(GAMES)) {
  test(`${game}: remembered settings are taken over only when the game knows them`, opt, () => {
    const defaults = settings(game);
    const wrong = [];
    const check = (stored, key, expected) => {
      const got = settings(game, stored)[key];
      if (got !== expected) wrong.push(`${key}=${stored[key]} -> ${got}, expected ${expected}`);
    };
    for (const [key, values] of Object.entries(known)) {
      for (const value of values) check({ ...extra[key], [key]: value }, key, value);
      const bogus = typeof defaults[key] === 'string' ? BOGUS_TEXT : BOGUS_NUMBER;
      for (const value of bogus.filter((v) => !values.includes(v))) check({ [key]: value }, key, limited[key]?.[value] ?? defaults[key]);
    }
    assert.deepEqual(wrong, []);
  });
}

test('t20: the same applies to the settings stored in the account', opt, async () => {
  const answer = (body) => ({ ok: true, status: 200, type: 'basic', headers: { get: () => 'application/json' }, json: async () => body });
  const fetch = async (url) => answer(String(url).includes('einstellungen/') ? { daten: { ziel: 'zzz', aufn: 20 } } : {});
  const page = ladeSeite({ datei: 't20.html', pfad: '/t20', ende: ENDE, fenster: { fetch } }).T;
  await new Promise((done) => setImmediate(done));
  assert.equal(page.EINST.aufn, 20, 'the known value has arrived from the account');
  assert.equal(page.EINST.ziel, 'T20');
});
