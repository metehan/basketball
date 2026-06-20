const Database = require('better-sqlite3');
const db = new Database('bbmatch.db');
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
    created_at INTEGER DEFAULT (strftime('%s','now'))
  );

  CREATE TABLE IF NOT EXISTS teams (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    captain_id INTEGER NOT NULL,
    power INTEGER NOT NULL,
    looking INTEGER NOT NULL DEFAULT 1,
    court TEXT,
    play_time INTEGER,
    notes TEXT,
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

  -- Public board posts: anonymous (shows username) chatter for the whole community
  CREATE TABLE IF NOT EXISTS board_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('looking','general','recap','trash')),
    body TEXT NOT NULL,
    created_at INTEGER DEFAULT (strftime('%s','now')),
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  -- Direct messages between users. Threaded by (low, high) user pair.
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

  -- Per-player scoring claim. One row per (match, user). When both teams'
  -- captains have signed off (captain_a_confirmed + captain_b_confirmed = 1)
  -- the row becomes official and counts toward player stats.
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

  CREATE INDEX IF NOT EXISTS idx_board_created ON board_posts(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_msg_pair ON messages(sender_id, recipient_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_claims_match ON match_claims(match_id);
`);

// Migrations for older db
const mCols = db.prepare("PRAGMA table_info(matches)").all().map(c => c.name);
if (!mCols.includes('notes')) db.exec("ALTER TABLE matches ADD COLUMN notes TEXT");
if (!mCols.includes('finished_at')) db.exec("ALTER TABLE matches ADD COLUMN finished_at INTEGER");

// Migrate users table to elo-based ranking
const uCols = db.prepare("PRAGMA table_info(users)").all().map(c => c.name);
if (uCols.includes('skill') && !uCols.includes('elo')) {
  // SQLite cannot rename a column reliably across versions, so copy + recreate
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
      created_at INTEGER DEFAULT (strftime('%s','now'))
    )
  `);
  const ins = db.prepare("INSERT INTO users (id, username, password, elo, peak_elo, last_elo_change, wins, losses, needs_claim, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)");
  for (const r of oldRows) {
    // Map old skill 1-99 to elo 1000-1500 (rough linear mapping)
    const elo = Math.round(1000 + ((r.skill - 1) / 98) * 500);
    ins.run(r.id, r.username, r.password, elo, elo, 0, 0, 0, 0, r.created_at);
  }
  db.exec("DROP TABLE users_old");
} else if (!uCols.includes('elo')) {
  // Fresh install but no elo column — shouldn't happen with above CREATE, but safe.
  db.exec("ALTER TABLE users ADD COLUMN elo INTEGER NOT NULL DEFAULT 1200");
  db.exec("ALTER TABLE users ADD COLUMN peak_elo INTEGER NOT NULL DEFAULT 1200");
  db.exec("ALTER TABLE users ADD COLUMN last_elo_change INTEGER NOT NULL DEFAULT 0");
  db.exec("ALTER TABLE users ADD COLUMN wins INTEGER NOT NULL DEFAULT 0");
  db.exec("ALTER TABLE users ADD COLUMN losses INTEGER NOT NULL DEFAULT 0");
}
if (uCols.includes('position')) {
  // SQLite 3.35+ supports DROP COLUMN; if it fails we just leave it (harmless)
  try { db.exec("ALTER TABLE users DROP COLUMN position"); } catch (e) {}
}
if (!uCols.includes('peak_elo')) db.exec("ALTER TABLE users ADD COLUMN peak_elo INTEGER NOT NULL DEFAULT 1200");
if (!uCols.includes('last_elo_change')) db.exec("ALTER TABLE users ADD COLUMN last_elo_change INTEGER NOT NULL DEFAULT 0");
if (!uCols.includes('wins')) db.exec("ALTER TABLE users ADD COLUMN wins INTEGER NOT NULL DEFAULT 0");
if (!uCols.includes('losses')) db.exec("ALTER TABLE users ADD COLUMN losses INTEGER NOT NULL DEFAULT 0");
if (!uCols.includes('needs_claim')) db.exec("ALTER TABLE users ADD COLUMN needs_claim INTEGER NOT NULL DEFAULT 0");

module.exports = db;
