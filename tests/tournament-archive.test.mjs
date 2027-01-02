// Earlier tournaments of one browser (assets/tournament-store.js): kept instead of deleted, never in the way.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fakeStorage, loadWindow, plain } from './tournament-page-helper.mjs';
import { create, open, playOut } from './tournament-dom.mjs';

const ARCHIVE = 'od-tournament-archive-v1', SLOT = 'od-tournament-v1';
const NAMES = ['Alex', 'Robin', 'Sam', 'Kim'];

// A storage that takes at most `room` characters over all keys, like a browser quota
function limited(room = Infinity) {
  const storage = fakeStorage();
  const put = storage.setItem;
  storage.room = room;
  storage.used = () => Object.entries(storage.data).reduce((sum, [k, v]) => sum + k.length + v.length, 0);
  storage.setItem = (key, value) => {
    const other = storage.used() - (key in storage.data ? key.length + storage.data[key].length : 0);
    if (other + key.length + String(value).length > storage.room) throw new Error('QuotaExceededError');
    put(key, value);
  };
  return storage;
}

function setup(storage = limited()) {
  const window = loadWindow(['assets/tournament-store.js', 'assets/tournament-view.js'], { storage });
  const { Tournament, TournamentStore: store } = window;
  const fresh = (names = NAMES, options = {}) => Tournament.create({ names, format: 'league', legsToWin: 1, ...options });
  const played = (names, options) => Tournament.enterResult(fresh(names, options), options && options.format === 'knockout' ? 'k1-1' : 'l1', [1, 0]);
  const keep = (title, state = played()) => {
    assert.equal(store.save({ state, stats: {}, title }), true);
    return plain(store.retire());
  };
  const titles = () => plain(store.archived()).map((cup) => cup.title);
  return { window, Tournament, cups: store, storage, fresh, played, keep, titles };
}

test('a tournament with a played match leaves its place for the archive and can be looked at as a whole', () => {
  const s = setup();
  const state = s.played(NAMES, { format: 'knockout' });
  const stats = { 'k1-1': [{ high: 40, max180: 1 }, { high: 0, max180: 0 }] };
  s.cups.save({ state, stats, title: 'Monday' });
  assert.deepEqual(plain(s.cups.retire()), { removed: true, archived: true });
  assert.equal(s.cups.load(), null);
  const [cup] = s.cups.archived();
  assert.deepEqual(plain([cup.state, cup.stats, cup.title]), plain([state, stats, 'Monday']));
  assert.ok(cup.id > 0 && cup.savedAt > 0);
  const View = s.window.TournamentView;
  assert.equal(View.bracket(cup.state).rounds.length, 2);
  assert.equal(View.gameGroups(cup.state)[0].rows[0].result, '1 : 0');
  assert.equal(View.statistics(cup).rows[0].max180, '1');
});

test('a tournament without a played match is only removed', () => {
  const s = setup();
  const { Tournament, fresh } = s;
  const started = Tournament.start(fresh(), Tournament.nextMatches(fresh())[0], 5);
  const walkover = Tournament.leave(started, started.matches.find((m) => m.status === 'running').players[0], 9);
  // In a bracket the one who stays wins the running match without contest
  const bracket = fresh(['Alex', 'Robin'], { format: 'knockout' });
  const forfeited = Tournament.leave(Tournament.start(bracket, Tournament.nextMatches(bracket)[0], 5), 'p2', 9);
  assert.equal(forfeited.matches[0].walkover, true);
  for (const state of [fresh(), started, walkover, forfeited]) assert.deepEqual(s.keep('x', state), { removed: true, archived: false });
  assert.deepEqual(s.titles(), []);
  assert.deepEqual(plain(s.cups.retire()), { removed: true, archived: false }, 'nothing stored at all');
});

test('the newest comes first and the twenty-first pushes the oldest out', () => {
  const s = setup();
  for (let i = 1; i <= 21; i++) assert.equal(s.keep('cup ' + i).archived, true);
  assert.deepEqual(s.titles(), Array.from({ length: 20 }, (_, i) => 'cup ' + (21 - i)));
  assert.equal(new Set(s.cups.archived().map((cup) => cup.id)).size, 20);
});

test('one archived tournament can be removed, the others stay', () => {
  const s = setup();
  ['a', 'b', 'c'].forEach((title) => s.keep(title));
  const id = s.cups.archived()[1].id;
  assert.equal(s.cups.removeArchived(id), true);
  assert.deepEqual(s.titles(), ['c', 'a']);
  assert.equal(s.cups.removeArchived(id), false, 'gone already');
  s.keep('d');
  assert.equal(new Set(s.cups.archived().map((cup) => cup.id)).size, 3, 'no id twice');
  s.storage.locked = true;
  assert.equal(s.cups.removeArchived(s.cups.archived()[0]?.id ?? 1), false);
});

test('a broken entry leaves the others readable and is not thrown away by the next one', () => {
  const s = setup();
  ['a', 'b'].forEach((title) => s.keep(title));
  const list = JSON.parse(s.storage.data[ARCHIVE]);
  const broken = [null, 7, { id: 9, state: { v: 99 } }, { ...list[0], id: 'one' }];
  s.storage.data[ARCHIVE] = JSON.stringify([list[0], ...broken, { ...list[1], savedAt: 'yesterday' }]);
  assert.deepEqual(s.titles(), ['b', 'a']);
  assert.equal(s.cups.archived()[1].savedAt, 0);
  s.keep('c');
  assert.deepEqual(s.titles(), ['c', 'b', 'a']);
  assert.deepEqual(JSON.parse(s.storage.data[ARCHIVE]).slice(2, 6), broken);
});

test('an archive that is no list counts as empty and starts again', () => {
  for (const text of ['not json', '{}', 'null']) {
    const s = setup();
    s.storage.data[ARCHIVE] = text;
    assert.deepEqual(s.titles(), [], text);
    s.keep('a');
    assert.deepEqual(s.titles(), ['a'], text);
  }
});

// The size of one stored tournament in the archive, measured
function entrySize() {
  const s = setup();
  s.keep('cup 1');
  return s.storage.used();
}

test('without room for a copy beside the running one it is archived after it has left', () => {
  const s = setup();
  s.cups.save({ state: s.played(), stats: {}, title: 'only' });
  s.storage.room = s.storage.used() + 100;
  assert.deepEqual(plain(s.cups.retire()), { removed: true, archived: true });
  assert.deepEqual(s.titles(), ['only']);
});

test('in a full storage the oldest archived tournaments make room for the one that leaves', () => {
  const s = setup(limited(Math.floor(entrySize() * 2.5)));
  for (const title of ['a', 'b', 'c', 'd']) assert.deepEqual(s.keep(title), { removed: true, archived: true }, title);
  assert.deepEqual(s.titles(), ['d', 'c']);
});

function refuseArchive(storage) {
  const put = storage.setItem;
  storage.setItem = (key, value) => { if (key === ARCHIVE) throw new Error('QuotaExceededError'); put(key, value); };
}

test('when not one copy fits the running tournament stays as it was stored, until it is to go anyway', () => {
  const s = setup();
  s.cups.save({ state: s.played(), stats: {}, title: 'big' });
  const before = s.storage.data[SLOT];
  refuseArchive(s.storage);
  assert.deepEqual(plain(s.cups.retire()), { removed: false, archived: false, unfiled: true });
  assert.equal(s.storage.data[SLOT], before);
  assert.deepEqual(plain(s.cups.retire(true)), { removed: true, archived: false });
  assert.equal(s.storage.data[SLOT], undefined);
});

test('a tournament that cannot be put back is reported as gone', () => {
  const s = setup();
  s.cups.save({ state: s.played(), stats: {}, title: 'big' });
  s.storage.full = true;
  s.storage.setItem = () => { throw new Error('QuotaExceededError'); };
  assert.deepEqual(plain(s.cups.retire()), { removed: true, archived: false });
});

test('saving the running tournament takes the room of the oldest archived ones, and no more than it needs', () => {
  const s = setup();
  ['a', 'b', 'c'].forEach((title) => s.keep(title));
  const state = s.fresh();
  s.storage.room = s.storage.used() + 100;
  assert.equal(s.cups.save({ state }), true);
  assert.ok(s.storage.used() <= s.storage.room);
  assert.deepEqual(s.titles(), ['c', 'b'], 'only the oldest had to go');
  assert.deepEqual(plain(s.cups.load().state), plain(state));
});

test('a tournament that does not fit even without the archive leaves the archive complete', () => {
  const s = setup();
  ['a', 'b'].forEach((title) => s.keep(title));
  s.storage.room = s.storage.used();
  assert.equal(s.cups.save({ state: s.fresh(Array.from({ length: 32 }, (_, i) => 'p' + i)) }), false);
  assert.deepEqual(s.titles(), ['b', 'a']);
});

test('the copy is in the archive before the running tournament goes, so an interruption loses nothing', () => {
  const s = setup();
  s.cups.save({ state: s.played(), title: 'running' });
  const remove = s.storage.removeItem, seen = [];
  s.storage.removeItem = (key) => { if (key === SLOT) seen.push(s.titles()); remove(key); };
  assert.equal(s.cups.retire().removed, true);
  assert.deepEqual(seen, [['running']]);
});

test('a locked storage removes nothing and archives nothing', () => {
  const s = setup();
  s.keep('a');
  s.cups.save({ state: s.played(), title: 'running' });
  const before = { ...s.storage.data };
  s.storage.locked = true;
  assert.deepEqual(plain(s.cups.retire()), { removed: false, archived: false });
  s.storage.locked = false;
  assert.deepEqual(s.storage.data, before);
});

test('the archive stays below its size limit however large the tournaments are', () => {
  const s = setup();
  const names = Array.from({ length: 32 }, (_, i) => 'Player with a long name ' + i);
  let state = s.fresh(names);
  for (const match of state.matches) state = s.Tournament.enterResult(state, match.id, [1, 0]);
  for (let i = 1; i <= 20; i++) assert.equal(s.keep('cup ' + i, state).archived, true, String(i));
  const size = s.storage.data[ARCHIVE].length, count = s.titles().length;
  assert.ok(size <= 2000000 && size + size / count > 2000000, size + ' characters in ' + count);
  assert.ok(count < 20, String(count));
  assert.equal(s.titles()[0], 'cup 20');
});

test('ending or replacing a tournament in the menu archives it', () => {
  const finished = open({ state: playOut(create(['Alex', 'Robin'])) });
  finished.pressButton('NEUES TURNIER');
  finished.dialog('NEUES TURNIER');
  assert.equal(finished.storage.data[SLOT], undefined);
  assert.equal(JSON.parse(finished.storage.data[ARCHIVE]).length, 1);
  const running = open({ state: create(NAMES) });
  running.openMenu();
  running.dialog('TURNIER BEENDEN');
  running.dialog('TURNIER BEENDEN');
  assert.equal(running.storage.data[ARCHIVE], undefined, 'nothing was played');
});

// Three archived tournaments and no room for the running one to grow
function crowded() {
  const s = setup();
  ['a', 'b', 'c'].forEach((title) => s.keep(title));
  s.storage.room = s.storage.used() + 100;
  return s;
}

// Every write and removal of the archive key, as the number of entries it holds afterwards
function watchArchive(storage) {
  const seen = [], put = storage.setItem, remove = storage.removeItem;
  storage.setItem = (key, value) => { put(key, value); if (key === ARCHIVE) seen.push(JSON.parse(value).length); };
  storage.removeItem = (key) => { if (key === ARCHIVE) seen.push('gone'); remove(key); };
  return seen;
}

test('making room writes a shorter archive step by step and never takes the key away', () => {
  const s = crowded();
  const seen = watchArchive(s.storage);
  assert.equal(s.cups.save({ state: s.fresh() }), true);
  assert.deepEqual(seen, [2]);
  assert.equal(s.cups.takeDropped(), 1);
  assert.equal(s.cups.takeDropped(), 0, 'said once');
});

test('a browser that refuses even a shorter archive costs no earlier tournament', () => {
  const s = crowded();
  const before = s.storage.data[ARCHIVE];
  s.storage.full = true;
  const put = s.storage.setItem;
  s.storage.setItem = (key, value) => { if (s.storage.full) throw new Error('QuotaExceededError'); put(key, value); };
  assert.equal(s.cups.save({ state: s.fresh() }), false);
  assert.equal(s.storage.data[ARCHIVE], before);
  assert.equal(s.cups.takeDropped(), 0);
});

test('a save that never succeeds puts the archive back as it was stored', () => {
  const s = crowded();
  s.storage.data[ARCHIVE] = JSON.stringify(JSON.parse(s.storage.data[ARCHIVE]), null, 1);
  s.storage.room = s.storage.used();
  const before = s.storage.data[ARCHIVE], seen = watchArchive(s.storage);
  assert.equal(s.cups.save({ state: s.fresh(Array.from({ length: 32 }, (_, i) => 'p' + i)) }), false);
  assert.deepEqual(seen, [2, 1, 0, 3]);
  assert.equal(s.storage.data[ARCHIVE], before);
  assert.equal(s.cups.takeDropped(), 0);
});

test('the twenty-first and the size limit are counted as tournaments that went', () => {
  const s = setup();
  for (let i = 1; i <= 20; i++) s.keep('cup ' + i);
  assert.equal(s.cups.takeDropped(), 0);
  s.keep('cup 21');
  assert.equal(s.cups.takeDropped(), 1);
});

test('the count of removed tournaments reaches the next page of the tab', () => {
  const session = fakeStorage();
  const storage = limited();
  const page = () => loadWindow(['assets/tournament-store.js'], { storage, extra: { sessionStorage: session } });
  const s = setup(storage);
  ['a', 'b', 'c'].forEach((title) => s.keep(title));
  storage.room = storage.used() + 100;
  assert.equal(page().TournamentStore.save({ state: s.fresh() }), true);
  assert.equal(page().TournamentStore.takeDropped(), 1);
  assert.equal(page().TournamentStore.takeDropped(), 0);
});

// The two entries of an archive with fields written by someone else
function tampered(change) {
  const s = setup();
  ['a', 'b'].forEach((title) => s.keep(title));
  s.storage.data[ARCHIVE] = JSON.stringify(JSON.parse(s.storage.data[ARCHIVE]).map(change));
  return s;
}

test('a time no date can hold counts as none', () => {
  for (const savedAt of [1e300, -5, 8.64e15 + 1, null]) {
    const s = tampered((entry) => ({ ...entry, savedAt }));
    assert.deepEqual(plain(s.cups.archived()).map((cup) => cup.savedAt), [0, 0], String(savedAt));
  }
  const s = tampered((entry) => ({ ...entry, savedAt: 8.64e15 }));
  assert.equal(s.cups.archived()[0].savedAt, 8.64e15, 'the last time a date holds');
});

test('an id beyond the safe integers is no id, and the next tournament still gets one that is listed', () => {
  assert.deepEqual(tampered((entry) => ({ ...entry, id: 1e300 })).titles(), []);
  const s = tampered((entry, i) => ({ ...entry, id: i ? 1 : Number.MAX_SAFE_INTEGER }));
  s.keep('c');
  assert.deepEqual(s.titles(), ['c', 'b', 'a']);
  assert.equal(s.cups.archived()[0].id, 2);
});

test('two entries with one id are told apart and removed one by one', () => {
  const s = tampered((entry) => ({ ...entry, id: 5 }));
  const [first, second] = plain(s.cups.archived());
  assert.notEqual(first.id, second.id);
  assert.equal(s.cups.removeArchived(second.id), true);
  assert.deepEqual(s.titles(), ['b']);
  s.keep('c');
  assert.equal(s.cups.removeArchived(5), true);
  assert.deepEqual(s.titles(), ['c']);
});

// Only writes the given test lets through reach the storage
function gate(storage, takes) {
  const put = storage.setItem;
  storage.setItem = (key, value) => {
    if (!takes(key, value)) throw new Error('QuotaExceededError');
    put(key, value);
  };
}

test('a browser that takes one shorter archive and nothing after it says which tournament is missing', () => {
  const s = crowded();
  let writes = 0;
  gate(s.storage, (key) => key !== ARCHIVE && key !== SLOT ? true : key === ARCHIVE && writes++ === 0);
  assert.equal(s.cups.save({ state: s.fresh() }), false);
  assert.deepEqual(s.titles(), ['c', 'b']);
  assert.equal(s.cups.takeDropped(), 1);
});

test('when the room of the whole archive was taken meanwhile, as much of it as fits goes back', () => {
  const s = crowded();
  gate(s.storage, (key, value) => key !== SLOT && (key !== ARCHIVE || JSON.parse(value).length < 3));
  assert.equal(s.cups.save({ state: s.fresh() }), false);
  assert.deepEqual(s.titles(), ['c', 'b']);
  assert.equal(s.cups.takeDropped(), 1);
});

test('the archive is never emptied for a tournament that does not fit into it', () => {
  const s = setup();
  ['a', 'b'].forEach((title) => s.keep(title));
  s.cups.save({ state: s.played(), stats: {}, title: 'big' });
  const before = s.storage.data[ARCHIVE];
  gate(s.storage, (key, value) => key !== ARCHIVE || value === '[]');
  assert.deepEqual(plain(s.cups.retire()), { removed: false, archived: false, unfiled: true });
  assert.equal(s.storage.data[ARCHIVE], before);
  assert.equal(s.cups.load().title, 'big');
});

// The running tournament cannot be removed until the returned call
function holdSlot(storage) {
  const remove = storage.removeItem;
  storage.removeItem = (key) => { if (key === SLOT) throw new Error('SecurityError'); remove(key); };
  return () => { storage.removeItem = remove; };
}

test('two tournaments that read alike, both entered by hand, are both filed', () => {
  const s = setup();
  for (const round of [1, 2]) assert.deepEqual(s.keep('cup'), { removed: true, archived: true }, String(round));
  assert.deepEqual(s.titles(), ['cup', 'cup']);
});

test('trying again to end a tournament that could not be removed leaves no copy behind', () => {
  for (const earlier of [[], ['a']]) {
    const s = setup();
    earlier.forEach((title) => s.keep(title));
    const before = s.storage.data[ARCHIVE];
    s.cups.save({ state: s.played(), stats: {}, title: 'stuck' });
    const release = holdSlot(s.storage);
    for (const attempt of [1, 2, 3]) {
      assert.deepEqual(plain(s.cups.retire()), { removed: false, archived: false }, String(attempt));
      assert.equal(s.storage.data[ARCHIVE], before);
    }
    release();
    assert.deepEqual(plain(s.cups.retire()), { removed: true, archived: true });
    assert.deepEqual(s.titles(), ['stuck', ...earlier]);
  }
});

test('a full archive keeps its oldest tournament when the running one cannot be removed', () => {
  const s = setup();
  for (let i = 1; i <= 20; i++) s.keep('t' + i);
  const before = s.storage.data[ARCHIVE];
  s.cups.save({ state: s.played(), stats: {}, title: 'stuck' });
  const release = holdSlot(s.storage);
  s.cups.retire();
  assert.equal(s.storage.data[ARCHIVE], before);
  assert.equal(s.cups.takeDropped(), 0, 'nothing had to go after all');
  release();
  s.cups.retire();
  assert.equal(s.cups.takeDropped(), 1);
});

test('when the archive cannot be put back either, the copy stays and what had to go is still told', () => {
  const s = setup();
  for (let i = 1; i <= 20; i++) s.keep('t' + i);
  s.cups.save({ state: s.played(), stats: {}, title: 'stuck' });
  holdSlot(s.storage);
  let writes = 0;
  gate(s.storage, (key) => key !== ARCHIVE || writes++ === 0);
  assert.deepEqual(plain(s.cups.retire()), { removed: false, archived: true });
  assert.equal(s.titles()[0], 'stuck');
  assert.equal(s.cups.takeDropped(), 1);
  assert.equal(s.cups.load().title, 'stuck');
});
