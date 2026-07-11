# Ball For All — Inconsistency and Safety Audit

## Executive summary

The mission, plan, README, and implementation describe four different stages of
the product. The implementation contains meaningful parts of the planned
prototype, but the README presents several planned behaviors as complete and the
v1 checklist is not yet satisfied.

The most urgent gap is player safety. Negative behavior signals are compatible
with the mission: pretending dangerous fouls or hostile language do not exist
would leave newcomers unprotected. The current problem is not the existence of
negative tags. It is that their wording is uneven, their provenance is not
enforced, and repeated safety signals do not change discovery or matchmaking.

Recommended order of work:

1. Make safety tags trustworthy and use repeated signals to protect discovery.
2. Resolve the Form-picker and public-status tensions with the mission.
3. Make `plan.md` internally consistent, then finish or explicitly defer its v1
   acceptance criteria.
4. Rewrite `README.md` from verified behavior after those decisions are made.

## How this audit treats the sources

- `MISSION.md` defines product values and the emotional contract with players.
- `plan.md` defines intended behavior and the current v1 acceptance criteria.
- `README.md` claims what the repository currently does.
- The schema, server, and client are executable ground truth for current
  behavior.

An item marked **principle conflict** needs a product decision. **Internal
contradiction** means the written plan disagrees with itself. **Missing
implementation** means the plan is coherent but unfinished. **Unsafe enforcement
gap** means the interface suggests a protection the server cannot guarantee.
**Stale documentation** means the README describes behavior not present in code.

## Critical findings

### 1. Safety tags cannot yet support safe filtering

**Classification:** Unsafe enforcement gap

The plan says tags are left after a confirmed match, only for opponents, and are
limited to one or two per opponent per match (`plan.md:137-140`,
`plan.md:178-184`, `plan.md:204-210`). The current implementation does not
preserve those guarantees:

- The client builds the picker from both teams and removes only the current
  user, so teammates can be tagged (`public/app.js:1037-1045`).
- The server accepts an optional `match_id` but does not verify that the match
  exists, is finished, contains the rater, or places the rated player on the
  opposing team (`server.js:346-366`).
- The two-tag limit is checked per request, not per match. Repeated requests can
  add more distinct tags (`server.js:353-365`).
- The database uniqueness rule prevents the same rater from repeating the same
  tag forever, but it does not establish valid match provenance
  (`db.js:125-135`).

This matters more for safety tags than ordinary style tags. A threshold cannot
protect players fairly unless every contributing signal comes from a real,
finished game and an eligible opponent.

**Recommended resolution:** Require a valid finished `match_id`; verify that
rater and rated player were opponents in that match; enforce a maximum of two
tags for that rater/rated/match tuple in one transaction; and make the UI list
only opponents. Preserve anonymity in player-facing responses while retaining
server-side provenance for abuse prevention.

**Decided resolution:** I agree implement this.

### 2. Repeated unsafe behavior has no protective effect

**Classification:** Principle conflict and missing implementation

The mission explicitly asks whether a player played safely and says community
signals should improve the next match (`MISSION.md:293-319`). It also says the
system must help beginners find beginner-friendly games
(`MISSION.md:345-365`). The plan currently keeps avoidance tags visible but out
of filtering (`plan.md:190-214`), and the implementation filters teams only by
power and optional city before sorting by schedule overlap
(`server.js:451-489`).

That combination records dangerous behavior without using it to protect the
next player.

**Recommended resolution:** Treat the following as safety-related behavior,
using gentle but unambiguous wording:

| Current wording        | Recommended wording         |
| ---------------------- | --------------------------- |
| Plays rough            | Plays too physically        |
| Trash talks            | Language can be unfriendly  |
| Calls every foul       | Disputes calls often        |
| Takes it too seriously | Game can become too intense |

Activate protective filtering only when the same safety signal is submitted by
three independent players across at least two verified finished matches. Once
that threshold is reached, hide the affected player or team from everyone's
default discovery results. Provide an explicit override with a clear aggregate
warning; never reveal reporter identities.

`Ambitious` is not unsafe behavior. It appears in the runtime and README
avoidance list (`server.js:110-116`, `public/app.js:132-136`,
`README.md:97-101`) but not in either canonical list in the plan
(`plan.md:161-168`, `plan.md:504-531`). Remove it from avoidance or reclassify
it as a neutral style tag.

**Decided resolution:** I agree implement this. Each team have a player like this should be also marked with warning symbol.

### 3. A single captain can finalize a score and Elo

**Classification:** Missing implementation and documentation gap

The plan requires the opposing captain to confirm a reported team score before
it becomes final (`plan.md:254-269`). Instead, the first captain's score request
sets the match to `finished` and immediately applies Elo
(`server.js:627-647`). The second confirmation flow applies only to per-player
point claims (`server.js:890-947`), not the team result.

The README's narrower statement that both captains confirm before per-player
statistics count is accurate (`README.md:77-85`), but it does not expose the
more important fact that the team result and Elo are already final.

**Recommended resolution:** Separate `reported` from `finished`. Store the
reporting captain and proposed score, show the other captain a confirmation
card, and apply Elo only after confirmation. A rejected or expired report must
not affect Elo.

**Decided resolution:** Implement this

## Significant product conflicts

### 4. The fake negative Forms conflict with humane calibration

**Classification:** Principle conflict

The mission rejects ladder language, harsh labels, public judgement, and the
term “Bad player” (`MISSION.md:130-158`, `MISSION.md:264-319`,
`MISSION.md:414-444`). The plan nevertheless defines a “form ladder,” shows
`Bad`, `Off`, and `Average` as deliberately fake rows, calls hiding that fact a
“load-bearing deception,” and lets raters select `Bad`
(`plan.md:380-433`). The client implements that full rating picker under the
heading “Rate [player]” (`public/app.js:1123-1153`).

The intent—giving hesitant newcomers emotional room below the first real
Form—is consistent with the mission. The mechanism is not. In the rating flow,
selecting `Bad` is functionally labelling another player, not merely providing
private context for one's own self-pick.

**Recommended resolution:** Keep bounded self-placement and community
calibration, but remove fake insulting rows from the rating flow. Ask directly
whether the player's current Form seemed lower, about right, or higher, or show
only the seven real Forms. If the self-pick needs visual space below `Steady`,
use non-judgmental descriptions rather than a deception shared across two
different workflows.

**Decided resolution:** Bad form doesn't mean bad player. You are being too gentle and no one can have "bad form".

### 5. Technical ratings and records are more prominent than the mission allows

**Classification:** Principle conflict

The mission says players should see Form rather than a technical rating, rejects
a visible loss record, and says win/loss records must not become identity
(`MISSION.md:199-220`, `MISSION.md:321-343`, `MISSION.md:395-412`,
`MISSION.md:481-501`). The profile shows exact last-game Elo change, wins,
losses, and peak Elo (`public/app.js:1382-1419`). Its recent-games section adds a
prominent win/loss bar and labels each result `WIN` or `LOSS`
(`public/app.js:1428-1478`). The authenticated user-profile API also returns
exact Elo, peak Elo, wins, and losses for any requested user
(`server.js:309-331`).

The plan itself asks for W/L and `+/- Elo` in match history
(`plan.md:304-312`), so this is not merely unfinished code; product intent is
split.

**Recommended resolution:** Decide whether records are private utility or
public identity. A mission-aligned default would keep scores in personal match
history, show Form movement without exact Elo, remove numeric peak Elo, and not
return technical ratings from other-player profile endpoints. Team-level
results can remain available where they are needed to understand a specific
game.

**Decided resolution:** Records can be public no problem. So users should be able to see their competitors for the matches. We don't want to mark players but game as it's nature competitive. Hiding losses won't help good matchmaking. If a team in win streak we can praise them thats also fine praising someone doesn't mean saying others you are bad.

## Internal contradictions in `plan.md`

### 6. Vouching rules describe incompatible thresholds

**Classification:** Internal contradiction and missing enforcement

The flow says any player can rate after the newcomer's third match and the
player becomes vouched after two ratings (`plan.md:96-108`). The edge-case rules
then require three ratings to converge, at least two different opposing teams,
and raters with five confirmed matches (`plan.md:110-118`). The README combines
parts of both versions (`README.md:107-113`).

Current code implements a third version:

- A rater must be `vouched`, which is not the same as having five confirmed
  matches (`server.js:369-378`).
- A rated player does not need three completed matches before appearing in the
  pending list (`server.js:409-430`).
- The rater only needs one historical finished game against the player; the
  submitted optional match is not verified (`server.js:383-396`).
- The player is snapped and vouched as soon as two ratings exist
  (`server.js:184-203`).
- Different opposing teams are not required.

**Recommended resolution:** Write one canonical rule before changing code. The
current product direction implies: prompt only after the rated player's third
finished match; require raters to have five confirmed matches; accept at most
three verified opponent ratings; require ratings from at least two opposing
teams; and state explicitly whether snapping occurs at two or three. If early
snap at two is retained, remove “require 3 ratings to converge.”

**Decided resolution:** Three is enough. No need for five matches. 

### 7. Reports are simultaneously out of scope and required for v1

**Classification:** Internal contradiction

The plan excludes moderation tools, report buttons, and dispute resolution
(`plan.md:36-53`) but later requires a “this score is wrong” report for v1
(`plan.md:275-284`, `plan.md:549-554`).

**Recommended resolution:** Distinguish a bounded score-dispute signal from a
general moderation system. Keep full moderation out of scope, but explicitly
include score rejection and safety-tag provenance because both protect match
integrity.

**Decided resolution:** Since both captains agree with the score no need for dispute resolution. If captains are not agreeing we can hide the match from history. 

### 8. The canonical tag list has drifted

**Classification:** Internal contradiction and stale documentation

Both lists in the plan contain 17 tags and omit `Ambitious`
(`plan.md:142-168`, `plan.md:504-531`). The README and runtime contain 18 tags
by adding `Ambitious` to avoidance (`README.md:87-105`, `server.js:92-117`).

The README also claims positive tags appear first and can be used as an
opponent whitelist (`README.md:103-105`). The server orders profile tags only by
count (`server.js:334-343`), the client renders that order unchanged
(`public/app.js:1375-1409`), and team discovery has no tag parameter or filter
(`server.js:451-489`).

**Recommended resolution:** Adopt one versioned canonical list shared by the
server and client. Split it into positive, neutral style, and safety behavior;
then document separately which categories affect discovery.

**Decided resolution:** Give me more details don't do anything. 

## Missing v1 implementation

The following items are coherent planned work but are not present in current
ground truth:

| Planned capability                                              | Evidence of intent                                      | Current ground truth                                                                                                                                                                                        |
| --------------------------------------------------------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Games this week, geolocation, coordinates, and distance sorting | `plan.md:216-252`, `plan.md:570-590`                    | Teams store only city/court and discovery sorts by Form plus availability (`db.js:22-34`, `server.js:451-489`). Repository search finds no geolocation, coordinates, distance, or haversine implementation. |
| Tap-counter scoring                                             | `plan.md:275-280`, `plan.md:579-580`                    | Team and player scores use numeric inputs (`public/app.js:913-935`, `public/app.js:965-1003`).                                                                                                              |
| Rescheduling and cancellation reasons                           | `plan.md:260-263`, `plan.md:542-545`                    | Cancellation takes no body and stores only `cancelled` (`server.js:650-662`, `public/app.js:1028-1034`).                                                                                                    |
| Seven-day expiry and stale-claim archival                       | `plan.md:267-269`, `plan.md:549-553`                    | No expiry/archive state or job exists in the match schema or routes (`db.js:46-60`, `server.js:612-700`).                                                                                                   |
| Attendance and wrong-score signals                              | `plan.md:281-284`, `plan.md:552-554`                    | No attendance or dispute fields/routes exist in `db.js:46-60` or the match routes at `server.js:612-700`.                                                                                                   |
| Rematch action                                                  | `plan.md:304-310`, `plan.md:542-544`                    | Finished game cards offer only tagging and chat (`public/app.js:817-865`).                                                                                                                                  |
| “Players I've played” list                                      | `plan.md:311-312`, `plan.md:542-545`                    | The profile contains Form, tags, and recent games only (`public/app.js:1371-1425`).                                                                                                                         |
| Positive-tag and safety filtering                               | `plan.md:190-214`, `plan.md:567-568`, `plan.md:583-584` | Discovery accepts power and city criteria only (`server.js:451-489`).                                                                                                                                       |
| Structured fill-in card tied to a partial roster                | `plan.md:222-231`, `plan.md:288-302`                    | `looking` exists as a generic board-post kind, but posts have only author, kind, body, and timestamp (`db.js:81-92`).                                                                                       |

The v1 checklist therefore is not complete. In particular, items 4, 5, 6, and
8 in `plan.md:570-590` are only partial or absent.

## Confirmed implementation

The documentation should not undersell what is already present:

- Seven real Forms, plus/minus labels, bounded self-claim, and the current fake
  rows are implemented (`server.js:29-83`, `public/app.js:316-351`).
- City is stored on teams and can filter team discovery (`db.js:22-34`,
  `server.js:451-489`). This is manual city filtering, not “near me.”
- Four board post kinds and client filters exist (`db.js:81-92`,
  `server.js:780-811`, `public/app.js:1163-1246`).
- Per-match group chat is implemented and membership-gated
  (`db.js:152-160`, `server.js:665-699`).
- Tags, aggregate profile display, and basic community ratings exist
  (`db.js:122-150`, `server.js:334-430`, `public/app.js:1036-1160`). Their
  safety and eligibility constraints remain incomplete as described above.
- The profile has a recent game history and a vouched badge
  (`public/app.js:1371-1478`). Rematch and played-player discovery do not exist.
- Board seed data, European cities, and courts have replaced the earlier
  US-only seed direction (`seed.js:57-65`, `seed.js:310-347`).

## README and previous-review drift

`README.md` currently mixes implemented behavior with intended behavior. Its
strongest inaccurate claims are positive-first tag display, positive-tag
whitelisting, and the exact community-rating eligibility rules
(`README.md:87-113`). These should be moved to a “planned” section or removed
until enforced.

This audit replaces the previous project review because that review described
the pre-Form codebase, obsolete tier names, older line counts, and defects that
have since changed. For example, current scoring rejects rescoring a finished
match (`server.js:627-647`), claim replacement is now transactional
(`server.js:890-931`), and Forms are exposed by the server rather than existing
only as a client constant (`server.js:238-249`, `public/app.js:48-56`). Security
observations from the old review may still be valid, but they are outside this
mission/plan/ground-truth audit and should be re-audited separately rather than
copied forward as current fact.

## Reconciliation sequence

1. Update the mission and plan together to state that observable harmful
   behavior must be signalled humanely and can trigger protective filtering.
2. Make tag provenance enforceable, adopt the revised wording, and implement
   the three-independent-player/two-finished-match threshold.
3. Resolve the Form picker, vouch threshold, public records, and score
   confirmation decisions before further implementation.
4. Implement or explicitly defer each remaining v1 checklist item; do not call
   the prototype v1-ready while the checklist remains partly aspirational.
5. Rewrite the README last, describing only verified current behavior and
   linking to `plan.md` for future work.
