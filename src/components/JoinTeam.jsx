// Shown to somebody who joined an online room after the game started and has no team yet:
// pick a bot team (or a team whose player left) to take over, squad and purse as they are.
import { useEffect, useRef, useState } from 'react';
import { Button, useToast } from './ui.jsx';
import { JOIN_PHASES, joinOn, takeableTeams } from '../engine/joins.js';
import { purseLeft } from '../engine/rules.js';
import { formatMoney } from '../engine/util.js';
import { sfx } from '../lib/sound.js';

export default function JoinTeam({ room, backend, actions, myTeams, pack, mode }) {
  const toast = useToast();
  const [asked, setAsked] = useState(null);
  const me = room.members?.[backend.uid];
  const result = me?.claimResult;
  const seen = useRef(result?.at || 0);
  useEffect(() => {
    if (!result || result.at <= seen.current) return;
    seen.current = result.at;
    setAsked(null);
    if (result.ok) { sfx.win(); toast(`You're in - ${room.teams?.[result.team]?.name} is yours`); }
    else { sfx.error(); toast(result.why || 'Could not take that team', 'bad'); }
  }, [result, room.teams, toast]);

  if (mode !== 'online' || myTeams.length || !JOIN_PHASES.includes(room.meta?.status) || !joinOn(room.settings)) return null;
  const teams = takeableTeams(room);
  return (
    <div className="panel tight join-team">
      <div className="row" style={{ alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }} className="grow">👋 You're watching - jump in?</h3>
        <span className="hint">Take over a team exactly as it is: squad, purse and all.</span>
      </div>
      {!teams.length && <div className="hint" style={{ marginTop: 8 }}>Every team has a player right now. You can keep watching - if someone leaves, their team shows up here.</div>}
      <div className="join-grid">
        {teams.map(t => {
          const size = Object.keys(t.squad || {}).length;
          const left = t.type === 'human';
          return (
            <div key={t.id} className="join-card" style={{ '--tc': t.color }}>
              <div className="nm">{t.name}</div>
              <div className="hint">{left ? '🔌 Player left' : '🤖 Bot'} · {size} player{size === 1 ? '' : 's'} · {formatMoney(purseLeft(t, room.settings, pack), pack.currency)} left</div>
              <Button size="small" variant="primary" disabled={!!asked} onClick={() => { sfx.click(); setAsked(t.id); actions.requestTeam(t.id); }}>
                {asked === t.id ? 'Asking the host…' : 'Take over'}
              </Button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
