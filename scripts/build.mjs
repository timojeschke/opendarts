// Baut die ausgelieferte Fassung nach dist/ (Standard) bzw. in den Ordner aus dem ersten Argument.
// Umfang: Wurzelordner, admin/ (nur index.html), assets/, assets/fonts/ mit Browser-Dateien und Lizenztexten (OFL), dazu assets/vendor/.
// assets/vendor/ (fremder Code, z. B. qrcode.js mit MIT-Kopfzeile) wird unverändert kopiert (auch der Lizenztext .txt): kein Minify, Lizenzhinweis bleibt erhalten.
// JS und CSS werden mit esbuild minifiziert, HTML nur vorsichtig verdichtet (Kommentare, Leerraum zwischen Tags).
// Wichtig: Top-Level-Namen bleiben erhalten (transform ohne format benennt globale Namen nicht um),
// damit Aufrufe zwischen Skripten und Seiten weiter funktionieren. tests/dist.test.mjs prüft das.
// Keine Source-Maps, kein api/, keine Tests, keine Skripte im Ergebnis.
import { transform } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ZIEL = resolve(WURZEL, process.argv[2] || 'dist');
const ORDNER = ['', 'admin', 'assets', 'assets/fonts', 'assets/vendor'];
const AUSGESCHLOSSEN = new Set(['package.json', 'package-lock.json']);   // Build-Werkzeug, nie ausliefern
const ENDUNGEN = new Set(['.html', '.png', '.svg', '.css', '.js', '.webp', '.ico', '.json', '.woff2', '.webmanifest']);

const JS = {
  loader: 'js', minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: true,
  legalComments: 'none', charset: 'utf8', platform: 'browser', target: 'es2020', sourcemap: false,
};
const CSS = { loader: 'css', minify: true, legalComments: 'none', charset: 'utf8', sourcemap: false };

async function js(code, wo) {
  try { return (await transform(code, JS)).code.trim(); } catch (e) { throw new Error(`${wo}: ${e.message}`); }
}
async function css(code, wo) {
  try { return (await transform(code, CSS)).code.trim(); } catch (e) { throw new Error(`${wo}: ${e.message}`); }
}

// Nur klassische Skripte ohne src (kein JSON, keine Vorlagen) werden minifiziert.
const istJs = (attr) => { const t = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attr || ''); return !t || /^(text\/javascript|module)$/i.test(t[1]); };

// HTML außerhalb von script/style/pre/textarea: Kommentare raus, Leerraum zwischen Tags auf ein Zeichen.
// Ein einzelnes Leerzeichen bleibt, damit Abstände zwischen Inline-Elementen gleich bleiben.
function verdichte(html) {
  return html.replace(/<!--(?!\[)[\s\S]*?-->/g, '').replace(/>\s+</g, (m) => (m.includes('\n') ? '>\n<' : '> <')).replace(/\n{2,}/g, '\n');
}

async function html(text, datei) {
  const re = /<(script|style|pre|textarea)(\s[^>]*)?>([\s\S]*?)<\/\1\s*>/gi;
  let aus = '', pos = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    aus += verdichte(text.slice(pos, m.index));
    const [ganz, tag, attr = '', inhalt] = m;
    const t = tag.toLowerCase();
    if (t === 'script' && !/\ssrc\s*=/i.test(attr) && istJs(attr) && inhalt.trim()) {
      aus += `<script${attr}>${(await js(inhalt, datei)).replace(/<\/script/gi, '<\\/script')}</script>`;
    } else if (t === 'style' && inhalt.trim()) {
      aus += `<style${attr}>${await css(inhalt, datei)}</style>`;
    } else {
      aus += ganz;
    }
    pos = m.index + ganz.length;
  }
  return aus + verdichte(text.slice(pos));
}

async function baue() {
  if (!existsSync(join(WURZEL, 'index.html'))) throw new Error('index.html fehlt');
  rmSync(ZIEL, { recursive: true, force: true });
  let n = 0, vorher = 0, nachher = 0;
  for (const ordner of ORDNER) {
    const quelle = join(WURZEL, ordner);
    if (!existsSync(quelle)) continue;
    for (const name of readdirSync(quelle).sort()) {
      const pfad = join(quelle, name);
      if (!statSync(pfad).isFile() || !(ENDUNGEN.has(extname(name).toLowerCase()) || (['assets/vendor', 'assets/fonts'].includes(ordner) && extname(name).toLowerCase() === '.txt') || (ordner === '' && name === 'robots.txt')) || (ordner === '' && AUSGESCHLOSSEN.has(name))) continue;
      const ziel = join(ZIEL, ordner, name);
      mkdirSync(dirname(ziel), { recursive: true });
      const endung = extname(name).toLowerCase(), wo = join(ordner, name);
      if (ordner !== 'assets/vendor' && (endung === '.html' || endung === '.js' || endung === '.css')) {
        const text = readFileSync(pfad, 'utf8');
        const neu = endung === '.html' ? await html(text, wo) : endung === '.js' ? await js(text, wo) + '\n' : await css(text, wo) + '\n';
        if (/sourceMappingURL/.test(neu)) throw new Error(`${wo}: Source-Map-Verweis im Ergebnis`);
        writeFileSync(ziel, neu);
        vorher += Buffer.byteLength(text); nachher += Buffer.byteLength(neu);
      } else {
        copyFileSync(pfad, ziel);
      }
      n++;
    }
  }
  console.log(`dist: ${n} Dateien nach ${ZIEL}, HTML/JS/CSS ${Math.round(vorher / 1024)} KB -> ${Math.round(nachher / 1024)} KB`);
}

baue().catch((e) => { console.error(String(e && e.message || e)); process.exit(1); });
