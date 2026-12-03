# THE AUCTION

A player-auction party game, IPL style. Every team gets the same purse. Bid for real players one at a time, build your squad, pick a Playing XI, and the site decides **whose team is better** from real stats, with the reasons. Then the XIs play a simulated tournament to see who actually lifts the trophy.

Two sport packs: **Cricket** (IPL + T20I) and **Football** (Europe's top leagues since 2012). Pick the sport on the home screen.

- **Modes:** solo against AI bots (easy, medium or hard), pass-and-play with several human teams on one device, or online rooms with a room code (Firebase).
- **Host controls everything:**
  - Purse: minimum 50 Cr, default 100 Cr, no upper limit.
  - Teams: 2–10, with names and colours.
  - Squad: min/max size and overseas limits (squad and XI). Per-role minimums are optional house rules and off by default: buy who you like, and the verdict judges the balance.
  - Player pool filters: retired players, era, country, role, Indian vs overseas.
  - Prices: base-price rules and bid increments.
  - Auction: timer, order (shuffled, by sets, or marquee first), how many players, and a second round for unsold players.
  - Retention and RTM cards, bots and difficulty.
  - Presets you can save and reuse.
- **Player database:** 898 players covering every IPL season from 2008 to 2026, plus T20I stars who never played IPL. Real numbers come from Cricsheet ball-by-ball data. Each player has a phase- and era-adjusted impact rating (runs added with the bat, runs saved with the ball), and the card shows the full breakdown.
- **Auction:** a dramatic 3D reveal (spotlight, smoke, rotating pedestal, signature pose, floating stats) with an animated 2D fallback. The bid timer resets on every bid, then "going once, going twice", then a hammer-strike **SOLD!** Purse, squad and players remaining are always visible, along with an auction log. Synthesised sound effects, an optional auctioneer voice, and a mute toggle.
- **Votes during the auction:** every human team can vote "Who's next?" (a category such as bowlers or forwards, or "any"); the host brings the next player of the most-voted category forward. **Skip player**: once every human team that could still bid has skipped, the player goes to the unsold list. Votes live in each player's own `members` record (no extra Firebase rules needed); logic in `src/engine/votes.js`. Both can be switched off under Auction rules.
- **Football tactics:** on the team screen pick a formation (7 shapes; it tilts attack / midfield / defence and flags players out of position in the verdict) and a style (balanced, possession, counter-attack, high press, park the bus) that changes the match sim: possession share, chances for and against, chance quality, fouls, late fatigue for a press, and style counters. Bots pick a shape and style that suit their XI. Code: `src/sports/football/tactics.js`.
- **Join mid-game:** anyone with the room code can join during the retention draft, the auction or team selection. They watch until they take over a bot team (or a team whose player went offline), with its squad, purse and line-up as they are. The request goes in the joiner's own `members` record and the host hands the team over (`src/engine/joins.js`), so no Firebase rule changes. The host can switch it off under Bots.
- **Verdict:** a leaderboard, a head-to-head breakdown, and shareable result links.
- **Tournament:** after the verdict, the XIs play a round robin and a final (two teams: best of three). Watch any match live in a broadcast-style viewer (commentary, flash moments, sounds, 1×/2×/4× speed, jump to key moments) or take the quick result.
  - **Cricket** is simulated ball by ball from real numbers: the batter's strike rate, average and 4s/6s per ball against the bowler's economy and strike rate (IPL + T20I, shrunk to the rating for small samples), adjusted for phase, how set the batter is and chase pressure. Real batting order (average batting position), bowlers rotated within the 4-over limit. Calibrated to about 170/6.5 a first innings, 14 fours and 6 sixes. Viewer: scoreboard with target and required rate, batters and bowler, this over, scorecards, worm chart.
  - **Football** is simulated minute by minute: possession from the midfields, chances from attack against defence, shooters weighted by goals per 90, xG by chance type, the real goalkeeper, card rates per player, penalties, extra time and a kick-by-kick shootout. Calibrated to about 2.7 goals, 25 shots, 9 corners and 3.5 yellow cards a match. Viewer: clock and scorers, pitch shot map, live possession, stats, line-ups.
  - Everything is seeded by the room, so every device and every share link sees the same season. Code: `src/engine/tournament.js`, `src/sports/<sport>/matchSim.js` (engine) and `MatchView.jsx` (viewer), `src/components/MatchViewer.jsx` (playback).

---

## Run it locally

Requires **Node 18+** (built with Node 24).

```powershell
cd $env:USERPROFILE\Desktop\the-auction
npm install
npm run dev
```

Open http://localhost:5173. Solo mode works straight away. The player database is already built in `public/data/cricket/players.json`.

| Command | What it does |
|---|---|
| `npm run dev` | Dev server with hot reload |
| `npm run build` / `npm run preview` | Production build in `dist/` / preview it |
| `npm run simulate` | Plays complete bot-only auctions headlessly, using the real engine, and checks every rule (purse, squad, overseas, roles, legal XI) |
| `npm run data:cricket` | Rebuilds the player database (see below) |

### Try multiplayer without Firebase

Open **http://localhost:5173/?backend=tabs** in two browser tabs. Create a room in one tab and join with the code in the other. The tabs share a local test database, which uses the same code path as Firebase: transactions, a host loop and presence.

---

## Firebase setup (online rooms)

Online rooms use the **Realtime Database** with **anonymous auth**. The Realtime Database has lower latency than Firestore and has built-in presence and server-time offsets, which suits a bidding game. The free Spark plan is enough.

1. Go to https://console.firebase.google.com and click **Add project**. You don't need Analytics.
2. Turn on anonymous sign-in: **Build → Authentication → Get started → Sign-in method → Anonymous → Enable**.
3. Create the database: **Build → Realtime Database → Create database**. Pick a location and start in **locked mode**.
4. Add the rules: **Realtime Database → Rules**. Paste the contents of `database.rules.json` and click **Publish**.
5. Register the web app: **Project settings (gear) → Your apps → Web (</>)**. Register it, then copy the config values.
6. Copy `.env.example` to `.env.local` and fill in the config values:
   ```
   VITE_FIREBASE_API_KEY=...
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_DATABASE_URL=https://your-project-default-rtdb.<region>.firebasedatabase.app
   VITE_FIREBASE_PROJECT_ID=your-project
   VITE_FIREBASE_APP_ID=...
   ```
7. Restart `npm run dev`. **Create room** and **Join room** now work across devices on the internet.

**Local emulators (optional, needs Java 11+):** run `npm i -g firebase-tools` once. Then run `npm run emulators` and set `VITE_FIREBASE_EMULATORS=true` in `.env.local`.

### How sync works

- The room host's browser runs the authoritative game loop in `src/net/hostRunner.js`. It opens lots, closes them when the timer runs out, settles sales and drives the bots.
- Every player's bid is an RTDB **transaction** on the small `lot` node, so simultaneous bids are resolved by the database.
- Closing a lot is also a transaction, and settling a sale is idempotent. A refresh, a reconnect or a second host tab can never sell a player twice.
- If the host disconnects, the auction pauses until they come back.

## Deploy to Vercel

1. Push the folder to a Git repository and click **Import Project** in Vercel. It detects Vite; `vercel.json` is included.
2. In Vercel, under **Settings → Environment Variables**, add the five `VITE_FIREBASE_*` values.
3. Deploy. In Firebase, add your Vercel domain under **Authentication → Settings → Authorized domains**.

---

## Refreshing the player data

```powershell
npm run data:cricket            # uses cached downloads in data-raw/ if present
npm run data:cricket -- --refresh   # re-download the latest Cricsheet + Wikidata data
```

The script (`scripts/cricket/build-players.mjs`) works like this:

1. It downloads the following public sources into `data-raw/` (git-ignored):

   | Source | File | Size |
   |---|---|---|
   | [Cricsheet](https://cricsheet.org) IPL ball-by-ball | `ipl_json.zip` | ~5 MB |
   | Cricsheet men's T20I ball-by-ball | `t20s_male_json.zip` | ~15 MB |
   | Cricsheet people register | `people.csv` | ~1 MB |

2. It aggregates every delivery into IPL and T20I career stats:
   - **Batting:** matches, innings, runs, high score, average, strike rate, 50s/100s, 4s/6s, ducks.
   - **Bowling:** overs, wickets, economy, average, strike rate, best figures, 4w/5w, dot %, maidens.
   - **Fielding and more:** catches, stumpings, run-outs, player-of-the-match awards.
   - It excludes super overs. It has been checked against official records, e.g. Gayle's 4,965 runs at 148.96 and Malinga's 170 wickets at 7.14.
3. It looks up **Wikidata** (CC0) by ESPNcricinfo id for each player's full name, date of birth and country.
4. It derives each player's role from how they were actually used: batting position, overs per match, and stumpings for wicketkeepers.
5. Status is **active** if the player appeared on or after `ACTIVE_SINCE` (2025-01-01), otherwise **retired**.
6. It computes ratings from **impact**, the way modern T20 analysts measure it:
   - Every ball is compared with an average player in the same competition, season and **phase** (powerplay overs 1–6, middle 7–15, death 16–20), scaled for how high-scoring that particular match was (so a Dhaka turner and a Bengaluru road are judged fairly).
   - **Batting runs added** = runs − expected runs − wicket value × (dismissals − expected dismissals). **Bowling runs saved** = expected runs conceded − runs conceded + wicket value × (wickets − expected wickets). A wicket costs 8 runs in the powerplay, 6.5 in the middle overs and 3.5 at the death.
   - Batting and bowling = a per-100-balls rate (shrunk towards average for small samples) and the career total, as percentiles turned into normal scores, so the gap between a great and a very good player survives. All-rounders add runs added + saved per match, their stronger discipline and their weaker one.
   - `OVR = 67 + 12 × (standard deviations above the role average)`: a FIFA-like bell curve where an average regular is about 67 and 90+ is reserved for the true greats (Bumrah, Warner, Rashid, Narine, Kohli, Buttler...). Prices and bot valuations use the player's rank within his role instead, so the auction economy does not depend on the display scale.
   - Ratings use IPL plus T20Is between full members only, so associate fixtures don't inflate them. Average, strike rate, economy and wicket-rate era indexes are still shown on the card as context.
7. It sets the base price from OVR (20 L up to 2 Cr at a 100 Cr purse; it scales with the purse).

Hand-maintained inputs (they contain no stats):

- `data/cricket/overrides.json`: corrections to role, country, status, name or `customImage`. Keyed by Cricsheet short name or id.
- `data/cricket/traits.json`: 3D character traits (see below).

Known gap: Cricsheet publishes no Afghanistan T20Is, so Afghan players such as Rashid Khan are rated on their IPL numbers only.

Data licence: Cricsheet data is ODC-BY 1.0, and Wikidata is CC0.

---

## Player characters (3D)

Each player is a **rigged 3D human** built from his trait fields in `players.json → character`. There are no photos, scans or scraped images.

- **Base model:** "Universal Base Characters" by [Quaternius](https://quaternius.itch.io/universal-base-characters), free Standard version, **CC0** (licence in `public/models/cricketer/`).
  - The body plus 5 hair pieces and a beard come to about 1 MB of GLB files.
  - To rebuild them, save the Standard zip as `data-raw/models/ubc-standard.zip`, then run `node scripts/models/pack-models.mjs` and `node scripts/models/pack-textures.mjs`.
- **Skin and hair textures:** the pack's skin and hair textures become small greyscale "detail" maps plus normal maps (about 400 KB of WebP in `public/models/cricketer/tex/`). They are tinted at runtime to each player's skin and hair colour.
- **Clothing and build:** the jersey and trousers are separate, slightly loose meshes, smoothed so they read as fabric over the body. Slim, athletic, stocky and heavy change the girth of the body itself (`src/sports/cricket/characterMesh.js`).
- **Kit:** jersey, trousers and shoes are painted onto the body by bone region. The name and number go on the back. Pads, gloves, bat, ball, helmet or patka and accessories are attached to the skeleton.
- **Face sculpting:** the head mesh is reshaped per player by `face` multipliers: head, width, length, jaw, cheeks, nose, brow, forehead, chin and ears. The 101 hand-styled players have tuned values (Rohit's round face, Bumrah's long narrow face, Gayle's heavy jaw, and so on). Everyone else gets a slight seeded variation.
- **Signature poses** from `src/sports/cricket/poses.js` are retargeted onto the skeleton. A small IK solver puts both hands on the bat handle. Left-handers are mirrored.
- **Fallback:** if the model files are missing, the older all-primitive low-poly figure is used automatically.

| Field | Values |
|---|---|
| `skin` | `light`, `tan`, `brown`, `deep` or a `#hex` colour |
| `hair` / `hairColor` | bald, buzz, crop, short, side-part, quiff, slick-back, undercut, textured, spiky, curly, afro, long, mullet, man-bun, mohawk, dreadlocks, receding |
| `beard` | none, stubble, short, full, long, chinstrap, goatee, mustache, french |
| `face` | `{ head, width, length, jaw, cheeks, nose, brow, forehead, chin, ears }`, each about 0.8–1.25 (1 = base) |
| `build` / `height` | slim, athletic, stocky, heavy / short, medium, tall |
| `headgear` | none, helmet, cap, sunhat, patka, headband, bandana |
| `sleeves`, `shoes`, `hand` | short or long / white, black or neon / right or left |
| `accessories` | sunglasses, chain, wristbands, tattoo-sleeve, zinc, keeper-gloves |
| `number`, `backName`, `jersey` | jersey number, name on the back, team-neutral colour |
| `pose` | cover-drive, helicopter, pull-shot, straight-drive, lofted-drive, scoop, sweep, upper-cut, switch-hit, bat-raise, forward-defence, fast-bowl, sling-bowl, short-run-bowl, leg-spin, off-spin, keeper-crouch, wicket-celebration, sword-celebration, arms-crossed |
| `customModel` | optional path or URL to **your own licensed** 3D model (`.glb`) of the player. It replaces the generated character in the reveal. |
| `customImage` | optional path or URL to **your own licensed** cutout or artwork. It replaces the character on the 2D card and pedestal. |

**Character creator** (on the home screen) has a full-body and a **Face** close-up view, sliders for every face value, and a "Copy traits JSON" button.

To change a player's look:

1. Paste the copied JSON line into `data/cricket/traits.json`.
2. Run `npm run data:cricket -- --offline`.

**Honest limit:** the generated figures are recognisable caricatures, not photo-real likenesses. For true likenesses, use licensed per-player models or art through `customModel` / `customImage`. Put the files in `public/models/players/` or `public/images/players/`, and set the field in `data/cricket/overrides.json` or `traits.json`.

**Reveal modes:** the top-bar button cycles **Auto / 3D / 2D**. Auto uses the animated 2D card on weak phones, without WebGL, with reduced motion, or if the 3D stage measures under 22 fps. Choose **3D** to force it.

---

## Football

- **Data:** [transfermarkt-datasets](https://github.com/dcaribou/transfermarkt-datasets) (CC0, snapshot current to July 2026).
  - Run `npm run data:football` (`scripts/football/build-players.mjs`). It downloads about 53 MB of CSVs into `data-raw/football/`, which is git-ignored.
  - It aggregates 1.9 million real player-match rows (minutes, goals, assists, cards), every game's score and 656,000 market valuations into about 3,300 players: real top-level careers, high-value young players with real minutes, and every name in `data/football/stars.json` (the Guardian's 100 best male footballers of 2025, names only).
  - The dataset's player photo links are not used.
- **Ratings (real numbers; percentiles within the position):**
  - **Career:** every stat weighted by competition strength (Premier League 1.0, Champions League 1.12, Saudi Pro League 0.68, ... the table is in the script): attacking (goals per 90 + total), creativity (assists per 90 + total), defending (team clean sheets and goals conceded in his starts), winning (points per game), experience (weighted minutes). Sub-position sets the weights; small samples are shrunk towards the position average.
  - **Peak:** the same per-90 measures over his best three consecutive seasons, so a prime counts and a late decline does not drag a great player down.
  - **Market value:** his peak value, era-adjusted (each valuation divided by the 100th-highest valuation of that calendar year, mean of his two best years). It is the football world's own consensus on quality and covers what stats cannot see, above all for defenders and goalkeepers.
  - **Pedigree:** Champions League minutes and international caps.
  - Forwards and midfielders: 0.25 career + 0.30 peak + 0.35 value + 0.10 pedigree. Defenders and goalkeepers: 0.20 + 0.20 + 0.45 + 0.15. OVR uses the same bell curve as cricket.
- **Legends:** about 150 all-time greats (Pelé, Maradona, Cruyff, Di Stéfano, Puskás, Beckenbauer, Maldini, Yashin, Zidane, Ronaldo...) are listed in `data/football/legends.json`; only the selection is hand-made.
  - `scripts/football/legends.mjs` fetches their real numbers from **Wikidata** (CC0): club and international appearances and goals, major individual awards (Ballon d'Or, FIFA World Player, World Cup Golden Ball...), birth date, height and country, plus how many Wikipedia language editions have an article on them (global standing). The result is cached in `data-raw/football/legends-wikidata.json`; `--refresh-legends` re-fetches it.
  - Legends are rated 84–99 among the legends of their position. Players who also appear in the 2012+ data (Messi, Cristiano Ronaldo, Buffon, Ramos, Modrić...) keep their record and get the higher of the two ratings plus an "All-time career" stats tab.
  - The **Legends (before 2012)** era filter picks only them. Limits: Wikidata's records are incomplete for some (a few pre-1970 careers lack caps or full club totals) and no assists exist before 2012, so the match engine gives legends a typical assist rate for their position.
- **Rules:** goalkeeper, defender, midfielder and forward; prices in € millions (default purse €200M); no overseas quota.
- **The verdict:** auto-pick tries several formations (4-3-3, 4-4-2, 3-5-2...). Teams are scored on XI rating, attack, midfield, defence, goalkeeper and shape/balance.
- **3D:** the same rigged human in football kit (shirt, shorts, socks, boots, keeper gloves) with a ball. Poses include shoot, dribble, pass, header, bicycle kick, knee slide, Siu jump, arms wide, free kick, keeper dive, keeper catch and tackle.
- **Hand-styled players:** 76 famous players have curated looks in `data/football/traits.json`. Real height and preferred foot come from the data, and left-footers are mirrored.

## Sport packs (multi-sport)

The engine, rooms, host settings, bidding and bots know nothing about any sport. Everything sport-specific lives in `src/sports/<sport>/`:

```
src/sports/index.js            registry (shown on the home screen)
src/sports/<sport>/pack.js     data URL, roles, labels, currency, eras, filters, default squad rules,
                               base-price slabs, increment tiers, card/reveal stats, stat tables,
                               rating breakdown, evaluateLineup, autoPickLineup, simulateMatch, poses, character loader
scripts/<sport>/               data pipeline -> public/data/<sport>/players.json
```

To add another sport:

1. Write a data script that outputs the same top-level player fields: `id, name, role, country, overseas, status, years, ovr, rating (incl. rolePct), stats, character`.
2. Implement a `pack.js` like the cricket and football packs, plus a character loader that registers its poses.
3. Add it to `src/sports/index.js`.

`npm run simulate -- --sport <id>` plays complete bot-only auctions for any pack and checks every rule.

## Project layout

```
src/engine/     pure, sport-independent game logic (rules, pool, bots, state machine)
src/net/        backends (memory = solo, tabs = local test, firebase = online), host runner, rooms
src/screens/    Home, Lobby/settings, Retention draft, Auction, Playing XI, Results, Database, Creator
src/three/      3D reveal stage, viewer, device capability checks
src/components/ cards, 2D avatar, SOLD hammer, timer, UI kit
database.rules.json   Firebase Realtime Database security rules
```

No official logos, team marks or player photos are used. Franchise names appear only as factual history in the stats.
