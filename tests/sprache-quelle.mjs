// Quelltexte für die Sprachtests: Markup-Texte, übersetzbare Attribute und Sprache.t('…')-Literale (nur Node-Bordmittel).
// Aufruf `node tests/sprache-quelle.mjs --luecken` schreibt tests/sprache-luecken.txt neu (alle Texte ohne EN-Eintrag).
import vm from 'node:vm';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { REPO } from './hilfe.mjs';

const ENTITAETEN = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·', hellip: '…', ndash: '–', mdash: '—', times: '×' };
const ATTRIBUTE = ['title', 'aria-label', 'placeholder', 'alt', 'data-t'];
const MIN_BUCHSTABEN = 3;

export const normal = (t) => t.replace(/\s+/g, ' ').trim();
const entschluesselt = (t) => t.replace(/&(?:#(\d+)|#x([0-9a-f]+)|([a-z]+));/gi, (g, d, h, n) => (d ? String.fromCodePoint(+d) : h ? String.fromCodePoint(parseInt(h, 16)) : ENTITAETEN[n] ?? g));
const hatText = (t) => (t.match(/\p{L}/gu) || []).length >= MIN_BUCHSTABEN;

export function htmlTexte(html) {
  const ohne = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|textarea)(\s[^>]*)?>[\s\S]*?<\/\1\s*>/gi, '<$1></$1>');
  const texte = new Set();
  for (const m of ohne.matchAll(/>([^<>]+)</g)) {
    const t = normal(entschluesselt(m[1]));
    if (hatText(t)) texte.add(t);
  }
  for (const m of ohne.matchAll(new RegExp(`\\s(${ATTRIBUTE.join('|')})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'g'))) {
    const t = normal(entschluesselt(m[2] ?? m[3]));
    if (m[1] !== 'data-t' && hatText(t)) texte.add(t);
  }
  return texte;
}

// Nur reine Literale ohne ${…}: dynamische Teile gehören als {name}-Platzhalter in den Schlüssel.
export function aufrufTexte(code) {
  const texte = new Set();
  for (const m of code.matchAll(/Sprache\.t\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.)*)`)/g)) {
    texte.add((m[1] ?? m[2] ?? m[3]).replace(/\\(['"`\\])/g, '$1'));
  }
  return texte;
}

export function dataTSchluessel(html) {
  return new Set([...html.matchAll(/\sdata-t\s*=\s*"([^"]*)"/g)].map((m) => m[1]));
}

const dateien = (ordner, endung) => readdirSync(join(REPO, ordner)).filter((n) => n.endsWith(endung)).sort().map((n) => join(REPO, ordner, n));

export function quellTexte() {
  const markup = new Set(), literale = new Set(), schluessel = new Set();
  for (const d of dateien('.', '.html')) {
    const html = readFileSync(d, 'utf8');
    htmlTexte(html).forEach((t) => markup.add(t));
    dataTSchluessel(html).forEach((t) => schluessel.add(t));
    for (const m of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) aufrufTexte(m[1]).forEach((t) => literale.add(t));
  }
  for (const d of dateien('assets', '.js')) aufrufTexte(readFileSync(d, 'utf8')).forEach((t) => literale.add(t));
  return { markup, literale, schluessel, alle: new Set([...markup, ...literale, ...schluessel]) };
}

// Wörterbuch aus assets/sprache-en.js, ausgeführt gegen eine Attrappe von Sprache.woerterbuch.
export function enWoerterbuch(wurzel = REPO) {
  const gesammelt = {};
  const ctx = { Sprache: { woerterbuch: (e) => Object.assign(gesammelt, e) } };
  ctx.window = ctx;
  vm.runInNewContext(readFileSync(join(wurzel, 'assets', 'sprache-en.js'), 'utf8'), ctx);
  return gesammelt;
}

export function luecken() {
  const pfad = join(REPO, 'tests', 'sprache-luecken.txt');
  return readFileSync(pfad, 'utf8').split('\n').filter((z) => z && !z.startsWith('#'));
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv.includes('--luecken')) {
  const en = enWoerterbuch();
  const fehlend = [...quellTexte().alle].filter((t) => !(t in en)).sort();
  const kopf = readFileSync(join(REPO, 'tests', 'sprache-luecken.txt'), 'utf8').split('\n').filter((z) => z.startsWith('#'));
  writeFileSync(join(REPO, 'tests', 'sprache-luecken.txt'), [...kopf, ...fehlend].join('\n') + '\n');
  console.log(`${fehlend.length} Lücken geschrieben`);
}
