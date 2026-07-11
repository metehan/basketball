const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');

// ===== HELPERS =====

function haversineKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function navigateUrl(latitude, longitude, label) {
  const safe = (label || '').replace(/[^\w\s\-\u00C0-\u017F]/g, '');
  const q = encodeURIComponent(safe ? `${safe}` : `${latitude},${longitude}`);
  // Generic fallback that works on Android + iOS + desktop.
  return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}&query_place_id=${q}`;
}

// Build the home-screen payload for a user. See next.md §4f.
function buildHomeFeed(userId) {
  const me = db.prepare('SELECT id, username, elo FROM users WHERE id = ?').get(userId);
  // Friend edges where I have i_keep_friend_in_my_list = 1 (feed visible)
  const friends = db.prepare(`
    SELECT friend_user_id, i_keep_friend_in_my_list, i_accept_notifications_from_friend
    FROM friendships WHERE user_id = ?
  `).all(userId);
  const feedFriendIds = friends.filter(f => f.i_keep_friend_in_my_list === 1).map(f => f.friend_user_id);
  // Favourite court ids for public surfacing
  const myFavCourts = db.prepare(`
    SELECT tcf.court_id FROM team_court_favorites tcf
    JOIN team_members tm ON tm.team_id = tcf.team_id
    WHERE tm.user_id = ?
    UNION
    SELECT t.home_court_id AS court_id FROM teams t
    JOIN team_members tm ON tm.team_id = t.id
    WHERE tm.user_id = ? AND t.home_court_id IS NOT NULL
  `).all(userId, userId).map(r => r.court_id).filter(Boolean);
  const now = Math.floor(Date.now() / 1000);

  // Active friend check-ins (in feed)
  const friendCheckins = feedFriendIds.length
    ? db.prepare(`
        SELECT c.*, u.username, u.elo, ct.street_label, ct.official_name, ct.latitude, ct.longitude
        FROM checkins c
        JOIN users u ON u.id = c.user_id
        JOIN courts ct ON ct.id = c.court_id
        WHERE c.user_id IN (${feedFriendIds.map(() => '?').join(',')})
          AND c.ended_at IS NULL
          AND (c.start_at + c.duration_minutes * 60) > ?
        ORDER BY c.start_at DESC
      `).all(...feedFriendIds, now)
    : [];
  // Public active check-ins at my favourite courts + any in my city (caller's city)
  const myCity = db.prepare(`
    SELECT city FROM users u
    JOIN team_members tm ON tm.user_id = u.id
    JOIN teams t ON t.id = tm.team_id
    WHERE u.id = ? LIMIT 1
  `).get(userId);
  const cityName = myCity ? myCity.city : null;
  const publicCheckins = db.prepare(`
    SELECT c.*, u.username, u.elo, ct.street_label, ct.official_name, ct.latitude, ct.longitude
    FROM checkins c
    JOIN users u ON u.id = c.user_id
    JOIN courts ct ON ct.id = c.court_id
    WHERE c.visibility = 'public'
      AND c.ended_at IS NULL
      AND (c.start_at + c.duration_minutes * 60) > ?
      AND u.id != ?
      AND (${myFavCourts.length ? `ct.id IN (${myFavCourts.map(() => '?').join(',')})` : '0'} ${cityName ? 'OR ct.city = ?' : ''})
    ORDER BY c.start_at DESC
  `).all(...(myFavCourts.length ? [now, userId, ...myFavCourts, cityName].filter(x => x !== undefined) : [now, userId].concat(cityName ? [cityName] : [])));
  const checkinsNow = [...friendCheckins, ...publicCheckins]
    .map(c => ({ ...c, form: formLabel(c.elo), court_label: c.official_name || c.street_label }));

  // Upcoming friend plans (in feed)
  const friendPlans = feedFriendIds.length
    ? db.prepare(`
        SELECT p.*, u.username, u.elo, ct.street_label, ct.official_name
        FROM play_plans p
        JOIN users u ON u.id = p.user_id
        JOIN courts ct ON ct.id = p.court_id
        WHERE p.user_id IN (${feedFriendIds.map(() => '?').join(',')})
          AND p.visibility = 'friends'
          AND p.end_at > ?
        ORDER BY p.start_at ASC
      `).all(...feedFriendIds, now)
    : [];
  // Public upcoming plans
  const publicPlans = db.prepare(`
    SELECT p.*, u.username, u.elo, ct.street_label, ct.official_name
    FROM play_plans p
    JOIN users u ON u.id = p.user_id
    JOIN courts ct ON ct.id = p.court_id
    WHERE p.visibility = 'public'
      AND p.end_at > ?
      AND u.id != ?
      AND (${myFavCourts.length ? `ct.id IN (${myFavCourts.map(() => '?').join(',')})` : '0'} ${cityName ? 'OR ct.city = ?' : ''})
    ORDER BY p.start_at ASC
  `).all(...(myFavCourts.length ? [now, userId, ...myFavCourts, cityName].filter(x => x !== undefined) : [now, userId].concat(cityName ? [cityName] : [])));
  const plansSoon = [...friendPlans, ...publicPlans]
    .map(p => ({ ...p, form: formLabel(p.elo), court_label: p.official_name || p.street_label }));

  // My own plans
  const myPlans = db.prepare(`
    SELECT p.*, ct.street_label, ct.official_name FROM play_plans p
    JOIN courts ct ON ct.id = p.court_id
    WHERE p.user_id = ? AND p.end_at > ?
    ORDER BY p.start_at ASC
  `).all(userId, now)
    .map(p => ({ ...p, court_label: p.official_name || p.street_label }));

  // My active check-in
  const myCheckin = db.prepare(`
    SELECT c.*, ct.street_label, ct.official_name FROM checkins c
    JOIN courts ct ON ct.id = c.court_id
    WHERE c.user_id = ? AND c.ended_at IS NULL
      AND (c.start_at + c.duration_minutes * 60) > ?
    ORDER BY c.start_at DESC LIMIT 1
  `).get(userId, now);

  return {
    checkins_now: checkinsNow,
    plans_soon: plansSoon,
    my_plans: myPlans,
    my_checkin: myCheckin || null,
    fav_court_ids: myFavCourts
  };
}

// Notification fan-out for plan/check-in. Two directional controls now sit
// on top of the older feed + notify rule:
//   1. on row (sender, receiver), i_send_notifications_to_friend = 1
//   2. on row (receiver, sender), i_keep_friend_in_my_list = 1
//   3. on row (receiver, sender), i_accept_notifications_from_friend = 1
// The UI collapses (2) + (3) into a single "I get their updates" switch.
function fanOutNotification({ kind, actorUserId, planId, checkinId, courtId, body }) {
  // The sender's outbound edge list (sender -> candidate_receiver).
  const outgoing = db.prepare(`
    SELECT friend_user_id, i_send_notifications_to_friend
    FROM friendships WHERE user_id = ?
  `).all(actorUserId);
  // For each candidate, read the RECEIVER's flags about the sender.
  const edge = db.prepare(`
    SELECT i_keep_friend_in_my_list, i_accept_notifications_from_friend
    FROM friendships WHERE user_id = ? AND friend_user_id = ?
  `);
  const ins = db.prepare(`
    INSERT INTO notifications (recipient_user_id, kind, actor_user_id, plan_id, checkin_id, court_id, body)
    VALUES (?,?,?,?,?,?,?)
  `);
  let notified = 0;
  const tx = db.transaction(() => {
    for (const o of outgoing) {
      if (!o.i_send_notifications_to_friend) continue;
      const e = edge.get(o.friend_user_id, actorUserId);
      if (!e) continue;
      if (!e.i_keep_friend_in_my_list) continue;
      if (!e.i_accept_notifications_from_friend) continue;
      ins.run(o.friend_user_id, kind, actorUserId, planId || null, checkinId || null, courtId || null, body || null);
      notified++;
    }
  });
  tx();
  return notified;
}

const PORT = 8080;
const SESSIONS = new Map();
const USER_PUBLIC_FIELDS = 'id, username, elo, peak_elo, last_elo_change, wins, losses, needs_claim, vouched, home_court_id';
const TEAM_FLAG_FILES = new Set(
  fs.readdirSync(path.join(__dirname, 'assets/team_flags')).filter(file => /^\d{2}_[a-z0-9_]+\.svg$/.test(file))
);
const TEAM_LOGO_FONTS = new Set(['archivo', 'bebas', 'anton', 'russo', 'blackops', 'bungee', 'marker', 'faster']);

function isHexColor(value) {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
}

function cleanPreferredTime(value) {
  const text = String(value || '').trim();
  if (text.length > 120) throw new Error('preferred time is too long');
  return text || null;
}

function safeTeamIdentity(body) {
  const out = {};
  if (body.profile_markdown !== undefined) out.profile_markdown = String(body.profile_markdown || '').slice(0, 5000);
  if (body.flag_template !== undefined) {
    const file = String(body.flag_template || '');
    if (!/^\d{2}_[a-z0-9_]+\.svg$/.test(file) || !TEAM_FLAG_FILES.has(file)) throw new Error('invalid flag template');
    out.flag_template = file;
  }
  if (body.logo_text !== undefined) out.logo_text = String(body.logo_text || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5) || null;
  if (body.color_primary !== undefined) {
    if (!isHexColor(body.color_primary)) throw new Error('invalid primary color');
    out.color_primary = body.color_primary;
  }
  if (body.color_secondary !== undefined) {
    if (!isHexColor(body.color_secondary)) throw new Error('invalid secondary color');
    out.color_secondary = body.color_secondary;
  }
  if (body.color_tertiary !== undefined) {
    if (!isHexColor(body.color_tertiary)) throw new Error('invalid third color');
    out.color_tertiary = body.color_tertiary;
  }
  if (body.logo_text_color !== undefined) {
    if (!isHexColor(body.logo_text_color)) throw new Error('invalid logo text color');
    out.logo_text_color = body.logo_text_color;
  }
  if (body.logo_font !== undefined) {
    const font = String(body.logo_font || '');
    if (!TEAM_LOGO_FONTS.has(font)) throw new Error('invalid logo font');
    out.logo_font = font;
  }
  return out;
}

// ===== AUTH =====

function hash(pw) {
  return crypto.createHash('sha256').update(pw + 'Ball For All_salt').digest('hex');
}

function token() {
  return crypto.randomBytes(24).toString('hex');
}

function getUser(req) {
  const auth = req.headers['authorization'];
  if (!auth || !auth.startsWith('Bearer ')) return null;
  const t = auth.slice(7);
  const userId = SESSIONS.get(t);
  if (!userId) return null;
  return db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id = ?`).get(userId);
}

// ===== FORMS =====
//
// The 10-row ladder shown in the form picker.
// Rows 1–3 (Bad, Off, Average) are fake — shown for context, never assigned.
// Rows 4–10 (Steady → Peak) are real — assigned by self-claim and by the
// community rating flow.
//
// See plan.md / MISSION.md for the philosophy behind this design.

const FORMS = [
  // id, name, sub, fake, defaultElo (midpoint for self-claim / rating),
  // lowElo / highElo (the actual Elo range for this form), selectableInSelfClaim
  { id: 1, name: 'Bad', sub: 'Out of sync with the run right now.', fake: true, defaultElo: 825, lowElo: null, highElo: null },
  { id: 2, name: 'Off', sub: 'Still trying to settle into the game.', fake: true, defaultElo: 825, lowElo: null, highElo: null },
  { id: 3, name: 'Average', sub: 'Right in the middle of the night.', fake: true, defaultElo: 825, lowElo: null, highElo: null },
  { id: 4, name: 'Steady', sub: 'Calm rhythm. Few surprises.', fake: false, defaultElo: 850, lowElo: 800, highElo: 899 },
  { id: 5, name: 'Solid', sub: 'Settled pace and dependable choices.', fake: false, defaultElo: 950, lowElo: 900, highElo: 999 },
  { id: 6, name: 'Reliable', sub: 'Brings the same level each run.', fake: false, defaultElo: 1050, lowElo: 1000, highElo: 1099 },
  { id: 7, name: 'Strong', sub: 'Holds up when the game tightens.', fake: false, defaultElo: 1150, lowElo: 1100, highElo: 1199 },
  { id: 8, name: 'Sharp', sub: 'Quick reads. Clean timing.', fake: false, defaultElo: 1275, lowElo: 1200, highElo: 1349 },
  { id: 9, name: 'Prime', sub: 'Everything is flowing tonight.', fake: false, defaultElo: 1450, lowElo: 1350, highElo: 1549 },
  { id: 10, name: 'Peak', sub: 'At the very top of their form.', fake: false, defaultElo: 1600, lowElo: 1550, highElo: null }
];

// In self-claim, only the 4 middle forms are tappable. Top 3 + bottom 3
// greyed out — the "load-bearing deception" from the plan.
const SELF_CLAIM_SELECTABLE_IDS = new Set([4, 5, 6, 7]); // Steady, Solid, Reliable, Strong

function formForElo(elo) {
  if (elo == null) elo = 1200;
  for (const f of FORMS) {
    if (f.fake) continue;
    if (f.highElo == null) {
      if (elo >= f.lowElo) return f;
    } else if (elo >= f.lowElo && elo <= f.highElo) {
      return f;
    }
  }
  return FORMS[3]; // Steady fallback
}

function formLabel(elo) {
  const f = formForElo(elo);
  if (elo == null) return f.name;
  const mid = (f.lowElo + (f.highElo ?? f.lowElo + 100)) / 2;
  const sign = elo >= mid ? ' +' : ' −';
  return f.name + sign;
}

function formLabelPlain(elo) {
  return formForElo(elo).name;
}

function getFormById(id) {
  return FORMS.find(f => f.id === id) || null;
}

// ===== TAGS =====
//
// Predefined, curated list. No free-form, no insults, no character attacks.
// Tags describe how someone *plays*, not who they *are*.
// See plan.md / MISSION.md "How we talk about people".

const TAGS = {
  positive: [
    'Plays for fun',
    'Fair',
    'Friendly',
    'Patient with beginners',
    'Good sport',
    'Encouraging'
  ],
  style: [
    'Competitive',
    'Casual',
    'Physical',
    'Intense',
    'Quiet',
    'Talkative',
    'Steady'
  ],
  // Safety-related tags use gentle but unambiguous wording.
  // Independent safety signals at threshold trigger protective filtering
  // (player/team hidden from default discovery). Reporters stay anonymous.
  safety: [
    'Plays too physically',
    'Language can be unfriendly',
    'Disputes calls often',
    'Game can become too intense'
  ]
};

const ALL_TAGS = [...TAGS.positive, ...TAGS.style, ...TAGS.safety];

const LEGACY_TAG_MAP = new Map([
  ['Plays rough', 'Plays too physically'],
  ['Trash talks', 'Language can be unfriendly'],
  ['Calls every foul', 'Disputes calls often'],
  ['Takes it too seriously', 'Game can become too intense'],
  ['Ambitious', 'Competitive']
]);

const LEGACY_SAFETY_TAGS = [
  'Plays rough',
  'Trash talks',
  'Calls every foul',
  'Takes it too seriously'
];

function canonicalTag(tag) {
  return LEGACY_TAG_MAP.get(tag) || tag;
}

function isValidTag(t) {
  return ALL_TAGS.includes(t);
}

function isSafetyTag(t) {
  return TAGS.safety.includes(canonicalTag(t));
}

// Repeated unsafe behavior → protective filtering threshold.
// A safety tag on a rated_id is counted only if it comes from a distinct
// rater, and the rater must have submitted it from at least two different
// finished matches (distinct match_ids). Requires 3 distinct raters total
// before triggering.
const SAFETY_THRESHOLD_RATERS = 3;
const SAFETY_THRESHOLD_MIN_MATCHES = 2;

// Compute the set of safety tags a user has crossed threshold for, and
// the distinct-set matchIds and raters behind each.
function computeSafetyStatus(ratedId) {
  const rows = db.prepare(`
    SELECT rater_id, tag, match_id FROM player_tags
    WHERE rated_id = ?
      AND tag IN (${[...TAGS.safety, ...LEGACY_SAFETY_TAGS].map(() => '?').join(',')})
  `).all(ratedId, ...TAGS.safety, ...LEGACY_SAFETY_TAGS);
  const byTag = new Map(); // tag -> { matchIds:Set, raters:Set }
  for (const r of rows) {
    const tag = canonicalTag(r.tag);
    if (!byTag.has(tag)) byTag.set(tag, { matchIds: new Set(), raters: new Set() });
    const e = byTag.get(tag);
    if (r.match_id) e.matchIds.add(r.match_id);
    e.raters.add(r.rater_id);
  }
  const flagged = [];
  for (const [tag, e] of byTag.entries()) {
    if (e.raters.size >= SAFETY_THRESHOLD_RATERS && e.matchIds.size >= SAFETY_THRESHOLD_MIN_MATCHES) {
      flagged.push(tag);
    }
  }
  return flagged;
}

function tagSummary(ratedId, limit) {
  const rows = db.prepare('SELECT tag, COUNT(*) AS c FROM player_tags WHERE rated_id = ? GROUP BY tag').all(ratedId);
  const counts = new Map();
  for (const row of rows) {
    const tag = canonicalTag(row.tag);
    if (!isValidTag(tag)) continue;
    counts.set(tag, (counts.get(tag) || 0) + row.c);
  }
  const out = [...counts.entries()]
    .map(([tag, c]) => ({ tag, c }))
    .sort((a, b) => b.c - a.c || a.tag.localeCompare(b.tag));
  return typeof limit === 'number' ? out.slice(0, limit) : out;
}

// A team gets a warning symbol if ANY member has crossed the safety threshold.
function teamHasSafetyFlag(teamId) {
  const memberIds = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(teamId).map(r => r.user_id);
  for (const uid of memberIds) {
    if (computeSafetyStatus(uid).length > 0) return true;
  }
  return false;
}

// ===== ELO =====

function expectedScore(rA, rB) {
  return 1 / (1 + Math.pow(10, (rB - rA) / 400));
}

function applyEloToMatch(matchId) {
  const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
  if (!m || m.status !== 'finished') return;

  const teamMembersA = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_a).map(r => r.user_id);
  const teamMembersB = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_b).map(r => r.user_id);
  const avgElo = (ids) => {
    if (!ids.length) return 1200;
    const row = db.prepare(`SELECT AVG(elo) AS e FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).get(...ids);
    return row.e || 1200;
  };
  const rA = avgElo(teamMembersA);
  const rB = avgElo(teamMembersB);

  const diff = Math.abs((m.score_a || 0) - (m.score_b || 0));
  const movMultiplier = Math.min(1 + Math.log(1 + diff) / 4, 1.5);
  const K = 32 * movMultiplier;

  const eA = expectedScore(rA, rB);
  const eB = expectedScore(rB, rA);
  const sA = (m.score_a > m.score_b) ? 1 : 0;
  const sB = 1 - sA;

  const updatePlayer = db.prepare(`UPDATE users SET elo = elo + ?, peak_elo = MAX(peak_elo, elo + ?), last_elo_change = ?, wins = wins + ?, losses = losses + ? WHERE id = ?`);

  const apply = (uid, delta) => {
    const isWin = delta > 0;
    updatePlayer.run(Math.round(delta), Math.round(delta), Math.round(delta), isWin ? 1 : 0, isWin ? 0 : 1, uid);
  };

  for (const uid of teamMembersA) apply(uid, K * (sA - eA));
  for (const uid of teamMembersB) apply(uid, K * (sB - eB));

  refreshTeamPower(m.team_a);
  refreshTeamPower(m.team_b);
}

function refreshTeamPower(teamId) {
  db.prepare(`
    UPDATE teams SET power = (
      SELECT ROUND(AVG(u.elo)) FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE tm.team_id = ?
    ) WHERE id = ?
  `).run(teamId, teamId);
}

function userMatchCount(userId) {
  return db.prepare(`
    SELECT COUNT(*) AS c FROM matches m
    JOIN team_members tm ON tm.team_id IN (m.team_a, m.team_b)
    WHERE tm.user_id = ? AND m.status = 'finished'
  `).get(userId).c;
}

// Community rating snap. Median of form midpoints replaces the user's Elo,
// vouched flag is set. Called from /api/players/:id/rate when a new rating
// pushes the count to 3 — three ratings is the threshold (per agreed
// resolution: "Three is enough").
function maybeSnapVouched(ratedId) {
  const rated = db.prepare('SELECT id, vouched FROM users WHERE id = ?').get(ratedId);
  if (!rated || rated.vouched) return;
  const ratings = db.prepare('SELECT form_id FROM player_ratings WHERE rated_id = ?').all(ratedId);
  if (ratings.length < 3) return;
  const elos = ratings.map(r => getFormById(r.form_id)).filter(Boolean).map(f => f.defaultElo).sort((a, b) => a - b);
  const median = elos.length % 2
    ? elos[(elos.length - 1) / 2]
    : Math.round((elos[elos.length / 2 - 1] + elos[elos.length / 2]) / 2);
  const tx = db.transaction(() => {
    db.prepare('UPDATE users SET elo = ?, peak_elo = MAX(peak_elo, ?), vouched = 1, last_elo_change = 0 WHERE id = ?')
      .run(median, median, ratedId);
    // Also refresh any team this user captains
    const teams = db.prepare('SELECT id FROM teams WHERE captain_id = ?').all(ratedId);
    for (const t of teams) refreshTeamPower(t.id);
  });
  tx();
}

// Win streak — current run of consecutive wins in finished matches.
// Used to praise streaks on the profile. Loss or non-finished ends the run.
function getWinStreak(userId) {
  const rows = db.prepare(`
    SELECT m.*, ta.captain_id AS cap_a, tb.captain_id AS cap_b
    FROM matches m
    JOIN teams ta ON ta.id = m.team_a
    JOIN teams tb ON tb.id = m.team_b
    WHERE m.status = 'finished'
      AND (m.team_a IN (SELECT team_id FROM team_members WHERE user_id = ?)
        OR m.team_b IN (SELECT team_id FROM team_members WHERE user_id = ?))
    ORDER BY COALESCE(m.finished_at, m.play_time) DESC
  `).all(userId, userId);
  let streak = 0;
  for (const m of rows) {
    const iAmA = (m.cap_a === userId)
      || db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(m.team_a, userId);
    const iAmB = (m.cap_b === userId)
      || db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(m.team_b, userId);
    if (!iAmA && !iAmB) continue;
    const my = iAmA ? m.score_a : m.score_b;
    const opp = iAmA ? m.score_b : m.score_a;
    if (my > opp) streak++;
    else break;
  }
  return streak;
}

// ===== HTTP HELPERS =====

function send(res, code, body) {
  if (res.writableEnded) return;
  res.writeHead(code, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS'
  });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => data += c);
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')); }
      catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

// ===== API =====

async function api(req, res, url) {
  const method = req.method;

  if (method === 'OPTIONS') { send(res, 200, {}); return true; }

  // --- FORMS (public, for picker) ---
  if (url.pathname === '/api/forms' && method === 'GET') {
    return send(res, 200, {
      forms: FORMS,
      self_claim_selectable: [...SELF_CLAIM_SELECTABLE_IDS],
      rating_picker_note: 'Fake forms (Bad, Off, Average) map to Steady − when rating a player.'
    });
  }

  // --- TAGS (public, for picker) ---
  if (url.pathname === '/api/tags' && method === 'GET') {
    return send(res, 200, { tags: TAGS });
  }

  // --- AUTH ---
  if (url.pathname === '/api/register' && method === 'POST') {
    const { username, password } = await readBody(req);
    if (!username || !password) return send(res, 400, { error: 'username and password required' });
    if (username.length < 2 || username.length > 30) return send(res, 400, { error: 'username must be 2-30 chars' });
    if (!/^[a-zA-Z0-9_.-]+$/.test(username)) return send(res, 400, { error: 'username can only have letters, numbers, _, ., -' });
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) return send(res, 400, { error: 'username taken' });
    const info = db.prepare('INSERT INTO users (username, password, needs_claim) VALUES (?,?,1)')
      .run(username, hash(password));
    const t = token();
    SESSIONS.set(t, info.lastInsertRowid);
    const fresh = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id = ?`).get(info.lastInsertRowid);
    return send(res, 200, { token: t, user: fresh });
  }

  if (url.pathname === '/api/login' && method === 'POST') {
    const { username, password } = await readBody(req);
    const u = db.prepare('SELECT * FROM users WHERE username = ? AND password = ?').get(username, hash(password));
    if (!u) return send(res, 401, { error: 'invalid credentials' });
    const t = token();
    SESSIONS.set(t, u.id);
    const fresh = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id = ?`).get(u.id);
    return send(res, 200, { token: t, user: fresh });
  }

  if (url.pathname === '/api/me' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'not logged in' });
    return send(res, 200, { user: { ...u, form: formLabel(u.elo) } });
  }

  if (url.pathname === '/api/me' && method === 'PATCH') {
    return send(res, 400, { error: 'profile is read-only — form updates after every match' });
  }

  if (url.pathname === '/api/me/home-court' && method === 'PATCH') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const courtId = parseInt(body.court_id);
    if (!courtId) return send(res, 400, { error: 'court_id required' });
    const court = db.prepare('SELECT id FROM courts WHERE id = ? AND retired_at IS NULL').get(courtId);
    if (!court) return send(res, 404, { error: 'court not found' });
    db.prepare('UPDATE users SET home_court_id = ? WHERE id = ?').run(courtId, u.id);
    const fresh = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id = ?`).get(u.id);
    return send(res, 200, { user: { ...fresh, form: formLabel(fresh.elo) } });
  }

  // --- CLAIM FORM (self-claim after registration) ---
  if (url.pathname === '/api/claim-form' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const fid = parseInt(body.form_id);
    const f = getFormById(fid);
    if (!f) return send(res, 400, { error: 'invalid form' });
    if (f.fake) return send(res, 400, { error: 'that form is for reference only' });
    if (!SELF_CLAIM_SELECTABLE_IDS.has(fid)) return send(res, 400, { error: 'pick a form from the middle four' });
    const tx = db.transaction(() => {
      db.prepare('UPDATE users SET elo = ?, peak_elo = MAX(peak_elo, ?), last_elo_change = 0, needs_claim = 0 WHERE id = ?')
        .run(f.defaultElo, f.defaultElo, u.id);
      const teams = db.prepare('SELECT id FROM teams WHERE captain_id = ?').all(u.id);
      for (const t of teams) refreshTeamPower(t.id);
    });
    tx();
    const fresh = db.prepare(`SELECT ${USER_PUBLIC_FIELDS} FROM users WHERE id = ?`).get(u.id);
    return send(res, 200, { user: { ...fresh, form: formLabel(fresh.elo) }, form: f });
  }

  // --- USER PROFILE (other player) ---
  if (url.pathname.match(/^\/api\/users\/\d+$/) && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const target = db.prepare('SELECT id, username, elo, peak_elo, wins, losses, vouched FROM users WHERE id = ?').get(id);
    if (!target) return send(res, 404, { error: 'user not found' });
    const allTags = tagSummary(id);
    const topTags = allTags.slice(0, 5);
    const tagCount = allTags.reduce((sum, row) => sum + row.c, 0);
    const flaggedTags = computeSafetyStatus(id);
    return send(res, 200, {
      user: {
        ...target,
        form: formLabel(target.elo),
        vouched: !!target.vouched
      },
      teams: db.prepare(`
        SELECT t.id, t.name, t.flag_template, t.logo_text, t.color_primary, t.color_secondary,
               t.color_tertiary, t.logo_font, t.logo_text_color, tm.role
        FROM team_members tm
        JOIN teams t ON t.id = tm.team_id
        WHERE tm.user_id = ?
        ORDER BY (t.captain_id = ?) DESC, t.created_at ASC
      `).all(id, id),
      top_tags: topTags,
      tag_count: tagCount,
      safety_flagged: flaggedTags.length > 0,
      safety_tags: flaggedTags,
      win_streak: getWinStreak(id)
    });
  }

  // --- USER TAGS: read ---
  if (url.pathname.match(/^\/api\/users\/\d+\/tags$/) && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    return send(res, 200, { tags: tagSummary(id) });
  }

  // --- USER TAGS: write ---
  if (url.pathname.match(/^\/api\/users\/\d+\/tags$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    if (!u.vouched) return send(res, 403, { error: 'vouched players only — play 3 games first' });
    const ratedId = parseInt(url.pathname.split('/')[3]);
    if (ratedId === u.id) return send(res, 400, { error: 'cannot tag yourself' });
    const body = await readBody(req);
    const rawTags = Array.isArray(body.tags) ? body.tags : (body.tag ? [body.tag] : []);
    const tags = [...new Set(rawTags.map(canonicalTag))];
    if (tags.length === 0) return send(res, 400, { error: 'no tags provided' });

    // PROVENANCE: require a valid finished match_id where rater and rated
    // were on opposing teams. Reject implicit cross-match tagging.
    const matchId = parseInt(body.match_id);
    if (!matchId || isNaN(matchId)) return send(res, 400, { error: 'match_id required for tagging' });
    const match = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!match) return send(res, 404, { error: 'match not found' });
    if (match.status !== 'finished') return send(res, 400, { error: 'match is not finished' });
    if (match.disputed) return send(res, 400, { error: 'cannot tag from a disputed match' });

    // Rater was a player in this match
    const raterSide = db.prepare(`
      SELECT team_id FROM team_members WHERE user_id = ? AND team_id IN (?, ?)
    `).get(u.id, match.team_a, match.team_b);
    if (!raterSide) return send(res, 403, { error: 'you were not in this match' });

    // Rated player was on the OPPOSING team in this match
    const oppTeamId = raterSide.team_id === match.team_a ? match.team_b : match.team_a;
    const ratedInMatch = db.prepare(`
      SELECT 1 FROM team_members WHERE user_id = ? AND team_id = ?
    `).get(ratedId, oppTeamId);
    if (!ratedInMatch) return send(res, 400, { error: 'rated player was not your opponent in this match' });

    if (tags.length > 4) {
      return send(res, 400, { error: 'max 4 tags per player per match' });
    }
    const alreadyTagged = db.prepare(`
      SELECT 1 FROM player_tags WHERE rater_id = ? AND rated_id = ? AND match_id = ? LIMIT 1
    `).get(u.id, ratedId, matchId);
    if (alreadyTagged) return send(res, 400, { error: 'you already tagged this opponent for this match' });

    const tx = db.transaction(() => {
      for (const t of tags) {
        if (!isValidTag(t)) throw new Error(`unknown tag: ${t}`);
        try {
          db.prepare('INSERT INTO player_tags (rater_id, rated_id, tag, match_id) VALUES (?,?,?,?)')
            .run(u.id, ratedId, t, matchId);
        } catch (e) {
          // duplicate (rater, rated, tag) — already tagged with this exact
          // tag. The cross-match uniqueness still prevents tag spam.
        }
      }
    });
    try {
      tx();
    } catch (e) {
      return send(res, 400, { error: e.message });
    }
    return send(res, 200, { ok: true, flagged: computeSafetyStatus(ratedId) });
  }

  // --- COMMUNITY RATING (new player vouched by opponents) ---
  if (url.pathname.match(/^\/api\/users\/\d+\/rate$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    if (!u.vouched) return send(res, 403, { error: 'vouched players only — play 3 games first' });
    const ratedId = parseInt(url.pathname.split('/')[3]);
    if (ratedId === u.id) return send(res, 400, { error: 'cannot rate yourself' });
    const rated = db.prepare('SELECT id, vouched FROM users WHERE id = ?').get(ratedId);
    if (!rated) return send(res, 404, { error: 'user not found' });
    if (rated.vouched) return send(res, 400, { error: 'already vouched' });
    const body = await readBody(req);
    const fid = parseInt(body.form_id);
    const f = getFormById(fid);
    if (!f) return send(res, 400, { error: 'invalid form' });
    // Sanity: rater must have played against rated in a verified finished
    // match on opposing teams.
    const played = db.prepare(`
      SELECT m.id, m.team_a, m.team_b FROM matches m
      JOIN team_members tm_rater ON tm_rater.user_id = ? AND tm_rater.team_id IN (m.team_a, m.team_b)
      JOIN team_members tm_rated ON tm_rated.user_id = ? AND tm_rated.team_id IN (m.team_a, m.team_b)
      WHERE m.status = 'finished' AND m.disputed = 0
        AND ((tm_rater.team_id = m.team_a AND tm_rated.team_id = m.team_b)
          OR (tm_rater.team_id = m.team_b AND tm_rated.team_id = m.team_a))
      ORDER BY m.finished_at DESC LIMIT 1
    `).get(u.id, ratedId);
    if (!played) return send(res, 400, { error: 'you must have played against this player to rate them' });
    // If a match_id was provided, validate it is the same match they played.
    if (body.match_id && parseInt(body.match_id) !== played.id) {
      return send(res, 400, { error: 'match_id does not match your played game together' });
    }
    // Cap at 3 ratings per rated player.
    const existing = db.prepare('SELECT COUNT(*) AS c FROM player_ratings WHERE rated_id = ?').get(ratedId).c;
    if (existing >= 3) return send(res, 400, { error: 'already enough ratings — first 3 only' });
    try {
      db.prepare('INSERT INTO player_ratings (rater_id, rated_id, form_id, match_id) VALUES (?,?,?,?)')
        .run(u.id, ratedId, fid, played.id);
    } catch (e) {
      return send(res, 400, { error: 'you already rated this player' });
    }
    maybeSnapVouched(ratedId);
    const refreshed = db.prepare('SELECT id, username, elo, peak_elo, vouched FROM users WHERE id = ?').get(ratedId);
    return send(res, 200, {
      ok: true,
      rated: { ...refreshed, form: formLabel(refreshed.elo) },
      vouched_now: !!refreshed.vouched
    });
  }

  // --- WHO DO I NEED TO RATE (after 3 matches, prompt eligible raters) ---
  if (url.pathname === '/api/ratings/pending' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    if (!u.vouched) return send(res, 200, { pending: [], self_match_count: userMatchCount(u.id) });
    // Players I played against who aren't yet vouched, who I haven't already rated
    const pending = db.prepare(`
      SELECT u.id, u.username, u.elo, COUNT(DISTINCT m.id) AS matches_against
      FROM users u
      JOIN team_members tm_u ON tm_u.user_id = u.id
      JOIN matches m ON (m.team_a = tm_u.team_id OR m.team_b = tm_u.team_id) AND m.status = 'finished'
      JOIN team_members tm_me ON tm_me.user_id = ?
        AND (tm_me.team_id = m.team_a OR tm_me.team_id = m.team_b)
        AND tm_me.team_id != tm_u.team_id
      WHERE u.vouched = 0
        AND u.id != ?
        AND u.id NOT IN (SELECT rated_id FROM player_ratings WHERE rater_id = ?)
      GROUP BY u.id
      ORDER BY matches_against DESC, m.finished_at DESC
      LIMIT 10
    `).all(u.id, u.id, u.id);
    return send(res, 200, { pending });
  }

  // --- TEAMS ---
  if (url.pathname === '/api/teams' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const { name, notes } = body;
    if (!name) return send(res, 400, { error: 'team name required' });
    const owned = db.prepare('SELECT COUNT(*) AS c FROM teams WHERE captain_id = ?').get(u.id).c;
    if (owned >= 3) return send(res, 400, { error: 'you can captain up to 3 teams' });
    const homeCourt = db.prepare(`
      SELECT id, official_name, street_label, city
      FROM courts
      WHERE id = ? AND retired_at IS NULL
    `).get(u.home_court_id);
    if (!homeCourt) return send(res, 400, { error: 'pick a home court before creating a team' });
    const courtLabel = homeCourt.official_name || homeCourt.street_label;
    let identity = {};
    let preferredTime = null;
    try {
      identity = safeTeamIdentity(body);
      preferredTime = cleanPreferredTime(body.preferred_time);
    } catch (e) { return send(res, 400, { error: e.message }); }
    const info = db.prepare(`
      INSERT INTO teams (
        name, captain_id, power, court, city, preferred_time, notes, home_court_id,
        profile_markdown, flag_template, logo_text, color_primary, color_secondary,
        color_tertiary, logo_font, logo_text_color
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    `).run(
      name, u.id, u.elo, courtLabel, homeCourt.city || null, preferredTime, notes || null, homeCourt.id,
      identity.profile_markdown || null,
      identity.flag_template || '01_shield_ball_monogram.svg',
      identity.logo_text || null,
      identity.color_primary || '#ff5a1f',
      identity.color_secondary || '#1f5fbf',
      identity.color_tertiary || '#ffffff',
      identity.logo_font || 'archivo',
      identity.logo_text_color || '#ffffff'
    );
    db.prepare('INSERT INTO team_members (team_id, user_id, role) VALUES (?,?,?)').run(info.lastInsertRowid, u.id, 'captain');
    return send(res, 200, { id: info.lastInsertRowid });
  }

  if (url.pathname === '/api/teams' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const range = parseInt(url.searchParams.get('range') || '15');
    const center = u.elo;
    const min = center - range, max = center + range;
    const city = url.searchParams.get('city') || '';

    let sql = `
      SELECT t.id, t.name, t.power, t.looking, t.court, t.city, t.play_time, t.preferred_time, t.notes, t.captain_id,
             t.profile_markdown, t.flag_template, t.logo_text, t.color_primary, t.color_secondary,
             t.color_tertiary, t.logo_font, t.logo_text_color,
             (SELECT COUNT(*) FROM team_members WHERE team_id = t.id) AS member_count,
             u.username AS captain_name, u.elo AS captain_elo
      FROM teams t
      JOIN users u ON u.id = t.captain_id
      WHERE t.looking = 1 AND t.power BETWEEN ? AND ? AND t.id NOT IN
        (SELECT team_id FROM team_members WHERE user_id = ?)
    `;
    const params = [min, max, u.id];
    if (city) { sql += ' AND t.city = ?'; params.push(city); }
    sql += ' ORDER BY ABS(t.power - ?) ASC';
    params.push(center);
    const teams = db.prepare(sql).all(...params);

    const myAvail = db.prepare('SELECT * FROM availability WHERE user_id = ?').all(u.id);
    const myWeekly = new Set(myAvail.filter(s => s.kind === 'weekly').map(s => s.day_of_week + ':' + s.start_hour));
    const myOneoffs = myAvail.filter(s => s.kind === 'oneoff').map(s => ({ start: s.start_ts, end: s.end_ts }));

    const scored = teams.map(t => {
      const oppUserIds = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(t.id).map(r => r.user_id);
      const oppAvail = oppUserIds.length
        ? db.prepare(`SELECT * FROM availability WHERE user_id IN (${oppUserIds.map(() => '?').join(',')})`).all(...oppUserIds)
        : [];
      const oppWeekly = new Set(oppAvail.filter(s => s.kind === 'weekly').map(s => s.day_of_week + ':' + s.start_hour));
      const oppOneoffs = oppAvail.filter(s => s.kind === 'oneoff').map(s => ({ start: s.start_ts, end: s.end_ts }));
      let weeklyOverlap = 0;
      for (const k of myWeekly) if (oppWeekly.has(k)) weeklyOverlap++;
      let oneoffOverlap = 0;
      for (const a of myOneoffs) for (const b of oppOneoffs) if (a.start < b.end && b.start < a.end) { oneoffOverlap++; break; }
      const overlapCount = weeklyOverlap + oneoffOverlap;
      const powerGap = Math.abs(t.power - center);
      const score = (40 - Math.min(powerGap, 40)) + (overlapCount * 10);
      const safety_flagged = teamHasSafetyFlag(t.id);
      return { ...t, overlap_count: overlapCount, match_score: score, safety_flagged };
    });
    // Sort by safety flag (warning ones lower), then match score.
    scored.sort((a, b) => (a.safety_flagged - b.safety_flagged) || (b.match_score - a.match_score));
    return send(res, 200, { teams: scored });
  }

  if (url.pathname.match(/^\/api\/teams\/\d+$/) && method === 'PATCH') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(id);
    if (!team) return send(res, 404, { error: 'not found' });
    if (team.captain_id !== u.id) return send(res, 403, { error: 'captain only' });
    const body = await readBody(req);
    const updates = [];
    const values = [];
    if (body.name) { updates.push('name = ?'); values.push(body.name); }
    if (body.court !== undefined) { updates.push('court = ?'); values.push(body.court || null); }
    if (body.city !== undefined) { updates.push('city = ?'); values.push(body.city || null); }
    if (body.play_time !== undefined) { updates.push('play_time = ?'); values.push(body.play_time || null); }
    if (body.preferred_time !== undefined) {
      try {
        updates.push('preferred_time = ?');
        values.push(cleanPreferredTime(body.preferred_time));
      } catch (e) { return send(res, 400, { error: e.message }); }
    }
    if (body.notes !== undefined) { updates.push('notes = ?'); values.push(body.notes || null); }
    let identity = {};
    try { identity = safeTeamIdentity(body); } catch (e) { return send(res, 400, { error: e.message }); }
    for (const [key, value] of Object.entries(identity)) {
      updates.push(`${key} = ?`);
      values.push(value);
    }
    if (updates.length) {
      values.push(id);
      db.prepare(`UPDATE teams SET ${updates.join(', ')} WHERE id = ?`).run(...values);
    }
    return send(res, 200, { ok: true });
  }

  if (url.pathname.startsWith('/api/teams/') && method === 'GET') {
    const id = parseInt(url.pathname.split('/')[3]);
    const team = db.prepare(`
      SELECT t.*, u.username AS captain_name FROM teams t
      JOIN users u ON u.id = t.captain_id WHERE t.id = ?
    `).get(id);
    if (!team) return send(res, 404, { error: 'not found' });
    const members = db.prepare(`
      SELECT tm.role, us.id, us.username, us.elo FROM team_members tm JOIN users us ON us.id = tm.user_id WHERE tm.team_id = ?
    `).all(id);
    const userIds = members.map(m => m.id);
    const slots = userIds.length ? db.prepare(`
      SELECT * FROM availability WHERE user_id IN (${userIds.map(() => '?').join(',')})
      ORDER BY kind, day_of_week, start_hour
    `).all(...userIds) : [];
    // Add tag summary for each member + safety status
    for (const m of members) {
      m.form = formLabel(m.elo);
      m.tags = tagSummary(m.id, 3);
      m.safety_flagged = computeSafetyStatus(m.id).length > 0;
    }
    return send(res, 200, {
      team,
      members,
      slots,
      safety_flagged: teamHasSafetyFlag(id),
      safety_reason: members.find(m => m.safety_flagged) ? 'team has a member with repeated concerning play' : null
    });
  }

  if (url.pathname.match(/^\/api\/teams\/\d+\/toggle$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const team = db.prepare('SELECT * FROM teams WHERE id = ? AND captain_id = ?').get(id, u.id);
    if (!team) return send(res, 403, { error: 'not captain' });
    db.prepare('UPDATE teams SET looking = ? WHERE id = ?').run(team.looking ? 0 : 1, id);
    return send(res, 200, { looking: !team.looking });
  }

  if (url.pathname.match(/^\/api\/teams\/\d+\/join$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const team = db.prepare('SELECT id, name, captain_id FROM teams WHERE id = ?').get(id);
    if (!team) return send(res, 404, { error: 'team not found' });
    const alreadyMember = db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(id, u.id);
    if (alreadyMember) return send(res, 200, { ok: true, already_member: true });
    if (team.captain_id === u.id) return send(res, 400, { error: 'cannot apply to your own team' });
    const now = Math.floor(Date.now() / 1000);
    const cooldown = db.prepare(`
      SELECT last_rejected_at FROM connection_requests
      WHERE kind = 'team_apply' AND requester_id = ? AND team_id = ? AND recipient_id = ?
      ORDER BY last_rejected_at DESC LIMIT 1
    `).get(u.id, id, team.captain_id);
    if (cooldown?.last_rejected_at && now - cooldown.last_rejected_at < 3 * 24 * 3600) {
      const left = 3 * 24 * 3600 - (now - cooldown.last_rejected_at);
      const days = Math.ceil(left / 86400);
      return send(res, 429, { error: `Please wait ${days} day${days > 1 ? 's' : ''} before re-applying.`, cooldown_seconds: left });
    }
    const body = await readBody(req).catch(() => ({}));
    const note = (body && body.note) ? String(body.note).slice(0, 500) : null;
    try {
      db.prepare(`
        INSERT INTO connection_requests (kind, requester_id, recipient_id, team_id, note)
        VALUES ('team_apply', ?, ?, ?, ?)
      `).run(u.id, team.captain_id, id, note);
    } catch (e) {
      return send(res, 200, { ok: true, already_pending: true });
    }
    db.prepare(`
      INSERT INTO notifications (recipient_user_id, kind, actor_user_id, body)
      VALUES (?, 'team_apply', ?, ?)
    `).run(team.captain_id, u.id, `${u.username} applied to join ${team.name}`);
    return send(res, 200, { ok: true, applied: true, captain_id: team.captain_id });
  }

  if (url.pathname.match(/^\/api\/teams\/\d+\/invite$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const team = db.prepare('SELECT * FROM teams WHERE id = ? AND captain_id = ?').get(id, u.id);
    if (!team) return send(res, 404, { error: 'team not found' });
    const body = await readBody(req);
    const invitee = body.user_id
      ? db.prepare('SELECT id FROM users WHERE id = ?').get(parseInt(body.user_id))
      : db.prepare('SELECT id FROM users WHERE username = ?').get(String(body.username || '').trim());
    if (!invitee) return send(res, 404, { error: 'user not found' });
    if (invitee.id === u.id) return send(res, 400, { error: 'cannot invite yourself' });
    const alreadyMember = db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(id, invitee.id);
    if (alreadyMember) return send(res, 400, { error: 'already on this team' });
    const now = Math.floor(Date.now() / 1000);
    const cooldown = db.prepare(`
      SELECT last_rejected_at FROM connection_requests
      WHERE kind = 'team_invite' AND requester_id = ? AND recipient_id = ? AND team_id = ?
      ORDER BY last_rejected_at DESC LIMIT 1
    `).get(u.id, invitee.id, id);
    if (cooldown?.last_rejected_at && now - cooldown.last_rejected_at < 3 * 24 * 3600) {
      const left = 3 * 24 * 3600 - (now - cooldown.last_rejected_at);
      const days = Math.ceil(left / 86400);
      return send(res, 429, { error: `Please wait ${days} day${days > 1 ? 's' : ''} before inviting again.`, cooldown_seconds: left });
    }
    try {
      db.prepare(`
        INSERT INTO connection_requests (kind, requester_id, recipient_id, team_id)
        VALUES ('team_invite', ?, ?, ?)
      `).run(u.id, invitee.id, id);
    } catch (e) {
      return send(res, 200, { ok: true, already_pending: true });
    }
    db.prepare(`
      INSERT INTO notifications (recipient_user_id, kind, actor_user_id, body)
      VALUES (?, 'team_invite', ?, ?)
    `).run(invitee.id, u.id, `${u.username} invited you to join ${team.name}`);
    return send(res, 200, { ok: true, invited: true });
  }

  if (url.pathname.match(/^\/api\/teams\/\d+\/leave$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    db.prepare('DELETE FROM team_members WHERE team_id = ? AND user_id = ?').run(id, u.id);
    const remaining = db.prepare('SELECT COUNT(*) AS c FROM team_members WHERE team_id = ?').get(id).c;
    if (remaining === 0) {
      db.prepare('DELETE FROM teams WHERE id = ?').run(id);
    } else {
      // If captain left, promote next-most-senior
      const team = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(id);
      if (team.captain_id === u.id) {
        const next = db.prepare('SELECT user_id FROM team_members WHERE team_id = ? ORDER BY id ASC LIMIT 1').get(id);
        if (next) db.prepare('UPDATE teams SET captain_id = ? WHERE id = ?').run(next.user_id, id);
      }
      refreshTeamPower(id);
    }
    return send(res, 200, { ok: true });
  }

  if (url.pathname === '/api/my-team' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const teams = db.prepare(`
      SELECT t.*, tm.role AS my_role,
             (SELECT COUNT(*) FROM team_members WHERE team_id = t.id) AS member_count
      FROM teams t
      JOIN team_members tm ON tm.team_id = t.id
      WHERE tm.user_id = ?
      ORDER BY (t.captain_id = ?) DESC, t.created_at ASC
    `).all(u.id, u.id);
    if (!teams.length) return send(res, 200, { team: null, teams: [] });
    const requestedTeamId = parseInt(url.searchParams.get('team_id'));
    const team = teams.find(t => t.id === requestedTeamId) || teams[0];
    const members = db.prepare(`
      SELECT tm.role, us.id, us.username, us.elo FROM team_members tm JOIN users us ON us.id = tm.user_id WHERE tm.team_id = ?
    `).all(team.id);
    for (const m of members) {
      m.form = formLabel(m.elo);
      m.safety_flagged = computeSafetyStatus(m.id).length > 0;
    }
    return send(res, 200, {
      team,
      teams,
      members,
      safety_flagged: teamHasSafetyFlag(team.id)
    });
  }

  // --- CHALLENGE / MATCHES ---
  if (url.pathname === '/api/challenge' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const { opponent_team_id, court, play_time, my_team_id } = await readBody(req);
    const myTeam = db.prepare(`
      SELECT t.* FROM teams t
      WHERE t.id = COALESCE(?, (
        SELECT id FROM teams WHERE captain_id = ? ORDER BY created_at ASC LIMIT 1
      )) AND t.captain_id = ?
    `).get(my_team_id || null, u.id, u.id);
    if (!myTeam) return send(res, 400, { error: 'you must be a team captain' });
    const opp = db.prepare('SELECT * FROM teams WHERE id = ?').get(opponent_team_id);
    if (!opp) return send(res, 404, { error: 'opponent not found' });
    const info = db.prepare(`INSERT INTO matches (team_a, team_b, court, play_time) VALUES (?,?,?,?)`)
      .run(myTeam.id, opp.id, court || myTeam.court || opp.court, play_time || myTeam.play_time || opp.play_time);
    return send(res, 200, { match_id: info.lastInsertRowid });
  }

  if (url.pathname === '/api/matches' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const matches = db.prepare(`
      SELECT m.*, ta.name AS team_a_name, tb.name AS team_b_name,
             ta.flag_template AS team_a_flag_template, ta.logo_text AS team_a_logo_text,
             ta.color_primary AS team_a_color_primary, ta.color_secondary AS team_a_color_secondary,
             ta.color_tertiary AS team_a_color_tertiary, ta.logo_font AS team_a_logo_font,
             ta.logo_text_color AS team_a_logo_text_color,
             tb.flag_template AS team_b_flag_template, tb.logo_text AS team_b_logo_text,
             tb.color_primary AS team_b_color_primary, tb.color_secondary AS team_b_color_secondary,
             tb.color_tertiary AS team_b_color_tertiary, tb.logo_font AS team_b_logo_font,
             tb.logo_text_color AS team_b_logo_text_color,
             (m.team_a IN (SELECT team_id FROM team_members WHERE user_id = ?)) AS my_team_a,
             (m.team_b IN (SELECT team_id FROM team_members WHERE user_id = ?)) AS my_team_b,
             (SELECT id FROM forum_subjects fs WHERE fs.category = 'match_chat' AND fs.match_id = m.id LIMIT 1) AS chat_subject_id
      FROM matches m
      JOIN teams ta ON ta.id = m.team_a
      JOIN teams tb ON tb.id = m.team_b
      WHERE m.team_a IN (SELECT team_id FROM team_members WHERE user_id = ?)
         OR m.team_b IN (SELECT team_id FROM team_members WHERE user_id = ?)
      ORDER BY COALESCE(m.finished_at, m.play_time, m.created_at) DESC
    `).all(u.id, u.id, u.id, u.id);
    // Hide disputed matches from history unless the requester is a captain
    // on the disputed match (they can still see it).
    const filtered = matches
      .filter(m => !m.disputed)
      .map(m => {
        const capA = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_a);
        const capB = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_b);
        const iAmCaptain = (capA.captain_id === u.id || capB.captain_id === u.id);
        const pendingConfirm = m.status === 'reported' && m.reporting_captain_id && m.reporting_captain_id !== u.id && iAmCaptain;
        const mySide = capA.captain_id === u.id ? 'a' : (capB.captain_id === u.id ? 'b' : null);
        const teamAMembers = db.prepare(`
          SELECT u.id, u.username, u.elo, tm.role
          FROM team_members tm JOIN users u ON u.id = tm.user_id
          WHERE tm.team_id = ? ORDER BY tm.role = 'captain' DESC, u.username
        `).all(m.team_a).map(p => ({ ...p, form: formLabel(p.elo) }));
        const teamBMembers = db.prepare(`
          SELECT u.id, u.username, u.elo, tm.role
          FROM team_members tm JOIN users u ON u.id = tm.user_id
          WHERE tm.team_id = ? ORDER BY tm.role = 'captain' DESC, u.username
        `).all(m.team_b).map(p => ({ ...p, form: formLabel(p.elo) }));
        const opponentMembers = m.my_team_a ? teamBMembers : (m.my_team_b ? teamAMembers : []);
        const taggedRatedIds = new Set(db.prepare(`
          SELECT rated_id FROM player_tags WHERE rater_id = ? AND match_id = ?
        `).all(u.id, m.id).map(r => r.rated_id));
        const tagsComplete = opponentMembers.length > 0 && opponentMembers.every(p => taggedRatedIds.has(p.id));
        return {
          ...m,
          pending_confirm: !!pendingConfirm,
          my_side: mySide,
          is_captain: !!mySide,
          tags_complete: tagsComplete,
          tagged_user_ids: [...taggedRatedIds],
          team_a_members: teamAMembers,
          team_b_members: teamBMembers
        };
      });
    return send(res, 200, { matches: filtered });
  }

  if (url.pathname.match(/^\/api\/matches\/\d+$/) && method === 'DELETE') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    if (m.status !== 'cancelled') return send(res, 400, { error: 'only cancelled matches can be deleted' });
    const isCaptain = db.prepare(`
      SELECT 1 FROM teams WHERE id IN (?, ?) AND captain_id = ? LIMIT 1
    `).get(m.team_a, m.team_b, u.id);
    if (!isCaptain) return send(res, 403, { error: 'captain only' });
    db.prepare('DELETE FROM matches WHERE id = ?').run(id);
    return send(res, 200, { ok: true });
  }

  if (url.pathname.match(/^\/api\/matches\/\d+\/score$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    if (m.status === 'finished') return send(res, 400, { error: 'match already scored' });
    const teamA = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_a);
    const teamB = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_b);
    const isCaptain = (u.id === teamA.captain_id || u.id === teamB.captain_id);
    if (!isCaptain) return send(res, 403, { error: 'captain only' });
    const body = await readBody(req);
    const sa = parseInt(body.score_a), sb = parseInt(body.score_b);
    if (isNaN(sa) || isNaN(sb) || sa < 0 || sb < 0 || sa === sb) {
      return send(res, 400, { error: 'scores must be non-negative and not tied' });
    }
    // First captain proposes the score. No Elo applied yet.
    if (!m.reporting_captain_id) {
      db.prepare(`UPDATE matches SET status = ?, reporting_captain_id = ?, proposed_score_a = ?, proposed_score_b = ?, proposed_at = strftime('%s','now') WHERE id = ?`)
        .run('reported', u.id, sa, sb, id);
      return send(res, 200, { ok: true, status: 'reported' });
    }
    // Second captain submits — their score becomes the final match.
    // If they match the proposal, finalize. If not, treat as a dispute:
    // hide the match from history and apply no Elo.
    if (m.reporting_captain_id === u.id) {
      // Same captain resubmitting before confirmation — update the proposal.
      db.prepare(`UPDATE matches SET proposed_score_a = ?, proposed_score_b = ?, proposed_at = strftime('%s','now') WHERE id = ?`)
        .run(sa, sb, id);
      return send(res, 200, { ok: true, status: 'reported' });
    }
    const agree = (m.proposed_score_a === sa && m.proposed_score_b === sb);
    if (agree) {
      const tx = db.transaction(() => {
        db.prepare(`UPDATE matches SET status = 'finished', score_a = ?, score_b = ?, confirming_captain_id = ?, confirmed_at = strftime('%s','now'), finished_at = strftime('%s','now') WHERE id = ?`)
          .run(sa, sb, u.id, id);
        // Auto-create the per-match chat subject in the forum.
        const teamA = db.prepare('SELECT name FROM teams WHERE id = ?').get(m.team_a);
        const teamB = db.prepare('SELECT name FROM teams WHERE id = ?').get(m.team_b);
        const existing = db.prepare("SELECT id FROM forum_subjects WHERE category = 'match_chat' AND match_id = ?").get(id);
        if (!existing) {
          const subjectTitle = `${teamA.name} vs ${teamB.name}`;
          db.prepare(`
            INSERT INTO forum_subjects (title, category, author_user_id, match_id, body)
            VALUES (?, 'match_chat', ?, ?, NULL)
          `).run(subjectTitle, u.id, id);
        }
      });
      tx();
      applyEloToMatch(id);
      return send(res, 200, { ok: true, status: 'finished' });
    }
    // Captains disagree → hide from history. Lock any forum chat subject.
    db.prepare(`UPDATE matches SET disputed = 1, score_a = NULL, score_b = NULL, status = 'cancelled' WHERE id = ?`)
      .run(id);
    db.prepare("UPDATE forum_subjects SET locked_at = strftime('%s','now') WHERE category = 'match_chat' AND match_id = ?").run(id);
    return send(res, 200, { ok: true, status: 'disputed', message: 'captains disagree — match hidden from history' });
  }

  // Reporting captain can withdraw the proposed score before confirmation.
  if (url.pathname.match(/^\/api\/matches\/\d+\/score-withdraw$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    if (m.status !== 'reported') return send(res, 400, { error: 'no proposal to withdraw' });
    if (m.reporting_captain_id !== u.id) return send(res, 403, { error: 'only the reporting captain can withdraw' });
    db.prepare(`UPDATE matches SET status = 'proposed', reporting_captain_id = NULL, proposed_score_a = NULL, proposed_score_b = NULL, proposed_at = NULL WHERE id = ?`).run(id);
    return send(res, 200, { ok: true });
  }

  if (url.pathname.match(/^\/api\/matches\/\d+\/cancel$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    if (m.status === 'finished') return send(res, 400, { error: 'cannot cancel a finished match' });
    const isCaptain = db.prepare(`
      SELECT 1 FROM teams WHERE id IN (?,?) AND captain_id = ? LIMIT 1
    `).get(m.team_a, m.team_b, u.id);
    if (!isCaptain) return send(res, 403, { error: 'captain only' });
    db.prepare('UPDATE matches SET status = ? WHERE id = ?').run('cancelled', id);
    return send(res, 200, { ok: true });
  }

  // Per-match chat moved into the forum (see /api/forum). The match_chat
  // subject is auto-created when a match is confirmed.

  // --- AVAILABILITY ---
  if (url.pathname === '/api/availability' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const slots = db.prepare('SELECT * FROM availability WHERE user_id = ? ORDER BY kind, day_of_week, start_hour').all(u.id);
    return send(res, 200, { slots });
  }

  if (url.pathname === '/api/availability' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const { kind, day_of_week, start_hour, end_hour, start_ts, end_ts, note } = body;
    if (kind !== 'weekly' && kind !== 'oneoff') return send(res, 400, { error: 'invalid kind' });
    if (kind === 'weekly') {
      if (day_of_week == null || start_hour == null || end_hour == null)
        return send(res, 400, { error: 'weekly slots need day_of_week, start_hour, end_hour' });
      if (start_hour >= end_hour) return send(res, 400, { error: 'start must be before end' });
      const info = db.prepare(`
        INSERT INTO availability (user_id, kind, day_of_week, start_hour, end_hour, note)
        VALUES (?,?,?,?,?,?)
      `).run(u.id, 'weekly', day_of_week, start_hour, end_hour, note || null);
      return send(res, 200, { id: info.lastInsertRowid });
    } else {
      if (!start_ts || !end_ts) return send(res, 400, { error: 'oneoff slots need start_ts and end_ts' });
      const info = db.prepare(`
        INSERT INTO availability (user_id, kind, start_ts, end_ts, note)
        VALUES (?,?,?,?,?)
      `).run(u.id, 'oneoff', start_ts, end_ts, note || null);
      return send(res, 200, { id: info.lastInsertRowid });
    }
  }

  if (url.pathname.match(/^\/api\/availability\/\d+$/) && method === 'DELETE') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const info = db.prepare('DELETE FROM availability WHERE id = ? AND user_id = ?').run(id, u.id);
    return send(res, 200, { deleted: info.changes });
  }

  // --- FEED ---
  if (url.pathname === '/api/feed' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '50'), 200);
    const filter = url.searchParams.get('status') || 'all';
    const mineOnly = url.searchParams.get('mine') === '1';
    let sql = `
      SELECT m.*, ta.name AS team_a_name, tb.name AS team_b_name,
             ta.captain_id AS team_a_captain, tb.captain_id AS team_b_captain,
             ta.flag_template AS team_a_flag_template, ta.logo_text AS team_a_logo_text,
             ta.color_primary AS team_a_color_primary, ta.color_secondary AS team_a_color_secondary,
             ta.color_tertiary AS team_a_color_tertiary, ta.logo_font AS team_a_logo_font,
             ta.logo_text_color AS team_a_logo_text_color,
             tb.flag_template AS team_b_flag_template, tb.logo_text AS team_b_logo_text,
             tb.color_primary AS team_b_color_primary, tb.color_secondary AS team_b_color_secondary,
             tb.color_tertiary AS team_b_color_tertiary, tb.logo_font AS team_b_logo_font,
             tb.logo_text_color AS team_b_logo_text_color,
             (m.team_a IN (SELECT team_id FROM team_members WHERE user_id = ?)) AS my_team_a,
             (m.team_b IN (SELECT team_id FROM team_members WHERE user_id = ?)) AS my_team_b
      FROM matches m
      JOIN teams ta ON ta.id = m.team_a
      JOIN teams tb ON tb.id = m.team_b
    `;
    const params = [u.id, u.id];
    const where = [];
    if (filter !== 'all') {
      where.push('m.status = ?');
      params.push(filter);
    }
    if (mineOnly) {
      where.push(`(
        m.team_a IN (SELECT team_id FROM team_members WHERE user_id = ?)
        OR m.team_b IN (SELECT team_id FROM team_members WHERE user_id = ?)
      )`);
      params.push(u.id, u.id);
    }
    if (where.length) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ` ORDER BY COALESCE(m.finished_at, m.play_time, m.created_at) DESC LIMIT ?`;
    params.push(limit);
    const matches = db.prepare(sql).all(...params);
    const decorated = matches.map(m => {
      let outcome = null;
      if (m.status === 'finished') {
        const iAmA = m.my_team_a, iAmB = m.my_team_b;
        if (iAmA || iAmB) {
          const myScore = iAmA ? m.score_a : m.score_b;
          const oppScore = iAmA ? m.score_b : m.score_a;
          if (myScore > oppScore) outcome = 'win';
          else if (myScore < oppScore) outcome = 'loss';
          else outcome = 'tie';
        }
      }
      return { ...m, outcome };
    });
    // Hide disputed matches from history view.
    const filtered = decorated.filter(m => !m.disputed);
    return send(res, 200, { matches: filtered });
  }

  // --- BOARD ---
  if (url.pathname === '/api/board' && method === 'GET') {
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '50'), 200);
    const posts = db.prepare(`
      SELECT b.*, u.username, u.elo FROM board_posts b JOIN users u ON u.id = b.user_id
      ORDER BY b.created_at DESC LIMIT ?
    `).all(limit);
    for (const p of posts) p.author_form = formLabel(p.elo);
    return send(res, 200, { posts });
  }

  if (url.pathname === '/api/board' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const { kind, body: text } = body;
    if (!['looking', 'general', 'recap', 'openrun'].includes(kind))
      return send(res, 400, { error: 'invalid kind' });
    if (!text || !text.trim()) return send(res, 400, { error: 'empty post' });
    if (text.length > 500) return send(res, 400, { error: 'max 500 chars' });
    const info = db.prepare('INSERT INTO board_posts (user_id, kind, body) VALUES (?,?,?)').run(u.id, kind, text.trim());
    const post = db.prepare(`SELECT b.*, u.username, u.elo FROM board_posts b JOIN users u ON u.id = b.user_id WHERE b.id = ?`).get(info.lastInsertRowid);
    post.author_form = formLabel(post.elo);
    return send(res, 200, { post });
  }

  if (url.pathname.match(/^\/api\/board\/\d+$/) && method === 'DELETE') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    db.prepare('DELETE FROM board_posts WHERE id = ? AND user_id = ?').run(id, u.id);
    return send(res, 200, { ok: true });
  }

  // --- MESSAGES (DMs) ---
  if (url.pathname === '/api/messages' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const withUser = parseInt(url.searchParams.get('with'));
    if (!withUser) {
      const others = db.prepare(`
        SELECT DISTINCT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS other_id
        FROM messages WHERE sender_id = ? OR recipient_id = ?
      `).all(u.id, u.id, u.id);
      const threads = others.map(o => {
        const other = db.prepare('SELECT id, username, elo FROM users WHERE id = ?').get(o.other_id);
        const last = db.prepare(`
          SELECT * FROM messages WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
          ORDER BY created_at DESC LIMIT 1
        `).get(u.id, o.other_id, o.other_id, u.id);
        const unread = db.prepare(`SELECT COUNT(*) AS c FROM messages WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL`).get(o.other_id, u.id).c;
        return { other_id: o.other_id, other_username: other.username, other_form: formLabel(other.elo), last_body: last && last.body, last_at: last && last.created_at, unread };
      }).sort((a, b) => (b.last_at || 0) - (a.last_at || 0));
      return send(res, 200, { threads });
    }
    const rows = db.prepare(`
      SELECT m.*, s.username AS sender_username FROM messages m JOIN users s ON s.id = m.sender_id
      WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?) ORDER BY created_at ASC
    `).all(u.id, withUser, withUser, u.id);
    db.prepare('UPDATE messages SET read_at = strftime(\'%s\', \'now\') WHERE recipient_id = ? AND sender_id = ? AND read_at IS NULL').run(u.id, withUser);
    const other = db.prepare('SELECT id, username, elo FROM users WHERE id = ?').get(withUser);
    other.form = formLabel(other.elo);
    return send(res, 200, { messages: rows, other });
  }

  if (url.pathname === '/api/messages' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const { to, body: text } = body;
    if (!to || !text || !text.trim()) return send(res, 400, { error: 'to and body required' });
    if (to === u.id) return send(res, 400, { error: 'cannot message yourself' });
    if (text.length > 1000) return send(res, 400, { error: 'max 1000 chars' });
    const recipient = db.prepare('SELECT id FROM users WHERE id = ?').get(to);
    if (!recipient) return send(res, 404, { error: 'recipient not found' });
    const info = db.prepare('INSERT INTO messages (sender_id, recipient_id, body) VALUES (?,?,?)').run(u.id, to, text.trim());
    return send(res, 200, { message: { id: info.lastInsertRowid, sender_id: u.id, recipient_id: to, body: text.trim() } });
  }

  // --- USERS search ---
  if (url.pathname === '/api/users' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const q = url.searchParams.get('q') || '';
    const users = db.prepare(`
      SELECT id, username, elo FROM users WHERE id != ? AND username LIKE ? ORDER BY elo DESC LIMIT 20
    `).all(u.id, '%' + q + '%');
    for (const x of users) x.form = formLabel(x.elo);
    return send(res, 200, { users });
  }

  // --- MATCH CLAIMS (per-player scoring) ---
  if (url.pathname.match(/^\/api\/matches\/\d+\/claims$/) && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    const claims = db.prepare(`
      SELECT c.*, u.username FROM match_claims c JOIN users u ON u.id = c.user_id WHERE c.match_id = ? ORDER BY c.team_id, c.points DESC
    `).all(id);
    const teamA = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_a);
    const teamB = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_b);
    return send(res, 200, {
      claims, match: m,
      captain_a: teamA.captain_id, captain_b: teamB.captain_id,
      my_side: (teamA.captain_id === u.id) ? 'a' : (teamB.captain_id === u.id ? 'b' : null)
    });
  }

  if (url.pathname.match(/^\/api\/matches\/\d+\/claims$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    if (m.status !== 'finished') return send(res, 400, { error: 'match must be finished first' });
    const body = await readBody(req);
    const entries = body.entries;
    if (!Array.isArray(entries)) return send(res, 400, { error: 'entries[] required' });
    const teamA = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_a);
    const teamB = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_b);
    if (u.id !== teamA.captain_id && u.id !== teamB.captain_id)
      return send(res, 403, { error: 'captain only' });
    const allMembers = new Set([
      ...db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_a).map(r => r.user_id),
      ...db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_b).map(r => r.user_id)
    ]);
    for (const e of entries) {
      if (!allMembers.has(e.user_id)) return send(res, 400, { error: 'player not on a team in this match' });
      const pts = parseInt(e.points);
      if (isNaN(pts) || pts < 0 || pts > 99) return send(res, 400, { error: 'points must be 0-99' });
    }
    const sumA = entries.filter(e => db.prepare('SELECT 1 AS x FROM team_members WHERE team_id=? AND user_id=?').get(m.team_a, e.user_id)).reduce((s, e) => s + parseInt(e.points), 0);
    const sumB = entries.filter(e => db.prepare('SELECT 1 AS x FROM team_members WHERE team_id=? AND user_id=?').get(m.team_b, e.user_id)).reduce((s, e) => s + parseInt(e.points), 0);
    if (sumA !== m.score_a || sumB !== m.score_b) {
      return send(res, 400, { error: `claimed points don't add up: A=${sumA} (need ${m.score_a}), B=${sumB} (need ${m.score_b})` });
    }
    const mySide = (u.id === teamA.captain_id) ? 'a' : 'b';
    const myTeamId = (mySide === 'a') ? m.team_a : m.team_b;
    const tx = db.transaction(() => {
      db.prepare(`DELETE FROM match_claims WHERE match_id = ? AND team_id = ?`).run(id, myTeamId);
      const ins = db.prepare(`INSERT INTO match_claims (match_id, user_id, team_id, points, captain_a_confirmed, captain_b_confirmed) VALUES (?,?,?,?,?,?)`);
      for (const e of entries) {
        const memberTeamId = db.prepare('SELECT team_id FROM team_members WHERE team_id=? AND user_id=?').get(m.team_a, e.user_id) ? m.team_a : m.team_b;
        const cA = (mySide === 'a') ? 1 : 0;
        const cB = (mySide === 'b') ? 1 : 0;
        ins.run(id, e.user_id, memberTeamId, parseInt(e.points), cA, cB);
      }
    });
    tx();
    return send(res, 200, { ok: true });
  }

  if (url.pathname.match(/^\/api\/matches\/\d+\/confirm$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    const teamA = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_a);
    const teamB = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_b);
    if (u.id !== teamA.captain_id && u.id !== teamB.captain_id)
      return send(res, 403, { error: 'captain only' });
    const mySide = (u.id === teamA.captain_id) ? 'a' : 'b';
    const col = (mySide === 'a') ? 'captain_a_confirmed' : 'captain_b_confirmed';
    db.prepare(`UPDATE match_claims SET ${col} = 1 WHERE match_id = ?`).run(id);
    return send(res, 200, { ok: true });
  }

  // --- W-L RECORD ---
  if (url.pathname === '/api/record' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const teamId = parseInt(url.searchParams.get('team_id'));
    if (!teamId) return send(res, 400, { error: 'team_id required' });
    const finished = db.prepare(`
      SELECT * FROM matches WHERE (team_a = ? OR team_b = ?) AND status = 'finished'
    `).all(teamId, teamId);
    let wins = 0, losses = 0, pointsFor = 0, pointsAgainst = 0;
    for (const m of finished) {
      const isA = m.team_a === teamId;
      const my = isA ? m.score_a : m.score_b;
      const opp = isA ? m.score_b : m.score_a;
      pointsFor += my; pointsAgainst += opp;
      if (my > opp) wins++; else if (my < opp) losses++;
    }
    const recent = db.prepare(`
      SELECT m.*, ta.name AS team_a_name, tb.name AS team_b_name FROM matches m
      JOIN teams ta ON ta.id = m.team_a JOIN teams tb ON tb.id = m.team_b
      WHERE (m.team_a = ? OR m.team_b = ?) AND m.status = 'finished'
      ORDER BY COALESCE(m.finished_at, m.play_time) DESC LIMIT 10
    `).all(teamId, teamId);
    return send(res, 200, { wins, losses, pointsFor, pointsAgainst, recent });
  }

  // ===== COURTS =====
  if (url.pathname === '/api/courts' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const city = url.searchParams.get('city') || '';
    const near = url.searchParams.get('near') || ''; // "lat,lng"
    const search = url.searchParams.get('q') || '';
    let sql = `SELECT c.*, (SELECT COUNT(*) FROM team_court_favorites tcf WHERE tcf.court_id = c.id) AS favorite_count,
                      (SELECT COUNT(*) FROM teams t WHERE t.home_court_id = c.id) AS home_team_count,
                      (SELECT COUNT(*) FROM forum_subjects fs WHERE fs.court_id = c.id AND fs.category = 'court_discussion') AS discussion_count
               FROM courts c WHERE c.retired_at IS NULL`;
    const params = [];
    if (city) { sql += ' AND c.city LIKE ?'; params.push('%' + city + '%'); }
    if (search) {
      sql += ' AND (c.street_label LIKE ? OR c.official_name LIKE ? OR c.address LIKE ? OR c.city LIKE ?)';
      params.push('%' + search + '%', '%' + search + '%', '%' + search + '%', '%' + search + '%');
    }
    sql += ' ORDER BY c.city, c.street_label LIMIT 100';
    const courts = db.prepare(sql).all(...params);
    let userLat = null, userLng = null;
    if (near) {
      const parts = near.split(',');
      userLat = parseFloat(parts[0]);
      userLng = parseFloat(parts[1]);
    }
    for (const c of courts) {
      c.label = c.official_name || c.street_label;
      if (userLat != null && !isNaN(userLat) && userLng != null && !isNaN(userLng)) {
        c.distance_km = +haversineKm(userLat, userLng, c.latitude, c.longitude).toFixed(2);
      }
      const firstPhoto = db.prepare('SELECT file_path FROM court_photos WHERE court_id = ? ORDER BY created_at DESC LIMIT 1').get(c.id);
      c.cover_photo = firstPhoto ? firstPhoto.file_path : null;
    }
    if (userLat != null) courts.sort((a, b) => (a.distance_km ?? 1e9) - (b.distance_km ?? 1e9));
    return send(res, 200, { courts });
  }

  if (url.pathname === '/api/courts' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    if (!u.vouched) return send(res, 403, { error: 'vouched players only — play 3 games first' });
    const body = await readBody(req);
    const official_name = (body.official_name || '').trim() || null;
    const street_label = (body.street_label || '').trim();
    const address = (body.address || '').trim();
    // City is kept as a nullable-ish compatibility field for older seed data.
    // New court discovery is location-first: address + coordinates are enough.
    const city = (body.city || '').trim() || 'Unlisted';
    if (!street_label || !address) {
      return send(res, 400, { error: 'street_label and address required' });
    }
    const latitude = parseFloat(body.latitude);
    const longitude = parseFloat(body.longitude);
    if (isNaN(latitude) || isNaN(longitude)) {
      return send(res, 400, { error: 'latitude, longitude required' });
    }
    const info = db.prepare(`
      INSERT INTO courts (official_name, street_label, address, city, country, latitude, longitude,
                          full_court_count, half_court_count, notes, added_by_user_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)
    `).run(official_name, street_label, address, city, body.country || null,
      latitude, longitude, parseInt(body.full_court_count || 0) || 0,
      parseInt(body.half_court_count || 0) || 0, body.notes || null, u.id);
    return send(res, 200, { id: info.lastInsertRowid });
  }

  if (url.pathname.match(/^\/api\/courts\/\d+$/) && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const c = db.prepare('SELECT * FROM courts WHERE id = ?').get(id);
    if (!c) return send(res, 404, { error: 'court not found' });
    c.label = c.official_name || c.street_label;
    c.navigate_url = navigateUrl(c.latitude, c.longitude, c.label);
    c.photos = db.prepare('SELECT id, file_path, caption, created_at FROM court_photos WHERE court_id = ? ORDER BY created_at DESC').all(id);
    const courtNames = [...new Set([c.official_name, c.street_label, c.address, c.label].filter(Boolean))];
    const courtNameSql = courtNames.map(() => '?').join(',');
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = new Date(todayStart);
    todayEnd.setDate(todayEnd.getDate() + 1);
    const todayStartSec = Math.floor(todayStart.getTime() / 1000);
    const todayEndSec = Math.floor(todayEnd.getTime() / 1000);
    // Recent forum subjects in court_discussion
    c.recent_subjects = db.prepare(`
      SELECT fs.*, u.username AS author_username,
             (SELECT COUNT(*) FROM forum_messages fm WHERE fm.subject_id = fs.id AND fm.deleted_at IS NULL) AS reply_count
      FROM forum_subjects fs
      JOIN users u ON u.id = fs.author_user_id
      WHERE fs.court_id = ? AND fs.category = 'court_discussion'
      ORDER BY fs.last_activity_at DESC LIMIT 10
    `).all(id);
    // Active check-ins at this court
    const now = Math.floor(Date.now() / 1000);
    c.active_checkins = db.prepare(`
      SELECT c.id, c.user_id, c.start_at, c.duration_minutes, c.visibility, u.username, u.elo
      FROM checkins c JOIN users u ON u.id = c.user_id
      WHERE c.court_id = ? AND c.ended_at IS NULL
        AND (c.start_at + c.duration_minutes * 60) > ?
      ORDER BY c.start_at DESC
    `).all(id, now).map(c => ({ ...c, form: formLabel(c.elo) }));
    c.plans_today = db.prepare(`
      SELECT p.*, u.username, u.elo
      FROM play_plans p
      JOIN users u ON u.id = p.user_id
      WHERE p.court_id = ?
        AND p.end_at > ?
        AND p.start_at < ?
      ORDER BY p.start_at ASC
      LIMIT 20
    `).all(id, Math.max(now, todayStartSec), todayEndSec).map(p => ({ ...p, form: formLabel(p.elo) }));
    c.matches_today = courtNames.length ? db.prepare(`
      SELECT m.*,
             ta.name AS team_a_name, tb.name AS team_b_name,
             ta.flag_template AS team_a_flag_template, ta.logo_text AS team_a_logo_text,
             ta.color_primary AS team_a_color_primary, ta.color_secondary AS team_a_color_secondary,
             ta.color_tertiary AS team_a_color_tertiary, ta.logo_font AS team_a_logo_font,
             ta.logo_text_color AS team_a_logo_text_color,
             tb.flag_template AS team_b_flag_template, tb.logo_text AS team_b_logo_text,
             tb.color_primary AS team_b_color_primary, tb.color_secondary AS team_b_color_secondary,
             tb.color_tertiary AS team_b_color_tertiary, tb.logo_font AS team_b_logo_font,
             tb.logo_text_color AS team_b_logo_text_color
      FROM matches m
      JOIN teams ta ON ta.id = m.team_a
      JOIN teams tb ON tb.id = m.team_b
      WHERE m.court IN (${courtNameSql})
        AND m.play_time >= ?
        AND m.play_time < ?
        AND m.status != 'cancelled'
      ORDER BY m.play_time ASC
      LIMIT 12
    `).all(...courtNames, todayStartSec, todayEndSec) : [];
    c.teams = courtNames.length ? db.prepare(`
      WITH court_match_teams AS (
        SELECT team_a AS team_id, finished_at
        FROM matches
        WHERE court IN (${courtNameSql}) AND status = 'finished' AND finished_at IS NOT NULL
        UNION ALL
        SELECT team_b AS team_id, finished_at
        FROM matches
        WHERE court IN (${courtNameSql}) AND status = 'finished' AND finished_at IS NOT NULL
      )
      SELECT t.id, t.name, t.power, t.captain_id, u.username AS captain_name,
             t.flag_template, t.logo_text, t.color_primary,
             t.color_secondary, t.color_tertiary, t.logo_font, t.logo_text_color,
             MAX(cmt.finished_at) AS last_finished_at,
             COUNT(*) AS matches_here
      FROM court_match_teams cmt
      JOIN teams t ON t.id = cmt.team_id
      JOIN users u ON u.id = t.captain_id
      GROUP BY t.id
      ORDER BY last_finished_at DESC
      LIMIT 6
    `).all(...courtNames, ...courtNames).map(t => ({ ...t, form: formLabel(t.power) })) : [];
    return send(res, 200, { court: c });
  }

  if (url.pathname.match(/^\/api\/courts\/\d+\/photos$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const court = db.prepare('SELECT id FROM courts WHERE id = ?').get(id);
    if (!court) return send(res, 404, { error: 'court not found' });
    // Photo upload uses multipart/form-data. We accept a tiny JSON variant
    // for testing too: { data_url, caption } — saves to public/uploads/courts/<id>/
    const body = await readBody(req);
    let buf;
    let ext = 'jpg';
    if (body.data_url && body.data_url.startsWith('data:')) {
      const m = body.data_url.match(/^data:image\/(\w+);base64,(.+)$/);
      if (!m) return send(res, 400, { error: 'data_url must be data:image/...;base64,...' });
      ext = m[1] === 'jpeg' ? 'jpg' : m[1];
      buf = Buffer.from(m[2], 'base64');
    } else if (body.url && /^https?:\/\//.test(body.url)) {
      return send(res, 501, { error: 'remote URL not supported in this prototype — use data_url' });
    } else {
      return send(res, 400, { error: 'data_url required' });
    }
    const dir = path.join(__dirname, 'public', 'uploads', 'courts', String(id));
    fs.mkdirSync(dir, { recursive: true });
    const file = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
    const filePath = `uploads/courts/${id}/${file}`;
    fs.writeFileSync(path.join(__dirname, 'public', filePath), buf);
    const info = db.prepare(`
      INSERT INTO court_photos (court_id, uploader_user_id, file_path, caption)
      VALUES (?,?,?,?)
    `).run(id, u.id, filePath, body.caption || null);
    return send(res, 200, { id: info.lastInsertRowid, file_path: filePath });
  }

  // ===== FORUM =====
  if (url.pathname === '/api/forum/subjects' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const category = url.searchParams.get('category');
    const courtId = url.searchParams.get('court_id');
    const matchId = url.searchParams.get('match_id');
    const city = url.searchParams.get('city');
    let sql = `
      SELECT fs.*, u.username AS author_username, u.elo AS author_elo,
             (SELECT COUNT(*) FROM forum_messages fm WHERE fm.subject_id = fs.id AND fm.deleted_at IS NULL) AS reply_count
      FROM forum_subjects fs
      JOIN users u ON u.id = fs.author_user_id
      WHERE 1=1`;
    const params = [];
    if (category) { sql += ' AND fs.category = ?'; params.push(category); }
    if (courtId) { sql += ' AND fs.court_id = ?'; params.push(parseInt(courtId)); }
    if (matchId) { sql += ' AND fs.match_id = ?'; params.push(parseInt(matchId)); }
    if (city) { sql += ' AND fs.city = ?'; params.push(city); }
    sql += ' ORDER BY fs.pinned DESC, fs.last_activity_at DESC LIMIT 50';
    const subjects = db.prepare(sql).all(...params);
    for (const s of subjects) {
      s.author_form = formLabel(s.author_elo);
    }
    return send(res, 200, { subjects });
  }

  if (url.pathname === '/api/forum/subjects' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const title = (body.title || '').trim();
    const category = body.category;
    const text = (body.body || '').trim();
    if (!title || title.length > 200) return send(res, 400, { error: 'title required (≤ 200 chars)' });
    if (!['match_offer', 'match_chat', 'court_discussion', 'general'].includes(category)) {
      return send(res, 400, { error: 'invalid category' });
    }
    let matchId = null, courtId = null, latitude = null, longitude = null, city = null;
    if (category === 'match_chat' || category === 'match_offer') {
      matchId = parseInt(body.match_id);
      if (!matchId) return send(res, 400, { error: 'match_id required for this category' });
      const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
      if (!m) return send(res, 404, { error: 'match not found' });
      if (category === 'match_chat') {
        // Only captains can create the per-match chat subject.
        const teamA = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_a);
        const teamB = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_b);
        if (u.id !== teamA.captain_id && u.id !== teamB.captain_id) {
          return send(res, 403, { error: 'captain only' });
        }
      }
      if (m.court) city = m.court;
    }
    if (category === 'court_discussion') {
      courtId = parseInt(body.court_id);
      if (!courtId) return send(res, 400, { error: 'court_id required for court_discussion' });
      const c = db.prepare('SELECT latitude, longitude, city FROM courts WHERE id = ?').get(courtId);
      if (!c) return send(res, 404, { error: 'court not found' });
      latitude = c.latitude; longitude = c.longitude; city = c.city;
    }
    if (text.length > 5000) return send(res, 400, { error: 'body too long (≤ 5000 chars)' });
    const tx = db.transaction(() => {
      const info = db.prepare(`
        INSERT INTO forum_subjects (title, category, author_user_id, match_id, court_id, latitude, longitude, city, language, body)
        VALUES (?,?,?,?,?,?,?,?,?,?)
      `).run(title, category, u.id, matchId, courtId, latitude, longitude, city, body.language || 'en', text || null);
      if (text) {
        db.prepare('INSERT INTO forum_messages (subject_id, author_user_id, body) VALUES (?,?,?)')
          .run(info.lastInsertRowid, u.id, text);
      }
      return info.lastInsertRowid;
    });
    const subjectId = tx();
    return send(res, 200, { id: subjectId });
  }

  if (url.pathname.match(/^\/api\/forum\/subjects\/\d+$/) && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[4]);
    const s = db.prepare(`
      SELECT fs.*, u.username AS author_username, u.elo AS author_elo FROM forum_subjects fs
      JOIN users u ON u.id = fs.author_user_id WHERE fs.id = ?
    `).get(id);
    if (!s) return send(res, 404, { error: 'subject not found' });
    s.author_form = formLabel(s.author_elo);
    const messages = db.prepare(`
      SELECT fm.*, u.username AS author_username, u.elo AS author_elo
      FROM forum_messages fm JOIN users u ON u.id = fm.author_user_id
      WHERE fm.subject_id = ? ORDER BY fm.created_at ASC
    `).all(id);
    if (!messages.length && s.body) {
      messages.push({
        id: `subject-${s.id}`,
        subject_id: s.id,
        author_user_id: s.author_user_id,
        body: s.body,
        created_at: s.created_at,
        author_username: s.author_username,
        author_elo: s.author_elo,
        deleted_at: null
      });
    }
    s.messages = messages.map(m => ({
      ...m,
      author_form: formLabel(m.author_elo),
      tombstone: !!m.deleted_at,
      body: m.deleted_at ? '[removed]' : m.body
    }));
    return send(res, 200, { subject: s });
  }

  if (url.pathname.match(/^\/api\/forum\/subjects\/\d+\/messages$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[4]);
    const s = db.prepare('SELECT id, locked_at FROM forum_subjects WHERE id = ?').get(id);
    if (!s) return send(res, 404, { error: 'subject not found' });
    if (s.locked_at) return send(res, 403, { error: 'subject is locked' });
    const body = await readBody(req);
    const text = (body.body || '').trim();
    if (!text) return send(res, 400, { error: 'empty message' });
    if (text.length > 5000) return send(res, 400, { error: 'body too long' });
    const parentId = body.parent_message_id ? parseInt(body.parent_message_id) : null;
    const tx = db.transaction(() => {
      const info = db.prepare(`
        INSERT INTO forum_messages (subject_id, author_user_id, body, parent_message_id)
        VALUES (?,?,?,?)
      `).run(id, u.id, text, parentId);
      db.prepare('UPDATE forum_subjects SET last_activity_at = strftime(\'%s\',\'now\') WHERE id = ?').run(id);
      return info.lastInsertRowid;
    });
    return send(res, 200, { id: tx() });
  }

  // ===== FRIENDSHIPS =====
  if (url.pathname === '/api/friends' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const edges = db.prepare(`
      SELECT f.friend_user_id, f.i_keep_friend_in_my_list, f.i_accept_notifications_from_friend,
             f.i_send_notifications_to_friend,
             f2.i_keep_friend_in_my_list AS friend_keeps_me,
             f2.i_accept_notifications_from_friend AS friend_accepts_from_me
      FROM friendships f
      LEFT JOIN friendships f2 ON f2.user_id = f.friend_user_id AND f2.friend_user_id = f.user_id
      WHERE f.user_id = ?
    `).all(u.id);
    if (!edges.length) return send(res, 200, { friends: [] });
    const ids = edges.map(e => e.friend_user_id);
    const users = db.prepare(`SELECT id, username, elo FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids);
    const userMap = new Map(users.map(x => [x.id, x]));
    const now = Math.floor(Date.now() / 1000);
    const friends = edges.map(e => {
      const usr = userMap.get(e.friend_user_id);
      const activeCheckin = db.prepare(`
        SELECT c.id, c.court_id, ct.street_label, ct.official_name FROM checkins c
        JOIN courts ct ON ct.id = c.court_id
        WHERE c.user_id = ? AND c.ended_at IS NULL
          AND (c.start_at + c.duration_minutes * 60) > ?
        ORDER BY c.start_at DESC LIMIT 1
      `).get(e.friend_user_id, now);
      const nextPlan = db.prepare(`
        SELECT p.id, p.court_id, p.start_at, p.end_at, ct.street_label, ct.official_name FROM play_plans p
        JOIN courts ct ON ct.id = p.court_id
        WHERE p.user_id = ? AND p.visibility IN ('public','friends') AND p.end_at > ?
        ORDER BY p.start_at ASC LIMIT 1
      `).get(e.friend_user_id, now);
      let status = 'idle';
      if (activeCheckin) status = 'checked_in';
      else if (nextPlan) status = 'planned';
      return {
        user_id: e.friend_user_id,
        username: usr ? usr.username : '?',
        form: usr ? formLabel(usr.elo) : null,
        status,
        i_receive_notifications_from_friend: !!(e.i_keep_friend_in_my_list && e.i_accept_notifications_from_friend),
        i_keep_friend_in_my_list: !!e.i_keep_friend_in_my_list,
        i_accept_notifications_from_friend: !!e.i_accept_notifications_from_friend,
        i_send_notifications_to_friend: !!e.i_send_notifications_to_friend,
        friend_keeps_me: !!e.friend_keeps_me,
        friend_accepts_from_me: !!e.friend_accepts_from_me,
        active_checkin: activeCheckin || null,
        next_plan: nextPlan || null
      };
    });
    return send(res, 200, { friends });
  }

  if (url.pathname === '/api/connection-requests' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const direction = url.searchParams.get('direction') || 'incoming';
    const params = direction === 'outgoing'
      ? { requester_id: u.id }
      : { recipient_id: u.id };
    const rows = db.prepare(`
      SELECT cr.*,
             ru.username AS requester_username,
             ru.elo AS requester_elo,
             ru.home_court_id AS requester_home_court_id,
             tu.username AS recipient_username,
             t.name AS team_name,
             t.captain_id AS team_captain_id,
             (SELECT username FROM users WHERE id = t.captain_id) AS team_captain_username
      FROM connection_requests cr
      JOIN users ru ON ru.id = cr.requester_id
      JOIN users tu ON tu.id = cr.recipient_id
      LEFT JOIN teams t ON t.id = cr.team_id
      WHERE ${direction === 'outgoing' ? 'cr.requester_id = ?' : 'cr.recipient_id = ?'}
      ORDER BY cr.created_at DESC
      LIMIT 100
    `).all(u.id);
    return send(res, 200, { requests: rows });
  }

  if (url.pathname.match(/^\/api\/connection-requests\/\d+\/approve$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const reqRow = db.prepare('SELECT * FROM connection_requests WHERE id = ?').get(id);
    if (!reqRow) return send(res, 404, { error: 'request not found' });
    if (reqRow.recipient_id !== u.id) return send(res, 403, { error: 'not your request to approve' });
    if (reqRow.status !== 'pending') return send(res, 400, { error: 'already resolved' });
    const now = Math.floor(Date.now() / 1000);
    db.transaction(() => {
      db.prepare(`UPDATE connection_requests SET status = 'approved', resolved_at = ? WHERE id = ?`).run(now, id);
      if (reqRow.kind === 'team_apply' || reqRow.kind === 'team_invite') {
        const teamId = reqRow.team_id;
        const userId = reqRow.kind === 'team_apply' ? reqRow.requester_id : reqRow.recipient_id;
        if (teamId && userId) {
          const exists = db.prepare('SELECT 1 FROM team_members WHERE team_id = ? AND user_id = ?').get(teamId, userId);
          if (!exists) {
            db.prepare('INSERT INTO team_members (team_id, user_id, role) VALUES (?,?,?)').run(teamId, userId, 'player');
            refreshTeamPower(teamId);
          }
        }
      } else if (reqRow.kind === 'friend') {
        const ins = db.prepare(`
          INSERT INTO friendships (
            user_id,
            friend_user_id,
            i_keep_friend_in_my_list,
            i_accept_notifications_from_friend,
            i_send_notifications_to_friend
          )
          VALUES (?,?,1,1,1)
        `);
        try { ins.run(reqRow.requester_id, reqRow.recipient_id); } catch { }
        try { ins.run(reqRow.recipient_id, reqRow.requester_id); } catch { }
      }
      db.prepare(`
        INSERT INTO notifications (recipient_user_id, kind, actor_user_id, body)
        VALUES (?, ?, ?, ?)
      `).run(reqRow.requester_id, `${reqRow.kind}_resolved`, u.id, `${u.username} accepted your ${reqRow.kind.replace('_', ' ')}`);
    })();
    return send(res, 200, { ok: true });
  }

  if (url.pathname.match(/^\/api\/connection-requests\/\d+\/reject$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const reqRow = db.prepare('SELECT * FROM connection_requests WHERE id = ?').get(id);
    if (!reqRow) return send(res, 404, { error: 'request not found' });
    if (reqRow.recipient_id !== u.id) return send(res, 403, { error: 'not your request to reject' });
    if (reqRow.status !== 'pending') return send(res, 400, { error: 'already resolved' });
    const now = Math.floor(Date.now() / 1000);
    db.prepare(`UPDATE connection_requests SET status = 'rejected', resolved_at = ?, last_rejected_at = ? WHERE id = ?`)
      .run(now, now, id);
    db.prepare(`
      INSERT INTO notifications (recipient_user_id, kind, actor_user_id, body)
      VALUES (?, ?, ?, ?)
    `).run(reqRow.requester_id, `${reqRow.kind}_resolved`, u.id, `${u.username} declined your ${reqRow.kind.replace('_', ' ')}`);
    return send(res, 200, { ok: true });
  }

  if (url.pathname === '/api/friendships' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const friendId = parseInt(body.user_id);
    if (!friendId || friendId === u.id) return send(res, 400, { error: 'invalid friend id' });
    const target = db.prepare('SELECT id FROM users WHERE id = ?').get(friendId);
    if (!target) return send(res, 404, { error: 'user not found' });
    // Already mutual friends? Skip the request flow.
    const mutual = db.prepare(`
      SELECT 1 FROM friendships
      WHERE (user_id = ? AND friend_user_id = ?) OR (user_id = ? AND friend_user_id = ?)
      LIMIT 1
    `).get(u.id, friendId, friendId, u.id);
    if (mutual) return send(res, 200, { ok: true, already_friends: true });
    const now = Math.floor(Date.now() / 1000);
    const cooldown = db.prepare(`
      SELECT last_rejected_at FROM connection_requests
      WHERE kind = 'friend' AND requester_id = ? AND recipient_id = ?
      ORDER BY last_rejected_at DESC LIMIT 1
    `).get(u.id, friendId);
    if (cooldown?.last_rejected_at && now - cooldown.last_rejected_at < 3 * 24 * 3600) {
      const left = 3 * 24 * 3600 - (now - cooldown.last_rejected_at);
      const days = Math.ceil(left / 86400);
      return send(res, 429, { error: `Please wait ${days} day${days > 1 ? 's' : ''} before adding again.`, cooldown_seconds: left });
    }
    try {
      db.prepare(`
        INSERT INTO connection_requests (kind, requester_id, recipient_id)
        VALUES ('friend', ?, ?)
      `).run(u.id, friendId);
    } catch {
      return send(res, 200, { ok: true, already_pending: true });
    }
    db.prepare(`
      INSERT INTO notifications (recipient_user_id, kind, actor_user_id, body)
      VALUES (?, 'friend', ?, ?)
    `).run(friendId, u.id, `${u.username} sent you a friend request`);
    return send(res, 200, { ok: true, request_sent: true });
  }

  if (url.pathname.match(/^\/api\/friendships\/\d+$/) && method === 'PATCH') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const otherId = parseInt(url.pathname.split('/')[3]);
    const body = await readBody(req);
    const flag = body.flag;
    const value = body.value ? 1 : 0;
    const edge = db.prepare('SELECT 1 FROM friendships WHERE user_id = ? AND friend_user_id = ?').get(u.id, otherId);
    if (!edge) return send(res, 404, { error: 'not a friend' });
    if (!['feed', 'notify', 'receive', 'send'].includes(flag)) {
      return send(res, 400, { error: 'flag must be feed, notify, receive, or send' });
    }
    if (flag === 'receive') {
      db.prepare(`
        UPDATE friendships
        SET i_keep_friend_in_my_list = ?, i_accept_notifications_from_friend = ?
        WHERE user_id = ? AND friend_user_id = ?
      `).run(value, value, u.id, otherId);
    } else {
      const col = flag === 'feed'
        ? 'i_keep_friend_in_my_list'
        : flag === 'notify'
          ? 'i_accept_notifications_from_friend'
          : 'i_send_notifications_to_friend';
      db.prepare(`UPDATE friendships SET ${col} = ? WHERE user_id = ? AND friend_user_id = ?`).run(value, u.id, otherId);
    }
    return send(res, 200, { ok: true });
  }

  if (url.pathname.match(/^\/api\/friendships\/\d+$/) && method === 'DELETE') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const otherId = parseInt(url.pathname.split('/')[3]);
    db.prepare('DELETE FROM friendships WHERE user_id = ? AND friend_user_id = ?').run(u.id, otherId);
    db.prepare('DELETE FROM friendships WHERE user_id = ? AND friend_user_id = ?').run(otherId, u.id);
    return send(res, 200, { ok: true });
  }

  // ===== PLANS =====
  if (url.pathname === '/api/plans' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const courtId = parseInt(body.court_id);
    const startAt = parseInt(body.start_at);
    const endAt = parseInt(body.end_at);
    const visibility = body.visibility;
    if (!courtId || !startAt || !endAt || endAt <= startAt) {
      return send(res, 400, { error: 'court_id, start_at, end_at required' });
    }
    if (!['public', 'friends'].includes(visibility)) {
      return send(res, 400, { error: 'visibility must be public or friends' });
    }
    const court = db.prepare('SELECT id, city FROM courts WHERE id = ?').get(courtId);
    if (!court) return send(res, 404, { error: 'court not found' });
    const info = db.prepare(`
      INSERT INTO play_plans (user_id, court_id, start_at, end_at, visibility, note)
      VALUES (?,?,?,?,?,?)
    `).run(u.id, courtId, startAt, endAt, visibility, body.note || null);
    fanOutNotification({
      kind: 'plan_created',
      actorUserId: u.id,
      planId: info.lastInsertRowid,
      courtId,
      body: `${u.username} plans to play`
    });
    return send(res, 200, { id: info.lastInsertRowid });
  }

  if (url.pathname === '/api/plans' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const courtId = url.searchParams.get('court_id');
    const mine = url.searchParams.get('mine') === '1';
    const now = Math.floor(Date.now() / 1000);
    let sql = `
      SELECT p.*, u.username, u.elo, ct.street_label, ct.official_name FROM play_plans p
      JOIN users u ON u.id = p.user_id
      JOIN courts ct ON ct.id = p.court_id
      WHERE p.end_at > ?
    `;
    const params = [now];
    if (mine) { sql += ' AND p.user_id = ?'; params.push(u.id); }
    if (courtId) { sql += ' AND p.court_id = ?'; params.push(parseInt(courtId)); }
    sql += ' ORDER BY p.start_at ASC LIMIT 50';
    const plans = db.prepare(sql).all(...params).map(p => ({
      ...p, form: formLabel(p.elo), court_label: p.official_name || p.street_label
    }));
    return send(res, 200, { plans });
  }

  if (url.pathname.match(/^\/api\/plans\/\d+$/) && method === 'DELETE') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const plan = db.prepare('SELECT user_id FROM play_plans WHERE id = ?').get(id);
    if (!plan) return send(res, 404, { error: 'plan not found' });
    if (plan.user_id !== u.id) return send(res, 403, { error: 'not your plan' });
    db.prepare('DELETE FROM play_plans WHERE id = ?').run(id);
    return send(res, 200, { ok: true });
  }

  // ===== CHECK-INS =====
  if (url.pathname === '/api/checkins' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const courtId = parseInt(body.court_id);
    const durationMinutes = parseInt(body.duration_minutes);
    const visibility = body.visibility;
    if (!courtId || !durationMinutes || durationMinutes < 15 || durationMinutes > 480) {
      return send(res, 400, { error: 'court_id + duration_minutes (15-480) required' });
    }
    if (!['public', 'friends'].includes(visibility)) {
      return send(res, 400, { error: 'visibility must be public or friends' });
    }
    const court = db.prepare('SELECT id FROM courts WHERE id = ?').get(courtId);
    if (!court) return send(res, 404, { error: 'court not found' });
    const now = Math.floor(Date.now() / 1000);
    const active = db.prepare(`
      SELECT id FROM checkins WHERE user_id = ? AND ended_at IS NULL
        AND (start_at + duration_minutes * 60) > ?
    `).get(u.id, now);
    if (active) return send(res, 400, { error: 'already checked in elsewhere', active_checkin_id: active.id });
    const info = db.prepare(`
      INSERT INTO checkins (user_id, court_id, start_at, duration_minutes, visibility)
      VALUES (?,?,?,?,?)
    `).run(u.id, courtId, now, durationMinutes, visibility);
    fanOutNotification({
      kind: 'checkin',
      actorUserId: u.id,
      checkinId: info.lastInsertRowid,
      courtId,
      body: `${u.username} is at the court`
    });
    return send(res, 200, { id: info.lastInsertRowid, started_at: now, ends_at: now + durationMinutes * 60 });
  }

  if (url.pathname.match(/^\/api\/checkins\/\d+\/end$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const c = db.prepare('SELECT user_id FROM checkins WHERE id = ?').get(id);
    if (!c) return send(res, 404, { error: 'not found' });
    if (c.user_id !== u.id) return send(res, 403, { error: 'not your check-in' });
    db.prepare('UPDATE checkins SET ended_at = strftime(\'%s\',\'now\') WHERE id = ?').run(id);
    return send(res, 200, { ok: true });
  }

  if (url.pathname === '/api/checkins' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const courtId = url.searchParams.get('court_id');
    const now = Math.floor(Date.now() / 1000);
    let sql = `
      SELECT c.*, u.username, u.elo, ct.street_label, ct.official_name FROM checkins c
      JOIN users u ON u.id = c.user_id
      JOIN courts ct ON ct.id = c.court_id
      WHERE c.ended_at IS NULL AND (c.start_at + c.duration_minutes * 60) > ?
    `;
    const params = [now];
    if (courtId) { sql += ' AND c.court_id = ?'; params.push(parseInt(courtId)); }
    sql += ' ORDER BY c.start_at DESC LIMIT 50';
    const checkins = db.prepare(sql).all(...params).map(c => ({
      ...c, form: formLabel(c.elo), court_label: c.official_name || c.street_label
    }));
    return send(res, 200, { checkins });
  }

  // ===== NOTIFICATIONS =====
  if (url.pathname === '/api/notifications' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const rows = db.prepare(`
      SELECT n.*, u.username AS actor_username FROM notifications n
      LEFT JOIN users u ON u.id = n.actor_user_id
      WHERE n.recipient_user_id = ?
      ORDER BY n.created_at DESC LIMIT 50
    `).all(u.id);
    const unread = db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE recipient_user_id = ? AND read_at IS NULL').get(u.id).c;
    return send(res, 200, { notifications: rows, unread });
  }

  if (url.pathname.match(/^\/api\/notifications\/\d+\/read$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    db.prepare('UPDATE notifications SET read_at = strftime(\'%s\',\'now\') WHERE id = ? AND recipient_user_id = ?').run(id, u.id);
    return send(res, 200, { ok: true });
  }

  if (url.pathname === '/api/notifications/read-all' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    db.prepare('UPDATE notifications SET read_at = strftime(\'%s\',\'now\') WHERE recipient_user_id = ? AND read_at IS NULL').run(u.id);
    return send(res, 200, { ok: true });
  }

  // ===== PUSH SUBSCRIPTIONS =====
  if (url.pathname === '/api/push/vapid-key' && method === 'GET') {
    return send(res, 200, { key: process.env.VAPID_PUBLIC_KEY || '' });
  }

  if (url.pathname === '/api/push/subscribe' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const endpoint = body.endpoint, p256dh = body.p256dh, auth = body.auth;
    if (!endpoint || !p256dh || !auth) return send(res, 400, { error: 'endpoint, p256dh, auth required' });
    try {
      db.prepare(`
        INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device_label)
        VALUES (?,?,?,?,?)
      `).run(u.id, endpoint, p256dh, auth, body.device_label || null);
    } catch (e) {
      // Already subscribed — update the keys in case they rotated.
      db.prepare(`
        UPDATE push_subscriptions SET p256dh = ?, auth = ?, device_label = ?, last_used_at = strftime('%s','now')
        WHERE endpoint = ?
      `).run(p256dh, auth, body.device_label || null, endpoint);
    }
    return send(res, 200, { ok: true });
  }

  if (url.pathname === '/api/push/subscribe' && method === 'DELETE') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    if (!body.endpoint) return send(res, 400, { error: 'endpoint required' });
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(u.id, body.endpoint);
    return send(res, 200, { ok: true });
  }

  // ===== HOME FEED =====
  if (url.pathname === '/api/home' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const feed = buildHomeFeed(u.id);
    return send(res, 200, feed);
  }

  return false;
}

function staticFile(req, res, url) {
  let p = url.pathname === '/' ? '/index.html' : url.pathname;
  const full = path.join(__dirname, 'public', p);
  if (!full.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); res.end(); return; }
  fs.readFile(full, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    const ext = path.extname(full);
    const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.png': 'image/png', '.svg': 'image/svg+xml' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'text/plain' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const handled = await api(req, res, url);
      if (!handled) send(res, 404, { error: 'no such route' });
    } else {
      staticFile(req, res, url);
    }
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'server error: ' + e.message });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Ball For All running at http://localhost:${PORT}`);
});
