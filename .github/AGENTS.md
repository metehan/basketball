# Agent Instructions — Ball For All

These instructions apply whenever an AI agent makes a non-trivial change in this
repository. Read them before editing code, copy, or schema. Read `MISSION.md`
before changing any user-facing copy, and `plan.md` before changing product
behavior.

---

## 1. Stack and ground rules

- **Backend:** Node.js (CommonJS — `require`, never `import`), `better-sqlite3`,
  zero framework. Database file is `Ball For All.db` at the repo root.
- **Frontend:** vanilla HTML / CSS / JS in `public/`. No bundler, no framework.
  Mobile-first brutalist aesthetic.
- **Server:** `node server.js` (port `8080`). **Seed:** `node seed.js` (wipes and
  reseeds — only run when asked).
- **Auth:** token in `Authorization: Bearer <token>`. Passwords hashed as
  `sha256(password + "Ball For All_salt")`. Reuse `hash()` in `server.js`;
  don't invent a new scheme.
- **Audience:** Europe first (Turkey, Poland lead), then outwards. English only.
  3v3 only. No photos, no identity verification, no paid features.

## 2. Mission is load-bearing

The product exists to fight exclusion of ordinary players. Code and copy must
never collapse into the professional-sport status economy that `MISSION.md`
rejects.

- **Form, not rank.** The player-facing label is Form (Steady → Peak) with
  `−` / `+` sub-form. Numeric Elo stays internal.
- **No shame mechanics.** No public rating ladder, no harsh labels, no "king of
  the court" framing.
- **Records are public, not punishing.** W/L, peak Elo, and current streak can
  appear — they serve matchmaking, not ego. Win-streak and fair-play badges
  are allowed and encouraged. The mission only forbids using records to mark
  players as bad.
- **Tags describe how someone plays, never who they are.** Curated list only.
  Free-form text and insults are forbidden in the entire pipeline (UI,
  validation, storage, display).
- **Aggressive team-name fragments are banned.** Don't add to seed or allow in
  team creation: `Savage, Hard, Rough, Tough, Killers, Destroyers, Reapers,
  Slayers, Crushers, Warriors`. The arrays `TEAM_ADJ_BAD` and `TEAM_NOUN_BAD`
  in `seed.js` are the canonical avoid list.

## 3. Form system (the load-bearing deception)

The 10-row picker is intentional and the rationale is in `plan.md` /
`MISSION.md`. Preserve it.

| Picker row | Form                               | Selectable in self-claim? |
| ---------- | ---------------------------------- | ------------------------- |
| 1–3        | Bad / Off / Average (fake, greyed) | no                        |
| 4–7        | Steady / Solid / Reliable / Strong | yes                       |
| 8–10       | Sharp / Prime / Peak               | no (greyed)               |

- Source of truth: `/api/forms` in `server.js`. The mirror in `public/app.js`
  is only the network-fallback.
- Elo math: `K = 32 * min(1 + ln(1 + |Δ|) / 4, 1.5)`. Team power = average of
  member Elos.
- Community rating: opponents rate a new player's form after that player's
  third finished match. Two-to-three verified ratings snap the Elo; the player
  gets a vouched badge. Rater must be `vouched` themselves.
- Safety tags (3 raters from ≥ 2 distinct finished matches) trigger protective
  filtering: hide the affected player / team from default discovery. Reporters
  stay anonymous. The wording is gentle but unambiguous:
  - `Plays too physically`
  - `Language can be unfriendly`
  - `Disputes calls often`
  - `Game can become too intense`

## 4. Code conventions

- **Schema lives in `db.js`.** New tables, columns, indices, and migrations all
  go there. Migrations are inline `ALTER TABLE` blocks guarded by
  `PRAGMA table_info(...)` checks. Don't create side migration files.
- **Routes live in `server.js`.** Helpers near the top in this order: auth →
  forms → tags → safety thresholds → route handlers. Keep related logic
  together; don't scatter route helpers.
- **Captain-only actions are server-enforced and UI-gated.** Report Score,
  Cancel, Confirm Score, Propose, Disagree — captain-only on both sides. UI
  must not render these buttons to non-captains.
- **Anonymous signals.** `player_tags` and `player_ratings` never expose rater
  identity to the rated player; only the aggregate. Server returns aggregates;
  client must not render rater usernames.
- **Tags are validated against `ALL_TAGS` (positive + style + safety) on
  write.** Reads canonicalise via `canonicalTag()` so the legacy labels
  (`Plays rough`, `Trash talks`, `Calls every foul`, `Takes it too seriously`)
  display as the gentle wording. Keep the `LEGACY_TAG_MAP` table in sync with
  any new safety wording.
- **Two-tag-per-rater-per-rated-per-match limit** is enforced in one
  transaction at tag-write time. Don't relax it.
- **Score confirmation is two-step.** `proposed` ≠ `finished`. Apply Elo only
  after the second captain confirms. If captains disagree, set `disputed = 1`
  and hide the match from history.

## 5. Frontend rules

- Mobile-first. Test at ~457px width before claiming a UI fix is done.
- Icons are PNGs at `public/assets/icons/..._x96.png`. Add new icons at the
  same naming convention.
- Team flags are SVGs at `public/assets/team_flags/NN_snake_case.svg`. Validate
  the filename against `TEAM_FLAG_FILES` in `server.js`.
- Logo font whitelist: `TEAM_LOGO_FONTS` (Archivo, Bebas, Anton, Russo, Black
  Ops, Bungee, Marker, Faster). Logo text is uppercased A–Z / 0–9, max 5 chars.
- Colors are `#rrggbb`. Three logo colors (primary/secondary/tertiary) plus
  logo text color.
- Render the canonical Form label (`formLabel` / `formLabelPlain`) — never raw
  Elo — in primary UI surfaces.

## 6. Documentation discipline

- `MISSION.md` defines product values. **Read before changing copy.**
- `plan.md` defines intended behavior and the v1 acceptance criteria. Read
  before adding features.
- `README.md` describes **verified current behavior only.** Don't claim a
  planned feature as shipped.
- `report.md` is the inconsistency and safety audit. When you change safety
  logic, update the related finding.
- `ui-report.md` is the UI audit. When you fix a UI bug, mark the entry
  resolved or note why it isn't.
- Don't rewrite `MISSION.md` or `plan.md` without explicit user instruction.

## 7. Always update `log.txt`

After **every non-trivial change**, append a single line to `log.txt` at the
project root so the user can see current state at a glance.

Format:

```
[YYYY-MM-DD HH:MM] <one-line description of what you did>
```

Rules:

- One line per action or one tightly-scoped change set. Don't batch unrelated
  work into a single entry.
- Plain English, present tense, no marketing language, no emojis.
- Examples:
  - `[2026-07-10 14:22] Migrated legacy safety tags through canonicalTag().`
  - `[2026-07-10 14:31] Hid captain-only score controls from non-captains in app.js.`
  - `[2026-07-10 14:55] Added 3-rater / 2-match safety threshold in server.js.`
- Trivial edits (typo, whitespace, comment) do not need an entry.
- Append only. Never rewrite or delete past entries.
- If `log.txt` does not exist, create it with one header line:
  `# Ball For All — agent change log`
- Note: `*.log` is in `.gitignore`. If the user wants the log tracked in git,
  ask before changing `.gitignore`.

## 8. Anti-patterns (do not do these)

- Don't add a framework or bundler (React, Vite, Express, etc.).
- Don't expose Elo numbers in primary UI text — show Form.
- Don't add free-form tag input, insults, or new safety wording without first
  updating `MISSION.md`.
- Don't allow or seed aggressive team-name fragments.
- Don't add leaderboards, ranked ladders, or "crown the top player" features.
- Don't run `node seed.js` while the user is mid-test unless asked.
- Don't run `npm install` or modify `package.json` without asking.
- Don't change `MISSION.md` or `plan.md` without explicit user instruction.
- Don't introduce a separate test framework unless the user asks for one.

---

If a future change seems to require breaking one of these rules, stop and ask
the user first.