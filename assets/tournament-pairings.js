// SPDX-License-Identifier: AGPL-3.0-or-later
/* Tournament kernel: shared limits, match records and the pairing rules (round robin, knockout bracket).
   All tournament files are pure: no DOM, storage, network, clock or randomness. Time and player order are
   arguments, the state is plain JSON and no function changes the state it is given.
   The public functions live on the global Tournament; Tournament.core holds what the files share. */
(() => {
  'use strict';
  const T = window.Tournament = window.Tournament || {};
  const core = T.core = T.core || {};

  core.VERSION = 1;
  core.FORMATS = ['league', 'knockout', 'league-knockout'];
  core.CUTS = [2, 4, 8];
  // The X01 rules a tournament can be played with; the first of each is the default
  core.STARTS = [501, 301];
  core.OUTS = ['double', 'single'];
  // A state names its rules only where they differ from the default
  core.startOf = (state) => state.start || core.STARTS[0];
  core.outOf = (state) => state.out || core.OUTS[0];
  core.LIMITS = { minPlayers: 2, maxPlayers: 32, maxLegs: 11, maxBoards: 16, maxName: 40, maxMinutesPerLeg: 60,
    maxTime: 8.64e15, maxSeq: 1e9 };
  // Control characters, line breaks and characters that turn the writing direction around
  const UNPRINTABLE = /[\p{Cc}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;

  function copyMatch(match) {
    const copy = { ...match, players: match.players.slice(), legs: match.legs && match.legs.slice() };
    if (match.tied) copy.tied = match.tied.slice();
    return copy;
  }
  // A copy that shares nothing with the state it came from (much faster than a JSON round trip)
  core.copy = (state) => ({ ...state, players: state.players.map((p) => ({ ...p })), matches: state.matches.map(copyMatch) });
  core.playerById = (state, id) => state.players.find((p) => p.id === id);
  core.hasLeft = (state, id) => state.players.some((p) => p.left !== null && p.id === id);
  core.isName = (name) => typeof name === 'string' && name.trim() !== '' && !UNPRINTABLE.test(name)
    && Array.from(name).length <= core.LIMITS.maxName;
  core.isInt = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;
  core.koBegun = (state) => state.matches.some((m) => m.stage === 'knockout' && m.startSeq !== null);
  // Exactly one side reaches legsToWin, the other one stays below
  core.isResult = (legs, legsToWin) => Array.isArray(legs) && legs.length === 2
    && legs.every((n) => core.isInt(n, 0, legsToWin)) && (legs[0] === legsToWin) !== (legs[1] === legsToWin);

  core.newMatch = (id, stage, players, legsToWin) => ({
    id, stage, players, legsToWin, status: 'open', legs: null, walkover: false, void: false,
    board: null, writer: null, startedAt: null, endedAt: null, startSeq: null, endSeq: null,
  });

  // Circle method: the first player stays, the others rotate by one place per round
  core.roundRobin = (ids) => {
    const ring = ids.length % 2 ? ids.concat(null) : ids.slice();
    const pairs = [];
    for (let round = 1; round < ring.length; round++) {
      for (let i = 0; i < ring.length / 2; i++) {
        const a = ring[i], b = ring[ring.length - 1 - i];
        if (a !== null && b !== null) pairs.push([a, b]);
      }
      ring.splice(1, 0, ring.pop());
    }
    return pairs;
  };

  // Standard seeding positions: seeds 1 and 2 can only meet in the final
  function seedOrder(size) {
    let order = [1];
    while (order.length < size) {
      const sum = order.length * 2 + 1;
      order = order.flatMap((seed) => [seed, sum - seed]);
    }
    return order;
  }

  function knockoutMatch(position, players, legsToWin) {
    const id = position.third ? 'k3rd' : 'k' + position.round + '-' + position.slot;
    return Object.assign(core.newMatch(id, 'knockout', players, legsToWin), position);
  }

  /* All matches of a bracket for the seeded players (best first). The next power of two is filled with
     byes (null), which fall to the best seeds. Rounds and slots count from 1. The final may be longer
     than the other matches. */
  core.bracketMatches = (seeds, legsToWin, thirdPlace, finalLegs = legsToWin) => {
    if (seeds.length < 2) return [];
    let size = 2;
    while (size < seeds.length) size *= 2;
    const order = seedOrder(size);
    const seeded = (i) => (order[i] <= seeds.length ? seeds[order[i] - 1] : null);
    const matches = [];
    const rounds = Math.log2(size);
    const legsOf = (round) => (round === rounds ? finalLegs : legsToWin);
    for (let slot = 1; slot <= size / 2; slot++) {
      matches.push(knockoutMatch({ round: 1, slot, third: false }, [seeded(2 * slot - 2), seeded(2 * slot - 1)], legsOf(1)));
    }
    let round = 1;
    for (let count = size / 4; count >= 1; count /= 2) {
      round++;
      for (let slot = 1; slot <= count; slot++) {
        matches.push(knockoutMatch({ round, slot, third: false }, [null, null], legsOf(round)));
      }
    }
    if (thirdPlace && size >= 4) matches.push(knockoutMatch({ round, slot: 2, third: true }, [null, null], legsToWin));
    return matches;
  };
})();
