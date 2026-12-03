// "The tournament": after the verdict, the auctioned XIs play each other. Every match is simulated up front
// (ball by ball / minute by minute, seeded by the room) so every phone in the room and every share link
// sees the same season. You go through it match by match: watch it live, or get the quick result.
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from './ui.jsx';
import { buildSides, runTournament, standingsFrom } from '../engine/tournament.js';
import { sfx, say } from '../lib/sound.js';

const MatchViewer = lazy(() => import('./MatchViewer.jsx'));

export function useTournament({ teams, lineups, settings, pack, players }) {
  return useMemo(() => {
    if (!pack.simulateMatch || !players?.byId) return null;
    const sides = buildSides(teams, lineups, players, pack, settings);
    if (sides.length < 2 || sides.some(s => !s.xi.length)) return null;
    const seed = settings?.seed ?? sides.map(s => s.name + s.xi.map(p => p.id).join()).join('|');
    const t = runTournament(sides, pack, seed);
    let n = 0;
    t.matches.forEach(m => { if (m.stage === 'League') m.n = ++n; });
    return { ...t, sides, key: `tourney:${pack.id}:${seed}:${sides.map(s => s.name).join('|')}`.slice(0, 200) };
  }, [teams, lineups, settings, pack, players]);
}

const stageName = (m, pack) => (m.stage === 'League' ? `${pack.matchLabel === 'T20' ? 'T20' : 'Match'} ${m.n}` : m.stage);

/** One readable line: "Mumbai beat Delhi by 6 wickets" / "Mumbai 2-1 Delhi". */
function Result({ m, teams, pack, onWatch }) {
  const ta = teams[m.a], tb = teams[m.b];
  const cricket = m.sport === 'cricket';
  // cricket: the team that batted first is listed first
  const [x, y, sx, sy] = cricket && m.batFirst === m.b ? [tb, ta, m.scoreB, m.scoreA] : [ta, tb, m.scoreA, m.scoreB];
  const w = teams[m.winner];
  const headline = cricket ? m.detail
    : m.winner ? `${w.name} ${Math.max(+m.scoreA, +m.scoreB)}-${Math.min(+m.scoreA, +m.scoreB)} ${(m.winner === m.a ? tb : ta).name}${m.detail ? ` (${m.detail})` : ''}`
    : `${ta.name} ${m.scoreA}-${m.scoreB} ${tb.name} - draw`;
  return (
    <div className={`res-row ${m.stage === 'Final' ? 'final' : ''}`}>
      <div className="res-stage">{stageName(m, pack)}</div>
      <div className="res-main">
        <div className="res-head">{headline}</div>
        <div className="res-score">
          <span style={{ color: x.color, fontWeight: m.winner === x.id ? 800 : 500 }}>{x.name} {sx}</span>
          <span className="muted"> · </span>
          <span style={{ color: y.color, fontWeight: m.winner === y.id ? 800 : 500 }}>{y.name} {sy}</span>
        </div>
        {m.potm && <div className="res-potm">🏅 {m.potm.name}{m.highlights?.length ? ` · ${m.highlights.join(' · ')}` : ''}</div>}
      </div>
      <Button size="small" variant="ghost" onClick={onWatch}>▶ Highlights</Button>
    </div>
  );
}

function Table({ rows, teams, pack, finalists }) {
  const football = pack.matchPoints?.win === 3;
  return (
    <table className="league-table">
      <thead><tr><th /><th className="l">Team</th><th>P</th><th>W</th>{football && <th>D</th>}<th>L</th><th>{football ? 'GD' : 'Runs ±'}</th><th>Pts</th></tr></thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.id} className={finalists && i < 2 ? 'q' : ''}>
            <td className="muted">{i + 1}</td>
            <td className="l" style={{ color: teams[r.id].color, fontWeight: 800 }}>{teams[r.id].name}</td>
            <td>{r.p}</td><td>{r.w}</td>{football && <td>{r.d}</td>}<td>{r.l}</td>
            <td>{r.for - r.against > 0 ? '+' : ''}{r.for - r.against}</td>
            <td className="pts">{r.pts}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const load = key => { try { return Math.max(0, parseInt(localStorage.getItem(key) || '0', 10) || 0); } catch { return 0; } };
const save = (key, n) => { try { localStorage.setItem(key, String(n)); } catch { /* private mode */ } };

export default function Tournament({ teams, lineups, settings, pack, players, verdictWinner }) {
  const t = useTournament({ teams, lineups, settings, pack, players });
  const [played, setPlayedState] = useState(0);
  const [watching, setWatching] = useState(null); // index into t.matches
  useEffect(() => { if (t) setPlayedState(Math.min(t.matches.length, load(t.key))); }, [t]);
  const setPlayed = useCallback(n => { setPlayedState(n); if (t) save(t.key, n); }, [t]);
  const total = t?.matches.length || 0;
  const done = t && played >= total;
  const revealed = useMemo(() => (t ? t.matches.slice(0, played) : []), [t, played]);
  const table = useMemo(() => (t && t.format === 'league' ? standingsFrom(revealed, t.sides, pack) : []), [t, revealed, pack]);
  const onDone = useCallback(() => {
    if (watching == null || !t) return;
    if (watching === played) {
      setPlayed(played + 1);
      if (played + 1 >= total) setTimeout(() => { sfx.win(); say(`${teams[t.champion].name} are the champions!`); }, 400);
    }
  }, [watching, played, total, t, setPlayed, teams]);
  if (!t) return null;

  const champ = teams[t.champion];
  const next = !done ? t.matches[played] : null;
  const leagueTotal = t.matches.filter(m => m.stage === 'League').length;
  const leagueDone = revealed.filter(m => m.stage === 'League').length === leagueTotal;
  const series = t.format === 'series' ? revealed.reduce((a, m) => ({ ...a, [m.winner]: (a[m.winner] || 0) + 1 }), {}) : null;
  const other = id => Object.keys(teams).find(x => x !== id);
  const fmt = pack.matchLabel === 'T20' ? 'T20' : 'match';
  const intro = t.format === 'series'
    ? `Best of three ${fmt === 'T20' ? 'T20s' : 'matches'} - first to two wins is champion.`
    : `Everyone plays everyone once (${leagueTotal} ${fmt === 'T20' ? 'T20s' : 'matches'}), then the top two meet in the final.`;
  const quick = () => { sfx.click(); setPlayed(played + 1); if (played + 1 >= total) { sfx.win(); say(`${teams[t.champion].name} are the champions!`); } };
  const simToFinal = () => { sfx.click(); const f = t.matches.findIndex(m => m.stage === 'Final'); setPlayed(f > played ? f : total); };
  const watchedSides = m => [t.sides.find(s => s.id === m.a), t.sides.find(s => s.id === m.b)];

  return (
    <div className="panel tourney">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4, flexWrap: 'wrap', gap: 8 }}>
        <h3 style={{ margin: 0 }}>🏟️ The tournament</h3>
        <span className="muted" style={{ fontSize: 13 }}>{played}/{total} played</span>
      </div>
      <p className="muted" style={{ margin: '0 0 14px', lineHeight: 1.5 }}>
        The verdict says who looks best on paper - now they play it out. {intro} Every {pack.id === 'cricket' ? 'ball' : 'minute'} is simulated from the players' real stats, so the better team usually wins… but not always.
      </p>

      {done && champ && (
        <div className="champions" style={{ '--tc': champ.color }}>
          {Array.from({ length: 26 }, (_, i) => (
            <i key={i} className="confetti" style={{ left: `${(i * 37) % 100}%`, background: i % 3 ? champ.color : '#f5c542', animationDelay: `${(i % 7) * 0.12}s`, '--dx': `${((i * 53) % 120) - 60}px`, '--rot': `${(i * 97) % 720}deg` }} />
          ))}
          <div className="kicker">🏆 Champions</div>
          <div className="winner">{champ.name}</div>
          <div className="kicker sub">
            {t.format === 'series' ? `won the series ${t.wins[t.champion]}-${t.wins[other(t.champion)]}` : (t.final.detail || `won the final ${Math.max(+t.final.scoreA, +t.final.scoreB)}-${Math.min(+t.final.scoreA, +t.final.scoreB)}`)}
            {verdictWinner && (verdictWinner === t.champion ? ' · the best team on paper delivered' : ` · ${teams[verdictWinner]?.name} had the best team on paper`)}
          </div>
          <div className="row" style={{ justifyContent: 'center', marginTop: 12, gap: 8 }}>
            <Button size="small" onClick={() => setWatching(total - 1)}>▶ Watch the {t.format === 'series' ? 'decider' : 'final'} again</Button>
            <Button size="small" variant="ghost" onClick={() => setPlayed(0)}>Replay the tournament</Button>
          </div>
        </div>
      )}

      {next && (
        <div className={`next-up ${next.stage === 'Final' ? 'final' : ''}`}>
          <div className="lbl">{next.stage === 'Final' ? '🏆 The final' : played === 0 ? 'First up' : 'Up next'} · {stageName(next, pack)}</div>
          <div className="vs">
            <span style={{ color: teams[next.a].color }}>{teams[next.a].name}</span>
            <i>vs</i>
            <span style={{ color: teams[next.b].color }}>{teams[next.b].name}</span>
          </div>
          <div className="row" style={{ justifyContent: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="primary" size={next.stage === 'Final' ? 'big' : undefined} onClick={() => { sfx.click(); setWatching(played); }}>▶ Watch {next.stage === 'Final' ? 'the final' : 'live'}</Button>
            <Button onClick={quick}>Quick result</Button>
            {t.format === 'league' && !leagueDone && played < leagueTotal - 1 && <Button variant="ghost" onClick={simToFinal}>Sim to the final</Button>}
          </div>
        </div>
      )}

      <div className={t.format === 'league' ? 'tourney-grid' : ''}>
        {t.format === 'league' && (
          <div>
            <div className="hint" style={{ marginBottom: 6 }}>{leagueDone ? 'Final table - top two go to the final' : 'League table'} · {pack.matchPoints?.win ?? 3} pts a win{pack.matchPoints?.win === 3 ? ', 1 a draw' : ''}</div>
            <Table rows={table} teams={teams} pack={pack} finalists={leagueDone} />
          </div>
        )}
        {series && (
          <div className="series-score">
            {t.sides.map(s => <div key={s.id} style={{ color: s.color }}><span>{s.name}</span><b className="num">{series[s.id] || 0}</b></div>)}
          </div>
        )}
        <div className="match-list">
          {revealed.slice().reverse().map(m => {
            const i = t.matches.indexOf(m);
            return <Result key={i} m={m} teams={teams} pack={pack} onWatch={() => setWatching(i)} />;
          })}
          {!revealed.length && <div className="muted" style={{ padding: '8px 2px' }}>No results yet - watch the first match or take the quick result.</div>}
        </div>
      </div>

      {watching != null && (
        <Suspense fallback={null}>
          <MatchViewer match={t.matches[watching]} pack={pack} teams={teams} sides={watchedSides(t.matches[watching])}
            title={`${stageName(t.matches[watching], pack)} · ${teams[t.matches[watching].a].name} vs ${teams[t.matches[watching].b].name}`}
            onClose={() => setWatching(null)} onDone={onDone} />
        </Suspense>
      )}
    </div>
  );
}
