const API = {
  token: localStorage.getItem('bb_token'),
  user: JSON.parse(localStorage.getItem('bb_user') || 'null'),
  forms: null, // fetched from /api/forms on init
  tags: null,  // fetched from /api/tags on init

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
      needs_claim: !!u.needs_claim,
      vouched: !!u.vouched,
      home_court_id: u.home_court_id || null,
      form: u.form || null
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
  },

  async loadStatic() {
    if (!this.forms) {
      try { this.forms = (await this.req('/api/forms')).forms; } catch { this.forms = FORMS; }
    }
    if (!this.tags) {
      try { this.tags = (await this.req('/api/tags')).tags; } catch { this.tags = TAGS; }
    }
  }
};

API.user = API._normalize(API.user);

function resetTransientUiState() {
  activeThread = null;
  state.openThread = null;
  state.openForumSubject = null;
  state.menuOpen = false;
  state.tab = 'home';
}

// ===== FORMS (mirrors server FORMS table) =====
//
// See plan.md / MISSION.md for the philosophy. The three fake forms
// (Bad, Off, Average) are never assigned — they exist in the picker
// only to give beginners a visual "this is the bottom of the real
// ladder." The three top real forms (Sharp, Prime, Peak) are greyed
// out in self-claim for the same reason — without them, beginners
// would figure out the bottom is fake.
//
// Row positions in the picker:
//   1. Bad         (fake)        — greyed
//   2. Off         (fake)        — greyed
//   3. Average     (fake)        — greyed
//   4. Steady      (real)        — selectable
//   5. Solid       (real)        — selectable
//   6. Reliable    (real)        — selectable
//   7. Strong      (real)        — selectable
//   8. Sharp       (real)        — greyed
//   9. Prime       (real)        — greyed
//  10. Peak        (real)        — greyed
//
// /api/forms is the source of truth; this is the fallback used
// before the network request resolves.

const FORMS = [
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

const SELF_CLAIM_SELECTABLE_IDS = new Set([4, 5, 6, 7]);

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
  return FORMS[3];
}

function formLabel(elo) {
  const f = formForElo(elo);
  if (elo == null) return f.name;
  const high = f.highElo ?? f.lowElo + 100;
  const mid = Math.round((f.lowElo + high) / 2);
  const sign = elo >= mid ? ' +' : ' −';
  return f.name + sign;
}

function formLabelPlain(elo) { return formForElo(elo).name; }
function formSign(elo) { return elo >= Math.round(((formForElo(elo).lowElo + (formForElo(elo).highElo ?? formForElo(elo).lowElo + 100)) / 2)) ? 'plus' : 'minus'; }

// Match range remains numeric internally because the server matches on Elo.
// The UI uses plain labels so players never have to interpret rating points.
function matchRangeLabel(range) {
  if (range <= 10) return 'Focused range';
  if (range <= 25) return 'Balanced range';
  return 'Broad range';
}

// ===== TAGS =====
//
// See plan.md "Canonical tag list" + MISSION.md "How we talk about people."
// Predefined, no free-form, no insults. Three categories: positive (find
// these), style (just info), safety (gentle but unambiguous wording — at
// threshold these trigger protective filtering).

const TAGS = {
  positive: ['Plays for fun', 'Fair', 'Friendly', 'Patient with beginners', 'Good sport', 'Encouraging'],
  style: ['Competitive', 'Casual', 'Physical', 'Intense', 'Quiet', 'Talkative', 'Steady'],
  safety: ['Plays too physically', 'Language can be unfriendly', 'Disputes calls often', 'Game can become too intense']
};
const ALL_TAGS = [...TAGS.positive, ...TAGS.style, ...TAGS.safety];

// ===== ICONS / CONSTANTS =====
const ICON_BASE_PATH = '/assets/icons/';
const ICONS = {
  add: 'add_x96.png',
  addFriend: 'add-friend_x96.png',
  back: 'back_x96.png',
  basketball: 'basketball_x96.png',
  basketballAlt: 'basketball2_x96.png',
  blockStop: 'block-stop_x96.png',
  board: 'forum_x96.png',
  calendarCancelled: 'calendar-cancelled_x96.png',
  calendarConfirmed: 'calendar-confirmed_x96.png',
  camera: 'camera_x96.png',
  cancelGame: 'cancel-game_x96.png',
  captain: 'captain_x96.png',
  challenge: 'challenge_x96.png',
  checkInNow: 'check-in-now_x96.png',
  checkOut: 'check-out_x96.png',
  cityLocation: 'city-location_x96.png',
  close: 'close_x96.png',
  confirmScore: 'confirm-score_x96.png',
  courtPin: 'court-pin_x96.png',
  courts: 'courts_x96.png',
  delete: 'delete_x96.png',
  directMessage: 'direct-message_x96.png',
  edit: 'edit_x96.png',
  favoriteBookmark: 'favorite-bookmark_x96.png',
  filter: 'filter_x96.png',
  flagReport: 'flag-report_x96.png',
  formLevel: 'form-level_x96.png',
  forum: 'forum_x96.png',
  friends: 'friends_x96.png',
  fullCourt: 'full-court_x96.png',
  games: 'games_x96.png',
  halfCourt: 'half-court_x96.png',
  hiddenPrivate: 'hidden-private_x96.png',
  home: 'home_x96.png',
  iGetTheirUpdates: 'i-get-their-updates_x96.png',
  inbox: 'inbox_x96.png',
  joinTeam: 'join-team_x96.png',
  leaveTeam: 'leave-team_x96.png',
  levelDown: 'level-down_x96.png',
  levelUp: 'level-up_x96.png',
  liveVisible: 'live-visible_x96.png',
  markRead: 'mark-read_x96.png',
  menu: 'menu_x96.png',
  messages: 'messages_x96.png',
  more: 'more_x96.png',
  notificationsOff: 'notifications-off_x96.png',
  notificationsOn: 'notifications-on_x96.png',
  openChat: 'open-chat_x96.png',
  opponent: 'opponent_x96.png',
  planGame: 'plan-game_x96.png',
  positiveTag: 'positive-tag_x96.png',
  profile: 'profile_x96.png',
  remove: 'remove_x96.png',
  removeFriend: 'remove-friend_x96.png',
  reply: 'reply_x96.png',
  reportScore: 'report-score_x96.png',
  safetyWarning: 'safety-warning_x96.png',
  save: 'save_x96.png',
  schedule: 'schedule_x96.png',
  scoreboard: 'scoreboard_x96.png',
  search: 'search_x96.png',
  send: 'send_x96.png',
  settings: 'settings_x96.png',
  styleTag: 'style-tag_x96.png',
  team: 'team_x96.png',
  theyGetMyUpdates: 'they-get-my-updates_x96.png',
  threadDiscussion: 'thread-discussion_x96.png',
  trophy: 'trophy_x96.png',
  unread: 'unread_x96.png',
  uploadPhoto: 'upload-photo_x96.png',
  viewThread: 'view-thread_x96.png',
  winStreak: 'win-streak_x96.png'
};

function icon(name, label = '') {
  const fileName = ICONS[name] || ICONS.board;
  const altText = label ? `alt="${escape(label)}"` : 'alt="" aria-hidden="true"';
  return `<img class="ico" src="${ICON_BASE_PATH}${fileName}" ${altText} loading="lazy" decoding="async" />`;
}

function iconText(name, text) {
  return `${icon(name)}<span>${text}</span>`;
}

function inlineIcon(name, text) {
  return `<span class="icon-text">${icon(name)}<span>${text}</span></span>`;
}

function emptyState(name, title, subtitle = '') {
  return `
    <div class="empty">
      <div class="empty-icon">${icon(name)}</div>
      <p>${title}</p>
      ${subtitle ? `<p class="sub">${subtitle}</p>` : ''}
    </div>
  `;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HOUR_BANDS = [
  { start: 6, label: '6a' }, { start: 8, label: '8a' },
  { start: 10, label: '10a' }, { start: 12, label: '12p' },
  { start: 14, label: '2p' }, { start: 16, label: '4p' },
  { start: 18, label: '6p' }, { start: 20, label: '8p' },
  { start: 22, label: '10p' }
];
const CITIES = ['Istanbul', 'Ankara', 'Izmir', 'Warsaw', 'Kraków', 'Berlin', 'London'];
const TEAM_FLAG_FILES = [
  '01_shield_ball_monogram.svg',
  '02_court_badge.svg',
  '03_hoop_crest.svg',
  '04_winged_ball.svg',
  '05_street_sign_badge.svg',
  '06_crown_ball.svg',
  '07_bolt_ball.svg',
  '08_net_badge.svg',
  '09_star_court.svg',
  '10_block_monogram_ball.svg',
  '11_flame_ball.svg',
  '12_claw_slash_ball.svg',
  '13_diamond_backboard.svg',
  '14_compass_court.svg',
  '15_torch_hoop.svg',
  '16_double_ring_hoop.svg',
  '17_arena_arch.svg',
  '18_city_court_stamp.svg',
  '19_split_shield_ball.svg',
  '20_play_arrows_badge.svg',
  '21_skyline_ball.svg',
  '22_upward_chevron_badge.svg',
  '23_keyhole_court.svg',
  '24_rally_pennant.svg',
  '25_boxed_hoop_emblem.svg',
  '26_triple_star_ball.svg',
  '27_tunnel_arch_mark.svg',
  '28_brick_badge.svg',
  '29_pulse_line_ball.svg',
  '30_circular_streetball_seal.svg',
  '31_ribbon_shield.svg',
  '32_stacked_court_lines.svg',
  '33_bridge_badge.svg',
  '34_orbit_ball.svg',
  '35_burst_hoop.svg',
  '36_ladder_net_crest.svg',
  '37_torch_star_seal.svg',
  '38_blocky_initials_over_ball.svg',
  '39_road_stripe_crest.svg',
  '40_hex_badge_with_seams.svg',
  '41_rising_sun_court.svg',
  '42_medal_badge.svg',
  '43_stripe_wing_ball.svg',
  '44_chain_net_emblem.svg',
  '45_clean_stencil_crest.svg',
  '46_monogram_banner_ball.svg',
  '47_urban_block_crest.svg',
  '48_spotlight_hoop.svg',
  '49_split_diamond_ball.svg',
  '50_all_star_pickup_badge.svg',
  '51_hex_split.svg',
  '52_sun_burst.svg',
  '53_banner_wave.svg',
  '54_double_diamond.svg',
  '55_crossed_axes.svg',
  '56_crown_crest.svg',
  '57_hoop_net.svg',
  '58_star_burst.svg',
  '59_tag_plate.svg',
  '60_lightning.svg',
  '61_pill_box.svg',
  '62_triangle_a.svg',
  '63_crescent.svg',
  '64_stacked_bricks.svg',
  '65_half_moon.svg',
  '66_tube_arch.svg',
  '67_striped_block.svg',
  '68_oval.svg',
  '69_stairs.svg',
  '70_bolt_square.svg',
  '71_eye.svg',
  '72_crown.svg',
  '73_stamp.svg',
  '74_pennant.svg',
  '75_rounded_square.svg',
  '76_circle_split.svg',
  '77_slanted.svg',
  '78_diamond_split.svg',
  '79_vertical_bars.svg',
  '80_hoop_frame.svg'
];
const TEAM_LOGO_FONTS = [
  { id: 'archivo', label: 'Archivo Black', stack: '"Archivo Black", Impact, sans-serif' },
  { id: 'inter', label: 'Inter', stack: '"Inter", Arial, sans-serif' }
];

function fontStackFor(id) {
  const f = TEAM_LOGO_FONTS.find(x => x.id === id);
  return f ? f.stack : TEAM_LOGO_FONTS[0].stack;
}
const teamFlagTemplateCache = new Map();

// Curated palette of two-color pairs that have enough contrast to look
// distinctive. Used for random default team identities.
const TEAM_COLOR_PAIRS = [
  ['#ff5a1f', '#1f5fbf'],
  ['#00a651', '#7f1d1d'],
  ['#a21caf', '#14b8a6'],
  ['#0c4a6e', '#fbbf24'],
  ['#9333ea', '#f97316'],
  ['#c2410c', '#0c4a6e'],
  ['#dc2626', '#1e293b'],
  ['#0369a1', '#facc15'],
  ['#16a34a', '#581c87'],
  ['#be185d', '#0e7490'],
  ['#ea580c', '#1d4ed8'],
  ['#0f766e', '#fb7185'],
  ['#1e40af', '#fb923c'],
  ['#b45309', '#0f172a']
];

function pickRandom(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

// Build a default team identity. If `seed` is a string (team name), it
// influences the logo text so re-opening with the same name gives the same
// defaults — keeping accidental refreshes stable.
function randomTeamIdentity(name) {
  const flag = pickRandom(TEAM_FLAG_FILES);
  const [primary, secondary] = pickRandom(TEAM_COLOR_PAIRS);
  // Outline color also picks from the palette so the dark line is always
  // something cohesive. Inverting the primary gives a strong contrast outline.
  const outline = pickRandom(['#0a0a0a', '#1a1a1a', primary === '#0a0a0a' ? '#f4efe6' : '#0a0a0a']);
  const initials = (name || '').trim().split(/\s+/).map(p => p[0] || '').join('').slice(0, 5).toUpperCase() || 'TEAM';
  return {
    flag_template: flag,
    logo_text: initials,
    color_primary: primary,
    color_secondary: secondary,
    color_tertiary: outline,
    logo_font: pickRandom(TEAM_LOGO_FONTS).id,
    logo_text_color: '#ffffff'
  };
}

// Re-randomize the identity inside an open modal. Called from the
// "Randomize colors & flag" button.
window.randomizeTeamIdentity = (btn) => {
  const editor = btn.closest('.team-identity-editor');
  if (!editor) return;
  const form = editor.closest('form');
  const teamName = (form?.querySelector('[name="name"]')?.value || 'Team');
  const pick = randomTeamIdentity(teamName);
  const set = (name, value) => {
    const el = editor.querySelector(`[name="${name}"]`);
    if (el) {
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  };
  set('flag_template', pick.flag_template);
  set('color_primary', pick.color_primary);
  set('color_secondary', pick.color_secondary);
  set('color_tertiary', pick.color_tertiary);
  set('logo_font', pick.logo_font);
  // Mark the matching flag-option as active so the picker reflects the choice.
  editor.querySelectorAll('.team-flag-option').forEach(o => {
    o.classList.toggle('active', o.dataset.flagTemplateOption === pick.flag_template);
  });
  // Force a refresh so the preview reflects the new flag template too.
  refreshTeamIdentityEditor(editor);
};

// ===== HELPERS =====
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

function teamLogoText(team) {
  if (team.logo_text) return String(team.logo_text).slice(0, 5).toUpperCase();
  return (team.name || 'TEAM').split(/\s+/).map(part => part[0]).join('').slice(0, 5).toUpperCase() || 'TEAM';
}

function teamFlagAttrs(team) {
  const template = TEAM_FLAG_FILES.includes(team.flag_template) ? team.flag_template : TEAM_FLAG_FILES[0];
  const fontId = TEAM_LOGO_FONTS.some(f => f.id === team.logo_font) ? team.logo_font : TEAM_LOGO_FONTS[0].id;
  return [
    `data-flag-template="${escape(template)}"`,
    `data-logo-text="${escape(teamLogoText(team))}"`,
    `data-color-primary="${escape(team.color_primary || '#ff5a1f')}"`,
    `data-color-secondary="${escape(team.color_secondary || '#1f5fbf')}"`,
    `data-color-tertiary="${escape(team.color_tertiary || '#0a0a0a')}"`,
    `data-logo-font="${escape(fontId)}"`,
    `data-logo-text-color="${escape(team.logo_text_color || '#ffffff')}"`
  ].join(' ');
}

function teamFlag(team, className = '') {
  return `<div class="team-flag ${className}" ${teamFlagAttrs(team)} aria-label="${escape(team.name || 'Team')} logo"></div>`;
}

function matchTeam(m, side) {
  return {
    name: m[`team_${side}_name`],
    flag_template: m[`team_${side}_flag_template`],
    logo_text: m[`team_${side}_logo_text`],
    color_primary: m[`team_${side}_color_primary`],
    color_secondary: m[`team_${side}_color_secondary`],
    color_tertiary: m[`team_${side}_color_tertiary`],
    logo_font: m[`team_${side}_logo_font`],
    logo_text_color: m[`team_${side}_logo_text_color`]
  };
}

function renderMarkdown(md) {
  const lines = String(md || '').split(/\r?\n/);
  const html = [];
  let listOpen = false;
  const inline = (text) => escape(text)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (listOpen) { html.push('</ul>'); listOpen = false; }
      continue;
    }
    if (trimmed.startsWith('### ')) {
      if (listOpen) { html.push('</ul>'); listOpen = false; }
      html.push(`<h4>${inline(trimmed.slice(4))}</h4>`);
    } else if (trimmed.startsWith('## ')) {
      if (listOpen) { html.push('</ul>'); listOpen = false; }
      html.push(`<h3>${inline(trimmed.slice(3))}</h3>`);
    } else if (trimmed.startsWith('# ')) {
      if (listOpen) { html.push('</ul>'); listOpen = false; }
      html.push(`<h2>${inline(trimmed.slice(2))}</h2>`);
    } else if (trimmed.startsWith('- ')) {
      if (!listOpen) { html.push('<ul>'); listOpen = true; }
      html.push(`<li>${inline(trimmed.slice(2))}</li>`);
    } else {
      if (listOpen) { html.push('</ul>'); listOpen = false; }
      html.push(`<p>${inline(trimmed)}</p>`);
    }
  }
  if (listOpen) html.push('</ul>');
  return html.join('');
}

function teamIdentityFields(team = {}) {
  const flag = team.flag_template || TEAM_FLAG_FILES[0];
  const font = team.logo_font || TEAM_LOGO_FONTS[0];
  return `
    <div class="team-identity-editor">
      <div class="team-identity-preview">
        ${teamFlag({ ...team, name: team.name || 'Team' }, 'team-flag-preview')}
      </div>
      <label>Flag</label>
      <input type="hidden" name="flag_template" value="${escape(flag)}" />
      <div class="team-flag-picker">
        ${TEAM_FLAG_FILES.map(file => `
          <button class="team-flag-option ${flag === file ? 'active' : ''}" type="button" data-flag-template-option="${escape(file)}" aria-label="${escape(file.replace(/^\d+_/, '').replace(/\.svg$/, '').replace(/_/g, ' '))}">
            ${teamFlag({ ...team, flag_template: file, name: team.name || 'Team' }, 'team-flag-choice')}
          </button>
        `).join('')}
      </div>
      <label>Logo text</label>
      <input name="logo_text" maxlength="5" value="${escape(team.logo_text || '')}" placeholder="1-5 letters" />
      <div class="identity-randomize">
        <button type="button" class="btn btn-primary btn-sm" onclick="randomizeTeamIdentity(this)">${iconText('add', 'Randomize colors & flag')}</button>
        <span class="identity-randomize-hint">Picks a new flag, palette and outline.</span>
      </div>
      <div class="team-color-grid">
        <div>
          <label>Primary color</label>
          <input name="color_primary" type="color" value="${escape(team.color_primary || '#ff5a1f')}" />
        </div>
        <div>
          <label>Secondary color</label>
          <input name="color_secondary" type="color" value="${escape(team.color_secondary || '#1f5fbf')}" />
        </div>
        <div>
          <label>Outline color</label>
          <input name="color_tertiary" type="color" value="${escape(team.color_tertiary || '#0a0a0a')}" />
        </div>
        <div>
          <label>Font color</label>
          <input name="logo_text_color" type="color" value="${escape(team.logo_text_color || '#ffffff')}" />
        </div>
      </div>
      <label>Logo font</label>
      <select name="logo_font">
        ${TEAM_LOGO_FONTS.map(f => `<option value="${f.id}" ${font === f.id ? 'selected' : ''}>${escape(f.label)}</option>`).join('')}
      </select>
      <label>Team page</label>
      <textarea name="profile_markdown" rows="5" placeholder="# Team story&#10;- Run style&#10;- Who should join">${escape(team.profile_markdown || '')}</textarea>
    </div>
  `;
}

function refreshTeamIdentityEditor(editor) {
  const fd = new FormData(editor.closest('form'));
  const team = {
    name: fd.get('name') || 'Team',
    flag_template: fd.get('flag_template'),
    logo_text: fd.get('logo_text'),
    color_primary: fd.get('color_primary'),
    color_secondary: fd.get('color_secondary'),
    color_tertiary: fd.get('color_tertiary'),
    logo_font: fd.get('logo_font'),
    logo_text_color: fd.get('logo_text_color')
  };
  const preview = editor.querySelector('.team-identity-preview');
  if (preview) {
    preview.innerHTML = teamFlag(team, 'team-flag-preview');
    hydrateTeamFlags(preview);
  }
  editor.querySelectorAll('.team-flag-choice').forEach(node => {
    node.dataset.logoText = teamLogoText(team);
    node.dataset.colorPrimary = team.color_primary || '#ff5a1f';
    node.dataset.colorSecondary = team.color_secondary || '#1f5fbf';
    node.dataset.colorTertiary = team.color_tertiary || '#0a0a0a';
    node.dataset.logoFont = TEAM_LOGO_FONTS.some(f => f.id === team.logo_font) ? team.logo_font : TEAM_LOGO_FONTS[0].id;
    node.dataset.logoTextColor = team.logo_text_color || '#ffffff';
    delete node.dataset.hydrated;
    node.innerHTML = '';
  });
  hydrateTeamFlags(editor);
}

function bindTeamIdentityEditor(root) {
  const editor = root.querySelector('.team-identity-editor');
  if (!editor) return;
  editor.querySelectorAll('.team-flag-option').forEach(button => {
    button.onclick = () => {
      editor.querySelector('[name="flag_template"]').value = button.dataset.flagTemplateOption;
      editor.querySelectorAll('.team-flag-option').forEach(btn => btn.classList.toggle('active', btn === button));
      refreshTeamIdentityEditor(editor);
    };
  });
  editor.querySelectorAll('input, select, textarea').forEach(input => {
    if (input.name === 'profile_markdown' || input.name === 'flag_template') return;
    input.addEventListener('input', () => refreshTeamIdentityEditor(editor));
    input.addEventListener('change', () => refreshTeamIdentityEditor(editor));
  });
  const nameInput = editor.closest('form')?.querySelector('[name="name"]');
  if (nameInput) nameInput.addEventListener('input', () => refreshTeamIdentityEditor(editor));
  refreshTeamIdentityEditor(editor);
}

function teamIdentityBody(fd) {
  return {
    flag_template: fd.get('flag_template'),
    logo_text: fd.get('logo_text'),
    color_primary: fd.get('color_primary'),
    color_secondary: fd.get('color_secondary'),
    color_tertiary: fd.get('color_tertiary'),
    logo_font: fd.get('logo_font'),
    logo_text_color: fd.get('logo_text_color'),
    profile_markdown: fd.get('profile_markdown')
  };
}

async function hydrateTeamFlags(root = document) {
  const nodes = [...root.querySelectorAll('.team-flag:not([data-hydrated])')];
  await Promise.all(nodes.map(async (node) => {
    node.dataset.hydrated = 'loading';
    const template = node.dataset.flagTemplate || TEAM_FLAG_FILES[0];
    try {
      if (!teamFlagTemplateCache.has(template)) {
        const response = await fetch(`/assets/team_flags/${template}`);
        if (!response.ok) throw new Error('flag not found');
        teamFlagTemplateCache.set(template, await response.text());
      }
      let svg = teamFlagTemplateCache.get(template);
      const colors = {
        primary: node.dataset.colorPrimary || '#ff5a1f',
        secondary: node.dataset.colorSecondary || '#1f5fbf',
        tertiary: node.dataset.colorTertiary || '#0a0a0a'
      };
      // The outline (--ink) and white-stroke (--paper) are both derived from
      // the third color so a single picker drives every dark line in the logo.
      const outline = colors.tertiary;
      svg = svg
        // The flag templates use :root variables. Once inlined into the page,
        // :root would be shared by every logo, so each SVG gets scoped vars.
        .replace(/:root\s*\{[^}]*\}\s*/s, '')
        .replace(/<svg\b([^>]*)>/, `<svg$1 style="--c1: ${colors.primary}; --c2: ${colors.secondary}; --c3: ${colors.tertiary}; --ink: ${outline}; --paper: ${outline};">`)
        .replace(/(\.letters(?:-small)?\s*\{[^}]*?fill:\s*)var\(--paper\)/gs, `$1${node.dataset.logoTextColor || '#ffffff'}`)
        .replace(/font-family:\s*[^;]+;/g, `font-family: ${fontStackFor(node.dataset.logoFont)};`)
        .replace(/>ABC</g, `>${escape(node.dataset.logoText || 'TEAM')}<`);
      node.innerHTML = svg;
      node.dataset.hydrated = 'true';
    } catch {
      node.innerHTML = `<div class="team-flag-fallback">${escape(node.dataset.logoText || 'TEAM')}</div>`;
      node.dataset.hydrated = 'true';
    }
  }));
}

const teamFlagObserver = new MutationObserver(() => hydrateTeamFlags());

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
  return new Date(unixSec * 1000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
}
function fmtHour(h) {
  if (h === 0) return '12a';
  if (h < 12) return h + 'a';
  if (h === 12) return '12p';
  return (h - 12) + 'p';
}

// Friend presence needs calmer, shorter copy than the raw API values.
function friendStatusMeta(friend) {
  if (friend.status === 'checked_in') {
    return {
      tone: 'live',
      badge: 'At court',
      detail: friend.active_checkin?.street_label || 'Playing right now'
    };
  }
  if (friend.status === 'planned') {
    return {
      tone: 'planned',
      badge: 'Planned',
      detail: friend.next_plan?.start_at ? `Next run ${fmtTime(friend.next_plan.start_at)}` : 'Run planned'
    };
  }
  return {
    tone: 'idle',
    badge: 'Idle',
    detail: 'No active plan shared'
  };
}

const view = document.getElementById('view');
const shellEl = document.getElementById('app-shell');
const tabsEl = document.getElementById('tabs');

let state = {
  tab: 'home',
  menuOpen: false,
  openForumSubject: null,
  powerRange: 15,
  cityFilter: '',
  courtSearch: '',
  courtPageId: null,
  courtLocation: JSON.parse(localStorage.getItem('bb_court_location') || 'null'),
  courtLocationStatus: 'idle',
  courtFallbackCourt: null,
  hasTeam: false,
  myTeamIsCaptain: false,
  myTeamId: null,
  avail: { mode: 'weekly', day: new Date().getDay(), grid: new Set(), oneoffForm: {} }
};

const PRIMARY_TABS = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'homeCourt', label: 'Court', icon: 'courtPin' },
  { id: 'messages', label: 'Messages', icon: 'messages' },
  { id: 'friends', label: 'Friends', icon: 'friends' },
  { id: 'menu', label: 'Menu', icon: 'menu' }
];

// The drawer carries the off-nav screens so they stay available without
// competing with the main five-tab footer.
const MENU_ITEMS = [
  { id: 'courts', label: 'Find Courts', icon: 'courts' },
  { id: 'team', label: 'Team', icon: 'team' },
  { id: 'matches', label: 'Games', icon: 'games' },
  { id: 'notifications', label: 'Notifications', icon: 'inbox' },
  { id: 'forum', label: 'Forum', icon: 'forum' },
  { id: 'profile', label: 'Me', icon: 'profile' }
];

// ===== APP CHROME / TABS =====
function renderChrome() {
  if (!API.user) {
    shellEl.innerHTML = '';
    return;
  }

  shellEl.innerHTML = `
    <div class="menu-scrim ${state.menuOpen ? 'open' : ''}" onclick="closeMenu()"></div>
    <aside id="side-menu" class="side-menu ${state.menuOpen ? 'open' : ''}" aria-hidden="${state.menuOpen ? 'false' : 'true'}">
      <div class="side-menu-brand">
        <img src="/assets/brand/logo-horizontal-white.png" alt="OpenHoop" />
      </div>
      <div class="side-menu-head">
        <div class="menu-user-mark">${escape(initial(API.user.username))}</div>
        <div class="side-menu-user">
          <div class="side-menu-title">Your court</div>
          <div class="side-menu-sub">@${escape(API.user.username)}</div>
        </div>
        <button class="menu-close" onclick="closeMenu()" aria-label="Close menu">${icon('close')}</button>
      </div>
      <nav class="side-menu-links" aria-label="Main menu">
        ${MENU_ITEMS.map(item => `
          <button
            class="side-menu-link ${state.tab === item.id ? 'active' : ''}"
            onclick="setTab('${item.id}')"
            aria-current="${state.tab === item.id ? 'page' : 'false'}"
          >
            ${icon(item.icon)}
            <span>${item.label}</span>
          </button>
        `).join('')}
      </nav>
      <button class="side-menu-link side-menu-logout" onclick="logout()">
        ${icon('checkOut')}
        <span>Sign out</span>
      </button>
    </aside>
  `;
}

function renderTabs() {
  if (!API.user) { tabsEl.innerHTML = ''; return; }
  tabsEl.innerHTML = PRIMARY_TABS.map(t => `
    <button
      class="bnav ${(t.id === 'menu' ? state.menuOpen : state.tab === t.id) ? 'active' : ''}"
      onclick="${t.id === 'menu' ? 'toggleMenu()' : `setTab('${t.id}')`}"
      aria-label="${t.label}"
      ${t.id === 'menu' ? `aria-expanded="${state.menuOpen ? 'true' : 'false'}" aria-controls="side-menu"` : ''}
    >
      ${icon(t.icon)}
      <span>${t.label}</span>
    </button>
  `).join('');
}

window.closeMenu = () => {
  if (!state.menuOpen) return;
  state.menuOpen = false;
  renderChrome();
  renderTabs();
};

window.toggleMenu = () => {
  state.menuOpen = !state.menuOpen;
  renderChrome();
  renderTabs();
};

window.setTab = (id) => {
  state.tab = id;
  state.menuOpen = false;
  if (id === 'homeCourt') state.courtPageId = null;
  state.avail.grid = new Set();
  render();
  const app = document.querySelector('.app');
  if (app) app.scrollTo({ top: 0, behavior: 'smooth' });
};

window.logout = () => {
  resetTransientUiState();
  API.clear();
  render();
};

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') window.closeMenu();
});

// ===== RENDER ROUTER =====
function render() {
  view.className = '';
  renderChrome();
  renderTabs();
  if (!API.user) return renderAuth();
  if (API.user.needs_claim) return renderClaimElo();
  if (!API.user.home_court_id && state.tab !== 'homeCourt') {
    state.tab = 'homeCourt';
    renderTabs();
    return renderHomeCourt();
  }
  if (state.tab === 'home') return renderHome();
  if (state.tab === 'homeCourt') return renderHomeCourt();
  if (state.tab === 'courts') return renderCourts();
  if (state.tab === 'team') return renderMyTeam();
  if (state.tab === 'matches') return renderMatches();
  if (state.tab === 'messages') return renderMessages();
  if (state.tab === 'friends') return renderFriends();
  if (state.tab === 'notifications') return renderNotifications();
  if (state.tab === 'forum' || state.tab === 'board') return renderForum();
  if (state.tab === 'profile') return renderProfile();
}

// ===== AUTH =====
function renderAuth() {
  let isRegister = false;
  function paint() {
    view.innerHTML = `
      <div class="login-logo-wrap">
        <img class="login-logo" src="/assets/brand/logo.webp" alt="OpenHoop" />
      </div>
      <section class="hero">
        <h1>FIND A<br/><span class="strike">GAME.</span></h1>
        <p>Find a game. Make some friends. Play at your level.</p>
      </section>
      <div class="card">
        <h3>${isRegister ? 'Join the Game' : 'Sign In'}</h3>
        <form id="authForm" autocomplete="on">
          <label>Username</label>
          <input name="username" required autocomplete="username" inputmode="text" autocapitalize="none" list="userlist" />
          <datalist id="userlist">
            <option value="mertdemir"></option><option value="cemdemir"></option>
            <option value="burakdemir"></option><option value="keremdemir"></option>
            <option value="onurdemir"></option>
          </datalist>
          <p class="muted" style="font-size: 12px; margin-top: 4px;">Your form is <strong>Steady</strong> when you start — a place, not a label. It moves after every game.</p>
          <label>Password</label>
          <input name="password" type="password" required autocomplete="${isRegister ? 'new-password' : 'current-password'}" value="pw" />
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
        resetTransientUiState();
        API.saveSession(data.token, data.user);
        toast(`Welcome, ${data.user.username}!`, 'ok');
        render();
      } catch (err) { toast(err.message, 'error'); }
    };
  }
  paint();
}

// ===== CLAIM FORM (post-register, self-claim) =====
function renderClaimElo() {
  const lists = {
    greyedTop: FORMS.filter(f => !f.fake && !SELF_CLAIM_SELECTABLE_IDS.has(f.id)),
    selectable: FORMS.filter(f => !f.fake && SELF_CLAIM_SELECTABLE_IDS.has(f.id)),
    greyedBottom: FORMS.filter(f => f.fake)
  };
  const rowHtml = (f, stateClass) => {
    const isSelectable = stateClass === 'selectable';
    return `
      <button class="form-row ${stateClass}" data-form="${f.id}" ${isSelectable ? '' : 'disabled aria-disabled="true"'}>
        <div class="form-cell">${f.id}</div>
        <div class="form-info">
          <div class="form-name">${escape(f.name)}</div>
          <div class="form-sub">${escape(f.sub)}</div>
        </div>
      </button>
    `;
  };
  view.innerHTML = `
    <section class="hero">
      <h1>PICK A<br/><span class="strike">FORM.</span></h1>
      <p>Pick the form that feels closest today. It can move as your games stack up.</p>
    </section>
    <div class="card" style="padding: 0; overflow: hidden;">
      ${lists.selectable.map(f => rowHtml(f, 'selectable')).join('')}
      ${lists.greyedTop.map(f => rowHtml(f, 'locked')).join('')}
      ${lists.greyedBottom.map(f => rowHtml(f, 'locked')).join('')}
    </div>
    <div class="card center">
      <button class="btn btn-ghost btn-block" onclick="skipClaim()">${iconText('back', 'Skip for now')}</button>
    </div>
  `;
  view.querySelectorAll('.form-row.selectable').forEach(btn => {
    btn.onclick = async () => {
      const fid = parseInt(btn.dataset.form);
      try {
        const { user, form } = await API.req('/api/claim-form', { method: 'POST', body: { form_id: fid } });
        API.user = API._normalize(user);
        localStorage.setItem('bb_user', JSON.stringify(API.user));
        toast(`You're at ${form.name} — let's find a game.`, 'ok');
        render();
      } catch (e) { toast(e.message, 'error'); }
    };
  });
}

window.skipClaim = async () => {
  try {
    const { user } = await API.req('/api/claim-form', { method: 'POST', body: { form_id: 5 } });
    API.user = API._normalize(user);
    localStorage.setItem('bb_user', JSON.stringify(API.user));
    render();
  } catch (e) { toast(e.message, 'error'); }
};

// ===== VIEW TEAM =====
window.viewUserProfile = async (id) => {
  try {
    const data = await API.req(`/api/users/${id}`);
    const u = data.user;
    const teams = data.teams || [];
    openModal(`
      <div class="team-profile-head">
        <div class="avatar">${initial(u.username)}</div>
        <div>
          <h2>${escape(u.username)}</h2>
          <p>${escape(u.form)}${u.vouched ? ' · vouched' : ''}</p>
        </div>
      </div>
      <div class="record-bar" style="margin-bottom: 14px;">
        <div class="record-cell win"><span class="num">${u.wins || 0}</span><span class="lbl">Wins</span></div>
        <div class="record-cell loss"><span class="num">${u.losses || 0}</span><span class="lbl">Losses</span></div>
        <div class="record-cell"><span class="num">${data.win_streak || 0}</span><span class="lbl">Streak</span></div>
      </div>
      ${data.top_tags?.length ? `
        <h3>Tags</h3>
        <div class="tag-cloud" style="margin-bottom:14px;">
          ${data.top_tags.map(t => `<span class="tag-chip ${t.c >= 3 ? 'hot' : ''}">${escape(t.tag)} <span class="tag-count">${t.c}</span></span>`).join('')}
        </div>
      ` : ''}
      ${teams.length ? `
        <h3>Teams</h3>
        <div class="team-switcher" style="margin-bottom:14px;">
          ${teams.map(t => `
            <button class="team-switch" onclick="viewTeam(${t.id})">
              ${teamFlag(t, 'team-flag-switch')}
              <span>${escape(t.name)}</span>
              ${t.role === 'captain' ? '<span class="captain-tag">CAPTAIN</span>' : ''}
            </button>
          `).join('')}
        </div>
      ` : ''}
      <div class="team-actions two" style="margin-top: 14px;">
        ${id === API.user.id ? '' : `<button class="btn btn-primary btn-sm" onclick="messageUser(${id}); closeModal();">${iconText('directMessage', 'Message')}</button>`}
        <button class="btn btn-ghost btn-sm" onclick="closeModal()">${iconText('close', 'Close')}</button>
      </div>
    `);
  } catch (e) { toast(e.message, 'error'); }
};

function memberButton(m, extra = '') {
  return `
    <button class="member-row member-button" onclick="viewUserProfile(${m.id})">
      <div class="avatar">${initial(m.username)}</div>
      <div class="member-info">
        <div class="member-name">${escape(m.username)}${m.role === 'captain' ? '<span class="captain-tag">CAPTAIN</span>' : ''}${extra}</div>
        <div class="member-sub">${escape(m.form || formLabel(m.elo))}</div>
      </div>
    </button>
  `;
}

function teamPreferredTime(team) {
  return (team?.preferred_time || '').trim();
}

window.viewTeam = async (id) => {
  const { team, members, slots, safety_flagged } = await API.req(`/api/teams/${id}`);
  const slotsHtml = renderSlotsSummary(slots);
  const isMember = members.some(m => m.id === API.user?.id);
  const preferredTime = teamPreferredTime(team);
  const roster = members.map(m => {
    const extraBadges = [
      m.vouched ? '<span class="vouched-tag" title="rated by people they have played">★</span>' : '',
      m.safety_flagged ? ` <span class="safety-warn" title="Flagged by several players for concerning play">${icon('safetyWarning')}</span>` : ''
    ].join('');
    return `
      ${memberButton(m, extraBadges)}
      ${(m.tags && m.tags.length) ? `<div class="member-tags">${m.tags.slice(0, 2).map(t => `<span class="tag-chip">${escape(t.tag)}</span>`).join('')}</div>` : ''}
    `;
  }).join('');
  openModal(`
    <div class="team-profile-head" style="--team-c1:${escape(team.color_primary || '#ff5a1f')};--team-c2:${escape(team.color_secondary || '#1f5fbf')};">
      ${teamFlag(team, 'team-flag-hero')}
      <div>
        <h2>${escape(team.name)}</h2>
        <p>${escape(team.captain_name || 'Captain')} · ${escape(formLabel(team.power))}</p>
      </div>
    </div>
    ${safety_flagged ? `<div class="safety-banner"><span class="safety-warn">${icon('safetyWarning')}</span> Heads up — a member of this team has been flagged by several players for concerning play. You can still play them; the report is anonymous and they haven't been told.</div>` : ''}
    <div class="row" style="margin-bottom: 14px;">
      <span class="tag">${members.length} on roster</span>
    </div>
    ${team.court ? `<p>${inlineIcon('courtPin', escape(team.court))}</p>` : ''}
    ${preferredTime ? `<p>${inlineIcon('schedule', escape(preferredTime))}</p>` : ''}
    ${team.notes ? `<div class="team-notes">"${escape(team.notes)}"</div>` : ''}
    ${team.profile_markdown ? `<div class="team-page">${renderMarkdown(team.profile_markdown)}</div>` : ''}
    <h3>Roster</h3>
    ${roster}
    ${slotsHtml}
    <div class="team-actions" style="margin-top: 18px;">
      ${isMember
      ? `<button class="btn btn-primary" onclick="messageUser(${team.captain_id}); closeModal();">${iconText('directMessage', 'Message Captain')}</button>`
      : `<button class="btn btn-primary" onclick="applyToTeam(${team.id})">${iconText('joinTeam', 'Apply')}</button>`}
      ${state.myTeamIsCaptain ? `<button class="btn btn-dark" onclick="challengeTeam(${team.id}); closeModal();">${iconText('challenge', 'Challenge')}</button>` : ''}
      <button class="btn btn-ghost" onclick="closeModal()">${iconText('close', 'Close')}</button>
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
    `<div class="slot-chip oneoff">${fmtDate(s.start_ts)} · ${fmtHour(new Date(s.start_ts * 1000).getHours())}–${fmtHour(new Date(s.end_ts * 1000).getHours())}</div>`
  ).join('');
  if (!weeklyHtml && !oneoffHtml) return '';
  return `
    <h3>When They Play</h3>
    <div style="margin-bottom: 8px;">${weeklyHtml}</div>
    <div>${oneoffHtml}</div>
  `;
}

window.applyToTeam = async (id) => {
  try {
    const { team, members } = await API.req(`/api/teams/${id}`);
    if (members.some(m => m.id === API.user?.id)) return toast('You are already on this team', 'ok');
    let note = '';
    openModal(`
      <h2>Apply to ${escape(team.name)}</h2>
      <p class="muted" style="font-size:13px; margin-bottom: 12px;">The captain will get a request and choose to approve or decline. They'll see your username and form.</p>
      <form id="applyForm">
        <label>Note (optional)</label>
        <textarea name="note" rows="3" maxlength="500" placeholder="Quick line about how you play, when you're around..."></textarea>
        <div style="margin-top:14px;">
          <button class="btn btn-primary btn-block" type="submit">${iconText('send', 'Send Application')}</button>
        </div>
      </form>
    `);
    document.getElementById('applyForm').onsubmit = async (e) => {
      e.preventDefault();
      note = new FormData(e.target).get('note');
      try {
        const r = await API.req(`/api/teams/${id}/join`, { method: 'POST', body: { note } });
        if (r.already_member) return toast('You are already on this team', 'ok');
        if (r.already_pending) return toast('Application already pending', 'ok');
        closeModal();
        toast('Application sent — captain will approve or decline.', 'ok');
      } catch (err) { toast(err.message, 'error'); }
    };
  } catch (e) { toast(e.message, 'error'); }
};

window.joinTeam = window.applyToTeam;

window.invitePlayer = async (teamId) => {
  const input = document.getElementById('inviteUsername');
  const username = (input?.value || '').trim();
  if (!username) return toast('Enter a username', 'error');
  try {
    const r = await API.req(`/api/teams/${teamId}/invite`, { method: 'POST', body: { username } });
    if (r.already_pending) toast('Invite already sent', 'ok');
    else toast('Invite sent — waiting on their accept.', 'ok');
    render();
  } catch (e) { toast(e.message, 'error'); }
};

window.challengeTeam = async (id) => {
  let avail = [];
  try { const data = await API.req('/api/availability'); avail = data.slots; } catch { }
  openModal(`
    <h2>Send Challenge</h2>
    <p class="muted" style="margin-bottom: 14px;">Set the court and time. Pick a slot that matches your availability.</p>
    <form id="challengeForm">
      <label>Court</label>
      <input name="court" placeholder="e.g. Kadıköy basketball court" />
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
    const dt = new Date(s.start_ts * 1000).toISOString().slice(0, 16);
    return `<button type="button" class="slot-chip oneoff" onclick="document.querySelector('[name=play_time]').value='${dt}'">${fmtDate(s.start_ts)}</button>`;
  }).join('')}
        </div>
      ` : ''}
      <div style="margin-top: 16px;">
        <button class="btn btn-primary btn-block" type="submit">${iconText('challenge', 'Send Challenge')}</button>
      </div>
    </form>
  `);
  document.getElementById('challengeForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      opponent_team_id: id,
      court: fd.get('court'),
      play_time: fd.get('play_time') ? Math.floor(new Date(fd.get('play_time')).getTime() / 1000) : null,
      my_team_id: state.myTeamId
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
  return `${target.getFullYear()}-${pad(target.getMonth() + 1)}-${pad(target.getDate())}T${pad(target.getHours())}:${pad(target.getMinutes())}`;
}

// ===== MY TEAM =====
window.openCreateTeam = async () => {
  let homeCourt = null;
  try {
    ({ court: homeCourt } = await resolvedHomeCourt());
  } catch (e) {
    toast(e.message, 'error');
    return;
  }
  if (!homeCourt) {
    toast('Pick your home court first', 'error');
    state.tab = 'homeCourt';
    render();
    return;
  }
  // Default to a random identity so users don't all ship the same logo.
  const seedIdentity = randomTeamIdentity('Team');
  openModal(`
    <h2>Create Team</h2>
    <form id="createTeam">
      <label>Team Name</label>
      <input name="name" required placeholder="e.g. Saturday Crew" />
      <label>Home Court</label>
      <div class="readonly-field">${inlineIcon('courtPin', escape(homeCourt.label))}</div>
      <label>Preferred Time</label>
      <input name="preferred_time" placeholder="e.g. weeknights after 19:00" maxlength="120" />
      <label>Notes</label>
      <textarea name="notes" rows="2" placeholder="Casual / competitive, run style, etc."></textarea>
      ${teamIdentityFields({ name: 'Team', ...seedIdentity })}
      <div style="margin-top: 16px;">
        <button class="btn btn-primary btn-block" type="submit">${iconText('team', 'Create Team')}</button>
      </div>
    </form>
  `);
  const form = document.getElementById('createTeam');
  bindTeamIdentityEditor(form);
  // As the user types the name, refresh the preview's logo text so it stays
  // in sync with what they typed.
  const nameInput = form.querySelector('[name="name"]');
  if (nameInput) nameInput.addEventListener('input', () => {
    const editor = form.querySelector('.team-identity-editor');
    if (editor) refreshTeamIdentityEditor(editor);
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const body = {
      name: fd.get('name'),
      preferred_time: fd.get('preferred_time'),
      notes: fd.get('notes'),
      ...teamIdentityBody(fd)
    };
    try {
      const created = await API.req('/api/teams', { method: 'POST', body });
      state.myTeamId = created.id;
      closeModal();
      toast('Team created!', 'ok');
      render();
    } catch (err) { toast(err.message, 'error'); }
  };
};

async function renderMyTeam() {
  try {
    const teamPath = state.myTeamId ? `/api/my-team?team_id=${state.myTeamId}` : '/api/my-team';
    const { team, teams = [], members, safety_flagged: myTeamFlagged } = await API.req(teamPath);
    if (team) state.myTeamId = team.id;
    else state.myTeamId = null;
    state.hasTeam = teams.length > 0;
    state.myTeamIsCaptain = !!team && team.captain_id === API.user.id;

    let teamBlock = '';
    if (!team) {
      teamBlock = `
        <section class="hero">
          <h1>BUILD YOUR<br/><span class="strike">TEAM.</span></h1>
          <p>Find teams first, or create one when you are ready to captain.</p>
        </section>
        <div class="card">
          <button class="btn btn-primary btn-block" onclick="openCreateTeam()">${iconText('team', 'Create Team')}</button>
        </div>
      `;
    } else {
      const isCaptain = state.myTeamIsCaptain;
      const teamsOwned = teams.filter(t => t.captain_id === API.user.id).length;
      const canCreateMore = teamsOwned < 3;
      const teamSwitchHtml = (teams.length > 1 || canCreateMore) ? `
        <div class="card">
          <h3>My teams</h3>
          <div class="team-switcher home-team-switcher">
            ${teams.map(t => `
              <button class="team-switch ${state.myTeamId === t.id ? 'active' : ''}" onclick="selectMyTeam(${t.id})">
                ${teamFlag(t, 'team-flag-switch')}
                <span>${escape(t.name)}</span>
                ${t.captain_id === API.user.id ? '<span class="captain-tag">CAPTAIN</span>' : ''}
              </button>
            `).join('')}
            ${canCreateMore ? `
              <button class="team-switch team-switch-new" onclick="openCreateTeam()" aria-label="Create new team">
                ${icon('add')}
                <span>New Team</span>
              </button>
            ` : ''}
          </div>
        </div>
      ` : '';
      const roster = members.map(m => memberButton(m)).join('');
      let record = { wins: 0, losses: 0, pointsFor: 0, pointsAgainst: 0 };
      try {
        const rec = await API.req(`/api/record?team_id=${team.id}`);
        record = rec;
      } catch { }
      const recordBar = (record.wins + record.losses) ? `
        <div class="record-bar">
          <div class="record-cell win"><span class="num">${record.wins}</span><span class="lbl">Wins</span></div>
          <div class="record-cell loss"><span class="num">${record.losses}</span><span class="lbl">Losses</span></div>
          <div class="record-cell"><span class="num">${record.pointsFor - record.pointsAgainst > 0 ? '+' : ''}${record.pointsFor - record.pointsAgainst}</span><span class="lbl">Diff</span></div>
        </div>
      ` : '';
      teamBlock = `
        ${teamSwitchHtml}
        <section class="hero team-hero" style="--team-c1:${escape(team.color_primary || '#ff5a1f')};--team-c2:${escape(team.color_secondary || '#1f5fbf')};">
          ${teamFlag(team, 'team-flag-hero')}
          <div class="team-hero-copy">
            <h1>${escape(team.name)}</h1>
            <p>${team.looking ? 'Visible in opponent search' : 'Hidden from opponent search'}${myTeamFlagged ? ' · flagged for review' : ''}</p>
          </div>
        </section>
        <div class="row" style="margin-bottom: 16px;">
          <span class="status-pill ${team.looking ? 'looking' : ''}">${team.looking ? iconText('liveVisible', 'Live') : iconText('hiddenPrivate', 'Hidden')}</span>
          <span class="tag">${members.length} on roster</span>
        </div>
        ${myTeamFlagged ? `<div class="safety-banner"><span class="safety-warn">${icon('safetyWarning')}</span> Heads up — a member of this team has been tagged by several players for concerning play. Reports are anonymous. Other teams see the warning too.</div>` : ''}
        ${recordBar}
        <div class="card">
          <div class="row" style="margin-bottom: 12px;">
            ${team.court ? `<span class="tag court">${inlineIcon('courtPin', escape(team.court))}</span>` : ''}
            ${teamPreferredTime(team) ? `<span class="tag">${inlineIcon('schedule', escape(teamPreferredTime(team)))}</span>` : ''}
          </div>
          ${team.notes ? `<div class="team-notes">"${escape(team.notes)}"</div>` : ''}
          ${team.profile_markdown ? `<div class="team-page compact">${renderMarkdown(team.profile_markdown)}</div>` : ''}
          ${isCaptain ? `
            <div class="team-actions two">
              <button class="btn ${team.looking ? 'btn-success' : 'btn-primary'} btn-sm" onclick="toggleLooking(${team.id})">${team.looking ? iconText('liveVisible', 'Live') : iconText('liveVisible', 'Go Live')}</button>
              <button class="btn btn-danger btn-sm" onclick="leaveTeam(${team.id})">${iconText('leaveTeam', 'Disband')}</button>
              <button class="btn btn-ghost btn-sm" onclick="editTeam(${team.id})">${iconText('edit', 'Edit')}</button>
            </div>
            <div class="invite-box">
              <label>Invite player</label>
              <div class="row" style="gap:8px;">
                <input id="inviteUsername" placeholder="username" />
                <button class="btn btn-primary btn-sm" onclick="invitePlayer(${team.id})">${iconText('addFriend', 'Invite')}</button>
              </div>
            </div>
          ` : `
            <button class="btn btn-danger btn-sm btn-block" onclick="leaveTeam(${team.id})">${iconText('leaveTeam', 'Leave Team')}</button>
          `}
        </div>
        <div class="card">
          <h3>Roster · ${members.length} player${members.length === 1 ? '' : 's'}</h3>
          ${roster}
        </div>
      `;
    }

    view.innerHTML = teamBlock + `<div id="findSection"></div>`;
    renderFindInline(document.getElementById('findSection'));
  } catch (e) {
    view.innerHTML = `<div class="empty"><p>Error</p><p class="sub">${escape(e.message)}</p></div>`;
  }
}

window.selectMyTeam = (id) => {
  state.myTeamId = id;
  render();
};

async function renderFindInline(container) {
  container.innerHTML = `
    <div class="stripe"><span>${inlineIcon('search', 'Find Opponents')}</span><span>${matchRangeLabel(state.powerRange)}</span></div>
    <div class="card">
      <div class="range-row">
        <input type="range" min="3" max="40" value="${state.powerRange}" id="range" aria-label="Match range" aria-valuetext="${matchRangeLabel(state.powerRange)}" />
      </div>
      <p class="muted center mt-8" style="font-size: 12px;">Ranked by closeness + your overlapping availability.</p>
    </div>
    <div id="teamList">${emptyState('basketball', 'Looking for games...')}</div>
  `;
  const range = document.getElementById('range');
  range.oninput = () => {
    state.powerRange = parseInt(range.value);
    container.querySelector('.stripe span:last-child').textContent = matchRangeLabel(state.powerRange);
    range.setAttribute('aria-valuetext', matchRangeLabel(state.powerRange));
  };
  range.onchange = loadTeams;
  await loadTeams();

  async function loadTeams() {
    const list = container.querySelector('#teamList');
    const params = new URLSearchParams({ range: state.powerRange });
    try {
      const { teams } = await API.req(`/api/teams?${params.toString()}`);
      if (!teams.length) {
        list.innerHTML = `
          ${emptyState('opponent', 'No teams in range', 'Widen the range.')}
        `;
        return;
      }
      list.innerHTML = teams.map((t, idx) => {
        const isBest = idx === 0 && t.overlap_count > 0 && !t.safety_flagged;
        return `
        <div class="team-card ${isBest ? 'hot' : ''} ${t.safety_flagged ? 'flagged' : ''}" style="--team-c1:${escape(t.color_primary || '#ff5a1f')};--team-c2:${escape(t.color_secondary || '#1f5fbf')};">
          ${teamFlag(t, 'team-flag-card')}
          <div class="team-head">
            <div>
              ${isBest ? `<div class="best-match-badge">Best Match</div>` : ''}
              <div class="team-name">${escape(t.name)} ${t.safety_flagged ? `<span class="safety-warn" title="Heads up: a member of this team has been tagged by several players for concerning play. You can still play them — they'll appear in your results, just lower in the list.">${icon('safetyWarning')}</span>` : ''}</div>
              <div class="team-meta" style="margin-top: 6px;">
                ${inlineIcon('captain', escape(t.captain_name))}
                ${inlineIcon('team', `${t.member_count} on roster`)}
                ${t.court ? inlineIcon('courtPin', escape(t.court)) : ''}
                ${teamPreferredTime(t) ? inlineIcon('schedule', escape(teamPreferredTime(t))) : ''}
              </div>
            </div>
            <div style="text-align: right;">
              <div class="power-badge">${escape(formLabel(t.power))}</div>
              ${t.overlap_count > 0 ? `<div class="overlap-chip ${t.overlap_count >= 2 ? 'hot' : ''}">${t.overlap_count} SLOT${t.overlap_count > 1 ? 'S' : ''}</div>` : ''}
            </div>
          </div>
          ${t.safety_flagged ? `<div class="safety-banner"><span class="safety-warn">${icon('safetyWarning')}</span> Heads up — a member of this team has been flagged by several players.</div>` : ''}
          ${t.notes ? `<div class="team-notes">"${escape(t.notes)}"</div>` : ''}
          <div class="team-actions two">
            <button class="btn btn-ghost btn-sm" onclick="viewTeam(${t.id})">${iconText('viewThread', 'View')}</button>
            <button class="btn btn-primary btn-sm" onclick="applyToTeam(${t.id})">${iconText('joinTeam', 'Apply')}</button>
            ${state.myTeamIsCaptain ? `<button class="btn btn-dark btn-sm" onclick="challengeTeam(${t.id})">${iconText('challenge', 'Challenge')}</button>` : ''}
          </div>
        </div>
      `;
      }).join('');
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
    openModal(`
      <h2>Edit Team</h2>
      <form id="editForm">
        <label>Team Name</label>
        <input name="name" required value="${escape(team.name)}" />
        <label>Home Court</label>
        <input name="court" value="${escape(team.court || '')}" />
        <label>Preferred Time</label>
        <input name="preferred_time" value="${escape(teamPreferredTime(team))}" placeholder="e.g. weeknights after 19:00" maxlength="120" />
        <label>Notes</label>
        <textarea name="notes" rows="2">${escape(team.notes || '')}</textarea>
        ${teamIdentityFields(team)}
        <div style="margin-top: 14px;">
          <button class="btn btn-primary btn-block" type="submit">${iconText('save', 'Save')}</button>
        </div>
      </form>
    `);
    bindTeamIdentityEditor(document.getElementById('editForm'));
    document.getElementById('editForm').onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      try {
        await API.req(`/api/teams/${id}`, {
          method: 'PATCH',
          body: {
            name: fd.get('name'),
            court: fd.get('court'),
            preferred_time: fd.get('preferred_time'),
            notes: fd.get('notes'),
            ...teamIdentityBody(fd)
          }
        });
        closeModal();
        toast('Team updated', 'ok');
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
  if (!confirm('Leave this team? If you are captain and the last member, the team will be disbanded.')) return;
  try {
    await API.req(`/api/teams/${id}/leave`, { method: 'POST' });
    toast('Left team', 'ok');
    render();
  } catch (e) { toast(e.message, 'error'); }
};

// ===== MATCHES =====
function matchSquadBlock(m) {
  if (!m.team_a_members?.length && !m.team_b_members?.length) return '';
  const squad = (label, members) => `
    <div class="match-squad">
      <div class="match-squad-title">${escape(label)}</div>
      ${(members || []).map(p => `
        <button class="squad-user" onclick="viewUserProfile(${p.id})">
          <span class="avatar small">${initial(p.username)}</span>
          <span>${escape(p.username)}</span>
        </button>
      `).join('')}
    </div>
  `;
  return `
    <div class="match-squads">
      ${squad(m.team_a_name, m.team_a_members)}
      ${squad(m.team_b_name, m.team_b_members)}
    </div>
  `;
}

async function renderMatches() {
  try {
    const { matches } = await API.req('/api/matches');
    // Pull rating-eligible players (opponents from my finished matches who aren't vouched yet)
    let pendingRatings = [];
    try {
      const { pending } = await API.req('/api/ratings/pending');
      pendingRatings = pending || [];
    } catch { }
    let ratingBanner = '';
    if (pendingRatings.length) {
      ratingBanner = `
        <div class="rating-banner">
          <h3>Rate players you played with</h3>
          <p>Help the community by rating new players from your last games.</p>
          <div class="rating-list">
            ${pendingRatings.slice(0, 3).map(p => `
          <button class="btn btn-ghost btn-sm" onclick="openRatePlayer(${p.id}, '${escape(p.username)}')">
                ${iconText('formLevel', `Rate ${escape(p.username)} (${p.matches_against} ${p.matches_against === 1 ? 'game' : 'games'} together)`)}
              </button>
            `).join('')}
          </div>
        </div>
      `;
    }
    if (!matches.length) {
      view.innerHTML = `
        ${ratingBanner}
        <section class="hero">
          <h1>NO<br/><span class="strike">GAMES YET.</span></h1>
          <p>Find a team and send a challenge to get on the schedule.</p>
        </section>
        ${emptyState('games', 'Quiet on the courts', 'Your games will appear here.')}
      `;
      return;
    }
    view.innerHTML = ratingBanner + matches.map((m) => {
      const teamAIdentity = matchTeam(m, 'a');
      const teamBIdentity = matchTeam(m, 'b');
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
      const proposedBlock = m.status === 'reported' ? `
        <div class="pending-confirm-banner">
          <span>Score reported: ${m.proposed_score_a}–${m.proposed_score_b}</span>
          ${m.pending_confirm ? `<button class="btn btn-success btn-sm" onclick="openScoreConfirm(${m.id})">${iconText('confirmScore', 'Confirm')}</button>` : '<span class="muted" style="font-size: 12px;">Waiting for the other captain.</span>'}
        </div>
      ` : '';
      const chatButton = m.chat_subject_id
        ? `<button class="btn btn-ghost btn-sm" onclick="openMatchChat(${m.id})">${iconText('openChat', 'Chat')}</button>`
        : '';
      const proposedActions = [
        m.is_captain ? `<button class="btn btn-success btn-sm" onclick="recordScore(${m.id}, '${escape(m.team_a_name)}', '${escape(m.team_b_name)}')">${iconText('reportScore', 'Report Score')}</button>` : '',
        chatButton,
        m.is_captain ? `<button class="btn btn-danger btn-sm" onclick="cancelMatch(${m.id})">${iconText('cancelGame', 'Cancel')}</button>` : ''
      ].filter(Boolean).join('');
      const reportedActions = [
        m.is_captain && m.pending_confirm ? `<button class="btn btn-success btn-sm" onclick="openScoreConfirm(${m.id})">${iconText('confirmScore', 'Confirm Score')}</button>` : '',
        m.is_captain && m.reporting_captain_id === API.user.id ? `<button class="btn btn-ghost btn-sm" onclick="withdrawScore(${m.id})">${iconText('back', 'Withdraw Score')}</button>` : '',
        chatButton
      ].filter(Boolean).join('');
      const tagButton = m.tags_complete
        ? `<span class="tag">${iconText('positiveTag', 'Opponents tagged')}</span>`
        : `<button class="btn btn-ghost btn-sm" onclick="openTagOpponents(${m.id})">${iconText('positiveTag', 'Tag Opponents')}</button>`;
      const finishedActions = [
        tagButton,
        chatButton
      ].filter(Boolean).join('');
      const cancelledActions = [
        m.is_captain ? `<button class="btn btn-danger btn-sm" onclick="deleteCancelledMatch(${m.id})">${iconText('delete', 'Delete')}</button>` : ''
      ].filter(Boolean).join('');
      return `
        <div class="match-card ${m.status === 'proposed' ? 'hot' : ''} ${m.status === 'reported' ? 'pending' : ''}">
          <div class="match-head">
            <span class="status-pill ${m.status}">${m.status}</span>
            <span class="match-time">${dt}</span>
          </div>
          <div class="match-teams">
            <div class="match-team">
              ${teamFlag(teamAIdentity, 'team-flag-match')}
              <div class="name">${escape(m.team_a_name)}</div>
            </div>
            <div class="vs">VS</div>
            <div class="match-team">
              ${teamFlag(teamBIdentity, 'team-flag-match')}
              <div class="name">${escape(m.team_b_name)}</div>
            </div>
          </div>
          ${scoreBlock}
          ${matchSquadBlock(m)}
          ${proposedBlock}
          ${m.court ? `<p class="muted center" style="font-size: 13px; margin-top: 8px;">${inlineIcon('courtPin', escape(m.court))}</p>` : ''}
          ${m.status === 'proposed' && proposedActions ? `
            <div class="team-actions two" style="margin-top: 12px;">
              ${proposedActions}
            </div>
          ` : m.status === 'reported' && reportedActions ? `
            <div class="team-actions two" style="margin-top: 12px;">
              ${reportedActions}
            </div>
          ` : m.status === 'finished' ? `
            <div class="match-actions centered" style="margin-top: 12px;">
              ${finishedActions}
            </div>
          ` : m.status === 'cancelled' && cancelledActions ? `
            <div class="team-actions two" style="margin-top: 12px;">
              ${cancelledActions}
            </div>
          ` : chatButton ? `
            <div class="team-actions two" style="margin-top: 12px;">
              ${chatButton}
            </div>
          ` : ''}
        </div>
      `;
    }).join('');
  } catch (e) {
    view.innerHTML = `<div class="empty"><p>Error</p><p class="sub">${escape(e.message)}</p></div>`;
  }
}

window.openMatchChat = async (matchId) => {
  // Per-match chat lives in the forum now as a 'match_chat' subject.
  // If one doesn't exist yet (game not confirmed), prompt to start a
  // general discussion thread instead.
  try {
    const { subjects } = await API.req(`/api/forum/subjects?match_id=${matchId}`);
    const chat = subjects.find(s => s.category === 'match_chat');
    if (chat) {
      viewForumSubject(chat.id);
      return;
    }
    openModal(`
      <h2>Match Chat</h2>
      <p class="muted" style="font-size:13px;">No chat thread for this match yet. Once both captains confirm the score, a thread is created automatically.</p>
      <div style="margin-top:12px;">
        <button class="btn btn-primary btn-block" onclick="closeModal()">${iconText('close', 'Close')}</button>
      </div>
    `);
  } catch (e) { toast(e.message, 'error'); }
};

window.recordScore = async (id, a, b) => {
  openModal(`
    <h2>Final Score</h2>
    <p class="muted" style="font-size: 13px; margin-bottom: 12px;">First to 21, win by 1. Both captains must agree before the game counts. Captains who disagree have the game hidden from history.</p>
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
      <button class="btn btn-primary btn-block" type="submit">${iconText('reportScore', 'Submit Score')}</button>
    </form>
  `);
  document.getElementById('scoreForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const sa = +fd.get('score_a'), sb = +fd.get('score_b');
    if (sa === sb) return toast('No ties in street ball', 'error');
    try {
      const result = await API.req(`/api/matches/${id}/score`, { method: 'POST', body: { score_a: sa, score_b: sb } });
      if (result.status === 'reported') {
        toast('Score reported. Waiting for the other captain to confirm.', 'ok');
        closeModal();
        render();
        return;
      }
      if (result.status === 'finished') {
        toast('Both captains agreed. Elo applied.', 'ok');
        openPlayerScoring(id);
        return;
      }
      if (result.status === 'disputed') {
        toast('Captains disagree — match hidden from history.', 'error');
        closeModal();
        render();
        return;
      }
      openPlayerScoring(id);
    } catch (err) { toast(err.message, 'error'); }
  };
};

// Captain confirms the score reported by the other captain (or disagrees).
window.openScoreConfirm = async (matchId) => {
  const m = (await API.req('/api/matches')).matches.find(x => x.id === matchId);
  if (!m) return;
  const a = m.proposed_score_a, b = m.proposed_score_b;
  openModal(`
    <h2>Confirm Score</h2>
    <p class="muted" style="font-size: 13px; margin-bottom: 12px;">The other captain reported this score. If you agree, press Confirm. If you don't agree, the match is hidden from history and no one takes an Elo loss.</p>
    <div class="score-input">
      <div class="col">
        <div class="lbl">${escape(m.team_a_name)}</div>
        <div class="big-num">${a}</div>
      </div>
      <div class="dash">—</div>
      <div class="col">
        <div class="lbl">${escape(m.team_b_name)}</div>
        <div class="big-num">${b}</div>
      </div>
    </div>
    <div class="row" style="margin-top: 14px; gap: 8px;">
      <button class="btn btn-danger" id="disagreeBtn" style="flex: 1;">${iconText('hiddenPrivate', 'Disagree · Hide')}</button>
      <button class="btn btn-success" id="confirmBtn" style="flex: 1;">${iconText('confirmScore', 'Confirm')}</button>
    </div>
  `);
  document.getElementById('confirmBtn').onclick = async () => {
    try {
      const result = await API.req(`/api/matches/${matchId}/score`, {
        method: 'POST',
        body: { score_a: a, score_b: b }
      });
      if (result.status === 'finished') {
        toast('Confirmed. Elo applied.', 'ok');
        closeModal();
        openPlayerScoring(matchId);
        return;
      }
      if (result.status === 'disputed') {
        toast('Disagreement noted — match hidden from history.', 'error');
        closeModal();
        render();
      }
    } catch (err) { toast(err.message, 'error'); }
  };
  document.getElementById('disagreeBtn').onclick = async () => {
    if (!confirm('If you disagree, the match is hidden from history for both teams. Continue?')) return;
    try {
      // Submit a DIFFERENT score to trigger the dispute path.
      const result = await API.req(`/api/matches/${matchId}/score`, {
        method: 'POST',
        body: { score_a: a === 21 ? 18 : 21, score_b: b === 21 ? 18 : 21 }
      });
      if (result.status === 'disputed') {
        toast('Disagreement noted — match hidden from history.', 'error');
        closeModal();
        render();
      }
    } catch (err) { toast(err.message, 'error'); }
  };
};

async function openPlayerScoring(matchId) {
  let data;
  try { data = await API.req(`/api/matches/${matchId}/claims`); } catch (e) { toast(e.message, 'error'); return; }
  const { claims, match, captain_a, captain_b, my_side } = data;
  const teamA = await API.req(`/api/teams/${match.team_a}`);
  const teamB = await API.req(`/api/teams/${match.team_b}`);
  const aMembers = teamA.members, bMembers = teamB.members;
  const existingByUser = {};
  for (const c of claims) existingByUser[c.user_id] = c.points;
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
      ${my_side && !allConfirmed ? `<button onclick="confirmClaims(${matchId})">${iconText('confirmScore', 'Confirm My Side')}</button>` : ''}
    </div>
    <h3 style="margin-top: 0;">${escape(teamA.team.name)} · ${match.score_a}</h3>
    <form id="claimForm">
      <div id="claimsA">
        ${distA.map((d) => `
          <div class="claim-row team-a">
            <div class="who">${escape(d.name)}</div>
            <input type="number" class="points-input" name="pts_a_${d.user_id}" min="0" max="99" value="${d.points}" data-team="a" />
          </div>
        `).join('')}
      </div>
      <h3>${escape(teamB.team.name)} · ${match.score_b}</h3>
      <div id="claimsB">
        ${distB.map((d) => `
          <div class="claim-row team-b">
            <div class="who">${escape(d.name)}</div>
            <input type="number" class="points-input" name="pts_b_${d.user_id}" min="0" max="99" value="${d.points}" data-team="b" />
          </div>
        `).join('')}
      </div>
      <div id="claimTotals" class="muted center" style="font-size: 12px; margin: 10px 0;"></div>
      <button class="btn btn-primary btn-block" type="submit" id="submitClaims">${iconText('confirmScore', "Submit My Side's Points")}</button>
    </form>
  `);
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
    const submitClaims = document.getElementById('submitClaims');
    submitClaims.disabled = !ok;
    submitClaims.innerHTML = ok ? iconText('confirmScore', 'Submit Points') : iconText('safetyWarning', 'Totals don\'t match');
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
      await openPlayerScoring(matchId);
    } catch (err) { toast(err.message, 'error'); }
  };
}

window.withdrawScore = async (id) => {
  if (!confirm('Withdraw the reported score? The other captain has not confirmed yet.')) return;
  try {
    await API.req(`/api/matches/${id}/score-withdraw`, { method: 'POST' });
    toast('Score withdrawn', 'ok');
    render();
  } catch (e) { toast(e.message, 'error'); }
};

window.confirmClaims = async (matchId) => {
  try {
    await API.req(`/api/matches/${matchId}/confirm`, { method: 'POST' });
    toast('Confirmed', 'ok');
    await openPlayerScoring(matchId);
  } catch (e) { toast(e.message, 'error'); }
};

window.cancelMatch = async (id) => {
  if (!confirm('Cancel this game?')) return;
  try {
    await API.req(`/api/matches/${id}/cancel`, { method: 'POST' });
    render();
  } catch (e) { toast(e.message, 'error'); }
};

window.deleteCancelledMatch = async (id) => {
  if (!confirm('Delete this cancelled game?')) return;
  try {
    await API.req(`/api/matches/${id}`, { method: 'DELETE' });
    render();
  } catch (e) { toast(e.message, 'error'); }
};

// ===== TAGS / RATING FLOWS =====
window.openTagOpponents = async (matchId) => {
  const m = await API.req('/api/matches');
  const match = m.matches.find(x => x.id === matchId);
  if (!match) return;
  const teamA = await API.req(`/api/teams/${match.team_a}`);
  const teamB = await API.req(`/api/teams/${match.team_b}`);
  // Opponents only — exclude teammates and self. This matches the server's
  // provenance rule (tag must come from a real opponent in this match).
  const myTeamId = teamA.members.some(x => x.id === API.user.id) ? teamA.team.id : teamB.team.id;
  const oppTeam = myTeamId === teamA.team.id ? teamB : teamA;
  const alreadyTagged = new Set(match.tagged_user_ids || []);
  const opponents = oppTeam.members.filter(p => !alreadyTagged.has(p.id));
  if (!opponents.length) return toast('No opponents in this match to tag', 'error');
  const selected = {};
  for (const p of opponents) selected[p.id] = new Set();
  const renderPicker = (playerId) => {
    const player = opponents.find(p => p.id === playerId);
    return `
      <div class="tag-picker" data-player="${playerId}">
        <div class="tag-picker-head">${escape(player.username)}</div>
        <div class="tag-cat">
          <div class="tag-cat-lbl">+ You'd want to play with them again</div>
          <div class="tag-row">
            ${TAGS.positive.map(t => `<button class="tag-chip ${selected[playerId].has(t) ? 'active' : ''}" data-tag="${escape(t)}">${escape(t)}</button>`).join('')}
          </div>
        </div>
        <div class="tag-cat">
          <div class="tag-cat-lbl">~ Style</div>
          <div class="tag-row">
            ${TAGS.style.map(t => `<button class="tag-chip ${selected[playerId].has(t) ? 'active' : ''}" data-tag="${escape(t)}">${escape(t)}</button>`).join('')}
          </div>
        </div>
        <div class="tag-cat">
          <div class="tag-cat-lbl">! Heads up</div>
          <div class="tag-row">
            ${TAGS.safety.map(t => `<button class="tag-chip safety ${selected[playerId].has(t) ? 'active' : ''}" data-tag="${escape(t)}">${escape(t)}</button>`).join('')}
          </div>
        </div>
        <div class="muted" style="font-size: 11px; margin-top: 4px;">Pick up to 4.</div>
      </div>
    `;
  };
  const oppList = opponents.map(p => `<button class="opp-pick" data-pick="${p.id}">${escape(p.username)}</button>`).join('');
  let currentPlayer = opponents[0]?.id;
  const rerender = () => {
    document.getElementById('tagArea').innerHTML = renderPicker(currentPlayer);
    document.querySelectorAll('.tag-picker .tag-chip').forEach(btn => {
      btn.onclick = () => {
        const t = btn.dataset.tag;
        const set = selected[currentPlayer];
        if (set.has(t)) set.delete(t);
        else if (set.size < 4) set.add(t);
        else { toast('Max 4 tags per player', 'error'); return; }
        btn.classList.toggle('active');
      };
    });
  };
  openModal(`
    <h2>Tag Opponents</h2>
    <p class="muted" style="font-size: 13px; margin-bottom: 12px;">From your last game. Pick up to 4 tags per player. They only see the aggregate — never who tagged them.</p>
    <div class="opp-tabs" id="oppTabs">${oppList}</div>
    <div id="tagArea"></div>
    <div class="row" style="margin-top: 14px; gap: 8px;">
      <button class="btn btn-ghost" onclick="closeModal()" style="flex: 1;">${iconText('back', 'Skip')}</button>
      <button class="btn btn-primary" id="submitTags" style="flex: 1;">${iconText('save', 'Save Tags')}</button>
    </div>
  `);
  document.querySelectorAll('.opp-pick').forEach(btn => {
    btn.onclick = () => {
      currentPlayer = parseInt(btn.dataset.pick);
      document.querySelectorAll('.opp-pick').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      rerender();
    };
  });
  document.querySelectorAll('.opp-pick')[0]?.classList.add('active');
  rerender();
  document.getElementById('submitTags').onclick = async () => {
    let anyError = false;
    for (const [pidStr, set] of Object.entries(selected)) {
      if (set.size === 0) continue;
      const pid = parseInt(pidStr);
      try {
        await API.req(`/api/users/${pid}/tags`, { method: 'POST', body: { tags: [...set], match_id: matchId } });
      } catch (e) { anyError = true; toast(e.message, 'error'); }
    }
    if (!anyError) toast('Tags saved', 'ok');
    closeModal();
    render();
  };
};

window.openRatePlayer = async (userId, username) => {
  const rowHtml = (f, stateClass) => {
    const isSelectable = stateClass === 'selectable';
    return `
      <button class="form-row ${stateClass}" data-form="${f.id}" ${isSelectable ? '' : 'disabled aria-disabled="true"'}>
        <div class="form-cell">${f.id}</div>
        <div class="form-info">
          <div class="form-name">${escape(f.name)}</div>
          <div class="form-sub">${escape(f.sub)}</div>
        </div>
      </button>
    `;
  };
  openModal(`
    <h2>Rate ${escape(username)}</h2>
    <p class="muted" style="font-size: 13px; margin-bottom: 12px;">Where did their game sit in that run? Pick the closest form.</p>
    <div class="card" style="padding: 0; overflow: hidden; max-height: 60vh; overflow-y: auto;">
      ${FORMS.map(f => rowHtml(f, 'selectable')).join('')}
    </div>
    <div class="row" style="margin-top: 14px; gap: 8px;">
      <button class="btn btn-ghost" onclick="closeModal()" style="flex: 1;">${iconText('back', 'Skip')}</button>
    </div>
  `);
  document.querySelectorAll('.modal .form-row.selectable').forEach(btn => {
    btn.onclick = async () => {
      const fid = parseInt(btn.dataset.form);
      try {
        const { vouched_now } = await API.req(`/api/users/${userId}/rate`, { method: 'POST', body: { form_id: fid } });
        closeModal();
        if (vouched_now) toast(`${username} is now vouched by the community.`, 'ok');
        else toast(`Thanks for rating ${username}.`, 'ok');
        render();
      } catch (e) { toast(e.message, 'error'); }
    };
  });
};

// ===== BOARD =====
let boardFilter = 'all';
let forumFilter = 'all';

function forumCategoryLabel(category) {
  const labels = {
    general: 'General',
    court_discussion: 'Court',
    match_offer: 'Match Offer',
    match_chat: 'Match Chat'
  };
  return labels[category] || category;
}

// The forum is the threaded, continuous conversation surface. Board posts
// still exist in the codebase, but the main navigation should expose the
// real thread model users expect.
async function renderForum() {
  view.className = '';
  if (state.openForumSubject) return renderForumThread(state.openForumSubject);
  const filters = [
    { id: 'all', label: 'All' },
    { id: 'general', label: 'General' },
    { id: 'court_discussion', label: 'Courts' },
    { id: 'match_offer', label: 'Offers' },
    { id: 'match_chat', label: 'Match Chats' }
  ];
  let subjects = [];
  try {
    const qs = forumFilter === 'all' ? '' : `?category=${encodeURIComponent(forumFilter)}`;
    const data = await API.req(`/api/forum/subjects${qs}`);
    subjects = data.subjects;
  } catch (e) { toast(e.message, 'error'); }

  view.innerHTML = `
    <section class="hero">
      <h1>FORUM.</h1>
      <p>Continuous threads. Open a topic, come back later, keep the conversation moving.</p>
    </section>
    <div class="composer forum-composer">
      <div class="forum-composer-copy">
        <h3>Start a thread</h3>
        <p>General topics start here. Court discussions begin from a court, and match chats appear from Games.</p>
      </div>
      <button class="btn btn-primary btn-sm" onclick="openForumComposer()">${iconText('threadDiscussion', 'New Thread')}</button>
    </div>
    <div class="board-tabs">
      ${filters.map(f => `<button class="board-tab ${forumFilter === f.id ? 'active' : ''}" onclick="setForumFilter('${f.id}')">${f.label}</button>`).join('')}
    </div>
    <div class="forum-list">
      ${subjects.length === 0
      ? emptyState('forum', 'No threads yet', 'Start the first discussion.')
      : subjects.map(renderForumSubjectCard).join('')}
    </div>
  `;
}

function renderForumSubjectCard(subject) {
  const preview = (subject.body || '').trim() || 'Open the thread to read and reply.';
  const replyLabel = `${subject.reply_count || 0} ${subject.reply_count === 1 ? 'reply' : 'replies'}`;
  return `
    <button class="thread-row forum-subject-card" onclick="viewForumSubject(${subject.id})">
      <div class="avatar">${initial(subject.author_username)}</div>
      <div style="min-width: 0;">
        <div class="forum-subject-head">
          <div class="name">${escape(subject.title)}</div>
          <span class="forum-kind">${escape(forumCategoryLabel(subject.category))}</span>
        </div>
        <div class="preview">${escape(preview)}</div>
        <div class="forum-subject-foot">${replyLabel}</div>
      </div>
      <div class="meta">${escape(subject.author_username)}</div>
    </button>
  `;
}

window.setForumFilter = (id) => {
  state.openForumSubject = null;
  forumFilter = id;
  renderForum();
};

window.openForumComposer = () => {
  openModal(`
    <h2>New Thread</h2>
    <p class="muted" style="font-size:13px; margin-bottom: 12px;">This creates a general forum thread. Court-specific threads start from a court. Match chat comes from Games.</p>
    <form id="forumComposerForm">
      <label>Title</label>
      <input name="title" required maxlength="200" placeholder="What do you want to talk about?" />
      <label>First message</label>
      <textarea name="body" rows="4" maxlength="5000" required placeholder="Write the opening post…"></textarea>
      <input type="hidden" name="category" value="general" />
      <div style="margin-top:14px;">
        <button class="btn btn-primary btn-block" type="submit">${iconText('send', 'Post Thread')}</button>
      </div>
    </form>
  `);
  document.getElementById('forumComposerForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const { id } = await API.req('/api/forum/subjects', { method: 'POST', body: Object.fromEntries(fd) });
      closeModal();
      await renderForum();
      viewForumSubject(id);
    } catch (err) { toast(err.message, 'error'); }
  };
};

async function renderBoard() {
  const kinds = [
    { id: 'all', label: 'All' },
    { id: 'openrun', label: 'Open Runs' },
    { id: 'looking', label: 'Looking' },
    { id: 'recap', label: 'Recaps' },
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
      <h1>THE<br/><span class="strike">BOARD.</span></h1>
      <p>Open runs, looking for a fill-in, recaps. Every post is open to every player.</p>
    </section>
    <div class="composer">
      <textarea id="postBody" placeholder="What's on the court?" maxlength="500"></textarea>
      <div class="composer-foot">
        <div class="composer-kind-pick" id="kindPick">
          ${kinds.filter(k => k.id !== 'all').map(k => `<button data-kind="${k.id}" class="${boardFilter === k.id ? 'active' : ''}">${k.label}</button>`).join('')}
        </div>
        <button class="btn btn-primary btn-sm" onclick="submitPost()">${iconText('send', 'Post')}</button>
      </div>
    </div>
    <div class="board-tabs">
      ${kinds.map(k => `<button class="board-tab ${boardFilter === k.id ? 'active' : ''}" onclick="setBoardFilter('${k.id}')">${k.label}</button>`).join('')}
    </div>
    <div id="postList">${filtered.length === 0
      ? emptyState('forum', 'No posts yet', 'Be the first to post.')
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
  view.className = '';
  const openId = state.openThread;
  if (openId) {
    state.openThread = null;
    activeThread = openId;
    return renderThread(openId);
  }
  if (activeThread === API.user?.id) {
    activeThread = null;
  }
  if (activeThread) return renderThread(activeThread);

  let threads = [];
  try {
    const data = await API.req('/api/messages');
    threads = data.threads;
  } catch (e) { toast(e.message, 'error'); }

  view.innerHTML = `
    <section class="hero">
      <h1>MESSAGES.</h1>
      <p>Direct messages with other players. Tap any thread to reply.</p>
    </section>
    <div class="card">
      <h3>Start a New Chat</h3>
      <form id="newChat">
        <input name="username" placeholder="Find player by username…" list="userlist" autocomplete="off" />
        <datalist id="userlist"></datalist>
        <div style="margin-top: 10px;">
          <button class="btn btn-primary btn-block" type="submit">${iconText('openChat', 'Open Chat')}</button>
        </div>
      </form>
    </div>
    ${threads.length === 0
      ? emptyState('messages', 'No conversations', "Message anyone from the Forum or a team's roster.")
      : threads.map(t => `
        <button class="thread-row" onclick="openThread(${t.other_id})">
          <div class="avatar">${initial(t.other_username)}</div>
          <div style="min-width: 0;">
            <div class="name">${escape(t.other_username)}</div>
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

  const input = document.querySelector('#newChat input[name=username]');
  const datalist = document.getElementById('userlist');
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const { users } = await API.req(`/api/users?q=${encodeURIComponent(input.value)}`);
        datalist.innerHTML = users.map(u => `<option value="${escape(u.username)}" data-id="${u.id}"></option>`).join('');
      } catch { }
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

window.openThread = (id) => {
  if (id === API.user?.id) return toast('You cannot message yourself', 'error');
  activeThread = id;
  renderMessages();
};

window.closeThread = () => {
  activeThread = null;
  renderMessages();
};

function renderMessageBubble(message, otherUsername) {
  const mine = message.sender_id === API.user.id;
  return `
    <div class="bubble-row ${mine ? 'mine' : ''}">
      <div class="bubble-wrap">
        <div class="bubble ${mine ? 'outgoing' : 'incoming'}">${escape(message.body)}</div>
        <div class="bubble-time">${fmtTime(message.created_at)}${mine && message.read_at ? ' · read' : ''}</div>
      </div>
    </div>
  `;
}

async function renderThread(otherId) {
  view.className = 'chat-view';
  if (otherId === API.user?.id) {
    activeThread = null;
    toast('You cannot message yourself', 'error');
    return renderMessages();
  }
  let data;
  try { data = await API.req(`/api/messages?with=${otherId}`); } catch (e) { toast(e.message, 'error'); return renderMessages(); }
  const { messages, other } = data;
  view.innerHTML = `
    <section class="chat-panel">
      <div class="chat-topbar">
        <button class="btn btn-ghost btn-sm" onclick="closeThread()">${iconText('back', 'Messages')}</button>
      </div>
      <section class="chat-header">
        <div class="chat-header-main">
          <div class="avatar">${initial(other.username)}</div>
          <div>
            <h1>${escape(other.username)}</h1>
            <p>Direct messages</p>
          </div>
        </div>
      </section>
      <div id="bubbleList" class="chat-stream">
        ${messages.length === 0
      ? emptyState('messages', 'No messages yet', 'Say hi.')
      : messages.map(m => renderMessageBubble(m, other.username)).join('')
    }
      </div>
      <form id="sendForm" class="msg-composer">
        <input name="body" placeholder="Write a message…" autocomplete="off" required maxlength="1000" />
        <button class="btn btn-primary" type="submit">${iconText('send', 'Send')}</button>
      </form>
    </section>
  `;
  setTimeout(() => {
    const list = document.getElementById('bubbleList');
    if (list) list.scrollTop = list.scrollHeight;
  }, 50);

  document.getElementById('sendForm').onsubmit = async (e) => {
    e.preventDefault();
    const input = e.target.body;
    const body = input.value.trim();
    if (!body) return;
    const composer = e.target;
    const list = document.getElementById('bubbleList');
    try {
      composer.querySelector('button[type=submit]').disabled = true;
      await API.req('/api/messages', { method: 'POST', body: { to: otherId, body } });
      const empty = list && list.querySelector('.empty');
      if (empty) empty.remove();
      if (list) {
        list.insertAdjacentHTML('beforeend', renderMessageBubble({
          sender_id: API.user.id,
          body,
          created_at: Math.floor(Date.now() / 1000),
          read_at: null
        }, other.username));
        list.scrollTop = list.scrollHeight;
      }
      input.value = '';
      input.focus();
    } catch (err) { toast(err.message, 'error'); }
    finally {
      composer.querySelector('button[type=submit]').disabled = false;
    }
  };
}

// ===== PROFILE =====
async function renderProfile() {
  const u = API.user;
  let topTags = [];
  let tagCount = 0;
  try {
    const { tags } = await API.req(`/api/users/${u.id}/tags`);
    topTags = tags;
    tagCount = tags.reduce((s, t) => s + t.c, 0);
  } catch { }
  let winStreak = 0;
  try {
    const { win_streak } = await API.req(`/api/users/${u.id}`);
    winStreak = win_streak || 0;
  } catch { }
  const movement = u.last_elo_change > 0
    ? { className: 'up', icon: '▲', label: 'Moved up after your last game' }
    : { className: 'down', icon: '▼', label: 'Adjusted after your last game' };
  const streakHtml = winStreak >= 3
    ? `<div class="streak-praise">${inlineIcon('winStreak', `${winStreak}-game win streak — keep it rolling`)}</div>`
    : '';
  view.innerHTML = `
    <section class="hero">
      <h1>${escape(u.username).toUpperCase()}</h1>
      <p>${u.vouched ? '<span class="vouched-tag" title="rated by people they\'ve played">★ vouched</span>' : 'Your profile'}</p>
    </section>
    <div class="card">
      <div class="row">
        <div id="profileMovement">
          ${u.last_elo_change ? `<span class="elo-delta ${movement.className}">${movement.icon}</span><span style="font-size: 11px; font-weight: 700;">${movement.label}</span>` : '<span class="muted" style="font-size: 11px;">No games yet</span>'}
        </div>
        <div class="row" style="gap: 6px;">
          <span class="tag" id="profileWins">W ${u.wins}</span>
          <span class="tag" id="profileLosses">L ${u.losses}</span>
        </div>
      </div>
    </div>
    ${streakHtml}
    ${topTags.length ? `
      <div class="card">
        <h3>How People See You</h3>
        <p class="muted" style="font-size: 12px; margin-bottom: 10px;">${tagCount} tag${tagCount === 1 ? '' : 's'} from ${topTags.length} different ${topTags.length === 1 ? 'category' : 'categories'}. Anonymous — you only see the aggregate.</p>
        <div class="tag-cloud">
          ${topTags.map(t => `<span class="tag-chip ${t.c >= 3 ? 'hot' : ''}">${escape(t.tag)} <span class="tag-count">${t.c}</span></span>`).join('')}
        </div>
      </div>
    ` : ''}
    <div class="card">
      <h3>Recent Games</h3>
      <div id="feedList"><div class="empty"><p>Loading log…</p></div></div>
    </div>
    <div class="card center">
      <button class="btn btn-ghost btn-block" onclick="logout()">${iconText('checkOut', 'Sign Out')}</button>
    </div>
  `;
  loadFeed();
}

async function loadFeed() {
  const el = document.getElementById('feedList');
  const movementEl = document.getElementById('profileMovement');
  const winsEl = document.getElementById('profileWins');
  const lossesEl = document.getElementById('profileLosses');
  try {
    const { matches } = await API.req('/api/feed?limit=15&mine=1');
    if (!matches.length) {
      if (movementEl) movementEl.innerHTML = '<span class="muted" style="font-size: 11px;">No games yet</span>';
      if (winsEl) winsEl.textContent = 'W 0';
      if (lossesEl) lossesEl.textContent = 'L 0';
      el.innerHTML = '<div class="empty"><p>No games yet</p></div>';
      return;
    }
    let wins = 0, losses = 0;
    for (const m of matches) {
      if (m.outcome === 'win') wins++;
      else if (m.outcome === 'loss') losses++;
    }
    if (winsEl) winsEl.textContent = `W ${wins}`;
    if (lossesEl) lossesEl.textContent = `L ${losses}`;
    const header = (wins + losses) ? `
      <div class="record-bar" style="margin-bottom: 14px;">
        <div class="record-cell win"><span class="num">${wins}</span><span class="lbl">Wins</span></div>
        <div class="record-cell loss"><span class="num">${losses}</span><span class="lbl">Losses</span></div>
        <div class="record-cell"><span class="num">${matches.filter(m => m.status === 'finished').length}</span><span class="lbl">Played</span></div>
      </div>
    ` : '';
    el.innerHTML = header + matches.map(m => {
      const mySide = m.my_team_a ? 'a' : (m.my_team_b ? 'b' : null);
      const myTeam = matchTeam(m, mySide || 'a');
      const oppSide = mySide === 'a' ? 'b' : 'a';
      const oppTeam = matchTeam(m, oppSide);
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
            <div class="feed-team you">${teamFlag(myTeam, 'team-flag-feed')}<div class="name">${mySide ? escape(myTeam.name) : '—'}</div></div>
            ${scoreHtml}
            <div class="feed-team opp">${teamFlag(oppTeam, 'team-flag-feed')}<div class="name">${escape(oppTeam.name)}</div></div>
          </div>
          ${m.court ? `<div class="feed-foot">${inlineIcon('courtPin', escape(m.court))}</div>` : ''}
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

// ===== HOME (friends + checkins + plans) =====
async function renderHome() {
  let feed = { checkins_now: [], plans_soon: [], my_plans: [], my_checkin: null, fav_court_ids: [] };
  try { feed = await API.req('/api/home'); } catch (e) { toast(e.message, 'error'); }
  let myTeams = [];
  try { ({ teams: myTeams = [] } = await API.req('/api/my-team')); } catch { }
  let unread = 0;
  try { ({ unread } = await API.req('/api/notifications')); } catch { }
  const now = Math.floor(Date.now() / 1000);
  const checkinRow = (c) => `
    <div class="home-row">
      <div class="avatar">${initial(c.username)}</div>
      <div class="home-info">
        <div class="name">${escape(c.username)}</div>
        <div class="muted">live now · ${escape(c.court_label || '')}</div>
      </div>
      <span class="vis-chip ${c.visibility}">${c.visibility}</span>
    </div>`;
  const planRow = (p) => `
    <div class="home-row">
      <div class="avatar">${initial(p.username)}</div>
      <div class="home-info">
        <div class="name">${escape(p.username)}</div>
        <div class="muted">${fmtTime(p.start_at)} · ${escape(p.court_label || '')}</div>
      </div>
      <span class="vis-chip ${p.visibility}">${p.visibility}</span>
    </div>`;
  const checkinsBlock = feed.checkins_now.length ? `
    <div class="card">
      <h3>At a court right now</h3>
      ${feed.checkins_now.map(checkinRow).join('')}
    </div>` : '';
  const plansBlock = feed.plans_soon.length ? `
    <div class="card">
      <h3>Playing soon</h3>
      ${feed.plans_soon.map(planRow).join('')}
    </div>` : '';
  const myPlansBlock = `
    <div class="card">
      <h3>My plans</h3>
      ${feed.my_plans.length ? feed.my_plans.map(p => `
        <div class="home-row no-avatar">
          <div class="home-info">
            <div class="name">${fmtTime(p.start_at)} · ${escape(p.court_label || '')}</div>
            <div class="muted">${escape(p.visibility)}${p.note ? ' · ' + escape(p.note) : ''}</div>
          </div>
          <button class="btn btn-ghost btn-sm" onclick="cancelPlan(${p.id})">${iconText('calendarCancelled', 'Cancel')}</button>
        </div>`).join('') : '<p class="muted">No plans yet.</p>'}
      <div style="margin-top:10px;">
        <button class="btn btn-primary btn-sm btn-block" onclick="openCreatePlan()">${iconText('planGame', 'Plan a game')}</button>
      </div>
    </div>`;
  const checkinBlock = feed.my_checkin ? `
    <div class="card" style="border:3px solid var(--good);">
      <h3>You're checked in</h3>
      <p>${escape(feed.my_checkin.court_label || '')} · ends ${fmtTime(feed.my_checkin.start_at + feed.my_checkin.duration_minutes * 60)}</p>
      <button class="btn btn-danger btn-sm" onclick="endCheckin(${feed.my_checkin.id})">${iconText('checkOut', 'Check out')}</button>
    </div>` : `
    <div class="card">
      <h3>Check in</h3>
      <button class="btn btn-primary btn-block" onclick="openCheckin()">${iconText('checkInNow', "I'm at a court now")}</button>
    </div>`;
  const myTeamsBlock = myTeams.length ? `
    <div class="card">
      <h3>My teams</h3>
      <div class="team-switcher home-team-switcher">
        ${myTeams.map(t => `
          <button class="team-switch" onclick="state.tab='team'; selectMyTeam(${t.id});">
            ${teamFlag(t, 'team-flag-switch')}
            <span>${escape(t.name)}</span>
            ${t.captain_id === API.user.id ? '<span class="captain-tag">CAPTAIN</span>' : ''}
          </button>
        `).join('')}
      </div>
    </div>` : '';
  const requestsBlock = await renderConnectionRequestsCard('incoming', 3);
  view.innerHTML = `
    <section class="hero">
      <h1>A court is<br/><span class="strike">better when</span><br/>everyone plays.</h1>
      <p>Find your next 3v3 run — right now, or soon.</p>
    </section>
    ${requestsBlock}
    ${myTeamsBlock}
    ${checkinsBlock}
    ${plansBlock}
    ${myPlansBlock}
    ${checkinBlock}
  `;
}

window.openCreatePlan = async () => {
  let court = null;
  try { ({ court } = await resolvedHomeCourt()); } catch (e) { toast(e.message, 'error'); return; }
  if (!court) {
    toast('Pick a home court first', 'error');
    renderHomeCourtPicker();
    return;
  }
  const now = Math.floor(Date.now() / 1000);
  const inOneHour = new Date((now + 3600) * 1000).toISOString().slice(0, 16);
  const inThreeHours = new Date((now + 10800) * 1000).toISOString().slice(0, 16);
  openModal(`
    <h2>Plan a game</h2>
    <form id="planForm">
      <input type="hidden" name="court_id" value="${court.id}" />
      <div class="fixed-choice">
        <span>${icon('courtPin')}</span>
        <div>
          <div class="name">${escape(court.label)}</div>
          <div class="muted">${escape(court.address)}</div>
        </div>
      </div>
      <label>Starts</label>
      <input type="datetime-local" name="start_at" value="${inOneHour}" required />
      <label>Ends</label>
      <input type="datetime-local" name="end_at" value="${inThreeHours}" required />
      <label>Visibility</label>
      <select name="visibility">
        <option value="friends">Friends only</option>
        <option value="public">Public</option>
      </select>
      <label>Note (optional)</label>
      <input name="note" maxlength="200" placeholder="3v3, casual, etc." />
      <div style="margin-top:14px;">
        <button class="btn btn-primary btn-block" type="submit">${iconText('save', 'Save')}</button>
      </div>
    </form>
  `);
  document.getElementById('planForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {
      court_id: parseInt(fd.get('court_id')),
      start_at: Math.floor(new Date(fd.get('start_at')).getTime() / 1000),
      end_at: Math.floor(new Date(fd.get('end_at')).getTime() / 1000),
      visibility: fd.get('visibility'),
      note: fd.get('note') || null
    };
    try {
      await API.req('/api/plans', { method: 'POST', body });
      closeModal();
      toast('Plan saved', 'ok');
      render();
    } catch (err) { toast(err.message, 'error'); }
  };
};

window.cancelPlan = async (id) => {
  if (!confirm('Cancel this plan?')) return;
  try { await API.req(`/api/plans/${id}`, { method: 'DELETE' }); render(); } catch (e) { toast(e.message, 'error'); }
};

window.openCheckin = async (courtId = null) => {
  let court = null;
  try {
    if (courtId) {
      ({ court } = await API.req(`/api/courts/${courtId}`));
    } else {
      ({ court } = await resolvedHomeCourt());
    }
  } catch (e) {
    toast(e.message, 'error');
    return;
  }
  if (!court) {
    toast('Pick a home court first', 'error');
    renderHomeCourtPicker();
    return;
  }
  openModal(`
    <h2>Check in</h2>
    <p class="muted" style="font-size:13px;">Tell your friends you're here. Auto-expires after the duration you pick.</p>
    <form id="checkinForm">
      <input type="hidden" name="court_id" value="${court.id}" />
      <div class="fixed-choice">
        <span>${icon('courtPin')}</span>
        <div>
          <div class="name">${escape(court.label)}</div>
          <div class="muted">${escape(court.address)}</div>
        </div>
      </div>
      <label>Duration (minutes)</label>
      <select name="duration_minutes">
        <option value="30">30</option>
        <option value="60">60</option>
        <option value="90" selected>90</option>
        <option value="120">120</option>
        <option value="180">180</option>
      </select>
      <label>Visibility</label>
      <select name="visibility">
        <option value="friends">Friends only</option>
        <option value="public">Public</option>
      </select>
      <div style="margin-top:14px;">
        <button class="btn btn-primary btn-block" type="submit">${iconText('checkInNow', 'Check in')}</button>
      </div>
    </form>
  `);
  document.getElementById('checkinForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await API.req('/api/checkins', {
        method: 'POST', body: {
          court_id: parseInt(fd.get('court_id')),
          duration_minutes: parseInt(fd.get('duration_minutes')),
          visibility: fd.get('visibility')
        }
      });
      closeModal();
      toast('Checked in', 'ok');
      render();
    } catch (err) { toast(err.message, 'error'); }
  };
};

window.endCheckin = async (id) => {
  try { await API.req(`/api/checkins/${id}/end`, { method: 'POST' }); render(); } catch (e) { toast(e.message, 'error'); }
};

// ===== COURTS =====
function setCourtLocation(position) {
  state.courtLocation = {
    lat: position.coords.latitude,
    lng: position.coords.longitude,
    updatedAt: Math.floor(Date.now() / 1000)
  };
  localStorage.setItem('bb_court_location', JSON.stringify(state.courtLocation));
}

function requestCourtLocation() {
  if (!navigator.geolocation) {
    state.courtLocationStatus = 'unavailable';
    return Promise.resolve(false);
  }
  state.courtLocationStatus = 'loading';
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setCourtLocation(position);
        state.courtLocationStatus = 'ready';
        resolve(true);
      },
      () => {
        state.courtLocationStatus = state.courtLocation ? 'ready' : 'denied';
        resolve(false);
      },
      { enableHighAccuracy: false, timeout: 6000, maximumAge: 10 * 60 * 1000 }
    );
  });
}

function courtLocationCopy() {
  if (state.courtLocation) return 'Nearest first';
  if (state.courtLocationStatus === 'loading') return 'Finding nearby courts...';
  if (state.courtLocationStatus === 'denied') return 'Location off';
  if (state.courtLocationStatus === 'unavailable') return 'Location unavailable';
  return 'Use location';
}

async function loadCourtFallbackCourt() {
  if (state.courtFallbackCourt) return state.courtFallbackCourt;
  let courtId = API.user?.home_court_id || null;
  if (!courtId) {
    try {
      const { team } = await API.req('/api/my-team');
      courtId = team?.home_court_id || null;
    } catch { }
  }
  if (!courtId) return null;
  try {
    const { court } = await API.req(`/api/courts/${courtId}`);
    state.courtFallbackCourt = court;
    return court;
  } catch {
    return null;
  }
}

async function setHomeCourt(courtId, options = {}) {
  try {
    const { user } = await API.req('/api/me/home-court', { method: 'PATCH', body: { court_id: courtId } });
    API.user = API._normalize(user);
    localStorage.setItem('bb_user', JSON.stringify(API.user));
    state.courtFallbackCourt = null;
    toast('Home court saved', 'ok');
    if (options.closeModal) closeModal();
    if (options.render !== false) render();
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function resolvedHomeCourt() {
  const userHomeId = API.user?.home_court_id || null;
  if (userHomeId) {
    const { court } = await API.req(`/api/courts/${userHomeId}`);
    return { court, source: 'user' };
  }
  try {
    const { team } = await API.req('/api/my-team');
    if (team?.home_court_id) {
      const { court } = await API.req(`/api/courts/${team.home_court_id}`);
      return { court, source: 'team' };
    }
  } catch { }
  return { court: null, source: null };
}

function renderCourtBoard(c) {
  const liveRows = c.active_checkins && c.active_checkins.length
    ? c.active_checkins.map(ci => `
        <div class="home-row">
          <div class="avatar">${initial(ci.username)}</div>
          <div class="home-info">
            <div class="name">${escape(ci.username)}</div>
            <div class="muted">live now · ${escape(ci.form || '')}</div>
          </div>
          <span class="vis-chip ${ci.visibility}">${escape(ci.visibility)}</span>
        </div>`).join('')
    : `<div class="court-empty">${icon('checkInNow')}<span>No one checked in right now.</span></div>`;
  const planRows = c.plans_today && c.plans_today.length
    ? c.plans_today.map(p => `
        <div class="home-row">
          <div class="avatar">${initial(p.username)}</div>
          <div class="home-info">
            <div class="name">${escape(p.username)}</div>
            <div class="muted">${fmtTime(p.start_at)} · ${escape(p.form || '')}${p.note ? ` · ${escape(p.note)}` : ''}</div>
          </div>
          <span class="vis-chip ${p.visibility}">${escape(p.visibility)}</span>
        </div>`).join('')
    : `<div class="court-empty">${icon('planGame')}<span>No one has planned to come today.</span></div>`;
  const matchRows = c.matches_today && c.matches_today.length
    ? c.matches_today.map(m => {
      const teamA = matchTeam(m, 'a');
      const teamB = matchTeam(m, 'b');
      return `
        <button class="court-match-row" onclick="state.tab='matches'; closeModal(); render();">
          <span class="court-match-time">${fmtTime(m.play_time)}</span>
          <span class="court-match-teams">
            ${teamFlag(teamA, 'team-flag-tiny')}
            <strong>${escape(m.team_a_name)}</strong>
            <span>vs</span>
            ${teamFlag(teamB, 'team-flag-tiny')}
            <strong>${escape(m.team_b_name)}</strong>
          </span>
          <span class="status-pill ${m.status}">${escape(m.status)}</span>
        </button>`;
    }).join('')
    : `<div class="court-empty">${icon('games')}<span>No matches listed for today.</span></div>`;
  const teamsRows = c.teams && c.teams.length
    ? `<div class="court-team-grid">${c.teams.map(t => `
        <button class="court-team-card" onclick="viewTeam(${t.id})" style="--team-c1:${escape(t.color_primary || '#ff5a1f')};--team-c2:${escape(t.color_secondary || '#1f5fbf')};">
          ${teamFlag(t, 'team-flag-court')}
          <span class="court-team-name">${escape(t.name)}</span>
          <span class="court-team-meta">${inlineIcon('captain', `Captain ${escape(t.captain_name || 'unknown')}`)}</span>
          <span class="court-team-meta">${escape(t.form || formLabel(t.power))} · ${t.matches_here || 0} match${t.matches_here === 1 ? '' : 'es'} here</span>
        </button>`).join('')}</div>`
    : `<div class="court-empty">${icon('team')}<span>No match-active teams here yet.</span></div>`;
  return `
    <div class="court-board">
      <section class="court-section"><h3>Here now</h3>${liveRows}</section>
      <section class="court-section"><h3>Later today</h3>${planRows}</section>
      <section class="court-section"><h3>Matches today</h3>${matchRows}</section>
      <section class="court-section"><h3>Recent teams</h3>${teamsRows}</section>
    </div>
  `;
}

async function renderHomeCourt() {
  try {
    const pageCourtId = state.courtPageId;
    const resolved = pageCourtId
      ? { court: (await API.req(`/api/courts/${pageCourtId}`)).court, source: 'selected' }
      : await resolvedHomeCourt();
    const { court, source } = resolved;
    if (!court) return renderHomeCourtPicker();
    const sourceCopy = source === 'user'
      ? 'Your home court'
      : (source === 'team' ? 'Your team home court' : 'Live board for this court');
    view.innerHTML = `
      <section class="hero">
        <h1>${source === 'selected' ? escape(court.label).toUpperCase() : 'COURT.'}</h1>
        <p>${source === 'selected' ? sourceCopy : `${sourceCopy}. This is also used as your location when GPS is off.`}</p>
      </section>
      <div class="court-list-panel">
        <div class="court-card nearest" onclick="viewCourt(${court.id})">
          <div class="court-thumb-wrap">
            ${court.photos?.[0] ? `<img class="court-thumb" src="/${escape(court.photos[0].file_path)}" alt="" />` : `<div class="court-thumb court-thumb-empty">${icon(court.full_court_count > 0 ? 'fullCourt' : 'halfCourt')}</div>`}
          </div>
          <div class="court-info">
            <div class="court-card-top">
              <div class="court-name">${escape(court.label)}</div>
              <span class="court-distance">${source === 'user' ? 'Home' : (source === 'team' ? 'Team' : 'Court')}</span>
            </div>
            <div class="court-address">${escape(court.address)}</div>
            <div class="court-facts">
              <span>${inlineIcon('fullCourt', `${court.full_court_count} full`)}</span>
              <span>${inlineIcon('halfCourt', `${court.half_court_count} half`)}</span>
              <span>${inlineIcon('team', `${court.teams?.length || 0} teams`)}</span>
              <span>${inlineIcon('forum', `${court.recent_subjects?.length || 0} talks`)}</span>
            </div>
          </div>
        </div>
        <div class="team-actions two">
          <a class="btn btn-dark btn-sm" href="${court.navigate_url}" target="_blank" rel="noopener">${iconText('cityLocation', 'Navigate')}</a>
          <button class="btn btn-primary btn-sm" onclick="openCheckin(${court.id})">${iconText('checkInNow', 'Check in')}</button>
          <button class="btn btn-ghost btn-sm" onclick="state.courtPageId=null; renderHomeCourtPicker()">${iconText('courtPin', 'Change Court')}</button>
        </div>
        ${source === 'team' ? `
          <div style="margin-top: 12px;">
            <button class="btn btn-primary btn-block" onclick="setHomeCourt(${court.id})">${iconText('save', 'Use as my home court')}</button>
          </div>
        ` : ''}
        ${renderCourtBoard(court)}
      </div>
    `;
  } catch (e) {
    view.innerHTML = `<div class="empty"><p>Error</p><p class="sub">${escape(e.message)}</p></div>`;
  }
}

async function renderHomeCourtPicker() {
  view.innerHTML = `
    <section class="hero">
      <h1>PICK YOUR<br/><span class="strike">COURT.</span></h1>
      <p>Everyone needs a home court. If GPS is off, this court becomes your location.</p>
    </section>
    <div class="court-tools">
      <div class="court-search-wrap">
        ${icon('search')}
        <input id="homeCourtSearch" value="${escape(state.courtSearch)}" placeholder="Court, park, or street" />
      </div>
      <button class="court-location-btn ${state.courtLocation ? 'active' : ''}" id="homeCourtLocationBtn" type="button">
        ${iconText(state.courtLocation ? 'cityLocation' : 'courtPin', courtLocationCopy())}
      </button>
    </div>
    <div class="court-list-panel">
      <div class="court-list-head">
        <div>
          <h3>Choose Home Court</h3>
          <p id="homeCourtSortNote">${state.courtLocation ? 'Nearest courts first.' : 'Turn on location for nearest courts, or search by name.'}</p>
        </div>
      </div>
      <div id="homeCourtPickerList">${emptyState('courtPin', 'Loading courts...')}</div>
    </div>
  `;
  const input = document.getElementById('homeCourtSearch');
  const locationBtn = document.getElementById('homeCourtLocationBtn');
  let timer;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    state.courtSearch = input.value;
    timer = setTimeout(loadPickerCourts, 180);
  });
  locationBtn.onclick = async () => {
    locationBtn.disabled = true;
    locationBtn.innerHTML = iconText('cityLocation', 'Locating...');
    await requestCourtLocation();
    locationBtn.disabled = false;
    locationBtn.classList.toggle('active', !!state.courtLocation);
    locationBtn.innerHTML = iconText(state.courtLocation ? 'cityLocation' : 'courtPin', courtLocationCopy());
    await loadPickerCourts();
  };
  if (!state.courtLocation) await requestCourtLocation();
  await loadPickerCourts();

  async function loadPickerCourts() {
    const list = document.getElementById('homeCourtPickerList');
    const params = new URLSearchParams();
    if (state.courtSearch.trim()) params.set('q', state.courtSearch.trim());
    if (state.courtLocation) params.set('near', `${state.courtLocation.lat},${state.courtLocation.lng}`);
    let courts = [];
    try {
      ({ courts } = await API.req(`/api/courts${params.toString() ? `?${params.toString()}` : ''}`));
    } catch (e) {
      list.innerHTML = `<p class="muted">${escape(e.message)}</p>`;
      return;
    }
    if (!courts.length) {
      list.innerHTML = emptyState('search', 'No courts found', 'Try a court, park, or street name.');
      return;
    }
    list.innerHTML = courts.map(c => `
      <div class="home-court-choice">
        <button class="court-card" onclick="viewCourt(${c.id})">
          <div class="court-thumb-wrap">
            ${c.cover_photo ? `<img class="court-thumb" src="/${escape(c.cover_photo)}" alt="" />` : `<div class="court-thumb court-thumb-empty">${icon(c.full_court_count > 0 ? 'fullCourt' : 'halfCourt')}</div>`}
          </div>
          <div class="court-info">
            <div class="court-card-top">
              <div class="court-name">${escape(c.label)}</div>
              ${c.distance_km != null ? `<span class="court-distance">${c.distance_km < 1 ? Math.round(c.distance_km * 1000) + ' m' : c.distance_km + ' km'}</span>` : ''}
            </div>
            <div class="court-address">${escape(c.address)}</div>
            <div class="court-facts">
              <span>${inlineIcon('fullCourt', `${c.full_court_count} full`)}</span>
              <span>${inlineIcon('halfCourt', `${c.half_court_count} half`)}</span>
              <span>${inlineIcon('team', `${c.home_team_count} home`)}</span>
            </div>
          </div>
        </button>
        <button class="btn btn-primary btn-sm btn-block" onclick="setHomeCourt(${c.id})">${iconText('save', 'Set home court')}</button>
      </div>
    `).join('');
  }
}

async function renderCourts() {
  view.innerHTML = `
    <section class="hero">
      <h1>COURTS.</h1>
      <p>Nearby courts first. Search only when you already know the name or street.</p>
    </section>
    <div class="court-tools">
      <div class="court-search-wrap">
        ${icon('search')}
        <input id="courtSearch" value="${escape(state.courtSearch)}" placeholder="Court, park, or street" />
      </div>
      <button
        class="court-location-btn ${state.courtLocation ? 'active' : ''}"
        id="courtLocationBtn"
        type="button"
      >
        ${iconText(state.courtLocation ? 'cityLocation' : 'courtPin', courtLocationCopy())}
      </button>
    </div>
    <div class="court-list-panel">
      <div class="court-list-head">
        <div>
          <h3>${state.courtLocation ? 'Nearest Courts' : 'Courts'}</h3>
          <p id="courtSortNote">${state.courtLocation ? 'Sorted by distance from your current area.' : 'Turn on location to sort this list by distance.'}</p>
        </div>
        <button class="btn btn-ghost btn-sm" onclick="openRegisterCourt()">${iconText('courtPin', 'Add Court')}</button>
      </div>
      <div id="courtsList">${emptyState('courts', state.courtLocation ? 'Loading nearby courts...' : 'Finding your location...')}</div>
    </div>
  `;
  const searchInput = document.getElementById('courtSearch');
  const locationBtn = document.getElementById('courtLocationBtn');
  let timer;
  searchInput.addEventListener('input', () => {
    clearTimeout(timer);
    state.courtSearch = searchInput.value;
    timer = setTimeout(loadCourts, 180);
  });
  locationBtn.onclick = async () => {
    locationBtn.disabled = true;
    locationBtn.innerHTML = iconText('cityLocation', 'Locating...');
    const gotLocation = await requestCourtLocation();
    if (!state.courtLocation) await loadCourtFallbackCourt();
    locationBtn.disabled = false;
    locationBtn.classList.toggle('active', !!state.courtLocation);
    locationBtn.innerHTML = iconText(state.courtLocation ? 'cityLocation' : 'courtPin', courtLocationCopy());
    const note = document.getElementById('courtSortNote');
    if (note) {
      note.textContent = state.courtLocation
        ? 'Sorted by distance from your current area.'
        : (state.courtFallbackCourt ? `Sorted from ${state.courtFallbackCourt.label} because location is off.` : 'Location is off, so the list uses the default court order.');
    }
    if (gotLocation || !state.courtLocation) await loadCourts();
  };

  if (!state.courtLocation) {
    const gotLocation = await requestCourtLocation();
    if (!state.courtLocation) await loadCourtFallbackCourt();
    locationBtn.classList.toggle('active', !!state.courtLocation);
    locationBtn.innerHTML = iconText(state.courtLocation ? 'cityLocation' : 'courtPin', courtLocationCopy());
    const note = document.getElementById('courtSortNote');
    if (note) {
      note.textContent = state.courtLocation
        ? 'Sorted by distance from your current area.'
        : (state.courtFallbackCourt ? `Sorted from ${state.courtFallbackCourt.label} because location is off.` : 'Location is off, so the list uses the default court order.');
    }
    if (gotLocation) {
      const title = document.querySelector('.court-list-head h3');
      if (title) title.textContent = 'Nearest Courts';
    }
  }
  await loadCourts();

  async function loadCourts() {
    const list = document.getElementById('courtsList');
    const params = new URLSearchParams();
    if (state.courtSearch.trim()) params.set('q', state.courtSearch.trim());
    if (state.courtLocation) params.set('near', `${state.courtLocation.lat},${state.courtLocation.lng}`);
    else if (state.courtFallbackCourt) params.set('near', `${state.courtFallbackCourt.latitude},${state.courtFallbackCourt.longitude}`);
    let courts = [];
    try {
      ({ courts } = await API.req(`/api/courts${params.toString() ? `?${params.toString()}` : ''}`));
    } catch (e) {
      list.innerHTML = `<p class="muted">${escape(e.message)}</p>`;
      return;
    }
    if (!courts.length) {
      list.innerHTML = emptyState('search', 'No courts found', 'Try a court, park, or street name.');
      return;
    }
    list.innerHTML = courts.map((c, index) => `
      <button class="court-card ${index === 0 && c.distance_km != null ? 'nearest' : ''}" onclick="viewCourt(${c.id})">
        <div class="court-thumb-wrap">
          ${c.cover_photo ? `<img class="court-thumb" src="/${escape(c.cover_photo)}" alt="" />` : `<div class="court-thumb court-thumb-empty">${icon(c.full_court_count > 0 ? 'fullCourt' : 'halfCourt')}</div>`}
        </div>
        <div class="court-info">
          <div class="court-card-top">
            <div class="court-name">${escape(c.label)}</div>
            ${c.distance_km != null ? `<span class="court-distance">${c.distance_km < 1 ? Math.round(c.distance_km * 1000) + ' m' : c.distance_km + ' km'}</span>` : ''}
          </div>
          <div class="court-address">${escape(c.address)}</div>
          <div class="court-facts">
            <span>${inlineIcon('fullCourt', `${c.full_court_count} full`)}</span>
            <span>${inlineIcon('halfCourt', `${c.half_court_count} half`)}</span>
            <span>${inlineIcon('team', `${c.home_team_count} home`)}</span>
            <span>${inlineIcon('forum', `${c.discussion_count} talks`)}</span>
          </div>
        </div>
      </button>
    `).join('');
  }
}

window.openRegisterCourt = () => {
  openModal(`
    <h2>Register a Court</h2>
    <form id="courtForm">
      <label>Official name (optional)</label>
      <input name="official_name" placeholder="e.g. Kadıköy Park Court" />
      <label>Street label (required)</label>
      <input name="street_label" required placeholder="e.g. Kadıköy basketball court" />
      <label>Address</label>
      <input name="address" required placeholder="e.g. Caferağa Mah." />
      <input name="city" type="hidden" value="" />
      <label>Country</label>
      <input name="country" placeholder="e.g. Türkiye" />
      <div class="row" style="gap:8px;">
        <div style="flex:1;">
          <label>Latitude</label>
          <input name="latitude" type="number" step="any" required placeholder="40.9928" />
        </div>
        <div style="flex:1;">
          <label>Longitude</label>
          <input name="longitude" type="number" step="any" required placeholder="29.0245" />
        </div>
      </div>
      <div class="row" style="gap:8px;">
        <div style="flex:1;">
          <label>Full courts</label>
          <input name="full_court_count" type="number" min="0" value="1" />
        </div>
        <div style="flex:1;">
          <label>Half courts</label>
          <input name="half_court_count" type="number" min="0" value="0" />
        </div>
      </div>
      <label>Notes (optional)</label>
      <textarea name="notes" rows="2" placeholder="Lights until 22:00, ring is loose, etc."></textarea>
      <div style="margin-top:14px;">
        <button class="btn btn-primary btn-block" type="submit">${iconText('save', 'Register')}</button>
      </div>
    </form>
  `);
  document.getElementById('courtForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = Object.fromEntries(fd);
    body.latitude = parseFloat(body.latitude);
    body.longitude = parseFloat(body.longitude);
    try {
      await API.req('/api/courts', { method: 'POST', body });
      closeModal();
      toast('Court registered', 'ok');
      render();
    } catch (err) { toast(err.message, 'error'); }
  };
};

window.viewCourt = async (id) => {
  let data;
  try { data = await API.req(`/api/courts/${id}`); } catch (e) { toast(e.message, 'error'); return; }
  const c = data.court;
  openModal(`
    <h2>${escape(c.label)}</h2>
    <p>${inlineIcon('courtPin', escape(c.address))}</p>
    <p>${inlineIcon('fullCourt', `${c.full_court_count} full · ${c.half_court_count} half`)}</p>
    <div class="team-actions" style="margin-top:14px;">
      <button class="btn btn-primary btn-block" onclick="openCourtPage(${c.id})">${iconText('courts', 'Open court page')}</button>
      <a class="btn btn-dark btn-block" href="${c.navigate_url}" target="_blank" rel="noopener">${iconText('cityLocation', 'Navigate')}</a>
      ${API.user?.home_court_id === c.id ? '' : `<button class="btn btn-primary btn-block" onclick="setHomeCourt(${c.id}, { closeModal: true })">${iconText('save', 'Set as home court')}</button>`}
    </div>
  `);
};

window.openCourtPage = (id) => {
  state.tab = 'homeCourt';
  state.courtPageId = id;
  state.menuOpen = false;
  closeModal();
  render();
  const app = document.querySelector('.app');
  if (app) app.scrollTo({ top: 0, behavior: 'smooth' });
};

window.openStartDiscussion = (courtId) => {
  closeModal();
  openModal(`
    <h2>Start a discussion</h2>
    <form id="subjectForm">
      <label>Title</label>
      <input name="title" required maxlength="200" placeholder="What's the topic?" />
      <label>First message</label>
      <textarea name="body" rows="3" maxlength="5000" required></textarea>
      <input type="hidden" name="court_id" value="${courtId}" />
      <input type="hidden" name="category" value="court_discussion" />
      <div style="margin-top:14px;">
        <button class="btn btn-primary btn-block" type="submit">${iconText('send', 'Post')}</button>
      </div>
    </form>
  `);
  document.getElementById('subjectForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const { id } = await API.req('/api/forum/subjects', { method: 'POST', body: Object.fromEntries(fd) });
      closeModal();
      viewForumSubject(id);
    } catch (err) { toast(err.message, 'error'); }
  };
};

window.openUploadPhoto = (courtId) => {
  closeModal();
  openModal(`
    <h2>Upload a photo</h2>
    <p class="muted" style="font-size:13px;">Paste a small data URL (data:image/...;base64,...) — for prototype use.</p>
    <form id="photoForm">
      <label>Image (data URL)</label>
      <textarea name="data_url" rows="4" required placeholder="data:image/png;base64,..."></textarea>
      <label>Caption (optional)</label>
      <input name="caption" maxlength="200" />
      <div style="margin-top:14px;">
        <button class="btn btn-primary btn-block" type="submit">${iconText('uploadPhoto', 'Upload')}</button>
      </div>
    </form>
  `);
  document.getElementById('photoForm').onsubmit = async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await API.req(`/api/courts/${courtId}/photos`, { method: 'POST', body: Object.fromEntries(fd) });
      closeModal();
      toast('Photo uploaded', 'ok');
    } catch (err) { toast(err.message, 'error'); }
  };
};

// ===== FRIENDS =====
function friendActivityHtml(friend) {
  const checkin = friend.active_checkin;
  const plan = friend.next_plan;
  const checkinLabel = checkin ? (checkin.official_name || checkin.street_label || 'Court') : '';
  const planLabel = plan ? (plan.official_name || plan.street_label || 'Court') : '';
  return `
    <div class="friend-activity-list">
      ${checkin ? `
        <button class="friend-activity" onclick="closeModal(); viewCourt(${checkin.court_id})">
          ${icon('checkInNow')}
          <span>
            <strong>At court now</strong>
            <small>${escape(checkinLabel)}</small>
          </span>
        </button>
      ` : ''}
      ${plan ? `
        <button class="friend-activity" onclick="closeModal(); viewCourt(${plan.court_id})">
          ${icon('planGame')}
          <span>
            <strong>Playing soon</strong>
            <small>${fmtTime(plan.start_at)} · ${escape(planLabel)}</small>
          </span>
        </button>
      ` : ''}
      ${!checkin && !plan ? `<div class="friend-activity empty">${icon('hiddenPrivate')}<span>No shared activity right now.</span></div>` : ''}
    </div>
  `;
}

window.openFriendModal = async (friendId) => {
  try {
    const { friends } = await API.req('/api/friends');
    const friend = friends.find(f => f.user_id === friendId);
    if (!friend) return toast('Friend not found', 'error');
    const status = friendStatusMeta(friend);
    openModal(`
      <div class="team-profile-head">
        <div class="avatar">${initial(friend.username)}</div>
        <div>
          <h2>${escape(friend.username)}</h2>
          <p>${escape(friend.form || '')}</p>
        </div>
      </div>
      <div class="friend-name-row" style="margin-bottom:12px;">
        <span class="friend-status-badge ${status.tone}">${escape(status.badge)}</span>
        <span class="friend-status-note">${escape(status.detail)}</span>
      </div>
      <h3>Activity</h3>
      ${friendActivityHtml(friend)}
      <h3>Settings</h3>
      <div class="friend-preferences friend-preferences-single">
        <button
          class="friend-pref ${friend.i_receive_notifications_from_friend ? 'active' : ''}"
          onclick="toggleFriendFlag(${friend.user_id}, 'receive', ${friend.i_receive_notifications_from_friend ? 'false' : 'true'}, true)"
          aria-pressed="${friend.i_receive_notifications_from_friend ? 'true' : 'false'}"
        >
          <span class="friend-pref-copy">
            <span class="friend-pref-label">${inlineIcon('iGetTheirUpdates', 'I get their updates')}</span>
            <span class="friend-pref-help">Their plans and check-ins come to you.</span>
          </span>
          <span class="friend-pref-value">${friend.i_receive_notifications_from_friend ? 'On' : 'Off'}</span>
        </button>
        <button
          class="friend-pref ${friend.i_send_notifications_to_friend ? 'active' : ''}"
          onclick="toggleFriendFlag(${friend.user_id}, 'send', ${friend.i_send_notifications_to_friend ? 'false' : 'true'}, true)"
          aria-pressed="${friend.i_send_notifications_to_friend ? 'true' : 'false'}"
        >
          <span class="friend-pref-copy">
            <span class="friend-pref-label">${inlineIcon('theyGetMyUpdates', 'They get my updates')}</span>
            <span class="friend-pref-help">Your plans and check-ins can be sent to them.</span>
          </span>
          <span class="friend-pref-value">${friend.i_send_notifications_to_friend ? 'On' : 'Off'}</span>
        </button>
      </div>
      <div class="team-actions two" style="margin-top:14px;">
        <button class="btn btn-primary btn-sm" onclick="messageUser(${friend.user_id}); closeModal();">${iconText('directMessage', 'DM')}</button>
        <button class="btn btn-danger btn-sm" onclick="closeModal(); unfriend(${friend.user_id})">${iconText('removeFriend', 'Remove')}</button>
      </div>
    `);
  } catch (e) { toast(e.message, 'error'); }
};

async function renderFriends() {
  let data = { friends: [] };
  try { data = await API.req('/api/friends'); } catch (e) { toast(e.message, 'error'); }
  view.innerHTML = `
    <section class="hero">
      <h1>FRIENDS.</h1>
      <p>The people you want to hear from.</p>
    </section>
    <div class="card">
      <h3>Add a friend</h3>
      <form id="addFriendForm" class="friend-add-form">
        <input name="username" placeholder="Find player by username…" list="userlist" autocomplete="off" />
        <button class="btn btn-primary btn-sm" type="submit">${iconText('addFriend', 'Add')}</button>
      </form>
    </div>
    <div class="card">
      <h3>${data.friends.length} friend${data.friends.length === 1 ? '' : 's'}</h3>
      ${data.friends.length === 0 ? '<p class="muted">No friends yet. Add someone by username.</p>' :
      `<div class="friend-list">${data.friends.map(f => {
        const status = friendStatusMeta(f);
        return `
          <article class="friend-card">
            <button class="friend-top friend-card-clickable" onclick="openFriendModal(${f.user_id})">
              <div class="avatar">${initial(f.username)}</div>
              <div class="friend-main">
                <div class="friend-name-row">
                  <div class="member-name">${escape(f.username)}</div>
                  <span class="friend-status-badge ${status.tone}">${escape(status.badge)}</span>
                </div>
                <div class="friend-status-note">${escape(status.detail)}</div>
              </div>
            </button>
            <div class="friend-actions">
              <button class="btn btn-ghost btn-sm friend-action-main" onclick="messageUser(${f.user_id})">${iconText('directMessage', 'DM')}</button>
            </div>
          </article>
        `;
      }).join('')}</div>`}
    </div>
  `;
  const input = document.querySelector('#addFriendForm input[name=username]');
  if (input) {
    let timer;
    input.addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        try {
          const { users } = await API.req(`/api/users?q=${encodeURIComponent(input.value)}`);
          const dl = document.getElementById('userlist');
          if (dl) dl.innerHTML = users.map(u => `<option value="${escape(u.username)}"></option>`).join('');
        } catch { }
      }, 200);
    });
  }
  const form = document.getElementById('addFriendForm');
  if (form) form.onsubmit = async (e) => {
    e.preventDefault();
    const username = e.target.username.value.trim();
    if (!username) return;
    try {
      const { users } = await API.req(`/api/users?q=${encodeURIComponent(username)}`);
      const exact = users.find(u => u.username.toLowerCase() === username.toLowerCase());
      if (!exact) return toast('User not found', 'error');
      const r = await API.req('/api/friendships', { method: 'POST', body: { user_id: exact.id } });
      if (r.already_friends) toast(`You and ${username} are already friends`, 'ok');
      else if (r.request_sent) toast(`Friend request sent to ${username}`, 'ok');
      else toast(`Added ${username}`, 'ok');
      render();
    } catch (err) { toast(err.message, 'error'); }
  };
}

window.toggleFriendFlag = async (otherId, flag, value, refreshModal = false) => {
  try {
    await API.req(`/api/friendships/${otherId}`, { method: 'PATCH', body: { flag, value: value ? 1 : 0 } });
    if (refreshModal) return openFriendModal(otherId);
    render();
  } catch (e) {
    toast(e.message, 'error');
    if (refreshModal) return openFriendModal(otherId);
    render();
  }
};

window.unfriend = async (otherId) => {
  if (!confirm('Unfriend this player? Their plans will no longer notify you.')) return;
  try { await API.req(`/api/friendships/${otherId}`, { method: 'DELETE' }); render(); } catch (e) { toast(e.message, 'error'); }
};

// ===== FORUM =====
window.viewForumSubject = (id) => {
  state.openForumSubject = id;
  state.tab = 'forum';
  render();
};

window.closeForumSubject = () => {
  state.openForumSubject = null;
  renderForum();
};

async function renderForumThread(id) {
  view.className = 'chat-view';
  try {
    const { subject: s } = await API.req(`/api/forum/subjects/${id}`);
    view.innerHTML = `
      <section class="chat-panel forum-panel">
        <div class="chat-topbar">
          <button class="btn btn-ghost btn-sm" onclick="closeForumSubject()">${iconText('back', 'Forum')}</button>
        </div>
        <section class="chat-header forum-thread-header">
          <div class="chat-header-main">
            <div class="avatar">${initial(s.author_username)}</div>
            <div>
              <h1>${escape(s.title)}</h1>
              <p>${escape(forumCategoryLabel(s.category))} · ${fmtTime(s.created_at)}</p>
            </div>
          </div>
        </section>
        <div class="chat-stream forum-stream" id="forumStream">
          ${s.messages.length === 0
        ? emptyState('messages', 'No replies yet', 'Start the conversation.')
        : s.messages.map(m => `
              <article class="forum-reply ${m.tombstone ? 'tombstone' : ''}">
                <div class="forum-reply-head">
                  <div class="avatar">${initial(m.author_username)}</div>
                  <div>
                    <div class="forum-reply-author">${escape(m.author_username)}</div>
                    <div class="forum-reply-meta">${fmtTime(m.created_at)}</div>
                  </div>
                </div>
                <div class="forum-reply-body">${escape(m.body)}</div>
              </article>
            `).join('')}
        </div>
        ${s.locked_at
        ? '<div class="chat-locked">This thread is locked.</div>'
        : `<form id="replyForm" class="msg-composer">
              <input name="body" placeholder="Reply…" required maxlength="5000" />
              <button class="btn btn-primary" type="submit">${iconText('send', 'Send')}</button>
            </form>`
      }
      </section>
    `;
    setTimeout(() => {
      const list = document.getElementById('forumStream');
      if (list) list.scrollTop = list.scrollHeight;
    }, 50);
    const form = document.getElementById('replyForm');
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        await API.req(`/api/forum/subjects/${id}/messages`, { method: 'POST', body: { body: form.body.value } });
        renderForumThread(id);
      } catch (err) { toast(err.message, 'error'); }
    };
  } catch (e) { toast(e.message, 'error'); }
}

// ===== NOTIFICATIONS =====
async function renderNotifications() {
  let data = { notifications: [], unread: 0 };
  try { data = await API.req('/api/notifications'); } catch (e) { toast(e.message, 'error'); }
  const incomingRequestsHtml = await renderConnectionRequestsCard('incoming', 100);
  const outgoingRequestsHtml = await renderOutgoingRequestsList();
  const renderRow = (n) => {
    let body = n.body || '';
    if (!body) {
      if (n.kind === 'plan_created') body = `${n.actor_username || 'Someone'} planned a game`;
      else if (n.kind === 'checkin') body = `${n.actor_username || 'Someone'} is at a court`;
      else body = n.kind;
    }
    return `
      <div class="notif-row ${n.read_at ? '' : 'unread'}">
        <div class="notif-icon">${icon(n.read_at ? 'markRead' : 'unread')}</div>
        <div class="home-info">
          <div class="name">${escape(body)}</div>
          <div class="muted">${fmtTime(n.created_at)}</div>
        </div>
        ${n.court_id ? `<button class="btn btn-ghost btn-sm" onclick="closeModal(); viewCourt(${n.court_id});">${iconText('courtPin', 'Court')}</button>` : ''}
      </div>`;
  };
  view.innerHTML = `
    <section class="hero">
      <h1>INBOX.</h1>
      <p>${data.unread} unread alerts.</p>
    </section>
    ${incomingRequestsHtml}
    <div class="card">
      <h3>Activity</h3>
      ${data.notifications.length === 0 ? emptyState('inbox', 'No notifications yet') :
      data.notifications.map(renderRow).join('')}
    </div>
    ${outgoingRequestsHtml}
    ${data.unread > 0 ? `<button class="btn btn-ghost btn-block" onclick="markAllRead()">${iconText('markRead', 'Mark all read')}</button>` : ''}
  `;
}

async function renderOutgoingRequestsList() {
  let data = { requests: [] };
  try { data = await API.req('/api/connection-requests?direction=outgoing'); } catch { }
  if (!data.requests.length) return '';
  return `
    <div class="card">
      <h3>Sent Requests</h3>
      ${data.requests.map(r => `
        <div class="home-row">
          <div class="avatar">${initial(r.recipient_username)}</div>
          ${requestBodyHtml(r, 'outgoing')}
        </div>
      `).join('')}
    </div>
  `;
}

window.markAllRead = async () => {
  try { await API.req('/api/notifications/read-all', { method: 'POST' }); render(); } catch (e) { toast(e.message, 'error'); }
};

// ===== CONNECTION REQUESTS (friend + team apply/invite) =====

function requestKindLabel(kind) {
  if (kind === 'friend') return 'Friend request';
  if (kind === 'team_apply') return 'Team application';
  if (kind === 'team_invite') return 'Team invite';
  return kind;
}

function requestBodyHtml(r, direction) {
  const who = direction === 'outgoing'
    ? `to <strong>${escape(r.recipient_username)}</strong>`
    : `from <strong>${escape(r.requester_username)}</strong>`;
  const team = r.team_name
    ? `${r.kind === 'team_apply' ? 'to join ' : 'invite from '}<strong>${escape(r.team_name)}</strong>`
    : '';
  const note = r.note ? `<div class="muted" style="font-size: 12px; margin-top: 4px;">"${escape(r.note)}"</div>` : '';
  const status = r.status !== 'pending'
    ? `<span class="tag ${r.status === 'approved' ? '' : ''}">${escape(r.status)}</span>`
    : '';
  return `<div class="home-info">
    <div class="name">${requestKindLabel(r.kind)} ${who} ${team}</div>
    <div class="muted">${fmtTime(r.created_at)}</div>
    ${note}
  </div>${status}`;
}

function renderRequestActions(r) {
  if (r.status !== 'pending') return '';
  if (r.recipient_id !== API.user?.id) return '';
  return `
    <div class="row" style="gap: 6px; flex: 0 0 auto;">
      <button class="btn btn-success btn-sm" onclick="approveRequest(${r.id})">${iconText('confirmScore', 'Approve')}</button>
      <button class="btn btn-danger btn-sm" onclick="rejectRequest(${r.id})">${iconText('hiddenPrivate', 'Decline')}</button>
    </div>
  `;
}

window.approveRequest = async (id) => {
  try {
    await API.req(`/api/connection-requests/${id}/approve`, { method: 'POST' });
    toast('Approved', 'ok');
    render();
  } catch (e) { toast(e.message, 'error'); }
};

window.rejectRequest = async (id) => {
  if (!confirm('Decline this request? They cannot send the same one again for 3 days.')) return;
  try {
    await API.req(`/api/connection-requests/${id}/reject`, { method: 'POST' });
    toast('Declined', 'ok');
    render();
  } catch (e) { toast(e.message, 'error'); }
};

async function renderConnectionRequestsCard(direction = 'incoming', limit = 5) {
  let data = { requests: [] };
  try { data = await API.req(`/api/connection-requests?direction=${direction}`); } catch { }
  const pending = data.requests.filter(r => r.status === 'pending');
  if (!pending.length) return '';
  const list = pending.slice(0, limit).map(r => `
    <div class="home-row">
      <div class="avatar">${initial(r.requester_username)}</div>
      ${requestBodyHtml(r, direction)}
      ${renderRequestActions(r)}
    </div>
  `).join('');
  const more = pending.length > limit
    ? `<div style="margin-top: 8px; text-align: center;"><a href="#" onclick="setTab('notifications'); render();">View all in Inbox</a></div>`
    : '';
  return `
    <div class="card">
      <h3>Requests for you (${pending.length})</h3>
      ${list}
      ${more}
    </div>
  `;
}

(async function init() {
  teamFlagObserver.observe(document.body, { childList: true, subtree: true });
  await API.loadStatic();
  if (API.token) {
    try {
      const { user } = await API.req('/api/me');
      API.user = user;
      localStorage.setItem('bb_user', JSON.stringify(user));
    } catch (e) { API.clear(); }
  }
  render();
})();
