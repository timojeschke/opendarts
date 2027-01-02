// The tournament page and its menu (assets/tournament-page.js, tournament-menu.js) against a minimal DOM:
// what is drawn, what starts, what is refused. Layout is not covered here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, plain } from './tournament-page-helper.mjs';
import { create, kernel, open } from './tournament-dom.mjs';
import { liesRoh } from './hilfe.mjs';

const NAMES = ['Alex', 'Robin', 'Sam', 'Kim'];

test('without a stored tournament the setup is shown and there is no menu button', () => {
  const p = open();
  assert.equal(p.main.dataset.view, 'setup');
  assert.deepEqual(p.text('h1'), ['TURNIER ANLEGEN']);
  assert.equal(p.menu.hidden, true);
});

test('only an installed web app gets the class that keeps the space below the status bar', () => {
  assert.equal(open({ standalone: true }).root.classList.contains('web-app'), true);
  assert.equal(open({ standalone: false }).root.classList.contains('web-app'), false);
  assert.equal(open().root.classList.contains('web-app'), false);
});

test('names are drawn as text, never as markup', () => {
  const p = open({ state: create(['<img src=x>', 'Robin']) });
  assert.ok(p.text('.cup-name').includes('<img src=x>'));
  assert.equal(p.main.querySelectorAll('img').length, 0);
});

test('two players have no writer and nothing after the match, so neither heading appears', () => {
  const p = open({ state: create(['Alex', 'Robin']) });
  assert.equal(p.text('.cup-info')[0], '');
  assert.match(open({ state: create(NAMES) }).text('.cup-info')[0], /^Schreiber.+Danach.+/);
});

test('the start button starts the match, stores it and opens X01 for it', () => {
  const p = open({ state: create(NAMES) });
  p.pressButton('SPIEL STARTEN');
  const running = p.stored().matches.filter((m) => m.status === 'running');
  assert.equal(running.length, 1);
  assert.equal(p.location.href, '/x01?turnier=' + running[0].id);
  p.location.href = '';
  const again = open({ state: p.stored() });
  again.pressButton('WEITERSPIELEN');
  assert.equal(again.location.href, '/x01?turnier=' + running[0].id);
});

test('if the start cannot be stored the page stays and says so', () => {
  const p = open({ state: create(NAMES) });
  p.storage.full = true;
  p.pressButton('SPIEL STARTEN');
  assert.equal(p.location.href, '');
  assert.deepEqual(p.text('.cup-alert'), ['Speichern nicht möglich. Speicher voll oder gesperrt.']);
});

test('the statistics have no column of 180s while none was thrown', () => {
  const p = open({ state: create(NAMES) });
  p.pressButton('STATISTIK');
  assert.deepEqual(p.text('th'), ['Name', 'Finish']);
});

test('a joining player is added once; the same name again is refused in the dialog', () => {
  const p = open({ state: create(NAMES) });
  const join = (name) => {
    p.openMenu();
    p.dialog('SPIELER KOMMT DAZU');
    p.body.querySelector('.cup-input').value = name;
    p.body.querySelector('form').onsubmit({ preventDefault() {} });
  };
  join('  Jule ');
  assert.deepEqual(p.stored().players.map((x) => x.name), [...NAMES, 'Jule']);
  join('Anne  Straße');
  assert.equal(p.stored().players.at(-1).name, 'Anne Straße');
  for (const again of ['jule', 'ANNE STRASSE', 'Anne\u00a0Straße']) {
    join(again);
    assert.equal(p.message(), 'Diesen Namen gibt es schon.', again);
  }
  assert.equal(p.stored().players.length, 6);
});

test('leaving asks first; cancelling changes nothing', () => {
  const p = open({ state: create(NAMES) });
  p.openMenu();
  p.dialog('SPIELER GEHT');
  p.dialog('Sam');
  p.dialog('ABBRECHEN');
  assert.ok(p.stored().players.every((x) => x.left === null));
  p.openMenu();
  p.dialog('SPIELER GEHT');
  p.dialog('Sam');
  p.dialog('SPIELER GEHT');
  assert.deepEqual(p.stored().players.filter((x) => x.left !== null).map((x) => x.name), ['Sam']);
});

test('what the kernel refuses appears as a sentence and nothing changes', () => {
  const p = open({ state: create(NAMES) });
  p.openMenu();
  p.dialog('SPIELER KOMMT DAZU');
  p.body.querySelector('.cup-input').value = 'x'.repeat(41);
  p.body.querySelector('form').onsubmit({ preventDefault() {} });
  assert.equal(p.message(), 'Bitte einen Namen mit 1 bis 40 Zeichen eingeben.');
  assert.equal(p.stored().players.length, 4);
});

test('every refusal the menu knows matches a message of the kernel', () => {
  const messages = ['', '-knockout', '-schedule', '-pairings', '-table', '-restore']
    .map((part) => liesRoh(`assets/tournament${part}.js`)).join('\n');
  const menu = liesRoh('assets/tournament-menu.js');
  const patterns = [...menu.matchAll(/^\s+\[\/(.+)\/(i?), \(\) =>/gm)].map((m) => new RegExp(m[1], m[2]));
  assert.ok(patterns.length >= 11);
  assert.deepEqual(patterns.filter((pattern) => !pattern.test(messages)).map(String), []);
});

test('a result is corrected in the stored tournament', () => {
  const played = (() => {
    const state = create(NAMES);
    const proposal = kernel.nextMatches(state)[0];
    return plain(kernel.finish(kernel.start(state, proposal, 0), proposal.matchId, [1, 0], 0));
  })();
  const p = open({ state: played });
  const match = played.matches.find((m) => m.status === 'done');
  const [a, b] = match.players.map((id) => played.players.find((x) => x.id === id).name);
  p.openMenu();
  p.dialog('ERGEBNIS KORRIGIEREN');
  p.dialog(`${a} 1 : 0 ${b}`);
  p.dialog('0 : 1');
  assert.deepEqual(p.stored().matches.find((m) => m.id === match.id).legs, [0, 1]);
});

test('ending the tournament asks, then removes it and the stored running game', () => {
  const p = open({ state: create(NAMES) });
  p.storage.data['od-spiel-v1-x01-tournament'] = '{}';
  p.openMenu();
  p.dialog('TURNIER BEENDEN');
  p.dialog('TURNIER BEENDEN');
  assert.deepEqual(plain(p.storage.data), {});
  assert.equal(p.main.dataset.view, 'setup');
});

const typeLegs = (p, name, count) => { for (let i = 0; i < count; i++) p.dialog(name + ': ein Leg mehr'); };
const saveButton = (p) => p.body.querySelector('.los');
function handSheet(state) {
  const p = open({ state });
  p.pressButton('ERGEBNIS EINTRAGEN');
  const match = state.matches.find((m) => m.id === kernel.nextMatches(state)[0].matchId);
  const names = match.players.map((id) => state.players.find((x) => x.id === id).name);
  return { p, match, names };
}

test('a result by hand is stored for the match of the card and shown as such in the list', () => {
  const { p, match, names } = handSheet(create(NAMES, { legsToWin: 3 }));
  typeLegs(p, names[0], 3);
  typeLegs(p, names[1], 1);
  saveButton(p).onclick();
  const stored = p.stored().matches.find((m) => m.id === match.id);
  assert.deepEqual([stored.status, stored.legs], ['done', [3, 1]]);
  assert.ok(kernel.isByHand(stored));
  p.pressButton('SPIELE');
  assert.deepEqual(p.text('.cup-byhand'), ['von Hand']);
  assert.equal(p.body.querySelector('.dialog'), null);
  assert.ok(p.focused().classList.contains('cup-hand'), 'the focus goes on to the next match');
});

test('only one player can reach the legs of the match, and only then it can be saved', () => {
  const { p, names } = handSheet(create(NAMES, { legsToWin: 11 }));
  const more = (name) => p.body.querySelectorAll('button').find((b) => b.attributes['aria-label'] === name + ': ein Leg mehr');
  assert.equal(saveButton(p).disabled, true);
  typeLegs(p, names[0], 11);
  assert.equal(more(names[0]).disabled, true);
  assert.equal(saveButton(p).disabled, false);
  typeLegs(p, names[1], 10);
  assert.equal(more(names[1]).disabled, true);
  p.dialog(names[0] + ': ein Leg weniger');
  assert.equal(saveButton(p).disabled, true);
});

test('a running match takes no result by hand', () => {
  const state = create(NAMES);
  assert.ok(open({ state }).buttons().includes('ERGEBNIS EINTRAGEN'));
  const p = open({ state: plain(kernel.start(state, kernel.nextMatches(state)[0], 5)) });
  assert.ok(!p.buttons().includes('ERGEBNIS EINTRAGEN'));
  assert.deepEqual(p.text('.cup-hand'), []);
});

test('a result by hand is not stored over a tournament another tab has changed', () => {
  const state = create(NAMES);
  const { p, names } = handSheet(state);
  typeLegs(p, names[0], 1);
  const changed = plain(kernel.start(state, kernel.nextMatches(state)[0], 5));
  p.storage.data['od-tournament-v1'] = JSON.stringify({ state: changed, stats: {} });
  saveButton(p).onclick();
  assert.deepEqual(p.stored(), changed);
  assert.deepEqual(p.text('.cup-alert'), ['Das Turnier wurde in einem anderen Tab geändert. Hier wurde nichts gespeichert.']);
});

test('a result that cannot be stored stays in the sheet with a sentence', () => {
  const { p, names } = handSheet(create(NAMES));
  typeLegs(p, names[0], 1);
  p.storage.full = true;
  saveButton(p).onclick();
  assert.equal(p.message(), 'Speichern nicht möglich. Speicher voll oder gesperrt.');
});

// An element whose text is wider than its box as long as `narrow` says so
const overflowing = (narrow) => (el) => {
  Object.defineProperty(el, 'clientWidth', { get: () => 100 });
  Object.defineProperty(el, 'scrollWidth', { get: () => (narrow() && el.classList.contains('cup-name') ? 200 : 100) });
};

test('a name that stays too wide at its smallest size is broken onto a second line instead of cut', () => {
  let narrow = true;
  const listeners = {};
  const fonts = { load: async () => [], ready: new Promise(() => {}), addEventListener: (type, fn) => { listeners[type] = fn; } };
  const p = open({ state: create(NAMES), extra: { element: overflowing(() => narrow), fonts } });
  const wrapped = () => p.main.querySelectorAll('.cup-name').map((el) => el.classList.contains('cup-wrap'));
  assert.deepEqual(wrapped(), [true, true]);
  // Measured again once the web font has arrived
  narrow = false;
  listeners.loadingdone();
  assert.deepEqual(wrapped(), [false, false]);
});

// A click of a pointer the way the browser hands it out: first to the window, then to the button
function click(p, el, at, { x = 400, y = 600, detail = 1, target = el } = {}) {
  let stopped = false;
  const event = { detail, clientX: x, clientY: y, timeStamp: at, target, preventDefault() {}, stopPropagation() { stopped = true; } };
  if (p.listeners.click) p.listeners.click(event);
  if (!stopped && el.onclick) el.onclick();
  return !stopped;
}
const inPage = (p, label) => [p.main, p.body].flatMap((root) => root.querySelectorAll('button'))
  .find((el) => el.textContent === label);

function handSheetAtEnd() {
  const p = open({ state: create(['Alex', 'Robin', 'Sam', 'Kim'], { boards: 2 }) });
  click(p, inPage(p, 'ERGEBNIS EINTRAGEN'), 1000, { y: 500 });
  p.body.querySelectorAll('button').find((el) => el.attributes['aria-label'] === 'Alex: ein Leg mehr').onclick();
  return p;
}

test('the second half of a double click does not reach what comes up under the pointer', () => {
  const p = handSheetAtEnd();
  assert.equal(click(p, inPage(p, 'EINTRAGEN'), 5000), true);
  assert.equal(click(p, inPage(p, 'ERGEBNIS EINTRAGEN'), 5150, { y: 610 }), false);
  assert.equal(p.body.querySelector('.cup-hand-rows'), null, 'no dialog of the next match');
  assert.equal(click(p, inPage(p, 'ERGEBNIS EINTRAGEN'), 5700), true, 'a click of its own later');
});

test('a click elsewhere, or by a key, is taken at once', () => {
  for (const options of [{ y: 640 }, { detail: 0 }]) {
    const p = handSheetAtEnd();
    click(p, inPage(p, 'EINTRAGEN'), 5000);
    assert.equal(click(p, inPage(p, 'ERGEBNIS EINTRAGEN'), 5100, options), true, JSON.stringify(options));
  }
});

test('a button that stays takes one click after the other', () => {
  const p = open({ state: create(['Alex', 'Robin', 'Sam', 'Kim'], { legsToWin: 3 }) });
  click(p, inPage(p, 'ERGEBNIS EINTRAGEN'), 1000, { y: 500 });
  const more = p.body.querySelectorAll('button').find((el) => el.attributes['aria-label'] === 'Alex: ein Leg mehr');
  assert.equal(click(p, more, 3000), true);
  assert.equal(click(p, more, 3100), true);
});

test('a stepper of the game type is drawn anew by each step and still takes one click after the other', () => {
  const p = open();
  click(p, inPage(p, 'ÄNDERN'), 1000, { y: 100 });
  const more = () => p.body.querySelectorAll('button').find((el) => el.attributes['aria-label'] === 'Mehr Legs');
  assert.equal(click(p, more(), 3000), true);
  assert.equal(click(p, more(), 3100), true);
});

test('with two boards a second tap on the start button starts no second match', () => {
  const p = open({ state: create(['Alex', 'Robin', 'Sam', 'Kim'], { boards: 2 }) });
  const go = inPage(p, 'SPIEL STARTEN');
  go.onclick();
  go.onclick();
  assert.equal(p.stored().matches.filter((m) => m.status === 'running').length, 1);
  // Back from the match out of the history cache: the result is stored, the next match can start
  const saved = p.saved(), [running] = saved.state.matches.filter((m) => m.status === 'running');
  p.storage.data['od-tournament-v1'] = JSON.stringify({ ...saved, state: p.Tournament.finish(saved.state, running.id, [1, 0], Date.now()) });
  p.listeners.pageshow({ persisted: true });
  inPage(p, 'SPIEL STARTEN').onclick();
  assert.equal(p.stored().matches.filter((m) => m.status === 'running').length, 1, 'back on the page the button works');
});

const running = (p) => p.stored().matches.filter((m) => m.status === 'running');

test('a change of page that was stopped gives the card back after a while, and no second match starts', () => {
  for (const boards of [1, 2]) {
    const p = open({ state: create(['Alex', 'Robin', 'Sam', 'Kim'], { boards }) });
    const go = inPage(p, 'SPIEL STARTEN');
    go.onclick();
    const address = p.location.href;
    p.elapse(2999);
    assert.equal(inPage(p, 'SPIEL STARTEN'), go, 'still locked shortly before');
    p.elapse(3000);
    assert.equal(inPage(p, 'SPIEL STARTEN'), undefined, 'boards ' + boards);
    p.location.href = '';
    inPage(p, 'WEITERSPIELEN').onclick();
    assert.equal(p.location.href, address, 'the same match again');
    assert.equal(running(p).length, 1);
  }
});

test('after a stopped change of page a match that ended elsewhere lets the next one start', () => {
  const p = open({ state: create(['Alex', 'Robin', 'Sam', 'Kim'], { boards: 2 }) });
  inPage(p, 'SPIEL STARTEN').onclick();
  const saved = p.saved(), [match] = running(p);
  p.storage.data['od-tournament-v1'] = JSON.stringify({ ...saved, state: p.Tournament.finish(saved.state, match.id, [1, 0], Date.now()) });
  p.elapse(3000);
  inPage(p, 'SPIEL STARTEN').onclick();
  assert.equal(running(p).length, 1);
});

test('back out of the history cache no timer of the earlier start is left', () => {
  const p = open({ state: create(['Alex', 'Robin', 'Sam', 'Kim']) });
  inPage(p, 'SPIEL STARTEN').onclick();
  assert.equal(p.timers.size, 1);
  p.listeners.pageshow({ persisted: true });
  assert.equal(p.timers.size, 0);
});

test('two names taken out one after the other at the same place are both gone', () => {
  const p = open();
  ['Alex', 'Robin', 'Sam'].forEach((name) => p.enter(name));
  const first = () => p.main.querySelectorAll('.cup-remove')[0];
  assert.equal(click(p, first(), 1000), true);
  assert.equal(click(p, first(), 1200), true);
  assert.deepEqual(p.draft().names, ['Sam']);
});

// The real dialog keeps a closing overlay on the page while it fades, and makes the page inert behind an open one
test('a second click is dropped while what was clicked is still there but out of reach', () => {
  const closing = handSheetAtEnd();
  const enter = inPage(closing, 'EINTRAGEN'), veil = enter.closest('.schleier');
  click(closing, enter, 5000);
  veil.classList.remove('an');
  closing.body.append(veil);
  assert.equal(click(closing, inPage(closing, 'ERGEBNIS EINTRAGEN'), 5100), false, 'a closing overlay');

  const covered = open({ state: create(['Alex', 'Robin']) });
  const below = inPage(covered, 'SPIEL STARTEN');
  click(covered, below, 1000);
  covered.openMenu();
  covered.main.setAttribute('inert', '');
  assert.equal(click(covered, covered.body.querySelector('button'), 1100), false, 'a page made inert');
});

test('tournaments that had to go are named where the sentence can be seen, and kept until then', () => {
  const pending = () => {
    const data = { 'od-tournament-dropped': '1' };
    return { getItem: (key) => data[key] ?? null, setItem: (key, value) => { data[key] = value; }, removeItem: (key) => { delete data[key]; } };
  };
  const listed = open({ hash: '#earlier', extra: { sessionStorage: pending() } });
  assert.equal(listed.window.TournamentStore.takeDropped(), 1, 'the list has no line for it');
  const setupPage = open({ extra: { sessionStorage: pending() } });
  assert.deepEqual(setupPage.text('.cup-alert'), ['Kein Platz mehr: Das älteste Turnier unter FRÜHERE wurde entfernt.']);
});
