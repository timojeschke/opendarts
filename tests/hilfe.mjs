// Gemeinsame Helfer für die Seitentests (nur Node-Bordmittel, keine Abhängigkeiten).
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// DARTS_WURZEL=dist: dieselben Seitentests gegen die gebaute Fassung (scripts/build.mjs)
export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
export const WURZEL = process.env.DARTS_WURZEL ? resolve(REPO, process.env.DARTS_WURZEL) : REPO;

export function htmlDateien() {
  return readdirSync(WURZEL).filter((n) => n.endsWith('.html')).sort();
}

export function lies(name) {
  return readFileSync(join(WURZEL, name), 'utf8');
}

// Inline-Skripte (ohne src) mit Startzeile, damit Fehlermeldungen auf die Datei zeigen.
export function inlineSkripte(html) {
  const treffer = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    if (/\ssrc\s*=/i.test(m[1] || '')) continue;
    const zeile = html.slice(0, m.index).split('\n').length;
    treffer.push({ code: m[2], zeile });
  }
  return treffer;
}

// Klammert eine Funktion oder Konstante aus dem Seitenskript, ohne DOM zu brauchen.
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
