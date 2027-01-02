// SPDX-License-Identifier: AGPL-3.0-or-later
/* Tournament kernel: reading back a stored or received state. The input is untrusted: restore returns
   null for anything that is not a state this kernel could have produced, and never throws. */
(() => {
  'use strict';
  const T = window.Tournament = window.Tournament || {};
  const core = T.core = T.core || {};

  const MAX_JSON_CHARS = 2000000;
  const STATE_KEYS = ['v', 'format', 'legsToWin', 'cut', 'thirdPlace', 'boards', 'minutesPerLeg', 'seq', 'players', 'matches'];
  // Present only where a tournament differs from the default, and then with no other value
  const OPTIONAL_KEYS = ['start', 'out', 'finalLegs'];
  const PLAYER_KEYS = ['id', 'name', 'left'];
  const MATCH_KEYS = ['id', 'stage', 'players', 'legsToWin', 'status', 'legs', 'walkover', 'void', 'board', 'writer',
    'startedAt', 'endedAt', 'startSeq', 'endSeq'];
  const STAGE_FIELDS = { league: [], decider: ['round', 'tied'], knockout: ['round', 'slot', 'third'] };

  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  // Exactly these own keys: anything extra, "__proto__" included, is rejected
  const hasKeys = (value, keys) => isObject(value) && core.sameMembers(Object.keys(value), keys);
  const isTime = (value) => value === null || (Number.isFinite(value) && value >= 0 && value <= core.LIMITS.maxTime);
  const isSeq = (value, state) => value === null || core.isInt(value, 1, state.seq);

  function validChoices(state) {
    const has = (key) => Object.hasOwn(state, key);
    const finalFits = () => state.format !== 'league' && core.isInt(state.finalLegs, 1, core.LIMITS.maxLegs)
      && state.finalLegs !== state.legsToWin;
    return (!has('start') || state.start === 301) && (!has('out') || state.out === 'single')
      && (!has('finalLegs') || finalFits());
  }

  function validKeys(state) {
    if (!isObject(state)) return false;
    const chosen = OPTIONAL_KEYS.filter((key) => Object.hasOwn(state, key));
    return hasKeys(state, STATE_KEYS.concat(chosen)) && validChoices(state);
  }

  function validHead(state) {
    const { maxLegs, maxBoards, maxMinutesPerLeg } = core.LIMITS;
    return validKeys(state) && state.v === core.VERSION && core.FORMATS.includes(state.format)
      && core.isInt(state.legsToWin, 1, maxLegs) && core.isInt(state.boards, 1, maxBoards)
      && (state.format === 'league-knockout' ? core.CUTS.includes(state.cut) : state.cut === 0)
      && Array.isArray(state.players) && state.cut <= state.players.length
      && typeof state.thirdPlace === 'boolean' && !(state.thirdPlace && state.format === 'league')
      && typeof state.minutesPerLeg === 'number' && state.minutesPerLeg > 0 && state.minutesPerLeg <= maxMinutesPerLeg
      && core.isInt(state.seq, 0, core.LIMITS.maxSeq);
  }

  function validPlayers({ players, format }) {
    if (!core.isInt(players.length, core.LIMITS.minPlayers, core.LIMITS.maxPlayers)) return false;
    const leftValues = { league: [null, 'league'], knockout: [null, 'knockout'], 'league-knockout': [null, 'league', 'knockout'] }[format];
    return players.every((p, i) => hasKeys(p, PLAYER_KEYS) && p.id === 'p' + (i + 1) && core.isName(p.name)
      && leftValues.includes(p.left)) && players.some((p) => p.left === null);
  }

  function validPeople(match, ids) {
    const { players, writer } = match;
    return Array.isArray(players) && players.length === 2 && players.every((id) => id === null || ids.has(id))
      && (players[0] === null || players[0] !== players[1])
      && (writer === null || (ids.has(writer) && !players.includes(writer)));
  }

  // What a match records must fit its status: only a started match has a board, times and a scorer
  function validProgress(match, state) {
    const { status, board, writer, startSeq, endSeq, startedAt, endedAt, players } = match;
    if (![board === null || core.isInt(board, 1, core.LIMITS.maxBoards), isTime(startedAt), isTime(endedAt),
      isSeq(startSeq, state), isSeq(endSeq, state), ['open', 'running', 'done'].includes(status)].every(Boolean)) return false;
    if (startSeq === null) return status !== 'running' && [board, writer, startedAt, endedAt, endSeq].every((v) => v === null);
    if (players.includes(null) || board === null || startedAt === null) return false;
    if (status === 'running') return endedAt === null && endSeq === null;
    return status === 'done' && endedAt !== null && endedAt >= startedAt && endSeq !== null && endSeq > startSeq;
  }

  // Without contest: somebody who left has no leg, or (bracket only) there was nobody to beat
  function validWalkover(match, state) {
    const { legs, players, stage } = match;
    const gone = (id) => core.hasLeft(state, id);
    if (legs !== null) return gone(players[legs.indexOf(0)]);
    return stage === 'knockout' && match.startSeq === null && (players.includes(null) || players.every(gone));
  }

  // Result and flags: only the kernel's own combinations are accepted
  function validResult(match, state) {
    const { status, stage, legs, walkover, players, writer } = match;
    const gone = (id) => core.hasLeft(state, id);
    if (status !== 'done') {
      if (legs !== null || walkover || match.void) return false;
      if (status === 'running') return !players.concat(writer).some(gone);
      return stage !== 'league' || !players.some(gone);
    }
    const leftLeague = (id) => state.players.some((p) => p.id === id && p.left === 'league');
    if (match.void && !(stage === 'league' && players.some(leftLeague))) return false;
    if (legs !== null && !core.isResult(legs, match.legsToWin)) return false;
    if (walkover) return validWalkover(match, state);
    return legs === null ? match.void : match.startSeq !== null;
  }

  // A deciding leg is named after its round and its place in the pairing of the level players
  function validDecider(match, state, ids) {
    const { id, tied, round, players, startSeq } = match;
    if (!Array.isArray(tied) || !tied.every((t) => ids.has(t)) || !unique(tied)) return false;
    const number = Number(id.split('-')[1]);
    const pair = core.roundRobin(tied)[number - 1];
    return id === 'd' + round + '-' + number && pair !== undefined && sameValue(pair, players)
      && core.isInt(round, 1, state.seq) && (startSeq === null || startSeq > round);
  }

  function validStage(match, state, ids) {
    if (match.stage === 'knockout') {
      return core.isInt(match.round, 1, 5) && core.isInt(match.slot, 1, 16) && typeof match.third === 'boolean';
    }
    if (match.players.includes(null)) return false;
    return match.stage === 'league' || validDecider(match, state, ids);
  }

  // What a bracket match needs is checked with the bracket
  const validLength = (match, state) => (match.stage === 'knockout' ? core.isInt(match.legsToWin, 1, core.LIMITS.maxLegs)
    : match.legsToWin === (match.stage === 'decider' ? 1 : state.legsToWin));

  function validMatch(match, state, ids) {
    if (!isObject(match) || !Object.keys(STAGE_FIELDS).includes(match.stage)) return false;
    if (!hasKeys(match, MATCH_KEYS.concat(STAGE_FIELDS[match.stage]))) return false;
    return typeof match.id === 'string' && typeof match.walkover === 'boolean' && typeof match.void === 'boolean'
      && validLength(match, state) && validPeople(match, ids) && validProgress(match, state)
      && validStage(match, state, ids) && validResult(match, state);
  }

  const unique = (values) => new Set(values).size === values.length;

  const pairKey = (players) => players.slice().sort().join(' ');

  const pairedOnce = (matches) => unique(matches.map((m) => pairKey(m.players)));
  // Nobody who is still there may miss a match against another one
  function complete(matches, members, state) {
    const pairs = new Set(matches.map((m) => pairKey(m.players)));
    return core.roundRobin(members.filter((id) => !core.hasLeft(state, id))).every((pair) => pairs.has(pairKey(pair)));
  }

  // A round with matches still to start is whole; one that was cut short holds only started matches
  function validRounds(state) {
    const deciding = state.matches.filter((m) => m.stage === 'decider');
    return [...new Set(deciding.map((m) => m.round))].every((number) => {
      const round = deciding.filter((m) => m.round === number);
      const members = [...new Set(round.flatMap((m) => m.tied))];
      return pairedOnce(round) && (round.every((m) => m.status !== 'open') || complete(round, members, state));
    });
  }

  function validPairings(state) {
    if (state.format === 'knockout') return state.matches.every((m) => m.stage === 'knockout');
    const league = state.matches.filter((m) => m.stage === 'league');
    // Deciding legs only exist once the league is through; league matches are numbered as they are added
    return league.every((m, i) => m.id === 'l' + (i + 1)) && pairedOnce(league)
      && complete(league, state.players.map((p) => p.id), state) && validRounds(state)
      && (core.leagueComplete(state) || state.matches.every((m) => m.stage !== 'decider'));
  }

  // No match id or sequence number twice, nobody on two boards
  function validTogether(state) {
    const running = state.matches.filter((m) => m.status === 'running');
    const rounds = new Set(state.matches.filter((m) => m.stage === 'decider').map((m) => m.round));
    const taken = state.matches.flatMap((m) => [m.startSeq, m.endSeq]).filter((seq) => seq !== null);
    return unique(taken.concat([...rounds])) && unique(state.matches.map((m) => m.id)) && unique(running.map((m) => m.board))
      && unique(running.flatMap((m) => [...m.players, m.writer]).filter(Boolean));
  }

  /* Who stands in a later round must come out of the match that feeds it. Unstarted matches are
     recalculated anyway; this covers the started ones. */
  function validAdvance(matches) {
    return matches.every((match) => core.feeders(matches, match).every(({ source, takes }, i) => {
      const id = match.players[i];
      if (id === null) return true;
      if (source.status !== 'done' || !source.players.includes(id)) return false;
      // Without legs there is a winner at most, never a loser
      if (!source.legs) return takes === 'winner';
      const won = source.legs[source.players.indexOf(id)] === source.legsToWin;
      return won === (takes === 'winner');
    }));
  }

  const roundOne = (matches) => matches.filter((m) => m.round === 1).flatMap((m) => m.players);
  const seededRoundOne = (seeds) => roundOne(core.bracketMatches(seeds, 1, false));
  const settledLeague = (state) => core.leagueComplete(state) && !core.tiesToPlay(state).length
    && state.matches.every((m) => m.stage !== 'decider' || m.status === 'done');

  /* Who was drawn into round 1. Pure knockout: everybody exactly once; the original field, more than half
     of the places, sits as seeded and late players took byes. After a league the table seeds the draw;
     until the first match starts it is rebuilt from the table anyway. */
  function validDraw(state, matches) {
    const drawn = roundOne(matches);
    if (state.format === 'knockout') {
      const placed = drawn.filter((id) => id !== null);
      const seats = seededRoundOne(Array.from({ length: drawn.length }, (_, i) => 'p' + (i + 1)));
      return unique(placed) && placed.length === state.players.length
        && seats.every((id, i) => Number(id.slice(1)) > drawn.length / 2 + 1 || drawn[i] === id);
    }
    if (!core.koBegun(state)) return true;
    return settledLeague(state) && sameValue(drawn, seededRoundOne(core.rankedOrder(state).slice(0, state.cut)));
  }

  // After a league nobody can have left the knockout stage before it started
  const validLeavers = (state) => state.format !== 'league-knockout' || core.koBegun(state)
    || state.players.every((p) => p.left !== 'knockout');

  // The bracket must have exactly the matches of a bracket of its size
  function validBracket(state) {
    const matches = core.knockoutOf(state);
    if (!matches.length) return state.format !== 'knockout';
    const size = 2 * matches.filter((m) => m.round === 1).length;
    const seeds = Array.from({ length: size }, (_, i) => 'p' + (i + 1));
    const shape = (m) => [m.id, m.round, m.slot, m.third, m.legsToWin].join(' ');
    const expected = core.bracketMatches(seeds, state.legsToWin, state.thirdPlace, state.finalLegs).map(shape);
    return state.format !== 'league' && [2, 4, 8, 16, 32].includes(size)
      && core.sameMembers(matches.map(shape), expected) && validDraw(state, matches) && validAdvance(matches);
  }

  function sameValue(a, b) {
    if (a === b) return true;
    if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => Object.hasOwn(b, k) && sameValue(a[k], b[k]));
  }

  // Derived matches (deciding legs, bracket) must be what the results say
  function matchesResults(state) {
    // The kernel refuses to derive anything from a state that is used up: then it is not one of its states
    try { return sameValue(core.settle(core.copy(state)), state) } catch (e) { return false }
  }

  function validState(state) {
    if (!validHead(state) || !validPlayers(state)) return false;
    const ids = new Set(state.players.map((p) => p.id));
    const { matches } = state;
    return Array.isArray(matches) && matches.every((m) => validMatch(m, state, ids))
      && validTogether(state) && validPairings(state) && validLeavers(state) && validBracket(state)
      && matchesResults(state);
  }

  T.restore = (json) => {
    if (typeof json !== 'string' || json.length > MAX_JSON_CHARS) return null;
    let state = null;
    // Whatever the parser objects to, the contract is the same: not a state
    try { state = JSON.parse(json) } catch (e) { return null }
    return validState(state) ? state : null;
  };
})();
