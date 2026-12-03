/**
 * Joining a game that has already started - pure functions, no network or React.
 *
 * Anybody with the room code can join at any time; until they have a team they watch. A late joiner can ask to
 * take over a team that is run by a bot, or a human team whose player has left (offline). They get it exactly as
 * it is - squad, purse, RTM cards, line-up - and the bot stops playing for it.
 *
 * The request goes in the joiner's own member record (members/{uid}/claim = teamId, which every player may write);
 * the host checks it and hands the team over, so the security rules stay as they are.
 */
import { values } from './util.js';

export const JOIN_PHASES = ['retention', 'auction', 'lineup'];
export const joinOn = s => s?.joinMidGame !== false;

export const ownedTeam = (room, uid) => values(room.teams || {}).find(t => t.type === 'human' && t.ownerUid === uid) || null;

/** Teams a late joiner may take: bot teams, and human teams whose player has gone offline. */
export function takeableTeams(room) {
  return values(room.teams || {}).filter(t => t.type === 'bot'
    || (t.type === 'human' && t.ownerUid && room.members?.[t.ownerUid]?.online === false));
}

export const hasClaims = room => Object.values(room.members || {}).some(m => m?.claim);

/** Host: apply pending take-over requests (first come, first served; one team per player). */
export function claimUpdates(room, now) {
  const up = {};
  const phase = room.meta?.status;
  const open = JOIN_PHASES.includes(phase) && joinOn(room.settings);
  const taken = new Set();
  const requests = Object.entries(room.members || {}).filter(([, m]) => m?.claim).sort((a, b) => (a[1].claimAt || 0) - (b[1].claimAt || 0));
  for (const [uid, m] of requests) {
    up[`members/${uid}/claim`] = null;
    const t = room.teams?.[m.claim];
    const why = !open ? 'Joining mid-game is switched off'
      : !t ? 'That team does not exist'
      : taken.has(t.id) ? 'Someone else just took that team'
      : ownedTeam(room, uid) ? 'You already have a team'
      : !takeableTeams(room).some(x => x.id === t.id) ? 'That team is being played by someone'
      : null;
    if (why) { up[`members/${uid}/claimResult`] = { team: m.claim, ok: false, why, at: now }; continue; }
    taken.add(t.id);
    const fromPlayer = t.type === 'human';
    up[`teams/${t.id}/type`] = 'human';
    up[`teams/${t.id}/ownerUid`] = uid;
    up[`seats/${t.id}`] = uid;
    if (phase === 'lineup') up[`lineups/${t.id}/locked`] = false; // let the new player pick the XI
    up[`members/${uid}/claimResult`] = { team: t.id, ok: true, at: now };
    up[`log/J${now}${t.id}`] = { t: now, kind: 'info', text: `${m.name || 'A new player'} joined and took over ${t.name}${fromPlayer ? '' : ' from the bot'}` };
  }
  return up;
}
