// SPDX-License-Identifier: AGPL-3.0-or-later
/* Tournament kernel: the league table. Order: points (one per win), then head-to-head among the level
   players (only if all of them have played each other), then leg difference over all matches, then
   deciding legs. Whenever a step splits a group only partly, each remaining group starts again at
   head-to-head. Deciding legs never change points or leg difference. */
(() => {
  'use strict';
  const T = window.Tournament = window.Tournament || {};
  const core = T.core = T.core || {};

  const countingMatches = (state) => state.matches.filter((m) => m.stage === 'league' && !m.void);
  core.leagueComplete = (state) => countingMatches(state).every((m) => m.status === 'done');
  // Players who are ranked: whoever left during the league stands below them
  const rankedIds = (state) => state.players.filter((p) => p.left !== 'league').map((p) => p.id);

  const winnerOf = (m) => m.players[m.legs[0] > m.legs[1] ? 0 : 1];
  const winsIn = (matches) => (id) => matches.filter((m) => m.status === 'done' && winnerOf(m) === id).length;
  const among = (ids) => (m) => m.players.every((id) => ids.includes(id));

  function legCount(matches, id) {
    let won = 0, lost = 0;
    for (const m of matches) {
      const side = m.players.indexOf(id);
      if (side < 0 || m.status !== 'done') continue;
      won += m.legs[side];
      lost += m.legs[1 - side];
    }
    return { won, lost };
  }

  // Groups of equal score, best first; the start order is kept inside a group
  function splitBy(ids, score) {
    const scored = ids.map((id) => ({ id, points: score(id) })).sort((a, b) => b.points - a.points);
    const groups = [];
    scored.forEach((entry, i) => {
      if (i && entry.points === scored[i - 1].points) groups[groups.length - 1].push(entry.id);
      else groups.push([entry.id]);
    });
    return groups;
  }

  function headToHead(league, ids) {
    const mutual = league.filter(among(ids)).filter((m) => m.status === 'done');
    return mutual.length === ids.length * (ids.length - 1) / 2 ? splitBy(ids, winsIn(mutual)) : [ids];
  }

  // The members of a decider round that are still ranked
  core.rankedGroup = (state, match) => match.tied.filter((id) => rankedIds(state).includes(id));
  core.sameMembers = (a, b) => a.length === b.length && a.every((id) => b.includes(id));

  /* The first decider round of exactly this group that separates anybody. A round counts only when every
     pair has played it: a leaver can make a round unnecessary halfway, and its single legs stay. */
  function deciders(state, ids) {
    const rounds = state.matches.filter((m) => m.stage === 'decider' && core.sameMembers(core.rankedGroup(state, m), ids));
    for (const round of new Set(rounds.map((m) => m.round))) {
      const played = rounds.filter((m) => m.round === round).filter(among(ids));
      if (played.length < ids.length * (ids.length - 1) / 2 || played.some((m) => m.status !== 'done')) continue;
      const groups = splitBy(ids, winsIn(played));
      if (groups.length > 1) return groups;
    }
    return [ids];
  }

  function rankGroup(state, league, ids, decidedBy) {
    if (ids.length === 1) return [{ ids, decidedBy }];
    const steps = [
      ['head-to-head', () => headToHead(league, ids)],
      ['leg-difference', () => splitBy(ids, (id) => { const legs = legCount(league, id); return legs.won - legs.lost })],
      ['decider', () => deciders(state, ids)],
    ];
    for (const [name, split] of steps) {
      const groups = split();
      if (groups.length > 1) return groups.flatMap((group) => rankGroup(state, league, group, name));
    }
    return [{ ids, decidedBy: 'shared' }];
  }

  function rankLeague(state) {
    const league = countingMatches(state);
    return splitBy(rankedIds(state), winsIn(league)).flatMap((group) => rankGroup(state, league, group, 'points'));
  }

  // Level groups whose order matters: they reach for place 1 or straddle the knockout cut
  core.tiesToPlay = (state) => {
    const cut = state.format === 'league-knockout' ? state.cut : 0;
    let above = 0;
    const ties = [];
    for (const { ids } of rankLeague(state)) {
      if (ids.length > 1 && (above === 0 || (above < cut && above + ids.length > cut))) ties.push(ids);
      above += ids.length;
    }
    return ties;
  };

  // Ranked ids, best first; level players in start order
  core.rankedOrder = (state) => rankLeague(state).flatMap((group) => group.ids);

  function row(state, id, place, decidedBy) {
    const league = countingMatches(state), legs = legCount(league, id);
    const played = league.filter((m) => m.status === 'done' && m.players.includes(id)).length;
    const won = winsIn(league)(id);
    const player = core.playerById(state, id);
    return {
      id, name: player.name, place, decidedBy, left: player.left !== null, played, won, lost: played - won,
      points: won, legsFor: legs.won, legsAgainst: legs.lost, legDifference: legs.won - legs.lost,
    };
  }

  /* The table, best first. decidedBy: points, head-to-head, leg-difference, decider, shared (level,
     same place) or left (gone during the league, listed below everybody else). Empty without a league. */
  T.table = (state) => {
    if (state.format === 'knockout') return [];
    const rows = [];
    for (const { ids, decidedBy } of rankLeague(state)) {
      const place = rows.length + 1;
      rows.push(...ids.map((id) => row(state, id, place, decidedBy)));
    }
    for (const player of state.players.filter((p) => p.left === 'league')) {
      rows.push(row(state, player.id, rows.length + 1, 'left'));
    }
    return rows;
  };
})();
