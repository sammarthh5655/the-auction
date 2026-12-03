/**
 * Mid-auction votes - pure functions, no network or React.
 *
 * "Who's next?"  Every human team can vote for the category (role) of the next player, or "any".
 *                When a lot ends, the host brings forward the next player of the most-voted category.
 *                Votes stay until a team changes them, so a room can stick to "bowlers" for a while.
 * "Skip"         Every human team can pass on the player on the block. Once every human team that could
 *                still bid on him has passed, the lot closes and he goes to the unsold list.
 *
 * Votes live in each member's own record (members/{uid}/vote/{teamId}, members/{uid}/skip/{teamId} = lot seq),
 * which every player may already write. The host only counts votes from the uid that owns the team.
 */
import { asArray, values } from './util.js';
import { lotBidCheck } from './rules.js';

export const ANY = 'any';
export const votingOn = s => s?.voting?.category !== false;
export const skipOn = s => s?.voting?.skip !== false;

/** Human teams and who owns them. */
export function humanTeams(room) {
  return values(room.teams || {}).filter(t => t.type === 'human' && t.ownerUid);
}

/** The vote each human team cast, read from its owner's member record. */
function castBy(room, key) {
  const out = {};
  for (const t of humanTeams(room)) {
    const v = room.members?.[t.ownerUid]?.[key]?.[t.id];
    if (v != null) out[t.id] = v;
  }
  return out;
}

/** Players still to come in this round, by role. */
export function remainingByRole(room, playersById) {
  const pool = room.pool || {};
  const counts = {};
  for (const l of asArray(pool.lots).slice((pool.cursor ?? -1) + 1)) {
    const p = playersById[l.p];
    if (p) counts[p.role] = (counts[p.role] || 0) + 1;
  }
  return counts;
}

/**
 * Category tally. `pick` is the role the next lot should come from (null = keep the normal order):
 * the most votes wins; "any" winning or tying with the top category keeps the order; ties between
 * categories go to the one with more players left. Categories with nobody left are ignored.
 */
export function categoryTally(room, playersById) {
  const byTeam = castBy(room, 'vote');
  const left = remainingByRole(room, playersById);
  const tally = {};
  for (const v of Object.values(byTeam)) tally[v] = (tally[v] || 0) + 1;
  const roles = Object.keys(tally).filter(r => r !== ANY && (left[r] || 0) > 0);
  roles.sort((a, b) => tally[b] - tally[a] || (left[b] || 0) - (left[a] || 0));
  const top = roles[0] || null;
  const pick = top && tally[top] > (tally[ANY] || 0) ? top : null;
  return { byTeam, tally, left, pick };
}

/** Move the next player of `role` (after the cursor) up to position `at`. Returns the new lots or null. */
export function bringForward(lots, at, role, playersById) {
  const arr = asArray(lots);
  if (playersById[arr[at]?.p]?.role === role) return { lots: arr, moved: false };
  const j = arr.findIndex((l, i) => i > at && playersById[l.p]?.role === role);
  if (j < 0) return null;
  const next = arr.slice();
  const [entry] = next.splice(j, 1);
  next.splice(at, 0, entry);
  return { lots: next, moved: true };
}

/**
 * Skip state for the lot on the block. Teams that could not bid on this player anyway (full squad,
 * no purse, overseas cap) do not hold the skip up; the team currently leading does count.
 */
export function skipState(room, ctx) {
  const lot = room.lot;
  if (!lot) return { voters: [], skipped: [], all: false };
  const player = ctx.playersById[lot.pid];
  const cast = castBy(room, 'skip');
  const voters = humanTeams(room).filter(t => t.id === lot.leader || (player && lotBidCheck(t, player, lot.bid ?? lot.base, ctx, lot).ok)).map(t => t.id);
  const skipped = voters.filter(id => cast[id] === lot.seq);
  return { voters, skipped, all: voters.length > 0 && skipped.length === voters.length };
}

/** Host transaction on `lot`: everyone passed - close it as unsold. */
export function skipLotTxn({ seq, now }) {
  return lot => {
    if (!lot || lot.seq !== seq || !['open', 'paused'].includes(lot.status)) return undefined;
    lot.status = 'unsold';
    lot.reason = 'Skipped - every team passed';
    lot.skipped = true;
    lot.closedAt = now;
    return lot;
  };
}
