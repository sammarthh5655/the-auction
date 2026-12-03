#!/usr/bin/env node
/**
 * Football sport pack - player database builder.
 *
 * Sources (all public, CC0):
 *   "transfermarkt-datasets" by dcaribou - https://github.com/dcaribou/transfermarkt-datasets
 *     players, appearances (one row per player per match: minutes, goals, assists, cards), games (scores),
 *     competitions, clubs, player_valuations (market value history since 2000). Snapshot current to July 2026.
 *   Wikidata - career appearances/goals per club and national team + major individual awards for the
 *     all-time greats in data/football/legends.json (see scripts/football/legends.mjs).
 * Player photo URLs in the dataset are deliberately NOT used.
 *
 * Rating v2 (every input is a real number; percentiles are taken within the player's position):
 *   career   - the whole 2012+ record, weighted by competition strength: goals + assists per 90 and in total,
 *              team clean sheets / goals conceded in his starts, points per game, weighted minutes
 *   peak     - the same per-90 measures over his best three consecutive seasons (a prime counts, a long
 *              decline in a weaker league does not drag a great player down)
 *   value    - his peak market value, era-adjusted: each valuation divided by the 100th-highest valuation of
 *              that calendar year (mean of his two best years). Market value is the football world's own
 *              consensus on quality - it fills the gaps match stats cannot see, above all for defenders and
 *              goalkeepers whose clean sheets depend on their team.
 *   pedigree - Champions League minutes (league-weighted) + international caps
 *   FWD/MID: 0.25 career + 0.30 peak + 0.35 value + 0.10 pedigree.  DEF/GK: 0.20 + 0.20 + 0.45 + 0.15.
 *   OVR = 67 + 12 x standard deviations above the position average (a bell curve, so 90+ is rare).
 * Legends (pre-2012 careers) are rated 84-99 among the legends of their position from Wikidata numbers:
 *   major individual awards, club goals per game, total goals, caps, club appearances, and global standing
 *   (how many Wikipedia language editions have an article on him).
 *
 * Usage:  node scripts/football/build-players.mjs [--refresh] [--offline] [--refresh-legends] [--top]
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { buildFootballCharacter } from './traits-defaults.mjs';
import { awardsScore, careerFromWikidata, fetchLegends } from './legends.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const RAW = path.join(ROOT, 'data-raw', 'football');
const OUT = path.join(ROOT, 'public', 'data', 'football', 'players.json');
const TRAITS = path.join(ROOT, 'data', 'football', 'traits.json');
const OVERRIDES = path.join(ROOT, 'data', 'football', 'overrides.json');
const STARS = path.join(ROOT, 'data', 'football', 'stars.json');
const LEGENDS = path.join(ROOT, 'data', 'football', 'legends.json');
const LEGENDS_CACHE = path.join(RAW, 'legends-wikidata.json');
const BASE_URL = 'https://pub-e682421888d945d684bcae8890b0ec20.r2.dev/data/';
const TABLES = ['players', 'appearances', 'games', 'competitions', 'clubs', 'player_valuations'];
const args = new Set(process.argv.slice(2));
const log = (...a) => console.log('[football-data]', ...a);

/** Competition strength (1.0 = Premier League). Anything not listed falls back by type. */
export const STRENGTH = {
  GB1: 1.0, ES1: 0.97, L1: 0.94, IT1: 0.94, FR1: 0.88,
  CL: 1.12, EL: 0.92, UCOL: 0.78, USC: 1.0, CLQ: 0.6, ELQ: 0.55, ECLQ: 0.5,
  FIWC: 1.08, EURO: 1.04, COPA: 1.0, AFCN: 0.85, AFAC: 0.72,
  PO1: 0.8, NL1: 0.78, BRA1: 0.8, BE1: 0.74, TR1: 0.72, RU1: 0.72, ARG1: 0.74, MEX1: 0.7, SA1: 0.68,
  MLS1: 0.66, UKR1: 0.66, A1: 0.66, SC1: 0.64, C1: 0.64, GR1: 0.64, DK1: 0.62, JAP1: 0.62, KR1: 0.6,
  TS1: 0.6, PL1: 0.6, RSK1: 0.6, SER1: 0.58, NO1: 0.58, SE1: 0.58, RO1: 0.56, AUS1: 0.56,
  FAC: 0.75, CDR: 0.75, DFB: 0.75, CIT: 0.75, GBCS: 0.8, SUC: 0.8, SCI: 0.8, DFL: 0.8, FRCH: 0.75,
};
const strength = (id, type) => STRENGTH[id] ?? (type === 'domestic_cup' ? 0.55 : type === 'other' ? 0.5 : 0.55);
const BIG5 = new Set(['GB1', 'ES1', 'L1', 'IT1', 'FR1']);
const ROLE = { Goalkeeper: 'GK', Defender: 'DEF', Midfield: 'MID', Attack: 'FWD' };
const ROLES = ['GK', 'DEF', 'MID', 'FWD'];
const MIX = {
  FWD: { career: 0.25, peak: 0.3, value: 0.35, pedigree: 0.1 },
  MID: { career: 0.25, peak: 0.3, value: 0.35, pedigree: 0.1 },
  DEF: { career: 0.2, peak: 0.2, value: 0.45, pedigree: 0.15 },
  GK: { career: 0.2, peak: 0.2, value: 0.45, pedigree: 0.15 },
};
const LEGEND_W = {
  FWD: { gpg: 0.25, goals: 0.15, awards: 0.25, caps: 0.1, fame: 0.25 },
  MID: { awards: 0.3, goals: 0.15, gpg: 0.1, caps: 0.1, apps: 0.05, fame: 0.3 },
  DEF: { awards: 0.3, caps: 0.25, apps: 0.15, fame: 0.3 },
  GK: { awards: 0.3, caps: 0.25, apps: 0.15, fame: 0.3 },
};

async function ensure(t) {
  const p = path.join(RAW, `${t}.csv.gz`);
  if (fs.existsSync(p) && !args.has('--refresh')) return p;
  if (args.has('--offline')) throw new Error(`Missing ${p} and --offline was given`);
  fs.mkdirSync(RAW, { recursive: true });
  log('downloading', t);
  const res = await fetch(BASE_URL + `${t}.csv.gz`);
  if (!res.ok) throw new Error(`Download failed ${res.status} for ${t}`);
  fs.writeFileSync(p, Buffer.from(await res.arrayBuffer()));
  return p;
}

function parseLine(line) {
  const out = []; let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

async function eachRow(file, fn) {
  const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity });
  let head = null;
  for await (const line of rl) {
    if (!line) continue;
    const row = parseLine(line);
    if (!head) { head = row; continue; }
    const o = {}; head.forEach((h, i) => { o[h] = row[i]; });
    fn(o);
  }
}

function percentileFn(values) {
  const s = [...values].sort((a, b) => a - b);
  return v => {
    if (!s.length) return 50;
    let lo = 0, hi = s.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (s[m] < v) lo = m + 1; else hi = m; }
    let hi2 = lo; while (hi2 < s.length && s[hi2] === v) hi2++;
    return 100 * ((lo + hi2) / 2) / s.length;
  };
}
const r1 = x => Math.round(x * 10) / 10;
const r2 = x => Math.round(x * 100) / 100;
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ı/g, 'i').replace(/ø/g, 'o').replace(/ł/g, 'l')
  .toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
const blankSeason = () => ({ wMin: 0, wGoals: 0, wAssists: 0, wCs: 0, wStartW: 0, wConc: 0, starts: 0, wPts: 0, ptsGames: 0 });

async function main() {
  const files = {};
  for (const t of TABLES) files[t] = await ensure(t);

  const comps = {};
  await eachRow(files.competitions, c => { comps[c.competition_id] = { name: c.name, type: c.type, sub: c.sub_type, country: c.country_name }; });
  const clubs = {};
  await eachRow(files.clubs, c => { clubs[c.club_id] = c.name; });
  const games = new Map();
  await eachRow(files.games, g => {
    games.set(g.game_id, { comp: g.competition_id, home: g.home_club_id, away: g.away_club_id, hg: +g.home_club_goals, ag: +g.away_club_goals, season: +g.season });
  });
  log(`games: ${games.size}`);

  // ---- every appearance: career totals, per-season totals (for the peak window) and competition splits
  const agg = new Map();
  const A = id => {
    let a = agg.get(id);
    if (!a) {
      a = { apps: 0, starts: 0, min: 0, wMin: 0, goals: 0, assists: 0, wGoals: 0, wAssists: 0, yellow: 0, red: 0,
        csStarts: 0, wCs: 0, concStarts: 0, wConc: 0, wStartW: 0, pts: 0, wPts: 0, ptsGames: 0, wPtsW: 0,
        seasons: new Set(), bySeason: {}, clubs: {}, last: '', first: '', big5Min: 0, clWMin: 0,
        split: { big5: { apps: 0, min: 0, goals: 0, assists: 0 }, cl: { apps: 0, min: 0, goals: 0, assists: 0 }, intl: { apps: 0, min: 0, goals: 0, assists: 0 } } };
      agg.set(id, a);
    }
    return a;
  };
  let rows = 0;
  await eachRow(files.appearances, r => {
    rows++;
    const g = games.get(r.game_id); if (!g) return;
    const comp = comps[g.comp] || {};
    const W = strength(g.comp, comp.type);
    const min = +r.minutes_played || 0;
    const a = A(r.player_id);
    const s = (a.bySeason[g.season] ||= blankSeason());
    const goals = +r.goals || 0, assists = +r.assists || 0;
    a.apps++; a.min += min; a.wMin += min * W; s.wMin += min * W;
    a.goals += goals; a.assists += assists; a.wGoals += goals * W; a.wAssists += assists * W;
    s.wGoals += goals * W; s.wAssists += assists * W;
    a.yellow += +r.yellow_cards || 0; a.red += +r.red_cards || 0;
    a.seasons.add(g.season);
    if (!a.last || r.date > a.last) a.last = r.date;
    if (!a.first || r.date < a.first) a.first = r.date;
    if (r.player_club_id) a.clubs[r.player_club_id] = (a.clubs[r.player_club_id] || 0) + 1;
    const home = r.player_club_id === g.home;
    const scored = home ? g.hg : g.ag, conceded = home ? g.ag : g.hg;
    if (min >= 45 && Number.isFinite(scored)) {
      const p = scored > conceded ? 3 : scored === conceded ? 1 : 0;
      a.pts += p; a.wPts += p * W; a.ptsGames++; a.wPtsW += W;
      s.wPts += p * W; s.ptsGames++;
    }
    if (min >= 60 && Number.isFinite(conceded)) {
      a.starts++; a.concStarts += conceded; a.wConc += conceded / W; a.wStartW += W;
      s.starts++; s.wConc += conceded / W; s.wStartW += W;
      if (conceded === 0) { a.csStarts++; a.wCs += W; s.wCs += W; }
    }
    const sp = BIG5.has(g.comp) ? a.split.big5 : g.comp === 'CL' ? a.split.cl : comp.type === 'national_team_competition' ? a.split.intl : null;
    if (BIG5.has(g.comp)) a.big5Min += min;
    if (g.comp === 'CL') a.clWMin += min;
    if (sp) { sp.apps++; sp.min += min; sp.goals += goals; sp.assists += assists; }
  });
  log(`appearances: ${rows}, players with minutes: ${agg.size}`);

  // ---- market value, era-adjusted: value / the 100th-highest valuation of the same calendar year
  const yearMax = new Map(); // player -> {year: max value}
  await eachRow(files.player_valuations, v => {
    const y = +String(v.date).slice(0, 4), val = +v.market_value_in_eur;
    if (!(y >= 2004) || !val) return;
    let m = yearMax.get(v.player_id); if (!m) { m = {}; yearMax.set(v.player_id, m); }
    if (!m[y] || val > m[y]) m[y] = val;
  });
  const byYear = {};
  for (const m of yearMax.values()) for (const [y, val] of Object.entries(m)) (byYear[y] ||= []).push(val);
  const ref = {};
  for (const [y, list] of Object.entries(byYear)) { list.sort((a, b) => b - a); ref[y] = list[Math.min(99, list.length - 1)]; }
  const valueOf = id => {
    const m = yearMax.get(id); if (!m) return null;
    const rels = Object.entries(m).map(([y, val]) => ({ y: +y, rel: val / ref[y], val })).sort((a, b) => b.rel - a.rel);
    const top = rels.slice(0, 2);
    return { peakRel: top.reduce((s, x) => s + x.rel, 0) / top.length, peakYear: top[0].y, peakVal: top[0].val };
  };
  log(`valuations: ${yearMax.size} players, 100th-highest value 2015 €${(ref[2015] / 1e6).toFixed(0)}M, 2025 €${(ref[2025] / 1e6).toFixed(0)}M`);

  const traits = fs.existsSync(TRAITS) ? JSON.parse(fs.readFileSync(TRAITS, 'utf8')) : {};
  const overrides = fs.existsSync(OVERRIDES) ? JSON.parse(fs.readFileSync(OVERRIDES, 'utf8')) : {};
  delete traits._comment; delete overrides._comment;
  const traitsByName = Object.fromEntries(Object.entries(traits).map(([k, v]) => [norm(k), v]));
  const stars = new Set((fs.existsSync(STARS) ? JSON.parse(fs.readFileSync(STARS, 'utf8')).stars : []).map(s => String(s.tmId)));

  // ---- pool: real top-level careers, long careers elsewhere, high-value players with real minutes, and the must-haves
  const pool = [];
  await eachRow(files.players, p => {
    const a = agg.get(p.player_id); if (!a) return;
    const role = ROLE[p.position]; if (!role) return;
    const curated = !!traitsByName[norm(p.name)];
    const v = valueOf(p.player_id);
    const ok = (a.big5Min >= 7000 && a.wMin >= 7000) || a.wMin >= 22000 || (curated && a.wMin >= 1500)
      || (v && v.peakRel >= 0.4 && a.wMin >= 2500) || stars.has(p.player_id);
    if (!ok) return;
    pool.push({ p, a, role, v });
  });
  const missingStars = [...stars].filter(id => !pool.some(x => x.p.player_id === id));
  log(`pool: ${pool.length} players${missingStars.length ? ` - WARNING stars not in pool: ${missingStars.join(', ')}` : ''}`);

  // ---- career metrics (league-weighted, small samples shrunk to the position mean)
  for (const x of pool) {
    const { a } = x;
    const n90 = a.wMin / 90;
    x.m = {
      g90: a.wGoals / Math.max(1, n90), a90: a.wAssists / Math.max(1, n90),
      csRate: a.starts ? a.wCs / Math.max(1, a.wStartW) : 0,
      concAdj: a.starts ? a.wConc / a.starts : 2,
      ppg: a.ptsGames ? a.wPts / a.ptsGames : 0,
      wMin: a.wMin, wGoals: a.wGoals, wAssists: a.wAssists,
    };
  }
  const byRole = r => pool.filter(x => x.role === r);
  const means = {};
  for (const r of ROLES) {
    const g = byRole(r);
    means[r] = { g90: g.reduce((s, x) => s + x.m.g90, 0) / g.length, a90: g.reduce((s, x) => s + x.m.a90, 0) / g.length };
  }
  const shrink = (role, raw) => {
    const mu = means[role], k = 12, ks = 15, n90 = raw.wMin / 90, st = raw.starts;
    return {
      g90s: (raw.g90 * n90 + mu.g90 * k) / (n90 + k), a90s: (raw.a90 * n90 + mu.a90 * k) / (n90 + k),
      csS: (raw.csRate * st + 0.3 * ks) / (st + ks), concS: (raw.concAdj * st + 1.3 * ks) / (st + ks),
    };
  };
  for (const x of pool) Object.assign(x.m, shrink(x.role, { ...x.m, starts: x.a.starts }));
  const P = {};
  for (const r of ROLES) {
    const g = byRole(r);
    P[r] = {
      g90: percentileFn(g.map(x => x.m.g90s)), a90: percentileFn(g.map(x => x.m.a90s)),
      goals: percentileFn(g.map(x => x.m.wGoals)), assists: percentileFn(g.map(x => x.m.wAssists)),
      cs: percentileFn(g.map(x => x.m.csS)), conc: percentileFn(g.map(x => -x.m.concS)),
      ppg: percentileFn(g.map(x => x.m.ppg)), min: percentileFn(g.map(x => x.m.wMin)),
      value: percentileFn(g.map(x => x.v?.peakRel ?? 0)),
      cl: percentileFn(g.map(x => x.a.clWMin)), caps: percentileFn(g.map(x => +x.p.international_caps || 0)),
    };
  }
  const W = {
    FWD: { attacking: 0.5, creativity: 0.18, winning: 0.17, experience: 0.15, defending: 0 },
    MID: { attacking: 0.25, creativity: 0.32, winning: 0.18, experience: 0.13, defending: 0.12 },
    DEF: { attacking: 0.06, creativity: 0.1, winning: 0.2, experience: 0.18, defending: 0.46 },
    GK: { attacking: 0, creativity: 0, winning: 0.22, experience: 0.18, defending: 0.6 },
  };
  const weightsFor = x => {
    // finer weights by sub-position: holding midfielders are judged on defence + winning, wingers on creating too
    const sub = x.p.sub_position || '';
    return /Defensive Midfield/.test(sub) ? { attacking: 0.08, creativity: 0.14, winning: 0.26, experience: 0.17, defending: 0.35 }
      : /Winger/.test(sub) ? { attacking: 0.36, creativity: 0.32, winning: 0.17, experience: 0.15, defending: 0 }
      : /Attacking Midfield/.test(sub) ? { attacking: 0.32, creativity: 0.36, winning: 0.17, experience: 0.15, defending: 0 }
      : /(Left|Right)-Back/.test(sub) ? { attacking: 0.05, creativity: 0.17, winning: 0.2, experience: 0.16, defending: 0.42 }
      : W[x.role];
  };
  for (const x of pool) {
    const p = P[x.role], m = x.m;
    x.c = {
      attacking: 0.65 * p.g90(m.g90s) + 0.35 * p.goals(m.wGoals),
      creativity: 0.65 * p.a90(m.a90s) + 0.35 * p.assists(m.wAssists),
      defending: 0.5 * p.cs(m.csS) + 0.5 * p.conc(-m.concS),
      winning: p.ppg(m.ppg),
      experience: p.min(m.wMin),
    };
    x.weights = weightsFor(x);
    x.career = Object.entries(x.weights).reduce((s, [k, w]) => s + w * x.c[k], 0);

    // ---- peak: best window of up to three consecutive seasons (rates only - the prime, not the volume)
    const rateW = { ...x.weights, experience: 0 };
    const tot = Object.values(rateW).reduce((s, w) => s + w, 0) || 1;
    let best = null;
    const seasons = Object.keys(x.a.bySeason).map(Number).sort((q, w) => q - w);
    for (const s0 of seasons) {
      const win = blankSeason();
      for (let s = s0; s <= s0 + 2; s++) { const S = x.a.bySeason[s]; if (S) for (const k in win) win[k] += S[k]; }
      if (win.wMin < 1500) continue;
      const n90 = win.wMin / 90;
      const sm = shrink(x.role, { wMin: win.wMin, starts: win.starts, g90: win.wGoals / n90, a90: win.wAssists / n90,
        csRate: win.starts ? win.wCs / Math.max(1, win.wStartW) : 0, concAdj: win.starts ? win.wConc / win.starts : 2 });
      const ppg = win.ptsGames ? win.wPts / win.ptsGames : 0;
      const c = { attacking: p.g90(sm.g90s), creativity: p.a90(sm.a90s), defending: 0.5 * p.cs(sm.csS) + 0.5 * p.conc(-sm.concS), winning: p.ppg(ppg), experience: 0 };
      const score = Object.entries(rateW).reduce((s, [k, w]) => s + w * c[k], 0) / tot;
      if (!best || score > best.score) best = { score, from: s0, to: Math.max(...seasons.filter(s => s >= s0 && s <= s0 + 2)), g90: sm.g90s, a90: sm.a90s };
    }
    x.peak = best ? best.score : x.career;
    x.peakInfo = best;
    x.value = x.v ? p.value(x.v.peakRel) : 25;
    x.pedigree = 0.5 * p.cl(x.a.clWMin) + 0.5 * p.caps(+x.p.international_caps || 0);
    const mix = MIX[x.role];
    x.composite = mix.career * x.career + mix.peak * x.peak + mix.value * x.value + mix.pedigree * x.pedigree;
  }
  // OVR on a bell curve (FIFA-like): 67 + 12 x standard deviations above the position average
  const roleStats = {}, rolePctFn = {};
  for (const r of ROLES) {
    const v = byRole(r).map(x => x.composite);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    roleStats[r] = { mean, sd: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length) || 1 };
    rolePctFn[r] = percentileFn(v);
  }

  const out = [];
  const used = new Set();
  for (const x of pool) {
    const { p, a, role } = x;
    const ov = overrides[p.player_id] || overrides[p.name] || {};
    const ovr = Math.max(30, Math.min(99, Math.round(67 + 12 * (x.composite - roleStats[role].mean) / roleStats[role].sd)));
    const years = [...a.seasons].sort();
    const t = traitsByName[norm(p.name)] || null;
    if (t) used.add(norm(p.name));
    const country = ov.country || p.country_of_citizenship || p.country_of_birth || 'Unknown';
    const lastSeason = +p.last_season || years[years.length - 1];
    const status = ov.status || (lastSeason >= 2025 ? 'active' : 'retired');
    const topClubs = Object.entries(a.clubs).sort((q, w) => w[1] - q[1]).slice(0, 4).map(([id]) => clubs[id]).filter(Boolean);
    const per90 = (v, m) => (m >= 90 ? r2((v * 90) / m) : null);
    const split = s => (s.apps ? { apps: s.apps, min: s.min, goals: s.goals, assists: s.assists, ga90: per90(s.goals + s.assists, s.min) } : null);
    out.push({
      id: p.player_id,
      name: ov.name || p.name,
      short: p.name,
      role,
      subPosition: p.sub_position || null,
      country,
      overseas: false,
      status,
      dob: p.date_of_birth ? p.date_of_birth.slice(0, 10) : null,
      years: [years[0] + 0, lastSeason],
      foot: p.foot || null,
      heightCm: +p.height_in_cm || null,
      famous: !!t || stars.has(p.player_id),
      big5: a.big5Min >= 2500,
      ovr,
      marketValue: +p.market_value_in_eur || null,
      peakValue: +p.highest_market_value_in_eur || null,
      rating: {
        attacking: Math.round(x.c.attacking), creativity: Math.round(x.c.creativity), defending: Math.round(x.c.defending),
        winning: Math.round(x.c.winning), experience: Math.round(x.c.experience),
        career: Math.round(x.career), peak: Math.round(x.peak), value: Math.round(x.value), pedigree: Math.round(x.pedigree),
        mix: MIX[role],
        composite: r1(x.composite), rolePct: Math.round(rolePctFn[role](x.composite)), weights: x.weights,
        detail: {
          g90: r2(x.m.g90s), a90: r2(x.m.a90s), csRate: Math.round(100 * x.m.csS), conc: r2(x.m.concS), ppg: r2(x.m.ppg),
          peakSeasons: x.peakInfo ? [x.peakInfo.from, x.peakInfo.to].filter((v, i, a) => a.indexOf(v) === i).map(y => `${y}/${String(y + 1).slice(2)}`).join(' to ') : null,
          peakG90: x.peakInfo ? r2(x.peakInfo.g90) : null, peakA90: x.peakInfo ? r2(x.peakInfo.a90) : null,
          valueRel: x.v ? r2(x.v.peakRel) : null, valueYear: x.v?.peakYear ?? null, valuePeak: x.v?.peakVal ?? null,
          clMin: a.clWMin, caps: +p.international_caps || 0,
        },
      },
      stats: {
        career: {
          apps: a.apps, starts: a.starts, min: a.min, goals: a.goals, assists: a.assists,
          ga90: per90(a.goals + a.assists, a.min), g90: per90(a.goals, a.min), yellow: a.yellow, red: a.red,
          cleanSheets: a.csStarts, concededPerStart: a.starts ? r2(a.concStarts / a.starts) : null,
          winPct: a.ptsGames ? Math.round((100 * (a.pts / 3)) / a.ptsGames) : null,
          span: `${years[0]}-${lastSeason}`, seasons: a.seasons.size,
          caps: +p.international_caps || null, intlGoals: +p.international_goals || null,
        },
        big5: split(a.split.big5), cl: split(a.split.cl), intl: split(a.split.intl),
      },
      teams: topClubs,
      character: buildFootballCharacter({ id: p.player_id, name: p.name, country, role, foot: p.foot, heightCm: +p.height_in_cm, traits: t }),
      customImage: ov.customImage || t?.customImage || null,
      customModel: ov.customModel || t?.customModel || null,
    });
  }

  // ---- legends: all-time greats rated from their Wikidata career numbers
  const legendList = fs.existsSync(LEGENDS) ? JSON.parse(fs.readFileSync(LEGENDS, 'utf8')).legends : [];
  const legends = await fetchLegends(legendList, LEGENDS_CACHE, { refresh: args.has('--refresh-legends'), offline: args.has('--offline'), log });
  addLegends(out, legends, traitsByName, used);

  const missing = Object.keys(traitsByName).filter(k => !used.has(k));
  if (missing.length) log('WARNING traits with no matching player:', missing.join(', '));
  out.sort((x, y) => y.ovr - x.ovr || y.rating.composite - x.rating.composite);
  const meta = {
    sport: 'football', generatedAt: new Date().toISOString(),
    sources: {
      matches: `transfermarkt-datasets (CC0) - ${rows} player-match rows, ${games.size} games, market value history`,
      legends: `Wikidata (CC0) - career appearances, goals and major awards for ${legends.length} all-time greats`,
      license: 'CC0 1.0 - github.com/dcaribou/transfermarkt-datasets, wikidata.org',
    },
    latestMatch: [...agg.values()].reduce((m, a) => (a.last > m ? a.last : m), ''),
    count: out.length,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ meta, players: out }));
  log(`wrote ${out.length} players -> ${path.relative(ROOT, OUT)} (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB), curated ${used.size}, legends ${legends.length}`);
  if (args.has('--top')) {
    for (const r of ['FWD', 'MID', 'DEF', 'GK']) console.log(r, out.filter(p => p.role === r).slice(0, 16).map(p => `${p.name} ${p.ovr}${p.legend ? 'L' : ''}`).join(', '));
  }
}

// ---------------------------------------------------------------- legends
const COUNTRY_FIX = {
  'Kingdom of the Netherlands': 'Netherlands', 'United Kingdom': 'England', 'Soviet Union': 'Soviet Union', 'Russian Empire': 'Russia',
  "People's Republic of Hungary": 'Hungary', 'Kingdom of Hungary': 'Hungary', 'Czechoslovakia': 'Czechoslovakia', 'Yugoslavia': 'Yugoslavia',
  'West Germany': 'Germany', 'Federal Republic of Germany': 'Germany', 'Second Spanish Republic': 'Spain', 'Kingdom of Italy': 'Italy',
  'Brazilian Empire': 'Brazil', 'Turkey': 'Türkiye', "Côte d'Ivoire": "Cote d'Ivoire",
};
const countryFromTeam = t => (t || '').replace(/ (men's )?national (association )?football team.*$/i, '').replace(/^the /, '').trim();
const cap1 = s => (s ? s[0].toUpperCase() + s.slice(1) : s);
// Wikidata lists several positions in no set order: show the one that matches his role in the game
const POS_RE = { GK: /goalkeeper/i, DEF: /back|defender|sweeper|libero/i, MID: /midfield|playmaker/i, FWD: /forward|striker|winger|centre-forward/i };
const ROLE_LABEL = { GK: 'Goalkeeper', DEF: 'Defender', MID: 'Midfielder', FWD: 'Forward' };

function addLegends(out, legends, traitsByName, used) {
  if (!legends.length) return;
  // numbers per legend
  const rows = legends.map(L => {
    const c = careerFromWikidata(L.wd);
    const aw = awardsScore(L.wd);
    const gpg = (c.goals + 0.25 * 40) / (c.apps + 40); // a few appearances do not make a 1-goal-a-game striker
    return { L, c, aw, m: { gpg, goals: c.goals + c.intlGoals, awards: aw.score, caps: c.caps, apps: c.apps, fame: L.wd.sitelinks || 0 } };
  });
  for (const r of ROLES) {
    const g = rows.filter(x => x.L.role === r);
    if (!g.length) continue;
    const pf = Object.fromEntries(['gpg', 'goals', 'awards', 'caps', 'apps', 'fame'].map(k => [k, percentileFn(g.map(x => x.m[k]))]));
    for (const x of g) {
      x.pct = Object.fromEntries(Object.keys(pf).map(k => [k, pf[k](x.m[k])]));
      x.composite = Object.entries(LEGEND_W[r]).reduce((s, [k, w]) => s + w * x.pct[k], 0);
    }
    const cp = percentileFn(g.map(x => x.composite));
    // 84-99, steep at the top: only the very greatest legends reach 97-99
    for (const x of g) x.ovr = Math.round(84 + 15 * (cp(x.composite) / 100) ** 1.5);
  }
  // rank inside the normal pool, so prices and bots treat a 95 legend like a 95 modern star
  const ovrPct = Object.fromEntries(ROLES.map(r => [r, percentileFn(out.filter(p => p.role === r).map(p => p.ovr))]));
  const byKey = new Map();
  for (const p of out) byKey.set(`${norm(p.name)}|${(p.dob || '').slice(0, 4)}`, p);
  // modern yardsticks for the sub-ratings the team verdict and match engine need (same position, 50+ apps)
  const modern = Object.fromEntries(ROLES.map(r => {
    const g = out.filter(p => p.role === r && p.stats.career.apps >= 50);
    return [r, { gpg: percentileFn(g.map(p => p.stats.career.goals / p.stats.career.apps)), apps: percentileFn(g.map(p => p.stats.career.apps)) }];
  }));
  let merged = 0;
  for (const x of rows) {
    const { L, c, aw } = x;
    const dob = L.wd.dob || null, by = dob ? +dob.slice(0, 4) : L.born;
    const alltime = {
      apps: c.apps, goals: c.goals, gpg: r2(c.apps ? c.goals / c.apps : 0), caps: c.caps, intlGoals: c.intlGoals,
      nationalTeam: c.nationalTeam ? countryFromTeam(c.nationalTeam) : null, clubs: c.clubs.slice(0, 5), span: c.span ? c.span.join('-') : null, awards: aw.list,
    };
    const legend = {
      composite: r1(x.composite), awards: r1(aw.score), weights: LEGEND_W[L.role],
      pct: Object.fromEntries(Object.entries(x.pct).map(([k, v]) => [k, Math.round(v)])), qid: L.qid, sitelinks: L.wd.sitelinks || null,
    };
    // already in the 2012+ data (Messi, Buffon, Ramos...)? keep that record, lift it to the legend rating if higher
    const tm = [by - 1, by, by + 1].map(y => byKey.get(`${norm(L.name)}|${y}`)).find(Boolean)
      || out.find(p => p.role === L.role && norm(p.name) === norm(L.wd.label) && Math.abs(+(p.dob || '0').slice(0, 4) - by) <= 1);
    if (tm) {
      merged++;
      tm.legend = true; tm.famous = true;
      tm.stats.alltime = alltime;
      tm.rating.legend = legend;
      if (x.ovr > tm.ovr) { tm.ovr = x.ovr; tm.rating.rolePct = Math.max(tm.rating.rolePct, Math.round(ovrPct[tm.role](x.ovr))); tm.rating.ovrFrom = 'legend'; }
      if (c.span) tm.years = [Math.min(tm.years[0], c.span[0]), tm.years[1]];
      continue;
    }
    const country = COUNTRY_FIX[L.wd.countries[0]] || L.wd.countries[0] || countryFromTeam(c.nationalTeam) || COUNTRY_FIX[L.wd.citizenships[0]] || L.wd.citizenships[0] || 'Unknown';
    const id = `L${L.qid}`;
    const t = traitsByName[norm(L.name)] || null;
    if (t) used.add(norm(L.name));
    const span = c.span || [L.born + 18, L.born + 35];
    out.push({
      id, name: L.name, short: L.wd.label, role: L.role,
      subPosition: cap1(L.wd.positions.find(s => POS_RE[L.role].test(s)) || ROLE_LABEL[L.role]),
      country: COUNTRY_FIX[country] || country, overseas: false, status: 'retired', legend: true,
      dob, years: [span[0], Math.min(span[1], 2011)], foot: null, heightCm: L.wd.heightCm || null,
      famous: true, big5: true, ovr: x.ovr, marketValue: null, peakValue: null,
      rating: (() => {
        // no minute-by-minute data before 2012: attacking = club goals per game against modern players in his position,
        // experience = club appearances against modern players; the rest falls back to his rank among legends
        const rank = Math.round(ovrPct[L.role](x.ovr));
        return {
          attacking: Math.round(modern[L.role].gpg(c.apps ? c.goals / c.apps : 0)), creativity: rank, defending: L.role === 'GK' || L.role === 'DEF' ? rank : Math.round(rank * 0.6),
          winning: rank, experience: Math.round(modern[L.role].apps(c.apps)), estimated: ['creativity', 'defending', 'winning'],
          composite: r1(x.composite), rolePct: rank, legend,
          detail: { g90: c.apps ? r2(c.goals / c.apps) : 0 },
        };
      })(),
      stats: {
        career: { apps: c.apps, goals: c.goals, assists: null, ga90: null, g90: null, cleanSheets: null, concededPerStart: null, winPct: null,
          span: alltime.span, seasons: null, caps: c.caps || null, intlGoals: c.intlGoals || null, yellow: null, red: null },
        alltime, big5: null, cl: null, intl: null,
      },
      teams: c.clubs.slice(0, 4),
      character: buildFootballCharacter({ id, name: L.name, country, role: L.role, foot: null, heightCm: L.wd.heightCm, traits: t }),
      customImage: t?.customImage || null, customModel: t?.customModel || null,
    });
  }
  log(`legends: ${rows.length} rated (${merged} merged into 2012+ records)`);
}

main().catch(e => { console.error(e); process.exit(1); });
