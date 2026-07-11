# BBMatch

3v3 streetball matchmaker built for everyone. Beginners, casual players,
people who haven't touched a ball in years. Self-claim a **form**, find a
game, play, log the score. Form moves up or down after every match.

The moral and philosophy behind this project lives in `MISSION.md`. The
build plan, copy decisions, and feature priorities live in `plan.md`.

## Run

```bash
npm install
node seed.js               # wipes + reseeds 100 users, 35 teams, ~60 games
npm start                  # boots server on :8080
```

Default seed users all have password `pw`.

## Stack

- `server.js` — Node http + better-sqlite3, no framework
- `db.js` — schema, migrations, indices
- `public/` — vanilla HTML / CSS / JS, mobile-first brutalist aesthetic
- `seed.js` — reproducible demo data

## Layout

```
server.js         # routes for auth, teams, matches, board, chat, tags, ratings
db.js             # users, teams, team_members, matches, availability,
                  # board_posts, messages, match_claims, player_tags,
                  # player_ratings, match_messages
public/
  index.html
  app.js          # 5 tabs: Board / Team / Games / Chat / Me
  style.css
seed.js
MISSION.md        # the moral and philosophy — read this before changing copy
plan.md           # the build plan, features, and priorities
```

## Form scale

Three fake forms (`Bad`, `Off`, `Average`) at the bottom of the picker
that no one is ever assigned — shown so beginners don't feel like
they're at the bottom of a real ladder. Then seven real forms:

| # | Form     | Elo range | Sub-form − | Sub-form + |
| - | -------- | --------- | ---------- | ---------- |
| 1 | Bad      | (fake)    | —          | —          |
| 2 | Off      | (fake)    | —          | —          |
| 3 | Average  | (fake)    | —          | —          |
| 4 | Steady   | 800–899   | 800–849    | 850–899    |
| 5 | Solid    | 900–999   | 900–949    | 950–999    |
| 6 | Reliable | 1000–1099 | 1000–1049  | 1050–1099  |
| 7 | Strong   | 1100–1199 | 1100–1149  | 1150–1199  |
| 8 | Sharp    | 1200–1349 | 1200–1274  | 1275–1349  |
| 9 | Prime    | 1350–1549 | 1350–1449  | 1450–1549  |
| 10| Peak     | 1550+     | 1550–1649  | 1650+      |

In **self-claim**, only the middle four (Steady, Solid, Reliable, Strong)
are selectable. The top three (Sharp, Prime, Peak) and the bottom three
fake forms are greyed out — without greying out the top, a new player who
can't tap "Average" would figure out the bottom is fake. That deception
is load-bearing.

In **community rating** (after 3 matches, rating a competitor), all ten
rows are tappable. The three fake forms collapse to **Steady −** in the
calculation, so a rater can honestly pick "Bad" and the system sets the
rated player to the bottom of the real ladder.

The math is standard Elo (K = 32 × min(1 + ln(1 + |Δ|) / 4, 1.5)). Team
power recomputes as the average of member Elos. Form is just a friendlier
face on the same number.

## Scoring flow

1. Captain opens a proposed game, hits "Report Score"
2. Submits team totals (e.g. 21-18)
3. Modal swaps to per-player scoring: enter each player's points
4. Totals must add up to the team score before submit is enabled
5. Both captains hit "Confirm My Side" before the per-player stats count
6. After the game, the "Tag Opponents" button on the game card lets
   players leave 1–2 anonymous tags from a predefined list

## Tag system

After a confirmed game, each player can give 1–2 tags to each opponent
from a curated list. Tags are **anonymous** — the rated player never
sees who tagged them, only the aggregate. The list is positive + style
+ avoidance, all descriptive of how someone *plays*, never insults.

**Positive** — Plays for fun, Fair, Friendly, Patient with beginners,
Good sport, Encouraging.

**Style** — Competitive, Casual, Physical, Intense, Quiet, Talkative,
Steady.

**Avoidance** — Ambitious, Plays rough, Trash talks, Calls every foul,
Takes it too seriously.

Top 3–5 tags surface on the player's profile (positive tags first).
The find-opponents view can whitelist positive tags to surface
"people who play the way I like to play."

## Community-rated Elo seeding

After a new player finishes their first 3 matches, opposing players
who have 5+ matches themselves can rate the new player's form. First
3 ratings count. Once 2+ are in, the median snaps the new player's
Elo and they get a "vouched" badge. From then on, Elo moves the
normal way.

## Audience and intent

Europe first, Turkey and Poland specifically, then outwards. English
only. 3v3 only. No 4v4, no 5v5, no leaderboards, no paid features, no
photos, no identity verification. The community verifies itself; the
app coordinates people. See `MISSION.md` for the moral core.
