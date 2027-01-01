// Shared helpers for the page tests (Node built-ins only, no dependencies).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// DARTS_WURZEL=dist: the same page tests against the built version (scripts/build.mjs)
export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
export const WURZEL = process.env.DARTS_WURZEL ? resolve(REPO, process.env.DARTS_WURZEL) : REPO;

export function htmlDateien() {
  return readdirSync(WURZEL).filter((n) => n.endsWith('.html')).sort();
}

// Page text as the tests know it: the page scripts moved out for the CSP are put back at their position
// (lies = "inlined view"), so tests keep matching on the page source. Use liesRoh for the real file.
export function lies(name) {
  return readFileSync(join(WURZEL, name), 'utf8').replace(/<script src="\/?(assets\/[\w-]+\.js)(?:\?v=\d+)?"><\/script>/g,
    (ganz, pfad) => (SEITENSKRIPT.test(pfad) ? `<script>${readFileSync(join(WURZEL, pfad), 'utf8')}</script>` : ganz));
}

export function liesRoh(name) {
  return readFileSync(join(WURZEL, name), 'utf8');
}

// Page scripts: since the enforced CSP (script-src 'self') no page has inline scripts any more.
// The former inline code now lives in assets/ (seite-*.js, korr-text.js, startmenue-links.js, profil-stimme.js).
// This helper returns it in page order, so tests keep reading "the page script"; "zeile" is the line of the tag.
export const SEITENSKRIPT = /^assets\/(seite-[\w-]+|korr-text|startmenue-links|profil-stimme)\.js$/;

export function inlineSkripte(html) {
  const treffer = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    const zeile = html.slice(0, m.index).split('\n').length;
    const src = /\ssrc\s*=\s*"\/?([^"?]+)/i.exec(m[1] || '');
    if (!src) { treffer.push({ code: m[2], zeile }); continue; }
    if (SEITENSKRIPT.test(src[1])) treffer.push({ code: readFileSync(join(WURZEL, src[1]), 'utf8'), zeile, datei: src[1] });
  }
  return treffer;
}

// Extracts a function or constant from the page script without needing a DOM.
export function funktion(code, name) {
  const start = code.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} nicht gefunden`);
  let tiefe = 0;
  for (let i = code.indexOf('{', start); i < code.length; i++) {
    if (code[i] === '{') tiefe++;
    else if (code[i] === '}' && --tiefe === 0) return code.slice(start, i + 1);
  }
  throw new Error(`function ${name} nicht abgeschlossen`);
}

export function konstante(code, name) {
  const m = code.match(new RegExp(`^const ${name}=.*;\\s*$`, 'm'));
  if (!m) throw new Error(`const ${name} nicht gefunden`);
  return m[0];
}
