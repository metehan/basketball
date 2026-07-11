# Ball For All UI Audit — 2026-07-04

## Scope

I tested `http://localhost:8080/` with seeded users (`mertdemir` / `pw`) and a temporary fresh account. I read `MISSION.md` first and reviewed the main UI against the mission: welcoming participation, fair matching, clear Form language, and healthy competition.

Evidence sources:
- Kapture browser DOM/actions across auth, onboarding, Home, Courts, Team, Games, Friends, Inbox, and Profile.
- Local API checks against `/api/feed`, `/api/users/:id`, `/api/courts/:id`.
- Database checks for seeded users, teams, matches, tags, forums, and schema.

Note: screenshots were partly blocked by another Chrome extension in the connected browser profile, so this report relies on DOM/action evidence rather than image-only claims.

## Critical Issues

### 1. DM buttons are dead

**Severity:** Critical  
**Area:** Messaging / routing  
**Evidence:** Team discovery and Friends both render `DM` buttons. Clicking a Team DM button left the user on the same Team view with no modal, no thread, and no visible error.

Root cause from code:
- `messageUser(id)` sets `state.tab = 'messages'` and calls `render()`.
- `render()` has no `messages` branch.
- Bottom navigation also has no Messages tab, even though `renderMessages()` and `renderThread()` still exist.

**Impact:** Users are repeatedly offered a core social action that does nothing. This hurts coordination and makes the app feel broken.

**Suggested fix:** Either restore the Messages tab and route, or replace all `DM` buttons with a working modal/thread entry point.

### 2. Profile game history is global, not personal

**Severity:** Critical  
**Area:** Profile / match history  
**Evidence:** Mert's profile showed:
- `No games yet`
- `W 0`, `L 0`
- A long Recent Games list immediately below
- Many recent rows with the user's side rendered as `—`

API evidence: `/api/feed?limit=5` returned global matches where `my_team_a = 0` and `my_team_b = 0`. The profile uses this feed as personal history.

**Impact:** The profile contradicts itself and teaches the user not to trust their record. This is especially damaging because the mission depends on fair matching and credible Form movement.

**Suggested fix:** Profile should use a user/team-specific history endpoint, or `/api/feed` should support `mine=1`. Do not render global matches as personal recent games.

### 3. Non-captains can open captain-only score reporting

**Severity:** Critical  
**Area:** Games / score reporting  
**Evidence:** Logged in as `mertdemir`, a non-captain member of `Casual Game`, the Games tab showed `Report Score` on a proposed match. The final-score modal opened normally. Submitting returned a `captain only` toast from the server.

**Impact:** The UI invites players into a dead-end flow and makes score reporting feel unreliable.

**Suggested fix:** Only show `Report Score`, `Cancel`, `Confirm Score`, and score-thread creation controls to eligible captains. Non-captains can see status but should not see captain-only actions.

## High Issues

### 4. Court discussion cards render `undefined replies`

**Severity:** High  
**Area:** Courts / forum  
**Evidence:** Opening `Bahçelievler court` showed the discussion card:

`Best time to play on weekdays?`  
`undefined replies · 3 Jul · 19:57`

API evidence: `/api/courts/8` returns `recent_subjects` without `reply_count`, while `viewCourt()` renders `s.reply_count`.

**Impact:** Visible broken data on a primary discovery surface.

**Suggested fix:** Include `reply_count` in `/api/courts/:id` recent subjects or make the client fall back to `0`.

### 5. Seeded forum subject bodies are invisible in detail

**Severity:** High  
**Area:** Forum  
**Evidence:** Court detail showed a discussion with a seeded `body`, but opening the subject showed `No messages yet` until I posted a test reply. Database/API confirmed `forum_subjects.body` exists while `forum_messages` can be empty.

**Impact:** Discussion threads can look empty even when they have starter text.

**Suggested fix:** Render `subject.body` as the first post when no corresponding `forum_messages` row exists, or migrate seeded subjects so every subject body has an initial message.

### 6. Current tag data still contains old/aggressive labels

**Severity:** High  
**Area:** Profile / safety language  
**Evidence:** Mert's profile displayed `Trash talks`. Database still contains old tags:

`Ambitious`, `Calls every foul`, `Plays rough`, `Takes it too seriously`, `Trash talks`

The current runtime tag list uses the gentler safety labels, but existing seed data was not migrated.

**Impact:** Profiles can violate the newer language direction and confuse safety filtering because old and new safety tags coexist.

**Suggested fix:** Add a migration/seed cleanup from old tags to canonical tags, then enforce canonical tags at read time too, not only write time.

### 7. Users can belong to multiple teams, but the UI assumes one

**Severity:** High  
**Area:** Teams / membership model  
**Evidence:** `/api/teams/:id/join` only enforces uniqueness per `(team_id, user_id)`, not one team per user. `/api/my-team` returns `LIMIT 1`.

**Impact:** If a user joins multiple teams, "My Team" becomes ambiguous and match history/actions can attach to unexpected teams.

**Suggested fix:** Decide the model. If one active team is intended, enforce it in the database/API and hide `Join` when already on a team. If multiple teams are intended, the UI needs a team switcher.

## Medium Issues

### 8. Courts discovery is a long global list with no visible filter

**Severity:** Medium  
**Area:** Courts discovery  
**Evidence:** Courts page lists all cities together: Ankara, Berlin, Istanbul, Izmir, Kraków, London, Warsaw. The API supports `city`, `q`, and `near`, but the UI exposes none of them.

**Impact:** The first court-finding experience is noisy and not very local, which works against "find a place to play."

**Suggested fix:** Add city/search controls and optionally default to the user's inferred/home city or favorite courts.

### 9. Fresh Form picker order is confusing on mobile

**Severity:** Medium  
**Area:** Onboarding  
**Evidence:** Fresh account first-run Form picker renders locked `Sharp`, `Prime`, `Peak` first, then selectable `Steady`, `Solid`, `Reliable`, `Strong`, then locked `Bad`, `Off`, `Average`.

**Impact:** The safe starting choices are in the middle of a long list. A hesitant new player first sees high-level locked choices, not the "where would you feel comfortable starting?" feeling from the mission.

**Suggested fix:** Rework first-run copy/order so the selectable safe choices are immediately understandable. Keep context rows if desired, but make the decision area obvious.

### 10. Bottom navigation wraps into two rows on mobile

**Severity:** Medium  
**Area:** Navigation / mobile UX  
**Evidence:** At a 457px-wide viewport, the seven bottom nav items split into two rows. This eats vertical space and makes primary navigation feel heavier than the content.

**Impact:** Frequent workflows require more scanning and the nav visually dominates compact screens.

**Suggested fix:** Reduce visible top-level tabs, move secondary items into a menu, or use a horizontally scrollable nav with clear active state.

### 11. Chat affordances appear on cancelled/proposed matches without clear availability

**Severity:** Medium  
**Area:** Games / forum integration  
**Evidence:** Cancelled matches still show `Chat`. Proposed matches show `Chat`, but the modal says no thread exists until both captains confirm, then offers a start-thread form that is captain-only server-side.

**Impact:** Users are invited into chat paths that may not exist or may be permission-gated after the fact.

**Suggested fix:** Show a disabled/educational state for unavailable chat, or only show `Chat` once a thread exists.

## Lower Issues / Polish

### 12. Auth datalist contains stale example usernames

**Severity:** Low  
**Area:** Auth  
**Evidence:** The login username datalist suggests names like `jayreed` and `mikewest`, but the current seed usernames are names like `mertdemir`, `cemdemir`, etc.

**Impact:** Minor polish issue, but it makes local testing and demo flow less discoverable.

**Suggested fix:** Populate suggestions from seeded/demo users or remove the datalist.

### 13. Kapture/browser profile extension pollution

**Severity:** Low for product, high for audit tooling  
**Area:** Test environment  
**Evidence:** The connected Chrome profile injected unrelated extension DOM/scripts (`YouTube Downloader by Addoncrop`, `Keyboard ASMR`) and sometimes blocked screenshots.

**Impact:** Not an app bug, but it can distort future visual audits.

**Suggested fix:** Use a clean browser profile for Kapture UI testing.

## Recommended Fix Order

1. Restore/fix messaging route or remove all dead DM buttons.
2. Fix Profile to use personal/team-specific match history.
3. Hide captain-only score controls from non-captains.
4. Fix court/forum API-client contract (`reply_count`, subject body rendering).
5. Migrate stale tag data to the canonical tag list.
6. Decide and enforce one-team vs multi-team membership.
7. Improve Courts filtering and mobile nav/onboarding polish.

## Validation Plan

After fixes:

1. Log in as `mertdemir` / `pw`.
2. From Team and Friends, click `DM`; verify a thread opens and sending a message persists.
3. Open Me; verify W/L summary and Recent Games only include the user's teams and never render `—` as the user's side.
4. Log in as a non-captain; verify score/cancel/confirm controls are hidden.
5. Open a court with discussions; verify reply count is numeric and starter text appears in thread detail.
6. Inspect profile tags; verify only canonical tags are displayed.
7. Try joining another team while already on one; verify the intended product rule is enforced or a team switcher exists.
