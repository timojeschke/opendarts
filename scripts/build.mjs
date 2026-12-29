// Builds the shipped version into dist/ (default) or into the folder given as the first argument.
// Scope: root folder, assets/, assets/fonts/ with browser files and license texts (OFL), plus assets/vendor/.
// assets/vendor/ (third-party code, e.g. qrcode.js with its MIT header) is copied unchanged (including the .txt license text): no minify, the license notice stays.
// JS and CSS are minified with esbuild, HTML is condensed only carefully (comments, whitespace between tags).
// Important: top-level names are kept (transform without format does not rename global names),
// so calls between scripts and pages keep working. tests/dist.test.mjs checks this.
// No source maps, no api/, no tests, no scripts in the output.
import { transform } from 'esbuild';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SOURCE_URL } from './kopf-fuss.mjs';

const WURZEL = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ZIEL = resolve(WURZEL, process.argv[2] || 'dist');
const ORDNER = ['', 'assets', 'assets/fonts', 'assets/vendor'];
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

// Only classic scripts without src (no JSON, no templates) are minified.
const istJs = (attr) => { const t = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attr || ''); return !t || /^(text\/javascript|module)$/i.test(t[1]); };

// HTML outside script/style/pre/textarea: remove comments, reduce whitespace between tags to one character.
// A single space stays so that gaps between inline elements stay the same.
function verdichte(html) {
  return html.replace(/<\!--(?!\[)[\s\S]*?-->/g, '').replace(/>\s+</g, (m) => (m.includes('\n') ? '>\n<' : '> <')).replace(/\n{2,}/g, '\n');
}

// The pages link the public repository. A release names the exact public commit it was built from (SOURCE_COMMIT), so that the
// link leads to the source of the running version; without it the link leads to the repository itself.
const SOURCE_COMMIT = process.env.SOURCE_COMMIT || '';
if (SOURCE_COMMIT && !/^[0-9a-f]{40}$/.test(SOURCE_COMMIT)) throw new Error('SOURCE_COMMIT is not a full commit hash');
const linkSource = (page) => (SOURCE_COMMIT ? page.replaceAll(`href="${SOURCE_URL}"`, `href="${SOURCE_URL}/tree/${SOURCE_COMMIT}"`) : page);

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
        const neu = endung === '.html' ? linkSource(await html(text, wo)) : endung === '.js' ? await js(text, wo) + '\n' : await css(text, wo) + '\n';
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
