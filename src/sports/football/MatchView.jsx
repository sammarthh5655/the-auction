// Live football broadcast: scoreboard with the clock and scorers, a pitch with every shot plotted, live
// possession, commentary, match stats, line-ups and a kick-by-kick penalty shootout.
import { useMemo, useState } from 'react';

const SHOTS = new Set(['goal', 'save', 'post', 'block', 'miss']);
const mval = m => (typeof m === 'number' ? m : (() => { const [a, b] = String(m).split('+').map(Number); return a + (b || 0) / 100; })());
const fmtMin = m => `${m}'`;

// ------------------------------------------------------------------ steps
function evDelay(e) {
  switch (e.type) {
    case 'goal': return 3000;
    case 'penalty': return 1500;
    case 'red': return 1900;
    case 'yellow': return 900;
    case 'save': case 'post': case 'miss': return e.big ? 1500 : 750;
    case 'block': return 650;
    case 'corner': return 380;
    case 'ko': return 1500;
    case 'ht': case 'ft': case 'aet': return 2300;
    default: return 500;
  }
}
function evFlash(e, teams, sides) {
  const t = sides[e.team];
  if (e.type === 'goal') return { big: 'GOAL!', sub: `${e.player}${e.kind === 'pen' ? ' (pen)' : ''}${e.assist ? ` · assist ${e.assist}` : ''}`, tone: 'team', color: t && teams[t.id]?.color };
  if (e.type === 'red') return { big: 'RED CARD', sub: e.player, tone: 'red' };
  if (e.type === 'penalty') return { big: 'PENALTY!', sub: t && teams[t.id]?.name, tone: 'gold' };
  if (e.type === 'post') return { big: 'OFF THE WOODWORK!', sub: e.player, tone: 'white' };
  if (e.type === 'save' && e.big) return { big: 'WHAT A SAVE!', sub: '', tone: 'blue' };
  return null;
}
function evSound(e) {
  if (e.type === 'goal') return [['goal']];
  if (e.type === 'ko') return [['whistle', 1]];
  if (e.type === 'ht') return [['whistle', 2]];
  if (e.type === 'ft' || e.type === 'aet') return [['whistle', 3]];
  if (e.type === 'red' || e.type === 'penalty') return [['whistle', 1], ['crowd', true]];
  if ((e.type === 'save' || e.type === 'miss') && e.big) return [['groan']];
  if (e.type === 'post') return [['crowd', true]];
  return null;
}

export function buildSteps(m, { teams, sides }) {
  const steps = [];
  let prev = 0;
  m.events.forEach((e, i) => {
    const cur = mval(e.min);
    // tick the clock through quiet minutes
    for (let t = Math.floor(prev) + 1; t < Math.floor(cur); t++) steps.push({ kind: 'tick', ev: i - 1, clock: t, delay: 120 });
    prev = Math.max(prev, cur);
    steps.push({ kind: 'event', type: e.type, ev: i, clock: e.min, delay: evDelay(e), flash: evFlash(e, teams, sides), sound: evSound(e) });
  });
  if (m.shootout) {
    steps.push({ kind: 'so-start', ev: m.events.length - 1, clock: 'PENS', delay: 1800, sound: [['crowd', false]] });
    m.shootout.kicks.forEach((k, i) => steps.push({ kind: 'kick', ev: m.events.length - 1, kick: i, clock: 'PENS', delay: 1500, sound: k.scored ? [['crowd', false]] : [['groan']],
      flash: i === m.shootout.kicks.length - 1 ? { big: k.scored ? 'SCORES!' : 'SAVED!', sub: k.player, tone: 'gold' } : null }));
  }
  steps.push({ kind: 'result', ev: m.events.length - 1, kick: m.shootout ? m.shootout.kicks.length - 1 : -1, clock: m.shootout ? 'PENS' : m.extraTime ? 'AET' : 'FT', delay: 0, sound: [['win']],
    flash: m.winner ? { big: teams[m.winner]?.name, sub: 'WIN!', tone: 'team', color: teams[m.winner]?.color } : { big: 'DRAW', sub: `${m.scoreA}-${m.scoreB}`, tone: 'white' } });
  return steps;
}

export function marks(steps) {
  const out = [];
  const ht = steps.findIndex(s => s.type === 'ht');
  if (ht > 0) out.push({ label: 'Half-time', idx: ht });
  const ft = steps.findIndex(s => s.type === 'ft');
  if (ft > 0) out.push({ label: 'Full-time', idx: ft });
  const so = steps.findIndex(s => s.kind === 'so-start');
  if (so > 0) out.push({ label: 'Penalties', idx: so });
  return out;
}

// ------------------------------------------------------------------ view
export default function FootballMatchView({ match: m, steps, idx, step, teams, sides, done }) {
  const [tab, setTab] = useState('live');
  const evIdx = step?.ev ?? -1;
  const evs = useMemo(() => m.events.slice(0, evIdx + 1), [m, evIdx]);
  const lastE = evs[evs.length - 1];
  const score = lastE?.score || [0, 0];
  const st = lastE?.stats || [{}, {}];
  const [A, B] = sides;
  const tA = teams[A.id], tB = teams[B.id];
  const clock = step?.clock ?? 0;
  const goalsBy = t => evs.filter(e => e.type === 'goal' && e.team === t);
  const redsBy = t => evs.filter(e => e.type === 'red' && e.team === t);
  const shots = evs.filter(e => SHOTS.has(e.type) && e.x != null);
  // the ball sits where the last action was; back on the centre spot after a quiet spell or a restart
  const ballAt = evs.slice(-3).reverse().find(e => e.x != null && !['ht', 'ft', 'aet', 'ko'].includes(lastE?.type));
  const kicks = m.shootout && (step?.kind === 'kick' || step?.kind === 'result') ? m.shootout.kicks.slice(0, (step.kick ?? -1) + 1) : [];
  const pens = kicks.length ? kicks[kicks.length - 1].score : null;
  const clockLabel = typeof clock === 'number' ? fmtMin(clock) : /\+/.test(String(clock)) ? `${clock}'` : clock;
  const period = lastE?.type === 'ht' ? 'HT' : null;

  const feed = useMemo(() => {
    const out = evs.map((e, i) => ({ key: `e${i}`, min: e.min, cls: e.type + (e.big ? ' big' : ''), team: e.team, text: e.text }));
    if (m.shootout) kicks.forEach((k, i) => out.push({ key: `k${i}`, min: 'PEN', cls: k.scored ? 'goal' : 'miss', team: k.team, text: `${k.text} (${k.score[0]}-${k.score[1]})` }));
    if (done) out.push({ key: 'res', min: '', cls: 'result', text: m.winner ? `${teams[m.winner].name} win${m.detail && m.detail !== 'Draw' ? ` - ${m.detail}` : ''}. ${m.potm ? `Player of the match: ${m.potm.name}.` : ''}` : `It ends all square. ${m.potm ? `Player of the match: ${m.potm.name}.` : ''}` });
    return out.reverse();
  }, [evs, kicks, done, m, teams]);

  const scorerLine = t => {
    const by = {};
    for (const g of goalsBy(t)) (by[g.player] ||= []).push(`${g.min}'${g.kind === 'pen' ? ' (p)' : ''}`);
    return Object.entries(by).map(([n, ms]) => `${n} ${ms.join(', ')}`);
  };

  return (
    <div className="fmv">
      <div className="fmv-board">
        <div className="side" style={{ '--tc': tA.color }}>
          <div className="nm">{tA.name}</div>
          <div className="scorers">{scorerLine(0).map(s => <div key={s}>⚽ {s}</div>)}{redsBy(0).map(r => <div key={r.player}>🟥 {r.player}</div>)}</div>
        </div>
        <div className="mid">
          <div className="score"><span>{score[0]}</span><i>-</i><span>{score[1]}</span></div>
          {pens && <div className="pens">({pens[0]}-{pens[1]} pens)</div>}
          <div className={`clock ${done ? 'ft' : ''}`}>{done ? (m.shootout ? 'PENS' : m.extraTime ? 'AET' : 'FT') : period || clockLabel}</div>
        </div>
        <div className="side r" style={{ '--tc': tB.color }}>
          <div className="nm">{tB.name}</div>
          <div className="scorers">{scorerLine(1).map(s => <div key={s}>{s} ⚽</div>)}{redsBy(1).map(r => <div key={r.player}>{r.player} 🟥</div>)}</div>
        </div>
      </div>

      <div className="fmv-grid">
      <div className="fmv-left">
      <Pitch shots={shots} ballAt={ballAt} tA={tA} tB={tB} latest={lastE} />
      <div className="poss">
        <span style={{ color: tA.color }}>{st[0].poss ?? 50}%</span>
        <div className="bar"><i style={{ width: `${st[0].poss ?? 50}%`, background: tA.color }} /><i style={{ width: `${100 - (st[0].poss ?? 50)}%`, background: tB.color }} /></div>
        <span style={{ color: tB.color }}>{100 - (st[0].poss ?? 50)}%</span>
        <div className="lbl">Possession</div>
      </div>

      {m.shootout && kicks.length > 0 && (
        <div className="shootout">
          {[0, 1].map(t => (
            <div key={t} className="row" style={{ gap: 8, alignItems: 'center' }}>
              <span className="nm" style={{ color: (t ? tB : tA).color }}>{(t ? tB : tA).name}</span>
              <span className="kicks">{kicks.filter(k => k.team === t).map((k, i) => <i key={i} className={k.scored ? 'in' : 'out'} title={k.player}>{k.scored ? '✓' : '✗'}</i>)}</span>
            </div>
          ))}
        </div>
      )}

      {done && (
        <div className="cmv-result" style={{ '--tc': m.winner ? teams[m.winner]?.color : '#aaa' }}>
          <div className="w">{m.winner ? `${teams[m.winner].name} win ${Math.max(+m.scoreA, +m.scoreB)}-${Math.min(+m.scoreA, +m.scoreB)}${m.detail && m.detail !== 'Draw' ? ` · ${m.detail}` : ''}` : `Draw ${m.scoreA}-${m.scoreB}`}</div>
          {m.potm && <div className="potm">🏅 Player of the match: <b>{m.potm.name}</b></div>}
        </div>
      )}

      </div>
      <div className="fmv-right">
      <div className="mv-tabs" style={{ marginTop: 0 }}>
        {[['live', 'Commentary'], ['stats', 'Stats'], ['xi', 'Line-ups']].map(([key, l]) => <button key={key} className={`chip ${tab === key ? 'on' : ''}`} onClick={() => setTab(key)}>{l}</button>)}
      </div>
      {tab === 'live' && (
        <div className="feed">
          {feed.map(f => (
            <div key={f.key} className={`fe ${f.cls}`} style={f.team != null ? { '--tc': (f.team ? tB : tA).color } : undefined}>
              <span className="lb">{f.min !== '' && f.min != null ? (typeof f.min === 'number' || /\+/.test(String(f.min)) ? `${f.min}'` : f.min) : ''}</span>
              <span className="tx">{f.text}</span>
            </div>
          ))}
        </div>
      )}
      {tab === 'stats' && (
        <div className="fstats">
          {[['Possession', 'poss', '%'], ['Shots', 'shots'], ['On target', 'onTarget'], ['Expected goals (xG)', 'xg'], ['Corners', 'corners'], ['Saves', 'saves'], ['Fouls', 'fouls'], ['Yellow cards', 'yellow'], ['Red cards', 'red']].map(([l, k, u]) => {
            const a = st[0][k] ?? 0, b = st[1][k] ?? 0, tot = (+a + +b) || 1;
            return (
              <div key={k} className="fs">
                <span className={`v ${+a > +b ? 'win' : ''}`}>{a}{u || ''}</span>
                <div className="mid"><div className="l">{l}</div><div className="bar"><i style={{ width: `${(a / tot) * 100}%`, background: tA.color }} /><i style={{ width: `${(b / tot) * 100}%`, background: tB.color }} /></div></div>
                <span className={`v ${+b > +a ? 'win' : ''}`}>{b}{u || ''}</span>
              </div>
            );
          })}
        </div>
      )}
      {tab === 'xi' && (
        <div className="grid2">
          {[A, B].map((S, t) => (
            <div key={S.id}>
              <div style={{ color: teams[S.id].color, fontFamily: 'var(--cond)', fontWeight: 800, fontSize: 18, marginBottom: 6 }}>{teams[S.id].name}</div>
              {['GK', 'DEF', 'MID', 'FWD'].map(r => S.xi.filter(p => p.role === r).map(p => {
                const g = evs.filter(e => e.type === 'goal' && e.playerId === p.id).length;
                const as = evs.filter(e => e.type === 'goal' && e.assist === p.name && e.team === t).length;
                const y = evs.filter(e => e.type === 'yellow' && e.playerId === p.id).length;
                const red = evs.some(e => e.type === 'red' && e.playerId === p.id);
                return (
                  <div key={p.id} className="xi-row">
                    <span className="pos">{r}</span><span className="n">{p.name}</span><span className="o num">{p.ovr}</span>
                    <span className="ic">{'⚽'.repeat(g)}{'🅰️'.repeat(as)}{y ? '🟨' : ''}{red ? '🟥' : ''}{m.potm?.id === p.id && done ? '🏅' : ''}</span>
                  </div>
                );
              }))}
            </div>
          ))}
        </div>
      )}
      </div>
      </div>
    </div>
  );
}

function Pitch({ shots, ballAt, tA, tB, latest }) {
  const Y = y => y * 0.64;
  const bx = ballAt ? ballAt.x : 50, by = ballAt ? Y(ballAt.y) : 32;
  return (
    <div className="pitch">
      <svg viewBox="0 0 100 64" role="img" aria-label="Shot map">
        {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(i => <rect key={i} x={i * 10} y="0" width="10" height="64" className={i % 2 ? 'g1' : 'g2'} />)}
        <g className="ln">
          <rect x="1" y="1" width="98" height="62" />
          <line x1="50" y1="1" x2="50" y2="63" />
          <circle cx="50" cy="32" r="8" />
          <rect x="1" y="14" width="15" height="36" /><rect x="84" y="14" width="15" height="36" />
          <rect x="1" y="24" width="5" height="16" /><rect x="94" y="24" width="5" height="16" />
          <rect x="-0.6" y="28" width="1.6" height="8" /><rect x="99" y="28" width="1.6" height="8" />
          <circle cx="11" cy="32" r="0.5" className="fill" /><circle cx="89" cy="32" r="0.5" className="fill" />
        </g>
        <text x="25" y="61" className="side-l" style={{ fill: tA.color }}>{tA.name} →</text>
        <text x="75" y="61" className="side-l" textAnchor="middle" style={{ fill: tB.color }}>← {tB.name}</text>
        {shots.map((s, i) => {
          const c = s.team ? tB.color : tA.color;
          const isLast = s === latest;
          if (s.type === 'goal') return <g key={i} className={isLast ? 'pulse' : ''}><circle cx={s.x} cy={Y(s.y)} r="2.4" fill={c} stroke="#ffe08a" strokeWidth="0.7" /><text x={s.x} y={Y(s.y) + 1.2} textAnchor="middle" className="star">★</text></g>;
          return <circle key={i} cx={s.x} cy={Y(s.y)} r={1 + s.xg * 2.2} fill={s.type === 'save' ? c : 'none'} stroke={c} strokeWidth="0.5" opacity={isLast ? 1 : 0.75} className={isLast ? 'pulse' : ''} />;
        })}
        <circle cx={bx} cy={by} r="1.3" className="ball" />
      </svg>
      <div className="legend"><span>★ goal</span><span>● on target</span><span>○ off target / blocked</span><span>bigger = better chance</span></div>
    </div>
  );
}
