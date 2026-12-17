// Druck-Feedback: „paar buttons haben noch kein feedback beim drücken“.
// Die Regel steht zentral in assets/opendarts.css; jede der 23 Seiten lädt diese Datei. Die Messung am Rendering (Playwright, :active gegen Ruhezustand) läuft außerhalb der Tests.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WURZEL, htmlDateien, lies } from './hilfe.mjs';

const nurQuelle = { skip: process.env.DARTS_WURZEL ? 'gebaute Fassung ist minifiziert: geprüft wird die Quelle' : false };
const css = () => readFileSync(join(WURZEL, 'assets/opendarts.css'), 'utf8');
const KLICKBAR = 'button,a[href],[role=button],[role=tab],[role=switch],summary,.kat,.spiel,.wurf,.regler svg';

test('alle 23 Seiten laden assets/opendarts.css genau einmal, nach allen Seitenstilen', () => {
  const seiten = htmlDateien();
  assert.equal(seiten.length, 23);
  for (const d of seiten) {
    const h = lies(d);
    const treffer = h.match(/<link[^>]+href="\/?assets\/opendarts\.css[^"]*"/g) || [];
    assert.equal(treffer.length, 1, `${d}: opendarts.css`);
    const nachLink = h.slice(h.indexOf('opendarts.css'));
    assert.doesNotMatch(nachLink, /<style[\s>]/, `${d}: Seitenstil liegt nach opendarts.css und würde das Feedback überschreiben`);
  }
});

test('zentrale :active-Regel für alle klickbaren Elemente, deaktivierte ausgenommen', nurQuelle, () => {
  const c = css();
  const aktiv = c.match(/:is\(button,a\[href\][^{]*\):not\(:disabled,\[aria-disabled=true\],\.aus,#_\):active\{[^}]*\}/);
  assert.ok(aktiv, 'zentrale :active-Regel fehlt');
  for (const sel of KLICKBAR.split(',')) assert.ok(aktiv[0].includes(sel), `${sel} fehlt in der :active-Regel`);
  assert.match(aktiv[0], /transform:scale\(\.985\)/);
  assert.match(aktiv[0], /background-color:#[0-9a-f]{3,6}/);
});

test('Druck-Feedback animiert nur transform, opacity und background-color', nurQuelle, () => {
  const c = css();
  const block = c.slice(c.indexOf('/* Druck-Feedback'));
  const uebergang = block.match(/transition:([^;}]*)/);
  assert.ok(uebergang, 'transition fehlt');
  for (const eig of uebergang[1].split(/,(?![^(]*\))/).map((t) => t.trim().split(/\s+/)[0])) assert.ok(['transform', 'background-color', 'opacity'].includes(eig), `Übergang ${eig}`);
  for (const m of block.matchAll(/:active\{([^}]*)\}/g)) {
    for (const eig of m[1].split(';').filter(Boolean).map((x) => x.split(':')[0].trim())) assert.ok(['transform', 'background-color', 'background'].includes(eig), `:active setzt ${eig}`);
  }
});

test('prefers-reduced-motion: Bewegung entfällt, Farbwechsel bleibt; Tippfarbe des Browsers aus', nurQuelle, () => {
  const c = css();
  const rm = c.match(/@media \(prefers-reduced-motion:reduce\)\{:is\(button,a\[href\][^@]*\):active\{transform:none!important\}\}/);
  assert.ok(rm, 'Regel für reduzierte Bewegung fehlt');
  assert.doesNotMatch(rm[0], /background/, 'Farbwechsel darf bleiben');
  assert.match(c, /-webkit-tap-highlight-color:transparent/);
});

test('eigene Auswahlliste (aw-knopf) und ihre Einträge bekommen die Druckfarbe über den !important-Regeln der Liste', nurQuelle, () => {
  const c = css();
  assert.match(c, /button\.aw-knopf:not\(:disabled,#_\):active\{background-color:#[0-9a-f]{3,6}!important;transform:scale\(\.985\)!important\}/);
  assert.match(c, /\.aw-liste li:active:not\(#_\)\{background-color:#[0-9a-f]{3,6}\}/);
  assert.match(c, /button\.aw-knopf:not\(:disabled,#_\):active\{transform:none!important\}\}/);
});

test('Regler färben beim Ziehen ihren Griff', nurQuelle, () => {
  const c = css();
  assert.match(c, /\.regler input:active::-webkit-slider-thumb\{background:var\(--rot\)\}/);
  assert.match(c, /\.regler input:active::-moz-range-thumb\{background:var\(--rot\)\}/);
});
