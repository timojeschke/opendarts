// The tab with the earlier tournaments beside the setup (assets/tournament-earlier.js) and what the dialogs say
// about where a tournament goes. Layout is not covered here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, plain } from './tournament-page-helper.mjs';
import { SLOT, create, kernel, open, playOut } from './tournament-dom.mjs';

const ARCHIVE = 'od-tournament-archive-v1';
const NAMES = ['Alex', 'Robin', 'Sam', 'Kim'];
const onePlayed = (names = NAMES) => {
  const state = create(names);
  const next = kernel.nextMatches(state)[0];
  return plain(kernel.finish(kernel.start(state, next, 1000), next.matchId, [1, 0], 2000));
};
const texts = (p, selector) => p.text(selector);
const dialogText = (p) => p.body.querySelector('.wf-text').textContent;

// A setup page whose archive holds these tournaments, filed by the store itself, the last one on top
function earlier(...states) {
  const storage = fakeStorage();
  const p = open({ storage });
  for (const state of states) {
    storage.data[SLOT] = JSON.stringify({ state, stats: {} });
    p.window.TournamentStore.retire();
  }
  p.pressButton('FRÜHERE');
  return p;
}

test('without an earlier tournament the tab says so, and the setup comes back with the typed name', () => {
  const p = open();
  assert.equal(p.main.querySelector('.cup-earlier').hidden, true, 'a fresh page starts on the new tournament');
  p.field().value = 'Al';
  p.pressButton('FRÜHERE');
  assert.deepEqual(texts(p, '.cup-old-none'), ['Noch keine früheren Turniere.']);
  assert.equal(p.main.querySelector('.cup-foot').hidden, true);
  p.pressButton('NEUES TURNIER');
  assert.equal(p.main.querySelector('.cup-foot').hidden, false);
  assert.equal(p.main.querySelector('.cup-earlier').hidden, true);
  assert.equal(p.field().value, 'Al');
});

test('the list shows format, date, players and winner, newest first', () => {
  const finished = playOut(create(NAMES, { format: 'knockout' }));
  const p = earlier(finished, onePlayed(NAMES.slice(0, 3)));
  assert.deepEqual(texts(p, '.cup-old-kind'), ['Liga', 'K.-o.']);
  const [newest, older] = texts(p, '.cup-old-meta');
  assert.match(newest, /^\d\d\.\d\d\.\d{4} · 3 Spieler$/);
  assert.match(older, /^\d\d\.\d\d\.\d{4} · 4 Spieler$/);
  // The league was ended early: its leader is no winner
  const [champion] = kernel.standings(finished).find((s) => s.place === 1).players;
  const winner = finished.players.find((x) => x.id === champion).name;
  assert.deepEqual(texts(p, '.cup-old-winner'), ['Sieger' + winner]);
});

test('an entry without a time shows no date', () => {
  const p = earlier(onePlayed());
  const [entry] = JSON.parse(p.storage.data[ARCHIVE]);
  delete entry.savedAt;
  p.storage.data[ARCHIVE] = JSON.stringify([entry]);
  p.pressButton('FRÜHERE');
  assert.deepEqual(texts(p, '.cup-old-meta'), ['4 Spieler']);
});

test('a change of the archive in another tab reaches the open list', () => {
  const p = earlier(onePlayed());
  p.storage.data[ARCHIVE] = '[]';
  p.listeners.storage({ key: ARCHIVE });
  assert.deepEqual(texts(p, '.cup-old-none'), ['Noch keine früheren Turniere.']);
});

const endingIt = (state, storage) => {
  const p = open({ state, storage });
  p.openMenu();
  p.dialog('TURNIER BEENDEN');
  return p;
};

test('ending a tournament says where it goes, and it is there afterwards', () => {
  const p = endingIt(onePlayed());
  assert.equal(dialogText(p), 'Das Turnier steht danach unter FRÜHERE.');
  p.dialog('TURNIER BEENDEN');
  assert.deepEqual(texts(p, '.cup-alert'), ['']);
  p.pressButton('FRÜHERE');
  assert.deepEqual(texts(p, '.cup-old-kind'), ['Liga']);
});

test('without a played match the tournament is said to be deleted, and it is', () => {
  const p = endingIt(create(NAMES));
  assert.equal(dialogText(p), 'Das Turnier und alle Ergebnisse werden gelöscht.');
  p.dialog('TURNIER BEENDEN');
  assert.deepEqual(texts(p, '.cup-alert'), ['']);
  assert.equal(p.storage.data[ARCHIVE], undefined);
});

test('a new tournament after a finished one says where the old one goes', () => {
  const p = open({ state: playOut(create(NAMES)) });
  p.pressButton('NEUES TURNIER');
  assert.equal(dialogText(p), 'Das beendete Turnier steht danach unter FRÜHERE.');
});

// Neither the archive takes the tournament nor can it be put back: it is gone, and that has to be said
function neitherFits() {
  const storage = fakeStorage();
  const setItem = storage.setItem.bind(storage);
  storage.setItem = (key, value) => {
    if (key === ARCHIVE || key === SLOT) throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    setItem(key, value);
  };
  return storage;
}

test('a tournament the archive could not take is reported once', () => {
  const p = endingIt(onePlayed(), neitherFits());
  p.dialog('TURNIER BEENDEN');
  assert.deepEqual(texts(p, '.cup-alert'), ['Das Turnier ließ sich nicht unter FRÜHERE ablegen. Es ist gelöscht.']);
  p.enter('Alex');
  assert.deepEqual(texts(p, '.cup-alert'), ['']);
});

test('the report about the archive also leaves with a change of tab', () => {
  const p = endingIt(onePlayed(), neitherFits());
  p.dialog('TURNIER BEENDEN');
  p.pressButton('FRÜHERE');
  assert.deepEqual(texts(p, '.cup-alert'), ['']);
});

// ---------- One earlier tournament opened ----------

const openRow = (p, i = 0) => p.main.querySelectorAll('.cup-old-row')[i].onclick();
const view = (p) => p.main.dataset.view;
const finishedLeague = () => playOut(create(NAMES));
const championOf = (state) => {
  const [id] = kernel.standings(state).find((s) => s.place === 1).players;
  return state.players.find((x) => x.id === id).name;
};

test('a row opens the tournament to look at: rules, date, winner and its tabs, nothing to change it', () => {
  const state = playOut(create(NAMES, { start: 301, out: 'single' }));
  const p = earlier(state);
  openRow(p);
  assert.equal(view(p), 'old');
  assert.deepEqual(texts(p, '.cup-old-title'), ['Liga · 301 · Single Out']);
  assert.match(texts(p, '.cup-old-date')[0], /^\d\d\.\d\d\.\d{4}$/);
  assert.deepEqual(texts(p, '.cup-old-champion'), ['Sieger' + championOf(state)]);
  assert.deepEqual(p.buttons(), ['‹ Frühere', 'TABELLE', 'SPIELE', 'STATISTIK', 'SIEGER-BILD SPEICHERN', 'Turnier löschen']);
  assert.equal(p.location.hash, '#earlier-1');
  assert.equal(p.menu.hidden, true);
});

test('a tournament opened again starts at its first tab', () => {
  const p = earlier(finishedLeague());
  openRow(p);
  p.pressButton('STATISTIK');
  p.pressButton('‹ Frühere');
  openRow(p);
  assert.deepEqual(texts(p, '.on'), ['TABELLE']);
});

test('every row of a large league is listed, and the tabs change the content', () => {
  const p = earlier(playOut(create(Array.from({ length: 12 }, (_, i) => 'P' + i))));
  openRow(p);
  assert.equal(p.main.querySelectorAll('tr').length, 13);
  p.pressButton('SPIELE');
  assert.equal(p.main.querySelectorAll('.cup-game').length, 66);
});

test('a knockout shows round, tree and statistics', () => {
  const p = earlier(playOut(create(NAMES, { format: 'knockout' })));
  openRow(p);
  p.pressButton('BAUM');
  assert.equal(p.main.querySelectorAll('.cup-column').length, 2);
  assert.deepEqual(p.buttons().slice(0, 4), ['‹ Frühere', 'RUNDE', 'BAUM', 'STATISTIK']);
});

test('a tournament ended early has neither a winner nor a winner picture', () => {
  const p = earlier(onePlayed());
  openRow(p);
  assert.equal(view(p), 'old');
  assert.deepEqual(texts(p, '.cup-old-champion'), []);
  assert.deepEqual(p.buttons(), ['‹ Frühere', 'TABELLE', 'SPIELE', 'STATISTIK', 'Turnier löschen']);
});

test('the back button of the page and of the browser lead to the list, forward opens again', () => {
  const p = earlier(finishedLeague(), onePlayed());
  openRow(p, 1);
  p.pressButton('‹ Frühere');
  assert.equal(view(p), 'setup');
  assert.equal(p.main.querySelector('.cup-earlier').hidden, false);
  assert.equal(p.focused(), p.main.querySelectorAll('.cup-old-row')[1], 'the row just left has the focus');
  p.history.forward();
  assert.equal(view(p), 'old');
  p.history.back();
  assert.equal(view(p), 'setup');
  assert.equal(p.main.querySelector('.cup-earlier').hidden, false);
});

test('a reload keeps the opened tournament, and its back button leads to the list', () => {
  const first = earlier(finishedLeague());
  openRow(first);
  const p = open({ storage: first.storage, hash: first.location.hash });
  assert.equal(view(p), 'old');
  p.pressButton('‹ Frühere');
  assert.equal(view(p), 'setup');
  assert.equal(p.location.hash, '#earlier');
  assert.equal(p.main.querySelector('.cup-earlier').hidden, false);
});

test('a reload on the list stays there, on the new tournament it does not', () => {
  const p = earlier(finishedLeague());
  assert.equal(open({ storage: p.storage, hash: p.location.hash }).main.querySelector('.cup-earlier').hidden, false);
  p.pressButton('NEUES TURNIER');
  assert.equal(p.location.hash, '');
});

test('an address naming no tournament shows the list', () => {
  const p = open({ hash: '#earlier-7' });
  assert.equal(view(p), 'setup');
  assert.equal(p.location.hash, '#earlier');
  assert.deepEqual(texts(p, '.cup-old-none'), ['Noch keine früheren Turniere.']);
});

test('a running tournament wins over an address naming an earlier one', () => {
  const p = open({ state: create(NAMES), hash: '#earlier-1' });
  assert.notEqual(view(p), 'old');
  assert.deepEqual(texts(p, '.cup-old-title'), []);
});

test('delete asks first, removes this one only and leaves the draft alone', () => {
  const p = earlier(finishedLeague(), onePlayed());
  p.storage.data['od-tournament-draft-v1'] = '{"names":["Alex"]}';
  openRow(p, 0);
  p.pressButton('Turnier löschen');
  assert.equal(dialogText(p), 'Dieses Turnier wird gelöscht. Das lässt sich nicht zurücknehmen.');
  p.dialog('ABBRECHEN');
  assert.equal(JSON.parse(p.storage.data[ARCHIVE]).length, 2);
  p.pressButton('Turnier löschen');
  p.dialog('TURNIER LÖSCHEN');
  assert.deepEqual(JSON.parse(p.storage.data[ARCHIVE]).map((x) => x.id), [1]);
  assert.equal(view(p), 'setup');
  assert.equal(texts(p, '.cup-old-row').length, 1);
  assert.equal(p.storage.data['od-tournament-draft-v1'], '{"names":["Alex"]}');
  assert.equal(p.storage.data[SLOT], undefined);
});

test('a delete that cannot be written says so and keeps the tournament', () => {
  const p = earlier(finishedLeague());
  openRow(p);
  p.storage.setItem = () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); };
  p.pressButton('Turnier löschen');
  p.dialog('TURNIER LÖSCHEN');
  assert.equal(p.message(), 'Löschen nicht möglich. Speicher voll oder gesperrt.');
  assert.equal(view(p), 'old');
  assert.equal(JSON.parse(p.storage.data[ARCHIVE]).length, 1);
});

test('a newer entry that took over the id is not deleted by an old question', () => {
  const p = earlier(finishedLeague());
  openRow(p);
  p.pressButton('Turnier löschen');
  const [entry] = JSON.parse(p.storage.data[ARCHIVE]);
  p.storage.data[ARCHIVE] = JSON.stringify([{ ...entry, savedAt: entry.savedAt + 5000 }]);
  p.dialog('TURNIER LÖSCHEN');
  assert.equal(JSON.parse(p.storage.data[ARCHIVE]).length, 1);
});

test('the back button of the browser takes an open question with it', () => {
  const p = earlier(finishedLeague());
  openRow(p);
  p.pressButton('Turnier löschen');
  p.history.back();
  assert.equal(p.body.querySelector('.wf-text'), null);
});

test('an entry removed in another tab leaves for the list', () => {
  const p = earlier(finishedLeague());
  openRow(p);
  p.storage.data[ARCHIVE] = '[]';
  p.listeners.storage({ key: ARCHIVE });
  assert.equal(view(p), 'setup');
  assert.deepEqual(texts(p, '.cup-old-none'), ['Noch keine früheren Turniere.']);
});

test('the winner picture is made of the opened tournament, and a failure is told', async () => {
  const p = earlier(finishedLeague());
  openRow(p);
  // The fake page has no canvas, so the picture fails
  await p.pressButton('SIEGER-BILD SPEICHERN');
  assert.deepEqual(texts(p, '.cup-alert'), ['Das Sieger-Bild konnte nicht erstellt werden.']);
  p.pressButton('STATISTIK');
  assert.deepEqual(texts(p, '.cup-alert'), []);
});

test('a picture failing after the page was left does not bring the tournament back', async () => {
  const p = earlier(finishedLeague());
  openRow(p);
  const sharing = p.pressButton('SIEGER-BILD SPEICHERN');
  p.pressButton('‹ Frühere');
  await sharing;
  assert.equal(view(p), 'setup');
});

// An archive at its limit, and a tournament that is about to join it
function fullArchive(extra) {
  const p = open({ state: onePlayed(), extra });
  for (let i = 0; i < 20; i++) {
    p.window.TournamentStore.retire();
    p.storage.data[SLOT] = JSON.stringify({ state: onePlayed(), stats: {} });
  }
  p.window.TournamentStore.takeDropped();
  return p;
}
const end = (p) => { p.openMenu(); p.dialog('TURNIER BEENDEN'); p.dialog('TURNIER BEENDEN'); };

test('the page says once that the oldest earlier tournament had to go', () => {
  const p = fullArchive();
  end(p);
  assert.deepEqual(texts(p, '.cup-alert'), ['Kein Platz mehr: Das älteste Turnier unter FRÜHERE wurde entfernt.']);
  p.pressButton('FRÜHERE');
  p.pressButton('NEUES TURNIER');
  assert.deepEqual(texts(p, '.cup-alert'), ['']);
});

test('a time no date can hold leaves the list usable', () => {
  const p = earlier(onePlayed(), onePlayed());
  const list = JSON.parse(p.storage.data[ARCHIVE]);
  list[0].savedAt = 1e300;
  p.storage.data[ARCHIVE] = JSON.stringify(list);
  p.pressButton('NEUES TURNIER');
  p.pressButton('FRÜHERE');
  assert.equal(texts(p, '.cup-old-meta').length, 2);
  assert.equal(texts(p, '.cup-old-meta')[0], '4 Spieler');
});

test('a running tournament takes an anchor of the earlier ones out of the address', () => {
  for (const hash of ['#earlier-7', '#earlier']) {
    assert.equal(open({ state: onePlayed(), hash }).location.hash, '', hash);
  }
});

test('with such an anchor, what is said after the tournament went is still on the screen', () => {
  const p = fullArchive();
  p.visit('#earlier-7');
  end(p);
  assert.equal(p.location.hash, '');
  assert.equal(p.main.dataset.view, 'setup');
  assert.deepEqual(texts(p, '.cup-alert'), ['Kein Platz mehr: Das älteste Turnier unter FRÜHERE wurde entfernt.']);
});

// Into an earlier tournament and back: the setup is built anew
function lookBack(p) {
  p.pressButton('FRÜHERE');
  p.main.querySelector('.cup-old-row').onclick();
  p.history.back();
  p.pressButton('NEUES TURNIER');
}

test('a half typed name is still there after an earlier tournament was looked at', () => {
  const p = earlier(onePlayed());
  p.pressButton('NEUES TURNIER');
  p.field().value = 'Al';
  lookBack(p);
  assert.equal(p.field().value, 'Al');
});

test('a list the browser did not take is still there after an earlier tournament was looked at', () => {
  const p = earlier(onePlayed());
  p.pressButton('NEUES TURNIER');
  p.storage.full = true;
  p.enter('Alex');
  p.enter('Robin');
  lookBack(p);
  assert.deepEqual(texts(p, '.cup-chip'), ['Alex×', 'Robin×']);
});

test('a stored list is read again, and a started tournament leaves nothing behind', () => {
  const p = earlier(onePlayed());
  p.pressButton('NEUES TURNIER');
  p.storage.full = true;
  p.enter('Alex');
  p.storage.full = false;
  p.enter('Robin');
  p.storage.data['od-tournament-draft-v1'] = '{"names":["Kim"]}';
  lookBack(p);
  assert.deepEqual(texts(p, '.cup-chip'), ['Kim×'], 'another tab wrote the list');
  p.enter('Sam');
  p.field().value = 'half';
  p.pressButton('TURNIER STARTEN');
  p.openMenu();
  p.dialog('TURNIER BEENDEN');
  p.dialog('TURNIER BEENDEN');
  assert.equal(p.field().value, '');
  assert.deepEqual(texts(p, '.cup-chip'), []);
});

// A running tournament the archive cannot take
function unfileable(state = onePlayed()) {
  const p = open({ state });
  const put = p.storage.setItem;
  p.storage.setItem = (key, value) => { if (key === ARCHIVE) throw new Error('QuotaExceededError'); put(key, value); };
  return p;
}
const QUESTION = 'Das Turnier lässt sich nicht unter FRÜHERE ablegen, der Speicher ist voll. Beim Beenden wird es gelöscht.';

test('ending a tournament that cannot be filed asks again and keeps it until the answer is yes', () => {
  const p = unfileable();
  const before = p.storage.data[SLOT];
  p.openMenu();
  p.dialog('TURNIER BEENDEN');
  p.dialog('TURNIER BEENDEN');
  assert.equal(dialogText(p), QUESTION);
  assert.equal(p.focused().textContent, 'ABBRECHEN');
  assert.equal(p.storage.data[SLOT], before);
  p.dialog('ABBRECHEN');
  assert.equal(p.body.querySelector('.wf-text'), null);
  assert.equal(p.storage.data[SLOT], before);
  p.openMenu();
  p.dialog('TURNIER BEENDEN');
  p.dialog('TURNIER BEENDEN');
  p.dialog('TURNIER LÖSCHEN');
  assert.equal(p.storage.data[SLOT], undefined);
  assert.equal(p.main.dataset.view, 'setup');
  assert.deepEqual(texts(p, '.cup-alert'), [''], 'agreed to, so not reported again');
});

test('a new tournament after a finished one that cannot be filed asks the same', () => {
  const p = unfileable(playOut(create(['Alex', 'Robin'])));
  p.pressButton('NEUES TURNIER');
  p.dialog('NEUES TURNIER');
  assert.equal(dialogText(p), QUESTION);
  assert.ok(p.storage.data[SLOT]);
  p.dialog('TURNIER LÖSCHEN');
  assert.equal(p.storage.data[SLOT], undefined);
});

const sheets = (p) => p.body.querySelectorAll('.cup-sheet').length;

test('the open game type closes when the browser goes to another view', () => {
  const p = earlier(onePlayed());
  p.main.querySelector('.cup-old-row').onclick();
  p.history.back();
  p.pressButton('NEUES TURNIER');
  p.pressButton('ÄNDERN');
  assert.equal(sheets(p), 1);
  p.history.forward();
  assert.equal(p.main.dataset.view, 'old');
  assert.equal(sheets(p), 0);
});

test('the open game type closes when another tab starts a tournament', () => {
  const p = open();
  p.pressButton('ÄNDERN');
  p.storage.data[SLOT] = JSON.stringify({ state: onePlayed(), stats: {} });
  p.listeners.storage({ key: SLOT });
  assert.equal(sheets(p), 0);
});

test('the open game type closes when the address moves within the setup', () => {
  const p = open();
  p.pressButton('ÄNDERN');
  p.visit('#earlier');
  assert.equal(sheets(p), 0);
});
