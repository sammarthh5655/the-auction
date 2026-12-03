/**
 * Football formations and playing styles.
 *
 * Formation: how many defenders / midfielders / forwards play. It tilts the team's lines (a back five defends
 * better, a front three attacks better) and players picked for the XI who do not fit it count as out of position.
 * Style: how the team plays. It changes the match simulation - possession, how many chances each side gets, how
 * good they are, fouls - and styles counter each other (a counter-attack hurts a possession side, patience breaks
 * a parked bus, a press runs out of legs against a deep block).
 */

export const FORMATIONS = [
  { key: '4-3-3', DEF: 4, MID: 3, FWD: 3, att: 1.04, mid: 1.0, def: 0.98, desc: 'Three up front, width from the wingers' },
  { key: '4-4-2', DEF: 4, MID: 4, FWD: 2, att: 1.0, mid: 1.0, def: 1.0, desc: 'The classic: solid and balanced' },
  { key: '4-2-3-1', DEF: 4, MID: 5, FWD: 1, att: 0.98, mid: 1.06, def: 1.01, desc: 'Two holding mids, a No 10 and a lone striker' },
  { key: '3-5-2', DEF: 3, MID: 5, FWD: 2, att: 1.02, mid: 1.05, def: 0.95, desc: 'Wing-backs, a packed midfield and two strikers' },
  { key: '3-4-3', DEF: 3, MID: 4, FWD: 3, att: 1.07, mid: 0.98, def: 0.93, desc: 'All-out attack - risky at the back' },
  { key: '5-3-2', DEF: 5, MID: 3, FWD: 2, att: 0.95, mid: 0.97, def: 1.07, desc: 'Five at the back, hard to break down' },
  { key: '5-4-1', DEF: 5, MID: 4, FWD: 1, att: 0.9, mid: 1.0, def: 1.1, desc: 'Defend first, hit on the break' },
];

export const STYLES = [
  { key: 'balanced', label: 'Balanced', icon: '⚖️', desc: 'No extremes - plays the game as it comes.',
    poss: 0, chanceFor: 1, chanceAgainst: 1, quality: 1, fouls: 1 },
  { key: 'possession', label: 'Possession', icon: '🔁', desc: 'Keep the ball and build patiently: more of the ball and better chances, but a high line leaves space behind. Breaks down a parked bus; hurt by counter-attacks.',
    poss: 0.08, chanceFor: 0.78, chanceAgainst: 1.15, quality: 1.1, fouls: 0.85 },
  { key: 'counter', label: 'Counter-attack', icon: '⚡', desc: 'Sit off, then break at speed: less of the ball, but deadly chances - especially against possession teams.',
    poss: -0.08, chanceFor: 1.15, chanceAgainst: 0.95, quality: 1.2, fouls: 1 },
  { key: 'press', label: 'High press', icon: '🔥', desc: 'Win the ball high up: more chances for you (and some for them), more fouls, and legs go after 70 minutes.',
    poss: 0.04, chanceFor: 1.12, chanceAgainst: 1.25, quality: 1, fouls: 1.3, tiresAfter: 70 },
  { key: 'bus', label: 'Park the bus', icon: '🚌', desc: 'Ten men behind the ball: very few goals either way. Frustrates pressing teams.',
    poss: -0.13, chanceFor: 0.85, chanceAgainst: 0.5, quality: 1, fouls: 1.1 },
];

/** How much a style's chances improve against the opponent's style (rock-paper-scissors). */
const COUNTERS = { 'counter>possession': 1.15, 'press>counter': 1.08, 'possession>bus': 1.18, 'bus>press': 1.12, 'press>possession': 1.06 };
export const matchup = (mine, theirs) => COUNTERS[`${mine}>${theirs}`] || 1;

export const formationOf = key => FORMATIONS.find(f => f.key === key) || null;
export const styleOf = key => STYLES.find(s => s.key === key) || STYLES[0];

/** The formation closest to how many defenders / midfielders / forwards the XI actually has. */
export function detectFormation(xi) {
  const c = { DEF: 0, MID: 0, FWD: 0 };
  for (const p of xi) if (c[p.role] != null) c[p.role]++;
  let best = FORMATIONS[1], d = Infinity;
  for (const f of FORMATIONS) {
    const dist = Math.abs(f.DEF - c.DEF) + Math.abs(f.MID - c.MID) + Math.abs(f.FWD - c.FWD);
    if (dist < d) { d = dist; best = f; }
  }
  return best.key;
}

/** Players in the XI who do not fit the formation's slots (e.g. a 4th forward in a 4-4-2). */
export function outOfPosition(xi, key) {
  const f = formationOf(key); if (!f) return 0;
  const c = { DEF: 0, MID: 0, FWD: 0 };
  for (const p of xi) if (c[p.role] != null) c[p.role]++;
  return ['DEF', 'MID', 'FWD'].reduce((a, r) => a + Math.max(0, c[r] - f[r]), 0);
}

/** Tactics for a team that did not choose (bots, older saves): its natural shape and a style that suits it. */
export function autoTactics(xi, cats) {
  const s = k => cats?.find(c => c.key === k)?.score ?? 50;
  const att = s('attack'), mid = s('midfield'), def = s('defence');
  const style = mid >= att && mid >= def + 4 ? 'possession' : def >= att + 6 ? 'counter' : att >= def + 8 ? 'press' : 'balanced';
  return { formation: detectFormation(xi), style };
}
