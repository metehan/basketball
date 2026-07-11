const Database = require('better-sqlite3');
const db = new Database('Ball For All.db');
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL,
    elo INTEGER NOT NULL DEFAULT 1200,
    peak_elo INTEGER NOT NULL DEFAULT 1200,
    last_elo_change INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    needs_claim INTEGER NOT NULL DEFAULT 0,
    vouched INTEGER NOT NULL DEFAULT 0,
    home_court_id INTEGER REFERENCES courts(id) ON DELETE SET NULL,
    form_locked_until INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    captain_id INTEGER NOT NULL,
    power INTEGER NOT NULL,
    looking INTEGER NOT NULL DEFAULT 1,
    court TEXT,
    city TEXT,
    play_time INTEGER,
    preferred_time TEXT,
    notes TEXT,
    profile_markdown TEXT,
    flag_template TEXT NOT NULL DEFAULT '01_shield_ball_monogram.svg',
    logo_text TEXT,
    color_primary TEXT NOT NULL DEFAULT '#ff5a1f',
    color_secondary TEXT NOT NULL DEFAULT '#1f5fbf',
    color_tertiary TEXT NOT NULL DEFAULT '#ffffff',
    logo_font TEXT NOT NULL DEFAULT 'Impact',
    logo_text_color TEXT NOT NULL DEFAULT '#ffffff',
    created_at INTEGER DEFAULT (strftime('%s','now')),
    FOREIGN KEY(captain_id) REFERENCES users(id)
  );

  CREATE TABLE IF NOT EXISTS team_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    role TEXT DEFAULT 'player',
    FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users(id),
    UNIQUE(team_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    team_a INTEGER NOT NULL,
    team_b INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'proposed',
    score_a INTEGER,
    score_b INTEGER,
    court TEXT,
    play_time INTEGER,
    notes TEXT,
    finished_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    FOREIGN KEY(team_a) REFERENCES teams(id),
    FOREIGN KEY(team_b) REFERENCES teams(id)
  );

  -- captain confirmation columns are added via migrations below

  CREATE TABLE IF NOT EXISTS availability (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('weekly','oneoff')),
    day_of_week INTEGER,
    start_hour INTEGER,
    end_hour INTEGER,
    start_ts INTEGER,
    end_ts INTEGER,
    note TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_teams_looking ON teams(looking, power);
  CREATE INDEX IF NOT EXISTS idx_matches_status ON matches(status);
  CREATE INDEX IF NOT EXISTS idx_matches_created ON matches(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_avail_user ON availability(user_id);

  -- Public board posts.
  -- 'kind' includes 'looking' (need fill-in), 'recap' (match recap), 'openrun' (drop-in
  -- invitation), 'general' (anything).  'trash' is removed — we don't have trash talk
  -- as a category, we have fair play.
  CREATE TABLE IF NOT EXISTS board_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('looking','general','recap','openrun')),
    body TEXT NOT NULL,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- Direct messages between users.
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sender_id INTEGER NOT NULL,
    recipient_id INTEGER NOT NULL,
    body TEXT NOT NULL,
    read_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    FOREIGN KEY(sender_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(recipient_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- Per-player scoring claim. Both captains must confirm before stats count.
  CREATE TABLE IF NOT EXISTS match_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    match_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    team_id INTEGER NOT NULL,
    points INTEGER NOT NULL DEFAULT 0,
    captain_a_confirmed INTEGER NOT NULL DEFAULT 0,
    captain_b_confirmed INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(match_id, user_id),
    FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(team_id) REFERENCES teams(id) ON DELETE CASCADE
  );

  -- Player tags. Curated list — only known tags accepted by API. Anonymous: the rated
  -- player never sees who tagged them. Same tag from same rater to same rated counts
  -- once. Tags are positive + style + safety, all descriptive, never insults. Safety
  -- tags trigger protective filtering at the verified threshold.
  CREATE TABLE IF NOT EXISTS player_tags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rater_id INTEGER NOT NULL,
    rated_id INTEGER NOT NULL,
    tag TEXT NOT NULL,
    match_id INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(rater_id, rated_id, tag),
    FOREIGN KEY(rater_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(rated_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- Community form rating for new players. After 3 matches, opponents can rate the
  -- new player's form. First 3 ratings count (cap). Once 2+ are in, the median
  -- snaps the player's Elo.  Stores form id (1..10) — see FORMS in server.js.
  CREATE TABLE IF NOT EXISTS player_ratings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rater_id INTEGER NOT NULL,
    rated_id INTEGER NOT NULL,
    form_id INTEGER NOT NULL,
    match_id INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    UNIQUE(rater_id, rated_id),
    FOREIGN KEY(rater_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY(rated_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- Court registry. A court has either an official name OR a street label
  -- (street_label is always populated; official_name may be NULL).
  CREATE TABLE IF NOT EXISTS courts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    official_name TEXT,
    street_label TEXT NOT NULL,
    address TEXT NOT NULL,
    city TEXT NOT NULL,
    country TEXT,
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    full_court_count INTEGER NOT NULL DEFAULT 0,
    half_court_count INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    added_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    retired_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS court_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    court_id INTEGER NOT NULL REFERENCES courts(id) ON DELETE CASCADE,
    uploader_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    file_path TEXT NOT NULL,
    caption TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS team_court_favorites (
    team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
    court_id INTEGER NOT NULL REFERENCES courts(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK(position BETWEEN 1 AND 3),
    PRIMARY KEY (team_id, court_id)
  );

  -- Forum replaces per-match chat. match_messages is dropped below.
  CREATE TABLE IF NOT EXISTS forum_subjects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('match_offer','match_chat','court_discussion','general')),
    author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    match_id INTEGER REFERENCES matches(id) ON DELETE CASCADE,
    court_id INTEGER REFERENCES courts(id) ON DELETE SET NULL,
    latitude REAL,
    longitude REAL,
    city TEXT,
    language TEXT NOT NULL DEFAULT 'en',
    pinned INTEGER NOT NULL DEFAULT 0,
    locked_at INTEGER,
    body TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    last_activity_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS forum_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject_id INTEGER NOT NULL REFERENCES forum_subjects(id) ON DELETE CASCADE,
    author_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    parent_message_id INTEGER REFERENCES forum_messages(id) ON DELETE SET NULL,
    deleted_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  -- Friendship is stored as directed edges. Every flag on row (A, B) reads
  -- as "what A decided about B." See next.md §4a.
  CREATE TABLE IF NOT EXISTS friendships (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friend_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    i_keep_friend_in_my_list INTEGER NOT NULL DEFAULT 1,
    i_accept_notifications_from_friend INTEGER NOT NULL DEFAULT 1,
    i_send_notifications_to_friend INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    PRIMARY KEY (user_id, friend_user_id)
  );

  CREATE TABLE IF NOT EXISTS play_plans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    court_id INTEGER NOT NULL REFERENCES courts(id) ON DELETE CASCADE,
    start_at INTEGER NOT NULL,
    end_at INTEGER NOT NULL,
    visibility TEXT NOT NULL CHECK(visibility IN ('public','friends')),
    note TEXT,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS checkins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    court_id INTEGER NOT NULL REFERENCES courts(id) ON DELETE CASCADE,
    start_at INTEGER NOT NULL,
    duration_minutes INTEGER NOT NULL CHECK(duration_minutes BETWEEN 15 AND 480),
    visibility TEXT NOT NULL CHECK(visibility IN ('public','friends')),
    ended_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recipient_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    actor_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    plan_id INTEGER REFERENCES play_plans(id) ON DELETE CASCADE,
    checkin_id INTEGER REFERENCES checkins(id) ON DELETE CASCADE,
    match_id INTEGER REFERENCES matches(id) ON DELETE CASCADE,
    court_id INTEGER REFERENCES courts(id) ON DELETE SET NULL,
    body TEXT,
    read_at INTEGER,
    pushed_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    device_label TEXT,
    last_error_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    last_used_at INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_board_created ON board_posts(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_msg_pair ON messages(sender_id, recipient_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_claims_match ON match_claims(match_id);
  CREATE INDEX IF NOT EXISTS idx_tags_rated ON player_tags(rated_id);
  CREATE INDEX IF NOT EXISTS idx_tags_rater_rated ON player_tags(rater_id, rated_id);
  CREATE INDEX IF NOT EXISTS idx_ratings_rated ON player_ratings(rated_id);
  CREATE INDEX IF NOT EXISTS idx_ratings_rater_rated ON player_ratings(rater_id, rated_id);
  CREATE INDEX IF NOT EXISTS idx_teams_city ON teams(city);
  CREATE INDEX IF NOT EXISTS idx_courts_geo ON courts(latitude, longitude);
  CREATE INDEX IF NOT EXISTS idx_courts_city ON courts(city);
  CREATE INDEX IF NOT EXISTS idx_court_photos_court ON court_photos(court_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_team_favorites_team ON team_court_favorites(team_id);
  CREATE INDEX IF NOT EXISTS idx_team_favorites_court ON team_court_favorites(court_id);
  CREATE INDEX IF NOT EXISTS idx_forum_subjects_category ON forum_subjects(category, last_activity_at DESC);
  CREATE INDEX IF NOT EXISTS idx_forum_subjects_court ON forum_subjects(court_id, last_activity_at DESC);
  CREATE INDEX IF NOT EXISTS idx_forum_subjects_match ON forum_subjects(match_id);
  CREATE INDEX IF NOT EXISTS idx_forum_messages_subject ON forum_messages(subject_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_friendships_user ON friendships(user_id);
  CREATE INDEX IF NOT EXISTS idx_friendships_friend ON friendships(friend_user_id);
  CREATE INDEX IF NOT EXISTS idx_plans_user_time ON play_plans(user_id, start_at DESC);
  CREATE INDEX IF NOT EXISTS idx_plans_court_time ON play_plans(court_id, start_at DESC);
  CREATE INDEX IF NOT EXISTS idx_plans_time ON play_plans(start_at, end_at);
  CREATE INDEX IF NOT EXISTS idx_checkins_user ON checkins(user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_checkins_court ON checkins(court_id, start_at DESC);
  CREATE INDEX IF NOT EXISTS idx_checkins_active ON checkins(ended_at, start_at);
  CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_user_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user ON push_subscriptions(user_id);

  -- Generic permission requests.
  -- One row per (kind, requester_id, recipient_id, optional target_id) — same
  -- person can't open two identical pending requests. Resolution is either
  -- 'approved' or 'rejected'. After rejection, the requester must wait 3 days
  -- before sending the same request again.
  CREATE TABLE IF NOT EXISTS connection_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL CHECK(kind IN ('team_apply', 'team_invite', 'friend')),
    requester_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    recipient_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    team_id INTEGER REFERENCES teams(id) ON DELETE CASCADE,
    note TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'cancelled')),
    resolved_at INTEGER,
    last_rejected_at INTEGER,
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  -- One open request per (kind, requester, recipient, team). Once resolved,
  -- the row stays but uniqueness no longer blocks a fresh attempt after the
  -- 3-day cooldown elapses.
  CREATE UNIQUE INDEX IF NOT EXISTS idx_connection_requests_open
    ON connection_requests(kind, requester_id, recipient_id, team_id)
    WHERE status = 'pending';
  CREATE INDEX IF NOT EXISTS idx_connection_requests_recipient
    ON connection_requests(recipient_id, status, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_connection_requests_requester
    ON connection_requests(requester_id, kind, created_at DESC);
`);

// Migrations for older db
const mCols = db.prepare("PRAGMA table_info(matches)").all().map(c => c.name);
if (!mCols.includes('notes')) db.exec("ALTER TABLE matches ADD COLUMN notes TEXT");
if (!mCols.includes('finished_at')) db.exec("ALTER TABLE matches ADD COLUMN finished_at INTEGER");
// Captain confirmation flow — separating "proposed score" from "final score"
if (!mCols.includes('reporting_captain_id')) db.exec("ALTER TABLE matches ADD COLUMN reporting_captain_id INTEGER");
if (!mCols.includes('proposed_score_a')) db.exec("ALTER TABLE matches ADD COLUMN proposed_score_a INTEGER");
if (!mCols.includes('proposed_score_b')) db.exec("ALTER TABLE matches ADD COLUMN proposed_score_b INTEGER");
if (!mCols.includes('proposed_at')) db.exec("ALTER TABLE matches ADD COLUMN proposed_at INTEGER");
if (!mCols.includes('confirming_captain_id')) db.exec("ALTER TABLE matches ADD COLUMN confirming_captain_id INTEGER");
if (!mCols.includes('confirmed_at')) db.exec("ALTER TABLE matches ADD COLUMN confirmed_at INTEGER");
// Captains disagree on score → hide from history (no Elo applied)
if (!mCols.includes('disputed')) db.exec("ALTER TABLE matches ADD COLUMN disputed INTEGER NOT NULL DEFAULT 0");

const tCols = db.prepare("PRAGMA table_info(teams)").all().map(c => c.name);
if (!tCols.includes('city')) db.exec("ALTER TABLE teams ADD COLUMN city TEXT");
if (!tCols.includes('profile_markdown')) db.exec("ALTER TABLE teams ADD COLUMN profile_markdown TEXT");
if (!tCols.includes('flag_template')) db.exec("ALTER TABLE teams ADD COLUMN flag_template TEXT NOT NULL DEFAULT '01_shield_ball_monogram.svg'");
if (!tCols.includes('logo_text')) db.exec("ALTER TABLE teams ADD COLUMN logo_text TEXT");
if (!tCols.includes('color_primary')) db.exec("ALTER TABLE teams ADD COLUMN color_primary TEXT NOT NULL DEFAULT '#ff5a1f'");
if (!tCols.includes('color_secondary')) db.exec("ALTER TABLE teams ADD COLUMN color_secondary TEXT NOT NULL DEFAULT '#1f5fbf'");
if (!tCols.includes('color_tertiary')) db.exec("ALTER TABLE teams ADD COLUMN color_tertiary TEXT NOT NULL DEFAULT '#ffffff'");
if (!tCols.includes('logo_font')) db.exec("ALTER TABLE teams ADD COLUMN logo_font TEXT NOT NULL DEFAULT 'Impact'");
if (!tCols.includes('logo_text_color')) db.exec("ALTER TABLE teams ADD COLUMN logo_text_color TEXT NOT NULL DEFAULT '#ffffff'");
if (!tCols.includes('preferred_time')) {
  db.exec("ALTER TABLE teams ADD COLUMN preferred_time TEXT");
}
db.exec("UPDATE teams SET preferred_time = 'Flexible pickup' WHERE preferred_time IS NULL AND play_time IS NOT NULL");

// Migrate users table to elo-based ranking
const uCols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
if (uCols.includes('skill') && !uCols.includes('elo')) {
  const oldRows = db.prepare("SELECT id, username, password, skill, created_at FROM users").all();
  db.exec("ALTER TABLE users RENAME TO users_old");
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT UNIQUE NOT NULL,
      password TEXT NOT NULL,
      elo INTEGER NOT NULL DEFAULT 1200,
      peak_elo INTEGER NOT NULL DEFAULT 1200,
      last_elo_change INTEGER NOT NULL DEFAULT 0,
      wins INTEGER NOT NULL DEFAULT 0,
      losses INTEGER NOT NULL DEFAULT 0,
      needs_claim INTEGER NOT NULL DEFAULT 0,
      vouched INTEGER NOT NULL DEFAULT 0,
      form_locked_until INTEGER,
      created_at INTEGER DEFAULT (strftime('%s','now'))
    )
  `);
  const ins = db.prepare("INSERT INTO users (id, username, password, elo, peak_elo, last_elo_change, wins, losses, needs_claim, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)");
  for (const r of oldRows) {
    const elo = Math.round(1000 + ((r.skill - 1) / 98) * 500);
    ins.run(r.id, r.username, r.password, elo, elo, 0, 0, 0, r.created_at);
  }
  db.exec("DROP TABLE users_old");
} else if (!uCols.includes('elo')) {
  db.exec("ALTER TABLE users ADD COLUMN elo INTEGER NOT NULL DEFAULT 1200");
  db.exec("ALTER TABLE users ADD COLUMN peak_elo INTEGER NOT NULL DEFAULT 1200");
  db.exec("ALTER TABLE users ADD COLUMN last_elo_change INTEGER NOT NULL DEFAULT 0");
  db.exec("ALTER TABLE users ADD COLUMN wins INTEGER NOT NULL DEFAULT 0");
  db.exec("ALTER TABLE users ADD COLUMN losses INTEGER NOT NULL DEFAULT 0");
}
if (uCols.includes('position')) {
  try { db.exec("ALTER TABLE users DROP COLUMN position"); } catch (e) { }
}
if (!uCols.includes('peak_elo')) db.exec("ALTER TABLE users ADD COLUMN peak_elo INTEGER NOT NULL DEFAULT 1200");
if (!uCols.includes('last_elo_change')) db.exec("ALTER TABLE users ADD COLUMN last_elo_change INTEGER NOT NULL DEFAULT 0");
if (!uCols.includes('wins')) db.exec("ALTER TABLE users ADD COLUMN wins INTEGER NOT NULL DEFAULT 0");
if (!uCols.includes('losses')) db.exec("ALTER TABLE users ADD COLUMN losses INTEGER NOT NULL DEFAULT 0");
if (!uCols.includes('needs_claim')) db.exec("ALTER TABLE users ADD COLUMN needs_claim INTEGER NOT NULL DEFAULT 0");
if (!uCols.includes('vouched')) db.exec("ALTER TABLE users ADD COLUMN vouched INTEGER NOT NULL DEFAULT 0");
if (!uCols.includes('home_court_id')) db.exec("ALTER TABLE users ADD COLUMN home_court_id INTEGER REFERENCES courts(id) ON DELETE SET NULL");

const fCols = db.prepare("PRAGMA table_info(friendships)").all().map(c => c.name);
if (!fCols.includes('i_send_notifications_to_friend')) {
  db.exec("ALTER TABLE friendships ADD COLUMN i_send_notifications_to_friend INTEGER NOT NULL DEFAULT 1");
}

// Drop legacy match_messages table — the forum replaces it.
db.exec("DROP TABLE IF EXISTS match_messages");

// Teams now have a home_court_id (FK to courts.id).
if (!tCols.includes('home_court_id')) {
  db.exec("ALTER TABLE teams ADD COLUMN home_court_id INTEGER REFERENCES courts(id) ON DELETE SET NULL");
}

// Keep old prototype tag rows readable under the current canonical list.
// Duplicate canonical rows are dropped before update to satisfy the unique
// (rater_id, rated_id, tag) constraint.
const tagMigrations = [
  ['Plays rough', 'Plays too physically'],
  ['Trash talks', 'Language can be unfriendly'],
  ['Calls every foul', 'Disputes calls often'],
  ['Takes it too seriously', 'Game can become too intense'],
  ['Ambitious', 'Competitive']
];
const findTagRows = db.prepare('SELECT id, rater_id, rated_id FROM player_tags WHERE tag = ?');
const hasCanonicalTag = db.prepare('SELECT 1 FROM player_tags WHERE rater_id = ? AND rated_id = ? AND tag = ?');
const deleteTag = db.prepare('DELETE FROM player_tags WHERE id = ?');
const updateTag = db.prepare('UPDATE player_tags SET tag = ? WHERE id = ?');
db.transaction(() => {
  for (const [oldTag, newTag] of tagMigrations) {
    for (const row of findTagRows.all(oldTag)) {
      if (hasCanonicalTag.get(row.rater_id, row.rated_id, newTag)) {
        deleteTag.run(row.id);
      } else {
        updateTag.run(newTag, row.id);
      }
    }
  }
})();

// Multi-team membership is supported. If a one-team uniqueness index was
// created by an earlier prototype build, drop it so joins work again.
db.exec('DROP INDEX IF EXISTS idx_team_members_one_team_per_user');

module.exports = db;
