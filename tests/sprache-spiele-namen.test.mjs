// Game pages (packages 5a and 5b: cricket, killer, atc, shanghai, baseball, halveit, 100darts, t20, 61, 121, random, doppelrunde, leiter170, bobs27):
// names of players and bots stay put when translating (a player "Alles", "AUS" or "BUST" must not become "All" in English),
// every place with the name carries data-t-aus, and the pages load the language scripts first.
import test from 'node:test';
import assert from 'node:assert/strict';
import { seite } from './sprache-attrappe.mjs';
import { lies } from './hilfe.mjs';

const SEITEN_5A = ['cricket', 'killer', 'atc', 'shanghai', 'baseball', 'halveit', '100darts'];
const NAMEN = /<(span|div|b|small)\b[^>]*\b(?:id="(?:pName|pNext)"|class="[^"]*\b(?:kl-name|pl-name|bot-name|sp-name fest)\b[^"]*")[^>]*>/g;

for (const s of SEITEN_5A) {
  test(`${s}: Namensfelder (Anzeige, Nächster, Liste, Bot) tragen data-t-aus`, () => {
    const q = lies(s + '.html');
    const treffer = [...q.matchAll(NAMEN)].map((m) => m[0]).filter((t) => !t.startsWith('<input'));
    assert.ok(treffer.length >= 3, `${s}: Namensfelder gefunden (${treffer.length})`);
    for (const t of treffer) assert.match(t, /\bdata-t-aus\b/, `${s}: ${t.slice(0, 90)} ohne data-t-aus`);
  });

  test(`${s}: sprache.js und sprache-en.js stehen vor den anderen Skripten`, () => {
    const q = lies(s + '.html');
    const i = q.indexOf('<script src="assets/sprache.js">'), j = q.indexOf('<script src="assets/sprache-en.js">');
    assert.ok(i > 0 && j > i, 'beide Skripte im head, sprache.js zuerst');
    const erstes = q.indexOf('<script');
    assert.equal(erstes, i, 'sprache.js ist das erste Skript');
  });

  test(`${s}: Standardname „Spieler n“ wird nur angezeigt übersetzt, gespeichert bleibt er deutsch`, () => {
    const q = lies(s + '.html');
    assert.match(q, /Sprache\.t\('Spieler \{n\}'/, 'Anzeigename über Sprache.t');
  });
}

const SEITEN_5B = ['t20', '61', '121', 'random', 'doppelrunde', 'leiter170', 'bobs27'];

for (const name of SEITEN_5B) {
  const html = lies(`${name}.html`);
  test(`${name}.html: Tafel, Nächster, Tabs, Rangliste und Bot-Namen tragen data-t-aus`, () => {
    for (const id of ['pName', 'pNext']) assert.match(html, new RegExp(`id="${id}"[^>]*data-t-aus`), id);
    // no name (esc(…name…) or esc(…wer…)) stands alone in an element without protection (voice names of the browser are not player names)
    const offen = [...html.matchAll(/<(b|span|small|i|em|div)(\s[^>]*)?>\$\{esc\([^}]*(?:name|wer)[^}]*\}\s*<\//g)].filter((m) => !/data-t-aus/.test(m[2] || '') && !/\bv\.name/.test(m[0])).map((m) => m[0]);
    assert.deepEqual(offen, [], 'ungeschützte Namen');
  });
}

test('t20.html: das Band „Aufnahme“ zeigt den Namen allein, daher geschützt', () => {
  assert.match(lies('t20.html'), /text:`<span data-t-aus>\$\{esc\(p\.name\)\.toUpperCase\(\)\}<\/span>`/);
});

test('Walker: Spielernamen Alles, AUS und BUST bleiben mit data-t-aus, ohne Schutz würde Alles zu All', async () => {
  const s = seite({ sprachen: ['en-US'] }); s.laden('sprache.js'); s.laden('sprache-en.js'); s.domGeladen();
  s.html_('<span id="pName" data-t-aus>Alles</span><span class="naechster" data-t-aus>AUS</span><small data-t-aus>BUST</small><small>Alles</small>');
  await s.mikro();
  assert.deepEqual(s.body.childNodes.map((k) => k.textContent), ['Alles', 'AUS', 'BUST', 'All']);
});
