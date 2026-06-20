# BBMatch

3v3 street basketball matchmaker. Players claim an Elo tier, find opponents,
challenge, chat, post to a public board, and record scores that both captains
have to agree on. Elo updates automatically after every match.

## Run

```bash
npm install
npm start                  # boots server on :8080
node seed.js               # wipes + reseeds 100 users, 35 teams, ~50 matches
```

Default seed users all have password `pw`.

## Stack

- `server.js` — Node http + better-sqlite3, no framework
- `db.js` — schema, migrations, indices
- `public/` — vanilla HTML / CSS / JS, mobile-first brutalist aesthetic
- `seed.js` — reproducible demo data

## Layout

```
server.js         # routes for auth, teams, matches, board, messages, scoring
db.js             # users, teams, team_members, matches, availability,
                  # board_posts, messages, match_claims
public/
  index.html
  app.js          # 5 tabs: Board / Squad / Runs / Msgs / Me
  style.css
seed.js
```

## Tier scale

Self-claim ladder, global streetball framing — no regional slang:

| # | Tier             | Elo  |
| - | ---------------- | ---- |
| 1 | New to the Court | 800  |
| 2 | Sunday Regular   | 950  |
| 3 | Open Gym Rat     | 1050 |
| 4 | Squad Anchor     | 1150 |
| 5 | Court General    | 1250 |
| 6 | Club Level       | 1350 |
| 7 | Pro Path         | 1500 |
| 8 | World Class      | 1700 |

Elo moves up or down after every match using standard Elo with margin-of-
victory multiplier (K = 32 × min(1 + ln(1 + |Δ|) / 4, 1.5)). Each player on a
team gets the same delta, team `power` recomputes as the average of member
Elos.

## Scoring flow

1. Captain opens a proposed match, hits "Report Score"
2. Submits team totals (e.g. 21-18)
3. Modal swaps to per-player scoring: enter each player's points
4. Totals must add up to the team score before submit is enabled
5. Both captains hit "Confirm My Side" before the per-player stats count
