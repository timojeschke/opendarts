// SPDX-License-Identifier: AGPL-3.0-or-later
// The drawn board must fit into its viewBox: a disc larger than the viewBox is cut flat on all four sides.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, ROOT), 'utf8');
const GAME_PAGES = 15;

const pages = readdirSync(ROOT).filter((name) => name.endsWith('.html') && read(name).includes('<svg id="board"'));

// Half the side of the square viewBox around the centre of the board
function viewBoxHalf(html) {
  const [x, y, width, height] = html.match(/<svg id="board" viewBox="([^"]+)"/)[1].split(' ').map(Number);
  assert.deepEqual([y, width, height], [x, -2 * x, -2 * x], 'viewBox is centred on the board');
  return -x;
}

// Outer edge of the disc and its outline; a page that draws two boards passes the disc radius as an argument
function discEdges(script, passedRadius) {
  const radiusOfDisc = passedRadius ?? script.match(/function baueScheibe\(svg,disc=([\d.]+)\)/)?.[1];
  return [...script.replaceAll('{r:disc,', `{r:${radiusOfDisc},`).matchAll(/el\('circle',\{r:([\d.]+),([^}]*)\},svg\)/g)].map(([, radius, attributes]) => {
    const stroke = attributes.match(/'stroke-width':([\d.]+)/);
    return Number(radius) + (stroke ? Number(stroke[1]) / 2 : 0);
  });
}

test('every game page has a board', () => assert.equal(pages.length, GAME_PAGES));

for (const page of pages) {
  test(`${page}: the board disc is not cut off`, () => {
    const html = read(page);
    const edges = discEdges(read(html.match(/<script src="(assets\/seite-[^"]+\.js)"/)[1]));
    assert.equal(edges.length, 2, 'disc and its outline');
    assert.ok(Math.max(...edges) < viewBoxHalf(html), `disc reaches ${Math.max(...edges)}`);
  });
}

test('x01.html: the larger disc of the bull-off board fits its own viewBox', () => {
  const script = read('assets/seite-x01.js');
  const radius = script.match(/baueScheibe\(ausBrett,([\d.]+)\)/)[1];
  const half = -Number(script.match(/id="ausBrett" viewBox="(-[\d.]+) /)[1]);
  const edge = Math.max(...discEdges(script, radius));
  assert.ok(edge < half && edge > half - 10, `disc reaches ${edge} of ${half}`);
});
