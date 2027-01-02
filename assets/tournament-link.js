// SPDX-License-Identifier: AGPL-3.0-or-later
/* Bridge between the tournament page and X01: /x01?turnier=<matchId> plays one running match of the
   stored tournament. Players and rules exist in memory only: the player list and the settings stored
   for normal games are not written. seite-x01.js calls enter() from its last block; everything used
   here (D, E, speichern, …) belongs to that script. */
(() => {
  'use strict';
  const MAX_NAME = 24;   // as for the own player list (seite-x01.js)
  const RELOADED = 'od-tournament-reloaded';
  const matchId = new URLSearchParams(location.search).get('turnier');
  if (matchId !== null) document.documentElement.classList.add('cup-match');

  function leave() {
    if (window.verlassenFrei) verlassenFrei();
    location.replace(TournamentStore.address('turnier'));
  }

  function findRunning(cup, started) {
    return cup && cup.state.matches.find((m) => m.id === matchId && m.status === 'running'
      && (started === undefined || m.startSeq === started));
  }

  // Names as X01 can play them: no markup characters (spielstand.js would drop the stored game after a reload),
  // cut to length, and two alike told apart by a number because statistics and account find players by name
  function playableNames(names) {
    // The length counts as in konto.js and the player list (UTF-16 units), but the cut falls between characters:
    // the API refuses half an emoji
    function cut(text, length) {
      const characters = Array.from(text);
      while (characters.join('').length > length) characters.pop();
      return characters.join('');
    }
    return names.reduce((taken, raw) => {
      const base = cut(raw.replace(/[<>]/g, '').trim() || 'Spieler', MAX_NAME);
      let name = base;
      for (let n = 2; taken.includes(name); n++) name = cut(base, MAX_NAME - 2).trimEnd() + ' ' + n;
      return taken.concat(name);
    }, []);
  }

  // The two players and the rules of this match take the place of the own ones
  function takeOver(state, match) {
    const names = playableNames(match.players.map((id) => state.players.find((p) => p.id === id).name));
    speichern = () => {};   // einstSpeichern() writes through this one as well
    D = { mit: [0, 1], profile: names.map(neuesProfil) };
    BOTS = [];
    const { startOf, outOf } = Tournament.core;
    const rules = { start: startOf(state), out: outOf(state), inn: 'straight', legs: match.legsToWin, sets: 0 };
    Object.keys(EINST).filter((k) => !(k in rules)).forEach((k) => Object.defineProperty(rules, k,
      { get: () => EINST[k], set: (v) => { EINST[k] = v }, enumerable: true }));
    SPIEL_EINST = rules;
    TAB = {};
  }

  /* The visits of each leg in the form the tournament store keeps. The side that threw last won the leg: its
     visits add up to the start score (a bust counts 0). It also started if it has one visit more than the other side. */
  function visitsOf(lines, start) {
    const numbers = [...new Set(lines.flatMap((y) => y.aufnahmen.map((a) => a.leg)))].sort((a, b) => a - b);
    return numbers.map((number) => {
      const sides = lines.map((y) => y.aufnahmen.filter((a) => a.leg === number));
      const winner = sides[0].reduce((sum, a) => sum + a.z, 0) === start ? 0 : 1;
      const starter = sides[winner].length > sides[1 - winner].length ? winner : 1 - winner;
      const thrown = Array.from({ length: sides[0].length + sides[1].length }, (_, i) => sides[(starter + i) % 2][i >> 1]);
      // A leg that does not alternate leaves a hole here; the store then drops the history of the match
      const last = sides[winner][sides[winner].length - 1];
      return [starter, (last && last.d) || 3, ...thrown.map((a) => (!a ? null : a.bust ? -1 : a.z))];
    });
  }

  // Legs, highest finish and 180s of the finished match go into the tournament, and its visits. false: not stored.
  function record(started) {
    const cup = TournamentStore.load();
    if (!cup) return TournamentStore.absent();   // removed meanwhile is settled, unreadable is not stored
    const match = findRunning(cup, started);
    if (!match) return true;   // ended or started anew meanwhile: there is nothing to store
    const lines = runde.map((p) => pStat(p));
    try {
      const state = Tournament.finish(cup.state, match.id, lines.map((y) => y.legsGewonnen), Date.now());
      const stats = lines.map((y) => ({ high: y.hochCo || 0, max180: y.aufnahmen.filter((a) => a.z === 180 && !a.bust).length }));
      const visits = { ...cup.visits, [match.id]: visitsOf(lines, Tournament.core.startOf(state)) };
      return TournamentStore.save({ ...cup, state, stats: { ...cup.stats, [match.id]: stats }, visits });
    } catch (e) { console.warn('Tournament: result not stored', e); return false }
  }

  // After the match: the button under the statistics goes back to the tournament; a failed save can be repeated.
  // The stored running game goes only once the result is stored.
  function prepareEnd(started, discard) {
    let unsaved = false;
    const store = () => {
      if (!record(started)) return false;
      discard();
      return true;
    };
    const button = $('stNeu'), note = document.createElement('p');
    note.className = 'cup-unsaved';
    note.setAttribute('role', 'alert');
    note.textContent = Sprache.t('Ergebnis nicht gespeichert. Speicher voll oder gesperrt.');
    button.textContent = Sprache.t('ZUM TURNIER');
    button.classList.add('pri');
    button.onclick = () => {
      if (unsaved && !store()) return;
      leave();
    };
    const finish = spielEnde;
    spielEnde = function () {
      unsaved = !store();
      const result = finish.apply(this, arguments);
      if (unsaved) {
        button.textContent = Sprache.t('ERNEUT SPEICHERN');
        button.parentNode.before(note);
      }
      return result;
    };
  }

  // Leaving keeps the match running: every way out leads back to the tournament, and the question says so
  function redirectWaysOut() {
    document.querySelectorAll('a[data-auswahl]').forEach((a) => a.setAttribute('href', TournamentStore.address('turnier')));
    const text = document.querySelector('#verlDlg .v-text');
    if (text) text.textContent = Sprache.t('Das Match bleibt offen. Im Turnier geht es mit WEITERSPIELEN weiter.');
    const ask = window.verlassenFrage;
    if (ask) window.verlassenFrage = (then) => ask(then || leave);
    // Ending a running match only leaves it: statistics would report half a game to the account
    const end = $('eRaus').onclick;
    $('eRaus').onclick = function () {
      if (spielVorbei) return end.apply(this, arguments);
      einstZu();
      window.verlassenFrage();
    };
    const cancel = $('ausAbbruch').onclick;
    $('ausAbbruch').onclick = function () {
      cancel.apply(this, arguments);
      if (!spielLaeuft) leave();
    };
    // Back from the history cache: the match may be over meanwhile
    window.addEventListener('pageshow', (e) => { if (e.persisted) location.reload() });
  }

  /* A stored game that cannot be restored is dropped and the page loads once more. The mark in the tab stops a
     second round where dropping it failed; without a usable mark the page leaves straight away. */
  function reloadOnce() {
    try {
      if (!sessionStorage.getItem(RELOADED)) {
        sessionStorage.setItem(RELOADED, '1');
        return location.reload();
      }
    } catch (e) { console.warn('Tournament: no second try', e) }
    leave();
  }

  function forgetReload() {
    try { sessionStorage.removeItem(RELOADED) } catch (e) { console.warn('Tournament: reload mark stays', e) }
  }

  function play(started, { saved, restore, discard }) {
    redirectWaysOut();
    prepareEnd(started, discard);
    document.documentElement.classList.remove('vorstart');
    if (saved) {
      try { restore(saved) } catch (e) {
        discard();
        console.warn('Tournament: stored game not restored', e);
        return reloadOnce();
      }
    } else if (ausbullenGewaehlt()) ausbullenStart();
    else spielGehtLos(0);
    forgetReload();
  }

  /* null for a normal game. { gone } when there is no such running match (the page then leaves),
     otherwise { key, play }: key tells the stored running game of this match from any other. */
  function enter() {
    if (matchId === null) return null;
    const cup = TournamentStore.load(), match = findRunning(cup);
    if (!match) { leave(); return { gone: true } }
    takeOver(cup.state, match);
    $('setup').classList.remove('an');
    return { key: [match.id, match.startSeq, match.startedAt].join('/'), play: (game) => play(match.startSeq, game) };
  }

  window.TournamentLink = { enter };
})();
