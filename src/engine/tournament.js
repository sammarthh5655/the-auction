/**
 * Post-auction tournament - sport-neutral. Every team plays every other once (league stage), the top two
 * meet in a final (two teams: best of three). Each match is simulated by the sport pack's simulateMatch().
 * Fully deterministic from the seed + XIs, so every device (and every share link) sees the same season.
 */
import { asArray, byId, hashStr, makeRng } from './util.js';

export function buildSides(teams, lineups, players, pack, settings) {
  const pb = players.byId || byId(players);
  return Object.values(teams).map(t => {
    const xi = asArray(lineups?.[t.id]?.ids).map(id => pb[id]).filter(Boolean);
    const tactics = lineups?.[t.id]?.tactics || pack.autoTactics?.(xi, settings) || null;
    return { id: t.id, name: t.name, color: t.color, xi, tactics, ev: pack.evaluateLineup(xi, settings, tactics) };
  });
}

/** League table from the (league-stage) matches played so far. */
export function standingsFrom(matches, sides, pack) {
  const pts = pack.matchPoints || { win: 3, draw: 1 };
  const table = Object.fromEntries(sides.map(s => [s.id, { id: s.id, p: 0, w: 0, d: 0, l: 0, pts: 0, for: 0, against: 0 }]));
  for (const m of matches) {
    if (m.stage !== 'League') continue;
    const ta = table[m.a], tb = table[m.b];
    ta.p++; tb.p++;
    ta.for += m.margin?.forA ?? 0; ta.against += m.margin?.forB ?? 0;
    tb.for += m.margin?.forB ?? 0; tb.against += m.margin?.forA ?? 0;
    if (m.winner === m.a) { ta.w++; tb.l++; ta.pts += pts.win; }
    else if (m.winner === m.b) { tb.w++; ta.l++; tb.pts += pts.win; }
    else { ta.d++; tb.d++; ta.pts += pts.draw; tb.pts += pts.draw; }
  }
  const order = Object.fromEntries(sides.map((s, i) => [s.id, i]));
  return Object.values(table).sort((p, q) => q.pts - p.pts || (q.for - q.against) - (p.for - p.against) || q.for - p.for || order[p.id] - order[q.id]);
}

export function runTournament(sides, pack, seed) {
  const rng = makeRng(hashStr(`tournament:${seed}`));
  const matches = [];
  const play = (a, b, stage, knockout) => {
    const m = { a: a.id, b: b.id, stage, ...pack.simulateMatch(a, b, rng, { knockout }) };
    matches.push(m);
    return m;
  };
  let champion = null, final = null;
  if (sides.length < 2) return { matches, standings: [], champion: sides[0]?.id ?? null, final, format: 'none' };
  if (sides.length === 2) {
    const wins = { [sides[0].id]: 0, [sides[1].id]: 0 };
    for (let g = 1; g <= 3 && Math.max(...Object.values(wins)) < 2; g++) {
      const [x, y] = g % 2 ? [sides[0], sides[1]] : [sides[1], sides[0]];
      wins[play(x, y, `Game ${g}`, true).winner]++;
    }
    champion = Object.entries(wins).sort((p, q) => q[1] - p[1])[0][0];
    return { matches, standings: [], champion, final: matches[matches.length - 1], format: 'series', wins };
  }
  // round-robin, shuffled fixture order so the season has some suspense
  const fixtures = [];
  for (let i = 0; i < sides.length; i++) for (let j = i + 1; j < sides.length; j++) fixtures.push(rng() < 0.5 ? [sides[i], sides[j]] : [sides[j], sides[i]]);
  for (let i = fixtures.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [fixtures[i], fixtures[j]] = [fixtures[j], fixtures[i]]; }
  for (const [a, b] of fixtures) play(a, b, 'League', false);
  const standings = standingsFrom(matches, sides, pack);
  const [f1, f2] = standings;
  final = play(sides.find(s => s.id === f1.id), sides.find(s => s.id === f2.id), 'Final', true);
  champion = final.winner;
  return { matches, standings, champion, final, format: 'league' };
}
