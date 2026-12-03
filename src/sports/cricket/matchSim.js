/**
 * Ball-by-ball T20 simulator. Every delivery is decided by the real numbers of the two players involved:
 * the batter's strike rate, average and boundary rate (IPL + T20I, shrunk to a rating-based prior for small
 * samples) against the bowler's economy and strike rate, adjusted for the phase of the innings, how set
 * the batter is and the state of a chase. Bowlers are rotated like a captain would (max 4 overs, no two in
 * a row, pace up front and at the death, spin in the middle).
 *
 * Output: a full match record - every ball with commentary, scorecards, fall of wickets, over-by-over runs.
 */

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const pickW = (rng, items, w) => {
  const ws = items.map(w), tot = ws.reduce((a, b) => a + b, 0);
  let r = rng() * tot;
  for (let i = 0; i < items.length; i++) { r -= ws[i]; if (r <= 0) return items[i]; }
  return items[items.length - 1];
};
const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
export const oversOf = balls => `${Math.floor(balls / 6)}${balls % 6 ? '.' + (balls % 6) : ''}`;
const surname = n => { const p = String(n).split(' '); return p.length > 1 ? p.slice(1).join(' ') : n; };

// ---------------------------------------------------------------- player models
const LG = { perBall: 1.31, outPerBall: 0.05, b4: 0.115, b6: 0.052 }; // T20 league averages

function batModel(p) {
  const s = [p.stats?.ipl, p.stats?.t20i].filter(Boolean);
  const bf = s.reduce((a, x) => a + (x.bf || 0), 0);
  const runs = s.reduce((a, x) => a + (x.runs || 0), 0);
  const outs = s.reduce((a, x) => a + Math.max(0, (x.inn || 0) - (x.no || 0)), 0);
  const b4 = s.reduce((a, x) => a + (x.b4 || 0), 0), b6 = s.reduce((a, x) => a + (x.b6 || 0), 0);
  const r = p.rating?.batting ?? 30;
  // prior from the rating (a 90 bats like a top-order star, a 10 like a tailender)
  const prior = { sr: 95 + r * 0.48, bpd: 6 + r * 0.26, b4: 0.05 + r * 0.0009, b6: 0.012 + r * 0.0005 };
  const w = bf / (bf + 220);
  const sr = w * (bf ? (runs / bf) * 100 : prior.sr) + (1 - w) * prior.sr;
  const bpd = w * (outs ? bf / outs : bf + prior.bpd) + (1 - w) * prior.bpd; // balls per dismissal
  return {
    sr: clamp(sr, 70, 195), bpd: clamp(bpd, 4, 45),
    b4: clamp(w * (bf ? b4 / bf : prior.b4) + (1 - w) * prior.b4, 0.02, 0.2),
    b6: clamp(w * (bf ? b6 / bf : prior.b6) + (1 - w) * prior.b6, 0.004, 0.13),
  };
}

function bowlModel(p) {
  const s = [p.stats?.ipl, p.stats?.t20i].filter(Boolean);
  const balls = s.reduce((a, x) => a + (x.balls || 0), 0);
  const rc = s.reduce((a, x) => a + (x.rc || 0), 0), wk = s.reduce((a, x) => a + (x.wk || 0), 0);
  const r = p.rating?.bowling ?? 0;
  const prior = { econ: 10.6 - r * 0.034, bsr: 40 - r * 0.22 };
  const w = balls / (balls + 360);
  const econ = w * (balls ? (rc / balls) * 6 : prior.econ) + (1 - w) * prior.econ;
  const bsr = w * (wk ? balls / wk : balls + prior.bsr) + (1 - w) * prior.bsr;
  return { econ: clamp(econ, 5.8, 12), bsr: clamp(bsr, 12, 60), type: p.character?.bowlType === 'spin' ? 'spin' : 'pace', skill: r };
}

function fieldModel(p) { return Math.max(5, p.rating?.fielding ?? 40); }

// ---------------------------------------------------------------- commentary bank
const T = {
  dot: ['beaten outside off!', 'defended back down the pitch.', 'good length, left alone.', 'yorker, dug out just in time.', 'swing and a miss!', 'pushed to cover, no run.', 'tight line, straight to the fielder.', 'short and sharp, ducks under it.', 'played and missed.', 'blocked solidly.'],
  dotSpin: ['tossed up, defended.', 'turns past the outside edge!', 'quicker one, hurried into the block.', 'flighted, driven to short cover.'],
  one: ['pushed into the gap for a single.', 'worked off the pads for one.', 'dropped at his feet and they scamper through.', 'nudged to fine leg, one.', 'driven to long-off, one.', 'tucked to midwicket, single.'],
  two: ['driven into the gap, they come back for two.', 'flicked off the pads, good running, two.', 'punched past cover, two.'],
  three: ['chased down just inside the rope - three!'],
  four: ['drives it through the covers!', 'cuts hard past point!', 'pulls it to the fence!', 'flicks it fine, no chance for the fielder!', 'lofted over mid-off, one bounce and away!', 'outside edge, flies past slip - four!', 'glorious cover drive!', 'late cut to third man!', 'straight down the ground, past the bowler!'],
  fourSpin: ['reverse sweep - four!', 'sweeps it hard behind square!', 'dances down and drives inside-out over cover!'],
  six: ['launches it over long-on!', 'smashes it into the stands at midwicket!', 'steps out and lofts it over long-off!', 'a massive pull over square leg!', 'helicopter shot over long-on!', 'scoops it over fine leg!', "that's gone miles - onto the roof!", 'flat and hard over cow corner!'],
  bowled: ['clean bowled! The stumps are rattled.', 'through the gate - bowled him!', 'knocks back off stump!'],
  lbw: ['trapped in front - given out lbw!', 'pinned on the pads, the finger goes up!'],
  caught: ['goes for the big one and holes out to {f}.', 'top edge... {f} takes it!', 'mistimed, straight to {f}.', 'skied, and {f} settles under it.', 'smashed - but {f} plucks a stunner!'],
  behind: ['thin edge and {k} takes it behind!', 'nicked off - {k} makes no mistake.'],
  cab: ['caught and bowled! Sharp reflexes from {b}.'],
  stumped: ['beaten in flight, {k} whips the bails off - stumped!'],
  runout: ['mix-up in the middle - run out!', 'direct hit from {f} - run out!'],
};
const fill = (s, v) => s.replace(/\{(\w)\}/g, (_, k) => v[k] ?? '');

// ---------------------------------------------------------------- innings
function battingOrder(xi) {
  return xi.slice().sort((a, b) => (a.rating?.detail?.avgPos ?? (12 - (a.rating?.batting ?? 0) / 10)) - (b.rating?.detail?.avgPos ?? (12 - (b.rating?.batting ?? 0) / 10)));
}

function bowlingPlan(xi) {
  const cands = xi.map(p => ({ p, m: bowlModel(p) }))
    .map(x => ({ ...x, q: x.m.skill + (x.p.role === 'BOWL' ? 8 : x.p.role === 'AR' ? 4 : -25) + (x.p.role === 'WK' ? -200 : 0) }))
    .sort((a, b) => b.q - a.q);
  return cands.slice(0, 7);
}

function chooseBowler(plan, used, last, over, rng) {
  const left = 20 - over;
  const elig = plan.filter(b => b.p.id !== last && (used[b.p.id] || 0) < 4);
  const phase = over < 6 ? 'pp' : over < 15 ? 'mid' : 'death';
  const score = b => b.q + (phase === 'mid' ? (b.m.type === 'spin' ? 10 : 0) : (b.m.type === 'pace' ? 10 : -6)) + rng() * 14 - (used[b.p.id] || 0) * 2;
  // feasibility: the remaining overs must still be coverable by the main bowlers (4 overs each, alternating)
  const ok = b => {
    const u = { ...used, [b.p.id]: (used[b.p.id] || 0) + 1 };
    return plan.reduce((a, x) => a + (4 - (u[x.p.id] || 0)), 0) >= left - 1;
  };
  // the top three keep overs back for the death (max 2 in the powerplay, 3 before over 16)
  const top3 = new Set(plan.slice(0, 3).map(b => b.p.id));
  const saving = b => phase !== 'death' && top3.has(b.p.id) && (used[b.p.id] || 0) >= (over < 6 ? 2 : 3);
  const sorted = elig.filter(ok).sort((a, b) => score(b) - score(a));
  return sorted.find(b => !saving(b)) || sorted[0] || elig[0] || plan[0];
}

// scorecard names: surname, unless two players in the side share it
function shortNames(xi) {
  const count = {};
  for (const p of xi) count[surname(p.name)] = (count[surname(p.name)] || 0) + 1;
  return Object.fromEntries(xi.map(p => [p.id, count[surname(p.name)] > 1 ? p.name : surname(p.name)]));
}

function playInnings(bat, bowl, rng, target, { maxBalls = 120, maxWkts = 10, order: forced } = {}) {
  const nm = shortNames(bowl.xi);
  const order = forced || battingOrder(bat.xi);
  const keeper = bowl.xi.find(p => p.role === 'WK') || bowl.xi.slice().sort((a, b) => (b.rating?.keeping ?? 0) - (a.rating?.keeping ?? 0))[0];
  const plan = bowlingPlan(bowl.xi);
  const bm = Object.fromEntries(bat.xi.map(p => [p.id, batModel(p)]));
  const card = order.map(p => ({ id: p.id, name: p.name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, dnb: true }));
  const cardOf = Object.fromEntries(card.map(c => [c.id, c]));
  const bcard = {};
  const balls = [], fow = [], overs = [];
  let runs = 0, wkts = 0, legal = 0, extras = 0, next = 2;
  let striker = order[0], non = order[1];
  if (cardOf[striker?.id]) cardOf[striker.id].dnb = false;
  if (cardOf[non?.id]) cardOf[non.id].dnb = false;
  let last = null, partnership = { runs: 0, balls: 0 };
  const used = {};
  const done = () => legal >= maxBalls || wkts >= maxWkts || (target != null && runs >= target) || !striker || !non;

  for (let over = 0; over < maxBalls / 6 && !done(); over++) {
    const b = chooseBowler(plan, used, last, over, rng);
    used[b.p.id] = (used[b.p.id] || 0) + 1; last = b.p.id;
    const bc = (bcard[b.p.id] ||= { id: b.p.id, name: b.p.name, type: b.m.type, balls: 0, runs: 0, wkts: 0, dots: 0, maidens: 0, wd: 0, nb: 0 });
    let overRuns = 0, overW = 0, legalInOver = 0;
    const phase = over < 6 ? 'pp' : over < 15 ? 'mid' : 'death';
    while (legalInOver < 6 && !done()) {
      const sm = bm[striker.id], sc = cardOf[striker.id], facing = striker.id;
      // ---- probabilities for this ball
      let er = (sm.sr / 100) * (b.m.econ / 6) / LG.perBall;
      let pOut = (1 / sm.bpd) * (1 / b.m.bsr) * 21; // log5-style: batter's and bowler's rates vs the league's 1-in-21
      let p4 = sm.b4 * Math.sqrt(b.m.econ / 8.2), p6 = sm.b6 * (b.m.econ / 8.2);
      if (phase === 'pp') { p4 *= 1.25; p6 *= 1.0; er *= 1.03; pOut *= 0.9; }
      else if (phase === 'mid') { p4 *= 0.95; p6 *= 1.05; pOut *= 0.92; }
      else { p4 *= 1.2; p6 *= 1.6; er *= 1.2; pOut *= 1.3; }
      if (sc.balls < 5) { p4 *= 0.88; p6 *= 0.75; pOut *= 1.15; }       // not set yet
      else if (sc.balls > 20) { p4 *= 1.12; p6 *= 1.2; er *= 1.05; }    // in, and seeing it well
      if (target != null) {
        const need = target - runs, left = maxBalls - legal;
        const rrr = (need / Math.max(1, left)) * 6;
        const a = clamp((rrr - 8.2) / 5.5, -0.6, 1.4);
        p4 *= 1 + 0.22 * a; p6 *= 1 + 0.4 * a; pOut *= 1 + 0.4 * a; er *= 1 + 0.12 * a;
      } else if (wkts >= 6 && legal < 96) { p6 *= 0.75; pOut *= 0.8; }      // rebuild
      pOut = clamp(pOut, 0.012, 0.3);
      // the rest of the expected runs come in ones, twos and threes
      let small = er - 4 * p4 - 6 * p6;
      if (small < 0.05) { const k = (er - 0.05) / (4 * p4 + 6 * p6); p4 *= Math.max(0.2, k); p6 *= Math.max(0.2, k); small = 0.05; }
      let pSmall = small / 1.16;
      if (pOut + p4 + p6 + pSmall > 0.93) pSmall = Math.max(0.05, 0.93 - pOut - p4 - p6);
      const pWide = b.m.type === 'spin' ? 0.018 : 0.034, pNb = b.m.type === 'spin' ? 0.002 : 0.006, pBye = 0.012;

      // ---- extras
      const x = rng();
      const ballNo = `${over}.${legalInOver + 1}`;
      const ctxt = `${b.p.name} to ${striker.name}`;
      if (x < pWide + pNb) {
        const nb = x >= pWide;
        const add = nb ? 1 : (rng() < 0.08 ? 5 : 1);
        runs += add; extras += add; overRuns += add; bc.runs += add; partnership.runs += add;
        nb ? bc.nb++ : bc.wd++;
        balls.push({ over, n: legalInOver, label: ballNo, bowler: b.p.id, batter: striker.id, runs: add, extra: nb ? 'nb' : 'wd', score: [runs, wkts], legal,
          text: `${ctxt}, ${nb ? 'no-ball! Overstepped - free run' : add === 5 ? 'wide, and it beats the keeper - five wides!' : pick(rng, ['wide, down the leg side.', 'wide, too far outside off.', 'bouncer, called wide.'])}`, kind: 'extra' });
        continue;
      }
      legal++; legalInOver++; sc.balls++; bc.balls++; partnership.balls++;
      const y = rng();
      let ev;
      if (y < pOut) {
        // ---- wicket
        const how = pickW(rng, b.m.type === 'spin'
          ? [['caught', 0.47], ['bowled', 0.17], ['lbw', 0.16], ['stumped', 0.1], ['runout', 0.06], ['cab', 0.04]]
          : [['caught', 0.48], ['behind', 0.14], ['bowled', 0.19], ['lbw', 0.12], ['runout', 0.05], ['cab', 0.02]], z => z[1])[0];
        const fielders = bowl.xi.filter(p => p.id !== b.p.id && p.id !== keeper?.id);
        const f = fielders.length ? pickW(rng, fielders, fieldModel) : b.p;
        let outId = striker.id, dismissal, runsOnBall = 0;
        if (how === 'runout') {
          if (rng() < 0.4) outId = non.id;
          runsOnBall = rng() < 0.4 ? 1 : 0;
          dismissal = `run out (${nm[f.id]})`;
        } else {
          bc.wkts++;
          dismissal = how === 'caught' ? `c ${nm[f.id]} b ${nm[b.p.id]}`
            : how === 'behind' ? `c †${nm[(keeper || f).id]} b ${nm[b.p.id]}`
            : how === 'cab' ? `c & b ${nm[b.p.id]}`
            : how === 'stumped' ? `st †${nm[(keeper || f).id]} b ${nm[b.p.id]}`
            : how === 'lbw' ? `lbw b ${nm[b.p.id]}` : `b ${nm[b.p.id]}`;
        }
        runs += runsOnBall; overRuns += runsOnBall; bc.runs += runsOnBall; sc.runs += runsOnBall;
        wkts++; overW++;
        const oc = cardOf[outId];
        oc.out = dismissal;
        fow.push({ wkt: wkts, runs, over: oversOf(legal), name: oc.name, id: outId });
        const flavour = fill(pick(rng, T[how]), { f: f.name, k: keeper?.name || f.name, b: b.p.name });
        ev = { kind: 'wicket', runs: runsOnBall, how, outId, dismissal, text: `${ctxt}, OUT! ${flavour} ${oc.name} ${oc.runs} (${oc.balls}).`, partnership: { ...partnership } };
        partnership = { runs: 0, balls: 0 };
        const incoming = order[next++] || null;
        if (incoming) cardOf[incoming.id].dnb = false;
        if (outId === striker.id) striker = incoming; else non = incoming;
        if (runsOnBall % 2 === 1 && striker && non) [striker, non] = [non, striker];
        if (wkts >= maxWkts || !striker || !non) { ev.allOut = true; }
      } else {
        const z = rng();
        const rest = 1 - pOut;
        let r;
        if (z < p4 / rest) r = 4; else if (z < (p4 + p6) / rest) r = 6;
        else if (z < (p4 + p6 + pSmall) / rest) { const k = rng(); r = k < 0.855 ? 1 : k < 0.99 ? 2 : 3; }
        else r = 0;
        const bye = r === 0 && rng() < pBye * 2.5;
        if (bye) { runs += 1; extras += 1; overRuns += 1; partnership.runs += 1; ev = { kind: 'bye', runs: 1, text: `${ctxt}, beats everyone - ${rng() < 0.5 ? 'leg bye' : 'bye'}, one.` }; }
        else {
          runs += r; overRuns += r; bc.runs += r; sc.runs += r; partnership.runs += r;
          if (r === 0) bc.dots++;
          if (r === 4) sc.fours++;
          if (r === 6) sc.sixes++;
          const pool = r === 0 ? (b.m.type === 'spin' && rng() < 0.4 ? T.dotSpin : T.dot) : r === 1 ? T.one : r === 2 ? T.two : r === 3 ? T.three
            : r === 4 ? (b.m.type === 'spin' && rng() < 0.35 ? T.fourSpin : T.four) : T.six;
          ev = { kind: r === 4 ? 'four' : r === 6 ? 'six' : 'runs', runs: r, text: `${ctxt}, ${r === 4 ? 'FOUR! ' : r === 6 ? 'SIX! ' : ''}${pick(rng, pool)}` };
          // milestones
          const before = sc.runs - r;
          for (const m of [50, 100]) if (before < m && sc.runs >= m) { ev.milestone = { id: sc.id, name: sc.name, m, balls: sc.balls }; ev.text += ` ${m === 100 ? 'HUNDRED' : 'FIFTY'} for ${sc.name} - off ${sc.balls} balls!`; }
        }
        const swap = (bye ? 1 : r) % 2 === 1;
        if (swap) [striker, non] = [non, striker];
      }
      if (ev.kind === 'wicket' && bc.wkts >= 3 && ev.how !== 'runout') ev.text += ` That's ${bc.wkts} for ${b.p.name}!`;
      balls.push({ over, n: legalInOver - 1, label: ballNo, bowler: b.p.id, batter: facing, score: [runs, wkts], legal, ...ev });
      if (target != null && runs >= target) break;
    }
    if (overRuns === 0 && legalInOver === 6) bc.maidens++;
    overs.push({ over, runs: overRuns, wkts: overW, total: runs, bowler: b.p.id });
    balls.push({ kind: 'over', over, label: `${over + 1}`, runs: overRuns, wkts: overW, score: [runs, wkts], legal, bowler: b.p.id });
    if (striker && non) [striker, non] = [non, striker];
  }
  return {
    team: bat.id, teamName: bat.name, bowlingTeam: bowl.id, runs, wkts, legal, extras, balls, fow, overs,
    batting: card, bowling: Object.values(bcard), target,
    allOut: wkts >= maxWkts || (wkts >= order.length - 1),
  };
}

// ---------------------------------------------------------------- match
const score = inn => `${inn.runs}/${inn.wkts}${inn.legal < 120 ? ` (${oversOf(inn.legal)})` : ''}`;

function superOver(first, second, rng) {
  // the three biggest hitters bat, the best bowler bowls
  const hitters = side => side.xi.slice().sort((a, b) => (batModel(b).sr + batModel(b).b6 * 400) - (batModel(a).sr + batModel(a).b6 * 400)).slice(0, 3);
  const s1 = playInnings(second, first, rng, null, { maxBalls: 6, maxWkts: 2, order: hitters(second) });
  const s2 = playInnings(first, second, rng, s1.runs + 1, { maxBalls: 6, maxWkts: 2, order: hitters(first) });
  return [s1, s2];
}

export function simulateT20(A, B, rng) {
  const tossWinner = rng() < 0.5 ? A : B;
  const chase = rng() < 0.72;
  const [first, second] = chase ? [tossWinner === A ? B : A, tossWinner] : [tossWinner, tossWinner === A ? B : A];
  const i1 = playInnings(first, second, rng, null);
  const i2 = playInnings(second, first, rng, i1.runs + 1);
  let winner, detail, so = null;
  if (i2.runs > i1.runs) {
    const w = 10 - i2.wkts;
    winner = second.id; detail = `${second.name} won by ${w} wicket${w === 1 ? '' : 's'} (${120 - i2.legal} ball${120 - i2.legal === 1 ? '' : 's'} left)`;
  } else if (i1.runs > i2.runs) {
    const m = i1.runs - i2.runs;
    winner = first.id; detail = `${first.name} won by ${m} run${m === 1 ? '' : 's'}`;
  } else {
    // tie - super overs until somebody wins (second team bats first in the super over)
    for (let k = 0; k < 4 && !winner; k++) {
      const [s1, s2] = superOver(first, second, rng);
      so = so || [];
      so.push(s1, s2);
      if (s2.runs > s1.runs) winner = first.id; else if (s1.runs > s2.runs) winner = second.id;
    }
    if (!winner) winner = rng() < 0.5 ? first.id : second.id;
    detail = `Match tied - ${winner === first.id ? first.name : second.name} win the super over`;
  }
  // player of the match: runs + 22 per wicket, with a bonus for the winning side
  const all = [];
  for (const inn of [i1, i2]) {
    for (const c of inn.batting) all.push({ id: c.id, name: c.name, team: inn.team, pts: c.runs + (c.balls >= 10 ? (c.runs / c.balls - 1.3) * 18 : 0) });
    for (const c of inn.bowling) all.push({ id: c.id, name: c.name, team: inn.bowlingTeam, pts: c.wkts * 22 + (c.balls >= 12 ? (8 - (c.runs / c.balls) * 6) * 4 : 0) });
  }
  const merged = {};
  for (const x of all) { const m = (merged[x.id] ||= { ...x, pts: 0 }); m.pts += x.pts; }
  const potm = Object.values(merged).map(x => ({ ...x, pts: x.pts + (x.team === winner ? 15 : 0) })).sort((a, b) => b.pts - a.pts)[0];

  const top = inn => inn.batting.slice().sort((a, b) => b.runs - a.runs)[0];
  const best = inn => inn.bowling.slice().sort((a, b) => b.wkts - a.wkts || a.runs - b.runs)[0];
  const line = (bat, bowlInn) => { const t = top(bat), w = best(bowlInn); return [t && `${t.name} ${t.runs}${t.out ? '' : '*'} (${t.balls})`, w && `${w.name} ${w.wkts}/${w.runs}`].filter(Boolean).join(', '); };
  const sc = { [first.id]: score(i1), [second.id]: score(i2) };
  const runs = { [first.id]: i1.runs, [second.id]: i2.runs };
  return {
    sport: 'cricket',
    winner, detail,
    toss: { winner: tossWinner.id, choice: chase ? 'bowl' : 'bat' },
    scoreA: sc[A.id], scoreB: sc[B.id],
    margin: { forA: runs[A.id], forB: runs[B.id] },
    batFirst: first.id,
    innings: [i1, i2], superOver: so,
    potm: potm ? { id: potm.id, name: potm.name, team: potm.team } : null,
    highlights: [`${first.name}: ${line(i1, i2)}`, `${second.name}: ${line(i2, i1)}`],
  };
}
