// SPDX-License-Identifier: AGPL-3.0-or-later
/* Tournament kernel: the knockout bracket. Who stands in a later round follows from the matches that
   feed it; byes and players who left decide a match without a throw (walkover). Matches that have been
   started, and everything below a started match, are never recalculated. */
(() => {
  'use strict';
  const T = window.Tournament = window.Tournament || {};
  const core = T.core = T.core || {};

  core.knockoutOf = (state) => state.matches.filter((m) => m.stage === 'knockout');
  const at = (matches, round, slot, third) => matches.find((m) => m.round === round && m.slot === slot && m.third === third);

  // The two matches that fill a match, and whether their winner or their loser moves there
  function feeders(matches, match) {
    if (match.round === 1) return [];
    const slots = match.third ? [1, 2] : [2 * match.slot - 1, 2 * match.slot];
    const takes = match.third ? 'loser' : 'winner';
    return slots.map((slot) => ({ source: at(matches, match.round - 1, slot, false), takes }));
  }

  // Every match that depends on this one
  function downstream(matches, match) {
    if (match.third) return [];
    const next = [at(matches, match.round + 1, Math.ceil(match.slot / 2), false), at(matches, match.round + 1, 2, true)]
      .filter(Boolean);
    return next.concat(...next.map((m) => downstream(matches, m)));
  }
  core.startedBelow = (matches, match) => downstream(matches, match).some((m) => m.startSeq !== null);
  core.feeders = feeders;

  /* Winner and loser of a finished match; null stands for nobody. Without legs nobody lost: whoever stands
     in the match alone goes on, also when leaving afterwards (and then loses the next match by walkover). */
  function outcome(match) {
    if (match.legs) {
      const side = match.legs[0] > match.legs[1] ? 0 : 1;
      return { winner: match.players[side], loser: match.players[1 - side] };
    }
    const alone = match.players.filter((id) => id !== null);
    return { winner: alone.length === 1 ? alone[0] : null, loser: null };
  }

  function decideWalkover(state, match, waiting) {
    const present = match.players.filter((id) => id !== null && !core.hasLeft(state, id));
    const decided = !waiting && present.length < 2;
    const beaten = decided && present.length === 1 && !match.players.includes(null);
    match.status = decided ? 'done' : 'open';
    match.walkover = decided;
    match.legs = beaten ? match.players.map((id) => (id === present[0] ? match.legsToWin : 0)) : null;
  }

  /* A walkover against somebody who left is a result like a thrown one: it stands, even when the winner
     leaves later. It only goes when a correction puts other players into the match. */
  function isSettled(state, match, players) {
    if (!match.walkover || !match.legs) return false;
    const loser = match.players[match.legs[0] === match.legsToWin ? 1 : 0];
    return core.hasLeft(state, loser) && players.every((id, i) => id === match.players[i]);
  }

  // Fills the given bracket in place (round by round); called on fresh copies only
  core.fillBracket = (state, matches) => {
    for (const match of matches) {
      if (match.startSeq !== null || core.startedBelow(matches, match)) continue;
      const sources = feeders(matches, match);
      const waiting = sources.some((f) => f.source.status !== 'done');
      const players = sources.length
        ? sources.map((f) => (f.source.status === 'done' ? outcome(f.source)[f.takes] : null)) : match.players;
      if (isSettled(state, match, players)) continue;
      match.players = players;
      decideWalkover(state, match, waiting);
    }
  };

  /* The bracket of the state, or, while the league still runs, its shape with seed numbers instead of
     players (ids s1, s2, …). */
  core.bracketOrPreview = (state) => {
    const real = core.knockoutOf(state);
    if (real.length || state.format !== 'league-knockout') return { matches: real, preview: false };
    const entrants = Math.min(state.cut, state.players.filter((p) => p.left === null).length);
    const seeds = Array.from({ length: entrants }, (_, i) => 's' + (i + 1));
    const matches = core.bracketMatches(seeds, state.legsToWin, state.thirdPlace, state.finalLegs);
    core.fillBracket(state, matches);
    return { matches, preview: true };
  };

  function sideView(matches, match, index, preview) {
    const id = match.players[index];
    if (id !== null) return preview ? { seed: Number(id.slice(1)) } : { player: id };
    const feeder = feeders(matches, match)[index];
    if (!feeder || feeder.source.status === 'done') return { bye: true };
    return feeder.takes === 'loser' ? { loserOf: feeder.source.id } : { winnerOf: feeder.source.id };
  }

  core.sideView = sideView;

  function matchView(matches, match, preview) {
    const sides = [0, 1].map((i) => sideView(matches, match, i, preview));
    const winner = match.status === 'done' && !preview ? outcome(match).winner : null;
    return {
      matchId: match.id, third: match.third, status: match.status, walkover: match.walkover,
      legs: match.legs && match.legs.slice(), winner, sides,
    };
  }

  /* { rounds: [[match, …], …], third: match or null }. A side is { player }, { seed }, { bye },
     { winnerOf: matchId } or { loserOf: matchId }. */
  T.bracket = (state) => {
    const { matches, preview } = core.bracketOrPreview(state);
    const rounds = [];
    let third = null;
    for (const match of matches) {
      const view = matchView(matches, match, preview);
      if (match.third) third = view;
      else (rounds[match.round - 1] = rounds[match.round - 1] || []).push(view);
    }
    return { rounds, third };
  };

  // Places 1 to 3 as far as the bracket has settled them
  core.knockoutPlaces = (state) => {
    const matches = core.knockoutOf(state);
    const places = [[], [], []];
    if (!matches.length) return places;
    const last = Math.max(...matches.map((m) => m.round));
    const final = at(matches, last, 1, false);
    if (final.status === 'done') {
      const { winner, loser } = outcome(final);
      places[0] = [winner].filter(Boolean);
      places[1] = [loser].filter(Boolean);
    }
    const third = matches.find((m) => m.third);
    const semis = matches.filter((m) => m.round === last - 1);
    if (third) {
      if (third.status === 'done') places[2] = [outcome(third).winner].filter(Boolean);
    } else if (semis.every((m) => m.status === 'done')) {
      places[2] = semis.map((m) => outcome(m).loser).filter(Boolean);
    }
    return places;
  };
})();
