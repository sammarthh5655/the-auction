// "Play the tournament": after the verdict, the auctioned XIs play each other. Results come from the sport
// pack's match simulator, seeded by the room, so every phone in the room (and every share link) sees the
// same season. Matches are revealed one at a time with a live table, then the final and the champions.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from './ui.jsx';
import { buildSides, runTournament, standingsFrom } from '../engine/tournament.js';
import { sfx, say } from '../lib/sound.js';

function MatchCard({ m, teams, pack, latest }) {
  const ta = teams[m.a], tb = teams[m.b];
  const knockout = m.stage !== 'League';
  return (
    <div className={`match-card ${latest ? 'latest' : ''} ${m.stage === 'Final' ? 'final' : ''}`}>
      <div className="match-stage">{m.stage === 'League' ? `${pack.matchLabel || 'Match'} ${m.n}` : m.stage}</div>
      <div className="match-line">
        <span className={`mt ${m.winner === m.a ? 'won' : ''}`} style={{ '--tc': ta.color }}>{ta.name}</span>
        <span className="ms">{m.scoreA}</span>
        <span className="mv">{knockout ? 'v' : '–'}</span>
        <span className="ms">{m.scoreB}</span>
        <span className={`mt r ${m.winner === m.b ? 'won' : ''}`} style={{ '--tc': tb.color }}>{tb.name}</span>
      </div>
      <div className="match-result">{m.detail || (m.winner ? `${teams[m.winner].name} win` : 'Draw')}</div>
      {m.highlights?.length > 0 && <div className="match-hl">{m.highlights.map((h, i) => <div key={i}>{h}</div>)}</div>}
    </div>
  );
}

function Table({ rows, teams, pack, finalists }) {
  const football = pack.matchPoints?.win === 3;
  return (
    <table className="league-table">
      <thead><tr><th /><th className="l">Team</th><th>P</th><th>W</th>{football && <th>D</th>}<th>L</th><th>{football ? 'GD' : '±'}</th><th>Pts</th></tr></thead>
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

export function useTournament({ teams, lineups, settings, pack, players }) {
  return useMemo(() => {
    if (!pack.simulateMatch || !players?.byId) return null;
    const sides = buildSides(teams, lineups, players, pack, settings);
    if (sides.length < 2 || sides.some(s => !s.xi.length)) return null;
    const seed = settings?.seed ?? sides.map(s => s.name + s.xi.map(p => p.id).join()).join('|');
    const t = runTournament(sides, pack, seed);
    let n = 0;
    t.matches.forEach(m => { if (m.stage === 'League') m.n = ++n; });
    return { ...t, sides };
  }, [teams, lineups, settings, pack, players]);
}

export default function Tournament({ teams, lineups, settings, pack, players, verdictWinner }) {
  const t = useTournament({ teams, lineups, settings, pack, players });
  const [shown, setShown] = useState(-1); // -1 = not started
  const timer = useRef(null);
  const total = t?.matches.length || 0;
  const done = shown >= total;
  const step = Math.max(450, Math.min(1500, 18000 / Math.max(1, total)));

  useEffect(() => {
    if (shown < 0 || done) return;
    timer.current = setTimeout(() => {
      const next = shown + 1;
      setShown(next);
      if (next >= total) { sfx.win(); say(`${teams[t.champion].name} are the champions!`); }
      else if (t.matches[next - 1]?.stage === 'Final' || t.matches[next]?.stage === 'Final') sfx.going();
      else sfx.click();
    }, shown === 0 ? 300 : t.matches[shown]?.stage === 'Final' ? 2200 : step);
    return () => clearTimeout(timer.current);
  }, [shown, done, total, step, t, teams]);

  const revealed = useMemo(() => (t ? t.matches.slice(0, Math.max(0, shown)) : []), [t, shown]);
  const table = useMemo(() => (t && t.format === 'league' ? standingsFrom(revealed, t.sides, pack) : []), [t, revealed, pack]);
  if (!t) return null;

  const champ = teams[t.champion];
  const leagueDone = revealed.filter(m => m.stage === 'League').length === t.matches.filter(m => m.stage === 'League').length;
  const series = t.format === 'series' ? revealed.reduce((a, m) => ({ ...a, [m.winner]: (a[m.winner] || 0) + 1 }), {}) : null;
  const ids = Object.keys(teams);
  const howMany = t.format === 'series'
    ? `a best-of-three ${pack.matchLabel === 'T20' ? 'T20 ' : ''}series`
    : `${t.matches.length - 1} league ${pack.matchLabel === 'T20' ? 'T20s' : 'matches'}, then the top two play the final`;

  if (shown < 0) {
    return (
      <div className="panel tourney-start">
        <h3>🏟️ The tournament</h3>
        <p className="muted" style={{ margin: '0 0 14px', lineHeight: 1.5 }}>
          The verdict says who looks best on paper - now let them play. Your {pack.labels?.lineup || 'XI'}s go head to head: {howMany}.
          Every match is simulated from the players' real-stat ratings, so the better team usually wins… but not always.
        </p>
        <Button variant="primary" size="big" onClick={() => { sfx.click(); setShown(0); }}>Play the tournament</Button>
      </div>
    );
  }

  const list = revealed.slice().reverse();
  return (
    <div className="panel tourney">
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>🏟️ The tournament</h3>
        <div className="row" style={{ gap: 8 }}>
          {!done && <span className="muted num">{shown}/{total}</span>}
          {!done ? <Button size="small" onClick={() => { setShown(total); sfx.win(); }}>Skip to the end</Button>
            : <Button size="small" variant="ghost" onClick={() => setShown(0)}>Replay</Button>}
        </div>
      </div>

      {done && champ && (
        <div className="champions" style={{ '--tc': champ.color }}>
          {Array.from({ length: 26 }, (_, i) => (
            <i key={i} className="confetti" style={{ left: `${(i * 37) % 100}%`, background: i % 3 ? champ.color : '#f5c542', animationDelay: `${(i % 7) * 0.12}s`, '--dx': `${((i * 53) % 120) - 60}px`, '--rot': `${(i * 97) % 720}deg` }} />
          ))}
          <div className="kicker">Champions</div>
          <div className="winner">{champ.name}</div>
          <div className="kicker sub">
            {t.format === 'series' ? `won the series ${t.wins[t.champion]}-${t.wins[ids.find(id => id !== t.champion)]}` : `${t.final.detail || 'won the final'}`}
            {verdictWinner && (verdictWinner === t.champion ? ' · the best team on paper delivered' : ` · ${teams[verdictWinner]?.name} had the best team on paper`)}
          </div>
        </div>
      )}

      <div className={t.format === 'league' ? 'tourney-grid' : ''}>
        {t.format === 'league' && (
          <div>
            <div className="hint" style={{ marginBottom: 6 }}>{leagueDone ? 'Final table - top two go to the final' : 'Live table'} · {pack.matchPoints?.win ?? 3} pts a win{pack.matchPoints?.win === 3 ? ', 1 a draw' : ''}</div>
            <Table rows={table} teams={teams} pack={pack} finalists={leagueDone} />
          </div>
        )}
        {series && (
          <div className="series-score">
            {t.sides.map(s => <div key={s.id} style={{ color: s.color }}><span>{s.name}</span><b className="num">{series[s.id] || 0}</b></div>)}
          </div>
        )}
        <div className="match-list">
          {list.map((m, i) => <MatchCard key={`${m.stage}${m.n || ''}`} m={m} teams={teams} pack={pack} latest={i === 0 && !done} />)}
          {!list.length && <div className="muted">First match is starting…</div>}
        </div>
      </div>
    </div>
  );
}
