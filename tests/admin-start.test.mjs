// Verwaltungs-Startseite /admin/ (admin/index.html): Pflichtkopf, Favicon-Tags, noindex, kein Inline-Skript (CSP),
// nur dunkel, Logo ohne Kasten, Links, und die Auslieferung (build.mjs) nimmt die Seite mit, schützt aber admin/statistik/.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REPO, WURZEL, inlineSkripte } from './hilfe.mjs';

const SEITE = 'admin/index.html';
const html = readFileSync(join(WURZEL, SEITE), 'utf8');
const css = readFileSync(join(WURZEL, 'assets/admin-start.css'), 'utf8');
const build = readFileSync(join(REPO, 'scripts/build.mjs'), 'utf8');

test('admin/index.html: Pflichtkopf und Favicon-Tags wie in den anderen Seiten', () => {
  assert.match(html, /^\s*<!doctype html>/i);
  assert.match(html, /<html[^>]*\slang="de"/i);
  assert.match(html, /<meta\s+charset="utf-8"/i);
  assert.match(html, /<meta\s+name="viewport"/i);
  assert.match(html, /<title>[^<]+<\/title>/i);
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\.\.\/assets\/favicon\.svg">/);
  assert.match(html, /<link rel="icon" type="image\/png" href="\.\.\/assets\/OpenDarts-Logo-512px\.png">/);
  assert.match(html, /<link rel="apple-touch-icon" href="\.\.\/assets\/apple-touch-icon\.png">/);
  assert.match(html, /<meta name="theme-color" content="#0c0d0f">/);
});

test('admin/index.html: noindex,nofollow', () => {
  assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
});

test('admin/index.html: kein Skript und kein Inline-Stil (strenge CSP bleibt möglich)', () => {
  assert.equal(inlineSkripte(html).length, 0, 'Inline-Skript gefunden');
  assert.doesNotMatch(html, /<script\b/i, 'gar kein Skript nötig');
  assert.doesNotMatch(html, /<style\b|\sstyle=|\sonclick=|\sonload=|javascript:/i);
});

test('admin/index.html: nur dunkel, kein Hell-Umschalter', () => {
  assert.doesNotMatch(html, /data-theme|hell|light|prefers-color-scheme/i);
  assert.doesNotMatch(css, /prefers-color-scheme|data-theme|\[data-hell|\.hell\b/i);
  assert.match(css, /color-scheme:dark/);
});

test('admin/index.html: Logo-Link ohne Kasten, 44 px Trefferfläche, Bild 28 px, Fokusring', () => {
  assert.match(html, /<a class="kopf-logo" href="\/"[^>]*><img [^>]*alt="OpenDarts">/);
  const regel = css.match(/\.kopf-logo\{([^}]*)\}/)[1];
  assert.match(regel, /width:44px/);
  assert.match(regel, /height:44px/);
  assert.match(regel, /border:0/);
  assert.match(regel, /background:none/);
  assert.match(regel, /box-shadow:none/);
  assert.match(css, /\.kopf-logo img\{[^}]*width:28px;height:28px/);
  assert.match(css, /a:focus-visible,button:focus-visible\{outline:2px solid var\(--fokus\)/);   // Fokusring für alle Links, auch das Logo
  assert.doesNotMatch(css.replace(/\.kopf-logo\{[^}]*\}/, ''), /\.kopf-logo(?![\w-])[^{]*\{[^}]*(border|background|box-shadow):(?!none|0|transparent)/, 'Kasten-Regel am Logo');
});

test('admin/index.html: die drei Kacheln führen an die richtigen Ziele', () => {
  const ziele = [...html.matchAll(/<a class="kachel[^"]*" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(ziele, ['/verwaltung.html', '/admin/statistik/', '/']);
  assert.match(html, /<h1>Ver<em>waltung\.<\/em><\/h1>/);
  assert.match(html, /Was möchten Sie tun\?/);
  assert.match(html, /Wie oft die App besucht wird\./);
});

test('admin/index.html: verlinkte Dateien (Stile, Schriften, Bilder) liegen vor', () => {
  for (const m of html.matchAll(/\s(?:href|src)="(\.\.\/assets\/[^"]+)"/g)) {
    assert.ok(existsSync(join(WURZEL, 'admin', m[1])), m[1]);
  }
  for (const m of css.matchAll(/url\("(fonts\/[^"]+)"\)/g)) assert.ok(existsSync(join(WURZEL, 'assets', m[1])), m[1]);
});

test('build.mjs: baut admin/ mit', () => {
  assert.match(build, /const ORDNER = \['', 'admin', 'assets'/);
});

const dist = process.env.DARTS_DIST ? resolve(REPO, process.env.DARTS_DIST) : join(REPO, 'dist');
test('dist: admin/index.html liegt vor, ohne Statistik-Ordner', { skip: existsSync(join(dist, 'index.html')) ? false : 'dist/ nicht gebaut' }, () => {
  assert.ok(existsSync(join(dist, 'admin/index.html')));
  assert.ok(existsSync(join(dist, 'assets/admin-start.css')));
  assert.ok(!existsSync(join(dist, 'admin/statistik')));
});
