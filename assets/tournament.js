// SPDX-License-Identifier: AGPL-3.0-or-later
/* Tournament kernel: creating a tournament and everything that changes it. Every function returns a new
   state and throws an Error with a readable message for anything invalid. */
(() => {
  'use strict';
  const T = window.Tournament = window.Tournament || {};
  const core = T.core = T.core || {};

  const DEFAULT_MINUTES_PER_LEG = 4;
  const need = (condition, message) => { if (!condition) throw new Error(message) };

  function needName(name) {
    need(core.isName(name), 'A player name must be text of 1 to ' + core.LIMITS.maxName
      + ' characters without control or direction characters');
  }
  function needBoards(boards) {
    need(core.isInt(boards, 1, core.LIMITS.maxBoards), 'The number of boards must be 1 to ' + core.LIMITS.maxBoards);
  }
  const needTime = (now) => need(Number.isFinite(now) && now >= 0 && now <= core.LIMITS.maxTime,
    'The time (now) must be a number of milliseconds');
  // Orders everything that happens; bounded so that a stored state can always be read back
  function takeSeq(state) {
    need(state.seq < core.LIMITS.maxSeq, 'This tournament cannot record anything more');
    return ++state.seq;
  }
  function needResult(legs, match) {
    need(core.isResult(legs, match.legsToWin),
      'Invalid result: exactly one player must have ' + match.legsToWin + ' legs and the other one fewer');
  }
  function matchById(state, matchId) {
    const match = state.matches.find((m) => m.id === matchId);
    need(match, 'Unknown match: ' + matchId);
    return match;
  }

  // ---------- Derived matches: deciding legs and the bracket after a league ----------

  function addDeciderRound(state, ids) {
    const round = takeSeq(state);
    core.roundRobin(ids).forEach((pair, i) => {
      const match = core.newMatch('d' + round + '-' + (i + 1), 'decider', pair, 1);
      state.matches.push(Object.assign(match, { round, tied: ids.slice() }));
    });
  }

  function settleDeciders(state) {
    const ties = core.leagueComplete(state) ? core.tiesToPlay(state) : [];
    const roundOf = (match, tie) => match.stage === 'decider' && core.sameMembers(core.rankedGroup(state, match), tie);
    state.matches = state.matches.filter((m) => m.stage !== 'decider' || m.startSeq !== null
      || ties.some((tie) => roundOf(m, tie)));
    for (const tie of ties) {
      if (!state.matches.some((m) => roundOf(m, tie) && m.status !== 'done')) addDeciderRound(state, tie);
    }
  }

  // Until the first knockout match starts, deciders and bracket are rebuilt from the league results
  function settleLeague(state) {
    state.matches = state.matches.filter((m) => m.stage !== 'knockout');
    settleDeciders(state);
    const open = state.matches.some((m) => m.stage === 'decider' && m.status !== 'done');
    if (state.format !== 'league-knockout' || !core.leagueComplete(state) || open) return;
    const seeds = core.rankedOrder(state).slice(0, state.cut);
    state.matches.push(...core.bracketMatches(seeds, state.legsToWin, state.thirdPlace, state.finalLegs));
  }

  // Brings a freshly copied state up to date after a change
  core.settle = (state) => {
    if (state.format !== 'knockout' && !core.koBegun(state)) settleLeague(state);
    core.fillBracket(state, core.knockoutOf(state));
    return state;
  };

  // ---------- Creating, coming late, leaving early ----------

  function addPlayer(state, name) {
    const player = { id: 'p' + (state.players.length + 1), name, left: null };
    state.players.push(player);
    return player.id;
  }
  function addLeagueMatch(state, pair) {
    const number = state.matches.filter((m) => m.stage === 'league').length + 1;
    state.matches.push(core.newMatch('l' + number, 'league', pair, state.legsToWin));
  }

  function needOptions(options) {
    const { names, format, legsToWin, cut, start = core.STARTS[0], out = core.OUTS[0], finalLegs = legsToWin } = options;
    const { minPlayers, maxPlayers, maxLegs } = core.LIMITS;
    need(core.FORMATS.includes(format), 'Unknown format: ' + format);
    need(Array.isArray(names) && names.length >= minPlayers && names.length <= maxPlayers,
      'A tournament needs ' + minPlayers + ' to ' + maxPlayers + ' players');
    names.forEach(needName);
    need(core.isInt(legsToWin, 1, maxLegs), 'Legs to win must be 1 to ' + maxLegs);
    need(core.isInt(finalLegs, 1, maxLegs), 'Legs to win in the final must be 1 to ' + maxLegs);
    need(core.STARTS.includes(start), 'A leg starts at ' + core.STARTS.join(' or '));
    need(core.OUTS.includes(out), 'A leg ends with ' + core.OUTS.join(' or ') + ' out');
    if (format !== 'league-knockout') return;
    need(core.CUTS.includes(cut) && cut <= names.length, 'The cut must be 2, 4 or 8 and not exceed the number of players');
  }

  // Only what differs from the default is written, so that a plain tournament reads as it always did
  function chosenRules({ format, legsToWin, start = core.STARTS[0], out = core.OUTS[0], finalLegs = legsToWin }) {
    return {
      ...(start !== core.STARTS[0] && { start }),
      ...(out !== core.OUTS[0] && { out }),
      ...(format !== 'league' && finalLegs !== legsToWin && { finalLegs }),
    };
  }

  /* options: names (start order, also the knockout seeding), format, legsToWin, cut (league-knockout),
     thirdPlace, boards, minutesPerLeg (assumed until the first match is finished), start (501 or 301),
     out ('double' or 'single'), finalLegs (legs to win in the knockout final). */
  T.create = (options) => {
    needOptions(options);
    const { names, format, legsToWin, cut, thirdPlace = false, boards = 1, minutesPerLeg = DEFAULT_MINUTES_PER_LEG } = options;
    needBoards(boards);
    need(typeof minutesPerLeg === 'number' && minutesPerLeg > 0 && minutesPerLeg <= core.LIMITS.maxMinutesPerLeg,
      'Minutes per leg are out of range');
    const state = {
      v: core.VERSION, format, legsToWin, cut: format === 'league-knockout' ? cut : 0,
      thirdPlace: format !== 'league' && thirdPlace === true, boards, minutesPerLeg, seq: 0, players: [], matches: [],
      ...chosenRules(options),
    };
    const ids = names.map((name) => addPlayer(state, name));
    if (format === 'knockout') state.matches = core.bracketMatches(ids, legsToWin, state.thirdPlace, state.finalLegs);
    else core.roundRobin(ids).forEach((pair) => addLeagueMatch(state, pair));
    return core.settle(state);
  };

  /* The given names in a random order (Fisher-Yates, every order equally likely). random returns a number
     from 0 up to, not including, 1; the kernel itself has no source of chance. */
  T.shuffle = (names, random) => {
    const order = names.slice();
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    return order;
  };

  /* The pairings T.create would build for these options, as [name, name] in playing order of the first round;
     [name, null] for a bye (bracket) and for whoever sits out the first league round. */
  T.firstRound = (options) => {
    const state = T.create(options);
    const opening = state.format === 'knockout' ? state.matches.filter((m) => m.round === 1)
      : state.matches.slice(0, Math.floor(state.players.length / 2));
    const drawn = new Set(opening.flatMap((m) => m.players));
    const sittingOut = state.players.filter((p) => !drawn.has(p.id)).map((p) => [p.id, null]);
    const name = (id) => (id === null ? null : core.playerById(state, id).name);
    return opening.map((m) => m.players).concat(sittingOut).map((pair) => pair.map(name));
  };

  function joinLeague(state, name) {
    need(!core.koBegun(state), 'Too late to join: the knockout stage has started');
    need(!state.matches.some((m) => m.stage === 'decider' && m.startSeq !== null),
      'Too late to join: a deciding leg has started');
    const opponents = state.players.filter((p) => p.left === null).map((p) => p.id);
    const id = addPlayer(state, name);
    opponents.forEach((opponent) => addLeagueMatch(state, [opponent, id]));
  }

  // A newcomer takes over a bye; the bye of the player furthest down the start order goes first
  function joinKnockout(state, name) {
    const matches = core.knockoutOf(state);
    const byes = matches.filter((m) => m.round === 1 && m.players.includes(null)
      && m.players.some((id) => id !== null && !core.hasLeft(state, id)));
    need(byes.length, 'Cannot join: there is no free bye in the bracket');
    const free = byes.filter((m) => !core.startedBelow(matches, m));
    need(free.length, 'Cannot join: the next match after every free bye has already started');
    const holder = (m) => state.players.findIndex((p) => m.players.includes(p.id));
    const match = free.reduce((a, b) => (holder(b) > holder(a) ? b : a));
    const id = addPlayer(state, name);
    match.players = match.players.map((player) => (player === null ? id : player));
  }

  T.join = (state, name) => {
    needName(name);
    need(!T.isOver(state), 'Too late to join: the tournament is over');
    need(state.players.length < core.LIMITS.maxPlayers, 'The tournament is full');
    const next = core.copy(state);
    if (next.format === 'knockout') joinKnockout(next, name);
    else joinLeague(next, name);
    return core.settle(next);
  };

  function endMatch(state, match, now) {
    match.status = 'done';
    if (match.startSeq === null) return;
    // The clock may have been set back while the match ran: the result still counts
    match.endedAt = Math.max(now, match.startedAt);
    match.endSeq = takeSeq(state);
  }
  function forfeit(state, match, playerId, now) {
    match.legs = match.players.map((id) => (id === playerId ? 0 : match.legsToWin));
    match.walkover = true;
    endMatch(state, match, now);
  }

  // With at least half of the league matches finished the results stay, otherwise all of them are void
  function leaveLeague(state, playerId, now) {
    const own = state.matches.filter((m) => m.stage === 'league' && !m.void && m.players.includes(playerId));
    const resultsStay = own.filter((m) => m.status === 'done').length * 2 >= own.length;
    for (const match of own) {
      if (!resultsStay) match.void = true;
      if (match.status === 'done') continue;
      if (resultsStay) forfeit(state, match, playerId, now);
      else endMatch(state, match, now);
    }
  }

  T.isOver = (state) => state.matches.every((m) => m.status === 'done');

  T.leave = (state, playerId, now) => {
    needTime(now);
    const next = core.copy(state);
    const player = core.playerById(next, playerId);
    need(player, 'Unknown player: ' + playerId);
    need(player.left === null, 'This player has already left');
    need(!T.isOver(next), 'The tournament is over');
    need(next.players.filter((p) => p.left === null).length > 1, 'The last player cannot leave');
    const stage = next.format === 'knockout' || core.koBegun(next) ? 'knockout' : 'league';
    if (stage === 'league') leaveLeague(next, playerId, now);
    for (const match of next.matches.filter((m) => m.status === 'running')) {
      if (match.writer === playerId) match.writer = null;
      if (match.players.includes(playerId)) forfeit(next, match, playerId, now);
    }
    player.left = stage;
    return core.settle(next);
  };

  // ---------- Playing ----------

  // Everybody who plays or writes on a board right now
  core.busy = (state) => new Set(state.matches.filter((m) => m.status === 'running')
    .flatMap((m) => [...m.players, m.writer]).filter(Boolean));

  core.isPlayable = (state, match) => match.status === 'open' && !match.void
    && match.players.every((id) => id !== null && !core.hasLeft(state, id));

  function needFreeWriter(state, match, writer, busy) {
    const player = core.playerById(state, writer);
    need(player && player.left === null, 'The writer is not an active player');
    need(!match.players.includes(writer) && !busy.has(writer), 'The writer is already playing or writing');
  }

  /* choice: { matchId, board, writer } as proposed by nextMatches; writer may be null. */
  T.start = (state, choice, now) => {
    needTime(now);
    const next = core.copy(state);
    const match = matchById(next, choice.matchId);
    const writer = choice.writer || null;
    need(core.isPlayable(next, match), 'This match cannot be started');
    need(core.isInt(choice.board, 1, next.boards), 'There is no such board');
    need(!next.matches.some((m) => m.status === 'running' && m.board === choice.board), 'The board is occupied');
    const busy = core.busy(next);
    need(!match.players.some((id) => busy.has(id)), 'A player of this match is busy on another board');
    if (writer !== null) needFreeWriter(next, match, writer, busy);
    Object.assign(match, { status: 'running', board: choice.board, writer, startedAt: now, startSeq: takeSeq(next) });
    return core.settle(next);
  };

  T.finish = (state, matchId, legs, now) => {
    needTime(now);
    const next = core.copy(state);
    const match = matchById(next, matchId);
    need(match.status === 'running', 'Only a running match can be finished');
    needResult(legs, match);
    match.legs = legs.slice();
    endMatch(next, match, now);
    return core.settle(next);
  };

  /* A result that was thrown without the app (another board, on paper). The match counts as played, so nothing
     that depends on it is recalculated; it has no time of play (both times are 0) and takes no board. */
  T.enterResult = (state, matchId, legs) => {
    const next = core.copy(state);
    const match = matchById(next, matchId);
    need(core.isPlayable(next, match), 'A result by hand is only for a match that has not been started');
    const busy = core.busy(next);
    need(!match.players.some((id) => busy.has(id)), 'A player of this match is busy on another board');
    needResult(legs, match);
    Object.assign(match, { status: 'done', legs: legs.slice(), board: 1, startedAt: 0, endedAt: 0,
      startSeq: takeSeq(next), endSeq: takeSeq(next) });
    return core.settle(next);
  };

  T.isByHand = (match) => match.status === 'done' && match.startedAt === 0 && match.endedAt === 0;

  // Has anything that follows from this result already been started?
  function dependentStarted(state, match) {
    if (match.stage === 'knockout') return core.startedBelow(core.knockoutOf(state), match);
    if (core.koBegun(state)) return true;
    return state.matches.some((m) => m.stage === 'decider' && m.startSeq !== null
      && (match.stage === 'league' || (m.round > match.round && m.tied.every((id) => match.tied.includes(id)))));
  }

  T.correct = (state, matchId, legs) => {
    const next = core.copy(state);
    const match = matchById(next, matchId);
    need(match.status === 'done' && !match.walkover && !match.void, 'Only the result of a played match can be corrected');
    need(!dependentStarted(next, match), 'Too late to correct: a match that depends on this result has started');
    needResult(legs, match);
    match.legs = legs.slice();
    return core.settle(next);
  };

  T.setBoards = (state, boards) => {
    needBoards(boards);
    return Object.assign(core.copy(state), { boards });
  };

  // Places of a finished league; players who still have to play a deciding leg are not placed yet
  function leaguePlaces(state) {
    const open = core.tiesToPlay(state).flat();
    const rows = T.table(state).filter((r) => !r.left && !open.includes(r.id));
    return [1, 2, 3].map((place) => rows.filter((r) => r.place === place).map((r) => r.id));
  }

  // Places 1 to 3 as soon as they are settled: [{ place, players: [id, …] }]
  T.standings = (state) => {
    // A league-knockout with a single player left has no bracket: the league is the result
    const leagueDecides = state.format === 'league'
      || (state.format === 'league-knockout' && state.players.filter((p) => p.left === null).length < 2);
    let places = core.knockoutPlaces(state);
    if (leagueDecides && !core.knockoutOf(state).length && core.leagueComplete(state)) places = leaguePlaces(state);
    return places.map((players, i) => ({ place: i + 1, players })).filter((entry) => entry.players.length);
  };
})();
