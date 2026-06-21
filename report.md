# BBMatch — Project Review

## What it is

A single-binary 3v3 streetball matchmaker. Players self-claim an Elo tier, mark availability, find squads by power + schedule overlap, challenge each other, record and confirm scores, and climb a real Elo ladder. Stack is intentionally minimal: Node `http` + `better-sqlite3` on the server, vanilla HTML/CSS/JS in the browser, no build step.

**Stats:** ~3,900 lines across 6 files (server 772 / db 173 / seed 197 / app 1320 / css 1412 / html 23). DB currently has 101 users, 35 teams, 56 matches, 457 availability slots.

## What's good

**Clear, opinionated product.** The README nails scope and the tier names ("Sunday Regular" → "World Class") have voice without being corny. The 8-tier self-claim ladder is a great UX choice — it solves the cold-start problem (real Elo needs matches; newcomers can't get matched) without being a gimmick, because claim-tier Elo is overwritten as soon as the player actually plays.

**Elo implementation is correct and tasteful.** `server.js:28-89`. Standard expected-score formula, margin-of-victory multiplier capped at 1.5×, K=32 base, team power recomputed as the rolling average of member Elos. The `peak_elo` / `last_elo_change` columns are a nice touch — the profile page leans on them well.

**The dual-captain confirmation flow for per-player scoring is a standout.** `match_claims` rows carry `captain_a_confirmed` and `captain_b_confirmed` flags; the leaderboard only counts points where both are 1 (`server.js:692-705`). This prevents one captain from stuffing the stat sheet. The server-side enforcement (captain-only on submit, totals must add up to the agreed team score) is the right place for this logic.

**Mobile-first CSS is genuinely good.** Fixed header + bottom nav, `100dvh`, `env(safe-area-inset-*)`, GPU promotion with `translateZ(0)`, `overscroll-behavior` and `touch-action` tuned to prevent rubber-band jitter on iOS. Brutalist aesthetic is consistent — chunky 4-6px shadows, high-contrast palette, Archivo Black for display. Not easy to pull off in 1,400 lines.

**Schema and migrations are reasonable.** WAL journal mode, foreign keys on, sensible indices on `teams(looking, power)`, `matches(status, created_at)`, `availability(user_id)`, `messages(sender_id, recipient_id, created_at)`. The skill→Elo migration in `db.js:130-167` handles an older schema cleanly (copy + recreate rather than risky column rename).

**Seed is realistic and reproducible.** 100 users with Elo ~N(1200, σ≈150), tier-appropriate name pools, varied roster sizes (1-8 players), mix of match statuses. Good for demos and tests.

## What needs work

### Security — the biggest issue by far

**Passwords are SHA-256 with a static, public salt.** `server.js:10-12`, `seed.js:6`. There is no per-user salt, no pepper, and no key stretching. SHA-256 is GPU-crackable at billions of hashes/sec; a static salt only stops rainbow tables, not attacks. With `better-sqlite3` you have synchronous bcrypt/scrypt/argon2 available trivially. The `.db`, `.db-shm`, and `.db-wal` files in the repo root also expose the entire user database to anyone who clones — credentials, messages, the lot. These should be in `.gitignore` (they're partially there) and passwords must not be readable from disk in recoverable form.

**Session tokens are random but never invalidated.** `server.js:8,14-16,134-145,567`. A 24-byte hex token is fine cryptographically, but `SESSIONS` is an in-memory `Map` that grows forever — there's no logout-on-server, no expiry, no rotation. A leaked token is good until the process restarts. For a demo it's OK; for anything real you need server-side expiry and a logout endpoint that deletes the entry.

**Auth surface has holes.**
- `getUser` at `server.js:18-25` does no rate limiting on login/register. Trivial to brute-force a known username list (`/api/users?q=` returns up to 20 names; the seed gives them away).
- No CSRF protection on state-changing endpoints. The bearer header helps for XHR but the `Access-Control-Allow-Origin: *` (`server.js:103`) means any origin can call these APIs once it has a token. At minimum, scope that header to the actual origin or drop it entirely for same-origin deployments.
- `/api/me` PATCH returns a 400 telling the client it's read-only (`server.js:156-161`) — fine, but there's no body validation on `/api/register` beyond non-empty; no length cap on username, no character whitelist, allowing very long strings or control characters into the DB.

**`renderBoardPost` and `renderThread` interpolate unescaped usernames into avatars (`public/app.js:1017, 1094`).** You do call `escape()` on `body`, but the seed-produced usernames are mostly fine — still, defense-in-depth would have `initial()` strip non-letters.

### Elo & ranking correctness

**`applyEloToMatch` is not idempotent.** Running it twice on the same match double-counts. There's no check that prevents re-running (e.g., if `/api/matches/:id/score` is called twice). The `finished_at` is set once but `score_a`/`score_b` can be re-POSTed and the deltas apply again. Either reject re-scoring of finished matches or store and replay from a deltas log.

**Per-player scoring and team Elo can disagree.** Player A on team 1 gets the team-average delta even if they scored 0 (and a benchwarmer who dropped 10 gets the same). For casual 3v3 this is probably fine, but the README's per-player claim flow implies individual stats matter — yet Elo doesn't reflect them. Either drop per-player scoring's pretensions of stats, or weight Elo by minutes-played/points-scored when you have confirmed claims.

**Self-claim tier Elo is one-shot.** A player claims tier 8 (1700), never plays, and sits at 1700 forever, dominating match scoring when they finally do show. Consider: claim tier seeds a starting Elo, but require N matches before it stabilizes, or decay unplayed claims.

**`team_members` has no role constraint enforcement.** `db.js:37` says `role DEFAULT 'player'` but accepts anything. With multiple captains inserted by a race, you'd have two captains and no rule prevents it. Add `CHECK(role IN ('captain','player'))`.

**Captain identity can desync.** When the captain leaves (`/api/teams/:id/leave`), the team is deleted only if empty (`server.js:319-326`), but the next-most-senior member is never promoted. The team just becomes captain-less. Either pick a new captain automatically or surface this in the UI.

**`needs_claim` defaults to 0 for seeded users but 1 for self-registered ones** (`db.js:16`, `server.js:132`). The skip-claim path hits `/api/claim-elo` with `tier: 4` (`public/app.js:959`), which is fine, but `last_elo_change` is reset on skip — losing any prior delta. Minor.

### Concurrency & data integrity

**better-sqlite3 is synchronous, which is great for single-process Node, but there is no transaction around the read-modify-write of "submit claims then both-captains confirm."** A captain could POST `/claims` while the other is also POSTing. The `DELETE FROM match_claims WHERE match_id = ? AND team_id = ?` at `server.js:663` will wipe the other side's just-submitted data. Wrap the read+replace in a `db.transaction`.

**`/api/teams/:id/join` catches the unique-constraint error generically** (`server.js:305-311`). If a non-unique-constraint error occurs (e.g., DB locked), it's misreported as "already on team."

**No `ON DELETE CASCADE` on `teams.captain_id`.** Delete a user who is still a captain and the FK from `teams.captain_id → users.id` breaks the migration in `db.js` (`teams` table created with the FK but no cascade). Either cascade or null-out the captain on user delete.

### API design

**Route parsing is fragile.** Regex/startswith chains like `url.pathname.match(/^\/api\/teams\/\d+$/)` and `url.pathname.match(/^\/api\/teams\/\d+\/toggle$/)` (`server.js:249, 289, 299, 314, 372, 393, 524, 602, 624, 676`) — these are ordered by hand. The `/teams/:id` GET block is matched by `startsWith('/api/teams/')` AFTER the PATCH regex, which works because `parseInt` quietly returns NaN for `/toggle`, but a typo will silently route to 404. A tiny router (`map[method+path]`) would make this readable and testable.

**Inconsistent error shapes.** Some endpoints return `{ error: '...' }`, `/api/login` returns `{ error: 'invalid credentials' }` with 401, `/api/register` returns 400 on duplicate. This is fine, but `/api/teams/:id/join` returns 400 on duplicate, while `/api/teams` returns 400 with a different key style. Pick a contract.

**The `/api/feed` query is doing a lot in JS** (`server.js:451-495`) — the `my_team_a`/`my_team_b` flags, the `outcome` decoration, the `COALESCE(m.finished_at, m.play_time, m.created_at)` ordering. This is readable but a per-row follow-up query would be cleaner as a single SQL with a CASE expression.

**`/api/users?q=` returns ELO of other users** (`server.js:588-598`). For a "find by username" endpoint used in DM search, exposing Elo is a leak that aids target selection (find the weakest player to harass). Consider returning the data only after the searcher is matched to the user, or just username + id.

### Client-side

**`renderMessages` mutates `state.openThread` to null on read but doesn't clear `activeThread`** (`public/app.js:1061-1067`). Once you open a thread from a DM button, you can never go back to the inbox view cleanly without a hard re-render — there's no back button inside the thread except the explicit one.

**The tier ladder `ELO_TIERS` is duplicated client (`public/app.js:65-74`) and server (`server.js:33-42`).** Drift is inevitable. Since the server is the source of truth, expose `/api/tiers` and let the client fetch once.

**`renderSchedule` is dead code.** Defined at `public/app.js:820-911` but never referenced anywhere in `render()` (`public/app.js:175-185`). The "Schedule / Court Time" tab promised by the README's "5 tabs: Board / Squad / Runs / Msgs / Me" (`README.md:32`) doesn't exist; it's only reachable if a future tab is wired up. Either ship the tab or delete ~90 lines.

**`renderFeed` is similarly dead.** `public/app.js:915`.

**All event handlers are attached via `window.foo = ...` and inline `onclick`.** Works, but you can't audit "what fires on this page" without grepping strings. A small `addEventListener` on delegation roots would scale better and survive a future framework migration.

**Elo `peak_elo` is updated in `applyEloToMatch` using `MAX(peak_elo, elo + ?)`** (`server.js:70`) — but `elo` here is the value *before* the delta is applied, so `peak_elo` is being compared against `elo` not `elo + delta`. Wait — re-reading: it's `elo + ?` (the new value) inside the MAX. Correct. Just hard to read; a comment would help.

**CSS uses `100dvh` correctly but `html { overflow: hidden }` plus `body { overflow: hidden }` plus `.app { overflow-y: auto }`** (`style.css:23,42-51,67-78`) — three nested scroll contexts is fragile on Android Chrome where dynamic viewport behavior is uneven. Worth testing on a low-end Android before shipping.

### Operational

- No structured logging. `console.error(e)` at `server.js:765` and one `console.log` on listen.
- No graceful shutdown. `SIGTERM` kills in-flight requests and loses the `SESSIONS` map (acceptable for sessions, but matches in mid-confirm could leave half-applied state).
- The WAL files are committed to the repo (`bbmatch.db`, `bbmatch.db-shm`, `bbmatch.db-wal`). Either `.gitignore` all three or only commit the schema, not data. Right now anyone with repo access gets all passwords (in sha256, but crackable).
- No tests. For a deterministic system with a clear Elo formula and migration logic, this is the single highest-ROI addition. A 50-line test file that asserts Elo moves in expected directions and that migrations are reversible would catch the obvious regressions.

## Priority recommendations

1. **Switch password hashing to argon2id (or bcrypt).** One-line change, eliminates the largest single risk.
2. **Gitignore the .db files and add a fixture-loading path for development.**
3. **Wrap the claims submit+confirm in a transaction** and reject re-scoring of finished matches.
4. **Make `/api/tiers` the source of truth**, delete the client copy, ship the Schedule tab or delete its code.
5. **Add basic tests** — Elo math, migration smoke test, auth round-trip.
6. **Rate-limit `/api/login` and `/api/register`** — even a per-IP token bucket in a `Map` is enough for v1.

The bones here are good: the product idea is clear, the schema is sane, the Elo logic is sound, and the front-end is genuinely nice to look at for ~1,300 lines of vanilla JS. The work to get it production-ready is concentrated in security and one or two correctness fixes — not a rewrite.
