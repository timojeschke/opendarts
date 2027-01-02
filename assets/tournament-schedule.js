// SPDX-License-Identifier: AGPL-3.0-or-later
/* Tournament kernel: who plays next, who keeps score and how long it still takes. A board is never
   given to somebody who plays or writes elsewhere. Matches are preferred whose players did not just
   play, then those whose players have rested longest. */
(() => {
  'use strict';
  const T = window.Tournament = window.Tournament || {};
  const core = T.core = T.core || {};

  const MINUTE_MS = 60000;

  // When each player last finished a match, and when the latest match was started (sequence numbers)
  function history(state) {
    const lastEnd = new Map();
    let lastStart = 0;
    for (const m of state.matches) {
      if (m.startSeq === null) continue;
      lastStart = Math.max(lastStart, m.startSeq);
      for (const id of m.players) lastEnd.set(id, Math.max(lastEnd.get(id) || 0, m.endSeq || 0));
    }
    return { lastEnd, lastStart };
  }

  // Smaller is better: players who have not sat out a match, then the longest rest
  function urgency(match, { lastEnd, lastStart }) {
    const ends = match.players.map((id) => lastEnd.get(id) || 0);
    return [ends.filter((end) => end > lastStart).length, Math.min(...ends), Math.max(...ends)];
  }
  function compare(a, b) {
    const i = a.findIndex((value, at) => value !== b[at]);
    return i < 0 ? 0 : a[i] - b[i];
  }
  const mostUrgent = (matches, past) => matches.reduce((best, m) => (compare(urgency(m, past), urgency(best, past)) < 0 ? m : best));

  // ---------- How many matches fit side by side (Edmonds' blossom algorithm, players are the nodes) ----------

  // The node where the tree paths of a and b meet
  function commonBase({ base, parent, mate }, a, b) {
    const path = new Set();
    for (let v = a; ;) {
      path.add(base[v]);
      if (mate[base[v]] < 0) break;
      v = parent[mate[base[v]]];
    }
    let v = base[b];
    while (!path.has(v)) v = base[parent[mate[v]]];
    return v;
  }

  function markPath({ base, parent, mate }, blossom, from, child) {
    for (let v = from, back = child; base[v] !== blossom.base; v = parent[mate[v]]) {
      blossom.members.add(base[v]).add(base[mate[v]]);
      parent[v] = back;
      back = mate[v];
    }
  }

  function visit(tree, node) {
    if (tree.seen.has(node)) return;
    tree.seen.add(node);
    tree.queue.push(node);
  }

  // An odd cycle is treated as one node
  function shrink(tree, v, to) {
    const blossom = { base: commonBase(tree, v, to), members: new Set() };
    markPath(tree, blossom, v, to);
    markPath(tree, blossom, to, v);
    tree.base.forEach((old, node) => {
      if (!blossom.members.has(old)) return;
      tree.base[node] = blossom.base;
      visit(tree, node);
    });
  }

  function flip({ parent, mate }, end) {
    for (let v = end; v >= 0;) {
      const from = parent[v], next = mate[from];
      mate[v] = from;
      mate[from] = v;
      v = next;
    }
  }

  // Looks for a path that pairs one more couple, starting at the unpaired root
  function augment(links, mate, root) {
    const tree = { mate, base: links.map((_, v) => v), parent: links.map(() => -1), queue: [root], seen: new Set([root]) };
    for (const v of tree.queue) {
      for (const to of links[v]) {
        if (tree.base[v] === tree.base[to] || mate[v] === to) continue;
        if (to === root || (mate[to] >= 0 && tree.parent[mate[to]] >= 0)) shrink(tree, v, to);
        else if (tree.parent[to] < 0) {
          tree.parent[to] = v;
          if (mate[to] < 0) { flip(tree, to); return true }
          visit(tree, mate[to]);
        }
      }
    }
    return false;
  }

  // Size of a largest set of matches in which nobody appears twice
  function mostAtOnce(matches) {
    const nodes = new Map(), links = [];
    const node = (id) => {
      if (!nodes.has(id)) nodes.set(id, links.push([]) - 1);
      return nodes.get(id);
    };
    for (const m of matches) {
      const [a, b] = m.players.map(node);
      links[a].push(b);
      links[b].push(a);
    }
    const mate = links.map(() => -1);
    return links.reduce((size, _, v) => size + (mate[v] < 0 && augment(links, mate, v) ? 1 : 0), 0);
  }

  // As many boards as possible are filled; among those choices the most urgent matches go first
  function pickMatches(state, boards) {
    const past = history(state), taken = core.busy(state), picked = [];
    const free = (m) => !m.players.some((id) => taken.has(id));
    const open = state.matches.filter((m) => core.isPlayable(state, m) && free(m))
      .sort((a, b) => compare(urgency(a, past), urgency(b, past)));
    const wanted = Math.min(boards.length, mostAtOnce(open));
    for (const match of open) {
      if (picked.length === wanted) break;
      if (!free(match)) continue;
      const beside = open.filter((m) => free(m) && !m.players.some((id) => match.players.includes(id)));
      if (mostAtOnce(beside) < wanted - picked.length - 1) continue;
      match.players.forEach((id) => taken.add(id));
      picked.push({ board: boards[picked.length], match });
    }
    return { picked, taken };
  }

  // Per scorer: [number of turns, when the last one ended]
  function writerTurns(state) {
    const turns = new Map();
    for (const m of state.matches) {
      if (m.writer === null) continue;
      const [count, last] = turns.get(m.writer) || [0, 0];
      turns.set(m.writer, [count + 1, Math.max(last, m.endSeq || 0)]);
    }
    return turns;
  }

  // Fewest turns as writer first, then the longest time without one, then the start order
  function pickWriter(state, taken) {
    const turns = writerTurns(state), key = (p) => turns.get(p.id) || [0, 0];
    const free = state.players.filter((p) => p.left === null && !taken.has(p.id));
    return free.length ? free.reduce((best, p) => (compare(key(p), key(best)) < 0 ? p : best)).id : null;
  }

  function freeBoards(state) {
    const used = new Set(state.matches.filter((m) => m.status === 'running').map((m) => m.board));
    return Array.from({ length: state.boards }, (_, i) => i + 1).filter((board) => !used.has(board));
  }

  // One proposal per free board: [{ board, matchId, players, writer }]; writer is null if nobody is free
  T.nextMatches = (state) => {
    const { picked, taken } = pickMatches(state, freeBoards(state));
    return picked.map(({ board, match }) => {
      const writer = pickWriter(state, taken);
      if (writer !== null) taken.add(writer);
      return { board, matchId: match.id, players: match.players.slice(), writer };
    });
  };

  // ---------- "You are up next" ----------

  // The playable matches in the order they are expected to start
  function queue(state) {
    const past = history(state);
    let clock = state.seq;
    const play = (match) => {
      past.lastStart = ++clock;
      match.players.forEach((id) => past.lastEnd.set(id, clock + 1));
      clock++;
    };
    for (const m of state.matches.filter((x) => x.status === 'running')) m.players.forEach((id) => past.lastEnd.set(id, ++clock));
    const order = pickMatches(state, freeBoards(state)).picked.map((p) => p.match);
    order.forEach(play);
    let rest = state.matches.filter((m) => core.isPlayable(state, m) && !order.includes(m));
    while (rest.length) {
      const match = mostUrgent(rest, past);
      order.push(match);
      play(match);
      rest = rest.filter((m) => m !== match);
    }
    return order;
  }

  /* The next match of a player: { matchId, opponent, ahead, board }. ahead counts the matches that
     start before it, board is set when it is proposed for a free board. While the bracket has not decided
     the opponent, opponent and ahead are null and waitingFor says whom it waits for: { winnerOf: matchId }
     or { loserOf: matchId }. null: no further match is known. */
  T.upNext = (state, playerId) => {
    const player = core.playerById(state, playerId);
    if (!player || player.left !== null) return null;
    const order = queue(state);
    const ahead = order.findIndex((m) => m.players.includes(playerId));
    if (ahead >= 0) {
      const match = order[ahead];
      const proposal = T.nextMatches(state).find((p) => p.matchId === match.id);
      const opponent = match.players.find((id) => id !== playerId);
      return { matchId: match.id, opponent, ahead, board: proposal ? proposal.board : null };
    }
    const matches = core.knockoutOf(state);
    const waiting = matches.find((m) => m.status === 'open' && m.players.includes(playerId));
    if (!waiting) return null;
    const waitingFor = core.sideView(matches, waiting, waiting.players.indexOf(null), false);
    return { matchId: waiting.id, opponent: null, ahead: null, board: null, waitingFor };
  };

  // ---------- Time estimate ----------

  // Can this side of a match still be taken by somebody who is there?
  function canFill(state, matches, match, side) {
    const id = match.players[side];
    if (id !== null) return !core.hasLeft(state, id);
    const feeder = core.feeders(matches, match)[side];
    if (!feeder || feeder.source.status === 'done') return false;
    // There is only a loser if the match is thrown; a winner also comes out of a walkover
    if (feeder.takes === 'loser') return needsThrowing(state, matches, feeder.source);
    return [0, 1].some((i) => canFill(state, matches, feeder.source, i));
  }
  const needsThrowing = (state, matches, m) => m.status !== 'done' && [0, 1].every((side) => canFill(state, matches, m, side));

  // Expected legs of a match: the middle between a whitewash and the longest possible match
  const expectedLegs = (match) => (3 * match.legsToWin - 1) / 2;

  /* Mean time of a leg in the matches that were really played to a result; before the first one the assumed
     leg time, which is meant for 501 and shrinks with the score to throw. */
  function legDuration(state) {
    const played = state.matches.filter((m) => m.stage !== 'decider' && m.legs && !m.walkover && m.endedAt > m.startedAt);
    if (!played.length) return state.minutesPerLeg * MINUTE_MS * core.startOf(state) / core.STARTS[0];
    return played.reduce((sum, m) => sum + m.endedAt - m.startedAt, 0)
      / played.reduce((sum, m) => sum + expectedLegs(m), 0);
  }

  // Time for one stage: remaining times spread over the boards, running matches first
  function spread(state, matches, remaining) {
    const loads = matches.filter((m) => m.status === 'running').map(remaining);
    while (loads.length < state.boards) loads.push(0);
    for (const m of matches.filter((x) => x.status !== 'running')) {
      const least = loads.indexOf(Math.min(...loads));
      loads[least] += remaining(m);
    }
    return Math.max(...loads);
  }

  // Nobody can play on two boards at once
  function busiestPlayer(state, matches, remaining) {
    return Math.max(0, ...state.players.map((p) => matches.filter((m) => m.players.includes(p.id))
      .reduce((sum, m) => sum + remaining(m), 0)));
  }

  // Bracket rounds follow one another: the longest chain of matches that feed each other
  function longestChain(matches, remaining) {
    const chain = (m) => remaining(m) + Math.max(0, ...core.feeders(matches, m).map((f) => chain(f.source)));
    return Math.max(0, ...matches.map(chain));
  }

  /* How many matches are thrown from here on: the league and the bracket, while the league runs its preview.
     Walkovers do not count, deciding legs are only known once the league is over. */
  T.gameCount = (state) => {
    const bracket = core.bracketOrPreview(state).matches;
    return state.matches.filter((m) => m.stage !== 'knockout').concat(bracket)
      .filter((m) => needsThrowing(state, bracket, m)).length;
  };

  /* Remaining time in milliseconds: the league (with deciding legs) and then the bracket. A deciding leg
     takes the share of one leg of a match; matches that will never be thrown take no time. */
  T.estimate = (state, now) => {
    if (!Number.isFinite(now) || now < 0) throw new Error('The time (now) must be a number of milliseconds');
    const perLeg = legDuration(state);
    const bracket = core.bracketOrPreview(state).matches;
    const thrown = (m) => needsThrowing(state, bracket, m);
    const remaining = (m) => {
      if (!thrown(m)) return 0;
      const whole = perLeg * expectedLegs(m);
      return m.status === 'running' ? Math.max(0, whole - Math.max(0, now - m.startedAt)) : whole;
    };
    const league = state.matches.filter((m) => m.stage !== 'knockout' && thrown(m));
    const open = bracket.filter(thrown);
    const leagueTime = Math.max(spread(state, league, remaining), busiestPlayer(state, league, remaining));
    const bracketTime = Math.max(spread(state, open, remaining), longestChain(bracket, remaining));
    return Math.round(leagueTime + bracketTime);
  };
})();
