// The winner picture (assets/tournament-winner.js): what it shows, how it is drawn on a recording canvas,
// how it is shared or saved. Colours and positions are compared with the template in the browser, not here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { plain } from './tournament-page-helper.mjs';
import { create, kernel, open, playOut } from './tournament-dom.mjs';
import { liesRoh } from './hilfe.mjs';

const NAMES = ['Alex', 'Robin', 'Sam', 'Kim'];
const NOW = Date.UTC(2031, 4, 17, 12);

// A canvas that notes every text with its size; a letter is half as wide as the font is high
function recordingContext() {
  const texts = [];
  const size = () => Number(/(\d+)px/.exec(context.font)[1]);
  const context = {
    texts, font: '10px x',
    measureText: (text) => ({ width: [...text].length * size() / 2 }),
    fillText: (text, x, y) => texts.push({ text, x, y, size: size(), width: [...text].length * size() / 2 }),
    createRadialGradient: () => ({ addColorStop() {} }),
    fillRect() {}, save() {}, restore() {}, translate() {}, scale() {}, drawImage() {},
  };
  return context;
}

const winner = () => open().window.TournamentWinner;
function painted(cup, now = NOW) {
  const context = recordingContext(), Winner = winner();
  Winner.paint(context, Winner.data(cup, now), null);
  return context.texts;
}
const words = (texts) => texts.map((t) => t.text);
const statistics = (state, lines) => Object.fromEntries(state.matches.filter((m) => m.players.every(Boolean)).map((m) => [m.id, m.players.map((id) => (
  lines[state.players.find((p) => p.id === id).name] || { high: 0, max180: 0 }))]));
const finished = (names = NAMES, options) => playOut(create(names, options));

test('places are found by their number, the podium stands as 2, 1, 3', () => {
  const state = finished(NAMES, { format: 'knockout', thirdPlace: true });
  const places = Object.fromEntries(kernel.standings(state).map((s) => [s.place, s.players]));
  const nameOf = (id) => state.players.find((p) => p.id === id).name;
  const picture = winner().data({ state, stats: {} }, NOW);
  assert.deepEqual(plain(picture.podium.map((s) => s.place)), [2, 1, 3]);
  for (const step of picture.podium) assert.deepEqual(plain(step.names), plain(places[step.place].map(nameOf)));
});

test('with two players there is no third step', () => {
  const picture = winner().data({ state: finished(['Alex', 'Robin']), stats: {} }, NOW);
  assert.deepEqual(plain(picture.podium.map((s) => s.place)), [2, 1]);
});

test('two losers of the semi-finals share the third step', () => {
  const picture = winner().data({ state: finished(NAMES, { format: 'knockout' }), stats: {} }, NOW);
  assert.equal(picture.podium.find((s) => s.place === 3).names.length, 2);
  const texts = words(painted({ state: finished(NAMES, { format: 'knockout' }), stats: {} }));
  assert.equal(texts.filter((t) => /^(ALEX|ROBIN|SAM|KIM)$/.test(t)).length, 4);
});

test('a winner who has left before the match for third place is still the winner', () => {
  let state = create(NAMES, { format: 'knockout', thirdPlace: true }), now = 1000000, champion = null;
  for (let i = 0; i < 4 && !champion; i++) {
    const proposals = kernel.nextMatches(state).map((p) => [p, state.matches.find((m) => m.id === p.matchId)]);
    const [proposal, match] = proposals.find(([, m]) => !m.third) || proposals[0];
    state = kernel.finish(kernel.start(state, proposal, now), match.id, [1, 0], now += 60000);
    champion = kernel.standings(state).find((s) => s.place === 1)?.players[0] || null;
  }
  assert.ok(champion);
  const name = state.players.find((p) => p.id === champion).name;
  state = plain(kernel.leave(state, champion, now));
  const picture = winner().data({ state, stats: {} }, NOW);
  assert.deepEqual(plain(picture.podium.find((s) => s.place === 1).names), [name]);
});

test('without 180s and without a finish neither figure appears', () => {
  const texts = words(painted({ state: finished(), stats: {} }));
  assert.ok(!texts.some((t) => /FINISH|180ER/.test(t)), texts.join(' | '));
  assert.ok(texts.includes('SIEGEREHRUNG') && texts.includes('OPENDARTS.EU'));
});

test('each figure appears on its own; a tie names everybody who shares it', () => {
  const state = finished();
  const stats = statistics(state, { Alex: { high: 0, max180: 1 }, Sam: { high: 0, max180: 1 } });
  const picture = winner().data({ state, stats }, NOW);
  assert.equal(picture.finish, null);
  assert.equal(picture.max180.value, 3);
  assert.deepEqual(plain(picture.max180.names).sort(), ['Alex', 'Sam']);
  const texts = words(painted({ state, stats }));
  assert.ok(texts.includes('MEISTE 180ER') && !texts.includes('HÖCHSTES FINISH'));
});

test('more than three who share a figure end in the number of the others', () => {
  const names = ['A', 'B', 'C', 'D', 'E'];
  const state = finished(names);
  const stats = statistics(state, Object.fromEntries(names.map((n) => [n, { high: 40, max180: 0 }])));
  const texts = words(painted({ state, stats }));
  assert.ok(texts.includes('+ 3 WEITERE'), texts.join(' | '));
});

test('the title carries the given name or TURNIER, and the day of the last match', () => {
  const state = finished(['Alex', 'Robin']);
  const day = new Intl.DateTimeFormat('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' })
    .format(Math.max(...state.matches.map((m) => m.endedAt)));
  assert.ok(words(painted({ state, stats: {} })).includes('TURNIER · ' + day));
  assert.ok(words(painted({ state, stats: {}, title: 'Freitagsrunde' })).includes('FREITAGSRUNDE · ' + day));
});

test('without any thrown match the picture carries the day it is made', () => {
  const state = plain(kernel.leave(create(['Alex', 'Robin']), 'p2', 5000));
  assert.equal(winner().data({ state, stats: {} }, NOW).endedAt, NOW);
});

test('long names get smaller and end in an ellipsis, never cut without one', () => {
  const long = ['M'.repeat(40), 'W'.repeat(16)];
  const texts = painted({ state: finished(long), stats: {}, title: 'T'.repeat(40) });
  const podium = texts.filter((t) => /^[MW]/.test(t.text));
  assert.equal(podium.length, 2);
  assert.ok(podium.some((t) => /^M+…$/.test(t.text)), words(podium).join(' | '));
  assert.ok(podium.some((t) => t.text === 'W'.repeat(16)));
  assert.deepEqual(podium.map((t) => t.size), [24, 24], 'the longest name sets the size for all');
  assert.ok(podium.every((t) => t.width <= 307), words(podium).join(' | '));
  const title = texts.find((t) => t.text.startsWith('TTT'));
  assert.match(title.text, /… · \d\d\.\d\d\.\d{4}$/);
});

test('every text stays inside the picture, also with three shared places and figures', () => {
  const names = ['A', 'B', 'C', 'D', 'E'];
  const state = finished(names, { format: 'knockout' });
  const stats = statistics(state, Object.fromEntries(names.map((n) => [n, { high: 40, max180: 1 }])));
  for (const t of painted({ state, stats })) assert.ok(t.y > 0 && t.y < 1350, `${t.text} at ${t.y}`);
});

// ---------- sharing and saving ----------

// encoded: what the canvas gives for each attempt; logo: whether the image loads; fonts: the font set of the page
// unreadable: the finished picture cannot be read back for saving
function device({ share, canShare = () => true, encoded = [], logo = true, fonts, unreadable = false } = {}) {
  const links = [], shared = [], sources = [], contexts = [];
  class File { constructor(parts, name, options) { Object.assign(this, { parts, name, type: options.type }); } }
  class Image { set src(path) { sources.push(path); if (logo) this.onload(); else this.onerror(); } }
  class FileReader {
    readAsDataURL(blob) {
      if (unreadable) { this.error = new Error('NotReadableError'); return this.onerror(); }
      this.result = `data:image/png;size=${blob.size}`;
      this.onload();
    }
  }
  const canvas = () => ({
    getContext: () => { contexts.push(recordingContext()); return contexts[contexts.length - 1]; },
    toBlob: (done) => done(encoded.length ? encoded.shift() : { size: 1 }),
  });
  const element = (el) => {
    if (el.tagName === 'canvas') return Object.assign(el, canvas());
    if (el.tagName === 'a') el.click = () => links.push({ name: el.download, href: el.href });
    return el;
  };
  const extra = {
    element, File, FileReader, Image, fonts,
    navigator: share ? { share: (data) => { shared.push(data); return share(); }, canShare } : {},
  };
  const state = finished(['Alex', 'Robin']);
  const page = open({ state, extra });
  return { page, links, shared, sources, contexts, cup: { state, stats: {} }, Winner: page.window.TournamentWinner };
}
const failure = (name) => () => Promise.reject(Object.assign(new Error(name), { name }));

test('without a share sheet for files the picture is saved as a PNG', async () => {
  const d = device();
  await d.Winner.share(d.cup);
  assert.equal(d.links.length, 1);
  assert.equal(d.links[0].href, 'data:image/png;size=1');
  assert.match(d.links[0].name, /^turnier-\d{4}-\d\d-\d\d\.png$/);
  assert.deepEqual(d.sources, ['assets/favicon.svg']);
});

test('a device that shares no files saves it too', async () => {
  const d = device({ share: async () => {}, canShare: () => false });
  await d.Winner.share(d.cup);
  assert.deepEqual([d.shared.length, d.links.length], [0, 1]);
});

test('with a share sheet the file is shared and nothing is saved', async () => {
  const d = device({ share: async () => {} });
  await d.Winner.share(d.cup);
  assert.equal(d.shared[0].files[0].type, 'image/png');
  assert.equal(d.links.length, 0);
});

test('closing the share sheet is no error; another refusal saves the file', async () => {
  const closed = device({ share: failure('AbortError') });
  await closed.Winner.share(closed.cup);
  assert.equal(closed.links.length, 0);
  const refused = device({ share: failure('NotAllowedError') });
  await refused.Winner.share(refused.cup);
  assert.equal(refused.links.length, 1);
});

test('a second tap while the sheet is open does nothing', async () => {
  let close;
  const d = device({ share: () => new Promise((resolve) => { close = resolve; }) });
  const first = d.Winner.share(d.cup);
  await new Promise((resolve) => setImmediate(resolve));
  await d.Winner.share(d.cup);
  assert.equal(d.shared.length, 1);
  close();
  await first;
  await Promise.all([d.Winner.share(d.cup), new Promise((resolve) => setImmediate(resolve)).then(() => close())]);
  assert.equal(d.shared.length, 2, 'free again after closing');
});

test('one state is drawn once, a corrected one again', async () => {
  const d = device();
  await d.Winner.prepare(d.cup);
  await d.Winner.prepare(d.cup);
  assert.equal(d.sources.length, 1);
  await d.Winner.prepare({ ...d.cup, title: 'Neu' });
  assert.equal(d.sources.length, 2);
});

test('nothing is sent anywhere: the script knows no way out but the share sheet and a local link', () => {
  assert.doesNotMatch(liesRoh('assets/tournament-winner.js'), /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|https?:\/\//);
});

test('a font or a logo that does not load still gives a picture with all its words', async () => {
  const fonts = { load: () => Promise.reject(new Error('NetworkError')), ready: new Promise(() => {}), addEventListener() {} };
  for (const broken of [{ fonts }, { logo: false }]) {
    const d = device(broken);
    await d.Winner.share(d.cup);
    assert.equal(d.links.length, 1);
    assert.ok(words(d.contexts[d.contexts.length - 1].texts).includes('SIEGEREHRUNG'));
  }
});

test('a picture that cannot be read back for saving is said on the page, with and without a share sheet', async () => {
  for (const share of [undefined, failure('NotAllowedError')]) {
    const { page, links } = device({ share, unreadable: true });
    await page.pressButton(share ? 'SIEGER-BILD TEILEN' : 'SIEGER-BILD SPEICHERN');
    assert.equal(links.length, 0);
    assert.deepEqual(page.text('.cup-alert'), ['Das Sieger-Bild konnte nicht erstellt werden.']);
  }
});

test('after a picture that failed the next tap draws again, and the old sentence is gone', async () => {
  const d = device({ encoded: [null, null] });
  const { page } = d;
  await assert.rejects(d.Winner.prepare(d.cup));
  await page.pressButton('SIEGER-BILD SPEICHERN');
  assert.deepEqual(page.text('.cup-alert'), ['Das Sieger-Bild konnte nicht erstellt werden.']);
  await page.pressButton('SIEGER-BILD SPEICHERN');
  assert.equal(d.links.length, 1);
  assert.deepEqual(page.text('.cup-alert').filter(Boolean), []);
  page.listeners.resize();
  assert.deepEqual(page.text('.cup-alert'), []);
});

test('the picture is drawn only after its own font has been asked for and has arrived', async () => {
  const asked = [];
  let arrive;
  const fonts = { load: (font) => { asked.push(font); return new Promise((resolve) => { arrive = resolve; }); }, ready: new Promise(() => {}), addEventListener() {} };
  const d = device({ fonts });
  const picture = d.Winner.prepare(d.cup);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual([asked, d.contexts.length], [['400 80px "Barlow Condensed"'], 0]);
  arrive([]);
  await picture;
  assert.equal(d.contexts.length, 1);
});
