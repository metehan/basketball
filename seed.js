// Seed 100 users, 35 teams, 60 matches, availability, and some pre-existing
// community ratings so the seed has a few vouched players to play with.
//
// Run with: node seed.js
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const db = require('./db');

function hash(pw) { return crypto.createHash('sha256').update(pw + 'Ball For All_salt').digest('hex'); }
function rnd(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function rndi(a, b) { return Math.floor(Math.random() * (b - a + 1)) + a; }

// 8 self-claim tiers, no regional slang, plain English. See plan.md.
// The first 3 are fake — kept here for the picker UI, never assigned.
const FORMS = [
  { id: 1, name: 'Bad', lowElo: null, highElo: null, defaultElo: 825 },
  { id: 2, name: 'Off', lowElo: null, highElo: null, defaultElo: 825 },
  { id: 3, name: 'Average', lowElo: null, highElo: null, defaultElo: 825 },
  { id: 4, name: 'Steady', lowElo: 800, highElo: 899, defaultElo: 850 },
  { id: 5, name: 'Solid', lowElo: 900, highElo: 999, defaultElo: 950 },
  { id: 6, name: 'Reliable', lowElo: 1000, highElo: 1099, defaultElo: 1050 },
  { id: 7, name: 'Strong', lowElo: 1100, highElo: 1199, defaultElo: 1150 },
  { id: 8, name: 'Sharp', lowElo: 1200, highElo: 1349, defaultElo: 1275 },
  { id: 9, name: 'Prime', lowElo: 1350, highElo: 1549, defaultElo: 1450 },
  { id: 10, name: 'Peak', lowElo: 1550, highElo: null, defaultElo: 1600 }
];

// Mixed European and US/UK names — default usernames tend to look American.
// Keep the seed honest to the audience: Europe first, Turkey + Poland, then
// outwards. Names are deliberately plain and varied, no handles, no numbers.
const FIRST = [
  // Turkish
  'Mert', 'Cem', 'Burak', 'Kerem', 'Onur', 'Eren', 'Berk', 'Emre', 'Tolga', 'Selim',
  'Asli', 'Eda', 'Gizem', 'Defne', 'Elif', 'Zeynep', 'Esra', 'Pinar',
  // Polish
  'Jakub', 'Kuba', 'Maciek', 'Bartek', 'Kacper', 'Filip', 'Piotr', 'Tomek',
  'Kasia', 'Ania', 'Ola', 'Marta', 'Zuzia', 'Klaudia', 'Natalia', 'Magda',
  // Generic European
  'Lukas', 'Felix', 'Stefan', 'Andrei', 'Dimitri', 'Yannick', 'Mateo', 'Erik',
  'Ines', 'Sara', 'Lena', 'Maja', 'Chiara', 'Elena', 'Vera', 'Mila',
  // Plain English
  'Sam', 'Tom', 'Will', 'Jay', 'Ben', 'Dan', 'Leo', 'Max', 'Ned', 'Ash',
  'Kai', 'Reo', 'Ari', 'Eli', 'Io', 'Jin', 'Yui'
];
const LAST = [
  // Turkish
  'Demir', 'Yilmaz', 'Kaya', 'Ozturk', 'Aydin', 'Arslan', 'Dogan', 'Celik',
  'Sahin', 'Erdogan', 'Polat', 'Aksoy', 'Korkmaz', 'Yildiz',
  // Polish
  'Kowalski', 'Nowak', 'Wisniewski', 'Wojcik', 'Kowalczyk', 'Kaminski', 'Lewandowski',
  'Zielinski', 'Szymanski', 'Wozniak', 'Dabrowski', 'Kozlowski',
  // Generic
  'Müller', 'Novak', 'Petrov', 'Hansen', 'Andersen', 'Romano', 'Costa', 'Silva',
  'Schmidt', 'Rossi', 'Dubois', 'Andersson', 'Nilsson', 'Ivanov', 'Kowalczyk',
  // Plain
  'Park', 'Lee', 'Chen', 'Kim', 'Tan', 'Reyes', 'Vega', 'Cruz', 'Sol', 'Luna',
  'Moss', 'Hart', 'Shaw', 'Knox', 'Ford', 'Wells', 'Day', 'Fox', 'Bell', 'Wade'
];
const COURTS_BY_CITY = {
  'Istanbul': ['Kadıköy basketball court', 'Maçka Parkı', 'Beyoğlu sahil', 'Üsküdar coastal court', 'Beşiktaş park'],
  'Ankara': ['Kızılay Meydanı court', 'Gençlik Parkı', 'Bahçelievler court', 'Çankaya park'],
  'Izmir': ['Kordon court', 'Alsancak park', 'Bornova sahil'],
  'Warsaw': ['Pole Mokotowskie court', 'Park Praski court', 'Wilanów court', 'Vistula riverside'],
  'Kraków': ['Park Jordana court', 'Wieliczka park', 'Krakus Mound court', 'Wisła riverside'],
  'Berlin': ['Mauerpark court', 'Volkspark Friedrichshain', 'Tempelhof field', 'Görlitzer Park'],
  'London': ['Hyde Park court', 'Regent\'s Park', 'Hackney Downs']
};
const CITIES = Object.keys(COURTS_BY_CITY);

// Approximate city centers used to seed court coordinates with light jitter.
const CITY_CENTERS = {
  'Istanbul': { lat: 41.0082, lng: 28.9784 },
  'Ankara': { lat: 39.9334, lng: 32.8597 },
  'Izmir': { lat: 38.4192, lng: 27.1287 },
  'Warsaw': { lat: 52.2297, lng: 21.0122 },
  'Kraków': { lat: 50.0647, lng: 19.9450 },
  'Berlin': { lat: 52.5200, lng: 13.4050 },
  'London': { lat: 51.5074, lng: -0.1278 }
};

const TEAM_ADJ = [
  'Saturday', 'Weekend', 'Casual', 'Local', 'Park', 'Court', 'Asphalt', 'Sunrise',
  'Sunset', 'Midnight', 'Riverside', 'Eastside', 'Westside', 'North', 'Iron', 'Bronze',
  'Amber', 'Velvet', 'Shadow', 'Thunder', 'Storm', 'Heat', 'Neon', 'Static', 'Rapid',
  'Lucky', 'Wild', 'Slick', 'Smooth', 'Sharp', 'Quick', 'Bold', 'Brave', 'Honest',
  'Fair', 'Steady', 'Solid', 'Patient'
];
const TEAM_NOUN = [
  'Crew', 'Pack', 'Group', 'Five', 'Six', 'Three', 'Trio', 'Two', 'Squad',
  'Run', 'Game', 'Set', 'Side', 'Crew', 'League', 'Club', 'Team', 'Circle'
];
const TEAM_ADJ_BAD = ['Savage', 'Hard', 'Rough', 'Tough']; // avoid — too aggressive
const TEAM_NOUN_BAD = ['Killers', 'Destroyers', 'Reapers', 'Slayers', 'Crushers', 'Warriors'];
const TEAM_FLAG_FILES = fs
  .readdirSync(path.join(__dirname, 'assets/team_flags'))
  .filter(file => /^\d{2}_[a-z0-9_]+\.svg$/.test(file))
  .sort();
const TEAM_LOGO_FONTS = ['Impact', 'Arial Black', 'Arial', 'Verdana', 'Georgia', 'Trebuchet MS', 'Courier New'];
const TEAM_PALETTES = [
  ['#f97316', '#172554', '#f8fafc', '#ffffff'],
  ['#14b8a6', '#111827', '#facc15', '#ffffff'],
  ['#dc2626', '#f8fafc', '#111827', '#111827'],
  ['#2563eb', '#f97316', '#ecfeff', '#ffffff'],
  ['#16a34a', '#052e16', '#fef08a', '#ffffff'],
  ['#7c3aed', '#facc15', '#111827', '#ffffff'],
  ['#0f766e', '#f43f5e', '#f8fafc', '#ffffff'],
  ['#eab308', '#1f2937', '#ffffff', '#111827'],
  ['#0891b2', '#831843', '#fdf2f8', '#ffffff'],
  ['#ea580c', '#064e3b', '#fffbeb', '#ffffff'],
  ['#4f46e5', '#22c55e', '#f8fafc', '#ffffff'],
  ['#be123c', '#0f172a', '#fde68a', '#ffffff'],
  ['#0284c7', '#fef3c7', '#111827', '#111827'],
  ['#65a30d', '#1e1b4b', '#f7fee7', '#ffffff'],
  ['#c2410c', '#0c4a6e', '#fff7ed', '#ffffff'],
  ['#9333ea', '#f97316', '#f5f3ff', '#ffffff'],
  ['#047857', '#fbbf24', '#0f172a', '#ffffff'],
  ['#1d4ed8', '#ef4444', '#eff6ff', '#ffffff'],
  ['#db2777', '#111827', '#a7f3d0', '#ffffff'],
  ['#ca8a04', '#27272a', '#fefce8', '#111827'],
  ['#0ea5e9', '#7f1d1d', '#e0f2fe', '#ffffff'],
  ['#15803d', '#f97316', '#052e16', '#ffffff'],
  ['#e11d48', '#f8fafc', '#1e293b', '#111827'],
  ['#4338ca', '#facc15', '#f8fafc', '#ffffff'],
  ['#0d9488', '#7c2d12', '#ccfbf1', '#ffffff'],
  ['#b91c1c', '#111827', '#fed7aa', '#ffffff'],
  ['#0369a1', '#84cc16', '#f0f9ff', '#ffffff'],
  ['#a21caf', '#14b8a6', '#faf5ff', '#ffffff'],
  ['#f59e0b', '#1e3a8a', '#fef3c7', '#111827'],
  ['#059669', '#7f1d1d', '#ecfdf5', '#ffffff'],
  ['#1f2937', '#f97316', '#f8fafc', '#ffffff'],
  ['#0f766e', '#fef08a', '#0f172a', '#111827'],
  ['#be185d', '#60a5fa', '#fdf2f8', '#ffffff'],
  ['#7c2d12', '#22c55e', '#fff7ed', '#ffffff'],
  ['#312e81', '#fb7185', '#eef2ff', '#ffffff']
];

function teamLogoText(name) {
  const initials = name
    .split(/\s+/)
    .map(part => part[0])
    .join('')
    .replace(/[^a-zA-Z0-9]/g, '')
    .slice(0, 5)
    .toUpperCase();
  return initials || 'BFA';
}

function teamIdentity(index, name, city, court, notes) {
  const palette = TEAM_PALETTES[index % TEAM_PALETTES.length];
  return {
    flag_template: TEAM_FLAG_FILES[index % TEAM_FLAG_FILES.length],
    logo_text: teamLogoText(name),
    color_primary: palette[0],
    color_secondary: palette[1],
    color_tertiary: palette[2],
    logo_text_color: palette[3],
    logo_font: TEAM_LOGO_FONTS[index % TEAM_LOGO_FONTS.length],
    profile_markdown: `# ${name}\n- Home city: ${city}\n- Usual court: ${court}\n- Run style: ${notes}`
  };
}

function pickUsername(i) {
  const f = FIRST[i % FIRST.length];
  const l = LAST[Math.floor(i / FIRST.length) % LAST.length];
  return (f + l).toLowerCase();
}

// Wipe and reseed
console.log('Wiping existing data...');
db.exec('DELETE FROM checkins; DELETE FROM play_plans; DELETE FROM notifications; DELETE FROM push_subscriptions; DELETE FROM friendships; DELETE FROM forum_messages; DELETE FROM forum_subjects; DELETE FROM team_court_favorites; DELETE FROM court_photos; DELETE FROM courts; DELETE FROM player_ratings; DELETE FROM player_tags; DELETE FROM matches; DELETE FROM team_members; DELETE FROM teams; DELETE FROM availability; DELETE FROM board_posts; DELETE FROM messages; DELETE FROM match_claims; DELETE FROM users;');
db.exec("DELETE FROM sqlite_sequence WHERE name IN ('users','teams','team_members','matches','availability','board_posts','messages','match_claims','player_tags','player_ratings','courts','court_photos','team_court_favorites','forum_subjects','forum_messages','friendships','play_plans','checkins','notifications','push_subscriptions');");

const insertUser = db.prepare('INSERT INTO users (username, password, elo, peak_elo, vouched, needs_claim) VALUES (?,?,?,?,?,0)');
const insertCourt = db.prepare('INSERT INTO courts (official_name, street_label, address, city, country, latitude, longitude, full_court_count, half_court_count, notes, added_by_user_id) VALUES (?,?,?,?,?,?,?,?,?,?,?)');
const insertTeam = db.prepare(`
  INSERT INTO teams (
    name, captain_id, power, looking, court, city, preferred_time, notes, home_court_id,
    profile_markdown, flag_template, logo_text, color_primary, color_secondary,
    color_tertiary, logo_font, logo_text_color
  ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
`);
const insertMember = db.prepare('INSERT INTO team_members (team_id, user_id, role) VALUES (?,?,?)');
const insertTeamFav = db.prepare('INSERT OR IGNORE INTO team_court_favorites (team_id, court_id, position) VALUES (?,?,?)');
const insertAvail = db.prepare('INSERT INTO availability (user_id, kind, day_of_week, start_hour, end_hour, start_ts, end_ts, note) VALUES (?,?,?,?,?,?,?,?)');
const insertMatch = db.prepare('INSERT INTO matches (team_a, team_b, status, score_a, score_b, court, play_time, notes, finished_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)');
const insertTag = db.prepare('INSERT INTO player_tags (rater_id, rated_id, tag, match_id) VALUES (?,?,?,?)');
const insertRating = db.prepare('INSERT INTO player_ratings (rater_id, rated_id, form_id, match_id) VALUES (?,?,?,?)');
const insertForumSubject = db.prepare('INSERT INTO forum_subjects (title, category, author_user_id, match_id, court_id, latitude, longitude, city, language, body, created_at, last_activity_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
const insertForumMessage = db.prepare('INSERT INTO forum_messages (subject_id, author_user_id, body, parent_message_id, created_at) VALUES (?,?,?,?,?)');
const insertFriendship = db.prepare('INSERT OR IGNORE INTO friendships (user_id, friend_user_id, i_keep_friend_in_my_list, i_accept_notifications_from_friend) VALUES (?,?,1,1)');
const insertPlan = db.prepare('INSERT INTO play_plans (user_id, court_id, start_at, end_at, visibility, note, created_at) VALUES (?,?,?,?,?,?,?)');
const insertCheckin = db.prepare('INSERT INTO checkins (user_id, court_id, start_at, duration_minutes, visibility, created_at) VALUES (?,?,?,?,?,?)');
const insertPost = db.prepare('INSERT INTO board_posts (user_id, kind, body, created_at) VALUES (?,?,?,?)');

console.log('Seeding 100 users across 7 cities...');
const userIds = [];
const cityForUser = [];
const tx = db.transaction(() => {
  for (let i = 0; i < 100; i++) {
    const u = pickUsername(i);
    const city = CITIES[i % CITIES.length];
    cityForUser.push(city);
    // Spread elo across a realistic distribution around 1200 (std ~150)
    const elo = Math.max(800, Math.min(1700, Math.round(1200 + (Math.random() + Math.random() + Math.random() - 1.5) * 250)));
    const vouched = Math.random() < 0.6 ? 1 : 0; // 60% of seeded users are pre-vouched
    const info = insertUser.run(u, hash('pw'), elo, elo, vouched);
    userIds.push(info.lastInsertRowid);
  }
});
tx();
console.log('  -> 100 users (60% pre-vouched), password = "pw"');

console.log('Seeding availability for each user...');
const DAYS = [0, 1, 2, 3, 4, 5, 6];
const HOURS = [
  [6, 8], [7, 9], [8, 10], [10, 12], [11, 13],
  [12, 14], [14, 16], [15, 17], [16, 18], [17, 19],
  [18, 20], [19, 21], [20, 22]
];
const availTx = db.transaction(() => {
  for (const uid of userIds) {
    const n = rndi(2, 5);
    const used = new Set();
    for (let i = 0; i < n; i++) {
      const day = rnd(DAYS);
      const hrs = rnd(HOURS);
      const key = day + ':' + hrs[0];
      if (used.has(key)) continue;
      used.add(key);
      insertAvail.run(uid, 'weekly', day, hrs[0], hrs[1], null, null, null);
    }
    const m = rndi(0, 2);
    for (let i = 0; i < m; i++) {
      const daysAhead = rndi(1, 14);
      const startHour = rndi(8, 20);
      const start = Math.floor(Date.now() / 1000) + daysAhead * 86400 - (new Date().getHours() * 3600) + startHour * 3600;
      const end = start + 7200;
      insertAvail.run(uid, 'oneoff', null, null, null, start, end, null);
    }
  }
});
availTx();
console.log('  -> availability added');

console.log('Seeding 35 teams...');
const teamIds = [];
const teamTx = db.transaction(() => {
  const eligibleCaptains = [...userIds];
  for (let i = 0; i < 35; i++) {
    const captain = eligibleCaptains.splice(rndi(0, eligibleCaptains.length - 1), 1)[0];
    if (captain === undefined) break;
    const captainInfo = db.prepare('SELECT elo FROM users WHERE id = ?').get(captain);
    const captainCity = cityForUser[userIds.indexOf(captain)];
    const teamAdj = rnd(TEAM_ADJ);
    const teamNoun = rnd(TEAM_NOUN);
    const teamName = `${teamAdj} ${teamNoun}`;
    const court = rnd(COURTS_BY_CITY[captainCity]);
    const looking = Math.random() < 0.7 ? 1 : 0;
    const preferredTime = rnd([
      'Weeknights after 19:00',
      'Saturday mornings',
      'Sunday afternoon runs',
      'Lunch break games',
      'After work, flexible',
      'Late evenings',
      'Weekend pickup'
    ]);
    // Plain notes — no 'trash talk' or 'serious only'
    const notes = rnd(['Open to any level', 'Casual run', 'Drop in if free', 'First to 16', 'Friendly game',
      'Half court sets', 'Bring water', 'Anyone welcome', 'Pickup only', 'Shootaround first']);
    const identity = teamIdentity(i, teamName, captainCity, court, notes);
    const info = insertTeam.run(
      teamName, captain, captainInfo.elo, looking, court, captainCity, preferredTime, notes, null,
      identity.profile_markdown,
      identity.flag_template,
      identity.logo_text,
      identity.color_primary,
      identity.color_secondary,
      identity.color_tertiary,
      identity.logo_font,
      identity.logo_text_color
    );
    teamIds.push(info.lastInsertRowid);
    insertMember.run(info.lastInsertRowid, captain, 'captain');
  }
});
teamTx();
console.log('  -> 35 teams created across', CITIES.length, 'cities');

console.log('Filling team rosters...');
const memberTx = db.transaction(() => {
  const usedPairs = new Set();
  function targetSize() {
    const r = Math.random();
    if (r < 0.25) return 1;
    if (r < 0.50) return 2;
    if (r < 0.70) return 3;
    if (r < 0.85) return 4;
    if (r < 0.95) return 5;
    return rndi(6, 8);
  }
  for (const tid of teamIds) {
    const target = targetSize();
    const teamMembers = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(tid).map(r => r.user_id);
    while (teamMembers.length < target) {
      let attempts = 0;
      let added = false;
      while (attempts++ < 80) {
        const cand = userIds[rndi(0, 99)];
        if (!teamMembers.includes(cand) && !usedPairs.has(cand)) {
          try {
            insertMember.run(tid, cand, 'player');
            teamMembers.push(cand);
            usedPairs.add(cand);
            added = true;
            break;
          } catch (_) { }
        }
      }
      if (!added) break;
    }
    const p = db.prepare(`
      SELECT AVG(us.elo) AS p FROM team_members tm JOIN users us ON us.id = tm.user_id WHERE tm.team_id = ?
    `).get(tid).p;
    db.prepare('UPDATE teams SET power = ? WHERE id = ?').run(Math.round(p), tid);
  }
});
memberTx();
console.log('  -> rosters filled');

console.log('Seeding 60 matches...');
const matchTx = db.transaction(() => {
  let matchCount = 0;
  const now = Math.floor(Date.now() / 1000);
  const matchIds = [];
  for (let i = 0; i < 60; i++) {
    const a = teamIds[rndi(0, teamIds.length - 1)];
    let b = teamIds[rndi(0, teamIds.length - 1)];
    if (a === b) continue;
    const roll = Math.random();
    let status, scoreA, scoreB, finishedAt = null, playTime, createdAt;
    const ta = db.prepare('SELECT court, city FROM teams WHERE id = ?').get(a);
    const tb = db.prepare('SELECT court, city FROM teams WHERE id = ?').get(b);
    const court = ta.city === tb.city ? rnd([ta.court, tb.court]) : (ta.court);
    if (roll < 0.55) {
      status = 'finished';
      scoreA = rndi(11, 22);
      scoreB = rndi(8, scoreA);
      if (Math.random() < 0.05) scoreB = scoreA + 1;
      finishedAt = now - rndi(60, 86400 * 14);
      playTime = finishedAt - rndi(1800, 7200);
      createdAt = playTime - rndi(86400, 86400 * 5);
    } else if (roll < 0.8) {
      status = 'proposed';
      playTime = now + rndi(3600, 86400 * 7);
      createdAt = now - rndi(3600, 86400 * 3);
    } else {
      status = 'cancelled';
      playTime = now + rndi(3600, 86400 * 3);
      createdAt = now - rndi(3600, 86400 * 2);
    }
    const matchNotes = Math.random() < 0.3 ? rnd(['Casual', 'Friendly', 'Drop in welcome', 'First to 21']) : null;
    try {
      const info = insertMatch.run(a, b, status, scoreA ?? null, scoreB ?? null, court, playTime, matchNotes, finishedAt, createdAt);
      matchIds.push(info.lastInsertRowid);
      matchCount++;
    } catch (_) { }
  }
  return { matchCount, matchIds };
});
const { matchCount, matchIds } = matchTx();
console.log(`  -> ${matchCount} matches created`);

// Add some tags on finished matches so profiles have signal out of the box
console.log('Seeding player tags from past matches...');
const tagPool = ['Friendly', 'Plays for fun', 'Fair', 'Good sport', 'Casual', 'Patient with beginners', 'Encouraging', 'Steady', 'Quiet', 'Talkative'];
const avoidPool = ['Plays too physically', 'Game can become too intense', 'Language can be unfriendly', 'Disputes calls often', 'Competitive', 'Intense', 'Physical'];
const tagTx = db.transaction(() => {
  for (const mid of matchIds) {
    if (db.prepare('SELECT status FROM matches WHERE id = ?').get(mid).status !== 'finished') continue;
    const m = db.prepare('SELECT team_a, team_b FROM matches WHERE id = ?').get(mid);
    const playersA = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_a).map(r => r.user_id);
    const playersB = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_b).map(r => r.user_id);
    const all = [...playersA, ...playersB];
    for (const rater of all) {
      for (const rated of all) {
        if (rater === rated) continue;
        if (Math.random() < 0.55) {
          const tag = Math.random() < 0.7 ? rnd(tagPool) : rnd(avoidPool);
          try { insertTag.run(rater, rated, tag, mid); } catch { }
        }
      }
    }
  }
});
tagTx();
console.log('  -> player tags added');

// Pre-rate some new users so the rating flow has work to do
console.log('Seeding community ratings for un-vouched users...');
const unvouched = db.prepare('SELECT id, elo FROM users WHERE vouched = 0').all();
const vouchedRaters = db.prepare('SELECT id FROM users WHERE vouched = 1').all().map(r => r.id);
const rateTx = db.transaction(() => {
  for (const target of unvouched.slice(0, 20)) {
    if (vouchedRaters.length === 0) break;
    const raterCount = rndi(1, 2);
    for (let i = 0; i < raterCount; i++) {
      const rater = vouchedRaters[rndi(0, vouchedRaters.length - 1)];
      if (rater === target.id) continue;
      const formId = FORMS.findIndex(f => f.lowElo != null && target.elo >= f.lowElo && (f.highElo == null || target.elo <= f.highElo)) + 1;
      if (formId < 4) continue;
      try { insertRating.run(rater, target.id, formId, null); } catch { }
    }
  }
});
rateTx();
console.log('  -> community ratings seeded');

// Seed a few match group chat messages and board posts so the UI feels lived-in
console.log('Seeding board posts and a few match chats...');
const postTx = db.transaction(() => {
  const now = Math.floor(Date.now() / 1000);
  const postSamples = [
    { kind: 'openrun', body: "Kadıköy court from 18:00, any level welcome. We just want a friendly run." },
    { kind: 'openrun', body: "Anyone in Warsaw want a 5pm game Sunday? Public court, will be there from 16:30." },
    { kind: 'looking', body: "Need one more for Saturday 3v3 in Maçka. Two of us are Steady, anyone at our level — just turn up." },
    { kind: 'looking', body: "Two players, looking for a third. Kraków, Saturday afternoon. Steady-form, friendly." },
    { kind: 'recap', body: "Great game today at the riverside court. 21-15. We were Solid+ vs Strong and it was close." },
    { kind: 'recap', body: "Played at Mauerpark with two new faces. Lost 19-21 but a lot of fun. See you next week." },
    { kind: 'general', body: "Anyone know if the Pole Mokotowskie lights are on past 22:00 in winter? Trying to plan around it." },
    { kind: 'general', body: "Heads up: Kadıköy court resurfaced last week, much better grip." }
  ];
  for (const p of postSamples) {
    const author = userIds[rndi(0, userIds.length - 1)];
    insertPost.run(author, p.kind, p.body, now - rndi(60, 86400 * 4));
  }
  for (const mid of matchIds.slice(0, 8)) {
    if (db.prepare('SELECT status FROM matches WHERE id = ?').get(mid).status !== 'finished') continue;
    const m = db.prepare('SELECT team_a, team_b, court FROM matches WHERE id = ?').get(mid);
    const playersA = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_a).map(r => r.user_id);
    const playersB = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_b).map(r => r.user_id);
    const all = [...playersA, ...playersB];
    const courtForThis = db.prepare(`SELECT id, latitude, longitude, city FROM courts WHERE city = ? LIMIT 1`).get(m.court || '');
    const title = `${db.prepare('SELECT name FROM teams WHERE id=?').get(m.team_a).name} vs ${db.prepare('SELECT name FROM teams WHERE id=?').get(m.team_b).name}`;
    const subjectInfo = insertForumSubject.run(title, 'match_chat', all[0], mid, courtForThis ? courtForThis.id : null, courtForThis ? courtForThis.latitude : null, courtForThis ? courtForThis.longitude : null, courtForThis ? courtForThis.city : (m.court || null), 'en', null, now - rndi(60, 86400 * 3), now - rndi(60, 3600));
    const phrases = [
      "Good game yesterday — see you next week.",
      "Anyone free for a rematch?",
      "Bringing subs this time, should be a fun one.",
      "Court was empty, we ended up playing 4v4 — let's stick to 3v3 next time.",
      "GG everyone. Same time next week?"
    ];
    for (let i = 0; i < 3; i++) {
      const sender = all[rndi(0, all.length - 1)];
      insertForumMessage.run(subjectInfo.lastInsertRowid, sender, phrases[i % phrases.length], null, now - rndi(60, 86400 * 3));
    }
  }
});
postTx();
console.log('  -> posts and forum threads added');

// ===== COURTS =====
console.log('Seeding courts per city...');
const courtIdsByCity = {};
const courtTx = db.transaction(() => {
  for (const city of CITIES) {
    const courts = COURTS_BY_CITY[city];
    for (const label of courts) {
      // Pseudo-coords around each city's known center, slightly jittered.
      const center = CITY_CENTERS[city];
      const lat = center.lat + (Math.random() - 0.5) * 0.04;
      const lng = center.lng + (Math.random() - 0.5) * 0.04;
      const info = insertCourt.run(null, label, label, city, null, lat, lng, 1 + rndi(0, 2), rndi(0, 1), null, userIds[rndi(0, userIds.length - 1)]);
      courtIdsByCity[city] = courtIdsByCity[city] || [];
      courtIdsByCity[city].push(info.lastInsertRowid);
    }
  }
});
courtTx();
const allCourtIds = Object.values(courtIdsByCity).flat();
console.log(`  -> ${allCourtIds.length} courts`);

// ===== ASSIGN HOME COURTS + FAVOURITES =====
console.log('Assigning team home courts and favourites...');
const teams = db.prepare('SELECT id, city FROM teams').all();
const favTx = db.transaction(() => {
  for (const t of teams) {
    const pool = courtIdsByCity[t.city] || [];
    if (pool.length > 0) {
      const home = pool[rndi(0, pool.length - 1)];
      db.prepare('UPDATE teams SET home_court_id = ? WHERE id = ?').run(home, t.id);
      const otherPool = pool.filter(c => c !== home);
      for (let i = 0; i < Math.min(3, otherPool.length); i++) {
        insertTeamFav.run(t.id, otherPool[i], i + 1);
      }
    }
  }
});
favTx();

// ===== FRIENDSHIPS =====
console.log('Seeding friendships within cities...');
const friendTx = db.transaction(() => {
  // Each user gets 1-3 friends in the same city.
  for (let i = 0; i < userIds.length; i++) {
    const me = userIds[i];
    const myCity = cityForUser[i];
    const sameCity = userIds.filter((_, j) => j !== i && cityForUser[j] === myCity);
    const n = Math.min(sameCity.length, rndi(1, 4));
    for (let k = 0; k < n; k++) {
      const f = sameCity[rndi(0, sameCity.length - 1)];
      insertFriendship.run(me, f);
      insertFriendship.run(f, me);
    }
  }
});
friendTx();

// ===== PLANS + CHECK-INS =====
console.log('Seeding plans and check-ins...');
const now = Math.floor(Date.now() / 1000);
const planTx = db.transaction(() => {
  for (let i = 0; i < 30; i++) {
    const userId = userIds[rndi(0, userIds.length - 1)];
    const city = cityForUser[userIds.indexOf(userId)];
    const pool = courtIdsByCity[city] || [];
    if (pool.length === 0) continue;
    const courtId = pool[rndi(0, pool.length - 1)];
    const startAt = now + rndi(60, 86400 * 3);
    const endAt = startAt + rndi(1800, 7200);
    const visibility = Math.random() < 0.7 ? 'friends' : 'public';
    const notes = rnd(['3v3 casual', 'We have a team, need 3 more', 'Friendly game', 'Mixed levels welcome', '']);
    insertPlan.run(userId, courtId, startAt, endAt, visibility, notes, now - rndi(0, 3600));
  }
  for (let i = 0; i < 10; i++) {
    const userId = userIds[rndi(0, userIds.length - 1)];
    const city = cityForUser[userIds.indexOf(userId)];
    const pool = courtIdsByCity[city] || [];
    if (pool.length === 0) continue;
    const courtId = pool[rndi(0, pool.length - 1)];
    const startAt = now - rndi(60, 1800);
    insertCheckin.run(userId, courtId, startAt, rndi(30, 180), Math.random() < 0.5 ? 'public' : 'friends', startAt);
  }
});
planTx();

// ===== COURT_DISCUSSION FORUM SUBJECTS =====
console.log('Seeding court discussion threads...');
const discTx = db.transaction(() => {
  for (let i = 0; i < 20; i++) {
    const userId = userIds[rndi(0, userIds.length - 1)];
    const city = cityForUser[userIds.indexOf(userId)];
    const pool = courtIdsByCity[city] || [];
    if (pool.length === 0) continue;
    const courtId = pool[rndi(0, pool.length - 1)];
    const court = db.prepare('SELECT latitude, longitude, city FROM courts WHERE id = ?').get(courtId);
    const title = rnd([
      'Best time to play on weekdays?',
      'Lights still working here?',
      'Bringing cones this Saturday',
      'Anyone got a spare ball?',
      'Ring height is uneven — anyone else notice?',
      'Going to be crowded this weekend?',
      'Subs wanted — fill the third slot'
    ]);
    const body = rnd([
      'Looking for regulars, what time works for everyone?',
      'Passing through tomorrow morning, hit me up.',
      'Court is in great shape. See you there.',
      'Curious if anyone plays 5v5 here or strictly 3v3.',
      'Will be there from 18:00, casual 3v3.'
    ]);
    const subjInfo = insertForumSubject.run(title, 'court_discussion', userId, null, courtId, court.latitude, court.longitude, court.city, rnd(['en', 'tr', 'pl']), body, now - rndi(0, 86400 * 5), now - rndi(0, 86400));
    for (let k = 0; k < rndi(0, 4); k++) {
      const replier = userIds[rndi(0, userIds.length - 1)];
      insertForumMessage.run(subjInfo.lastInsertRowid, replier, rnd([
        'Same here.',
        'I usually go at 19:00.',
        'Will be there.',
        'Count me in.',
        'Let me check my week and get back.'
      ]), null, now - rndi(0, 86400));
    }
  }
});
discTx();

console.log('\n=== Seed complete ===');
console.log('Login with any seeded user, password "pw"');
console.log(`Example usernames: ${pickUsername(0)}, ${pickUsername(1)}, ${pickUsername(50)}`);
console.log(`Cities: ${CITIES.join(', ')}`);
console.log(`Courts registered: ${allCourtIds.length}`);
