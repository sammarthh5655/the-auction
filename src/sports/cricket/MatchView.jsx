// Live T20 broadcast: scoreboard, batters at the crease, the bowler, this over, commentary, live scorecard
// and a worm chart. Everything is derived from the match record up to the current step.
import { useMemo, useState } from 'react';
import { oversOf } from './matchSim.js';

const allInnings = m => [...m.innings, ...(m.superOver || [])];
const short = name => { const w = String(name).split(' '); return w.length > 1 ? `${w[0][0]}. ${w.slice(1).join(' ')}` : name; };
const code = name => String(name).split(' ')[0].slice(0, 3).toUpperCase();

// ------------------------------------------------------------------ steps
function delayFor(b, inn) {
  if (b.kind === 'over') return 420;
  let d = b.kind === 'six' ? 1350 : b.kind === 'four' ? 850 : b.kind === 'wicket' ? 1800 : b.kind === 'extra' ? 240 : 110;
  if (b.milestone) d += 1000;
  // a tight finish: slow right down so every ball counts
  if (inn.target != null && b.kind !== 'over') {
    const need = inn.target - b.score[0], left = (inn.legal > 6 ? 120 : 6) - b.legal;
    if (left <= 18 && need > 0 && need <= left * 2.2) d = Math.max(d, b.kind === 'runs' ? 650 : d + 300);
  }
  return d;
}
function flashFor(b, inn) {
  const bat = inn.batting.find(c => c.id === (b.kind === 'wicket' ? b.outId : b.batter));
  if (b.milestone) return { big: b.milestone.m === 100 ? 'HUNDRED!' : 'FIFTY!', sub: `${b.milestone.name} · ${b.milestone.balls} balls`, tone: 'gold' };
  if (b.kind === 'six') return { big: 'SIX!', sub: bat?.name, tone: 'gold' };
  if (b.kind === 'four') return { big: 'FOUR', sub: bat?.name, tone: 'blue' };
  if (b.kind === 'wicket') return { big: b.how === 'runout' ? 'RUN OUT!' : b.how === 'bowled' ? 'BOWLED!' : b.how === 'lbw' ? 'LBW!' : b.how === 'stumped' ? 'STUMPED!' : 'OUT!', sub: `${bat?.name} · ${b.dismissal}`, tone: 'red' };
  return null;
}
function soundFor(b) {
  if (b.kind === 'six') return [['bat'], ['crowd', true]];
  if (b.kind === 'four') return [['bat'], ['crowd', false]];
  if (b.kind === 'wicket') return [['wicket']];
  if (b.milestone) return [['crowd', true]];
  return null;
}

export function buildSteps(m, { teams }) {
  const steps = [];
  const inns = allInnings(m);
  steps.push({ kind: 'toss', inn: 0, i: -1, delay: 2600 });
  inns.forEach((inn, k) => {
    steps.push({ kind: 'start', inn: k, i: -1, delay: k === 1 ? 2400 : 1600 });
    inn.balls.forEach((b, i) => steps.push({ kind: 'ball', inn: k, i, over: b.over, delay: delayFor(b, inn), flash: flashFor(b, inn), sound: soundFor(b) }));
    steps.push({ kind: 'end', inn: k, i: inn.balls.length - 1, delay: 2600, sound: [['crowd', false]] });
  });
  steps.push({ kind: 'result', inn: inns.length - 1, i: inns[inns.length - 1].balls.length - 1, delay: 0, sound: [['win']], flash: { big: `${teams[m.winner]?.name}`, sub: 'WIN!', tone: 'team', color: teams[m.winner]?.color } });
  return steps;
}

export function marks(steps) {
  const out = [];
  const second = steps.findIndex(s => s.kind === 'start' && s.inn === 1);
  if (second > 0) out.push({ label: '2nd innings', idx: second });
  const so = steps.findIndex(s => s.kind === 'start' && s.inn === 2);
  if (so > 0) out.push({ label: 'Super over', idx: so });
  // the last three overs of the chase
  const death = steps.findIndex(s => s.kind === 'ball' && s.inn === 1 && s.over === 17);
  if (death > 0) out.push({ label: 'Last 3 overs', idx: death });
  return out;
}

// ------------------------------------------------------------------ replay to a point
function replay(inn, upto) {
  const card = inn.batting.map(c => ({ id: c.id, name: c.name, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, in: false }));
  const by = Object.fromEntries(card.map(c => [c.id, c]));
  const bname = Object.fromEntries(inn.bowling.map(b => [b.id, b.name]));
  if (card[0]) card[0].in = true;
  if (card[1]) card[1].in = true;
  let next = 2, runs = 0, wkts = 0, legal = 0, extras = 0, cur = null, lastBall = null;
  const bowl = {}, worm = [{ x: 0, y: 0 }], wk = [];
  let part = { runs: 0, balls: 0 };
  for (let i = 0; i <= upto && i < inn.balls.length; i++) {
    const b = inn.balls[i];
    if (b.kind === 'over') {
      worm.push({ x: b.legal / 6, y: b.score[0] });
      if (b.runs === 0 && bowl[b.bowler]) bowl[b.bowler].maidens++;
      lastBall = b; continue;
    }
    const bw = (bowl[b.bowler] ||= { id: b.bowler, name: bname[b.bowler], balls: 0, runs: 0, wkts: 0, maidens: 0 });
    cur = b.bowler;
    const bat = by[b.batter];
    if (b.kind !== 'extra') { legal++; bw.balls++; part.balls++; if (bat) bat.balls++; }
    if (b.kind === 'extra' || b.kind === 'bye') extras += b.runs;
    if (b.kind !== 'bye') bw.runs += b.runs;
    if (b.kind !== 'extra' && b.kind !== 'bye' && bat) { bat.runs += b.runs; if (b.kind === 'four') bat.fours++; if (b.kind === 'six') bat.sixes++; }
    part.runs += b.runs;
    if (b.kind === 'wicket') {
      if (b.how !== 'runout') bw.wkts++;
      if (by[b.outId]) by[b.outId].out = b.dismissal;
      wk.push({ x: b.legal / 6, y: b.score[0], name: by[b.outId]?.name });
      part = { runs: 0, balls: 0 };
      if (card[next]) card[next].in = true;
      next++;
    }
    runs = b.score[0]; wkts = b.score[1]; lastBall = b;
  }
  if (lastBall && lastBall.kind !== 'over') worm.push({ x: legal / 6, y: runs });
  // who is on strike for the next ball
  let striker = null;
  for (let i = upto + 1; i < inn.balls.length; i++) if (inn.balls[i].kind !== 'over') { striker = inn.balls[i].batter; break; }
  const crease = card.filter(c => c.in && !c.out);
  // this over
  const overNo = lastBall ? lastBall.over : 0;
  const thisOver = inn.balls.slice(0, upto + 1).filter(b => b.over === overNo && b.kind !== 'over');
  return { card, bowl: Object.values(bowl), runs, wkts, legal, extras, crease, striker, bowler: cur ? bowl[cur] : null, thisOver, part, worm, wk, overNo, lastBall };
}

const chip = b => b.kind === 'wicket' ? 'W' : b.kind === 'extra' ? (b.extra === 'nb' ? 'nb' : b.runs > 1 ? `${b.runs}wd` : 'wd') : b.kind === 'bye' ? '1b' : b.runs === 0 ? '•' : String(b.runs);
const fig = b => `${oversOf(b.balls)}-${b.maidens}-${b.runs}-${b.wkts}`;

// ------------------------------------------------------------------ view
export default function CricketMatchView({ match: m, steps, idx, step, teams, done }) {
  const [tab, setTab] = useState('live');
  const inns = allInnings(m);
  const k = step?.inn ?? 0;
  const inn = inns[k];
  const upto = step?.kind === 'toss' || step?.kind === 'start' ? -1 : step?.i ?? -1;
  const live = useMemo(() => replay(inn, upto), [inn, upto]);
  const prev = k >= 1 ? replay(inns[k - 1], inns[k - 1].balls.length - 1) : null;
  const batT = teams[inn.team], bowlT = teams[inn.bowlingTeam];
  const isSO = k >= 2;
  const maxBalls = isSO ? 6 : 120;
  const crr = live.legal ? (live.runs / (live.legal / 6)) : 0;
  const need = inn.target != null ? inn.target - live.runs : null;
  const ballsLeft = maxBalls - live.legal;

  const feed = useMemo(() => {
    const out = [];
    for (let s = 0; s <= idx && s < steps.length; s++) {
      const st = steps[s], I = inns[st.inn];
      if (st.kind === 'toss') out.push({ key: s, cls: 'info', text: `${teams[m.toss.winner]?.name} win the toss and choose to ${m.toss.choice} first.` });
      else if (st.kind === 'start') out.push({ key: s, cls: 'info', text: st.inn === 0 ? `${I.teamName} walk out to bat.` : st.inn === 1 ? `${I.teamName} need ${I.target} to win.` : `SUPER OVER! ${I.teamName} bat${I.target ? `, needing ${I.target}` : ' first'}.` });
      else if (st.kind === 'end') out.push({ key: s, cls: 'info big', text: st.inn === 0 ? `End of innings: ${I.teamName} ${I.runs}/${I.wkts} (${oversOf(I.legal)}). Target ${I.runs + 1}.` : `${I.teamName} finish on ${I.runs}/${I.wkts} (${oversOf(I.legal)}).` });
      else if (st.kind === 'result') out.push({ key: s, cls: 'result', text: `${m.detail}.${m.potm ? ` Player of the match: ${m.potm.name}.` : ''}` });
      else {
        const b = I.balls[st.i];
        if (b.kind === 'over') {
          const left = (st.inn >= 2 ? 6 : 120) - b.legal;
          const chase = I.target != null && left > 0 && I.target - b.score[0] > 0 ? ` · need ${I.target - b.score[0]} from ${left}` : '';
          out.push({ key: s, cls: 'over', text: `End of over ${b.over + 1}: ${b.runs} run${b.runs === 1 ? '' : 's'}${b.wkts ? `, ${b.wkts} wkt${b.wkts > 1 ? 's' : ''}` : ''} · ${code(I.teamName)} ${b.score[0]}/${b.score[1]}${chase}` });
        } else out.push({ key: s, cls: b.kind, label: b.label, text: b.text });
      }
    }
    return out.reverse().slice(0, 80);
  }, [idx, steps, inns, teams, m]);

  return (
    <div className="cmv">
      {/* scoreboard */}
      <div className="cmv-board" style={{ '--tc': batT?.color }}>
        <div className="cmv-team">
          <span className="dot" />
          <div>
            <div className="nm">{batT?.name}{isSO && <span className="tag">SUPER OVER</span>}</div>
            <div className="sc"><b>{live.runs}/{live.wkts}</b> <span className="ov">({oversOf(live.legal)}{isSO ? '/1' : ''} ov)</span></div>
          </div>
        </div>
        <div className="cmv-side">
          {need != null && need > 0 && ballsLeft > 0 && !done && <div className="need"><b>Need {need}</b> from {ballsLeft} ball{ballsLeft === 1 ? '' : 's'}</div>}
          <div className="rates">CRR {crr.toFixed(2)}{need != null && ballsLeft > 0 && need > 0 && !done && live.wkts < 10 ? ` · RRR ${((need / ballsLeft) * 6).toFixed(2)}` : ''}{need == null && live.legal >= 18 && !isSO ? ` · Projected ${Math.round(live.runs + crr * (ballsLeft / 6))}` : ''}</div>
          {prev && <div className="prev" style={{ color: teams[inns[k - 1].team]?.color }}>{code(inns[k - 1].teamName)} {inns[k - 1].runs}/{inns[k - 1].wkts} ({oversOf(inns[k - 1].legal)})</div>}
        </div>
      </div>

      {done && (
        <div className="cmv-result" style={{ '--tc': teams[m.winner]?.color }}>
          <div className="w">{m.detail}</div>
          {m.potm && <div className="potm">🏅 Player of the match: <b>{m.potm.name}</b></div>}
        </div>
      )}

      {/* crease */}
      <div className="cmv-crease">
        <div className="bats">
          {live.crease.map(c => (
            <div key={c.id} className={`bat ${c.id === live.striker ? 'on' : ''}`}>
              <span className="n">{c.name}{c.id === live.striker ? ' *' : ''}</span>
              <span className="r"><b>{c.runs}</b> ({c.balls})</span>
              <span className="x">{c.fours}×4 {c.sixes}×6</span>
            </div>
          ))}
          {live.wkts > 0 && live.part.balls > 0 && <div className="part">Partnership {live.part.runs} ({live.part.balls})</div>}
        </div>
        <div className="bowler" style={{ '--tc': bowlT?.color }}>
          {live.bowler ? <><span className="n">⚾ {live.bowler.name}</span><span className="r">{fig(live.bowler)}</span></> : <span className="muted">{bowlT?.name} take the field</span>}
          <div className="over-chips">
            {live.thisOver.map((b, i) => <span key={i} className={`oc ${b.kind}`}>{chip(b)}</span>)}
            {!live.thisOver.length && <span className="muted" style={{ fontSize: 12 }}>new over</span>}
          </div>
        </div>
      </div>

      <div className="mv-tabs">
        {[['live', 'Commentary'], ['card', 'Scorecard'], ['worm', 'Worm']].map(([key, l]) => <button key={key} className={`chip ${tab === key ? 'on' : ''}`} onClick={() => setTab(key)}>{l}</button>)}
      </div>

      {tab === 'live' && (
        <div className="feed">
          {feed.map(f => (
            <div key={f.key} className={`fe ${f.cls}`}>
              {f.label && <span className="lb">{f.label}</span>}
              <span className="tx">{f.text}</span>
            </div>
          ))}
        </div>
      )}
      {tab === 'card' && (
        <div className="col" style={{ gap: 14 }}>
          {inns.slice(0, k + 1).map((I, j) => {
            const r = j === k ? live : replay(I, I.balls.length - 1);
            return (
              <div key={j} className="scard">
                <div className="sh" style={{ color: teams[I.team]?.color }}>{I.teamName} {j >= 2 ? '(super over) ' : ''}<span>{r.runs}/{r.wkts} ({oversOf(r.legal)})</span></div>
                <table>
                  <thead><tr><th className="l">Batter</th><th className="l" /><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr></thead>
                  <tbody>
                    {r.card.filter(c => c.in).map(c => (
                      <tr key={c.id}><td className="l b">{c.name}</td><td className="l how">{c.out || 'not out'}</td><td className="b">{c.runs}</td><td>{c.balls}</td><td>{c.fours}</td><td>{c.sixes}</td><td>{c.balls ? ((c.runs / c.balls) * 100).toFixed(0) : '-'}</td></tr>
                    ))}
                  </tbody>
                </table>
                <div className="hint" style={{ margin: '4px 0 8px' }}>Extras {r.extras}{r.card.some(c => !c.in) ? ` · Yet to bat: ${r.card.filter(c => !c.in).map(c => short(c.name)).join(', ')}` : ''}</div>
                <table>
                  <thead><tr><th className="l">Bowler</th><th>O</th><th>M</th><th>R</th><th>W</th><th>Econ</th></tr></thead>
                  <tbody>{r.bowl.map(b => <tr key={b.id}><td className="l b">{b.name}</td><td>{oversOf(b.balls)}</td><td>{b.maidens}</td><td>{b.runs}</td><td className="b">{b.wkts}</td><td>{b.balls ? ((b.runs / b.balls) * 6).toFixed(1) : '-'}</td></tr>)}</tbody>
                </table>
              </div>
            );
          })}
        </div>
      )}
      {tab === 'worm' && <Worm inns={inns.slice(0, Math.min(2, k + 1))} live={live} k={k} teams={teams} />}
    </div>
  );
}

function Worm({ inns, live, k, teams }) {
  const data = inns.map((I, j) => (j === k ? live : replay(I, I.balls.length - 1)));
  const maxY = Math.max(60, ...data.map(d => d.runs), inns[1]?.target || 0) * 1.08;
  const W = 600, H = 260, px = x => 34 + (x / 20) * (W - 50), py = y => H - 24 - (y / maxY) * (H - 40);
  return (
    <div className="worm">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Runs by over">
        {[0, 5, 10, 15, 20].map(x => <g key={x}><line x1={px(x)} x2={px(x)} y1={py(0)} y2={py(maxY)} className="grid" /><text x={px(x)} y={H - 6} className="ax" textAnchor="middle">{x}</text></g>)}
        {[50, 100, 150, 200, 250].filter(y => y < maxY).map(y => <g key={y}><line x1={px(0)} x2={px(20)} y1={py(y)} y2={py(y)} className="grid" /><text x={28} y={py(y) + 4} className="ax" textAnchor="end">{y}</text></g>)}
        {inns[1]?.target && <line x1={px(0)} x2={px(20)} y1={py(inns[1].target)} y2={py(inns[1].target)} className="target" />}
        {data.map((d, j) => (
          <g key={j} style={{ color: teams[inns[j].team]?.color }}>
            <polyline points={d.worm.map(p => `${px(p.x)},${py(p.y)}`).join(' ')} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
            {d.wk.map((w, i) => <circle key={i} cx={px(w.x)} cy={py(w.y)} r="4.5" fill="#ff5d6c" stroke="#0a1228" strokeWidth="1.5"><title>{w.name}</title></circle>)}
          </g>
        ))}
      </svg>
      <div className="row" style={{ gap: 14, justifyContent: 'center', fontSize: 13 }}>
        {inns.map((I, j) => <span key={j} style={{ color: teams[I.team]?.color, fontWeight: 700 }}>━ {I.teamName}</span>)}
        <span className="muted">● wicket</span>
      </div>
    </div>
  );
}
