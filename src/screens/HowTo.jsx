import { Button } from '../components/ui.jsx';
import { go } from '../lib/nav.js';

export default function HowTo({ pack }) {
  const cats = pack.evaluateLineup ? pack.evaluateLineup([], {}).cats : [];
  return (
    <div className="page" style={{ maxWidth: 900 }}>
      <div className="section-title">How to play</div>
      <div className="col" style={{ gap: 14, marginTop: 12, lineHeight: 1.6 }}>
        <div className="panel">
          <h3>1 · Set up</h3>
          Play <b>solo</b> against bots (or pass-and-play several human teams on one device), or <b>create a room</b> and share the code.
          The host controls everything: purse (min 50 Cr, default 100 Cr, no cap), number of teams (2-10), squad limits, overseas limits,
          role requirements, base prices, bid steps, the timer, auction order, retentions/RTM, bots and which players are in the pool.
        </div>
        <div className="panel">
          <h3>2 · The auction</h3>
          Players come up one at a time with a dramatic reveal. Hit <b>BID</b> (or Space). Every bid resets the timer. When it runs low:
          <i> going once… going twice… SOLD!</i> Nobody bids? <b>UNSOLD</b> - and with second round on, they return later at a discount.
          You can never bid more than you can afford while still keeping enough to fill your minimum squad, and you can't exceed the squad or overseas limits.
          If a team is still short at the end, a supplementary round gives it a chance to fill up.
          <br /><br /><b>Votes:</b> under the player on the block, tap <b>Who's next?</b> to vote for the category of the next player (for example bowlers or forwards). The most-voted category comes up next, and votes stay until you change them. <b>Skip player</b> passes on the current player: once every team that could still bid has skipped, he goes to the unsold list (and returns in the second round if it is on). The host can switch both off under Auction rules.
          <br /><br /><b>Late to the party?</b> Join with the room code at any time. You watch first, then tap <b>Take over</b> on any bot team (or a team whose player left) to play it from there - squad, purse and line-up exactly as they are. The host can turn this off under Bots.
        </div>
        <div className="panel">
          <h3>3 · The verdict</h3>
          Pick your best {pack.labels?.lineup || 'XI'} (or auto-pick). The site scores every team from real-stat ratings:
          <ul>{cats.map(c => <li key={c.key}><b>{c.label}</b> ({Math.round(c.weight * 100)}%) - {c.hint}</li>)}</ul>
          The highest total wins, with a head-to-head breakdown showing exactly why.
        </div>
        <div className="panel">
          <h3>4 · The tournament</h3>
          Then the XIs play it out: every team plays every other once (two teams: best of three), and the top two meet in the final.
          Tap <b>Watch live</b> to follow a match with commentary, or <b>Quick result</b> to skip ahead.
          {pack.id === 'football'
            ? " Football is simulated minute by minute: possession comes from the midfields, chances from attack against defence, and each shot is taken by a real player (weighted by their goals per 90) and beaten or saved by the real keeper. Cards follow each player's real card rate. Knockouts go to extra time and a kick-by-kick shootout. Pick a formation (4-3-3, 4-4-2, 4-2-3-1, 3-5-2, 3-4-3, 5-3-2, 5-4-1) and a style on the team screen: the formation tilts your attack, midfield and defence (players who don't fit it are out of position), and the style changes how matches play - possession, counter-attack, high press or park the bus. Counter-attacks hurt possession sides, patience breaks a parked bus, and a press tires after 70 minutes. You get a shot map, live possession and match stats."
            : " Cricket is simulated ball by ball: each delivery comes from the batter's real strike rate, average and boundary rate against the bowler's real economy and strike rate, adjusted for powerplay, middle and death overs and the pressure of a chase. Batting order follows each player's real batting position, and bowlers are rotated like a captain would. You get a live scoreboard, full scorecards and a worm chart. Ties go to a super over."}
          {' '}The better team usually wins, but upsets happen. Everyone in an online room, and anyone with the share link, sees the same season.
        </div>
        <div className="panel">
          <h3>Ratings</h3>
          {pack.id === 'football'
            ? <>Every rating comes from real data. A player's career since 2012 (goals, assists, clean sheets and wins, weighted by how strong each competition is), his best three seasons, his peak market value (adjusted for the year, so 2014 and 2025 prices compare) and his Champions League and international experience. The all-time legends are rated from their real career records and awards on Wikidata.</>
            : <>Every rating comes from real ball-by-ball data (Cricsheet). Each ball is compared with an average player in the same season and phase (powerplay, middle overs, death): batters earn runs added, bowlers earn runs saved, and a wicket is worth more early than at the death.</>}
          {' '}Small samples are shrunk towards average. Open any player card and tap <b>Rating breakdown</b> to see the maths.
        </div>
        <div className="center"><Button variant="primary" size="big" onClick={() => go('/')}>Let's go</Button></div>
      </div>
    </div>
  );
}
