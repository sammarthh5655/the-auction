/**
 * Minute-by-minute football simulator. Possession comes from the midfields, chances from attack against
 * the other side's defence, and every shot is taken by a real player - weighted by their goals per 90 -
 * with an xG that depends on the kind of chance, the shooter's finishing and the goalkeeper. Fouls and
 * cards follow each player's real card rate. Knockouts go to extra time and a kick-by-kick shootout.
 *
 * Output: a full match record - timeline of events with commentary, shot map positions and match stats.
 */

import { matchup, styleOf } from './tactics.js';
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const pickW = (rng, items, w) => {
  const ws = items.map(w), tot = ws.reduce((a, b) => a + b, 0);
  let r = rng() * tot;
  for (let i = 0; i < items.length; i++) { r -= ws[i]; if (r <= 0) return items[i]; }
  return items[items.length - 1];
};
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
const catS = (side, k) => side.ev.cats.find(c => c.key === k)?.score ?? 50;
const g90 = p => p.rating?.detail?.g90 ?? p.stats?.career?.g90 ?? p.stats?.alltime?.gpg ?? 0;
// assists were not recorded for the pre-2012 legends: they get a typical rate for their position
const a90 = p => p.rating?.detail?.a90 ?? (p.legend ? ({ FWD: 0.15, MID: 0.16, DEF: 0.06, GK: 0 })[p.role] ?? 0 : 0);
const yellowRate = p => { const c = p.stats?.career; return c?.apps ? clamp((c.yellow || 0) / c.apps, 0.02, 0.4) : 0.12; };
const fill = (s, v) => s.replace(/\{(\w)\}/g, (_, k) => v[k] ?? '');

const TXT = {
  big: ['{s} is clean through... ', '{s} gets in behind... ', 'Glorious chance for {s}! ', '{a} squares it for {s}... '],
  box: ['{s} turns in the box and shoots... ', '{a} cuts it back to {s}... ', '{s} lets fly from the edge of the box... ', '{s} with a first-time effort... '],
  long: ['{s} tries a shot from distance... ', '{s} unleashes one from 25 yards... ', 'Space for {s} to shoot from range... '],
  header: ['{a} whips in a cross, {s} rises... ', 'Corner from {a}, {s} gets up highest... ', '{s} attacks the cross... '],
  goal: {
    big: ['and slots it past {k}!', 'and rounds {k} - tap-in!', 'and chips {k} - delicious!', 'and buries it in the bottom corner!'],
    box: ['and fires it into the bottom corner!', 'and smashes it into the roof of the net!', 'and it nestles in the far corner!', 'deflection... and it is in!'],
    long: ['and it curls into the top corner! What a strike!', 'and it flies past {k}! A screamer!', 'and it dips under the bar!'],
    header: ['and powers the header home!', 'and glances it into the corner!', 'and heads it past {k}!'],
  },
  save: ['but {k} makes a superb save!', 'but {k} gets down well to save.', 'straight at {k}.', 'but {k} tips it over the bar!', 'and {k} pushes it round the post!'],
  miss: ['but drags it wide.', 'but blazes it over the bar!', 'just past the post!', 'but skies it into the stands.', 'but scuffs it, easy for {k}.'],
  post: ['and it smashes against the post!', 'OFF THE BAR! So close!', 'and it rattles the woodwork!'],
  block: ['but {d} throws everything in the way.', 'blocked by {d}!', 'but {d} gets a vital touch.'],
  foul: ['late challenge on {v}', 'cynical trip on {v}', 'pulls back {v}', 'a crunching tackle on {v}', 'high boot on {v}'],
};

function teamModel(side) {
  const xi = side.xi;
  const gk = xi.find(p => p.role === 'GK');
  return {
    side, xi, gk,
    outfield: xi.filter(p => p !== gk),
    att: catS(side, 'attack'), mid: catS(side, 'midfield'), def: catS(side, 'defence'),
    keeper: gk ? catS(side, 'keeper') : 12, star: catS(side, 'star'), balance: catS(side, 'balance'),
    red: 0, sentOff: new Set(), yellows: {},
    style: styleOf(side.tactics?.style), formation: side.ev.formation || null,
  };
}

const shooterW = p => (p.role === 'FWD' ? 4 : p.role === 'MID' ? 1.8 : p.role === 'DEF' ? 0.45 : 0.01) * (g90(p) + 0.06) ** 0.8 * (0.4 + (p.rating?.attacking ?? 40) / 100);
const creatorW = p => (p.role === 'MID' ? 2.2 : p.role === 'FWD' ? 1.6 : p.role === 'DEF' ? 0.8 : 0.05) * (a90(p) + 0.05) * (0.4 + (p.rating?.creativity ?? 40) / 100);
const headerW = p => shooterW(p) * Math.max(0.3, ((p.heightCm || 180) - 168) / 14) + (p.role === 'DEF' ? 0.12 : 0);

export function simulateFootball(A, B, rng, { knockout } = {}) {
  const T = [teamModel(A), teamModel(B)];
  const goals = [0, 0];
  const stats = [0, 1].map(() => ({ shots: 0, onTarget: 0, xg: 0, corners: 0, fouls: 0, yellow: 0, red: 0, saves: 0, poss: 0, ticks: 0, offsides: 0 }));
  const events = [];
  const scorers = [{}, {}], assisters = [{}, {}], playerPts = {};
  const pts = (p, v) => { if (p) playerPts[p.id] = (playerPts[p.id] || 0) + v; };
  let momentum = 0; // + favours A

  // every event carries a snapshot of the live stats, so a viewer can show them at any point
  const snap = () => stats.map(x => ({ shots: x.shots, onTarget: x.onTarget, xg: +x.xg.toFixed(2), corners: x.corners, fouls: x.fouls, yellow: x.yellow, red: x.red, saves: x.saves, poss: x.ticks ? Math.round((x.poss / x.ticks) * 100) : 50 }));
  const push = (e) => { events.push({ ...e, score: [...goals], stats: snap() }); };
  const live = (t) => T[t].outfield.filter(p => !T[t].sentOff.has(p.id));
  const strength = (t, k) => T[t][k] * (1 - 0.12 * T[t].red);

  function shot(t, minute, kind, forced) {
    const o = 1 - t, me = T[t], opp = T[o];
    const outs = live(t);
    if (!outs.length) return;
    const shooter = forced?.shooter || pickW(rng, outs, kind === 'header' ? headerW : shooterW);
    const mates = outs.filter(p => p !== shooter);
    const assist = forced?.assist !== undefined ? forced.assist : (mates.length && rng() < 0.78 ? pickW(rng, mates, creatorW) : null);
    let xg = kind === 'big' ? 0.3 + rng() * 0.26 : kind === 'box' ? 0.055 + rng() * 0.095 : kind === 'long' ? 0.02 + rng() * 0.03 : kind === 'pen' ? 0.77 : 0.05 + rng() * 0.1;
    if (kind !== 'pen') xg = Math.min(0.85, xg * me.style.quality * matchup(me.style.key, opp.style.key));
    const finishing = clamp(0.8 + g90(shooter) * 0.45 + ((shooter.rating?.attacking ?? 50) - 60) / 250, 0.6, 1.35);
    const keeping = clamp(1.25 - opp.keeper / 160, 0.6, 1.25);
    const pressure = clamp(1 + (strength(t, 'att') - strength(o, 'def')) / 260, 0.75, 1.3);
    const pGoal = clamp(xg * finishing * keeping * (kind === 'pen' ? 1 : pressure), 0.005, 0.92);
    stats[t].shots++; stats[t].xg += xg;
    // where on the pitch (A attacks to the right; x 0-100, y 0-100)
    const dist = kind === 'big' ? 5 + rng() * 7 : kind === 'box' ? 9 + rng() * 9 : kind === 'long' ? 20 + rng() * 10 : kind === 'pen' ? 11 : 5 + rng() * 6;
    const y = kind === 'pen' ? 50 : clamp(50 + (rng() - 0.5) * (kind === 'long' ? 50 : 34), 12, 88);
    const x = t === 0 ? 100 - dist : dist;
    const v = { s: shooter.name, a: assist?.name || 'the full-back', k: opp.gk?.name || 'the stand-in keeper', d: pick(rng, live(o))?.name || 'a defender' };
    const pool = (TXT[kind] || TXT.box).filter(x => assist || !x.includes('{a}')); // no assist: no passer in the line
    const lead = kind === 'pen' ? `${shooter.name} steps up... ` : fill(pick(rng, pool.length ? pool : TXT.long), v);
    const r = rng();
    const base = { min: minute, team: t, player: shooter.name, playerId: shooter.id, x, y, xg: +xg.toFixed(2), kind };
    if (r < pGoal) {
      goals[t]++; stats[t].onTarget++;
      scorers[t][shooter.name] = [...(scorers[t][shooter.name] || []), minute];
      if (assist && kind !== 'pen') assisters[t][assist.name] = (assisters[t][assist.name] || 0) + 1;
      pts(shooter, 10); if (kind !== 'pen') pts(assist, 6);
      const [g0, g1] = goals;
      const ctx = goals[t] === goals[1 - t] ? 'The equaliser!' : (goals[t] - goals[1 - t] === 1 && goals[t] + goals[1 - t] > 1 && minute >= 80) ? 'Is that the winner?!' : goals[t] > goals[1 - t] && goals[1 - t] === 0 && goals[t] === 1 ? 'The deadlock is broken!' : '';
      push({ ...base, type: 'goal', assist: kind !== 'pen' ? assist?.name || null : null, onTarget: true, text: `${lead}GOAL! ${fill(pick(rng, TXT.goal[kind === 'pen' ? 'box' : kind] || TXT.goal.box), v)} ${ctx} ${A.name} ${g0}-${g1} ${B.name}.`.replace(/\s+/g, ' ').trim(), big: true });
      momentum += t === 0 ? -0.6 : 0.6; // the side that conceded pushes on
      return;
    }
    const r2 = rng();
    if (r2 < 0.35 * (kind === 'long' ? 0.8 : 1) + (kind === 'pen' ? 0.45 : 0)) {
      stats[t].onTarget++; stats[o].saves++; pts(opp.gk, xg > 0.25 ? 4 : 1.5);
      push({ ...base, type: 'save', onTarget: true, text: `${lead}${fill(pick(rng, TXT.save), v)}`, big: xg > 0.25 });
      if (rng() < 0.35 && kind !== 'pen') corner(t, minute);
    } else if (r2 < 0.46) {
      push({ ...base, type: 'post', text: `${lead}${fill(pick(rng, TXT.post), v)}`, big: true });
    } else if (r2 < 0.66 && kind !== 'pen') {
      push({ ...base, type: 'block', text: `${lead}${fill(pick(rng, TXT.block), v)}` });
      if (rng() < 0.4) corner(t, minute);
    } else {
      push({ ...base, type: 'miss', text: `${lead}${fill(pick(rng, TXT.miss), v)}${xg > 0.3 ? ' What a chance that was!' : ''}`, big: xg > 0.3 });
    }
  }

  function corner(t, minute) {
    stats[t].corners++;
    push({ min: minute, team: t, type: 'corner', text: `Corner to ${T[t].side.name}.` });
    if (rng() < 0.14) shot(t, minute, 'header');
  }

  function foul(t, minute) {
    // team t commits a foul
    const o = 1 - t;
    const offenders = live(t);
    if (!offenders.length) return;
    const p = pickW(rng, offenders, x => yellowRate(x) * (x.role === 'DEF' ? 1.4 : x.role === 'MID' ? 1.2 : 0.7));
    const victim = pick(rng, live(o)) || { name: 'the attacker' };
    stats[t].fouls++;
    const inBox = rng() < 0.012;
    const booked = T[t].yellows[p.id] ? 0.3 : 1; // already on a yellow: plays it carefully
    const card = rng() < 0.165 * booked * (yellowRate(p) / 0.12) ** 0.6 ? 'yellow' : rng() < 0.0025 ? 'red' : null;
    const why = fill(pick(rng, TXT.foul), { v: victim.name });
    if (card) {
      const T2 = T[t];
      let type = card;
      if (card === 'yellow') { T2.yellows[p.id] = (T2.yellows[p.id] || 0) + 1; if (T2.yellows[p.id] >= 2) type = 'red2'; }
      if (type !== 'yellow') { T2.red++; T2.sentOff.add(p.id); stats[t].red++; pts(p, -6); } else { stats[t].yellow++; pts(p, -1); }
      push({ min: minute, team: t, type: type === 'yellow' ? 'yellow' : 'red', player: p.name, playerId: p.id, text: type === 'yellow' ? `Yellow card: ${p.name} - ${why}.` : type === 'red2' ? `SECOND YELLOW! ${p.name} is sent off - ${why}. ${T2.side.name} down to ${11 - T2.red}.` : `RED CARD! ${p.name} sees straight red - ${why}! ${T2.side.name} down to ${11 - T2.red}.`, big: type !== 'yellow' });
    }
    if (inBox) {
      push({ min: minute, team: o, type: 'penalty', player: victim.name, text: `PENALTY! ${victim.name} is brought down in the box!`, big: true });
      const taker = live(o).slice().sort((a, b) => shooterW(b) - shooterW(a))[0];
      shot(o, minute, 'pen', { shooter: taker, assist: null });
    }
  }

  function play(from, to, label, added) {
    for (let m = from; m <= to + added; m++) {
      const minute = m > to ? `${to}+${m - to}` : m;
      // possession
      const pA = clamp(0.5 + (strength(0, 'mid') - strength(1, 'mid')) / 230 + (strength(0, 'star') - strength(1, 'star')) / 500 + momentum * 0.05 + (T[1].red - T[0].red) * 0.06 + T[0].style.poss - T[1].style.poss, 0.22, 0.78);
      momentum *= 0.92;
      stats[0].poss += pA; stats[1].poss += 1 - pA; stats[0].ticks++; stats[1].ticks++;
      const t = rng() < pA ? 0 : 1, o = 1 - t;
      // game state: chasing teams push, leaders sit deeper late on
      const diff = goals[t] - goals[o];
      const late = (typeof m === 'number' ? m : to) >= (to === 120 ? 105 : 70);
      const state = diff < 0 && late ? 1.35 : diff > 0 && late ? 0.82 : 1;
      const mins = typeof m === 'number' ? m : to;
      // styles: how many chances each side creates / allows; a high press runs out of legs late on
      const tired = s => (s.tiresAfter && mins >= s.tiresAfter ? 1 : 0);
      const tactic = T[t].style.chanceFor * T[o].style.chanceAgainst * (1 + 0.12 * tired(T[o].style)) * (1 - 0.1 * tired(T[t].style));
      const pChance = 0.262 * Math.exp((strength(t, 'att') - strength(o, 'def')) / 55) * state * (to > 90 ? 0.9 : 1) * tactic;
      if (rng() < pChance) {
        const k = rng();
        shot(t, minute, k < 0.13 ? 'big' : k < 0.66 ? 'box' : k < 0.9 ? 'long' : 'header');
      } else if (rng() < 0.065) { corner(t, minute); }
      else if (rng() < 0.03) { stats[t].offsides++; }
      if (rng() < 0.215 * T[o].style.fouls) foul(o, minute);
    }
  }

  const lineUp = x => `${x.side.name} ${x.formation ? `in a ${x.formation}` : ''}${x.style.key !== 'balanced' ? ` (${x.style.label.toLowerCase()})` : ''}`.trim();
  push({ min: 0, type: 'ko', text: `${lineUp(T[0])} against ${lineUp(T[1])}. And we're under way!` });
  play(1, 45, 'first', 1 + Math.floor(rng() * 3));
  push({ min: 45, type: 'ht', text: `Half-time: ${A.name} ${goals[0]}-${goals[1]} ${B.name}.`, big: true });
  play(46, 90, 'second', 2 + Math.floor(rng() * 5));
  push({ min: 90, type: 'ft', text: goals[0] === goals[1] ? `Full-time: ${goals[0]}-${goals[1]}.${knockout ? ' We are going to extra time!' : ' Honours even.'}` : `Full-time! ${goals[0] > goals[1] ? A.name : B.name} win it ${Math.max(...goals)}-${Math.min(...goals)}.`, big: true });

  let winner = goals[0] > goals[1] ? A.id : goals[1] > goals[0] ? B.id : null, detail = '', shootout = null, et = false;
  if (!winner && knockout) {
    et = true;
    play(91, 120, 'et', Math.floor(rng() * 3));
    push({ min: 120, type: 'aet', text: goals[0] === goals[1] ? `End of extra time - still ${goals[0]}-${goals[1]}. It's going to penalties!` : `End of extra time! ${goals[0] > goals[1] ? A.name : B.name} have done it!`, big: true });
    if (goals[0] !== goals[1]) { winner = goals[0] > goals[1] ? A.id : B.id; detail = 'after extra time'; }
    else {
      shootout = penalties();
      winner = shootout.winner === 0 ? A.id : B.id;
      detail = `${winner === A.id ? A.name : B.name} win ${Math.max(shootout.score[0], shootout.score[1])}-${Math.min(shootout.score[0], shootout.score[1])} on penalties`;
    }
  }

  function penalties() {
    const kicks = [];
    const order = [0, 1].map(t => live(t).slice().sort((a, b) => shooterW(b) - shooterW(a)).concat(T[t].gk ? [T[t].gk] : []));
    const sc = [0, 0], taken = [0, 0];
    for (let round = 0; round < 30; round++) {
      for (const t of [0, 1]) {
        const taker = order[t][round % order[t].length], keeper = T[1 - t];
        const p = clamp(0.76 + ((taker.rating?.attacking ?? 50) - 60) / 400 - (keeper.keeper - 60) / 450, 0.5, 0.92);
        const scored = rng() < p;
        sc[t] += scored ? 1 : 0; taken[t]++;
        kicks.push({ team: t, player: taker.name, scored, text: scored ? `${taker.name} - scores! ${pick(rng, ['Into the corner.', 'Sends the keeper the wrong way.', 'Down the middle, cool as you like.', 'Top corner!'])}` : `${taker.name} - ${pick(rng, [`SAVED by ${keeper.gk?.name || 'the keeper'}!`, 'MISSES! Over the bar!', 'hits the post!', `${keeper.gk?.name || 'the keeper'} guesses right - SAVED!`])}`, score: [...sc] });
        // decided?
        if (round < 5) {
          const leftA = 5 - taken[0], leftB = 5 - taken[1];
          if (sc[0] > sc[1] + leftB || sc[1] > sc[0] + leftA) return { kicks, score: sc, winner: sc[0] > sc[1] ? 0 : 1 };
        } else if (t === 1 && sc[0] !== sc[1]) return { kicks, score: sc, winner: sc[0] > sc[1] ? 0 : 1 };
      }
      if (round === 4 && sc[0] !== sc[1]) return { kicks, score: sc, winner: sc[0] > sc[1] ? 0 : 1 };
    }
    return { kicks, score: sc, winner: rng() < 0.5 ? 0 : 1 };
  }

  for (const s of stats) { s.poss = Math.round((s.poss / Math.max(1, s.ticks)) * 100); s.xg = +s.xg.toFixed(2); delete s.ticks; }
  stats[1].poss = 100 - stats[0].poss;
  // player of the match
  if (T[0].gk && goals[1] === 0) pts(T[0].gk, 4);
  if (T[1].gk && goals[0] === 0) pts(T[1].gk, 4);
  const everyone = [...A.xi.map(p => ({ p, t: 0 })), ...B.xi.map(p => ({ p, t: 1 }))];
  const winT = winner === A.id ? 0 : winner === B.id ? 1 : -1;
  const potm = everyone.map(({ p, t }) => ({ id: p.id, name: p.name, team: t === 0 ? A.id : B.id, pts: (playerPts[p.id] || 0) + (t === winT ? 2 : 0) + (p.ovr || 0) / 100 }))
    .sort((a, b) => b.pts - a.pts)[0];

  const fmt = t => Object.entries(scorers[t]).map(([n, ms]) => `${n} ${ms.map(m => `${m}'`).join(', ')}`).join('; ');
  return {
    sport: 'football',
    winner, detail: detail || (winner ? '' : 'Draw'),
    scoreA: String(goals[0]), scoreB: String(goals[1]),
    margin: { forA: goals[0], forB: goals[1] },
    events, stats, shootout, extraTime: et,
    scorers, assisters,
    potm: potm ? { id: potm.id, name: potm.name, team: potm.team } : null,
    highlights: [fmt(0) && `${A.name}: ${fmt(0)}`, fmt(1) && `${B.name}: ${fmt(1)}`].filter(Boolean),
  };
}
