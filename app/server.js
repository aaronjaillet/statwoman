'use strict';
/*
 * StatWoman — local football stats server for live broadcasts.
 *   node server.js            (default port 8787)
 * - Tap-entry app:        http://<this-computer>:8787/
 * - Stream Deck buttons:  http://<this-computer>:8787/sd/...   (see /deck)
 * - NewBlue Captivate:    CSV / JSON / TXT files in ./output, rewritten on every play
 * No internet and no npm install required.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');
const E = require('./engine');

const ROOT = __dirname;
// Where the game, Captivate files, logos and headshots live. The StatWoman launcher sets this to
// Documents/StatWoman (same folder the Claude app uses); run directly it is this program folder.
const DATA = process.env.STATWOMAN_DATA ? path.resolve(process.env.STATWOMAN_DATA.replace(/^~(?=$|[\\/])/, require('os').homedir())) : ROOT;
const LAUNCHER = !!process.env.STATWOMAN_DATA;
fs.mkdirSync(DATA, { recursive: true });
function copyMissing(from, to) {
  // first run in a new data folder: bring over the bundled logos, settings and Excel macro without touching anything already there
  try {
    const st = fs.statSync(from);
    if (st.isDirectory()) { fs.mkdirSync(to, { recursive: true }); for (const f of fs.readdirSync(from)) copyMissing(path.join(from, f), path.join(to, f)); }
    else if (!fs.existsSync(to)) fs.copyFileSync(from, to);
  } catch {}
}
if (DATA !== ROOT) for (const f of ['settings.json', 'assets', 'excel']) copyMissing(path.join(ROOT, f), path.join(DATA, f));
const SETTINGS_FILE = path.join(DATA, 'settings.json');

// ---------------------------------------------------------------- version
const VERSION = String((readJSON(path.join(ROOT, 'version.json'), {}) || {}).version || '');
let latestVersion = null, updatedFrom = null, checkLatestNow = async () => {}, lastAsk = 0;
try { const lv = path.join(DATA, 'last_version.txt'), prev = fs.existsSync(lv) ? fs.readFileSync(lv, 'utf8').trim() : ''; if (VERSION && prev && prev !== VERSION) updatedFrom = prev; if (VERSION) fs.writeFileSync(lv, VERSION); } catch {}
const settings = Object.assign({ port: 8787, outputDir: 'output', gamesDir: 'games' }, readJSON(SETTINGS_FILE, {}));
const PORT = Number(process.env.PORT || settings.port);
const OUT = path.resolve(DATA, process.env.OUTPUT_DIR || settings.outputDir);
const GAMES = path.resolve(DATA, settings.gamesDir);
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(GAMES, { recursive: true });

function readJSON(f, dflt) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return dflt; } }

// ---------------------------------------------------------------- game file
const CURRENT = path.join(GAMES, 'current.json');
let game = readJSON(CURRENT, null) || defaultGame();
function defaultGame() {
  const seed = readJSON(path.join(ROOT, 'sample-rosters.json'), null);
  return {
    id: 'game-' + Date.now(),
    created: new Date().toISOString(),
    config: { qlen: 12, sackAsRush: true, kickoffSpot: 40, touchback: 20, openingKicker: 'away' },
    teams: seed ? seed.teams : {
      home: { name: 'Home', abbr: 'HOME', color: '#7a0019', color2: '#ffffff', roster: [] },
      away: { name: 'Away', abbr: 'AWAY', color: '#003a70', color2: '#ffffff', roster: [] },
    },
    plays: [],
    ui: { featured: { mode: 'clear' }, flag: false, rotation: 0, board: 'off', requests: [], notes: { game: '', home: '', away: '' } },
  };
}
for (const side of ['home', 'away']) E.assignIds(game.teams[side]);
let nextId = game.plays.reduce((m, p) => Math.max(m, Number(String(p.id).replace(/\D/g, '')) || 0), 0) + 1;
game.ui = Object.assign({ featured: { mode: 'clear' }, flag: false, rotation: 0, board: 'off', requests: [], notes: { game: '', home: '', away: '' } }, game.ui || {});

let R = E.replay(game);
// a game that was already final before this version (no final time saved): count the 24 hours from now
if (R.state.final && game.ui && !game.ui.finalAt) { game.ui.finalAt = Date.now(); setTimeout(() => save(), 1000); }
let saveTimer = null;
function changed(reason) {
  R = E.replay(game);
  if (R.state.final) { if (!game.ui.finalAt) game.ui.finalAt = Date.now(); } else if (game.ui.finalAt) delete game.ui.finalAt;
  fanCache = null;
  broadcast('state', payload());
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { save(); writeOutputs(); }, 60);
  if (reason) console.log(new Date().toLocaleTimeString(), reason);
}
function save() {
  const tmp = CURRENT + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(game, null, 1));
  fs.renameSync(tmp, CURRENT);
}

// ---------------------------------------------------------------- photos & logos
// Put files in assets/logos/<ABBR>.png and assets/headshots/<ABBR>/<number>.png (jpg/webp also fine)
const ASSETS = path.join(DATA, 'assets');
const IMG_EXT = ['.png', '.jpg', '.jpeg', '.webp', '.svg'];
let assetIndex = { logos: {}, heads: {} };
function scanAssets() {
  const idx = { logos: {}, heads: {} };
  try {
    for (const f of fs.readdirSync(path.join(ASSETS, 'logos'))) {
      const ext = path.extname(f).toLowerCase();
      if (IMG_EXT.includes(ext)) idx.logos[path.basename(f, path.extname(f)).toUpperCase()] = f;
    }
  } catch {}
  try {
    for (const dir of fs.readdirSync(path.join(ASSETS, 'headshots'))) {
      const full = path.join(ASSETS, 'headshots', dir);
      if (!fs.statSync(full).isDirectory()) continue;
      const m = (idx.heads[dir.toUpperCase()] = {});
      for (const f of fs.readdirSync(full)) if (IMG_EXT.includes(path.extname(f).toLowerCase())) m[path.basename(f, path.extname(f)).replace(/^0+(?=\d)/, '')] = dir + '/' + f;
    }
  } catch {}
  assetIndex = idx;
}
scanAssets();
setInterval(scanAssets, 15000).unref();
function logoFor(side) {
  const t = game.teams[side];
  const f = assetIndex.logos[cap(t.abbr)] || assetIndex.logos[side.toUpperCase()];
  return f ? { file: path.join(ASSETS, 'logos', f), url: '/assets/logos/' + encodeURIComponent(f) } : { file: '', url: '' };
}
function photoFor(side, id) {
  const m = assetIndex.heads[cap(game.teams[side].abbr)] || assetIndex.heads[side.toUpperCase()] || {};
  const key = String(id);
  const r = (game.teams[side].roster || []).find(x => E.pidOf(x) === key);
  const last = r && r.name ? r.name.trim().split(/\s+/).pop().toLowerCase() : '';
  const dup = key.includes('~');
  // 2.png, 2-CB.png / 2-2.png for a shared number, or the player's last name (boylan.png)
  const lower = Object.fromEntries(Object.entries(m).map(([k, v]) => [k.toLowerCase(), v]));
  const f = (dup ? lower[key.replace('~', '-').toLowerCase()] : m[key]) || (last && (lower[last] || lower[E.dn(key) + '-' + last])) || (!dup ? null : null);
  return f ? { file: path.join(ASSETS, 'headshots', f), url: '/assets/headshots/' + f.split('/').map(encodeURIComponent).join('/') } : { file: '', url: '' };
}
function photoFilesMap() {
  const out = { home: {}, away: {} };
  for (const side of ['home', 'away']) for (const id of new Set([...(game.teams[side].roster || []).map(E.pidOf), ...Object.keys((R && R.players[side]) || {})])) { const f = photoFor(side, id).file; if (f) out[side][id] = f; }
  return out;
}
function photosMap() {
  const out = { home: {}, away: {} };
  for (const side of ['home', 'away']) {
    const ids = new Set([...(game.teams[side].roster || []).map(E.pidOf), ...Object.keys((R && R.players[side]) || {})]);
    for (const id of ids) { const u = photoFor(side, id).url; if (u) out[side][id] = u; }
  }
  return out;
}

// ---------------------------------------------------------------- helpers
const other = E.other;
const cap = s => String(s || '').toUpperCase();
function sideOf(t) {
  if (t === 'home' || t === 'away') return t;
  if (t === 'offense' || t === 'off') return R.state.phase === 'kickoff' ? other(R.state.kicker) : R.state.poss;
  if (t === 'defense' || t === 'def') return R.state.phase === 'kickoff' ? R.state.kicker : other(R.state.poss);
  if (t && t.toUpperCase() === cap(game.teams.home.abbr)) return 'home';
  if (t && t.toUpperCase() === cap(game.teams.away.abbr)) return 'away';
  return R.state.poss;
}
function rosterEntry(side, num) { return R.roster[side][String(num)] || { num: E.dn(num), name: '', pos: '' }; }
// a number typed on a Stream Deck URL or keypad -> player id (pos= picks among shared numbers)
function resolveNum(side, num, pos) {
  const ros = (game.teams[side].roster || []).filter(r => String(r.num) === String(num));
  if (!ros.length) return String(num);
  if (pos) { const m = ros.find(r => String(r.pos || '').toUpperCase().split(/[\s,/]+/).includes(String(pos).toUpperCase())); if (m) return E.pidOf(m); }
  // no position given: the one who has done the most today
  const act = r => { const p = R.players[side][E.pidOf(r)]; return p ? p.touches + p.rush.att + p.pass.att + p.rec.tgt + p.def.solo + p.def.ast : 0; };
  return E.pidOf(ros.slice().sort((a, b) => act(b) - act(a))[0]);
}
const avg = (a, b) => (b ? (Math.round((a / b) * 10) / 10).toFixed(1) : '0.0');
const ONEPT = v => (Math.round(v * 10) / 10).toString();

// big-number boxes for each category
function boxes(p, cat) {
  const tot = p.def.solo + p.def.ast;
  switch (cat) {
    case 'pass': return [['CMP-ATT', `${p.pass.cmp}-${p.pass.att}`], ['YDS', p.pass.yds], ['TD', p.pass.td], ['INT', p.pass.int]];
    case 'rush': return [['CAR', p.rush.att], ['YDS', p.rush.yds], ['AVG', avg(p.rush.yds, p.rush.att)], ['TD', p.rush.td]];
    case 'rec': return [['REC', p.rec.rec], ['YDS', p.rec.yds], ['AVG', avg(p.rec.yds, p.rec.rec)], ['TD', p.rec.td]];
    case 'def': return [['TKL', tot], ['TFL', ONEPT(p.def.tfl)], ['SACKS', ONEPT(p.def.sk)], ['INT', p.def.int]];
    case 'kick': return [['FG', `${p.kick.fgm}/${p.kick.fga}`], ['LONG', p.kick.fglng], ['PAT', `${p.kick.patm}/${p.kick.pata}`], ['PTS', p.scoring.pts]];
    case 'punt': return [['PUNTS', p.punt.no], ['AVG', avg(p.punt.yds, p.punt.no)], ['LONG', p.punt.lng], ['IN 20', p.punt.in20]];
    case 'kr': return [['KR', p.kr.no], ['YDS', p.kr.yds], ['AVG', avg(p.kr.yds, p.kr.no)], ['TD', p.kr.td]];
    case 'pr': return [['PR', p.pr.no], ['YDS', p.pr.yds], ['AVG', avg(p.pr.yds, p.pr.no)], ['TD', p.pr.td]];
    default: return [];
  }
}

function featuredData() {
  const f = game.ui.featured || { mode: 'clear' };
  const base = { show: 0, mode: f.mode, team: '', team_name: '', team_abbr: '', color: '', color2: '', number: '', name: '', first: '', last: '', pos: '', year: '', ht_wt: '', bio: '', title: '', headline: '', line: '', line2: '', photo: '', photo_url: '', logo: '', logo_url: '', seq: game.ui.featuredSeq || 0 };
  for (let i = 1; i <= 4; i++) { base['label' + i] = ''; base['value' + i] = ''; }
  const T = game.teams;
  if (f.mode === 'player') {
    const side = f.side, num = String(f.num);
    const p = R.players[side][num] || E.blankPlayer();
    const L = E.lines(p);
    const scope = f.scope === 'season' || f.scope === 'last' ? f.scope : '';
    const SS = scope ? seasonBoth()[side] : null, sx = SS && SS.players[num], lp = SS && SS.lastPlayers[num];
    const cat = f.cat && f.cat !== 'auto' ? f.cat : E.primaryCat(scope === 'season' && sx ? sx.p : scope === 'last' && lp ? lp : p) || 'rush';
    const r = rosterEntry(side, num);
    const parts = (r.name || '').trim().split(/\s+/);
    Object.assign(base, {
      show: 1, team: side, team_name: T[side].name, team_abbr: T[side].abbr, color: T[side].color || '',
      number: E.dn(num), player_id: num, name: r.name || `#${E.dn(num)}`, first: parts.length > 1 ? parts.slice(0, -1).join(' ') : parts[0] || '', last: parts.length > 1 ? parts[parts.length - 1] : '',
      pos: r.pos || '', year: r.yr || '', ht_wt: [r.ht, r.wt ? r.wt + ' lbs' : ''].filter(Boolean).join(', '),
      bio: [r.pos, r.yr, r.ht, r.wt ? r.wt + ' lbs' : ''].filter(Boolean).join(' · '),
      color2: T[side].color2 || '#ffffff', photo: photoFor(side, num).file, photo_url: photoFor(side, num).url, logo: logoFor(side).file, logo_url: logoFor(side).url,
      title: `#${E.dn(num)} ${cap(r.name)}`.trim(), headline: E.CAT_LABEL[cat] || '', line: L[cat] || boxes(p, cat).map(b => `${b[1]} ${b[0]}`).join(', '),
      line2: Object.keys(L).filter(k => k !== cat).map(k => L[k]).join('  |  '),
    });
    boxes(p, cat).forEach((b, i) => { base['label' + (i + 1)] = b[0]; base['value' + (i + 1)] = String(b[1]); });
    if (scope) {
      // season / last game: the same lower third, numbers from the games archived before tonight
      let v = null;
      if (scope === 'season') { v = sx ? seasonView(sx, cat) : null; base.headline = sx ? `${E.CAT_LABEL[cat] || ''} ON THE SEASON · ${sx.gp} GAME${sx.gp === 1 ? '' : 'S'}`.trim() : 'ON THE SEASON'; }
      else { const lg = SS.last; v = lp ? { line: E.lines(lp)[cat] || 'No ' + (E.CAT_LABEL[cat] || '').toLowerCase() + ' stats', line2: lg ? `${lg.result} ${lg.us}-${lg.them}` : '', boxes: boxes(lp, cat) } : null; base.headline = lg ? `LAST GAME ${lg.home ? 'VS' : 'AT'} ${cap(lg.opp)}` : 'LAST GAME'; if (!v && lg) v = { line: 'Did not play', line2: `${lg.result} ${lg.us}-${lg.them}`, boxes: [] }; }
      if (!v) v = { line: 'First game of the season', line2: '', boxes: [] };
      Object.assign(base, { line: v.line, line2: v.line2 });
      for (let i = 1; i <= 4; i++) { base['label' + i] = v.boxes[i - 1] ? v.boxes[i - 1][0] : ''; base['value' + i] = v.boxes[i - 1] ? String(v.boxes[i - 1][1]) : ''; }
    }
  } else if (f.mode === 'teamseason') {
    const side = f.side === 'away' ? 'away' : 'home', S = seasonBoth()[side];
    Object.assign(base, { show: 1, team: side, team_name: T[side].name, team_abbr: T[side].abbr, color: T[side].color || '', color2: T[side].color2 || '#ffffff', logo: logoFor(side).file, logo_url: logoFor(side).url, title: cap(T[side].name),
      headline: S.gp ? `ON THE SEASON · ${S.record}` : 'ON THE SEASON', line: S.gp ? `${S.ppg} PPG · ${S.oppg} OPP PPG` : 'First game of the season', line2: S.gp ? `${S.ypg} YDS PER GAME · RUSH ${S.rypg} · PASS ${S.pypg}` : '' });
    (S.gp ? [['RECORD', S.record], ['PPG', S.ppg], ['OPP', S.oppg], ['YPG', S.ypg]] : []).forEach((b, i) => { base['label' + (i + 1)] = b[0]; base['value' + (i + 1)] = String(b[1]); });
  } else if (f.mode === 'drive') {
    const d = R.currentDrive || R.drives[R.drives.length - 1];
    if (d) {
      const secs = d.startClock !== undefined && (d.endClock ?? R.state.clock) !== undefined && d.q === (d.endQ || R.state.q) ? d.startClock - (d.endClock ?? R.state.clock) : null;
      Object.assign(base, { show: 1, team: d.team, team_name: T[d.team].name, team_abbr: T[d.team].abbr, color: T[d.team].color || '', logo: logoFor(d.team).file, logo_url: logoFor(d.team).url, title: `${cap(T[d.team].abbr)} DRIVE`, headline: d.result ? `DRIVE RESULT: ${cap(d.result)}` : 'CURRENT DRIVE', line: `${d.plays} PLAYS, ${d.yds} YDS${secs !== null && secs > 0 ? ', ' + E.fmtClock(secs) : ''}`, line2: `Started at the ${d.startText}` });
      [['PLAYS', d.plays], ['YDS', d.yds], ['TIME', secs !== null && secs > 0 ? E.fmtClock(secs) : '—'], ['START', d.startText]].forEach((b, i) => { base['label' + (i + 1)] = b[0]; base['value' + (i + 1)] = String(b[1]); });
    }
  } else if (f.mode === 'team') {
    const h = R.team.home, a = R.team.away;
    Object.assign(base, { show: 1, title: 'TEAM STATS', headline: `${cap(T.home.abbr)} vs ${cap(T.away.abbr)}`, line: `TOTAL YDS: ${T.home.abbr} ${h.totalYds} - ${T.away.abbr} ${a.totalYds}`, line2: `RUSH ${h.rush.yds}-${a.rush.yds} | PASS ${h.pass.yds}-${a.pass.yds} | 1ST DOWNS ${h.fd.total}-${a.fd.total}` });
    [['TOTAL YDS', `${h.totalYds}-${a.totalYds}`], ['RUSH YDS', `${h.rush.yds}-${a.rush.yds}`], ['PASS YDS', `${h.pass.yds}-${a.pass.yds}`], ['1ST DOWNS', `${h.fd.total}-${a.fd.total}`]].forEach((b, i) => { base['label' + (i + 1)] = b[0]; base['value' + (i + 1)] = String(b[1]); });
  } else if (f.mode === 'text') {
    Object.assign(base, { show: 1, title: f.title || '', headline: f.headline || '', line: f.line || '', line2: f.line2 || '' });
  }
  return base;
}

function scorebug() {
  const s = R.state, T = game.teams;
  const possSide = s.phase === 'kickoff' ? other(s.kicker) : s.poss;
  return {
    home_name: T.home.name, home_abbr: T.home.abbr, home_score: s.score.home, home_to: s.to.home, home_color: T.home.color || '', home_poss: !s.final && possSide === 'home' ? '●' : '',
    home_logo: logoFor('home').file, away_logo: logoFor('away').file, home_logo_url: logoFor('home').url, away_logo_url: logoFor('away').url, home_color2: T.home.color2 || '#ffffff', away_color2: T.away.color2 || '#ffffff',
    away_name: T.away.name, away_abbr: T.away.abbr, away_score: s.score.away, away_to: s.to.away, away_color: T.away.color || '', away_poss: !s.final && possSide === 'away' ? '●' : '',
    quarter: s.final ? 'FINAL' : s.q <= 4 ? ['', '1ST', '2ND', '3RD', '4TH'][s.q] : `OT${s.q > 5 ? s.q - 4 : ''}`,
    quarter_num: s.q, clock: s.final ? '' : s.clockText, down_distance: s.dd, ball_on: s.final ? '' : s.ballOn,
    situation: s.final ? 'FINAL' : s.phase === 'scrimmage' ? `${s.dd} at ${s.ballOn}` : s.dd,
    red_zone: s.redZone ? 'RED ZONE' : '', flag: game.ui.flag ? 'FLAG' : '',
    last_play: (R.log[R.log.length - 1] || {}).desc || '',
    home_to_dots: '●'.repeat(s.to.home) + '○'.repeat(Math.max(0, 3 - s.to.home)),
    away_to_dots: '●'.repeat(s.to.away) + '○'.repeat(Math.max(0, 3 - s.to.away)),
  };
}

const TEAM_ROWS = [
  ['First Downs', t => t.fd.total], ['Rushing (Att-Yds)', t => `${t.rush.att}-${t.rush.yds}`], ['Rushing Yards', t => t.rush.yds],
  ['Passing (C-A-I)', t => `${t.pass.cmp}-${t.pass.att}-${t.pass.int}`], ['Passing Yards', t => t.pass.yds], ['Total Yards', t => t.totalYds],
  ['Total Plays', t => t.plays], ['Yards per Play', t => avg(t.totalYds, t.plays)], ['3rd Down', t => `${t.third.conv}-${t.third.att}`], ['4th Down', t => `${t.fourth.conv}-${t.fourth.att}`],
  ['Penalties-Yds', t => `${t.pen.n}-${t.pen.yds}`], ['Turnovers', t => t.turnovers], ['Fumbles-Lost', t => `${t.fum.n}-${t.fum.lost}`], ['Sacks Allowed', t => t.sacked.n],
  ['Red Zone (TD-FG-Trips)', t => `${t.rz.td}-${t.rz.fg}-${t.rz.trips}`], ['Punts-Avg', t => `${t.punt.no}-${avg(t.punt.yds, t.punt.no)}`], ['Time of Possession', t => E.fmtClock(t.top)],
];
const TEAM_KEYS = ['first_downs', 'rush_att_yds', 'rush_yds', 'pass_cai', 'pass_yds', 'total_yds', 'plays', 'ypp', 'third_down', 'fourth_down', 'penalties', 'turnovers', 'fumbles_lost', 'sacks_allowed', 'red_zone', 'punts_avg', 'top'];

function playerRows(side) {
  const rows = [];
  const nums = new Set([...Object.keys(R.players[side]), ...(game.teams[side].roster || []).map(E.pidOf)]);
  for (const num of [...nums].sort((a, b) => Number(E.dn(a)) - Number(E.dn(b)) || a.localeCompare(b))) {
    const p = R.players[side][num] || E.blankPlayer();
    const r = rosterEntry(side, num);
    const L = E.lines(p);
    rows.push({
      number: E.dn(num), player_id: num, name: r.name || '', pos: r.pos || '', year: r.yr || '', height: r.ht || '', weight: r.wt || '', team: game.teams[side].abbr, photo: photoFor(side, num).file,
      pass_cmp: p.pass.cmp, pass_att: p.pass.att, pass_yds: p.pass.yds, pass_td: p.pass.td, pass_int: p.pass.int, pass_lng: p.pass.lng,
      rush_att: p.rush.att, rush_yds: p.rush.yds, rush_avg: avg(p.rush.yds, p.rush.att), rush_td: p.rush.td, rush_lng: p.rush.lng,
      rec: p.rec.rec, rec_yds: p.rec.yds, rec_td: p.rec.td, rec_lng: p.rec.lng, targets: p.rec.tgt,
      tackles: p.def.solo + p.def.ast, solo: p.def.solo, ast: p.def.ast, tfl: ONEPT(p.def.tfl), sacks: ONEPT(p.def.sk), ints: p.def.int, pbu: p.def.pbu, qbh: p.def.qbh, ff: p.def.ff, fr: p.def.fr,
      fgm: p.kick.fgm, fga: p.kick.fga, patm: p.kick.patm, pata: p.kick.pata, punts: p.punt.no, punt_avg: avg(p.punt.yds, p.punt.no),
      kr: p.kr.no, kr_yds: p.kr.yds, pr: p.pr.no, pr_yds: p.pr.yds, points: p.scoring.pts,
      pass_line: L.pass || '', rush_line: L.rush || '', rec_line: L.rec || '', def_line: L.def || '', kick_line: L.kick || '', punt_line: L.punt || '',
      best_line: L[E.primaryCat(p)] || '',
    });
  }
  return rows;
}

function leadersRow() {
  const row = {};
  for (const side of ['home', 'away']) {
    const L = E.leaders(R, side);
    for (const cat of ['pass', 'rush', 'rec', 'def']) {
      const x = L[cat];
      const r = x ? rosterEntry(side, x.num) : null;
      row[`${side}_${cat}_number`] = x ? E.dn(x.num) : '';
      row[`${side}_${cat}_id`] = x ? x.num : '';
      row[`${side}_${cat}_name`] = x ? (r.name || `#${E.dn(x.num)}`) : '';
      row[`${side}_${cat}_line`] = x ? E.lines(x.p)[cat] || '' : '';
      row[`${side}_${cat}_photo`] = x ? photoFor(side, x.num).file : '';
    }
  }
  return row;
}

// ---------------------------------------------------------------- outputs
function csvCell(v) {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function toCSV(rows, headers) {
  headers = headers || (rows[0] ? Object.keys(rows[0]) : []);
  return [headers.map(csvCell).join(','), ...rows.map(r => headers.map(h => csvCell(r[h])).join(','))].join('\r\n') + '\r\n';
}
function writeOut(name, content) {
  const f = path.join(OUT, name);
  const tmp = f + '.tmp';
  try { fs.writeFileSync(tmp, content); fs.renameSync(tmp, f); }
  catch { try { fs.writeFileSync(f, content); } catch (e) { console.error('Could not write', name, e.message); } try { fs.unlinkSync(tmp); } catch {} }
}
function writeOutputs() {
  const sb = scorebug();
  const fe = featuredData();
  writeOut('scorebug.csv', toCSV([sb]));
  writeOut('featured.csv', toCSV([fe]));
  const h = R.team.home, a = R.team.away;
  writeOut('team_stats.csv', toCSV(TEAM_ROWS.map(([label, f]) => ({ stat: label, home: f(h), away: f(a) })), ['stat', 'home', 'away']));
  const wide = { home_abbr: game.teams.home.abbr, away_abbr: game.teams.away.abbr };
  TEAM_ROWS.forEach(([, f], i) => { wide['home_' + TEAM_KEYS[i]] = f(h); wide['away_' + TEAM_KEYS[i]] = f(a); });
  writeOut('team_stats_wide.csv', toCSV([wide]));
  writeOut('home_players.csv', toCSV(playerRows('home')));
  writeOut('away_players.csv', toCSV(playerRows('away')));
  writeOut('leaders.csv', toCSV([leadersRow()]));
  const d = R.currentDrive || R.drives[R.drives.length - 1];
  writeOut('drive.csv', toCSV([d ? { team: game.teams[d.team].abbr, plays: d.plays, yards: d.yds, start: d.startText, result: d.result || 'In progress', summary: `${d.plays} PLAYS, ${d.yds} YDS` } : { team: '', plays: '', yards: '', start: '', result: '', summary: '' }]));
  writeOut('scoring.csv', toCSV(R.scoring.map(x => ({ quarter: x.q, clock: x.clock, team: game.teams[x.team].abbr, type: x.label, player: x.who, home_score: x.home, away_score: x.away })), ['quarter', 'clock', 'team', 'type', 'player', 'home_score', 'away_score']));
  writeOut('plays.csv', toCSV(R.log.map(l => ({ n: l.i + 1, quarter: l.q, clock: l.clock, offense: game.teams[l.off] ? game.teams[l.off].abbr : '', situation: l.dd, spot: l.spot, description: l.desc, home: l.home, away: l.away })), ['n', 'quarter', 'clock', 'offense', 'situation', 'spot', 'description', 'home', 'away']));
  writeOut('last_play.txt', sb.last_play + '\r\n');
  writeOut('game.json', JSON.stringify({ scorebug: sb, featured: fe, team: R.team, leaders: leadersRow(), drives: R.drives, scoring: R.scoring, home_players: playerRows('home'), away_players: playerRows('away') }, null, 1));
  writeOut('coachstats_import.csv', coachStatsCSV());
}

// ---------------------------------------------------------------- CoachStats export
// One row per Play Entry row; only the hand-entered (input) columns are filled.
const CS_COLS = ['E', 'M', 'N', 'O', 'P', 'Q', 'W', 'X', 'Z', 'AA', 'AB', 'AC', 'AD', 'AE', 'AH', 'AI', 'AL', 'AM', 'AN', 'AO', 'AP', 'AQ', 'AR', 'AS', 'AW', 'AX'];
function numOnly(p) {
  // CoachStats knows jersey numbers only
  const q = JSON.parse(JSON.stringify(p));
  for (const k of ['p1', 'p2', 'int', 'pbu', 'qbh', 'blk']) if (q[k] != null && q[k] !== '') q[k] = E.dn(q[k]);
  for (const k of ['tk', 'sk']) if (Array.isArray(q[k])) q[k] = q[k].map(E.dn);
  if (q.fum) for (const k of ['ff', 'recBy']) if (q.fum[k]) q.fum[k] = E.dn(q.fum[k]);
  return q;
}
function coachStatsCSV() {
  const plays = game.plays;
  const sub = { ...game, plays: [] };
  const rows = [];
  const yl = o => ({ N: Math.round(o) <= 50 ? Math.round(o) : 100 - Math.round(o), M: Math.round(o) > 50 ? '*' : '' });
  const ylRecv = r => ({ v: r <= 50 ? Math.round(r) : 100 - Math.round(r), flag: r > 50 ? '*' : '' });
  const mmss = sec => (sec === null || sec === undefined ? '' : String(Math.floor(sec / 60) * 100 + (sec % 60)));
  const ours = game.config.ourTeam === 'away' ? 'away' : 'home';
  let prevPoss = null;
  let pendingFrac = false;
  let lastPlayRow = null;
  for (const p0 of plays) {
    const p = numOnly(p0);
    const before = E.replay(sub).state;
    sub.plays.push(p0);
    const after = E.replay(sub).state;
    if (p.type === 'endq') { if (lastPlayRow) lastPlayRow.E = after.final ? 'F' : '0'; continue; }
    if (['timeout', 'note', 'spot', 'kickset', 'adjust'].includes(p.type)) continue;
    if (p.type === 'penalty' && p.declined) continue;
    const off = before.phase === 'kickoff' ? before.kicker : before.poss;
    if (prevPoss === null) {
      // each '*' row flips possession in CoachStats; the first one gives the ball to "our" team
      rows.push({ O: '*', E: mmss((game.config.qlen || 12) * 60) });
      if (off !== ours) rows.push({ O: '*' });
    } else if (off !== prevPoss) { const c = E.parseClock(p.clock); rows.push({ O: '*', E: c !== null ? mmss(c) : '' }); }
    prevPoss = off;
    const row = {};
    const tk = (p.tk || []).filter(x => x !== '' && x != null);
    if (p.type === 'kickoff') {
      Object.assign(row, { N: Math.round(before.kickSpot), O: 'kick', P: p.p1 || '', Q: p.p2 || '', W: tk[0] || '', X: tk[1] || '' });
      const land = before.kickSpot + Number(p.dist || 0);
      if (p.result === 'touchback' || land >= 100) row.AE = 0;
      else { const r = ylRecv(100 - land); row.AE = r.v; row.AD = r.flag; }
      if (p.result === 'returned') { const r = ylRecv(Math.min(100, 100 - Math.min(land, 100) + Number(p.ret || 0))); row.AI = r.v; row.AH = r.flag; }
      rows.push(row); lastPlayRow = row; continue; // receiving team's first play adds the '*' row (with its clock)
    }
    const spot = before.phase === 'pat' ? { N: 0, M: '*' } : yl(before.o);
    if (pendingFrac) { spot.N = spot.N + 0.01; pendingFrac = false; }
    Object.assign(row, spot);
    switch (p.type) {
      case 'run': Object.assign(row, { O: 'r', P: p.p1, W: tk[0] || '', X: tk[1] || '' }); break;
      case 'pass':
        if (p.result === 'sack') { const sk = (p.sk || []).filter(Boolean); Object.assign(row, { O: 'r', P: p.p1, Z: sk[0] || '', AA: sk[1] || '' }); }
        else Object.assign(row, { O: 'p', P: p.p1, Q: p.p2 || '', W: tk[0] || '', X: tk[1] || '', AB: p.qbh || '', AC: p.pbu || '', AL: p.result === 'int' ? p.int || '' : '' });
        if (p.result === 'complete' && Number(p.gain) === 0) pendingFrac = true;
        break;
      case 'punt': {
        Object.assign(row, { O: 'punt', P: p.p1, Q: p.result === 'returned' ? p.p2 || '' : '', W: tk[0] || '', X: tk[1] || '', AW: p.blk || '' });
        const land = before.o + Number(p.dist || 0);
        if (p.result === 'touchback' || land >= 100) row.AE = 0;
        else { const r = ylRecv(100 - land); row.AE = r.v; row.AD = r.flag; }
        if (p.result === 'returned') { const r = ylRecv(Math.min(100, 100 - Math.min(land, 100) + Number(p.ret || 0))); row.AI = r.v; row.AH = r.flag; }
        break;
      }
      case 'fg': Object.assign(row, { O: p.result === 'good' ? 'fgg' : 'fgn', P: p.p1, Q: p.dist || (100 - Math.round(before.o) + 17), AW: p.blk || '' }); break;
      case 'pat': Object.assign(row, { O: p.result === 'good' ? 'xpg' : 'xpn', P: p.p1 }); break;
      case 'two': Object.assign(row, { O: p.result === 'good' ? '2g' : '2n', P: p.p1, Q: p.kind === 'pass' ? p.p2 || '' : '' }); break;
      case 'penalty': Object.assign(row, { O: (p.firstDown && (p.team === 'def' || p.team === other(before.poss))) ? 'pena' : 'pen', AX: p.desc || '' }); break;
      default: continue;
    }
    if (p.fum) { if (p.fum.ff) row.AM = p.fum.ff; if (p.fum.lost) row.AN = p.fum.recBy || ''; else if (p.fum.recBy) row.AO = p.fum.recBy; }
    // turnover spots (defense's frame): recovered/intercepted at, returned to
    const lost = (p.type === 'pass' && p.result === 'int') || (p.fum && p.fum.lost);
    if (lost) {
      const g = Number(p.gain || 0);
      const at = before.o + (p.result === 'sack' ? -Math.abs(g) : p.result === 'incomplete' ? 0 : g);
      const d0 = Math.max(0, Math.min(100, 100 - at));
      const d1 = Math.max(0, Math.min(100, d0 + Number((p.type === 'pass' && p.result === 'int' ? p.ret : p.fum && p.fum.ret) || 0)));
      row.AQ = d0 <= 50 ? Math.round(d0) : 100 - Math.round(d0); row.AP = d0 < 50 ? '*' : '';
      row.AS = d1 <= 50 ? Math.round(d1) : 100 - Math.round(d1); row.AR = d1 < 50 ? '*' : '';
    }
    rows.push(row); lastPlayRow = row;
  }
  return toCSV(rows.map(r => { const o = {}; CS_COLS.forEach(c => (o[c] = r[c] === undefined ? '' : r[c])); return o; }), CS_COLS);
}

// ---------------------------------------------------------------- box score text
function boxScore() {
  const T = game.teams, s = R.state;
  const lines = [];
  lines.push(`${T.away.name} ${s.score.away} at ${T.home.name} ${s.score.home}${s.final ? ' (FINAL)' : ''}`);
  lines.push('');
  lines.push(`Score by quarter   1   2   3   4  OT   T`);
  for (const side of ['away', 'home']) lines.push(`${(T[side].abbr + '                ').slice(0, 16)} ${R.team[side].q.map(v => String(v).padStart(3)).join(' ')} ${String(s.score[side]).padStart(3)}`);
  lines.push('');
  lines.push(`${''.padEnd(26)}${T.away.abbr.padStart(10)}${T.home.abbr.padStart(10)}`);
  for (const [label, f] of TEAM_ROWS) lines.push(`${label.padEnd(26)}${String(f(R.team.away)).padStart(10)}${String(f(R.team.home)).padStart(10)}`);
  lines.push('');
  lines.push('SCORING');
  for (const x of R.scoring) lines.push(`Q${x.q} ${x.clock.padStart(5)}  ${T[x.team].abbr}  ${x.label}  ${x.who}   (${T.away.abbr} ${x.away} - ${T.home.abbr} ${x.home})`);
  for (const side of ['away', 'home']) {
    lines.push('', `${cap(T[side].name)} INDIVIDUAL`);
    const rows = playerRows(side);
    const sect = (title, f, fmt) => { const r = rows.filter(f); if (r.length) { lines.push(` ${title}`); r.forEach(x => lines.push(`  #${x.number} ${x.name}: ${fmt(x)}`)); } };
    sect('Passing', x => x.pass_att > 0, x => x.pass_line);
    sect('Rushing', x => x.rush_att > 0, x => x.rush_line);
    sect('Receiving', x => x.rec > 0, x => x.rec_line);
    sect('Defense', x => x.def_line, x => x.def_line);
    sect('Kicking', x => x.kick_line, x => x.kick_line);
    sect('Punting', x => x.punt_line, x => x.punt_line);
  }
  return lines.join('\r\n') + '\r\n';
}

// ---------------------------------------------------------------- live updates (SSE)
const clients = new Set();
function broadcast(event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) { try { res.write(msg); } catch {} }
}
function payload() {
  return {
    game: { id: game.id, config: game.config, teams: game.teams, plays: game.plays, ui: game.ui },
    state: R.state, team: R.team, players: R.players, log: R.log, drives: R.drives, currentDrive: R.currentDrive, scoring: R.scoring,
    featured: featuredData(), scorebug: scorebug(), leaders: leadersRow(), lastTouch: R.lastTouch, lastFeatured: R.lastFeatured,
    outputDir: OUT, launcher: LAUNCHER, version: { current: VERSION, latest: latestVersion, updatedFrom }, addresses: addresses(), photos: photosMap(), photoFiles: photoFilesMap(), logos: { home: logoFor('home').url, away: logoFor('away').url },
    fanLink: Object.assign({}, fan.status, { port: FAN_PORT }), season: seasonBoth(), teamRows: TEAM_ROWS.map(([label, f]) => ({ stat: label, home: f(R.team.home), away: f(R.team.away) })),
  };
}
// ---------------------------------------------------------------- past games, printable box score, fan page
const crypto = require('crypto');
// Run fn with an archived game swapped in for the current one (synchronous, so nothing else runs in between).
function withGame(g, fn) {
  const sg = game, sR = R;
  try {
    game = Object.assign(defaultGame(), g);
    game.ui = Object.assign(defaultGame().ui, g.ui || {});
    for (const side of ['home', 'away']) E.assignIds(game.teams[side]);
    R = E.replay(game);
    return fn();
  } finally { game = sg; R = sR; }
}
// ---------- where finished games are kept: this computer's games folder, plus an optional shared folder
// (Setup › Shared games folder: a Google Drive / OneDrive / iCloud / Dropbox folder every computer syncs).
// Start new game saves the finished game to the shared folder; the game in progress always stays on this computer.
const SHARED_FILE = path.join(DATA, 'shared.json');
let sharedCfg = Object.assign({ dir: '' }, readJSON(SHARED_FILE, {}));
const APP_TAG = 'statwoman';
function sharedDir() { const d = sharedCfg.dir; if (!d) return ''; try { return fs.statSync(d).isDirectory() ? d : ''; } catch { return ''; } }
const NOT_GAMES = new Set(['current.json', 'statwoman-season.json', 'season.json']);
// every archived game file by name (the shared folder wins over a local copy with the same name)
function archiveFiles() {
  const out = new Map();
  for (const dir of [sharedDir(), GAMES].filter(Boolean)) {
    let list = []; try { list = fs.readdirSync(dir); } catch {}
    for (const f of list) if (/\.json$/i.test(f) && !NOT_GAMES.has(f) && !f.startsWith('.') && !out.has(f)) out.set(f, path.join(dir, f));
  }
  return out;
}
function pastGameFile(name) {
  const f = path.basename(String(name || ''));
  if (!/\.json$/i.test(f) || NOT_GAMES.has(f)) return null;
  const fp = archiveFiles().get(f);
  return fp && fs.existsSync(fp) ? fp : null;
}
// cloud folders found on this computer, to suggest in Setup
function cloudFolders() {
  const home = os.homedir(), out = [], add = (label, dir) => { try { if (dir && fs.statSync(dir).isDirectory() && !out.some(x => x.path === dir)) out.push({ label, path: dir }); } catch {} };
  if (process.platform === 'win32') {
    add('OneDrive', process.env.OneDrive); add('OneDrive', process.env.OneDriveConsumer); add('OneDrive (work or school)', process.env.OneDriveCommercial);
    for (const L of 'DEFGHIJKLMNOPQRSTUVWXYZ') add('Google Drive', `${L}:\\My Drive`);
    add('iCloud Drive', path.join(home, 'iCloudDrive')); add('Dropbox', path.join(home, 'Dropbox'));
  } else {
    const cs = path.join(home, 'Library', 'CloudStorage');
    let list = []; try { list = fs.readdirSync(cs); } catch {}
    for (const d of list) {
      if (/^GoogleDrive/i.test(d)) { add('Google Drive', path.join(cs, d, 'My Drive')); add('Google Drive', path.join(cs, d, 'Mon Drive')); }
      else if (/^OneDrive/i.test(d)) add('OneDrive', path.join(cs, d));
      else if (/^Dropbox/i.test(d)) add('Dropbox', path.join(cs, d));
    }
    add('iCloud Drive', path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs')); add('Dropbox', path.join(home, 'Dropbox'));
  }
  return out;
}
function setSharedDir(dir) {
  // accept a path pasted from Explorer's "Copy as path" (in quotes) or with a trailing slash
  dir = String(dir || '').trim().replace(/^["']+|["']+$/g, '').trim().replace(/^~(?=$|[\\/])/, os.homedir()).replace(/(.)[\\/]+$/, '$1');
  if (!dir) { sharedCfg.dir = ''; fs.writeFileSync(SHARED_FILE, JSON.stringify(sharedCfg, null, 1)); return { ok: true }; }
  if (!path.isAbsolute(dir)) return { error: 'Use the full folder path (for example G:\\My Drive\\StatWoman games)' };
  if (path.resolve(dir) === path.resolve(GAMES)) return { error: "That's this computer's own games folder" };
  try { fs.mkdirSync(dir, { recursive: true }); const t = path.join(dir, '.statwoman-test-' + process.pid); fs.writeFileSync(t, 'ok'); fs.rmSync(t, { force: true }); }
  catch (e) { return { error: 'StatWoman can’t save to that folder (' + e.code + ')' }; }
  sharedCfg.dir = dir; fs.writeFileSync(SHARED_FILE, JSON.stringify(sharedCfg, null, 1));
  return { ok: true };
}
function localArchives() { try { return fs.readdirSync(GAMES).filter(f => /\.json$/i.test(f) && !NOT_GAMES.has(f)); } catch { return []; } }
const isLocal = req => /^(::1|127\.|::ffff:127\.)/.test(String(req.socket.remoteAddress || ''));
// ---------- season and last-game stats, built from the games archived by Start new game
// A season is a school year (Aug 1 - Jul 31). Every archived game counts unless it's unticked in Setup › Past games
// (season.json). The game being played now is never included: "on the season" means coming into tonight.
// with a shared games folder, the ticks live there too (statwoman-season.json) so every computer agrees
const seasonFile = () => sharedDir() ? path.join(sharedDir(), 'statwoman-season.json') : path.join(DATA, 'season.json');
let seasonCfg = { excluded: [] };
function refreshSeason() { seasonCfg = Object.assign({ excluded: [] }, readJSON(seasonFile(), {})); }
refreshSeason();
const saveSeason = () => { try { fs.writeFileSync(seasonFile(), JSON.stringify(seasonCfg, null, 1)); } catch {} };
function seasonOf(d) { const t = new Date(d); if (isNaN(t)) return ''; const y = t.getFullYear(), start = t.getMonth() >= 7 ? y : y - 1; return `${start}-${String((start + 1) % 100).padStart(2, '0')}`; }
const abKey = a => String(a || '').trim().toUpperCase();
const nmKey = n => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
// add every number in b into a (nested); "lng" / "fglng" keep the biggest
function addStats(a, b) { for (const k of Object.keys(b)) { const v = b[k]; if (v && typeof v === 'object') addStats(a[k] = a[k] || {}, v); else if (typeof v === 'number') a[k] = /lng$/.test(k) ? Math.max(a[k] || 0, v) : (a[k] || 0) + v; } return a; }
const played = p => p.pass.att || p.rush.att || p.rec.rec || p.rec.tgt || p.def.solo || p.def.ast || p.def.sk || p.def.int || p.def.pbu || p.def.ff || p.def.fr || p.kick.fga || p.kick.pata || p.kick.ko || p.punt.no || p.kr.no || p.pr.no;
const sumCache = new Map();
function gameSummary(f) {
  const fp = pastGameFile(f); if (!fp) return null;
  let mtime; try { mtime = fs.statSync(fp).mtimeMs; } catch { return null; }
  const c = sumCache.get(f); if (c && c.mtime === mtime) return c.sum;
  const g = readPastGame(f); if (!g) return null;
  const sum = withGame(g, () => {
    const side = s => ({ abbr: abKey(game.teams[s].abbr), name: game.teams[s].name, score: R.state.score[s], tot: JSON.parse(JSON.stringify(R.team[s])),
      players: Object.keys(R.players[s]).filter(id => played(R.players[s][id])).map(id => ({ num: E.dn(id), name: rosterEntry(s, id).name || '', p: JSON.parse(JSON.stringify(R.players[s][id])) })) });
    return { file: f, date: g.created || new Date(mtime).toISOString(), final: !!R.state.final, home: side('home'), away: side('away') };
  });
  sumCache.set(f, { mtime, sum });
  return sum;
}
function seasonGames(abbr, season) {
  const A = abKey(abbr); if (!A) return [];
  season = season || seasonOf(game.created || Date.now());
  const files = [...archiveFiles().keys()];
  const out = [];
  for (const f of files) {
    if (seasonCfg.excluded.includes(f)) continue;
    const g = gameSummary(f); if (!g || seasonOf(g.date) !== season) continue;
    const us = g.home.abbr === A ? 'home' : g.away.abbr === A ? 'away' : null; if (!us) continue;
    const them = us === 'home' ? 'away' : 'home';
    out.push({ file: f, date: g.date, home: us === 'home', us: g[us], them: g[them], result: g[us].score > g[them].score ? 'W' : g[us].score < g[them].score ? 'L' : 'T' });
  }
  return out.sort((a, b) => String(a.date).localeCompare(String(b.date)));
}
function findPlayer(list, num, name) {
  const n = E.dn(num), k = nmKey(name);
  return list.find(x => x.num === n && nmKey(x.name) === k) || list.find(x => x.num === n && (!k || !x.name)) || (list.filter(x => x.num === n).length === 1 ? list.find(x => x.num === n) : null);
}
const pg = (v, gp) => gp ? (Math.round(v / gp * 10) / 10).toFixed(1) : '0.0';
// one team's season: record, team per-game, players (totals + games played), last game
let seasonMemo = null;
function seasonBoth() {
  refreshSeason();
  let stamp = ''; try { stamp = [...archiveFiles()].map(([f, fp]) => f + fs.statSync(fp).mtimeMs).join() + JSON.stringify(seasonCfg.excluded) + game.teams.home.abbr + game.teams.away.abbr + seasonOf(game.created) + JSON.stringify([game.teams.home.roster, game.teams.away.roster]); } catch {}
  if (seasonMemo && seasonMemo.stamp === stamp) return seasonMemo.data;
  const data = {};
  for (const side of ['home', 'away']) {
    const games = seasonGames(game.teams[side].abbr), P = new Map();
    const T = { gp: games.length, w: 0, l: 0, t: 0, pf: 0, pa: 0, tot: {} };
    for (const g of games) {
      T[g.result.toLowerCase()]++; T.pf += g.us.score; T.pa += g.them.score; addStats(T.tot, g.us.tot);
      for (const r of g.us.players) { const key = r.num + '|' + nmKey(r.name); const x = P.get(key) || { num: r.num, name: r.name, gp: 0, p: E.blankPlayer() }; x.gp++; addStats(x.p, r.p); P.set(key, x); }
    }
    const players = [...P.values()], lg = games[games.length - 1] || null, t = T.tot;
    const top = (f) => players.map(x => ({ num: x.num, name: x.name, gp: x.gp, total: f(x.p) })).filter(x => x.total > 0).sort((a, b) => b.total - a.total).slice(0, 3).map(x => Object.assign(x, { avg: pg(x.total, x.gp) }));
    data[side] = {
      season: seasonOf(game.created), gp: T.gp, record: `${T.w}-${T.l}${T.t ? '-' + T.t : ''}`, ppg: pg(T.pf, T.gp), oppg: pg(T.pa, T.gp),
      ypg: pg(t.totalYds || 0, T.gp), rypg: pg((t.rush || {}).yds || 0, T.gp), pypg: pg((t.pass || {}).yds || 0, T.gp), topg: pg(t.turnovers || 0, T.gp),
      last: lg ? { opp: lg.them.name, oppAbbr: lg.them.abbr, home: lg.home, result: lg.result, us: lg.us.score, them: lg.them.score, date: lg.date } : null,
      leaders: { pass: top(p => p.pass.yds), rush: top(p => p.rush.yds), rec: top(p => p.rec.yds), def: top(p => p.def.solo + p.def.ast) },
      players: {}, lastPlayers: {},
    };
    for (const id of new Set([...(game.teams[side].roster || []).map(E.pidOf), ...Object.keys(R.players[side])])) {
      const r = rosterEntry(side, id);
      const x = findPlayer(players, id, r.name); if (x) data[side].players[id] = { gp: x.gp, p: x.p };
      if (lg) { const y = findPlayer(lg.us.players, id, r.name); data[side].lastPlayers[id] = y ? y.p : null; }
    }
  }
  seasonMemo = { stamp, data };
  return data;
}
// season lines for the lower third, per category: totals plus per-game
function seasonView(x, cat) {
  const p = x.p, gp = x.gp, tkl = p.def.solo + p.def.ast;
  switch (cat) {
    case 'pass': return { line: `${p.pass.cmp}-${p.pass.att}, ${p.pass.yds} YDS, ${p.pass.td} TD, ${p.pass.int} INT`, line2: `${pg(p.pass.yds, gp)} YARDS PER GAME`, boxes: [['YDS', p.pass.yds], ['TD', p.pass.td], ['INT', p.pass.int], ['YPG', pg(p.pass.yds, gp)]] };
    case 'rush': return { line: `${p.rush.att} CAR, ${p.rush.yds} YDS, ${p.rush.td} TD`, line2: `${avg(p.rush.yds, p.rush.att)} PER CARRY · ${pg(p.rush.yds, gp)} PER GAME`, boxes: [['YDS', p.rush.yds], ['TD', p.rush.td], ['AVG', avg(p.rush.yds, p.rush.att)], ['YPG', pg(p.rush.yds, gp)]] };
    case 'rec': return { line: `${p.rec.rec} REC, ${p.rec.yds} YDS, ${p.rec.td} TD`, line2: `${pg(p.rec.yds, gp)} YARDS PER GAME`, boxes: [['REC', p.rec.rec], ['YDS', p.rec.yds], ['TD', p.rec.td], ['YPG', pg(p.rec.yds, gp)]] };
    case 'def': return { line: `${tkl} TACKLES, ${ONEPT(p.def.tfl)} TFL, ${ONEPT(p.def.sk)} SACKS, ${p.def.int} INT`, line2: `${pg(tkl, gp)} TACKLES PER GAME`, boxes: [['TKL', tkl], ['TFL', ONEPT(p.def.tfl)], ['SACKS', ONEPT(p.def.sk)], ['INT', p.def.int]] };
    default: return { line: (E.lines(p)[cat] || ''), line2: '', boxes: boxes(p, cat) };
  }
}
function readPastGame(name) { const fp = pastGameFile(name); if (!fp) return null; try { const g = JSON.parse(fs.readFileSync(fp, 'utf8')); return g && g.teams && Array.isArray(g.plays) && (!g.app || g.app === APP_TAG) ? g : null; } catch { return null; } }
const pastCache = new Map();
function pastGames() {
  const out = [];
  refreshSeason();
  const all = archiveFiles(), files = [...all.keys()];
  for (const f of files) {
    const fp = all.get(f);
    try {
      const mtime = fs.statSync(fp).mtimeMs, c = pastCache.get(f);
      if (c && c.mtime === mtime) { out.push(c.info); continue; }
      const g = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (!g || !g.teams || !Array.isArray(g.plays) || (g.app && g.app !== APP_TAG)) continue;
      const info = withGame(g, () => ({
        where: fp.startsWith(GAMES) ? 'this computer' : 'shared', file: f, date: g.created || new Date(mtime).toISOString(), plays: g.plays.length,
        away: game.teams.away.name, awayAbbr: game.teams.away.abbr, home: game.teams.home.name, homeAbbr: game.teams.home.abbr,
        awayScore: R.state.score.away, homeScore: R.state.score.home, final: !!R.state.final, status: scorebug().quarter,
      }));
      pastCache.set(f, { mtime, info }); out.push(info);
    } catch {}
  }
  return out.map(x => Object.assign({}, x, { season: seasonOf(x.date), counts: !seasonCfg.excluded.includes(x.file) })).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
function printData() {
  const T = game.teams, s = R.state, sb = scorebug();
  const team = side => ({
    name: T[side].name, abbr: T[side].abbr, color: T[side].color || '#333', logo: logoFor(side).url, score: s.score[side], q: R.team[side].q,
    players: playerRows(side).filter(r => r.pass_att || r.rush_att || r.rec || r.targets || r.tackles || Number(r.sacks) || r.ints || r.pbu || r.ff || r.fr || r.fga || r.pata || r.punts || r.kr || r.pr),
  });
  return {
    away: team('away'), home: team('home'), final: !!s.final, status: s.final ? 'Final' : [sb.quarter, sb.clock].filter(Boolean).join(' · '),
    date: game.created || '', printed: new Date().toISOString(),
    teamRows: TEAM_ROWS.map(([label, f]) => [label, f(R.team.away), f(R.team.home)]),
    scoring: R.scoring.map(x => ({ q: x.q, clock: x.clock, team: T[x.team].abbr, side: x.team, label: x.label, who: x.who, away: x.away, home: x.home })),
  };
}
// What fans see: the scorebug, scoring, team stats, player stats and play-by-play. Never booth notes, player notes,
// announcer requests, settings or anything that can change the game.
let fanCache = null;
function fanData() {
  if (fanCache) return fanCache;
  const T = game.teams, sb = scorebug();
  const pr = side => playerRows(side).map(r => ({ n: r.number, name: r.name, pos: r.pos,
    pass: r.pass_att ? { c: r.pass_cmp, a: r.pass_att, y: r.pass_yds, td: r.pass_td, int: r.pass_int } : null,
    rush: r.rush_att ? { a: r.rush_att, y: r.rush_yds, td: r.rush_td, lng: r.rush_lng } : null,
    rec: r.rec ? { r: r.rec, y: r.rec_yds, td: r.rec_td, lng: r.rec_lng } : null,
    def: r.tackles || Number(r.sacks) || r.ints || r.ff || r.fr || r.pbu ? { t: r.tackles, tfl: r.tfl, sk: r.sacks, int: r.ints, pbu: r.pbu, ff: r.ff, fr: r.fr } : null,
  })).filter(x => x.pass || x.rush || x.rec || x.def);
  const team = side => ({ name: T[side].name, abbr: T[side].abbr, color: T[side].color || '#333', logo: logoFor(side).url ? '/logo/' + side + '?v=' + encodeURIComponent(path.basename(logoFor(side).file)) : '', score: sb[side + '_score'], to: sb[side + '_to'], poss: !!sb[side + '_poss'], q: R.team[side].q, players: pr(side) });
  const data = {
    away: team('away'), home: team('home'), quarter: sb.quarter, clock: sb.clock, final: !!R.state.final, situation: sb.final ? '' : sb.situation, dd: sb.down_distance, ballOn: sb.ball_on, redZone: !!sb.red_zone, flag: !!sb.flag,
    teamStats: TEAM_ROWS.map(([label, f]) => [label, f(R.team.away), f(R.team.home)]),
    scoring: R.scoring.map(x => ({ q: x.q, clock: x.clock, side: x.team, label: x.label, who: x.who, away: x.away, home: x.home })),
    plays: R.log.filter(l => !['note', 'adjust', 'spot', 'kickset'].includes(l.type)).slice(-200).reverse().map(l => ({ q: l.q, clock: l.clock, side: l.off || '', dd: l.dd || '', spot: l.spot || '', desc: l.desc, home: l.home, away: l.away, sc: l.scored ? 1 : 0 })),
  };
  const body = JSON.stringify(data);
  fanCache = { body, etag: '"' + crypto.createHash('sha1').update(body).digest('base64').slice(0, 20) + '"' };
  return fanCache;
}
// After Start new game the fan link keeps showing the game that just ended (final box score) until the new game's
// first play, for up to 24 hours after that final. Found from the archived games (shared folder included).
let prevFinalCache = { at: 0, val: null };
function prevFinal() {
  if (game.plays.length) return null;
  const now = Date.now();
  if (now - prevFinalCache.at < 30000) {
    if (prevFinalCache.val && now - prevFinalCache.val.finalAt >= FAN_KEEP_MS) { prevFinalCache.val = null; fanCache = null; }
    return prevFinalCache.val;
  }
  let best = null;
  for (const [f, fp] of archiveFiles()) {
    try {
      if (now - fs.statSync(fp).mtimeMs > FAN_KEEP_MS + 3600e3) continue;
      const g = JSON.parse(fs.readFileSync(fp, 'utf8'));
      if (!g || !g.teams || !Array.isArray(g.plays) || (g.app && g.app !== APP_TAG)) continue;
      const fa = g.ui && g.ui.finalAt;
      if (!fa || now - fa > FAN_KEEP_MS) continue;
      if (!best || fa > best.finalAt) best = { file: f, finalAt: fa, g };
    } catch {}
  }
  if (best && (!prevFinalCache.val || prevFinalCache.val.file !== best.file)) fanCache = null;
  if (!best && prevFinalCache.val) fanCache = null;
  prevFinalCache = { at: now, val: best };
  return best;
}
function asFanGame(fn) { const pf = prevFinal(); return pf ? withGame(Object.assign({}, pf.g, { ui: Object.assign({}, pf.g.ui) }), () => { game.ui.finalAt = pf.finalAt; return fn(); }) : fn(); }
function sendFanData(req, res) {
  const f = asFanGame(fanData);
  const h = { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', ETag: f.etag, 'X-Now': String(Date.now()), 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'X-Now, ETag' };
  if (req.headers['if-none-match'] === f.etag) { res.writeHead(304, h); return res.end(); }
  res.writeHead(200, h); res.end(f.body);
}
// a small summary for the games home page (one link that lists every game): who's playing, score, quarter, clock
function sendFanSummary(res) { return asFanGame(() => sendFanSummaryNow(res)); }
function sendFanSummaryNow(res) {
  const s = R.state, T = game.teams, sb = scorebug();
  const side = k => ({ name: T[k].name, abbr: T[k].abbr, color: T[k].color || '#333', score: s.score[k], poss: !!sb[k + '_poss'], logo: logoFor(k).url ? '/logo/' + k + '?v=' + encodeURIComponent(path.basename(logoFor(k).file)) : '' });
  const q = s.final ? 'Final' : s.q <= 4 ? ['', '1st', '2nd', '3rd', '4th'][s.q] : 'OT' + (s.q > 5 ? s.q - 4 : '');
  const out = { app: 'statwoman', sport: 'football', started: game.plays.length > 0, final: !!s.final, finalAt: s.final ? game.ui.finalAt || null : null, period: q,
    clock: { text: s.final ? '' : String(sb.clock || '') }, situation: s.final ? '' : String(sb.situation || ''), away: side('away'), home: side('home') };
  res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(out));
}
function sendFanLogo(res, side) { return asFanGame(() => sendFanLogoNow(res, side)); }
function sendFanLogoNow(res, side) {
  const l = (side === 'home' || side === 'away') ? logoFor(side) : null;
  if (!l || !l.file || !fs.existsSync(l.file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(l.file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' });
  res.end(fs.readFileSync(l.file));
}
// The fan-only server: this computer only (127.0.0.1); cloudflared connects to it and gives it a public address.
// PORT + 10 (8797) so it never collides with Courtside Stat Desk (8788/8789) on the same computer.
const FAN_HOME = PORT + 10; // the permanent address's Cloudflare route points here
let FAN_PORT = FAN_HOME;
// The fan link keeps the final box score up for a day after the game, then clears until the next game.
const FAN_KEEP_MS = 24 * 3600 * 1000;
function fanExpired() { return !!(R.state.final && game.ui.finalAt && Date.now() - game.ui.finalAt > FAN_KEEP_MS); }
const NO_GAME_PAGE = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>No game right now</title><style>html,body{margin:0;height:100%;background:#0b0f17;color:#eef2f8;font:16px/1.45 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}main{min-height:100%;display:grid;place-items:center;text-align:center;padding:24px;box-sizing:border-box}h1{font-size:24px;margin:0 0 8px;letter-spacing:.02em}p{color:#8b97ab;margin:0}</style></head><body><main><div><h1>No game right now</h1><p>Check back at game time.</p></div></main></body></html>';
const FAN_FILES = { '/': 'fans.html', '/fans': 'fans.html', '/fonts/fonts.css': 'fonts/fonts.css', '/icons/fans-192.png': 'icons/booth-192.png', '/icons/fans-180.png': 'icons/booth-180.png' };
const fanServer = http.createServer((req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    const p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (fanExpired()) {
      // the game ended more than a day ago: the box score comes down until the next game starts
      if (p === '/fans.json' || p === '/summary.json') { res.writeHead(410, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' }); return res.end('{"gone":true}'); }
      if (p === '/' || p === '/fans') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex' }); return res.end(NO_GAME_PAGE); }
    }
    if (p === '/fans.json') return sendFanData(req, res);
    if (p === '/summary.json') return sendFanSummary(res);
    if (p.startsWith('/logo/')) return sendFanLogo(res, p.slice(6));
    let file = FAN_FILES[p];
    if (!file && /^\/fonts\/[a-z0-9-]+\.woff2$/.test(p)) file = p.slice(1);
    if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const fp = path.join(ROOT, 'public', file);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': file.endsWith('.html') ? 'no-cache' : 'public, max-age=86400', 'X-Robots-Tag': 'noindex' });
    res.end(fs.readFileSync(fp));
  } catch (e) { res.writeHead(500); res.end(); }
});
const fan = require('./fanlink')({ dataDir: DATA, port: () => FAN_PORT, fixedPort: FAN_HOME, log: m => console.log(new Date().toLocaleTimeString(), m) });
fan.onChange(() => broadcast('state', payload()));

function addresses() {
  const list = [];
  for (const ifs of Object.values(os.networkInterfaces())) for (const i of ifs || []) if (i.family === 'IPv4' && !i.internal) list.push(`http://${i.address}:${PORT}`);
  return [`http://localhost:${PORT}`, ...list];
}

// ---------------------------------------------------------------- featured / Stream Deck actions
function setFeatured(f, why) { if (f.mode !== 'clear') game.ui.lastFeatured = f; game.ui.featured = f; game.ui.featuredSeq = (game.ui.featuredSeq || 0) + 1; changed(why || 'featured'); return describeFeatured(); }
const BOARDS = ['off', 'team', 'leaders', 'scoring', 'drive', 'matchup', 'season-home', 'season-away'];
function setBoard(b) { game.ui.board = BOARDS.includes(b) ? b : 'off'; game.ui.boardSeq = (game.ui.boardSeq || 0) + 1; changed('board ' + game.ui.board); return game.ui.board === 'off' ? 'Board cleared' : 'Board: ' + game.ui.board; }
function describeFeatured() {
  const f = featuredData();
  if (!f.show) return 'Graphic cleared';
  return `${f.title || f.headline}: ${f.line}`.slice(0, 120);
}
// ---------- booth requests: any graphic the booth asks for waits in the stats operator's list until it's loaded
const REQ_CAT = { auto: 'Player', pass: 'Passing', rush: 'Rushing', rec: 'Receiving', def: 'Defense', kick: 'Kicking', punt: 'Punting', kr: 'Kick returns', pr: 'Punt returns' };
const LEADER_CAT = { pass: 'passing leader', rush: 'rushing leader', rec: 'receiving leader', def: 'tackles leader' };
const BOARD_NAME = { 'season-home': 'Home season leaders board', 'season-away': 'Away season leaders board', team: 'Team stats board', leaders: 'Game leaders board', scoring: 'Scoring board', drive: 'Drive board', matchup: 'Matchup board' };
function makeRequest(b) {
  const A = s => cap(game.teams[s].abbr);
  const side = b.side === 'away' ? 'away' : 'home';
  const type = b.type || (b.num !== undefined ? 'player' : '');
  const base = { id: 'r' + Date.now() + Math.random().toString(36).slice(2, 5), type, from: String(b.from || 'Booth').slice(0, 30), at: Date.now() };
  if (type === 'player') {
    if (b.num === undefined || b.num === '') return null;
    const r = rosterEntry(side, b.num), cat = REQ_CAT[b.cat] ? b.cat : 'auto', scope = b.scope === 'season' || b.scope === 'last' ? b.scope : '';
    return Object.assign(base, { side, num: String(b.num), cat, scope, key: `p|${side}|${b.num}`, label: `${A(side)} #${E.dn(b.num)} ${r.name || ''}`.trim() + (cat === 'auto' ? '' : ` · ${REQ_CAT[cat]}`) + (scope ? ` · ${scope === 'season' ? 'on the season' : 'last game'}` : '') });
  }
  if (type === 'leader') { const cat = LEADER_CAT[b.cat] ? b.cat : 'rush'; return Object.assign(base, { side, cat, key: `l|${side}|${cat}`, label: `${A(side)} ${LEADER_CAT[cat]}` }); }
  if (type === 'team') return Object.assign(base, { key: 't', label: 'Team stats lower third' });
  if (type === 'drive') return Object.assign(base, { key: 'd', label: 'Current drive lower third' });
  if (type === 'teamseason') return Object.assign(base, { side, key: `ts|${side}`, label: `${A(side)} season (team)` });
  if (type === 'board') { if (!BOARD_NAME[b.board]) return null; return Object.assign(base, { board: b.board, key: `b|${b.board}`, label: /^season-/.test(b.board) ? `${A(b.board.slice(7))} season leaders board` : BOARD_NAME[b.board] }); }
  if (type === 'text') {
    const title = String(b.title || '').slice(0, 60), line = String(b.line || '').slice(0, 120), headline = String(b.headline || '').slice(0, 40);
    if (!title && !line) return null;
    return Object.assign(base, { title, line, headline, key: 'x|' + title + '|' + line, label: `Text: ${title || line}`.slice(0, 70) });
  }
  return null;
}
function loadRequest(r) {
  const t = r.type || 'player';
  if (t === 'player') return setFeatured({ mode: 'player', side: r.side, num: r.num, cat: r.cat || 'auto', scope: r.scope || '' }, 'load request');
  if (t === 'teamseason') return setFeatured({ mode: 'teamseason', side: r.side }, 'load request');
  if (t === 'leader') return featureLeader(r.side, r.cat) || `No ${LEADER_CAT[r.cat] || 'leader'} yet`;
  if (t === 'team') return setFeatured({ mode: 'team' }, 'load request');
  if (t === 'drive') return setFeatured({ mode: 'drive' }, 'load request');
  if (t === 'board') return setBoard(r.board);
  if (t === 'text') return setFeatured({ mode: 'text', title: r.title, headline: r.headline || '', line: r.line, line2: '' }, 'load request');
  return 'Unknown request';
}
function featureLeader(side, cat) {
  const L = E.leaders(R, side)[cat];
  if (!L) return null;
  return setFeatured({ mode: 'player', side, num: L.num, cat }, `feature ${side} ${cat} leader`);
}
function rotationList() {
  const out = [];
  for (const side of [sideOf('offense'), sideOf('defense')]) {
    const L = E.leaders(R, side);
    for (const cat of side === sideOf('offense') ? ['pass', 'rush', 'rec'] : ['def']) if (L[cat]) out.push({ mode: 'player', side, num: L[cat].num, cat });
  }
  out.push({ mode: 'team' });
  return out;
}

function streamDeck(cmd, q) {
  const parts = cmd.split('/').filter(Boolean);
  const [a, b] = parts;
  const team = q.get('team');
  switch (a) {
    case 'status': return `${game.teams.away.abbr} ${R.state.score.away} - ${game.teams.home.abbr} ${R.state.score.home} | Q${R.state.q} ${R.state.clockText} | ${R.state.dd} ${R.state.phase === 'scrimmage' ? R.state.ballOn : ''}`;
    case 'feature': {
      switch (b) {
        case 'last': {
          const lf = R.lastFeatured;
          if (!lf) return 'No player yet';
          return setFeatured({ mode: 'player', side: lf.side, num: lf.num, cat: q.get('scope') ? (q.get('cat') || 'auto') : (q.get('cat') || lf.cat), scope: q.get('scope') || '' }, 'feature last');
        }
        case 'carrier': case 'lastcarrier': {
          const side = sideOf(team || 'offense');
          const num = R.lastTouch[side];
          if (!num) return 'No ball carrier yet';
          return setFeatured({ mode: 'player', side, num, cat: q.get('cat') || 'auto' }, 'feature carrier');
        }
        case 'leader': return featureLeader(sideOf(team || 'offense'), q.get('cat') || 'rush') || 'No leader yet';
        case 'qb': return featureLeader(sideOf(team || 'offense'), 'pass') || 'No passer yet';
        case 'rusher': return featureLeader(sideOf(team || 'offense'), 'rush') || 'No rusher yet';
        case 'receiver': return featureLeader(sideOf(team || 'offense'), 'rec') || 'No receiver yet';
        case 'tackler': case 'defender': return featureLeader(sideOf(team || 'defense'), 'def') || 'No tackles yet';
        case 'player': {
          const num = q.get('num') || q.get('number');
          if (!num) return 'num= required';
          const sd = sideOf(team || 'home');
          return setFeatured({ mode: 'player', side: sd, num: String(num).includes('~') ? String(num) : resolveNum(sd, num, q.get('pos')), cat: q.get('cat') || 'auto', scope: q.get('scope') || '' }, 'feature player');
        }
        case 'drive': return setFeatured({ mode: 'drive' }, 'feature drive');
        case 'team': return setFeatured({ mode: 'team' }, 'feature team');
        case 'teamseason': case 'season': return setFeatured({ mode: 'teamseason', side: sideOf(team || 'home') }, 'feature team season');
        case 'text': return setFeatured({ mode: 'text', title: q.get('title') || '', headline: q.get('headline') || '', line: q.get('line') || '', line2: q.get('line2') || '' }, 'feature text');
        case 'next': {
          const list = rotationList();
          if (!list.length) return 'Nothing to show yet';
          game.ui.rotation = ((game.ui.rotation || 0) + 1) % list.length;
          return setFeatured(list[game.ui.rotation], 'feature next');
        }
        case 'clear': case 'off': return setFeatured({ mode: 'clear' }, 'feature clear');
        default: return 'Unknown feature';
      }
    }
    case 'board': return setBoard(b || q.get('type') || 'off');
    case 'lower': {
      if (b === 'out' || b === 'off') return setFeatured({ mode: 'clear' }, 'lower out');
      if (b === 'in' || b === 'retake') { const f = game.ui.lastFeatured; return f ? setFeatured(f, 'lower retake') : 'Nothing to retake'; }
      return 'Use /sd/lower/out or /sd/lower/in';
    }
    case 'request': {
      const r = (game.ui.requests || [])[0];
      if (!r) return 'No announcer requests';
      game.ui.requests.shift();
      return loadRequest(r);
    }
    case 'undo': {
      const last = R.log[R.log.length - 1];
      const p = game.plays.pop();
      changed('undo');
      return p ? `Undid: ${last ? last.desc : p.type}` : 'Nothing to undo';
    }
    case 'timeout': { addPlay({ type: 'timeout', team: sideOf(team || q.get('t') || 'home') }); return R.log[R.log.length - 1].desc; }
    case 'endq': case 'quarter': { addPlay({ type: 'endq' }); return R.log[R.log.length - 1].desc; }
    case 'flag': {
      const on = q.get('on');
      game.ui.flag = on === null ? !game.ui.flag : on === '1' || on === 'true';
      changed('flag ' + game.ui.flag);
      return game.ui.flag ? 'FLAG ON' : 'Flag off';
    }
    case 'mode': { broadcast('mode', { mode: q.get('type') || b || 'run' }); return `Entry mode: ${q.get('type') || b}`; }
    case 'export': { writeOutputs(); fs.writeFileSync(path.join(OUT, 'boxscore.txt'), boxScore()); return 'Exported to output folder'; }
    default: return 'Unknown command';
  }
}

function addPlay(p) {
  // a play re-sent by a device that lost its connection mid-send is only added once
  if (p.cid) { const dup = game.plays.find(x => x.cid === p.cid); if (dup) return dup; }
  p.id = p.id || 'p' + nextId++;
  if (game.ui.flag && p.type !== 'penalty') { /* keep the flag up until a penalty or explicit clear */ }
  if (p.type === 'penalty') game.ui.flag = false;
  game.plays.push(p);
  changed(`play: ${p.type}`);
  return p;
}

// ---------------------------------------------------------------- HTTP
const MIME = { '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
function send(res, code, body, type = 'application/json') {
  res.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}
function body(req) {
  return new Promise(resolve => {
    let d = '';
    req.on('data', c => (d += c));
    req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); } });
  });
}

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = decodeURIComponent(u.pathname);
  try {
    if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE', 'Access-Control-Allow-Headers': 'Content-Type' }); return res.end(); }
    if (p.startsWith('/sd/')) return send(res, 200, streamDeck(p.slice(4), u.searchParams), 'text/plain; charset=utf-8');
    if (p === '/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
      res.write(`event: state\ndata: ${JSON.stringify(payload())}\n\n`);
      clients.add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 15000);
      req.on('close', () => { clearInterval(ping); clients.delete(res); });
      return;
    }
    if (p === '/api/state') return send(res, 200, payload());
    if (p === '/fans.json') return sendFanData(req, res);
    if (p.startsWith('/logo/')) return sendFanLogo(res, p.slice(6));
    if (p === '/api/fanlink' && req.method === 'GET') return send(res, 200, fan.status);
    if (p === '/api/fanlink' && req.method === 'POST') { const b = await body(req); return send(res, 200, fan.turn(!!b.on)); }
    if (p === '/api/fanlink/permanent' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'Set the permanent address on the StatWoman computer itself' });
      const b = await body(req), r = fan.setPermanent(b.token, b.address); return send(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/print') {
      if (!u.searchParams.get('game')) return send(res, 200, printData());
      const g = readPastGame(u.searchParams.get('game'));
      return g ? send(res, 200, withGame(g, printData)) : send(res, 404, { error: 'That game file was not found' });
    }
    if (p === '/api/pastgames') return send(res, 200, pastGames());
    if (p === '/api/season/count' && req.method === 'POST') {
      const b = await body(req), f = pastGameFile(b.file) ? path.basename(b.file) : null;
      if (!f) return send(res, 404, { error: 'That game file was not found' });
      refreshSeason(); seasonCfg.excluded = seasonCfg.excluded.filter(x => x !== f); if (!b.counts) seasonCfg.excluded.push(f);
      saveSeason(); changed('season games'); return send(res, 200, { ok: true });
    }
    if (p === '/export/pastgame') {
      const fp = pastGameFile(u.searchParams.get('game'));
      if (!fp) return send(res, 404, 'not found', 'text/plain');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${path.basename(fp).replace(/"/g, '')}"` }); return res.end(fs.readFileSync(fp));
    }
    if (p === '/export/pastgame.txt') {
      const g = readPastGame(u.searchParams.get('game'));
      if (!g) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, withGame(g, boxScore), 'text/plain; charset=utf-8');
    }
    if (p === '/export/pastgame-coachstats.csv') {
      const g = readPastGame(u.searchParams.get('game'));
      if (!g) return send(res, 404, 'not found', 'text/plain');
      const out = withGame(g, () => ({ name: `${game.teams.away.abbr}_at_${game.teams.home.abbr}_coachstats.csv`, body: coachStatsCSV() }));
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${out.name.replace(/"/g, '')}"` }); return res.end(out.body);
    }
    if (p === '/api/play' && req.method === 'POST') { const b = await body(req); const pl = addPlay(b.play || b); return send(res, 200, { ok: true, id: pl.id, desc: (R.log[R.log.length - 1] || {}).desc }); }
    if (p.startsWith('/api/play/')) {
      const id = p.split('/')[3];
      const idx = game.plays.findIndex(x => String(x.id) === id);
      if (idx < 0) return send(res, 404, { error: 'not found' });
      if (req.method === 'PUT') { const b = await body(req); game.plays[idx] = Object.assign(b.play || b, { id: game.plays[idx].id }); changed('edit play'); return send(res, 200, { ok: true }); }
      if (req.method === 'DELETE') { game.plays.splice(idx, 1); changed('delete play'); return send(res, 200, { ok: true }); }
      if (req.method === 'POST') { const b = await body(req); const pl = Object.assign(b.play || b, { id: 'p' + nextId++ }); game.plays.splice(idx, 0, pl); changed('insert play'); return send(res, 200, { ok: true, id: pl.id }); }
    }
    if (p === '/api/checkupdate') { if (Date.now() - lastAsk > 60000) { lastAsk = Date.now(); await checkLatestNow(); } return send(res, 200, { current: VERSION, latest: latestVersion }); }
    if (p === '/api/update-now' && req.method === 'POST') {
      // one-click update from the broadcast computer: download the new version, start it, and hand over
      const ip = String(req.socket.remoteAddress || '');
      if (!LAUNCHER || !/^(::1|127\.|::ffff:127\.)/.test(ip)) return send(res, 403, { error: 'Only the broadcast computer can update StatWoman' });
      const os = require('os'), cp = require('child_process');
      const userApp = process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'StatWoman', 'app') : path.join(os.homedir(), 'Library', 'Application Support', 'StatWoman', 'app');
      const resFile = path.join(DATA, 'update_result.txt');
      try { fs.rmSync(resFile, { force: true }); } catch {}
      cp.execFile(process.execPath, [path.join(ROOT, 'update.js'), ROOT, userApp, resFile], { timeout: 90000 }, (err, stdout, stderr) => {
        let dir = ''; try { dir = fs.readFileSync(resFile, 'utf8').trim(); } catch {}
        if (!dir || !fs.existsSync(path.join(dir, 'server.js'))) return send(res, 500, { error: 'Update failed: ' + String(stderr || err || '').slice(-300) });
        const newV = String((readJSON(path.join(dir, 'version.json'), {}) || {}).version || '');
        if (!newV || newV === VERSION) return send(res, 200, { ok: false, message: 'Already on the newest version (' + VERSION + ')' });
        send(res, 200, { ok: true, version: newV });
        try { save(); } catch {}
        console.log('Updating to ' + newV + ': handing over to the new version');
        // free the port first (close live connections), then start the new version and step aside
        let started = false;
        const start = () => {
          if (started) return; started = true;
          const child = cp.spawn(process.execPath, ['server.js'], { cwd: dir, env: process.env, detached: true, stdio: 'ignore', windowsHide: true });
          child.unref();
          setTimeout(() => process.exit(0), 300);
        };
        setTimeout(() => {
          for (const c of clients) { try { c.end(); } catch {} }
          clients.clear && clients.clear();
          server.close(start);
          if (server.closeAllConnections) server.closeAllConnections();
          try { fanServer.close(); if (fanServer.closeAllConnections) fanServer.closeAllConnections(); } catch {}
          setTimeout(start, 2000);
        }, 300);
      });
      return;
    }
    if (p === '/api/quit' && req.method === 'POST') {
      // only the computer running StatWoman can stop it (not the iPads)
      const ip = String(req.socket.remoteAddress || '');
      if (!/^(::1|127\.|::ffff:127\.)/.test(ip)) return send(res, 403, { error: 'Only the broadcast computer can quit StatWoman' });
      send(res, 200, { ok: true }); try { save(); } catch {} console.log('Quit from the app'); setTimeout(() => process.exit(0), 300); return;
    }
    if (p === '/api/undo' && req.method === 'POST') {
      // with an id: undo exactly the play the person saw, even if another device added one since
      const b = await body(req).catch(() => ({}));
      if (b && b.id) { const idx = game.plays.findIndex(x => String(x.id) === String(b.id)); if (idx < 0) return send(res, 409, { error: 'That play was already removed' }); game.plays.splice(idx, 1); }
      else game.plays.pop();
      changed('undo'); return send(res, 200, { ok: true });
    }
    if (p === '/api/feature' && req.method === 'POST') { const b = await body(req); return send(res, 200, { ok: true, text: setFeatured(b, 'feature (app)') }); }
    if (p === '/api/board' && req.method === 'POST') { const b = await body(req); return send(res, 200, { ok: true, text: setBoard(b.board) }); }
    if (p === '/api/request' && req.method === 'POST') {
      const r = makeRequest(await body(req));
      if (!r) return send(res, 200, { ok: false, error: 'Nothing to request' });
      game.ui.requests = (game.ui.requests || []).filter(x => (x.key || `p|${x.side}|${x.num}`) !== r.key);
      game.ui.requests.push(r);
      game.ui.requests = game.ui.requests.slice(-12);
      changed('announcer request');
      return send(res, 200, { ok: true, id: r.id });
    }
    if (p.startsWith('/api/request/') && (req.method === 'DELETE' || req.method === 'POST')) {
      const id = p.split('/')[3];
      const r = (game.ui.requests || []).find(x => x.id === id);
      game.ui.requests = (game.ui.requests || []).filter(x => x.id !== id);
      if (r && req.method === 'POST') return send(res, 200, { ok: true, text: loadRequest(r) });
      changed('dismiss request');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/playernote' && req.method === 'POST') {
      const b = await body(req);
      const side = b.side === 'away' ? 'away' : 'home';
      const ros = game.teams[side].roster || (game.teams[side].roster = []);
      let r = ros.find(x => E.pidOf(x) === String(b.num));
      if (!r) { r = { num: E.dn(b.num), id: String(b.num), name: '', pos: '' }; ros.push(r); }
      r.note = String(b.note || '');
      changed('player note');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/notes' && req.method === 'POST') { const b = await body(req); game.ui.notes = Object.assign(game.ui.notes || {}, b); changed('notes'); return send(res, 200, { ok: true }); }
    if (p === '/api/flag' && req.method === 'POST') { const b = await body(req); game.ui.flag = !!b.on; changed('flag'); return send(res, 200, { ok: true }); }
    if (p === '/api/setup' && req.method === 'POST') {
      const b = await body(req);
      if (b.teams) for (const side of ['home', 'away']) { const old = JSON.parse(JSON.stringify(game.teams[side])); game.teams[side] = Object.assign(game.teams[side], b.teams[side] || {}); E.assignIds(game.teams[side], old); }
      if (b.config) game.config = Object.assign(game.config, b.config);
      scanAssets();
      changed('setup');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/newgame' && req.method === 'POST') {
      const b = await body(req);
      if (game.plays.length) {
        const fname = (new Date().toISOString().slice(0, 10) + '_' + game.teams.away.abbr + '_at_' + game.teams.home.abbr + '_' + Date.now()).replace(/[^A-Za-z0-9_-]/g, '_') + '.json';
        const out = JSON.stringify(Object.assign({ app: APP_TAG }, game), null, 1);
        // the shared folder when there is one (falls back to this computer if it can't be written)
        let saved = false;
        if (sharedDir()) { try { fs.writeFileSync(path.join(sharedDir(), fname), out); saved = true; } catch (e) { console.error('Shared games folder: ' + e.message + ' (saved on this computer instead)'); } }
        if (!saved) fs.writeFileSync(path.join(GAMES, fname), out);
      }
      const keepTeams = b.keepTeams !== false ? JSON.parse(JSON.stringify(game.teams)) : null;
      game = defaultGame();
      if (keepTeams) game.teams = keepTeams;
      if (b.config) game.config = Object.assign(game.config, b.config);
      nextId = 1;
      changed('new game');
      return send(res, 200, { ok: true });
    }
    if (p === '/api/import' && req.method === 'POST') { const b = await body(req); if (b.plays && b.teams) { game = Object.assign(defaultGame(), b); for (const side of ['home', 'away']) E.assignIds(game.teams[side]); nextId = game.plays.length + 1000; changed('import'); return send(res, 200, { ok: true }); } return send(res, 400, { error: 'not a StatWoman game file' }); }
    if (p === '/api/games') return send(res, 200, [...archiveFiles().keys()]);
    if (p === '/api/shared' && req.method === 'GET') return send(res, 200, { dir: sharedCfg.dir, ok: !!sharedDir(), missing: !!sharedCfg.dir && !sharedDir(), suggestions: isLocal(req) ? cloudFolders() : [], local: localArchives().filter(f => !sharedDir() || !fs.existsSync(path.join(sharedDir(), f))).length, here: isLocal(req) });
    if (p === '/api/shared' && req.method === 'POST') {
      if (!isLocal(req)) return send(res, 403, { error: 'Set the shared folder on the StatWoman computer itself' });
      const local = readJSON(path.join(DATA, 'season.json'), {}).excluded || [];
      const r = setSharedDir((await body(req)).dir);
      if (r.ok) { refreshSeason(); if (sharedDir() && local.length) { seasonCfg.excluded = [...new Set([...seasonCfg.excluded, ...local])]; saveSeason(); } changed('shared games folder'); } // keep this computer's unticked games unticked
      return send(res, r.ok ? 200 : 400, r);
    }
    if (p === '/api/shared/copy' && req.method === 'POST') {
      if (!isLocal(req) || !sharedDir()) return send(res, 400, { error: 'No shared folder set' });
      let n = 0; for (const f of localArchives()) { const to = path.join(sharedDir(), f); if (!fs.existsSync(to)) { try { fs.copyFileSync(path.join(GAMES, f), to); n++; } catch {} } }
      changed('copied games to shared folder'); return send(res, 200, { ok: true, copied: n });
    }
    if (p === '/export/coachstats.csv') return send(res, 200, coachStatsCSV(), 'text/csv; charset=utf-8');
    if (p === '/export/boxscore.txt') return send(res, 200, boxScore(), 'text/plain; charset=utf-8');
    if (p === '/export/game.json') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${game.teams.away.abbr}_at_${game.teams.home.abbr}.statwoman.json"` }); return res.end(JSON.stringify(game, null, 1)); }
    if (p.startsWith('/data/')) {
      const f = path.join(OUT, path.basename(p));
      if (!fs.existsSync(f)) return send(res, 404, 'not found', 'text/plain');
      return send(res, 200, fs.readFileSync(f), MIME[path.extname(f)] || 'application/octet-stream');
    }
    if (p.startsWith('/assets/')) {
      const fp = path.join(ASSETS, path.normalize(p.slice(8)).replace(/^(\.\.[/\\])+/, ''));
      if (fp.startsWith(ASSETS) && fs.existsSync(fp) && fs.statSync(fp).isFile()) return send(res, 200, fs.readFileSync(fp), MIME[path.extname(fp).toLowerCase()] || 'application/octet-stream');
      return send(res, 404, 'not found', 'text/plain');
    }
    // static files
    const PAGES = { '/': '/index.html', '/deck': '/deck.html', '/announcer': '/announcer.html', '/booth': '/announcer.html', '/gfx': '/gfx.html', '/fans': '/fans.html', '/print': '/print.html' };
    let file = PAGES[p] || p;
    const fp = path.join(ROOT, 'public', path.normalize(file).replace(/^(\.\.[/\\])+/, ''));
    if (fp.startsWith(path.join(ROOT, 'public')) && fs.existsSync(fp) && fs.statSync(fp).isFile()) return send(res, 200, fs.readFileSync(fp), MIME[path.extname(fp)] || 'application/octet-stream');
    send(res, 404, 'Not found', 'text/plain');
  } catch (e) {
    console.error(e);
    send(res, 500, { error: e.message });
  }
});

if (require.main === module) {
  // look for a newer StatWoman on GitHub now and every 30 minutes (the launcher installs it on the next open)
  checkLatestNow = async () => {
    // GitHub's API answers with the newest version right away; the raw file can lag up to 5 minutes
    for (const [url, headers] of [['https://api.github.com/repos/aaronjaillet/statwoman/contents/app/version.json?ref=main', { Accept: 'application/vnd.github.raw', 'User-Agent': 'StatWoman' }],
                                  ['https://raw.githubusercontent.com/aaronjaillet/statwoman/main/app/version.json', { 'Cache-Control': 'no-cache' }]]) {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(5000), headers });
        if (!r.ok) continue;
        const v = String((await r.json()).version || '');
        if (v) { if (v !== latestVersion) { latestVersion = v; broadcast('state', payload()); } return; }
      } catch {}
    }
  };
  setTimeout(checkLatestNow, 1500).unref(); setInterval(checkLatestNow, 5 * 60 * 1000).unref();
  // after a one-click update the old copy is still closing: wait for the port instead of failing
  let listenTries = 0;
  server.on('error', e => { if (e.code === 'EADDRINUSE' && listenTries++ < 40) setTimeout(() => server.listen(PORT, '0.0.0.0'), 250); else { console.error(e.message); process.exit(1); } });
  // the fan page server: retry while an old copy still holds the port after an update; if another program has it, use any free port
  let fanTries = 0;
  fanServer.on('error', e => {
    if (e.code === 'EADDRINUSE' && fanTries++ < 40) return setTimeout(() => fanServer.listen(FAN_PORT, '127.0.0.1'), 250);
    if (e.code === 'EADDRINUSE' && FAN_PORT !== 0) { console.error('Fan page server: port ' + FAN_PORT + ' is busy, using another one'); FAN_PORT = 0; fanTries = 0; return fanServer.listen(0, '127.0.0.1'); }
    console.error('Fan page server: ' + e.message);
  });
  // On another port, the permanent fan address (wired to FAN_HOME in Cloudflare) gives fans "Bad gateway",
  // so every 5 seconds check whether our own port is free again and move back to it.
  let backTimer = null;
  const tryBack = () => {
    const probe = require('net').createServer();
    probe.once('error', () => {});
    probe.listen(FAN_HOME, '127.0.0.1', () => probe.close(() => {
      if (FAN_PORT === FAN_HOME) return;
      console.log('   Fan page server: port ' + FAN_HOME + ' is free again, moving back');
      fanServer.close(); if (fanServer.closeAllConnections) fanServer.closeAllConnections();
      FAN_PORT = FAN_HOME; fanTries = 0; fanServer.listen(FAN_HOME, '127.0.0.1');
    }));
  };
  fanServer.on('listening', () => {
    FAN_PORT = fanServer.address().port; console.log('   Fan page server on 127.0.0.1:' + FAN_PORT);
    clearInterval(backTimer); if (FAN_PORT !== FAN_HOME) { backTimer = setInterval(tryBack, 5000); backTimer.unref(); }
    fan.resume();
  });
  fanServer.listen(FAN_PORT, '127.0.0.1');
  server.listen(PORT, '0.0.0.0', () => {
    writeOutputs();
    if (VERSION) console.log('\n  StatWoman ' + VERSION + (updatedFrom ? ' (updated from ' + updatedFrom + ')' : ''));
    console.log('\n  StatWoman is running.');
    const lan = addresses().filter(a => !/localhost/.test(a));
    console.log(`   On this computer:  ${addresses()[0]}/   (press Share for QR codes)`);
    for (const a of lan) console.log(`   iPad stats entry:  ${a}/\n   Announcer booth:   ${a}/booth`);
    if (!lan.length) console.log('   (Not on a network yet: join the press box Wi-Fi so the iPad and announcers can connect.)');
    console.log(`   Stream Deck: ${addresses()[0]}/deck   (button URLs)`);
    console.log(`   NewBlue output folder: ${OUT}\n`);
  });
}

module.exports = { server, streamDeck, addPlay, coachStatsCSV, boxScore, featuredData, scorebug, payload, writeOutputs, _game: () => game };
