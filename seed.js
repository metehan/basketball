// Seed 100 users, 30+ teams, 50+ matches, availability.
// Run with: node seed.js
const crypto = require('crypto');
const db = require('./db');

function hash(pw) { return crypto.createHash('sha256').update(pw + 'bbmatch_salt').digest('hex'); }
function rnd(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function rndi(a, b) { return Math.floor(Math.random() * (b - a + 1)) + a; }
function pick(arr, n) { return [...arr].sort(() => Math.random() - 0.5).slice(0, n); }

const FIRST = ['Jay','Mike','Ty','Dre','Marv','Lou','Vee','Ron','BK','Sam','CJ','Dee','Ant','Mo','Zay','Q','Eli','Kev','Nate','Oz','Rash','Dre','P','Big','Lil','Ghost','Book','Slim','Reem','Wash','KD','Chef','Buck','Fur','Sho','Trigger','Ice','Hawk','Jet','Bone','Dice','Crisp','Brick','Steady','Jet','Page','Slick','Cruz','Marc','Soto','Ramos','Tan','Park','Chen','Kim','Naka','Yuki','Kai','Finn','Olaf','Sven','Mats','Ivan','Pet','Luca','Theo','Drew','Beck','Cole','Jude','Owen','Pete','Seth','Tom','Wes','Zeke','Yael','Nico','Hugo','Leo','Max','Ezra','Otto','Cal','Gus','Hal','Ian','Jax','Kane','Liam','Mac','Ned','Otis','Paul','Quin','Roy','Syd','Tate','Uli','Vito','Wade','Xan','York','Zev','Ace'];
const LAST = ['Banks','Stone','Cross','Reed','Cole','Park','Lee','King','Day','Fox','West','Hill','Bell','Wade','Dean','Lane','Ford','Reid','Bose','Yang','Patel','Singh','Reyes','Khan','Wells','York','Diaz','Ng','Vu','Chen','Kim','Tan','Wong','Ito','Roy','Shah','Rao','Devi','Cruz','Luna','Sol','Moss','Hart','Shaw','Knox','Vega','Loki','Blaze','Storm','Frost','Heat','Dune','Crest','Vale','Peak','Glen','Ford','Moss','Sage','Rune','Wren','Ash','Bay','Brook','Clay','Dell','Elm','Fern','Glen','Heath','Iris','Jade','Kale','Lark','Mint','Nova'];
const COURTS = ['Rucker Park','Dumbo','West 4th','The Cage','Goose Pond','OSS','Holcombe Rucker','Tompkins','Baruch Houses','Wagner','East 4th','West Side Highway','Burning Bridge','Concrete Jungle','The Pit'];
const NOTES = ['Pickup only','Run it back','Shootaround first','Trash talk welcome','Serious only','Friendly run','Quick game','Bring energy','Looking for a real match','Half-court sets','Run and gun','After work vibes','Weekend warriors','First to 16','First to 21','Game to 11','Bring subs','No fouling out','Coached up','Film the game'];
const TEAM_ADJ = ['Concrete','Blacktop','Asphalt','Sunset','Midnight','Riverside','Eastside','Westside','Northstar','Iron','Bronze','Crimson','Royal','Amber','Velvet','Shadow','Thunder','Storm','Heat','Ice','Lava','Neon','Static','Sonic','Rapid','Steady','Lucky','Wild','Savage','Slick','Smooth','Rough','Hard','Soft','Sharp','Quick','Slow','Bold','Brave'];
const TEAM_NOUN = ['Kings','Crew','Squad','Reign','Pack','Gang','Mob','Posse','Herd','Clique','Cartel','Brotherhood','Collective','Empire','Dynasty','League','Club','Union','Alliance','Syndicate','Bastards','Renegades','Outlaws','Warriors','Hustlers','Ballers','Hoopers','Movers','Shakers','Breakers','Makers','Takers','Chasers','Finishers','Runners','Shooters','Defenders','Rebounders'];

function pickUsername(i) {
  const f = FIRST[i % FIRST.length];
  const l = LAST[(i * 7 + 3) % LAST.length];
  return (f + l + (i > 80 ? i : '')).toLowerCase();
}

// Wipe and reseed
console.log('Wiping existing data...');
db.exec('DELETE FROM matches; DELETE FROM team_members; DELETE FROM teams; DELETE FROM availability; DELETE FROM users;');
db.exec("DELETE FROM sqlite_sequence WHERE name IN ('users','teams','team_members','matches','availability');");

const insertUser = db.prepare('INSERT INTO users (username, password, elo, peak_elo, needs_claim) VALUES (?,?,?,?,0)');
const insertTeam = db.prepare('INSERT INTO teams (name, captain_id, power, looking, court, play_time, notes) VALUES (?,?,?,?,?,?,?)');
const insertMember = db.prepare('INSERT INTO team_members (team_id, user_id, role) VALUES (?,?,?)');
const insertAvail = db.prepare('INSERT INTO availability (user_id, kind, day_of_week, start_hour, end_hour, start_ts, end_ts, note) VALUES (?,?,?,?,?,?,?,?)');
const insertMatch = db.prepare('INSERT INTO matches (team_a, team_b, status, score_a, score_b, court, play_time, notes, finished_at, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)');

console.log('Seeding 100 users...');
const userIds = [];
const tx = db.transaction(() => {
  for (let i = 0; i < 100; i++) {
    const u = pickUsername(i);
    // Spread elo across a realistic distribution around 1200 (std ~150)
    // 1000-1400 = casual, 1200-1500 = solid, 1500+ = hooper
    const elo = Math.max(900, Math.min(1700, Math.round(1200 + (Math.random() + Math.random() + Math.random() - 1.5) * 250)));
    const info = insertUser.run(u, hash('pw'), elo, elo);
    userIds.push(info.lastInsertRowid);
  }
});
tx();
console.log('  -> 100 users created (starting elo around 1200), password = "pw"');

console.log('Seeding availability for each user...');
const DAYS = [0,1,2,3,4,5,6]; // Sun..Sat
const HOURS = [
  [6,8],[7,9],[8,10],[10,12],[11,13],
  [12,14],[14,16],[15,17],[16,18],[17,19],
  [18,20],[19,21],[20,22]
];
const availTx = db.transaction(() => {
  for (const uid of userIds) {
    // 2-5 weekly slots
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
    // 0-2 one-offs (next 14 days)
    const m = rndi(0, 2);
    for (let i = 0; i < m; i++) {
      const daysAhead = rndi(1, 14);
      const startHour = rndi(8, 20);
      const start = Math.floor(Date.now() / 1000) + daysAhead * 86400 - (new Date().getHours() * 3600) + startHour * 3600;
      const end = start + 7200; // 2 hours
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
    const teamName = rnd(TEAM_ADJ) + ' ' + rnd(TEAM_NOUN);
    const court = rnd(COURTS);
    const looking = Math.random() < 0.7 ? 1 : 0;
    const playAhead = rndi(0, 7) * 86400 + rndi(8, 21) * 3600;
    const playTime = Math.floor(Date.now() / 1000) + playAhead;
    const info = insertTeam.run(teamName, captain, captainInfo.elo, looking, court, playTime, rnd(NOTES));
    teamIds.push(info.lastInsertRowid);
    insertMember.run(info.lastInsertRowid, captain, 'captain');
  }
});
teamTx();
console.log('  -> 35 teams created');

// Fill teams with varied roster sizes (1-8 players)
console.log('Filling team rosters...');
const memberTx = db.transaction(() => {
  const usedPairs = new Set();
  // roll a target final size per team:
  // 25% solo core, 25% duo, 20% trio, 15% quad, 10% quintet, 5% sextet+
  function targetSize() {
    const r = Math.random();
    if (r < 0.25) return 1; // captain only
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
          } catch (_) {}
        }
      }
      if (!added) break; // ran out of available users
    }
    // recalc power
    const p = db.prepare(`
      SELECT AVG(us.elo) AS p FROM team_members tm JOIN users us ON us.id = tm.user_id WHERE tm.team_id = ?
    `).get(tid).p;
    db.prepare('UPDATE teams SET power = ? WHERE id = ?').run(Math.round(p), tid);
  }
});
memberTx();
console.log('  -> rosters filled');

// Seed 60+ matches across status: proposed, finished, cancelled
console.log('Seeding 60 matches...');
const matchTx = db.transaction(() => {
  let matchCount = 0;
  const now = Math.floor(Date.now() / 1000);
  for (let i = 0; i < 60; i++) {
    const a = teamIds[rndi(0, teamIds.length - 1)];
    let b = teamIds[rndi(0, teamIds.length - 1)];
    if (a === b) continue;
    const roll = Math.random();
    let status, scoreA, scoreB, finishedAt = null, playTime, createdAt;
    const ta = db.prepare('SELECT court FROM teams WHERE id = ?').get(a);
    const tb = db.prepare('SELECT court FROM teams WHERE id = ?').get(b);
    const court = rnd([ta.court, tb.court]);
    if (roll < 0.55) {
      // finished match
      status = 'finished';
      scoreA = rndi(11, 22);
      scoreB = rndi(8, scoreA); // loser score <= winner
      if (Math.random() < 0.05) scoreB = scoreA + 1; // rare upset
      finishedAt = now - rndi(60, 86400 * 14);
      playTime = finishedAt - rndi(1800, 7200);
      createdAt = playTime - rndi(86400, 86400 * 5);
    } else if (roll < 0.8) {
      // proposed upcoming
      status = 'proposed';
      playTime = now + rndi(3600, 86400 * 7);
      createdAt = now - rndi(3600, 86400 * 3);
    } else {
      // cancelled
      status = 'cancelled';
      playTime = now + rndi(3600, 86400 * 3);
      createdAt = now - rndi(3600, 86400 * 2);
    }
    const matchNotes = Math.random() < 0.3 ? rnd(NOTES) : null;
    try {
      insertMatch.run(a, b, status, scoreA ?? null, scoreB ?? null, court, playTime, matchNotes, finishedAt, createdAt);
      matchCount++;
    } catch (_) {}
  }
  return matchCount;
});
const created = matchTx();
console.log(`  -> ${created} matches created`);

console.log('\n=== Seed complete ===');
console.log('Login with any seeded user, password "pw"');
console.log(`Example usernames: ${pickUsername(0)}, ${pickUsername(1)}, ${pickUsername(50)}`);
