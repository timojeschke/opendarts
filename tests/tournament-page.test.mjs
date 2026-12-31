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
