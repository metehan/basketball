const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('./db');

const PORT = 8080;
const SESSIONS = new Map();

function hash(pw) {
  return crypto.createHash('sha256').update(pw + 'bbmatch_salt').digest('hex');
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
  return db.prepare('SELECT id, username, elo, peak_elo, last_elo_change, wins, losses, needs_claim FROM users WHERE id = ?').get(userId);
}

// Elo helpers
function expectedScore(rA, rB) {
  return 1 / (1 + Math.pow(10, (rB - rA) / 400));
}

// 8-tier self-claim ladder. Keep in sync with client ELO_TIERS.
const TIERS = [
  { tier: 1, name: "New to the Court",   elo: 800  },
  { tier: 2, name: "Sunday Regular",     elo: 950  },
  { tier: 3, name: "Open Gym Rat",       elo: 1050 },
  { tier: 4, name: "Squad Anchor",       elo: 1150 },
  { tier: 5, name: "Court General",      elo: 1250 },
  { tier: 6, name: "Club Level",         elo: 1350 },
  { tier: 7, name: "Pro Path",           elo: 1500 },
  { tier: 8, name: "World Class",        elo: 1700 }
];

function applyEloToMatch(matchId) {
  // Get both teams + members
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

  // Margin-of-victory multiplier (capped). Default k = 32.
  const diff = Math.abs((m.score_a || 0) - (m.score_b || 0));
  const movMultiplier = Math.min(1 + Math.log(1 + diff) / 4, 1.5);
  const K = 32 * movMultiplier;

  const eA = expectedScore(rA, rB);
  const eB = expectedScore(rB, rA);
  // actual: A wins 1.0, B wins 0.0
  const sA = (m.score_a > m.score_b) ? 1 : 0;
  const sB = 1 - sA;

  const updatePlayer = db.prepare(`UPDATE users SET elo = elo + ?, peak_elo = MAX(peak_elo, elo + ?), last_elo_change = ?, wins = wins + ?, losses = losses + ? WHERE id = ?`);

  const apply = (uid, delta) => {
    const isWin = delta > 0;
    updatePlayer.run(Math.round(delta), Math.round(delta), Math.round(delta), isWin ? 1 : 0, isWin ? 0 : 1, uid);
  };

  // distribute delta across each team member equally (their share of team elo gain)
  for (const uid of teamMembersA) apply(uid, K * (sA - eA));
  for (const uid of teamMembersB) apply(uid, K * (sB - eB));

  // Refresh team power = avg of member elos
  const updTeamPower = db.prepare(`
    UPDATE teams SET power = (
      SELECT ROUND(AVG(u.elo)) FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE tm.team_id = ?
    ) WHERE id = ?
  `);
  updTeamPower.run(m.team_a, m.team_a);
  updTeamPower.run(m.team_b, m.team_b);
}

function refreshTeamPower(teamId) {
  db.prepare(`
    UPDATE teams SET power = (
      SELECT ROUND(AVG(u.elo)) FROM team_members tm JOIN users u ON u.id = tm.user_id WHERE tm.team_id = ?
    ) WHERE id = ?
  `).run(teamId, teamId);
}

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

async function api(req, res, url) {
  const method = req.method;

  if (method === 'OPTIONS') { send(res, 200, {}); return true; }

  if (url.pathname === '/api/register' && method === 'POST') {
    const { username, password } = await readBody(req);
    if (!username || !password) return send(res, 400, { error: 'username and password required' });
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);
    if (existing) return send(res, 400, { error: 'username taken' });
    const info = db.prepare('INSERT INTO users (username, password, needs_claim) VALUES (?,?,1)')
      .run(username, hash(password));
    const t = token();
    SESSIONS.set(t, info.lastInsertRowid);
    const fresh = db.prepare('SELECT id, username, elo, peak_elo, last_elo_change, wins, losses, needs_claim FROM users WHERE id = ?').get(info.lastInsertRowid);
    return send(res, 200, { token: t, user: fresh });
  }

  if (url.pathname === '/api/login' && method === 'POST') {
    const { username, password } = await readBody(req);
    const u = db.prepare('SELECT * FROM users WHERE username = ? AND password = ?').get(username, hash(password));
    if (!u) return send(res, 401, { error: 'invalid credentials' });
    const t = token();
    SESSIONS.set(t, u.id);
    const fresh = db.prepare('SELECT id, username, elo, peak_elo, last_elo_change, wins, losses, needs_claim FROM users WHERE id = ?').get(u.id);
    return send(res, 200, { token: t, user: fresh });
  }

  if (url.pathname === '/api/me' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'not logged in' });
    return send(res, 200, { user: u });
  }

  if (url.pathname === '/api/me' && method === 'PATCH') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'not logged in' });
    // Elo is match-derived. Nothing user-editable.
    return send(res, 400, { error: 'profile is read-only — elo updates after every match' });
  }

  if (url.pathname === '/api/claim-elo' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const tier = TIERS.find(t => t.tier === parseInt(body.tier));
    if (!tier) return send(res, 400, { error: 'invalid tier' });
    // Apply: sets elo + peak_elo, clears needs_claim, also resets last_elo_change.
    db.prepare(`UPDATE users SET elo = ?, peak_elo = MAX(peak_elo, ?), last_elo_change = 0, needs_claim = 0 WHERE id = ?`)
      .run(tier.elo, tier.elo, u.id);
    // Refresh captain's team power if any
    const myTeam = db.prepare(`
      SELECT t.id FROM teams t JOIN team_members tm ON tm.team_id = t.id
      WHERE tm.user_id = ? AND t.captain_id = ? LIMIT 1
    `).get(u.id, u.id);
    if (myTeam) refreshTeamPower(myTeam.id);
    const fresh = db.prepare('SELECT id, username, elo, peak_elo, last_elo_change, wins, losses, needs_claim FROM users WHERE id = ?').get(u.id);
    return send(res, 200, { user: fresh, tier });
  }

  if (url.pathname === '/api/teams' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const { name, court, play_time, notes } = await readBody(req);
    if (!name) return send(res, 400, { error: 'team name required' });
    const info = db.prepare(`INSERT INTO teams (name, captain_id, power, court, play_time, notes) VALUES (?,?,?,?,?,?)`)
      .run(name, u.id, u.elo, court || null, play_time || null, notes || null);
    db.prepare('INSERT INTO team_members (team_id, user_id, role) VALUES (?,?,?)').run(info.lastInsertRowid, u.id, 'captain');
    return send(res, 200, { id: info.lastInsertRowid });
  }

  if (url.pathname === '/api/teams' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const power = parseInt(url.searchParams.get('power') || u.elo);
    const range = parseInt(url.searchParams.get('range') || '15');
    const min = power - range, max = power + range;

    const teams = db.prepare(`
      SELECT t.id, t.name, t.power, t.looking, t.court, t.play_time, t.notes, t.captain_id,
             (SELECT COUNT(*) FROM team_members WHERE team_id = t.id) AS member_count,
             u.username AS captain_name, u.elo AS captain_elo
      FROM teams t
      JOIN users u ON u.id = t.captain_id
      WHERE t.looking = 1 AND t.power BETWEEN ? AND ? AND t.id NOT IN
        (SELECT team_id FROM team_members WHERE user_id = ?)
      ORDER BY ABS(t.power - ?) ASC
    `).all(min, max, u.id, power);

    // Score each team by power closeness + availability overlap with current user
    const myAvail = db.prepare('SELECT * FROM availability WHERE user_id = ?').all(u.id);
    const myWeekly = new Set(myAvail.filter(s => s.kind === 'weekly').map(s => s.day_of_week + ':' + s.start_hour));
    const myOneoffs = myAvail.filter(s => s.kind === 'oneoff').map(s => ({ start: s.start_ts, end: s.end_ts }));

    const scored = teams.map(t => {
      // collect opponent member availability
      const oppUserIds = db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(t.id).map(r => r.user_id);
      const oppAvail = oppUserIds.length
        ? db.prepare(`SELECT * FROM availability WHERE user_id IN (${oppUserIds.map(() => '?').join(',')})`).all(...oppUserIds)
        : [];
      const oppWeekly = new Set(oppAvail.filter(s => s.kind === 'weekly').map(s => s.day_of_week + ':' + s.start_hour));
      const oppOneoffs = oppAvail.filter(s => s.kind === 'oneoff').map(s => ({ start: s.start_ts, end: s.end_ts }));

      // weekly overlap
      let weeklyOverlap = 0;
      for (const k of myWeekly) if (oppWeekly.has(k)) weeklyOverlap++;

      // oneoff overlap (any time range overlap counts once)
      let oneoffOverlap = 0;
      for (const a of myOneoffs) {
        for (const b of oppOneoffs) {
          if (a.start < b.end && b.start < a.end) { oneoffOverlap++; break; }
        }
      }

      const overlapCount = weeklyOverlap + oneoffOverlap;
      const powerGap = Math.abs(t.power - power);
      // Lower powerGap is better; higher overlap is better.
      // Normalize: powerGap contributes up to 40 (range default 15-40), overlap up to 30+.
      const score = (40 - Math.min(powerGap, 40)) + (overlapCount * 10);
      return { ...t, overlap_count: overlapCount, match_score: score };
    });

    scored.sort((a, b) => b.match_score - a.match_score);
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
    if (body.play_time !== undefined) { updates.push('play_time = ?'); values.push(body.play_time || null); }
    if (body.notes !== undefined) { updates.push('notes = ?'); values.push(body.notes || null); }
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
      SELECT tm.role, us.id, us.username, us.elo
      FROM team_members tm JOIN users us ON us.id = tm.user_id
      WHERE tm.team_id = ?`).all(id);
    const userIds = members.map(m => m.id);
    const slots = userIds.length ? db.prepare(`
      SELECT * FROM availability WHERE user_id IN (${userIds.map(() => '?').join(',')})
      ORDER BY kind, day_of_week, start_hour
    `).all(...userIds) : [];
    return send(res, 200, { team, members, slots });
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
    const team = db.prepare('SELECT * FROM teams WHERE id = ?').get(id);
    if (!team) return send(res, 404, { error: 'team not found' });
    try {
      db.prepare('INSERT INTO team_members (team_id, user_id) VALUES (?,?)').run(id, u.id);
      refreshTeamPower(id);
      return send(res, 200, { ok: true });
    } catch (e) {
      return send(res, 400, { error: 'already on team' });
    }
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
      refreshTeamPower(id);
    }
    return send(res, 200, { ok: true });
  }

  if (url.pathname === '/api/my-team' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const team = db.prepare(`
      SELECT t.* FROM teams t JOIN team_members tm ON tm.team_id = t.id WHERE tm.user_id = ? LIMIT 1
    `).get(u.id);
    if (!team) return send(res, 200, { team: null });
    const members = db.prepare(`
      SELECT tm.role, us.id, us.username, us.elo
      FROM team_members tm JOIN users us ON us.id = tm.user_id WHERE tm.team_id = ?`).all(team.id);
    return send(res, 200, { team, members });
  }

  if (url.pathname === '/api/challenge' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const { opponent_team_id, court, play_time } = await readBody(req);
    const myTeam = db.prepare(`
      SELECT t.* FROM teams t JOIN team_members tm ON tm.user_id = t.captain_id WHERE tm.user_id = ? AND t.captain_id = ?
    `).get(u.id, u.id);
    if (!myTeam) return send(res, 400, { error: 'you must be a team captain' });
    const opp = db.prepare('SELECT * FROM teams WHERE id = ?').get(opponent_team_id);
    if (!opp) return send(res, 404, { error: 'opponent not found' });
    const info = db.prepare(`
      INSERT INTO matches (team_a, team_b, court, play_time) VALUES (?,?,?,?)
    `).run(myTeam.id, opp.id, court || myTeam.court || opp.court, play_time || myTeam.play_time || opp.play_time);
    return send(res, 200, { match_id: info.lastInsertRowid });
  }

  if (url.pathname === '/api/matches' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const matches = db.prepare(`
      SELECT m.*, ta.name AS team_a_name, tb.name AS team_b_name
      FROM matches m
      JOIN teams ta ON ta.id = m.team_a
      JOIN teams tb ON tb.id = m.team_b
      WHERE m.team_a IN (SELECT team_id FROM team_members WHERE user_id = ?)
         OR m.team_b IN (SELECT team_id FROM team_members WHERE user_id = ?)
      ORDER BY m.created_at DESC
    `).all(u.id, u.id);
    return send(res, 200, { matches });
  }

  if (url.pathname.match(/^\/api\/matches\/\d+\/score$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const { score_a, score_b } = await readBody(req);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    const isCaptain = db.prepare(`
      SELECT 1 FROM teams WHERE id IN (?,?) AND captain_id = ? LIMIT 1
    `).get(m.team_a, m.team_b, u.id);
    if (!isCaptain) return send(res, 403, { error: 'captain only' });
    const sa = parseInt(score_a), sb = parseInt(score_b);
    if (isNaN(sa) || isNaN(sb) || sa < 0 || sb < 0 || sa === sb) {
      return send(res, 400, { error: 'scores must be non-negative and not tied' });
    }
    db.prepare('UPDATE matches SET score_a = ?, score_b = ?, status = ?, finished_at = strftime(\'%s\', \'now\') WHERE id = ?')
      .run(sa, sb, 'finished', id);
    applyEloToMatch(id);
    return send(res, 200, { ok: true });
  }

  if (url.pathname.match(/^\/api\/matches\/\d+\/cancel$/) && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    const isCaptain = db.prepare(`
      SELECT 1 FROM teams WHERE id IN (?,?) AND captain_id = ? LIMIT 1
    `).get(m.team_a, m.team_b, u.id);
    if (!isCaptain) return send(res, 403, { error: 'captain only' });
    db.prepare('UPDATE matches SET status = ? WHERE id = ?').run('cancelled', id);
    return send(res, 200, { ok: true });
  }

  // ===== AVAILABILITY =====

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

  // ===== FEED (match log / history) =====

  if (url.pathname === '/api/feed' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '50'), 200);
    const filter = url.searchParams.get('status') || 'all';

    // All matches involving any team I'm on, plus all public finished matches
    let sql = `
      SELECT m.*, ta.name AS team_a_name, tb.name AS team_b_name,
             ta.captain_id AS team_a_captain, tb.captain_id AS team_b_captain,
             (m.team_a IN (SELECT team_id FROM team_members WHERE user_id = ?)) AS my_team_a,
             (m.team_b IN (SELECT team_id FROM team_members WHERE user_id = ?)) AS my_team_b
      FROM matches m
      JOIN teams ta ON ta.id = m.team_a
      JOIN teams tb ON tb.id = m.team_b
    `;
    const params = [u.id, u.id];
    if (filter !== 'all') {
      sql += ` WHERE m.status = ?`;
      params.push(filter);
    }
    sql += ` ORDER BY COALESCE(m.finished_at, m.play_time, m.created_at) DESC LIMIT ?`;
    params.push(limit);
    const matches = db.prepare(sql).all(...params);

    // Compute win/loss for finished matches that involve the user
    const myTeamIds = db.prepare('SELECT team_id FROM team_members WHERE user_id = ?').all(u.id).map(r => r.team_id);
    const decorated = matches.map(m => {
      let outcome = null;
      if (m.status === 'finished') {
        const iAmA = m.my_team_a;
        const iAmB = m.my_team_b;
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

    return send(res, 200, { matches: decorated });
  }

  // ===== BOARD (public posts) =====

  if (url.pathname === '/api/board' && method === 'GET') {
    const limit = Math.min(parseInt(url.searchParams.get('limit') || '50'), 200);
    const posts = db.prepare(`
      SELECT b.*, u.username, u.elo
      FROM board_posts b JOIN users u ON u.id = b.user_id
      ORDER BY b.created_at DESC LIMIT ?
    `).all(limit);
    return send(res, 200, { posts });
  }

  if (url.pathname === '/api/board' && method === 'POST') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const body = await readBody(req);
    const { kind, body: text } = body;
    if (!['looking','general','recap','trash'].includes(kind))
      return send(res, 400, { error: 'invalid kind' });
    if (!text || !text.trim()) return send(res, 400, { error: 'empty post' });
    if (text.length > 500) return send(res, 400, { error: 'max 500 chars' });
    const info = db.prepare('INSERT INTO board_posts (user_id, kind, body) VALUES (?,?,?)')
      .run(u.id, kind, text.trim());
    const post = db.prepare(`SELECT b.*, u.username, u.elo FROM board_posts b JOIN users u ON u.id = b.user_id WHERE b.id = ?`).get(info.lastInsertRowid);
    return send(res, 200, { post });
  }

  if (url.pathname.match(/^\/api\/board\/\d+$/) && method === 'DELETE') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    db.prepare('DELETE FROM board_posts WHERE id = ? AND user_id = ?').run(id, u.id);
    return send(res, 200, { ok: true });
  }

  // ===== MESSAGES (DMs) =====

  if (url.pathname === '/api/messages' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const withUser = parseInt(url.searchParams.get('with'));
    if (!withUser) {
      // Build inbox from a list of distinct other user ids, then aggregate per-thread.
      const others = db.prepare(`
        SELECT DISTINCT CASE WHEN sender_id = ? THEN recipient_id ELSE sender_id END AS other_id
        FROM messages WHERE sender_id = ? OR recipient_id = ?
      `).all(u.id, u.id, u.id);
      const threads = others.map(o => {
        const other = db.prepare('SELECT id, username, elo FROM users WHERE id = ?').get(o.other_id);
        const last = db.prepare(`
          SELECT * FROM messages
          WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
          ORDER BY created_at DESC LIMIT 1
        `).get(u.id, o.other_id, o.other_id, u.id);
        const unread = db.prepare(`
          SELECT COUNT(*) AS c FROM messages WHERE sender_id = ? AND recipient_id = ? AND read_at IS NULL
        `).get(o.other_id, u.id).c;
        return { other_id: o.other_id, other_username: other.username, other_elo: other.elo, last_body: last && last.body, last_at: last && last.created_at, unread };
      }).sort((a, b) => (b.last_at || 0) - (a.last_at || 0));
      return send(res, 200, { threads });
    }
    // Return full thread with one user
    const rows = db.prepare(`
      SELECT m.*, s.username AS sender_username
      FROM messages m JOIN users s ON s.id = m.sender_id
      WHERE (sender_id = ? AND recipient_id = ?) OR (sender_id = ? AND recipient_id = ?)
      ORDER BY created_at ASC
    `).all(u.id, withUser, withUser, u.id);
    // Mark received messages as read
    db.prepare('UPDATE messages SET read_at = strftime(\'%s\', \'now\') WHERE recipient_id = ? AND sender_id = ? AND read_at IS NULL')
      .run(u.id, withUser);
    const other = db.prepare('SELECT id, username, elo FROM users WHERE id = ?').get(withUser);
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
    const info = db.prepare('INSERT INTO messages (sender_id, recipient_id, body) VALUES (?,?,?)')
      .run(u.id, to, text.trim());
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(info.lastInsertRowid);
    return send(res, 200, { message: msg });
  }

  if (url.pathname === '/api/users' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const q = url.searchParams.get('q') || '';
    const users = db.prepare(`
      SELECT id, username, elo FROM users
      WHERE id != ? AND username LIKE ?
      ORDER BY elo DESC LIMIT 20
    `).all(u.id, '%' + q + '%');
    return send(res, 200, { users });
  }

  // ===== MATCH SCORING (per-player, requires both-captain confirm) =====

  if (url.pathname.match(/^\/api\/matches\/\d+\/claims$/) && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const id = parseInt(url.pathname.split('/')[3]);
    const m = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
    if (!m) return send(res, 404, { error: 'not found' });
    const claims = db.prepare(`
      SELECT c.*, u.username FROM match_claims c JOIN users u ON u.id = c.user_id
      WHERE c.match_id = ? ORDER BY c.team_id, c.points DESC
    `).all(id);
    const teamA = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_a);
    const teamB = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_b);
    return send(res, 200, {
      claims,
      match: m,
      captain_a: teamA.captain_id,
      captain_b: teamB.captain_id,
      my_confirmed_a: !!(claims.find(c => c.user_id === u.id)),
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
    const entries = body.entries; // [{user_id, points}]
    if (!Array.isArray(entries)) return send(res, 400, { error: 'entries[] required' });
    // Only a captain can submit
    const teamA = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_a);
    const teamB = db.prepare('SELECT captain_id FROM teams WHERE id = ?').get(m.team_b);
    if (u.id !== teamA.captain_id && u.id !== teamB.captain_id)
      return send(res, 403, { error: 'captain only' });

    // Validate each entry: user must be on one of the teams
    const allMembers = new Set([
      ...db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_a).map(r => r.user_id),
      ...db.prepare('SELECT user_id FROM team_members WHERE team_id = ?').all(m.team_b).map(r => r.user_id)
    ]);
    for (const e of entries) {
      if (!allMembers.has(e.user_id)) return send(res, 400, { error: 'player not on a team in this match' });
      const pts = parseInt(e.points);
      if (isNaN(pts) || pts < 0 || pts > 99) return send(res, 400, { error: 'points must be 0-99' });
    }
    // Verify team totals match reported scores
    const sumA = entries.filter(e => db.prepare('SELECT 1 AS x FROM team_members WHERE team_id=? AND user_id=?').get(m.team_a, e.user_id)).reduce((s, e) => s + parseInt(e.points), 0);
    const sumB = entries.filter(e => db.prepare('SELECT 1 AS x FROM team_members WHERE team_id=? AND user_id=?').get(m.team_b, e.user_id)).reduce((s, e) => s + parseInt(e.points), 0);
    if (sumA !== m.score_a || sumB !== m.score_b) {
      return send(res, 400, { error: `claimed points don't add up: A=${sumA} (need ${m.score_a}), B=${sumB} (need ${m.score_b})` });
    }

    // Replace existing claims for this captain's side, mark appropriate confirm
    const mySide = (u.id === teamA.captain_id) ? 'a' : 'b';
    const myTeamId = (mySide === 'a') ? m.team_a : m.team_b;

    const tx = db.transaction(() => {
      // Wipe previous claims for this side (so a captain can re-submit)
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

  if (url.pathname === '/api/leaderboard/scorers' && method === 'GET') {
    // Top scorers (sum of points across confirmed claims)
    const top = db.prepare(`
      SELECT u.id, u.username, u.elo, COALESCE(SUM(c.points), 0) AS total_pts,
             COUNT(c.id) AS games
      FROM users u
      LEFT JOIN match_claims c ON c.user_id = u.id
        AND c.captain_a_confirmed = 1 AND c.captain_b_confirmed = 1
      GROUP BY u.id
      HAVING total_pts > 0
      ORDER BY total_pts DESC LIMIT 20
    `).all();
    return send(res, 200, { top });
  }

  // ===== W-L RECORD (for profile/team page) =====

  if (url.pathname === '/api/record' && method === 'GET') {
    const u = getUser(req);
    if (!u) return send(res, 401, { error: 'login required' });
    const teamId = parseInt(url.searchParams.get('team_id'));
    if (!teamId) return send(res, 400, { error: 'team_id required' });

    const finished = db.prepare(`
      SELECT * FROM matches
      WHERE (team_a = ? OR team_b = ?) AND status = 'finished'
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
      SELECT m.*, ta.name AS team_a_name, tb.name AS team_b_name
      FROM matches m
      JOIN teams ta ON ta.id = m.team_a
      JOIN teams tb ON tb.id = m.team_b
      WHERE (m.team_a = ? OR m.team_b = ?) AND m.status = 'finished'
      ORDER BY COALESCE(m.finished_at, m.play_time) DESC LIMIT 10
    `).all(teamId, teamId);
    return send(res, 200, { wins, losses, pointsFor, pointsAgainst, recent });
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
  console.log(`bbmatch running at http://localhost:${PORT}`);
});
