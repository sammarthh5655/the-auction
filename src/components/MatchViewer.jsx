// Full-screen "watch the match" window. The match is already decided (simulated up front, seeded), so this
// only replays its record: each sport's view turns the record into timed steps and renders the state at
// any step. Play / pause, speed, jump to key moments, big flash moments and sounds are shared here.
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { sfx } from '../lib/sound.js';
import { prefs } from '../lib/storage.js';

const VIEWS = {
  cricket: () => import('../sports/cricket/MatchView.jsx'),
  football: () => import('../sports/football/MatchView.jsx'),
};

export default function MatchViewer({ match, pack, teams, sides, title, onClose, onDone }) {
  const [mod, setMod] = useState(null);
  useEffect(() => { let live = true; VIEWS[pack.id]?.().then(m => live && setMod(m)); return () => { live = false; }; }, [pack.id]);
  const ctx = useMemo(() => ({ teams, sides }), [teams, sides]);
  const steps = useMemo(() => (mod ? mod.buildSteps(match, ctx) : []), [mod, match, ctx]);
  const marks = useMemo(() => (mod?.marks ? mod.marks(steps) : []), [mod, steps]);
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeedState] = useState(() => { try { return prefs.get('matchSpeed', 1); } catch { return 1; } });
  const setSpeed = s => { setSpeedState(s); try { prefs.set('matchSpeed', s); } catch { /* private mode */ } };
  const last = steps.length - 1;
  const done = steps.length > 0 && idx >= last;
  const doneRef = useRef(false);

  useEffect(() => {
    if (!playing || !steps.length || idx >= last) return undefined;
    const t = setTimeout(() => setIdx(i => Math.min(last, i + 1)), Math.max(16, (steps[idx]?.delay ?? 300) / speed));
    return () => clearTimeout(t);
  }, [playing, idx, steps, speed, last]);

  // sounds for the step we just arrived at (quiet at high speed: only the big moments)
  useEffect(() => {
    const s = steps[idx];
    if (!s?.sound || (speed > 2 && !s.flash)) return;
    try { s.sound.forEach(([name, arg]) => sfx[name]?.(arg)); } catch { /* audio blocked */ }
  }, [idx, steps, speed]);

  useEffect(() => { if (done && !doneRef.current) { doneRef.current = true; onDone?.(); } }, [done, onDone]);

  useEffect(() => {
    const k = e => {
      if (e.key === 'Escape') onClose();
      if (e.key === ' ' && e.target === document.body) { e.preventDefault(); setPlaying(p => !p); }
    };
    window.addEventListener('keydown', k);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', k); document.body.style.overflow = prev; };
  }, [onClose]);

  const step = steps[idx];
  const View = mod?.default;
  const progress = last > 0 ? (idx / last) * 100 : 0;
  // portalled to <body>: panels use backdrop-filter, which would trap a position:fixed overlay inside them
  return createPortal(
    <div className="mv-back" role="dialog" aria-label={title}>
      <div className="mv">
        <div className="mv-head">
          <div className="mv-title">{title}</div>
          <button className="btn icon-btn" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="mv-body">
          {!View ? <div className="center muted" style={{ padding: 40 }}>Walking out to the middle…</div>
            : <View match={match} steps={steps} idx={idx} step={step} teams={teams} sides={sides} done={done} />}
          {step?.flash && <Flash key={idx} {...step.flash} />}
        </div>
        <div className="mv-controls">
          <div className="mv-progress"><i style={{ width: `${progress}%` }} /></div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            {!done
              ? <button className="btn small primary mv-play" onClick={() => setPlaying(p => !p)}>{playing ? '❚❚ Pause' : '▶ Play'}</button>
              : <button className="btn small" onClick={() => { setIdx(0); setPlaying(true); }}>↺ Watch again</button>}
            <div className="mv-speed" role="group" aria-label="Speed">
              {[1, 2, 4].map(s => <button key={s} className={`chip ${speed === s ? 'on' : ''}`} onClick={() => setSpeed(s)}>{s}×</button>)}
            </div>
            {marks.filter(m => m.idx > idx).sort((a, b) => a.idx - b.idx).slice(0, 2).map(m => (
              <button key={m.label} className="btn small ghost" onClick={() => setIdx(m.idx)}>⏭ {m.label}</button>
            ))}
            {!done && <button className="btn small ghost" onClick={() => setIdx(last)}>Skip to result</button>}
            {done && <button className="btn small primary" onClick={onClose}>Continue</button>}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Flash({ big, sub, tone, color }) {
  return (
    <div className={`mv-flash ${tone || ''}`} style={color ? { '--fc': color } : undefined} aria-live="polite">
      <div className="big">{big}</div>
      {sub && <div className="sub">{sub}</div>}
    </div>
  );
}
