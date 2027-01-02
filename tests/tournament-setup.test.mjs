// Creating a tournament on /turnier (assets/tournament-setup.js): names, the draft, the game type, the start,
// and the way from a finished tournament to the next one. Layout is not covered here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, plain } from './tournament-page-helper.mjs';
import { DRAFT, SLOT, create, kernel, open, playOut } from './tournament-dom.mjs';
import { liesRoh } from './hilfe.mjs';

const NAMES = ['Alex', 'Robin', 'Sam', 'Kim', 'Jule', 'Noor'];
const GAME = 'od-spiel-v1-x01-tournament';

function withNames(names, options) {
  const p = open(options);
  names.forEach(p.enter);
  return p;
}
const chips = (p) => p.text('.cup-chip').map((text) => text.replace(/×$/, ''));
const alertText = (p) => p.text('.cup-alert')[0];
const countText = (p) => p.text('.cup-count')[0];
const startButton = (p) => p.main.querySelector('.cup-go');
const sheetRows = (p) => p.body.querySelectorAll('.cup-field').map((row) => row.querySelector('.k').textContent);
const sheetChoices = (p, row) => p.body.querySelectorAll('.cup-field')
  .find((field) => field.querySelector('.k').textContent === row).querySelectorAll('button').map((b) => b.textContent);
function openSheet(names, options) {
  const p = withNames(names, options);
  p.pressButton('ÄNDERN');
  return p;
}

test('a typed name is trimmed and listed, the input is empty again and keeps the focus', () => {
  const p = withNames(['  Alex ']);
  assert.deepEqual(chips(p), ['Alex']);
  assert.equal(p.field().value, '');
  assert.equal(p.focused(), p.field());
});

test('the cross removes exactly that name', () => {
  const p = withNames(['Alex', 'Robin', 'Sam']);
  p.pressButton('Robin entfernen');
  assert.deepEqual(chips(p), ['Alex', 'Sam']);
  assert.deepEqual(p.draft().names, ['Alex', 'Sam']);
});

test('names are only ever text', () => {
  const p = withNames(['<img src=x>', 'Robin']);
  assert.deepEqual(chips(p), ['<img src=x>', 'Robin']);
  assert.equal(p.main.querySelectorAll('img').length, 0);
});

test('an empty, a doubled, a too long and an unreadable name are refused with a sentence and stay typed', () => {
  const p = withNames(['Ärger']);
  const cases = [
    ['   ', 'Bitte einen Namen eingeben.'],
    ['äRGER', 'äRGER steht schon in der Liste.'],
    ['x'.repeat(41), 'Der Name ist zu lang. Höchstens 40 Zeichen.'],
    ['a\u202eb', 'Dieser Name enthält Zeichen, die nicht gehen.'],
  ];
  for (const [name, sentence] of cases) {
    p.enter(name);
    assert.equal(alertText(p), sentence);
    assert.equal(p.field().value, name);
    assert.deepEqual(chips(p), ['Ärger']);
  }
});

test('the same name written with combining characters counts as doubled', () => {
  const p = withNames(['Ren\u00e9', 'Rene\u0301']);
  assert.equal(chips(p).length, 1);
});

test('40 characters are accepted, and an accepted name clears the sentence', () => {
  const p = withNames(['x'.repeat(41), 'x'.repeat(40)]);
  assert.deepEqual(chips(p), ['x'.repeat(40)]);
  assert.equal(alertText(p), '');
});

test('the list ends at the 32 players the kernel takes', () => {
  const p = withNames(Array.from({ length: 33 }, (_, i) => 'P' + i));
  assert.equal(chips(p).length, 32);
  assert.equal(alertText(p), 'Mehr als 32 Spieler gehen nicht.');
});

test('with too few players the start is locked and says why', () => {
  const p = open();
  for (const names of [[], ['Alex']]) {
    names.forEach(p.enter);
    assert.equal(startButton(p).disabled, true);
    assert.equal(countText(p), 'Mindestens 2 Spieler eintragen');
  }
  p.enter('Robin');
  assert.equal(startButton(p).disabled, false);
  assert.equal(countText(p), '2 SPIELER · 1 SPIEL');
});

test('the number of games comes from the kernel and fits the game type', () => {
  const p = withNames(NAMES);
  assert.equal(countText(p), '6 SPIELER · 15 SPIELE');
  p.pressButton('ÄNDERN');
  p.dialog('Liga + K.-o.');
  assert.equal(countText(p), '6 SPIELER · 18 SPIELE');
  p.dialog('Ja');
  assert.equal(countText(p), '6 SPIELER · 19 SPIELE');
  p.dialog('K.-o.');
  assert.equal(countText(p), '6 SPIELER · 6 SPIELE');
});

test('the line shows the game type, the points and the legs, in the singular too', () => {
  const p = openSheet(['Alex', 'Robin']);
  assert.deepEqual(p.text('.cup-summary'), ['Liga · 501 · 2 LEGS ZUM SIEG']);
  p.dialog('Weniger Legs');
  assert.deepEqual(p.text('.cup-summary'), ['Liga · 501 · 1 LEG ZUM SIEG']);
});

test('the settings of the dialog start at league, two legs and one board', () => {
  const p = openSheet(NAMES);
  assert.deepEqual(sheetRows(p), ['Format', 'Punkte', 'Out', 'Legs zum Sieg', 'Boards']);
  assert.deepEqual([p.draft().format, p.draft().legsToWin, p.draft().boards], ['league', 2, 1]);
  // The focus starts on the chosen format, not in the optional name field below
  assert.deepEqual(p.made.filter((el) => el.autofocus).map((el) => el.textContent), ['Liga']);
});

test('only what can happen is offered: cuts up to the players, place 3 only with two semi-finals', () => {
  const few = openSheet(['Alex', 'Robin', 'Sam']);
  few.dialog('Liga + K.-o.');
  assert.deepEqual(sheetChoices(few, 'Kommen weiter'), ['2']);
  assert.ok(!sheetRows(few).includes('Spiel um Platz 3'));
  few.dialog('K.-o.');
  assert.ok(!sheetRows(few).includes('Kommen weiter'));
  assert.ok(!sheetRows(few).includes('Spiel um Platz 3'));

  const four = openSheet(NAMES.slice(0, 4));
  four.dialog('K.-o.');
  assert.ok(sheetRows(four).includes('Spiel um Platz 3'));
  four.dialog('Liga + K.-o.');
  assert.deepEqual(sheetChoices(four, 'Kommen weiter'), ['2', '4']);
});

test('the steppers stop at the limits of the kernel', () => {
  const p = openSheet(NAMES);
  const step = (label) => p.body.querySelectorAll('button').find((b) => b.attributes['aria-label'] === label);
  assert.equal(step('Weniger Boards').disabled, true);
  for (let i = 1; i < 16; i++) p.dialog('Mehr Boards');
  assert.equal(step('Mehr Boards').disabled, true);
  assert.equal(p.draft().boards, 16);
  assert.equal(p.focused(), step('Weniger Boards'));
  for (let i = 2; i < 11; i++) p.dialog('Mehr Legs');
  assert.equal(step('Mehr Legs').disabled, true);
  assert.equal(p.draft().legsToWin, 11);
});

test('names, settings and title survive a reload', () => {
  const first = openSheet(NAMES);
  first.dialog('Liga + K.-o.');
  first.dialog('Mehr Legs');
  const title = first.body.querySelector('.cup-input');
  title.value = ' Freitagsrunde ';
  title.oninput();
  assert.equal(title.maxLength, 40);
  const again = open({ storage: first.storage });
  assert.deepEqual(chips(again), NAMES);
  assert.deepEqual(again.text('.cup-summary'), ['Liga + K.-o. · 501 · 3 LEGS ZUM SIEG']);
  again.pressButton('ÄNDERN');
  assert.equal(again.body.querySelector('.cup-input').value, 'Freitagsrunde');
});

test('a damaged or foreign draft gives the values of a fresh setup', () => {
  for (const text of ['not json', 'null', '7', '{"names":5,"format":"x","legsToWin":99,"boards":0,"cut":3}']) {
    const p = open({ storage: fakeStorage({ [DRAFT]: text }) });
    assert.equal(chips(p).filter((name) => name !== '5').length, 0, text);
    assert.deepEqual(p.text('.cup-summary'), ['Liga · 501 · 2 LEGS ZUM SIEG'], text);
  }
});

test('stored names pass the same rules as typed ones', () => {
  const draft = JSON.stringify({ names: ['Alex', 'alex', '', 7, 'x'.repeat(41), 'Robin'] });
  assert.deepEqual(chips(open({ storage: fakeStorage({ [DRAFT]: draft }) })), ['Alex', 'Robin']);
});

test('a full storage is said, not swallowed', () => {
  const p = open();
  p.storage.full = true;
  p.enter('Alex');
  assert.equal(alertText(p), 'Speichern nicht möglich. Speicher voll oder gesperrt.');
  p.enter('Robin');
  p.pressButton('TURNIER STARTEN');
  assert.equal(alertText(p), 'Speichern nicht möglich. Speicher voll oder gesperrt.');
  assert.equal(p.main.dataset.view, 'setup');
});

test('the start stores the chosen tournament, forgets the draft and shows the first match', () => {
  const p = openSheet(NAMES.slice(0, 4), { storage: fakeStorage({ [GAME]: '{}' }) });
  p.dialog('K.-o.');
  p.dialog('Ja');
  p.dialog('Mehr Boards');
  const title = p.body.querySelector('.cup-input');
  title.value = 'Freitagsrunde';
  title.oninput();
  p.dialog('FERTIG');
  assert.equal(p.body.querySelector('.dialog'), null);
  p.pressButton('TURNIER STARTEN');
  const { state } = p.saved();
  assert.deepEqual([state.format, state.legsToWin, state.thirdPlace, state.boards], ['knockout', 2, true, 2]);
  assert.deepEqual(state.players.map((x) => x.name), NAMES.slice(0, 4));
  assert.equal(p.saved().title, 'Freitagsrunde');
  assert.deepEqual(Object.keys(p.storage.data), [SLOT]);
  assert.equal(p.menu.hidden, false);
  assert.ok(p.buttons().includes('SPIEL STARTEN'));
});

test('a resized window does not rebuild the setup; on the board the line moves beside the players', () => {
  const p = open();
  const input = p.field();
  input.value = 'Ale';
  const line = () => p.main.querySelector('.cup-short');
  assert.equal(line().parent.className, 'cup-foot');
  p.size.wide = true;
  p.listeners.resize();
  assert.equal(p.field(), input);
  assert.equal(input.value, 'Ale');
  assert.equal(line().parent.className, 'cup-columns');
  p.size.wide = false;
  p.listeners.resize();
  assert.equal(line().parent.className, 'cup-foot');
});

test('from a finished tournament the next one starts only after a question', () => {
  const p = open({ state: playOut(create(['Alex', 'Robin'])), storage: fakeStorage({ [GAME]: '{}' }) });
  p.pressButton('NEUES TURNIER');
  p.dialog('ABBRECHEN');
  assert.ok(p.storage.data[SLOT]);
  p.pressButton('NEUES TURNIER');
  assert.match(p.body.textContent, /Das beendete Turnier steht danach unter FRÜHERE\./);
  p.dialog('NEUES TURNIER');
  assert.deepEqual(Object.keys(p.storage.data), ['od-tournament-archive-v1'], 'only the archived tournament is left');
  assert.equal(p.main.dataset.view, 'setup');
});

test('a running tournament shows neither the picture button nor the way to a new one', () => {
  const p = open({ state: create(NAMES) });
  assert.ok(!p.buttons().some((label) => /SIEGER-BILD|NEUES TURNIER/.test(label)));
});

test('the finished tournament offers to save the picture, or to share it where the device can', () => {
  const state = playOut(create(['Alex', 'Robin']));
  assert.ok(open({ state }).buttons().includes('SIEGER-BILD SPEICHERN'));
  class File {}
  const sharing = open({ state, extra: { File, navigator: { share: async () => {}, canShare: () => true } } });
  assert.ok(sharing.buttons().includes('SIEGER-BILD TEILEN'));
});

test('a picture that cannot be made is said on the page', async () => {
  const p = open({ state: playOut(create(['Alex', 'Robin'])) });
  await p.pressButton('SIEGER-BILD SPEICHERN');
  assert.deepEqual(p.text('.cup-alert'), ['Das Sieger-Bild konnte nicht erstellt werden.']);
});

test('the screen stays on while a tournament is played, not during the setup or after the end', () => {
  const reports = [];
  const extra = { ScreenWake: { start: (running) => reports.push(running) } };
  const states = [undefined, create(NAMES), playOut(create(['Alex', 'Robin']))];
  states.forEach((state) => open({ state, extra }));
  assert.deepEqual(reports.map((running) => running().laeuft), [false, true, false]);
  assert.match(liesRoh('turnier.html'), /<script src="assets\/screen-wake\.js"><\/script>/);
});

test('a dash stays with the first name and a closing number with its word', () => {
  const p = open({ state: create(NAMES.slice(0, 4)) });
  // the writer first, then the two names after "Danach"
  const [, ...then] = p.main.querySelector('.cup-info').querySelectorAll('.cup-part').map((part) => part.textContent);
  assert.equal(then.length, 2);
  assert.ok(then[0].endsWith('–') && !then[1].includes('–'), then.join(' | '));
  const knockout = create(NAMES.slice(0, 4), { format: 'knockout', thirdPlace: true });
  const tree = open({ state: knockout });
  tree.pressButton('BAUM');
  assert.ok(tree.text('.k').includes('Spiel um Platz\u00a03'));
});

test('the number of games the kernel foretells is the number that is thrown', () => {
  const settings = [['league', {}], ['knockout', {}], ['knockout', { thirdPlace: true }],
    ['league-knockout', { cut: 2 }], ['league-knockout', { cut: 4, thirdPlace: true }]];
  const thrown = (state) => state.matches.filter((m) => m.stage !== 'decider' && m.legs && !m.walkover).length;
  for (const [format, options] of settings) {
    for (let n = options.cut || 2; n <= 9; n++) {
      const state = create(Array.from({ length: n }, (_, i) => 'P' + i), { format, ...options });
      assert.equal(kernel.gameCount(state), thrown(playOut(state)), `${format} ${JSON.stringify(options)} ${n}`);
    }
  }
});

// ---------- Changes from another tab ----------

const storageEvent = (p, key) => p.listeners.storage({ key });
const otherTab = (p, state) => { p.storage.data[SLOT] = JSON.stringify({ state, stats: {} }); };
const activeTab = (p) => p.main.querySelectorAll('button').find((b) => b.attributes['aria-selected'] === 'true').textContent;

test('a write of another tab leaves a half typed name, the focus and the list of the setup alone', () => {
  for (const full of [false, true]) {
    const p = open();
    p.storage.full = full;
    p.enter('Alex');
    const input = p.field();
    input.value = 'Rob';
    input.focus();
    for (const key of ['another-key', DRAFT, null, SLOT]) storageEvent(p, key);
    assert.equal(p.field(), input);
    assert.deepEqual([input.value, p.focused() === input], ['Rob', true]);
    assert.deepEqual(chips(p), ['Alex']);
  }
});

test('a tournament started in another tab replaces the setup, and its removal brings the setup back', () => {
  const p = open();
  otherTab(p, create(['Alex', 'Robin']));
  storageEvent(p, SLOT);
  assert.ok(p.buttons().includes('SPIEL STARTEN'));
  delete p.storage.data[SLOT];
  storageEvent(p, null);
  assert.equal(p.main.dataset.view, 'setup');
});

test('a foreign key does not redraw a running tournament', () => {
  const p = open({ state: create(['Alex', 'Robin']) });
  const button = startButton(p);
  storageEvent(p, 'another-key');
  assert.equal(startButton(p), button);
});

test('starting does not overwrite a tournament that another tab started meanwhile, it shows it', () => {
  const p = withNames(['Alex', 'Robin']);
  otherTab(p, create(['Kim', 'Noor']));
  p.pressButton('TURNIER STARTEN');
  assert.deepEqual(p.stored().players.map((x) => x.name), ['Kim', 'Noor']);
  assert.ok(p.buttons().includes('SPIEL STARTEN'));
  assert.deepEqual(p.draft().names, ['Alex', 'Robin']);
});

// ---------- Removing only the tournament that was asked about ----------

const askToRemove = {
  'the finished one': { state: playOut(create(['Alex', 'Robin'])), ask: (p) => p.pressButton('NEUES TURNIER'), yes: 'NEUES TURNIER' },
  'the running one': { state: create(['Alex', 'Robin']), ask: (p) => { p.openMenu(); p.dialog('TURNIER BEENDEN'); }, yes: 'TURNIER BEENDEN' },
};

test('a tournament that replaced the asked one is not removed, the page shows it', () => {
  for (const [which, { state, ask, yes }] of Object.entries(askToRemove)) {
    for (const delivered of [false, true]) {
      const p = open({ state, storage: fakeStorage({ [GAME]: '{}' }) });
      ask(p);
      otherTab(p, create(['Kim', 'Noor']));
      if (delivered) storageEvent(p, SLOT);
      p.dialog(yes);
      assert.deepEqual(p.stored().players.map((x) => x.name), ['Kim', 'Noor'], which);
      assert.equal(p.storage.data[GAME], '{}', which);
      assert.equal(p.body.querySelector('.dialog'), null, which);
      assert.ok(p.buttons().includes('SPIEL STARTEN'), which);
      assert.equal(alertText(p), CHANGED_ELSEWHERE, which);
    }
  }
});

test('the menu asks about the tournament on the page, not about one stored before the page heard of it', () => {
  const p = open({ state: create(['Alex', 'Robin']) });
  otherTab(p, create(['Kim', 'Noor']));
  p.openMenu();
  p.dialog('TURNIER BEENDEN');
  p.dialog('TURNIER BEENDEN');
  assert.deepEqual(p.stored().players.map((x) => x.name), ['Kim', 'Noor']);
});

const CHANGED_ELSEWHERE = 'Das Turnier wurde in einem anderen Tab geändert. Hier wurde nichts gespeichert.';
const playedOnce = () => {
  const state = create(['Alex', 'Robin', 'Sam']), proposal = kernel.nextMatches(state)[0];
  return plain(kernel.finish(kernel.start(state, proposal, 0), proposal.matchId, [1, 0], 0));
};
const menuChanges = {
  'a player leaves': [(p) => { p.dialog('SPIELER GEHT'); p.dialog('Alex'); }, (p) => p.dialog('SPIELER GEHT')],
  'a player joins': [(p) => { p.dialog('SPIELER KOMMT DAZU'); p.body.querySelector('.cup-input').value = 'Jule'; },
    (p) => p.body.querySelector('form').onsubmit({ preventDefault() {} })],
  'a result is corrected': [(p) => { p.dialog('ERGEBNIS KORRIGIEREN'); p.body.querySelectorAll('button').find((n) => n.textContent.includes(' 1 : 0 ')).onclick(); }, (p) => p.dialog('0 : 1')],
};

test('an open menu changes nothing in a tournament that replaced its own, the page shows the new one', () => {
  for (const [which, [ask, confirm]] of Object.entries(menuChanges)) {
    const p = open({ state: playedOnce() });
    p.openMenu();
    ask(p);
    const other = playOut(create(['Kim', 'Noor', 'Lee']));
    otherTab(p, other);
    confirm(p);
    assert.deepEqual(p.stored(), other, which);
    assert.equal(p.body.querySelector('.dialog'), null, which);
    assert.ok(p.buttons().includes('NEUES TURNIER'), which);
    assert.equal(alertText(p), CHANGED_ELSEWHERE, which);
  }
});

test('the sentence about another tab is scrolled to and goes with the next tap or the next change from outside', () => {
  const ways = {
    'another tab of the page': (p) => p.pressButton('STATISTIK'),
    'the menu': (p) => p.openMenu(),
    'a write of another tab': (p) => p.listeners.storage({ key: SLOT }),
    'back from the match': (p) => p.listeners.pageshow({ persisted: true }),
  };
  for (const [which, leave] of Object.entries(ways)) {
    const before = playedOnce(), p = open({ state: before }), [ask, confirm] = menuChanges['a player leaves'];
    p.openMenu();
    ask(p);
    otherTab(p, plain(kernel.start(before, kernel.nextMatches(before)[0], 5)));
    p.main.scrollTop = 300;
    confirm(p);
    assert.equal(alertText(p), CHANGED_ELSEWHERE, which);
    assert.equal(p.main.scrollTop, 0, which);
    leave(p);
    assert.ok(!alertText(p), which);
  }
});

test('a change to a tournament that went on in another tab is not made silently: a sentence says so, the next try works', () => {
  for (const [which, [ask, confirm]] of Object.entries(menuChanges)) {
    const before = playedOnce(), p = open({ state: before });
    p.openMenu();
    ask(p);
    const proposal = kernel.nextMatches(before)[0];
    const further = plain(kernel.start(before, proposal, 5));
    otherTab(p, further);
    confirm(p);
    assert.deepEqual(p.stored(), further, which);
    assert.equal(alertText(p), CHANGED_ELSEWHERE, which);
    p.openMenu();
    ask(p);
    confirm(p);
    assert.notDeepEqual(p.stored(), further, which);
    assert.equal(alertText(p), undefined, which);
  }
});

test('an open menu whose tournament was removed elsewhere closes and brings the setup, nothing is stored again', () => {
  for (const [which, [ask, confirm]] of Object.entries(menuChanges)) {
    const p = open({ state: playedOnce() });
    p.openMenu();
    delete p.storage.data[SLOT];
    ask(p);
    confirm(p);
    assert.equal(p.storage.data[SLOT], undefined, which);
    assert.equal(p.main.dataset.view, 'setup', which);
    assert.equal(alertText(p), '', which);
  }
});

test('a tournament already removed elsewhere leaves a new setup untouched', () => {
  const p = open({ state: playOut(create(['Alex', 'Robin'])) });
  p.pressButton('NEUES TURNIER');
  delete p.storage.data[SLOT];
  p.dialog('NEUES TURNIER');
  assert.equal(p.main.dataset.view, 'setup');
});

// ---------- Unreadable tournament, names, title, messages ----------

const UNREADABLE = 'Das gespeicherte Turnier ist nicht lesbar. Beim Start wird es ersetzt.';
const newer = () => fakeStorage({ [SLOT]: JSON.stringify({ state: { ...create(['Alex', 'Robin']), v: 99 }, stats: {} }) });

test('an unreadable stored tournament is said above the start until it is replaced', () => {
  const p = open({ storage: newer() });
  assert.equal(alertText(p), UNREADABLE);
  p.enter('');
  assert.equal(alertText(p), 'Bitte einen Namen eingeben.');
  p.enter('Kim');
  p.enter('Noor');
  assert.equal(alertText(p), UNREADABLE);
  p.pressButton('TURNIER STARTEN');
  assert.deepEqual(p.stored().players.map((x) => x.name), ['Kim', 'Noor']);
  assert.equal(alertText(p), undefined);
});

test('a tournament that became unreadable while the setup was open is only replaced after the notice', () => {
  const p = withNames(['Kim', 'Noor']);
  const foreign = newer().data[SLOT];
  p.storage.data[SLOT] = foreign;
  let shownAt = null;
  const line = p.main.querySelector('.cup-alert');
  line.scrollIntoView = () => { shownAt = line.textContent; };
  p.pressButton('TURNIER STARTEN');
  assert.equal(alertText(p), UNREADABLE);
  assert.equal(shownAt, UNREADABLE, 'scrolled to after it was written');
  assert.equal(p.storage.data[SLOT], foreign);
  p.pressButton('TURNIER STARTEN');
  assert.deepEqual(p.stored().players.map((x) => x.name), ['Kim', 'Noor']);
});

test('without a stored tournament, or with a locked storage, nothing is called unreadable', () => {
  const locked = fakeStorage();
  locked.locked = true;
  assert.equal(alertText(open()), '');
  assert.equal(alertText(open({ storage: locked })), '');
});

test('white space of any kind is one space, and case does not tell two names apart', () => {
  const p = withNames(['Max\u00a0 \t M', 'Max M', 'Straße', 'STRASSE', 'Rob\u2003in']);
  assert.deepEqual(chips(p), ['Max M', 'Straße', 'Rob in']);
  const stored = open({ storage: fakeStorage({ [DRAFT]: JSON.stringify({ names: ['Max  M', 'max\u00a0m'] }) }) });
  assert.deepEqual(chips(stored), ['Max M']);
});

const titleInput = (p) => p.body.querySelector('.cup-input');
function typeTitle(p, value) {
  const input = titleInput(p);
  input.value = value;
  input.oninput();
  return input;
}

test('control characters typed into the title are left out, never the older title kept unnoticed', () => {
  const p = openSheet(['Alex', 'Robin']);
  typeTitle(p, 'Cup');
  const input = typeTitle(p, 'Cup \u202e\u0007X\tY');
  assert.equal(input.value, 'Cup X Y');
  assert.equal(p.draft().title, 'Cup X Y');
  assert.equal(typeTitle(p, 'Cup ').value, 'Cup ', 'a space may still be typed');
});

test('a stored title that cannot be one is dropped on reading', () => {
  for (const title of ['a\u202eb', 'x'.repeat(41), 7]) {
    const p = openSheet(['Alex', 'Robin'], { storage: fakeStorage({ [DRAFT]: JSON.stringify({ title }) }) });
    assert.equal(titleInput(p).value, '', String(title));
    p.dialog('FERTIG');
    p.pressButton('TURNIER STARTEN');
    assert.ok(!('title' in p.saved()), String(title));
  }
});

test('while the game type is open, a failed save is said inside it and goes with the next good one', () => {
  const p = openSheet(['Alex', 'Robin']);
  const inSheet = () => p.body.querySelector('.cup-alert').textContent;
  p.storage.full = true;
  p.dialog('K.-o.');
  assert.equal(inSheet(), 'Speichern nicht möglich. Speicher voll oder gesperrt.');
  assert.equal(alertText(p), '');
  p.storage.full = false;
  p.dialog('Liga');
  assert.equal(inSheet(), '');
  p.dialog('FERTIG');
  p.storage.full = true;
  p.enter('Kim');
  assert.equal(alertText(p), 'Speichern nicht möglich. Speicher voll oder gesperrt.');
});

test('the count of players is a polite live region that is only rewritten when it says something else', () => {
  const p = openSheet(['Alex', 'Robin']);
  const count = p.main.querySelector('.cup-count');
  assert.equal(count.attributes['aria-live'], 'polite');
  assert.equal(count.attributes['aria-atomic'], 'true');
  let writes = 0;
  const write = count.replaceChildren.bind(count);
  count.replaceChildren = (...nodes) => { writes += 1; write(...nodes); };
  p.dialog('Mehr Legs');
  assert.equal(writes, 0, 'the same words again would be spoken twice');
  p.dialog('FERTIG');
  p.enter('Kim');
  assert.equal(count.textContent, '3 SPIELER · 3 SPIELE');
});

// ---------- Focus, limits, tabs ----------

test('after removing a player the focus is on the next cross, else the last one, else the input', () => {
  const p = withNames(['Alex', 'Robin', 'Sam']);
  p.pressButton('Robin entfernen');
  assert.equal(p.focused().attributes['aria-label'], 'Sam entfernen');
  p.pressButton('Sam entfernen');
  assert.equal(p.focused().attributes['aria-label'], 'Alex entfernen');
  p.pressButton('Alex entfernen');
  assert.equal(p.focused(), p.field());
});

test('league and knock-out with two who go on has no match for place 3, whatever was chosen before', () => {
  const p = openSheet(NAMES.slice(0, 4));
  p.dialog('K.-o.');
  p.dialog('Ja');
  p.dialog('Liga + K.-o.');
  p.dialog('2');
  assert.ok(!sheetRows(p).includes('Spiel um Platz 3'));
  p.dialog('FERTIG');
  p.pressButton('TURNIER STARTEN');
  assert.deepEqual([p.stored().cut, p.stored().thirdPlace], [2, false]);
});

test('from the ninth player on the list is crowded, and the tournament page is not', () => {
  const p = withNames(Array.from({ length: 8 }, (_, i) => 'P' + i));
  assert.ok(!p.main.classList.contains('crowded'));
  p.enter('P8');
  assert.ok(p.main.classList.contains('crowded'));
  p.pressButton('TURNIER STARTEN');
  assert.ok(!p.main.classList.contains('crowded'));
});

test('the next tournament starts at the first tab again', () => {
  const p = open({ state: playOut(create(['Alex', 'Robin'])) });
  p.pressButton('STATISTIK');
  p.pressButton('NEUES TURNIER');
  p.dialog('NEUES TURNIER');
  p.enter('Kim');
  p.enter('Noor');
  p.pressButton('TURNIER STARTEN');
  assert.equal(activeTab(p), 'TABELLE');
});

test('the title survives starting a match and a change through the menu', () => {
  const state = create(['Alex', 'Robin', 'Sam']);
  const started = open({ state, title: 'Cup' });
  started.pressButton('SPIEL STARTEN');
  assert.equal(started.saved().title, 'Cup');
  const changed = open({ state, title: 'Cup' });
  changed.openMenu();
  changed.dialog('SPIELER GEHT');
  changed.dialog('Sam');
  changed.dialog('SPIELER GEHT');
  assert.equal(changed.saved().title, 'Cup');
  assert.notEqual(changed.stored().players.find((x) => x.name === 'Sam').left, null);
});

const pairsShown = (p) => p.main.querySelectorAll('.cup-round-pair').map((pair) => pair.textContent);
// The league stores its matches round by round
const firstMatches = (state, count) => {
  const name = (id) => state.players.find((x) => x.id === id).name;
  return state.matches.slice(0, count).map((m) => m.players.map(name).join('–'));
};
// A fixed source of chance, so the drawn order differs from the typed one
const chance = (t) => { let at = 0; t.mock.method(Math, 'random', () => [0.1, 0.7, 0.3, 0.9, 0.2][at++ % 5]); };

test('a draw mixes and numbers the list, and the round shown is the one that starts, also after a reload', (t) => {
  const storage = fakeStorage();
  const p = withNames(NAMES, { storage });
  assert.deepEqual(pairsShown(p), []);
  chance(t);
  p.pressButton('AUSLOSEN');
  const drawn = p.draft().names;
  assert.deepEqual([...drawn].sort(), [...NAMES].sort());
  assert.notDeepEqual(drawn, NAMES);
  assert.deepEqual(p.text('.cup-nums'), ['1', '2', '3', '4', '5', '6']);
  const shown = pairsShown(p);
  assert.equal(shown.length, 3);
  const again = open({ storage });
  assert.deepEqual(pairsShown(again), shown);
  assert.ok(again.buttons().includes('NEU AUSLOSEN'));
  again.pressButton('TURNIER STARTEN');
  assert.deepEqual(firstMatches(again.stored(), shown.length), shown);
});

test('a name added or removed after the draw takes the drawn round away', () => {
  for (const change of [(p) => p.enter('Mika'), (p) => p.pressButton('Alex entfernen')]) {
    const p = withNames(NAMES);
    p.pressButton('AUSLOSEN');
    change(p);
    assert.deepEqual(pairsShown(p), []);
    assert.deepEqual(p.text('.cup-nums'), []);
    assert.equal(p.draft().drawn, false);
    assert.ok(p.buttons().includes('AUSLOSEN'));
  }
});

test('the drawn round follows the format and names who has no match in it', () => {
  const p = withNames(NAMES.slice(0, 5));
  p.pressButton('AUSLOSEN');
  assert.equal(pairsShown(p).filter((pair) => pair.endsWith('–setzt aus')).length, 1);
  p.pressButton('ÄNDERN');
  p.dialog('K.-o.');
  assert.equal(pairsShown(p).filter((pair) => pair.endsWith('–Freilos')).length, 3);
});

test('a stored draw is only shown for the list it was made for', () => {
  for (const [names, shown] of [[['Alex', 'Robin'], 1], [['Alex', 'Robin', ' '], 0], [['Alex'], 0]]) {
    const storage = fakeStorage();
    storage.data[DRAFT] = JSON.stringify({ names, drawn: true });
    assert.equal(pairsShown(open({ storage })).length, shown, JSON.stringify(names));
  }
});

test('the draw button waits for the second player', () => {
  const p = withNames(['Alex']);
  assert.equal(p.main.querySelector('.cup-draw').hidden, true);
  p.enter('Robin');
  assert.equal(p.main.querySelector('.cup-draw').hidden, false);
});

const summaryText = (p) => p.text('.cup-summary')[0];
const storedRules = (state) => [state.start, state.out, state.finalLegs];

test('points, out and the length of the final are chosen, shown in the line and stored with the tournament', () => {
  const p = openSheet(NAMES.slice(0, 4));
  p.dialog('301');
  p.dialog('Single');
  assert.equal(summaryText(p), 'Liga · 301 · Single Out · 2 LEGS ZUM SIEG');
  p.dialog('K.-o.');
  p.dialog('Mehr Legs im Finale');
  assert.equal(summaryText(p), 'K.-o. · 301 · Single Out · 2 LEGS ZUM SIEG · FINALE 3');
  p.dialog('FERTIG');
  p.pressButton('TURNIER STARTEN');
  assert.deepEqual(storedRules(p.stored()), [301, 'single', 3]);
  assert.deepEqual(p.stored().matches.map((m) => m.legsToWin), [2, 2, 3]);
});

test('the usual rules are not written into the tournament', () => {
  const p = withNames(NAMES.slice(0, 4));
  p.pressButton('TURNIER STARTEN');
  assert.deepEqual(storedRules(p.stored()), [undefined, undefined, undefined]);
});

test('the final follows the legs of the other matches until it is chosen itself', () => {
  const p = openSheet(NAMES.slice(0, 4));
  p.dialog('K.-o.');
  const finalShown = () => p.body.querySelectorAll('.cup-field')
    .find((row) => row.querySelector('.k').textContent === 'Legs im Finale').querySelector('b').textContent;
  p.dialog('Mehr Legs');
  assert.equal(finalShown(), '3');
  p.dialog('Mehr Legs im Finale');
  p.dialog('Weniger Legs');
  assert.equal(finalShown(), '4');
  assert.equal(p.draft().finalLegs, 4);
});

test('the length of a final is only offered where there is one', () => {
  const p = openSheet(NAMES);
  assert.ok(!sheetRows(p).includes('Legs im Finale'));
  p.dialog('Liga + K.-o.');
  assert.ok(sheetRows(p).includes('Legs im Finale'));
  p.dialog('Mehr Legs im Finale');
  p.dialog('Liga');
  assert.ok(!sheetRows(p).includes('Legs im Finale'));
  assert.equal(summaryText(p), 'Liga · 501 · 2 LEGS ZUM SIEG');
});

test('only rules the kernel takes come back from a stored draft', () => {
  const draftOf = (rules) => {
    const storage = fakeStorage();
    storage.data[DRAFT] = JSON.stringify({ names: ['Alex', 'Robin'], format: 'knockout', ...rules });
    return summaryText(open({ storage }));
  };
  assert.equal(draftOf({ start: 301, out: 'single', finalLegs: 11 }), 'K.-o. · 301 · Single Out · 2 LEGS ZUM SIEG · FINALE 11');
  assert.equal(draftOf({ start: '301', out: 'master', finalLegs: 12 }), 'K.-o. · 501 · 2 LEGS ZUM SIEG');
});
