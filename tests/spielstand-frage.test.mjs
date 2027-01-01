// Opening a page with a stored game asks first: continue it or start a new one. Only a reload goes straight back into the game.
// The real page code runs in the stub DOM (tests/seite-lauf.mjs); the elements of the question are plain recording nodes.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { ladeSeite, element } from './seite-lauf.mjs';
import { lies } from './hilfe.mjs';
import OLD_GAMES from './bobs27-old-save.mjs';

const opt = { skip: process.env.DARTS_WURZEL ? 'built version: the source is tested' : false };
const SPIELSTAND_JS = lies('assets/spielstand.js');
const ENDE = `\n;globalThis.__T={ dart, get EINST(){return EINST}, get D(){return D}, get runde(){return runde}, get laeuft(){return spielLaeuft}, get dran(){return dranIdx}, get cp(){return runde.map(p=>p.cp)}, get botWirft(){return botWirft}, set botWirft(v){ if(typeof botWirft!=='undefined') botWirft=v }, get lanes(){return SP}, get over(){return spielVorbei}, undo(){ zurueck() } };`;
const storedAs = (page) => `od-spiel-v1-${page}`;
const NOW = 1.8e12, MINUTE = 60e3;

// A DOM node that remembers what was built
class Node {
  constructor(tag) { this.tag = tag; this.children = []; this.attributes = {}; this.className = ''; this.removed = false; }
  append(...c) { this.children.push(...c); }
  setAttribute(k, v) { this.attributes[k] = v; }
  remove() { this.removed = true; }
  cloneNode() { return this; }
  get text() { return this.children.map((c) => (typeof c === 'string' ? c : c.text)).join(''); }
  all(test) { return this.children.filter((c) => c instanceof Node).flatMap((c) => [...(test(c) ? [c] : []), ...c.all(test)]); }
}
const byClass = (root, name) => root.all((n) => n.className.split(' ').includes(name));

// type: how the page was opened, as the browser reports it; now: clock of this visit
function open(page, { stored = {}, type = 'navigate', now = NOW } = {}) {
  const added = [];
  const htmlClasses = new Set();
  let escape = null;   // the listener that holds Esc back
  const clicks = [];
  const s = ladeSeite({
    datei: `${page}.html`, pfad: `/${page}`, speicher: stored, ende: ENDE, elemente: { stat: element({ hidden: true }) },
    fenster: { performance: { getEntriesByType: () => [{ type }] }, Date: class extends Date { static now() { return now; } } },
    vorher: (f) => {
      const heading = new Node('h2'); heading.childNodes = [new Node('span')];
      const { getElementById, createElement, documentElement } = f.document;
      f.document.getElementById = (id) => (id === 'setupTitel' ? Object.assign(getElementById(id), { childNodes: heading.childNodes }) : getElementById(id));
      f.document.body.append = (n) => added.push(n);
      documentElement.classList = { add: (c) => htmlClasses.add(c), remove: (c) => htmlClasses.delete(c), toggle() {}, contains: (c) => htmlClasses.has(c) };
      vm.runInContext(SPIELSTAND_JS, f, { filename: 'assets/spielstand.js' });
      const { addEventListener } = f.document;
      f.document.addEventListener = (type, fn, capture) => { if (type === 'keydown' && fn.name === 'holdEscape') escape = fn; else { if (type === 'click') clicks.push(fn); addEventListener(type, fn, capture); } };
      f.document.removeEventListener = (type, fn) => { if (fn === escape) escape = null; };
      const resume = f.GameSave.resume;   // recording nodes only while the question is built, the page's own dummies otherwise
      f.GameSave.resume = (...a) => { f.document.createElement = (tag) => new Node(tag); try { return resume(...a); } finally { f.document.createElement = createElement; } };
    },
  });
  const question = added.find((n) => n.id === 'wfDlg') || null;
  return { ...s, question, htmlClasses, held: (e) => escape(e), holding: () => escape !== null, follow: (href) => clicks.forEach((fn) => fn({ target: { closest: (sel) => (sel === 'a[href]' ? { target: '', getAttribute: () => href } : null) } })), tiles: question ? byClass(question, 'wf-stand').flatMap((r) => r.children.map((t) => t.children.map((c) => c.text))) : null };
}
const text = (s) => byClass(s.question, 'wf-text')[0].text;
const press = (s, name) => byClass(s.question, name)[0].onclick();
const single = (n) => ({ n, m: 1, x: 10, y: -90 });

// Start a game, throw the darts and hand over the storage
function play(page, darts, { bot = false } = {}) {
  const s = open(page);
  assert.equal(s.question, null, 'no stored game, no question');
  if (bot) { if (['zusammen', 'gegen'].includes(s.T.EINST.modus)) s.T.EINST.modus = 'gegen'; s.elemente.sBot.onclick(); }
  s.elemente.sLos.onclick();
  if (bot) s.T.botWirft = false;
  darts.forEach((d) => s.T.dart(d));
  assert.ok(s.ls[storedAs(page)], 'the running game is stored');
  return s.ls;
}

// Per game: one throw, then distinct values written into the stored state, and the values the question must show for them
const D1 = { n: 1, m: 2, x: 0, y: -160 }, MISS = { n: 0, m: 0, x: 0, y: -200 };
const GAMES = {
  x01: { dart: single(20), edit: (z) => { z.ps[0].legs = 2; }, tiles: [['REST', '481'], ['LEGS', '2']] },
  121: { dart: single(20), edit: (z) => { z.g.ziel = 124; z.cp[0].cp = 123; z.sitz.versuche = 7; }, tiles: [['ZIEL', '124'], ['CHECKPOINT', '123'], ['VERSUCHE', '7']] },
  61: { dart: single(20), edit: (z) => { z.g.ziel = 71; z.sitz.versuche = 7; }, tiles: [['ZIEL', '71'], ['VERSUCHE', '7']] },
  leiter170: { dart: MISS, edit: (z) => { z.g.ziel = 68; z.rn = 4; z.ps[0].checks = 3; }, tiles: [['ZIEL', '68'], ['RUNDE', '4'], ['CHECKS', '3']] },
  random: { dart: MISS, edit: (z) => { z.gr[0].ziel = 68; z.rn = 4; z.ps[0].checks = 3; }, tiles: [['ZIEL', '68'], ['RUNDE', '4'], ['CHECKS', '3']] },
  atc: { dart: single(1), edit: (z) => { z.spieler[0].s.darts = 9; }, tiles: [['ZIEL', '2'], ['DARTS', '9']] },
  shanghai: { dart: single(1), edit: (z) => { z.gs.runde = 3; z.spieler[0].s.punkte = 42; }, tiles: [['RUNDE', '3'], ['PUNKTE', '42']] },
  baseball: { dart: single(1), edit: (z) => { z.gs.inning = 3; z.spieler[0].s.total = 5; }, tiles: [['INNING', '3'], ['RUNS', '5']] },
  cricket: { dart: single(20), edit: (z) => { z.runde = 6; z.spieler[0].punkte = 80; }, tiles: [['RUNDE', '6'], ['PUNKTE', '80']], turn: 'Spieler 1' },
  killer: { dart: MISS, edit: (z) => { z.spieler[0].zahl = 17; z.spieler[0].leben = 2; }, tiles: [['ZAHL', '17'], ['LEBEN', '2']], turn: 'Spieler 1' },
  halveit: { dart: single(20), edit: (z) => { z.rn = z.ziele.length; }, tiles: [['RUNDE', '8'], ['ZIEL', 'BULL'], ['PUNKTE', '60']] },
  t20: { dart: single(20), edit: (z) => { z.rn = 5; z.ps[0].pkt = 14; }, tiles: [['AUFNAHME', '5'], ['PUNKTE', '14']] },
  '100darts': { dart: single(20), edit: (z) => { z.ps[0].darts = 31; }, tiles: [['DARTS', '31'], ['PUNKTE', '20']] },
  bobs27: { dart: MISS, edit: (z) => { z.sp[0].pos = 3; z.sp[0].score = 45; }, tiles: [['ZIEL', 'D4'], ['PUNKTE', '45']] },
  doppelrunde: { dart: D1, edit: (z) => { z.sp[0].hits = 6; }, tiles: [['ZIEL', 'D2'], ['TREFFER', '6']] },
};
function edited(ls, page, change) {
  const entry = JSON.parse(ls[storedAs(page)]);
  change(entry.state, entry);
  return { ...ls, [storedAs(page)]: JSON.stringify(entry) };
}

for (const [page, g] of Object.entries(GAMES)) {
  test(`${page}: opening the page with a stored game asks and shows its values, without starting the game`, opt, () => {
    const s = open(page, { stored: edited(play(page, [g.dart]), page, g.edit), now: NOW + 12 * MINUTE });
    assert.deepEqual(s.tiles, g.tiles);
    assert.equal(text(s), `Du hast hier noch ein Spiel offen, zuletzt gespielt vor 12 Minuten.${g.turn ? ` Am Zug: ${g.turn}.` : ''}`);
    assert.equal(s.T.laeuft, false, 'no game runs behind the question');
    assert.ok(s.htmlClasses.has('spiel-frage'), 'the start screen is hidden');
    assert.ok(s.ls[storedAs(page)], 'nothing is deleted before the answer');
  });

  test(`${page}: WEITERSPIELEN brings the game back exactly as a reload does`, opt, () => {
    const stored = play(page, [g.dart]);
    const reloaded = open(page, { stored, type: 'reload' });
    assert.equal(reloaded.question, null, 'a reload does not ask');
    assert.equal(reloaded.T.laeuft, true, 'a reload continues the game');
    const s = open(page, { stored });
    press(s, 'los');
    assert.equal(s.T.laeuft, true);
    assert.ok(s.question.removed && !s.htmlClasses.has('spiel-frage'), 'the question is gone');
    for (const t of [s, reloaded]) t.T.dart(g.dart);   // the next dart is counted and stored
    const state = (t) => JSON.parse(t.ls[storedAs(page)]).state;
    assert.deepEqual(state(s), state(reloaded));
    assert.notDeepEqual(state(s), JSON.parse(stored[storedAs(page)]).state);
  });

  test(`${page}: NEUES SPIEL deletes the stored game and leaves the start screen`, opt, () => {
    const s = open(page, { stored: play(page, [g.dart]) });
    press(s, 'wf-leise');
    assert.equal(s.ls[storedAs(page)], undefined);
    assert.equal(s.T.laeuft, false);
    assert.ok(s.question.removed && !s.htmlClasses.has('spiel-frage'), 'the start screen shows');
    assert.equal(open(page, { stored: s.ls }).question, null, 'the next visit does not ask again');
  });
}

// Bob's 27 had an "out at" setting that ended a lane below 0. Settings and games stored with it still load, and the game goes on
test('bobs27: a game stored with the removed "out at" setting goes on below 0', opt, () => {
  const stored = edited(play('bobs27', [MISS]), 'bobs27', (z, entry) => {
    const fp = JSON.parse(entry.fp);
    entry.fp = JSON.stringify({ ...fp, e: [...fp.e.filter(([k]) => k !== 'aus'), ['aus', 'null']] });
    z.g.aus = 'null';
    z.sp[0].score = 1;
    z.sp[0].raus = false;
  });
  stored['tjbobs27.einst'] = JSON.stringify({ bull: 1, aus: 'null' });
  const s = open('bobs27', { stored, type: 'reload' });
  assert.equal(s.T.laeuft, true, 'the stored game is not discarded as changed');
  s.T.dart(MISS);
  s.T.dart(MISS);
  const { state } = JSON.parse(s.ls[storedAs('bobs27')] || '{}');
  assert.ok(state, 'the game is still running and stored');
  const [lane] = state['sp'];
  assert.deepEqual([lane.score, lane.pos, lane.fertig], [-1, 1, false]);
});

// Stored games of the version that still had "out at". A lane it marked as out on the last target has nothing left to throw;
// a lane out earlier goes on.
const reloadOld = (name) => open('bobs27', { stored: { [storedAs('bobs27')]: JSON.stringify(OLD_GAMES[name]), 'tjbobs27.einst': JSON.stringify({ bull: 0 }), 'tjbobs27.v1': JSON.stringify({ mit: name.includes('Bot') ? [0] : [0, 1], profile: [{ name: 'Player 1' }, { name: 'Player 2' }] }) }, type: 'reload' });
const thrown = (s) => s.T.lanes.map((lane) => lane.darts);
const missAs = (s, count, bot = false) => { for (let i = 0; i < count; i++) { s.T.botWirft = bot; s.T.dart(MISS); s.T.botWirft = false; } };

for (const [name, bot] of [['outOnLastTargetOtherThrowing', false], ['outOnLastTargetBotThrowing', true]]) {
  test(`bobs27: an old stored lane out on the last target gets no extra visit (${name})`, opt, () => {
    const s = reloadOld(name);
    assert.equal(s.T.laeuft, true, 'the old game is restored');
    assert.deepEqual(thrown(s), [60, 58]);
    missAs(s, 2, bot);
    missAs(s, 3);
    assert.deepEqual(thrown(s), [60, 60]);
    assert.equal(s.T.over, true, 'the game is over after the last visit of the other seat');
  });
}

test('bobs27: undo after restoring an old game does not reopen the lane that was out on the last target', opt, () => {
  const s = reloadOld('outOnLastTargetOtherThrowing');
  s.T.undo();
  assert.deepEqual(thrown(s), [60, 57]);
  missAs(s, 6);
  assert.deepEqual(thrown(s), [60, 60]);
});

test('bobs27: an old game stored right after the last dart of the lane that fell out passes to the other seat', opt, () => {
  const s = reloadOld('outOnLastTargetJustThrown');
  missAs(s, 4);
  assert.deepEqual(thrown(s), [60, 60]);
});

test('bobs27: an old stored lane that was out before the last target throws again', opt, () => {
  const s = reloadOld('outInTheMiddle');
  assert.deepEqual(thrown(s), [15, 19]);
  missAs(s, 3);
  assert.deepEqual(thrown(s), [16, 21]);
});

for (const page of ['121', '61']) {
  test(`${page}: a new game after the question starts from the beginning, not from the last session`, opt, () => {
    const start = page === '121' ? 121 : 61;
    const stored = play(page, [single(20)]);
    const session = Object.keys(stored).find((k) => k.endsWith('.sitzung'));
    stored[session] = JSON.stringify({ ...JSON.parse(stored[session]), cp: [123] });
    const s = open(page, { stored });
    press(s, 'wf-leise');
    s.elemente.sLos.onclick();
    assert.deepEqual([...s.T.cp], [start]);
  });
}

test('121: leaving on purpose also ends the session, so the next game starts from the beginning', opt, () => {
  const s = open('121', { stored: play('121', [single(20)]), type: 'reload' });
  const sessions = () => Object.keys(s.ls).filter((k) => k.endsWith('.sitzung'));
  assert.equal(sessions().length, 1);
  s.eigenschaften.verlJa.onclick();
  assert.deepEqual(sessions(), []);
});

test('x01: a game against a bot names who is to throw', opt, () => {
  const stored = play('x01', [single(20)], { bot: true });
  const bot = JSON.parse(stored[storedAs('x01')]).state.bots[0].name;
  assert.match(text(open('x01', { stored })), /Am Zug: Spieler 1\.$/);
  assert.ok(text(open('x01', { stored: edited(stored, 'x01', (z) => { z.dran = 1; }) })).endsWith(`Am Zug: ${bot}.`));
});

test('the question tells how long ago the last throw was', opt, () => {
  const stored = play('x01', [single(20)]);
  const after = (ms) => text(open('x01', { stored, now: NOW + ms }));
  assert.match(after(59e3), /zuletzt gespielt gerade eben\.$/);
  assert.match(after(MINUTE), /vor 1 Minute\.$/);
  assert.match(after(59 * MINUTE), /vor 59 Minuten\.$/);
  assert.match(after(60 * MINUTE), /vor 1 Stunde\.$/);
  assert.match(after(49 * 60 * MINUTE), /vor 2 Tagen\.$/);
  assert.equal(after(-MINUTE), 'Du hast hier noch ein Spiel offen.', 'a clock that was set back');
  for (const saved of ['gestern', null, undefined]) assert.equal(text(open('x01', { stored: edited(stored, 'x01', (z, entry) => { entry.saved = saved; }) })), 'Du hast hier noch ein Spiel offen.');
});

test('Esc does not leave the page while the question is open, afterwards it works again', opt, () => {
  const s = open('x01', { stored: play('x01', [single(20)]) });
  const esc = () => { let stopped = false; const e = { key: 'Escape', target: { tagName: 'BODY' }, preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() { stopped = true; } }; s.held(e); return stopped; };
  assert.equal(esc(), true);
  press(s, 'wf-leise');
  assert.equal(s.holding(), false);
});

test('missing values leave out their tile; damaged player data discards the game instead of breaking the page', opt, () => {
  const stored = play('cricket', [single(20)]);
  assert.deepEqual(open('cricket', { stored: edited(stored, 'cricket', (z) => { delete z.runde; }) }).tiles, [['PUNKTE', '0']]);
  const x01 = open('x01', { stored: edited(play('x01', [single(20)]), 'x01', (z) => { z.ps = []; }) });
  assert.deepEqual([x01.tiles, x01.question !== null], [[], true], 'values that cannot be read: the question comes without them');
  const s = open('cricket', { stored: edited(stored, 'cricket', (z) => { z.spieler = [null, null]; }) });
  assert.equal(s.question, null);
  assert.equal(s.ls[storedAs('cricket')], undefined);
  assert.ok(!s.htmlClasses.has('spiel-frage'), 'the start screen shows');
});

test('the question is a named dialog and its focus starts on WEITERSPIELEN', opt, () => {
  const s = open('x01', { stored: play('x01', [single(20)]) });
  const box = byClass(s.question, 'dialog')[0];
  assert.equal(box.attributes.role, 'dialog');
  assert.equal(box.attributes['aria-labelledby'], s.question.all((n) => n.tag === 'h2')[0].id);
  assert.deepEqual(s.question.all((n) => 'autofocus' in n.attributes).map((n) => n.text), ['WEITERSPIELEN']);
});

test('a link to another page ends the running game; the login comes back to it and keeps it', opt, () => {
  const s = open('121', { stored: play('121', [single(20)]), type: 'reload' });
  const kept = { ...s.ls };
  s.follow('/login?rd=%2F121');
  assert.deepEqual(s.ls, kept);
  s.follow('/');
  assert.equal(s.ls[storedAs('121')], undefined);
});

test('following a link while the question is open keeps the game', opt, () => {
  const s = open('x01', { stored: play('x01', [single(20)]) });
  s.follow('/x01?online=1');
  assert.ok(s.ls[storedAs('x01')]);
  press(s, 'los');
  s.follow('/');
  assert.equal(s.ls[storedAs('x01')], undefined, 'after the answer it is a running game again');
});

test('WEITERSPIELEN takes the state another tab has written meanwhile', opt, () => {
  const stored = play('x01', [single(20)]);
  const s = open('x01', { stored });
  Object.assign(s.ls, edited(stored, 'x01', (z) => { z.ps[0].legs = 2; }));
  press(s, 'los');
  s.T.dart(single(20));   // the next dart stores the continued state
  assert.equal(JSON.parse(s.ls[storedAs('x01')]).state.ps[0].legs, 2);
});

test('WEITERSPIELEN keeps the game when account settings arrive while the question is open', opt, () => {
  const s = open('x01', { stored: play('x01', [single(20)]) });
  s.T.EINST.legs += 2;
  press(s, 'los');
  assert.equal(s.T.laeuft, true);
  assert.ok(s.ls[storedAs('x01')]);
});

test('WEITERSPIELEN shows the start screen when the game has ended in another tab', opt, () => {
  const s = open('x01', { stored: play('x01', [single(20)]) });
  delete s.ls[storedAs('x01')];
  press(s, 'los');
  assert.equal(s.T.laeuft, false);
  assert.ok(!s.htmlClasses.has('spiel-frage'), 'the start screen shows');
});
