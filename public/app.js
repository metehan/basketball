const API = {
  token: localStorage.getItem('bb_token'),
  user: JSON.parse(localStorage.getItem('bb_user') || 'null'),

  // Normalize a user object so it always has the shape we expect.
  // Older saved sessions might be missing fields like `elo`.
  _normalize(u) {
    if (!u) return null;
    return {
      id: u.id,
      username: u.username,
      elo: typeof u.elo === 'number' ? u.elo : 1200,
      peak_elo: typeof u.peak_elo === 'number' ? u.peak_elo : (u.elo || 1200),
      last_elo_change: typeof u.last_elo_change === 'number' ? u.last_elo_change : 0,
      wins: u.wins || 0,
      losses: u.losses || 0,
      needs_claim: !!u.needs_claim
    };
  },

  async req(path, opts = {}) {
    const headers = { 'Content-Type': 'application/json' };
    if (this.token) headers['Authorization'] = 'Bearer ' + this.token;
    const r = await fetch(path, {
      method: opts.method || 'GET',
      headers,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
    return data;
  },

  saveSession(token, user) {
    this.token = token;
    this.user = this._normalize(user);
    localStorage.setItem('bb_token', token);
    localStorage.setItem('bb_user', JSON.stringify(this.user));
  },

  clear() {
    this.token = null;
    this.user = null;
    localStorage.removeItem('bb_token');
    localStorage.removeItem('bb_user');
  }
};

// Normalize whatever was loaded from localStorage on startup
API.user = API._normalize(API.user);

const ICONS = {
  board: '<svg class="ico" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="1"/><path d="M7 9h10M7 13h10M7 17h6"/></svg>',
  team: '<svg class="ico" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.4"/><path d="M3 19c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M14.5 19c0-2.5 1.7-4.5 4-5"/></svg>',
  matches: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>',
  messages: '<svg class="ico" viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-12.3 6.8L3 20l1.2-5.7A8 8 0 1 1 21 12z"/></svg>',
  profile: '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="9" r="4"/><path d="M4 20c0-4 3.6-7 8-7s8 3 8 7"/></svg>'
};

const DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const DAYS_LONG = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];

// 8 self-claim tiers — global streetball ladder. Fun, no regional slang.
// Numbers chosen so one match can plausibly shift you ±1 tier.
const ELO_TIERS = [
  { tier: 1, name: 'New to the Court',   sub: 'First time touching a basketball. That\u2019s cool.',          elo: 800  },
  { tier: 2, name: 'Sunday Regular',     sub: 'Plays whenever someone\u2019s free. Brings the water.',     elo: 950  },
  { tier: 3, name: 'Open Gym Rat',       sub: 'Knows every open gym within 30 minutes.',                      elo: 1050 },
  { tier: 4, name: 'Squad Anchor',       sub: 'Everyone wants them on their pickup team.',                   elo: 1150 },
  { tier: 5, name: 'Court General',      sub: 'Calls the plays. Quiet but commands the floor.',              elo: 1250 },
  { tier: 6, name: 'Club Level',         sub: 'Plays in an organized amateur league.',                       elo: 1350 },
  { tier: 7, name: 'Pro Path',           sub: 'Has tried out for paid teams at some level.',                 elo: 1500 },
  { tier: 8, name: 'World Class',        sub: 'Plays professionally somewhere on the planet.',               elo: 1700 }
];

const HOUR_BANDS = [
  { start: 6, label: '6a' }, { start: 8, label: '8a' },
  { start: 10, label: '10a' }, { start: 12, label: '12p' },
  { start: 14, label: '2p' }, { start: 16, label: '4p' },
  { start: 18, label: '6p' }, { start: 20, label: '8p' },
  { start: 22, label: '10p' }
];

function toast(msg, kind = '') {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => {
    t.style.transition = 'opacity 0.2s, transform 0.2s';
    t.style.opacity = '0';
    t.style.transform = 'translate(-50%, 10px)';
    setTimeout(() => t.remove(), 220);
  }, 3000);
}

function escape(s) { if (s == null) return ''; return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function initial(name) { return (name || '?')[0].toUpperCase(); }

function fmtTime(unixSec) {
  if (!unixSec) return 'TBD';
  const d = new Date(unixSec * 1000);
  const now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now); tomorrow.setDate(now.getDate() + 1);
  if (sameDay) return 'Today · ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (d.toDateString() === tomorrow.toDateString()) return 'Tomorrow · ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ' · ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function fmtDate(unixSec) {
  if (!unixSec) return '';
  const d = new Date(unixSec * 1000);
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}

function fmtHour(h) {
  if (h === 0) return '12a';
  if (h < 12) return h + 'a';
  if (h === 12) return '12p';
  return (h - 12) + 'p';
}

const view = document.getElementById('view');
const headerEl = document.getElementById('app-header');
const tabsEl = document.getElementById('tabs');

let state = {
  tab: 'find',
  powerRange: 15,
  avail: { mode: 'weekly', day: new Date().getDay(), grid: new Set(), oneoffForm: {} }
};

function renderHeader() {
  if (API.user) {
    headerEl.innerHTML = `
      <div class="header-inner">
        <div class="brand"><span class="ball"></span> BBMATCH</div>
        <div class="user-pill">
          <span class="uname">${escape(API.user.username)}</span>
          <span class="pwrtag">ELO ${API.user.elo}</span>
          <button class="logout" onclick="logout()" aria-label="Sign out">×</button>
        </div>
      </div>
    `;
  } else {
    headerEl.innerHTML = `
      <div class="header-inner">
        <div class="brand"><span class="ball"></span> BBMATCH</div>
      </div>
    `;
  }
}

function renderTabs() {
  if (!API.user) { tabsEl.innerHTML = ''; return; }
  const tabs = [
    { id: 'board', label: 'Board' },
    { id: 'team', label: 'Squad' },
    { id: 'matches', label: 'Runs' },
    { id: 'messages', label: 'Msgs' },
    { id: 'profile', label: 'Me' }
  ];
  tabsEl.innerHTML = tabs.map(t => `
    <button class="bnav ${state.tab === t.id ? 'active' : ''}" onclick="setTab('${t.id}')" aria-label="${t.label}">
      ${ICONS[t.id]}
      <span>${t.label}</span>
    </button>
  `).join('');
}

window.setTab = (id) => { state.tab = id; state.avail.grid = new Set(); render(); const app = document.querySelector('.app'); if (app) app.scrollTo({ top: 0, behavior: 'smooth' }); };
window.logout = () => { API.clear(); render(); };

function render() {
  renderHeader();
  renderTabs();
  if (!API.user) return renderAuth();
  if (API.user.needs_claim) return renderClaimElo();
  if (state.tab === 'board') return renderBoard();
  if (state.tab === 'team') return renderMyTeam();
  if (state.tab === 'matches') return renderMatches();
  if (state.tab === 'messages') return renderMessages();
  if (state.tab === 'profile') return renderProfile();
}

function renderAuth() {
  let isRegister = false;
  function paint() {
    view.innerHTML = `
      <section class="hero">
        <h1>RUN THE<br/><span class="strike">COURT.</span></h1>
        <p>Find a squad. Pick up a game. Stack wins on the blacktop.</p>
      </section>
      <div class="card">
        <h3>${isRegister ? 'Join the Run' : 'Sign In'}</h3>
        <form id="authForm" autocomplete="on">
          <label>Username</label>
          <input name="username" required autocomplete="username" inputmode="text" autocapitalize="none" list="userlist" />
          <datalist id="userlist">
            <option value="jayreed"></option><option value="mikewest"></option>
            <option value="tyreed"></option><option value="drewstone"></option>
            <option value="ramosfrost"></option>
          </datalist>
          <p class="muted" style="font-size: 12px; margin-top: 4px;">Every player starts at <strong>Elo 1200</strong> — your rating shifts up or down after every match you play.</p>
          <label>Password</label>
          <input name="password" type="password" required autocomplete="${isRegister ? 'new-password' : 'current-password'}" />
          <div style="margin-top: 14px;">
            <button class="btn btn-primary btn-block" type="submit">${isRegister ? 'Create Account' : 'Sign In'}</button>
          </div>
        </form>
        <div class="center" style="margin-top: 14px;">
          <a href="#" id="authToggle">${isRegister ? 'Have an account? Sign in →' : 'New here? Create account →'}</a>
        </div>
      </div>
    `;
    document.getElementById('authToggle').onclick = (e) => {
      e.preventDefault();
      isRegister = !isRegister;
      paint();
    };
    document.getElementById('authForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const body = Object.fromEntries(fd);
      try {
        const path = isRegister ? '/api/register' : '/api/login';
        const data = await API.req(path, { method: 'POST', body });
        API.saveSession(data.token, data.user);
        toast(`Welcome, ${data.user.username}!`, 'ok');
        render();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
  paint();
}


window.viewTeam = async (id) => {
  const { team, members, slots } = await API.req(`/api/teams/${id}`);
  const slotsHtml = renderSlotsSummary(slots);
  const roster = members.map(m => `
    <div class="member-row">
      <div class="avatar">${initial(m.username)}</div>
      <div class="member-info">
        <div class="member-name">${escape(m.username)}${m.role === 'captain' ? '<span class="captain-tag">CAPTAIN</span>' : ''}</div>
        <div class="member-sub">ELO ${m.elo}</div>
      </div>
    </div>
  `).join('');
  openModal(`
    <h2>${escape(team.name)}</h2>
    <div class="row" style="margin-bottom: 14px;">
      <span class="tag court">PWR ${team.power}</span>
      <span class="tag">${members.length} on roster</span>
    </div>
    ${team.court ? `<p>📍 ${escape(team.court)}</p>` : ''}
    ${team.play_time ? `<p>🕐 ${fmtTime(team.play_time)}</p>` : ''}
    ${team.notes ? `<div class="team-notes">"${escape(team.notes)}"</div>` : ''}
    <h3>Roster</h3>
    ${roster}
    ${slotsHtml}
    <div class="team-actions" style="margin-top: 18px;">
      <button class="btn btn-primary" onclick="joinTeam(${team.id}); closeModal();">Join Squad</button>
      <button class="btn btn-dark" onclick="challengeTeam(${team.id}); closeModal();">Challenge</button>
      <button class="btn btn-ghost" onclick="closeModal()">Close</button>
    </div>
  `);
};

function renderSlotsSummary(slots) {
  if (!slots || !slots.length) return '';
  const weekly = slots.filter(s => s.kind === 'weekly');
  const oneoff = slots.filter(s => s.kind === 'oneoff');
  const weeklyByDay = {};
  for (const s of weekly) {
    if (!weeklyByDay[s.day_of_week]) weeklyByDay[s.day_of_week] = [];
    weeklyByDay[s.day_of_week].push(`${fmtHour(s.start_hour)}–${fmtHour(s.end_hour)}`);
  }
  const weeklyHtml = Object.entries(weeklyByDay).map(([d, ranges]) =>
    `<div class="slot-chip">${DAYS[d]} · ${ranges.join(', ')}</div>`
  ).join('');
  const oneoffHtml = oneoff.map(s =>
    `<div class="slot-chip oneoff">${fmtDate(s.start_ts)} · ${fmtHour(new Date(s.start_ts*1000).getHours())}–${fmtHour(new Date(s.end_ts*1000).getHours())}</div>`
  ).join('');
  if (!weeklyHtml && !oneoffHtml) return '';
  return `
    <h3>When They Play</h3>
    <div style="margin-bottom: 8px;">${weeklyHtml}</div>
    <div>${oneoffHtml}</div>
  `;
}

window.joinTeam = async (id) => {
  try {
    await API.req(`/api/teams/${id}/join`, { method: 'POST' });
    toast('Joined squad!', 'ok');
    state.tab = 'team';
    render();
  } catch (e) { toast(e.message, 'error'); }
};

window.challengeTeam = async (id) => {
  let avail = [];
  try { const data = await API.req('/api/availability'); avail = data.slots; } catch {}
  openModal(`
    <h2>Send Challenge</h2>
    <p class="muted" style="margin-bottom: 14px;">Set the court and time. Pick a slot that matches your availability.</p>
    <form id="challengeForm">
      <label>Court</label>
      <input name="court" placeholder="e.g. Rucker Park" />
      <label>Time</label>
      <input name="play_time" type="datetime-local" />
      ${avail.length ? `
        <label>Quick Pick · Your Slots</label>
        <div style="margin-bottom: 14px;">
          ${avail.slice(0, 6).map(s => {
            if (s.kind === 'weekly') {
              const next = nextWeeklyOccurrence(s.day_of_week, s.start_hour);
              return `<button type="button" class="slot-chip" onclick="document.querySelector('[name=play_time]').value='${next}'">${DAYS[s.day_of_week]} ${fmtHour(s.start_hour)}–${fmtHour(s.end_hour)}</button>`;
            }
            const dt = new Date(s.start_ts * 1000).toISOString().slice(0,16);
            return `<button type="button" class="slot-chip oneoff" onclick="document.querySelector('[name=play_time]').value='${dt}'">${fmtDate(s.start_ts)}</button>`;
          }).join('')}
        </div>
      ` : ''}
      <div style="margin-top: 16px;">
        <button class="btn btn-primary btn-block" type="submit">Send It</button>
      </div>
    </form>
  `);
  document.getElementById('challengeForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      opponent_team_id: id,
      court: fd.get('court'),
      play_time: fd.get('play_time') ? Math.floor(new Date(fd.get('play_time')).getTime() / 1000) : null
    };
    try {
      await API.req('/api/challenge', { method: 'POST', body });
      closeModal();
      toast('Challenge sent!', 'ok');
      state.tab = 'matches';
      render();
    } catch (err) { toast(err.message, 'error'); }
  };
};

function nextWeeklyOccurrence(dayOfWeek, hour) {
  const now = new Date();
  const cur = now.getDay();
  let diff = dayOfWeek - cur;
  if (diff < 0 || (diff === 0 && now.getHours() >= hour)) diff += 7;
  const target = new Date(now);
  target.setDate(now.getDate() + diff);
  target.setHours(hour, 0, 0, 0);
  const pad = n => String(n).padStart(2, '0');
  return `${target.getFullYear()}-${pad(target.getMonth()+1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
}

async function renderMyTeam() {
  try {
    const { team, members } = await API.req('/api/my-team');

    let teamBlock = '';
    if (!team) {
      teamBlock = `
        <section class="hero">
          <h1>BUILD<br/><span class="strike">YOUR SQUAD.</span></h1>
          <p>Name it. Set the court. Get found.</p>
        </section>
        <div class="card">
          <h3>Create Team</h3>
          <form id="createTeam">
            <label>Team Name</label>
            <input name="name" required placeholder="e.g. Concrete Kings" />
            <label>Home Court</label>
            <input name="court" placeholder="e.g. Rucker Park" />
            <label>Preferred Time</label>
            <input name="play_time" type="datetime-local" />
            <label>Notes</label>
            <textarea name="notes" rows="2" placeholder="Casual / ranked, run style, etc."></textarea>
            <div style="margin-top: 16px;">
              <button class="btn btn-primary btn-block" type="submit">Create Squad</button>
            </div>
          </form>
        </div>
      `;
    } else {
      const isCaptain = team.captain_id === API.user.id;
      const roster = members.map(m => `
        <div class="member-row">
          <div class="avatar">${initial(m.username)}</div>
          <div class="member-info">
            <div class="member-name">${escape(m.username)}${m.role === 'captain' ? '<span class="captain-tag">CAPTAIN</span>' : ''}</div>
            <div class="member-sub">ELO ${m.elo}</div>
          </div>
        </div>
      `).join('');
      let record = { wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 };
      try {
        const rec = await API.req(`/api/record?team_id=${team.id}`);
        record = rec;
      } catch {}
      const recordBar = (record.wins + record.losses) ? `
        <div class="record-bar">
          <div class="record-cell win"><span class="num">${record.wins}</span><span class="lbl">Wins</span></div>
          <div class="record-cell loss"><span class="num">${record.losses}</span><span class="lbl">Losses</span></div>
          <div class="record-cell"><span class="num">${record.pointsFor - record.pointsAgainst > 0 ? '+' : ''}${record.pointsFor - record.pointsAgainst}</span><span class="lbl">Diff</span></div>
        </div>
      ` : '';
      teamBlock = `
        <div class="power-stat">
          <div>
            <div class="lbl">${escape(team.name)}</div>
            <div class="num">${team.power}<sup>PWR</sup></div>
            <div class="row mt-8">
              <span class="status-pill ${team.looking ? 'looking' : ''}">${team.looking ? '● Live' : '○ Hidden'}</span>
              <span class="tag">${members.length} on roster</span>
            </div>
          </div>
          <div class="ring"><span>SQUAD<small>${team.looking ? 'LIVE' : 'OFF'}</small></span></div>
        </div>
        ${recordBar}
        <div class="card">
          <div class="row" style="margin-bottom: 12px;">
            ${team.court ? `<span class="tag court">📍 ${escape(team.court)}</span>` : ''}
            ${team.play_time ? `<span class="tag">🕐 ${fmtTime(team.play_time)}</span>` : ''}
          </div>
          ${team.notes ? `<div class="team-notes">"${escape(team.notes)}"</div>` : ''}
          ${isCaptain ? `
            <div class="team-actions two">
              <button class="btn ${team.looking ? 'btn-success' : 'btn-primary'} btn-sm" onclick="toggleLooking(${team.id})">${team.looking ? '● Live' : '○ Go Live'}</button>
              <button class="btn btn-danger btn-sm" onclick="leaveTeam(${team.id})">Disband</button>
              <button class="btn btn-ghost btn-sm" onclick="editTeam(${team.id})">Edit</button>
            </div>
          ` : `
            <button class="btn btn-danger btn-sm btn-block" onclick="leaveTeam(${team.id})">Leave Squad</button>
          `}
        </div>
        <div class="card">
          <h3>Roster · ${members.length} player${members.length === 1 ? '' : 's'}</h3>
          ${roster}
        </div>
      `;
    }

    // Always render the find section below
    view.innerHTML = teamBlock + `<div id="findSection"></div>`;
    if (!team) {
      document.getElementById('createTeam').onsubmit = async (e) => {
        e.preventDefault();
        const fd = new FormData(e.target);
        const body = {
          name: fd.get('name'),
          court: fd.get('court'),
          play_time: fd.get('play_time') ? Math.floor(new Date(fd.get('play_time')).getTime() / 1000) : null,
          notes: fd.get('notes')
        };
        try {
          await API.req('/api/teams', { method: 'POST', body });
          toast('Squad created!', 'ok');
          render();
        } catch (err) { toast(err.message, 'error'); }
      };
    }
    renderFindInline(document.getElementById('findSection'));
  } catch (e) {
    view.innerHTML = `<div class="empty"><p>Error</p><p class="sub">${escape(e.message)}</p></div>`;
  }
}

async function renderFindInline(container) {
  container.innerHTML = `
    <div class="stripe"><span>🔍 FIND OPPONENTS</span><span>Within ±${state.powerRange} Elo</span></div>
    <div class="power-stat" style="background: var(--ink); color: var(--court-2);">
      <div>
        <div class="lbl" style="color: var(--court-2);">Your Elo</div>
        <div class="num">${API.user.elo}<sup style="color: var(--court-2);">ELO</sup></div>
      </div>
      <div class="ring" style="background: var(--court-2); color: var(--ink); box-shadow: inset 0 0 0 4px var(--court), 4px 4px 0 rgba(0,0,0,0.3);"><span>OPEN<small>${API.user.elo - state.powerRange}–${API.user.elo + state.powerRange}</small></span></div>
    </div>
    <div class="card">
      <div class="range-row">
        <input type="range" min="3" max="40" value="${state.powerRange}" id="range" aria-label="Match range" />
      </div>
      <p class="muted center mt-8" style="font-size: 12px;">Ranked by power closeness + your overlapping availability.</p>
    </div>
    <div id="teamList"><div class="empty"><div class="big">🏀</div><p>Scouting the courts…</p></div></div>
  `;
  const range = document.getElementById('range');
  range.oninput = () => {
    state.powerRange = parseInt(range.value);
    container.querySelector('.range-val')?.remove();
    container.querySelector('.stripe span:last-child').textContent = `Within ±${state.powerRange} Elo`;
    container.querySelector('.ring small').textContent = `${API.user.elo - state.powerRange}–${API.user.elo + state.powerRange}`;
  };
  range.onchange = loadTeams;
  await loadTeams();

  async function loadTeams() {
    const list = container.querySelector('#teamList');
    try {
      const { teams } = await API.req(`/api/teams?power=${API.user.elo}&range=${state.powerRange}`);
      if (!teams.length) {
        list.innerHTML = `
          <div class="empty">
            <div class="big">🏀</div>
            <p>No squads in range</p>
            <p class="sub">Widen the range above.</p>
          </div>
        `;
        return;
      }
      list.innerHTML = teams.map((t, idx) => {
        const isBest = idx === 0 && t.overlap_count > 0;
        return `
        <div class="team-card ${isBest ? 'hot' : ''}">
          <div class="team-head">
            <div>
              ${isBest ? `<div class="best-match-badge">Best Match</div>` : ''}
              <div class="team-name">${escape(t.name)}</div>
              <div class="team-meta" style="margin-top: 6px;">
                <span>👤 ${escape(t.captain_name)}</span>
                <span>🏀 ${t.member_count} on roster</span>
                ${t.court ? `<span>📍 ${escape(t.court)}</span>` : ''}
              </div>
            </div>
            <div style="text-align: right;">
              <div class="power-badge">${t.power}</div>
              ${t.overlap_count > 0 ? `<div class="overlap-chip ${t.overlap_count >= 2 ? 'hot' : ''}">${t.overlap_count} SLOT${t.overlap_count > 1 ? 'S' : ''}</div>` : ''}
            </div>
          </div>
          ${t.notes ? `<div class="team-notes">"${escape(t.notes)}"</div>` : ''}
          <div class="team-actions two">
            <button class="btn btn-ghost btn-sm" onclick="viewTeam(${t.id})">View</button>
            <button class="btn btn-primary btn-sm" onclick="joinTeam(${t.id})">Join</button>
            <button class="btn btn-dark btn-sm" onclick="challengeTeam(${t.id})">Challenge</button>
            <button class="btn btn-sm" onclick="messageUser(${t.captain_id})">DM Captain</button>
          </div>
        </div>
      `;}).join('');
    } catch (e) {
      list.innerHTML = `<div class="empty"><p>Error</p><p class="sub">${escape(e.message)}</p></div>`;
    }
  }
}

window.messageUser = (id) => {
  state.tab = 'messages';
  state.openThread = id;
  render();
};
window.editTeam = async (id) => {
  try {
    const { team } = await API.req(`/api/teams/${id}`);
    const dtLocal = team.play_time ? new Date(team.play_time * 1000).toISOString().slice(0, 16) : '';
    openModal(`
      <h2>Edit Squad</h2>
      <form id="editForm">
        <label>Team Name</label>
        <input name="name" required value="${escape(team.name)}" />
        <label>Home Court</label>
        <input name="court" value="${escape(team.court || '')}" />
        <label>Preferred Time</label>
        <input name="play_time" type="datetime-local" value="${dtLocal}" />
        <label>Notes</label>
        <textarea name="notes" rows="2">${escape(team.notes || '')}</textarea>
        <div style="margin-top: 16px;">
          <button class="btn btn-primary btn-block" type="submit">Save</button>
        </div>
      </form>
    `);
    document.getElementById('editForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await API.req(`/api/teams/${id}`, {
          method: 'PATCH',
          body: {
            name: fd.get('name'),
            court: fd.get('court'),
            play_time: fd.get('play_time') ? Math.floor(new Date(fd.get('play_time')).getTime() / 1000) : null,
            notes: fd.get('notes')
          }
        });
        closeModal();
        toast('Squad updated', 'ok');
        render();
      } catch (err) { toast(err.message, 'error'); }
    };
  } catch (e) { toast(e.message, 'error'); }
};

window.toggleLooking = async (id) => {
  try {
    await API.req(`/api/teams/${id}/toggle`, { method: 'POST' });
    render();
  } catch (e) { toast(e.message, 'error'); }
};

window.leaveTeam = async (id) => {
  if (!confirm('Leave this squad? If you are captain and the last member, the team will be disbanded.')) return;
  try {
    await API.req(`/api/teams/${id}/leave`, { method: 'POST' });
    toast('Left squad', 'ok');
    render();
  } catch (e) { toast(e.message, 'error'); }
};

async function renderMatches() {
  try {
    const { matches } = await API.req('/api/matches');
    if (!matches.length) {
      view.innerHTML = `
        <section class="hero">
          <h1>NO<br/><span class="strike">RUNS YET.</span></h1>
          <p>Find a squad and send a challenge to get on the schedule.</p>
        </section>
        <div class="empty">
          <div class="big">🏀</div>
          <p>Quiet on the courts</p>
          <p class="sub">Your matches will appear here.</p>
        </div>
      `;
      return;
    }
    view.innerHTML = matches.map((m) => {
      const dt = fmtTime(m.play_time);
      const isFinished = m.status === 'finished';
      const scoreBlock = isFinished ? `
        <div class="score-block">
          <div>
            <div class="team ${m.score_a > m.score_b ? 'winner' : ''}">${escape(m.team_a_name)}</div>
            <div class="num">${m.score_a}</div>
          </div>
          <div class="dash">—</div>
          <div>
            <div class="team ${m.score_b > m.score_a ? 'winner' : ''}">${escape(m.team_b_name)}</div>
            <div class="num">${m.score_b}</div>
          </div>
        </div>
      ` : '';
      return `
        <div class="match-card ${m.status === 'proposed' ? 'hot' : ''}">
          <div class="match-head">
            <span class="status-pill ${m.status}">${m.status}</span>
            <span class="match-time">${dt}</span>
          </div>
          <div class="match-teams">
            <div class="match-team">
              <div class="name">${escape(m.team_a_name)}</div>
            </div>
            <div class="vs">VS</div>
            <div class="match-team">
              <div class="name">${escape(m.team_b_name)}</div>
            </div>
          </div>
          ${scoreBlock}
          ${m.court ? `<p class="muted center" style="font-size: 13px; margin-top: 8px;">📍 ${escape(m.court)}</p>` : ''}
          ${m.status === 'proposed' ? `
            <div class="team-actions two" style="margin-top: 12px;">
              <button class="btn btn-success btn-sm" onclick="recordScore(${m.id}, '${escape(m.team_a_name)}', '${escape(m.team_b_name)}')">Report Score</button>
              <button class="btn btn-danger btn-sm" onclick="cancelMatch(${m.id})">Cancel</button>
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
  } catch (e) {
    view.innerHTML = `<div class="empty"><p>Error</p><p class="sub">${escape(e.message)}</p></div>`;
  }
}

window.recordScore = async (id, a, b) => {
  openModal(`
    <h2>Final Score</h2>
    <p class="muted" style="font-size: 13px; margin-bottom: 12px;">First to 21, win by 1. Then the other captain has to agree.</p>
    <form id="scoreForm">
      <div class="score-input">
        <div class="col">
          <div class="lbl">${escape(a)}</div>
          <input type="number" name="score_a" min="0" max="99" value="21" required inputmode="numeric" />
        </div>
        <div class="dash">—</div>
        <div class="col">
          <div class="lbl">${escape(b)}</div>
          <input type="number" name="score_b" min="0" max="99" value="0" required inputmode="numeric" />
        </div>
      </div>
      <button class="btn btn-primary btn-block" type="submit">Submit Score</button>
    </form>
  `);
  document.getElementById('scoreForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const sa = +fd.get('score_a'), sb = +fd.get('score_b');
    if (sa === sb) return toast('No ties in street ball', 'error');
    try {
      await API.req(`/api/matches/${id}/score`, { method: 'POST', body: { score_a: sa, score_b: sb } });
      // Now show the per-player scoring step
      openPlayerScoring(id);
    } catch (err) { toast(err.message, 'error'); }
  };
};

async function openPlayerScoring(matchId) {
  let data;
  try {
    data = await API.req(`/api/matches/${matchId}/claims`);
  } catch (e) { toast(e.message, 'error'); return; }
  const { claims, match, captain_a, captain_b, my_side } = data;

  // Get rosters
  const teamA = await API.req(`/api/teams/${match.team_a}`);
  const teamB = await API.req(`/api/teams/${match.team_b}`);
  const aMembers = teamA.members;
  const bMembers = teamB.members;

  const existingByUser = {};
  for (const c of claims) existingByUser[c.user_id] = c.points;

  // Default distribution: zero for everyone
  const distA = aMembers.map(m => ({ user_id: m.id, name: m.username, points: existingByUser[m.id] || 0 }));
  const distB = bMembers.map(m => ({ user_id: m.id, name: m.username, points: existingByUser[m.id] || 0 }));

  const confirmedA = claims.length > 0 && claims.every(c => c.captain_a_confirmed);
  const confirmedB = claims.length > 0 && claims.every(c => c.captain_b_confirmed);
  const allConfirmed = confirmedA && confirmedB;

  openModal(`
    <h2>Who Scored?</h2>
    <p class="muted" style="font-size: 13px; margin-bottom: 12px;">
      Add up to <strong>${match.score_a}</strong> for ${escape(teamA.team.name)} ·
      <strong>${match.score_b}</strong> for ${escape(teamB.team.name)}.
      Both captains have to confirm.
    </p>
    <div class="confirm-banner ${allConfirmed ? 'confirmed' : ''}">
      <span>${allConfirmed ? '✓ Both captains confirmed' : 'Pending confirmation from both captains'}</span>
      ${my_side && !allConfirmed ? `<button onclick="confirmClaims(${matchId})">Confirm My Side</button>` : ''}
    </div>
    <h3 style="margin-top: 0;">${escape(teamA.team.name)} · ${match.score_a}</h3>
    <form id="claimForm">
      <div id="claimsA">
        ${distA.map((d, i) => `
          <div class="claim-row team-a">
            <div class="who">${escape(d.name)}</div>
            <input type="number" class="points-input" name="pts_a_${d.user_id}" min="0" max="99" value="${d.points}" data-team="a" />
          </div>
        `).join('')}
      </div>
      <h3>${escape(teamB.team.name)} · ${match.score_b}</h3>
      <div id="claimsB">
        ${distB.map((d, i) => `
          <div class="claim-row team-b">
            <div class="who">${escape(d.name)}</div>
            <input type="number" class="points-input" name="pts_b_${d.user_id}" min="0" max="99" value="${d.points}" data-team="b" />
          </div>
        `).join('')}
      </div>
      <div id="claimTotals" class="muted center" style="font-size: 12px; margin: 10px 0;"></div>
      <button class="btn btn-primary btn-block" type="submit" id="submitClaims">Submit My Side's Points</button>
    </form>
  `);

  // Live totals
  const updateTotals = () => {
    const inputs = document.querySelectorAll('.points-input');
    let sumA = 0, sumB = 0;
    inputs.forEach(i => {
      const v = parseInt(i.value) || 0;
      if (i.dataset.team === 'a') sumA += v; else sumB += v;
    });
    const ok = (sumA === match.score_a && sumB === match.score_b);
    const el = document.getElementById('claimTotals');
    el.innerHTML = `<span style="color: ${ok ? 'var(--good)' : 'var(--bad)'};">
      A: ${sumA}/${match.score_a} · B: ${sumB}/${match.score_b} ${ok ? '✓' : '— adjust'}
    </span>`;
    document.getElementById('submitClaims').disabled = !ok;
    document.getElementById('submitClaims').textContent = ok ? 'Submit Points' : 'Totals don\'t match';
  };
  document.querySelectorAll('.points-input').forEach(i => i.addEventListener('input', updateTotals));
  updateTotals();

  document.getElementById('claimForm').onsubmit = async (e) => {
    e.preventDefault();
    const entries = [];
    document.querySelectorAll('.points-input').forEach(i => {
      const uid = parseInt(i.name.replace(/^pts_[ab]_/, ''));
      entries.push({ user_id: uid, points: parseInt(i.value) || 0 });
    });
    try {
      await API.req(`/api/matches/${matchId}/claims`, { method: 'POST', body: { entries } });
      toast('Submitted. Waiting for the other captain to confirm.', 'ok');
      // Reload with new state
      await openPlayerScoring(matchId);
    } catch (err) { toast(err.message, 'error'); }
  };
}

window.confirmClaims = async (matchId) => {
  try {
    await API.req(`/api/matches/${matchId}/confirm`, { method: 'POST' });
    toast('Confirmed', 'ok');
    await openPlayerScoring(matchId);
  } catch (e) { toast(e.message, 'error'); }
};

window.cancelMatch = async (id) => {
  if (!confirm('Cancel this match?')) return;
  try {
    await API.req(`/api/matches/${id}/cancel`, { method: 'POST' });
    render();
  } catch (e) { toast(e.message, 'error'); }
};

// ===== SCHEDULE / AVAILABILITY SCREEN =====

async function renderSchedule() {
  let slots = [];
  try {
    const data = await API.req('/api/availability');
    slots = data.slots;
  } catch {}

  const weekly = slots.filter(s => s.kind === 'weekly');
  const oneoff = slots.filter(s => s.kind === 'oneoff');

  view.innerHTML = `
    <section class="hero">
      <h1>YOUR<br/><span class="strike">COURT TIME.</span></h1>
      <p>Mark when you're down to run. The matchmaker uses this to rank squads you'll actually be free for.</p>
    </section>

    <div class="card">
      <h3>Weekly · Pick the slots you always play</h3>
      <div class="avail-grid" id="availGrid">
        <div class="h"></div>
        ${DAYS.map(d => `<div class="d">${d}</div>`).join('')}
        ${HOUR_BANDS.map(b => `
          <div class="h">${b.label}</div>
          ${DAYS.map((_, dayIdx) => {
            const isSelected = weekly.some(s => s.day_of_week === dayIdx && s.start_hour <= b.start && s.end_hour > b.start);
            const isHot = weekly.some(s => s.day_of_week === dayIdx && s.start_hour === b.start);
            return `<div class="cell ${isSelected ? 'selected' : ''} ${isHot ? 'hot' : ''}" data-day="${dayIdx}" data-hour="${b.start}" onclick="toggleAvailCell(${dayIdx}, ${b.start})"></div>`;
          }).join('')}
        `).join('')}
      </div>
      ${weekly.length ? `<div style="margin-top: 8px;">${weekly.map(s => `
        <div class="slot-chip">
          ${DAYS[s.day_of_week]} · ${fmtHour(s.start_hour)}–${fmtHour(s.end_hour)}
          <button onclick="deleteAvail(${s.id})">×</button>
        </div>
      `).join('')}</div>` : '<p class="muted" style="font-size: 12px; margin-top: 8px;">No weekly slots yet — tap a square above to add one.</p>'}
    </div>

    <div class="card">
      <h3>One-Off · A specific date/time</h3>
      <form id="oneoffForm">
        <label>Start</label>
        <input name="start" type="datetime-local" required />
        <label>End</label>
        <input name="end" type="datetime-local" required />
        <div style="margin-top: 14px;">
          <button class="btn btn-primary btn-block" type="submit">Add One-Off Slot</button>
        </div>
      </form>
      ${oneoff.length ? `<div style="margin-top: 12px;">${oneoff.map(s => `
        <div class="slot-chip oneoff">
          ${fmtDate(s.start_ts)} · ${new Date(s.start_ts*1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
          <button onclick="deleteAvail(${s.id})">×</button>
        </div>
      `).join('')}</div>` : ''}
    </div>
  `;

  document.getElementById('oneoffForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const start = Math.floor(new Date(fd.get('start')).getTime() / 1000);
    const end = Math.floor(new Date(fd.get('end')).getTime() / 1000);
    if (end <= start) return toast('End must be after start', 'error');
    try {
      await API.req('/api/availability', { method: 'POST', body: { kind: 'oneoff', start_ts: start, end_ts: end } });
      toast('Slot added', 'ok');
      render();
    } catch (err) { toast(err.message, 'error'); }
  };
}

window.toggleAvailCell = async (day, hour) => {
  // Determine: add 2-hour slot starting at this hour, or remove if any matching exists
  try {
    const data = await API.req('/api/availability');
    const existing = data.slots.find(s => s.kind === 'weekly' && s.day_of_week === day && s.start_hour === hour);
    if (existing) {
      await API.req(`/api/availability/${existing.id}`, { method: 'DELETE' });
    } else {
      await API.req('/api/availability', { method: 'POST', body: { kind: 'weekly', day_of_week: day, start_hour: hour, end_hour: hour + 2 } });
    }
    render();
  } catch (err) { toast(err.message, 'error'); }
};

window.deleteAvail = async (id) => {
  try {
    await API.req(`/api/availability/${id}`, { method: 'DELETE' });
    render();
  } catch (err) { toast(err.message, 'error'); }
};

// ===== MATCH LOG SCREEN =====

async function renderFeed() { /* unused: see renderProfile for log inline */ }

function renderClaimElo() {
  view.innerHTML = `
    <section class="hero">
      <h1>WHERE YOU<br/><span class="strike">AT, ${escape(API.user.username.toUpperCase())}?</span></h1>
      <p>Pick the tier that feels right. Your rating will adjust after every match.</p>
    </section>
    <div class="card" style="padding: 0; overflow: hidden;">
      ${ELO_TIERS.map(t => `
        <button class="tier-row" data-tier="${t.tier}">
          <div class="tier-num">${t.tier}</div>
          <div class="tier-info">
            <div class="tier-name">${escape(t.name)}</div>
            <div class="tier-sub">${escape(t.sub)}</div>
          </div>
          <div class="tier-elo">${t.elo}</div>
        </button>
      `).join('')}
    </div>
    <p class="muted center" style="font-size: 12px; margin-top: 14px;">
      You can skip this and start at <strong>Elo 1200</strong> (Rec League) — but you'll get matched more accurately if you pick now.
    </p>
    <div class="card center">
      <button class="btn btn-ghost btn-block" onclick="skipClaim()">Skip · Use Default 1200</button>
    </div>
  `;
  view.querySelectorAll('.tier-row').forEach(btn => {
    btn.onclick = async () => {
      const tier = parseInt(btn.dataset.tier);
      try {
        const { user } = await API.req('/api/claim-elo', { method: 'POST', body: { tier } });
        API.user = API._normalize(user);
        localStorage.setItem('bb_user', JSON.stringify(API.user));
        const t = ELO_TIERS.find(x => x.tier === tier);
        toast(`You're at ${t.name} · Elo ${t.elo}`, 'ok');
        render();
      } catch (e) { toast(e.message, 'error'); }
    };
  });
}

window.skipClaim = async () => {
  try {
    const { user } = await API.req('/api/claim-elo', { method: 'POST', body: { tier: 4 } });
    API.user = API._normalize(user);
    localStorage.setItem('bb_user', JSON.stringify(API.user));
    render();
  } catch (e) { toast(e.message, 'error'); }
};

// ===== BOARD (public posts) =====

let boardFilter = 'all';

async function renderBoard() {
  const kinds = [
    { id: 'all', label: 'All' },
    { id: 'looking', label: 'Looking' },
    { id: 'recap', label: 'Recaps' },
    { id: 'trash', label: 'Trash Talk' },
    { id: 'general', label: 'General' }
  ];
  let posts = [];
  try {
    const data = await API.req('/api/board?limit=50');
    posts = data.posts;
  } catch (e) { toast(e.message, 'error'); }
  const filtered = boardFilter === 'all' ? posts : posts.filter(p => p.kind === boardFilter);

  view.innerHTML = `
    <section class="hero">
      <h1>THE<br/><span class="strike">BLACKTOP.</span></h1>
      <p>Every post is open to every player. Looking for a game, recap of a win, or just talking — this is where the community talks.</p>
    </section>
    <div class="composer">
      <textarea id="postBody" placeholder="What's on the court?" maxlength="500"></textarea>
      <div class="composer-foot">
        <div class="composer-kind-pick" id="kindPick">
          ${kinds.filter(k => k.id !== 'all').map(k => `<button data-kind="${k.id}" class="${boardFilter === k.id ? 'active' : ''}">${k.label}</button>`).join('')}
        </div>
        <button class="btn btn-primary btn-sm" onclick="submitPost()">Post</button>
      </div>
    </div>
    <div class="board-tabs">
      ${kinds.map(k => `<button class="board-tab ${boardFilter === k.id ? 'active' : ''}" onclick="setBoardFilter('${k.id}')">${k.label}</button>`).join('')}
    </div>
    <div id="postList">${
      filtered.length === 0
        ? '<div class="empty"><div class="big">📣</div><p>No posts yet</p><p class="sub">Be the first to post.</p></div>'
        : filtered.map(p => renderBoardPost(p)).join('')
    }</div>
  `;
}

function renderBoardPost(p) {
  const isMine = p.user_id === API.user.id;
  const when = fmtTime(p.created_at);
  return `
    <div class="board-post ${p.kind}">
      <div class="board-post-head">
        <div class="board-post-author">
          <div class="avatar">${initial(p.username)}</div>
          <div>
            <div class="name">${escape(p.username)}</div>
            <div class="elo">ELO ${p.elo}</div>
          </div>
        </div>
        <span class="board-post-kind">${p.kind}</span>
      </div>
      <div class="board-post-body">${escape(p.body)}</div>
      <div class="board-post-foot">
        <span>${when}</span>
        ${isMine ? `<button onclick="deletePost(${p.id})">Delete</button>` : `<button onclick="messageUser(${p.user_id})">Reply · DM</button>`}
      </div>
    </div>
  `;
}

window.setBoardFilter = (id) => { boardFilter = id; renderBoard(); };
window.submitPost = async () => {
  const body = document.getElementById('postBody').value;
  const kindBtn = document.querySelector('#kindPick button.active');
  const kind = kindBtn ? kindBtn.dataset.kind : 'general';
  if (!body.trim()) return toast('Post is empty', 'error');
  try {
    await API.req('/api/board', { method: 'POST', body: { kind, body } });
    document.getElementById('postBody').value = '';
    toast('Posted', 'ok');
    renderBoard();
  } catch (e) { toast(e.message, 'error'); }
};
window.deletePost = async (id) => {
  if (!confirm('Delete this post?')) return;
  try {
    await API.req(`/api/board/${id}`, { method: 'DELETE' });
    renderBoard();
  } catch (e) { toast(e.message, 'error'); }
};

// ===== MESSAGES (DMs) =====

let activeThread = null;

async function renderMessages() {
  // If openThread is set in state, jump straight to thread view
  const openId = state.openThread;
  if (openId) {
    state.openThread = null;
    activeThread = openId;
    return renderThread(openId);
  }
  if (activeThread) return renderThread(activeThread);

  let threads = [];
  try {
    const data = await API.req('/api/messages');
    threads = data.threads;
  } catch (e) { toast(e.message, 'error'); }

  view.innerHTML = `
    <section class="hero">
      <h1>INBOX.</h1>
      <p>Direct messages with other players. Tap any thread to reply.</p>
    </section>
    <div class="card">
      <h3>Start a New Chat</h3>
      <form id="newChat">
        <input name="username" placeholder="Find player by username…" list="userlist" autocomplete="off" />
        <datalist id="userlist"></datalist>
        <div style="margin-top: 10px;">
          <button class="btn btn-primary btn-block" type="submit">Open Chat</button>
        </div>
      </form>
    </div>
    ${threads.length === 0
      ? `<div class="empty"><div class="big">💬</div><p>No conversations</p><p class="sub">Message anyone from the Board or a team's roster.</p></div>`
      : threads.map(t => `
        <button class="thread-row" onclick="openThread(${t.other_id})">
          <div class="avatar">${initial(t.other_username)}</div>
          <div style="min-width: 0;">
            <div class="name">${escape(t.other_username)} <span class="muted" style="font-family: Inter; font-size: 11px;">· ELO ${t.other_elo}</span></div>
            <div class="preview">${escape(t.last_body || '')}</div>
          </div>
          <div class="meta">
            ${t.last_at ? new Date(t.last_at * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' }) : ''}
            ${t.unread > 0 ? `<span class="unread-dot"></span><div style="font-size: 11px; color: var(--bad);">${t.unread} new</div>` : ''}
          </div>
        </button>
      `).join('')
    }
  `;

  // Live-search datalist
  const input = document.querySelector('#newChat input[name=username]');
  const datalist = document.getElementById('userlist');
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const { users } = await API.req(`/api/users?q=${encodeURIComponent(input.value)}`);
        datalist.innerHTML = users.map(u => `<option value="${escape(u.username)}" data-id="${u.id}">ELO ${u.elo}</option>`).join('');
      } catch {}
    }, 200);
  });

  document.getElementById('newChat').onsubmit = async (e) => {
    e.preventDefault();
    const username = e.target.username.value.trim();
    if (!username) return;
    try {
      const { users } = await API.req(`/api/users?q=${encodeURIComponent(username)}`);
      const exact = users.find(u => u.username.toLowerCase() === username.toLowerCase());
      if (!exact) return toast('User not found', 'error');
      activeThread = exact.id;
      renderMessages();
    } catch (err) { toast(err.message, 'error'); }
  };
}

window.openThread = (id) => { activeThread = id; renderMessages(); };

async function renderThread(otherId) {
  let data;
  try {
    data = await API.req(`/api/messages?with=${otherId}`);
  } catch (e) { toast(e.message, 'error'); return renderMessages(); }
  const { messages, other } = data;

  view.innerHTML = `
    <button class="btn btn-ghost btn-sm" onclick="activeThread=null; renderMessages();" style="margin-bottom: 10px;">← Inbox</button>
    <section class="hero" style="margin-top: 0;">
      <h1>${escape(other.username.toUpperCase())}</h1>
      <p>ELO ${other.elo} · ${rankLabel(other.elo)}</p>
    </section>
    <div id="bubbleList" style="padding-bottom: 80px;">
      ${messages.length === 0
        ? '<div class="empty"><div class="big">💬</div><p>No messages yet</p><p class="sub">Say hi.</p></div>'
        : messages.map(m => `
          <div class="bubble-row ${m.sender_id === API.user.id ? 'mine' : ''}">
            <div class="bubble">${escape(m.body)}</div>
          </div>
          <div class="bubble-time">${fmtTime(m.created_at)}${m.read_at ? ' · read' : ''}</div>
        `).join('')
      }
    </div>
    <form id="sendForm" class="msg-composer">
      <input name="body" placeholder="Write a message…" autocomplete="off" required maxlength="1000" />
      <button class="btn btn-primary" type="submit">Send</button>
    </form>
  `;
  // Scroll to bottom
  setTimeout(() => {
    const list = document.getElementById('bubbleList');
    if (list) window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  }, 50);

  document.getElementById('sendForm').onsubmit = async (e) => {
    e.preventDefault();
    const body = e.target.body.value.trim();
    if (!body) return;
    try {
      await API.req('/api/messages', { method: 'POST', body: { to: otherId, body } });
      e.target.body.value = '';
      await renderThread(otherId);
    } catch (err) { toast(err.message, 'error'); }
  };
}

function renderProfile() {
  const u = API.user;
  const rank = rankLabel(u.elo);
  const peak = u.peak_elo || u.elo;
  view.innerHTML = `
    <section class="hero">
      <h1>${escape(u.username).toUpperCase()}</h1>
      <p>Elo ${u.elo} · ${rank}</p>
    </section>
    <div class="power-stat">
      <div>
        <div class="lbl">Your Elo</div>
        <div class="num">${u.elo}<sup>ELO</sup></div>
        <div class="row mt-8">
          ${u.last_elo_change ? `<span class="elo-delta ${u.last_elo_change > 0 ? 'up' : 'down'}">${u.last_elo_change > 0 ? '▲ +' : '▼ '}${u.last_elo_change}</span><span style="font-size: 11px; font-weight: 700;">last match</span>` : '<span class="muted" style="font-size: 11px;">No matches yet</span>'}
        </div>
        <div class="row mt-8">
          <span class="tag">W ${u.wins}</span>
          <span class="tag">L ${u.losses}</span>
          <span class="tag">Peak ${peak}</span>
        </div>
      </div>
      <div class="ring"><span>${rank}<small>${u.elo}</small></span></div>
    </div>
    <div class="card">
      <h3>How Elo Works</h3>
      <p style="font-size: 13px;">Your rating moves up or down based on the match result and the strength of the opponent. Beat a higher-rated squad → big gain. Lose to a lower-rated squad → big loss. Win to 21-10 counts more than 21-19.</p>
      <p class="muted" style="font-size: 12px; margin-top: 10px;">Starting rating: 1200 · Updates automatically after every scored match.</p>
    </div>
    <div class="card">
      <h3>Recent Runs · Match Log</h3>
      <div id="feedList"><div class="empty"><p>Loading log…</p></div></div>
    </div>
    <div class="card center">
      <button class="btn btn-ghost btn-block" onclick="logout()">Sign Out</button>
    </div>
  `;
  loadFeed();
}

function rankLabel(elo) {
  // Find the closest tier at or below current elo
  let label = ELO_TIERS[0].name.toUpperCase();
  for (const t of ELO_TIERS) {
    if (elo >= t.elo) label = t.name.toUpperCase();
  }
  return label;
}

async function loadFeed() {
  const el = document.getElementById('feedList');
  try {
    const { matches } = await API.req('/api/feed?limit=15');
    if (!matches.length) {
      el.innerHTML = '<div class="empty"><p>No matches yet</p></div>';
      return;
    }
    let wins = 0, losses = 0;
    const myMatchInvolved = matches.filter(m => m.my_team_a || m.my_team_b);
    for (const m of myMatchInvolved) {
      if (m.outcome === 'win') wins++;
      else if (m.outcome === 'loss') losses++;
    }
    const header = (wins + losses) ? `
      <div class="record-bar" style="margin-bottom: 14px;">
        <div class="record-cell win"><span class="num">${wins}</span><span class="lbl">Wins</span></div>
        <div class="record-cell loss"><span class="num">${losses}</span><span class="lbl">Losses</span></div>
        <div class="record-cell"><span class="num">${matches.filter(m=>m.status==='finished').length}</span><span class="lbl">Played</span></div>
      </div>
    ` : '';
    el.innerHTML = header + matches.map(m => {
      const mySide = m.my_team_a ? 'a' : (m.my_team_b ? 'b' : null);
      const myName = mySide === 'a' ? m.team_a_name : m.team_b_name;
      const oppName = mySide === 'a' ? m.team_b_name : m.team_a_name;
      const myScore = mySide === 'a' ? m.score_a : m.score_b;
      const oppScore = mySide === 'a' ? m.score_b : m.score_a;
      const when = m.finished_at ? fmtTime(m.finished_at) : fmtTime(m.play_time);
      let outcomeClass = m.status;
      let outcomeLabel = m.status;
      if (m.outcome === 'win') { outcomeClass = 'win'; outcomeLabel = '★ WIN'; }
      else if (m.outcome === 'loss') { outcomeClass = 'loss'; outcomeLabel = 'LOSS'; }
      else if (m.outcome === 'tie') { outcomeLabel = 'TIE'; }
      const scoreHtml = m.status === 'finished'
        ? `<div class="feed-score">${myScore}–${oppScore}</div>`
        : `<div class="feed-score" style="font-size:14px;opacity:0.6;">VS</div>`;
      return `
        <div class="feed-item ${outcomeClass}">
          <div class="feed-head">
            <span class="feed-outcome">${outcomeLabel}</span>
            <span class="feed-time">${when}</span>
          </div>
          <div class="feed-body">
            <div class="feed-team you">
              <div class="name">${mySide ? escape(myName) : '—'}</div>
            </div>
            ${scoreHtml}
            <div class="feed-team opp">
              <div class="name">${escape(oppName)}</div>
            </div>
          </div>
          ${m.court ? `<div class="feed-foot">📍 ${escape(m.court)}</div>` : ''}
        </div>
      `;
    }).join('');
  } catch (e) {
    el.innerHTML = `<div class="empty"><p>Error</p><p class="sub">${escape(e.message)}</p></div>`;
  }
}

function openModal(html) {
  closeModal();
  const back = document.createElement('div');
  back.className = 'modal-back';
  back.id = 'modalBack';
  back.innerHTML = `<div class="modal"><div class="modal-handle"></div>${html}</div>`;
  back.onclick = (e) => { if (e.target === back) closeModal(); };
  document.body.appendChild(back);
}

window.closeModal = () => {
  const m = document.getElementById('modalBack');
  if (m) m.remove();
};

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

(async function init() {
  if (API.token) {
    try {
      const { user } = await API.req('/api/me');
      API.user = user;
      localStorage.setItem('bb_user', JSON.stringify(user));
    } catch (e) { API.clear(); }
  }
  render();
})();
