'use strict';
/*
 * StatWoman football engine.
 * The game is stored as an ordered list of plays. Every stat, the score,
 * down & distance, drives and the play-by-play are rebuilt by replaying that
 * list, so undo / edit / delete of ANY play is always exact.
 *
 * Field model: `o` = yards from the OFFENSE's own goal line (0..100).
 */

const ORD = ['', '1st', '2nd', '3rd', '4th'];
const other = t => (t === 'home' ? 'away' : 'home');
const n = v => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? 0 : Number(v));
const has = v => v !== '' && v !== null && v !== undefined;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// Player ids: a player's id is their jersey number, unless a teammate wears the same
// number; then it is number~POSITION (or number~2, ~3...). dn() turns an id back into the number.
const dn = id => String(id ?? '').split('~')[0];
const pidOf = r => String(r.id || r.num);
function assignIds(team, oldTeam) {
  const ros = team.roster || [];
  const old = (oldTeam && oldTeam.roster) || [];
  // carry ids over from the previous roster (same number and name)
  for (const r of ros) {
    r.num = String(r.num).trim();
    if (!r.id) { const o = old.find(x => String(x.num) === r.num && (x.name || '').trim().toLowerCase() === (r.name || '').trim().toLowerCase() && x.id); if (o) r.id = o.id; }
  }
  const byNum = {};
  ros.forEach(r => (byNum[r.num] = byNum[r.num] || []).push(r));
  for (const [num, group] of Object.entries(byNum)) {
    if (group.length === 1) { const r = group[0]; if (!r.id || (r.id !== num && !String(r.id).startsWith(num + '~'))) r.id = num; continue; }
    const used = new Set();
    // keep ids already in use and unique
    for (const r of group) if (r.id && dn(r.id) === num && !used.has(r.id)) used.add(r.id); else r.id = '';
    for (const r of group) {
      if (r.id) continue;
      const pos = String(r.pos || '').toUpperCase().split(/[\s,/]+/).filter(Boolean)[0] || '';
      let id = !used.has(num) ? num : pos && !used.has(num + '~' + pos) ? num + '~' + pos : '';
      for (let k = 2; !id; k++) if (!used.has(num + '~' + k)) id = num + '~' + k;
      r.id = id; used.add(id);
    }
  }
  return team;
}

function blankPlayer() {
  return {
    rush: { att: 0, yds: 0, td: 0, lng: 0, fum: 0 },
    pass: { cmp: 0, att: 0, yds: 0, td: 0, int: 0, lng: 0, sk: 0, skyds: 0 },
    rec: { rec: 0, yds: 0, td: 0, lng: 0, tgt: 0 },
    def: { solo: 0, ast: 0, tfl: 0, tflyds: 0, sk: 0, skyds: 0, int: 0, intyds: 0, pbu: 0, qbh: 0, ff: 0, fr: 0, td: 0 },
    kick: { fgm: 0, fga: 0, fglng: 0, patm: 0, pata: 0, ko: 0, koyds: 0, tb: 0 },
    punt: { no: 0, yds: 0, lng: 0, in20: 0, tb: 0 },
    kr: { no: 0, yds: 0, td: 0, lng: 0 },
    pr: { no: 0, yds: 0, td: 0, lng: 0 },
    scoring: { td: 0, two: 0, pts: 0 },
    touches: 0,
  };
}

function blankTeam() {
  return {
    fd: { rush: 0, pass: 0, pen: 0, total: 0 },
    rush: { att: 0, yds: 0, td: 0 },
    pass: { cmp: 0, att: 0, yds: 0, td: 0, int: 0 },
    sacked: { n: 0, yds: 0 },
    plays: 0, totalYds: 0,
    pen: { n: 0, yds: 0 },
    fum: { n: 0, lost: 0 },
    turnovers: 0,
    third: { att: 0, conv: 0 }, fourth: { att: 0, conv: 0 },
    top: 0,
    rz: { trips: 0, td: 0, fg: 0 },
    punt: { no: 0, yds: 0 }, kr: { no: 0, yds: 0 }, pr: { no: 0, yds: 0 },
    q: [0, 0, 0, 0, 0],
    def: { tkl: 0, sk: 0, tfl: 0, int: 0 },
  };
}

function parseClock(c) {
  if (!has(c)) return null;
  const s = String(c).replace(/[^0-9]/g, '');
  if (!s) return null;
  const mm = s.length > 2 ? Number(s.slice(0, -2)) : 0;
  const ss = Number(s.slice(-2));
  return mm * 60 + ss;
}
const fmtClock = sec => (sec === null || sec === undefined ? '' : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);

function replay(game) {
  const cfg = Object.assign({ qlen: 12, sackAsRush: true, kickoffSpot: 40, touchback: 20, openingKicker: 'away' }, game.config || {});
  const teams = game.teams;
  const roster = { home: {}, away: {} };
  for (const side of ['home', 'away']) for (const p of (teams[side].roster || [])) roster[side][pidOf(p)] = p;

  const players = { home: {}, away: {} };
  const team = { home: blankTeam(), away: blankTeam() };
  const P = (side, num) => {
    if (!has(num)) return blankPlayer(); // unknown player: stats still count for the team
    const k = String(num);
    return players[side][k] || (players[side][k] = blankPlayer());
  };
  const abbr = side => teams[side].abbr || side.toUpperCase();
  const nm = (side, num) => {
    if (!has(num)) return '';
    const r = roster[side][String(num)];
    return r && r.name ? `#${r.num} ${r.name}` : `#${dn(num)}`;
  };
  const spotText = (side, o) => {
    o = Math.round(o);
    if (o === 50) return '50';
    return o < 50 ? `${abbr(side)} ${o}` : `${abbr(other(side))} ${100 - o}`;
  };

  const s = {
    q: 1, clock: cfg.qlen * 60, poss: cfg.openingKicker, o: 35, down: 1, togo: 10,
    phase: 'kickoff', kicker: cfg.openingKicker, kickSpot: cfg.kickoffSpot,
    score: { home: 0, away: 0 }, to: { home: 3, away: 3 }, final: false,
  };
  let mark = { sec: s.clock, team: s.poss };
  const drives = [];
  let drive = null;
  const log = [];
  const scoring = [];
  const lastTouch = { home: null, away: null }; // last offensive skill player per team
  let lastFeatured = null;
  let curI = -1;

  const ddText = () => {
    if (s.final) return 'Final';
    if (s.phase === 'kickoff') return 'Kickoff';
    if (s.phase === 'pat') return 'PAT';
    return `${ORD[s.down] || s.down + 'th'} & ${s.togo >= 100 - s.o ? 'Goal' : s.togo}`;
  };

  function startDrive(side, o) {
    drive = { startI: curI + 1, team: side, q: s.q, start: o, startText: spotText(side, o), startClock: s.clock, plays: 0, yds: 0, end: o, result: '', rz: false };
    drives.push(drive);
  }
  function endDrive(result, endO) {
    if (!drive) return;
    drive.result = result;
    drive.endI = curI;
    if (endO !== undefined) drive.end = endO;
    drive.yds = Math.round(drive.end - drive.start);
    drive.endClock = s.clock;
    drive.endQ = s.q;
    if (drive.rz) {
      if (result === 'TD') team[drive.team].rz.td++;
      if (result === 'FG') team[drive.team].rz.fg++;
    }
    drive = null;
  }
  function setFirstDown(o) { s.down = 1; s.togo = o >= 90 ? 100 - o : 10; }
  function newPoss(side, o, phase = 'scrimmage') {
    s.poss = side; s.o = clamp(o, 1, 99); s.phase = phase; setFirstDown(s.o);
    if (phase === 'scrimmage') startDrive(side, s.o);
  }
  function addPts(side, pts, label, who) {
    s.score[side] += pts;
    team[side].q[Math.min(s.q, 5) - 1] += pts;
    scoring.push({ q: s.q, clock: fmtClock(s.clock), team: side, pts, label, who: who || '', home: s.score.home, away: s.score.away });
  }
  function tacklers(side, list, g, isSack, isKick) {
    const t = (list || []).filter(has).slice(0, 2);
    if (!t.length) return '';
    t.forEach(num => {
      const p = P(side, num);
      if (t.length === 1) p.def.solo++; else p.def.ast++;
      if (!isSack && !isKick && g < 0) { p.def.tfl += 1 / t.length; p.def.tflyds += g / t.length; team[side].def.tfl += 1 / t.length; }
      team[side].def.tkl += 1 / t.length;
    });
    return ` (${t.map(x => nm(side, x)).join(', ')})`;
  }
  function score6(side, scorerSide, num, kind) {
    addPts(side, 6, kind, nm(scorerSide, num));
    if (has(num)) { const p = P(scorerSide, num); p.scoring.td++; p.scoring.pts += 6; }
    s.poss = side; s.phase = 'pat'; s.o = 97; s.down = 1; s.togo = 3;
  }
  function credit3rd4th(off, wasDown, converted) {
    if (wasDown === 3) { team[off].third.att++; if (converted) team[off].third.conv++; }
    if (wasDown === 4) { team[off].fourth.att++; if (converted) team[off].fourth.conv++; }
  }
  function lng(obj, key, v) { if (v > obj[key]) obj[key] = v; }

  // ball carried to `end` (offense frame) on a scrimmage play.
  function resolve(off, end, g, kind, scorer, extraScorer) {
    const def = other(off);
    if (end >= 100) {
      endDrive('TD', 100);
      score6(off, off, scorer, kind === 'pass' ? 'Pass TD' : 'Rush TD');
      if (extraScorer) { const p = P(off, extraScorer); p.pass.td++; }
      return { td: true, conv: true, fd: false, text: ' TOUCHDOWN!' };
    }
    if (end <= 0) {
      endDrive('Safety', 0);
      addPts(def, 2, 'Safety', '');
      s.phase = 'kickoff'; s.kicker = off; s.kickSpot = 20; s.poss = off;
      return { td: false, conv: false, fd: false, text: ' SAFETY.' };
    }
    s.o = end;
    if (g >= s.togo) {
      if (kind === 'rush') team[off].fd.rush++;
      if (kind === 'pass') team[off].fd.pass++;
      team[off].fd.total++;
      setFirstDown(end);
      return { td: false, conv: true, fd: true, text: ' 1ST DOWN.' };
    }
    s.down++; s.togo -= g;
    if (s.down > 4) {
      endDrive('Downs', end);
      newPoss(def, 100 - end);
      return { td: false, conv: false, fd: false, text: ' Turnover on downs.' };
    }
    return { td: false, conv: false, fd: false, text: '' };
  }

  function turnover(off, dFrame, result, recSide, recNum, retYds, label) {
    const def = other(off);
    endDrive(result);
    team[off].turnovers++;
    if (dFrame >= 100) {
      score6(def, def, recNum, label + ' Return TD');
      if (has(recNum)) P(def, recNum).def.td++;
      return ' TOUCHDOWN!';
    }
    newPoss(def, dFrame);
    return '';
  }

  function fumble(off, end, f) {
    // f: {lost, ff, recBy, ret, by}
    const def = other(off);
    team[off].fum.n++;
    if (has(f.by)) P(off, f.by).rush.fum++;
    if (has(f.ff)) P(def, f.ff).def.ff++;
    if (!f.lost) return null;
    team[off].fum.lost++;
    if (has(f.recBy)) P(def, f.recBy).def.fr++;
    const d = 100 - clamp(end, 0, 100) + n(f.ret);
    const t = turnover(off, d >= 100 ? 100 : Math.max(d, 1), 'Fumble', def, f.recBy, n(f.ret), 'Fumble');
    return ` FUMBLE, recovered by ${abbr(def)}${f.recBy ? ' ' + nm(def, f.recBy) : ''}${n(f.ret) ? `, returned ${n(f.ret)} yds` : ''}.` + t;
  }

  for (let i = 0; i < (game.plays || []).length; i++) {
    const p = game.plays[i];
    curI = i;
    const off = s.poss, def = other(off);
    const before = { q: s.q, clock: s.clock, dd: ddText(), spot: s.phase === 'kickoff' ? '' : spotText(off, s.o), off, o0: s.o, ks0: s.kickSpot, score: { ...s.score } };
    // clock / time of possession
    const c = parseClock(p.clock);
    if (c !== null && s.q <= 4) {
      if (c <= mark.sec) team[mark.team].top += mark.sec - c;
      s.clock = c; mark = { sec: c, team: off };
      before.clock = c;
    }
    let desc = '';
    let feat = null;
    const wasDown = s.down;
    const o0 = s.o;
    if (drive && drive.team === off && s.phase === 'scrimmage' && o0 >= 80 && !drive.rz) { drive.rz = true; team[off].rz.trips++; }

    let type = p.type;
    if (s.phase === 'pat' && (type === 'run' || type === 'pass')) type = 'two-auto'; // a run/pass after a TD is the try
    switch (type) {
      case 'two-auto': {
        const kind = p.type === 'pass' ? 'pass' : 'run';
        const good = kind === 'pass' ? (p.result || 'complete') === 'complete' && o0 + n(p.gain) >= 100 : o0 + n(p.gain) >= 100;
        const scorer = kind === 'pass' ? p.p2 : p.p1;
        if (good) { addPts(off, 2, '2-pt ' + kind, nm(off, scorer)); if (has(scorer)) { const sp = P(off, scorer); sp.scoring.two++; sp.scoring.pts += 2; } }
        desc = kind === 'pass' ? `2-pt try: ${nm(off, p.p1)} pass${has(p.p2) ? ' to ' + nm(off, p.p2) : ''} ${good ? 'GOOD' : 'no good'}.` : `2-pt try: ${nm(off, p.p1)} run ${good ? 'GOOD' : 'no good'}.`;
        s.phase = 'kickoff'; s.kicker = off; s.kickSpot = cfg.kickoffSpot;
        break;
      }
      case 'run': {
        let g = n(p.gain);
        let end = o0 + g; if (end > 100) { end = 100; g = 100 - o0; }
        const pl = P(off, p.p1); pl.rush.att++; pl.rush.yds += g; lng(pl.rush, 'lng', g); pl.touches++;
        team[off].rush.att++; team[off].rush.yds += g; team[off].plays++;
        if (drive) drive.plays++;
        desc = `${nm(off, p.p1)} rush for ${g} yd${Math.abs(g) === 1 ? '' : 's'}`;
        desc += tacklers(def, p.tk, g);
        lastTouch[off] = String(p.p1); feat = { side: off, num: String(p.p1), cat: 'rush' };
        let res;
        if (p.fum && p.fum.lost) {
          const f = fumble(off, end, Object.assign({ by: p.p1 }, p.fum));
          credit3rd4th(off, wasDown, false);
          desc += '.' + f;
        } else {
          if (p.fum) fumble(off, end, Object.assign({ by: p.p1 }, p.fum));
          res = resolve(off, end, g, 'rush', p.p1);
          if (res.td) { pl.rush.td++; team[off].rush.td++; }
          credit3rd4th(off, wasDown, res.conv);
          desc += (res.td ? '' : ` to the ${spotText(off, clamp(end, 0, 100))}.`) + res.text;
        }
        break;
      }
      case 'pass': {
        const r = p.result || 'complete';
        const qb = P(off, p.p1);
        team[off].plays++;
        if (drive) drive.plays++;
        if (r === 'sack') {
          let g = -Math.abs(n(p.gain));
          let end = o0 + g;
          qb.pass.sk++; qb.pass.skyds += g; team[off].sacked.n++; team[off].sacked.yds += g;
          if (cfg.sackAsRush) { qb.rush.att++; qb.rush.yds += g; team[off].rush.att++; team[off].rush.yds += g; }
          const sk = (p.sk || []).filter(has).slice(0, 2);
          sk.forEach(x => { const d = P(def, x); d.def.sk += 1 / sk.length; d.def.skyds += g / sk.length; if (sk.length === 1) d.def.solo++; else d.def.ast++; team[def].def.sk += 1 / sk.length; team[def].def.tkl += 1 / sk.length; });
          desc = `${nm(off, p.p1)} sacked for ${g} yds${sk.length ? ' by ' + sk.map(x => nm(def, x)).join(' & ') : ''}`;
          feat = sk.length ? { side: def, num: String(sk[0]), cat: 'def' } : null;
          if (p.fum && p.fum.lost) { desc += '.' + fumble(off, end, Object.assign({ by: p.p1 }, p.fum)); credit3rd4th(off, wasDown, false); }
          else { const res = resolve(off, end, g, null, null); credit3rd4th(off, wasDown, res.conv); desc += (end > 0 ? ` at the ${spotText(off, end)}.` : '.') + res.text; }
          break;
        }
        qb.pass.att++; team[off].pass.att++;
        if (has(p.p2)) P(off, p.p2).rec.tgt++;
        if (has(p.qbh)) P(def, p.qbh).def.qbh++;
        if (r === 'incomplete') {
          if (has(p.pbu)) P(def, p.pbu).def.pbu++;
          desc = `${nm(off, p.p1)} pass incomplete${has(p.p2) ? ' to ' + nm(off, p.p2) : ''}${has(p.pbu) ? `, broken up by ${nm(def, p.pbu)}` : ''}.`;
          s.down++;
          credit3rd4th(off, wasDown, false);
          if (s.down > 4) { endDrive('Downs', o0); newPoss(def, 100 - o0); desc += ' Turnover on downs.'; }
          feat = { side: off, num: String(p.p1), cat: 'pass' };
        } else if (r === 'int') {
          qb.pass.int++; team[off].pass.int++;
          const at = clamp(o0 + n(p.gain), 0, 110);
          const ret = n(p.ret);
          if (has(p.int)) { const d = P(def, p.int); d.def.int++; d.def.intyds += ret; team[def].def.int++; }
          let dFrame = 100 - Math.min(at, 100);
          if (at >= 100 && !ret) dFrame = cfg.touchback; else dFrame += ret;
          desc = `${nm(off, p.p1)} pass INTERCEPTED by ${abbr(def)} ${has(p.int) ? nm(def, p.int) : ''}${ret ? `, returned ${ret} yds` : ''}.`;
          credit3rd4th(off, wasDown, false);
          desc += turnover(off, Math.max(1, dFrame), 'INT', def, p.int, ret, 'INT');
          feat = has(p.int) ? { side: def, num: String(p.int), cat: 'def' } : null;
        } else {
          let g = n(p.gain);
          let end = o0 + g; if (end > 100) { end = 100; g = 100 - o0; }
          qb.pass.cmp++; qb.pass.yds += g; lng(qb.pass, 'lng', g);
          team[off].pass.cmp++; team[off].pass.yds += g;
          const rc = P(off, p.p2);
          if (rc) { rc.rec.rec++; rc.rec.yds += g; lng(rc.rec, 'lng', g); rc.touches++; lastTouch[off] = String(p.p2); }
          desc = `${nm(off, p.p1)} pass complete to ${has(p.p2) ? nm(off, p.p2) : '?'} for ${g} yd${Math.abs(g) === 1 ? '' : 's'}`;
          desc += tacklers(def, p.tk, 0);
          feat = has(p.p2) ? { side: off, num: String(p.p2), cat: 'rec' } : { side: off, num: String(p.p1), cat: 'pass' };
          if (p.fum && p.fum.lost) { desc += '.' + fumble(off, end, Object.assign({ by: p.p2 }, p.fum)); credit3rd4th(off, wasDown, false); }
          else {
            if (p.fum) fumble(off, end, Object.assign({ by: p.p2 }, p.fum));
            const res = resolve(off, end, g, 'pass', p.p2);
            if (res.td) { qb.pass.td++; team[off].pass.td++; if (rc) rc.rec.td++; }
            credit3rd4th(off, wasDown, res.conv);
            desc += (res.td ? '' : ` to the ${spotText(off, end)}.`) + res.text;
          }
        }
        break;
      }
      case 'punt': {
        const r = p.result || 'returned';
        const dist = r === 'blocked' ? 0 : n(p.dist);
        const land = o0 + dist;
        const pu = P(off, p.p1);
        let rFrame; let tb = false;
        if (r === 'blocked') rFrame = 100 - o0 + n(p.ret);
        else if (r === 'touchback' || (land >= 100 && r !== 'returned')) { rFrame = cfg.touchback; tb = true; }
        else if (r === 'returned') rFrame = 100 - Math.min(land, 100) + n(p.ret);
        else rFrame = 100 - land;
        pu.punt.no++; pu.punt.yds += dist; lng(pu.punt, 'lng', dist); if (tb) pu.punt.tb++;
        if (!tb && rFrame <= 20 && r !== 'returned' && r !== 'blocked') pu.punt.in20++;
        team[off].punt.no++; team[off].punt.yds += dist;
        desc = r === 'blocked' ? `${nm(off, p.p1)} punt BLOCKED${has(p.blk) ? ' by ' + nm(def, p.blk) : ''}.` : `${nm(off, p.p1)} punt ${dist} yds`;
        if (r === 'returned' && has(p.p2)) {
          const rt = P(def, p.p2); rt.pr.no++; rt.pr.yds += n(p.ret); lng(rt.pr, 'lng', n(p.ret)); rt.touches++;
          team[def].pr.no++; team[def].pr.yds += n(p.ret);
          desc += `, returned by ${nm(def, p.p2)} for ${n(p.ret)} yds` + tacklers(off, p.tk, 0, false, true);
          feat = { side: def, num: String(p.p2), cat: 'pr' };
        } else if (r !== 'blocked') desc += { fair: ', fair catch', downed: ', downed', oob: ', out of bounds', touchback: ', touchback' }[tb ? 'touchback' : r] || '';
        endDrive('Punt', o0);
        if (rFrame >= 100) {
          desc += '. TOUCHDOWN!';
          score6(def, def, p.p2, 'Punt Return TD');
          if (has(p.p2)) P(def, p.p2).pr.td++;
        } else { newPoss(def, Math.max(1, rFrame)); desc += `. ${abbr(def)} ball at the ${spotText(def, s.o)}.`; }
        break;
      }
      case 'kickoff': {
        const K = s.kicker, R = other(K);
        const r = p.result || 'returned';
        const dist = n(p.dist);
        const land = s.kickSpot + dist;
        const kk = P(K, p.p1);
        kk.kick.ko++; kk.kick.koyds += dist;
        desc = `${nm(K, p.p1)} kickoff ${dist} yds ${land >= 100 ? 'into the end zone' : 'to the ' + spotText(R, 100 - land)}`;
        if (r === 'onside') {
          desc += `, onside kick recovered by ${abbr(K)}${has(p.p2) ? ' ' + nm(K, p.p2) : ''}.`;
          newPoss(K, land);
        } else {
          let rFrame;
          if (r === 'touchback' || (land >= 100 && r !== 'returned')) { rFrame = cfg.touchback; kk.kick.tb++; desc += ', touchback'; }
          else if (r === 'oob') { rFrame = 100 - (s.kickSpot + 25); desc += ', out of bounds'; }
          else if (r === 'fair') { rFrame = 100 - land; desc += ', fair catch'; }
          else {
            rFrame = 100 - Math.min(land, 100) + n(p.ret);
            if (has(p.p2)) {
              const rt = P(R, p.p2); rt.kr.no++; rt.kr.yds += n(p.ret); lng(rt.kr, 'lng', n(p.ret)); rt.touches++;
              team[R].kr.no++; team[R].kr.yds += n(p.ret);
              feat = { side: R, num: String(p.p2), cat: 'kr' };
            }
            desc += `, returned by ${has(p.p2) ? nm(R, p.p2) : abbr(R)} for ${n(p.ret)} yds` + tacklers(K, p.tk, 0, false, true);
          }
          if (rFrame >= 100) { desc += '. TOUCHDOWN!'; score6(R, R, p.p2, 'Kick Return TD'); if (has(p.p2)) P(R, p.p2).kr.td++; }
          else { newPoss(R, Math.max(1, rFrame)); desc += `. ${abbr(R)} ball at the ${spotText(R, s.o)}.`; }
        }
        break;
      }
      case 'fg': {
        const r = p.result || 'good';
        const dist = has(p.dist) ? n(p.dist) : 100 - o0 + 17;
        const k = P(off, p.p1); k.kick.fga++;
        desc = `${nm(off, p.p1)} ${dist}-yd field goal `;
        if (r === 'good') {
          k.kick.fgm++; lng(k.kick, 'fglng', dist); k.scoring.pts += 3;
          desc += 'is GOOD.';
          endDrive('FG', o0);
          addPts(off, 3, 'FG', nm(off, p.p1));
          s.phase = 'kickoff'; s.kicker = off; s.kickSpot = cfg.kickoffSpot;
        } else {
          desc += r === 'blocked' ? `is BLOCKED${has(p.blk) ? ' by ' + nm(def, p.blk) : ''}.` : 'is NO GOOD.';
          endDrive(r === 'blocked' ? 'Blocked FG' : 'Missed FG', o0);
          const d = r === 'blocked' ? 100 - o0 + n(p.ret) : Math.max(cfg.touchback, 100 - o0);
          if (d >= 100) { score6(def, def, p.p2, 'Blocked FG Return TD'); desc += ' TOUCHDOWN!'; }
          else { newPoss(def, d); desc += ` ${abbr(def)} ball at the ${spotText(def, s.o)}.`; }
        }
        feat = { side: off, num: String(p.p1), cat: 'kick' };
        break;
      }
      case 'pat': {
        const good = (p.result || 'good') === 'good';
        const k = P(off, p.p1); k.kick.pata++;
        if (good) { k.kick.patm++; k.scoring.pts++; addPts(off, 1, 'PAT', nm(off, p.p1)); }
        desc = `${nm(off, p.p1)} extra point ${good ? 'is GOOD' : p.result === 'blocked' ? 'BLOCKED' : 'NO GOOD'}.`;
        s.phase = 'kickoff'; s.kicker = off; s.kickSpot = cfg.kickoffSpot;
        break;
      }
      case 'two': {
        const good = (p.result || 'good') === 'good';
        const kind = p.kind === 'pass' ? 'pass' : 'run';
        const scorer = kind === 'pass' ? p.p2 : p.p1;
        if (good) { addPts(off, 2, '2-pt ' + kind, nm(off, scorer)); if (has(scorer)) { const sp = P(off, scorer); sp.scoring.two++; sp.scoring.pts += 2; } }
        desc = kind === 'pass'
          ? `2-pt try: ${nm(off, p.p1)} pass to ${nm(off, p.p2)} ${good ? 'GOOD' : 'no good'}.`
          : `2-pt try: ${nm(off, p.p1)} run ${good ? 'GOOD' : 'no good'}.`;
        s.phase = 'kickoff'; s.kicker = off; s.kickSpot = cfg.kickoffSpot;
        break;
      }
      case 'penalty': {
        const pen = p.team === 'off' ? off : p.team === 'def' ? def : (p.team || off);
        let yds = Math.abs(n(p.yds));
        if (p.declined) { desc = `Penalty on ${abbr(pen)}${p.desc ? ': ' + p.desc : ''} — declined.`; break; }
        team[pen].pen.n++;
        let actual = yds;
        if (s.phase === 'scrimmage') {
          if (pen === off) {
            actual = Math.min(yds, Math.floor(o0 / 2) || 0);
            s.o = o0 - actual; s.togo += actual;
            if (p.lossOfDown) s.down++;
            if (s.down > 4) { endDrive('Downs', s.o); newPoss(def, 100 - s.o); }
          } else {
            actual = Math.min(yds, Math.floor((100 - o0) / 2) || 0);
            s.o = o0 + actual; s.togo -= actual;
            if (s.togo <= 0 || p.firstDown) { setFirstDown(s.o); team[off].fd.pen++; team[off].fd.total++; }
          }
        } else if (s.phase === 'kickoff') {
          s.kickSpot += pen === s.kicker ? -yds : yds;
        }
        team[pen].pen.yds += actual;
        desc = `PENALTY ${abbr(pen)}${p.desc ? ' ' + p.desc : ''}, ${actual} yds${has(p.p1) ? ' (' + nm(pen, p.p1) + ')' : ''}.`;
        if (s.phase === 'scrimmage') desc += ` ${ddText()} at the ${spotText(s.poss, s.o)}.`;
        break;
      }
      case 'timeout': {
        const t = p.team || off;
        s.to[t] = Math.max(0, s.to[t] - 1);
        desc = `Timeout ${abbr(t)} (${s.to[t]} left).`;
        break;
      }
      case 'endq': {
        if (s.q <= 4) team[mark.team].top += mark.sec;
        const was = s.q;
        s.q++;
        s.clock = cfg.qlen * 60; mark = { sec: s.clock, team: s.poss };
        if (was === 2) {
          endDrive('Half');
          s.phase = 'kickoff'; s.kicker = other(cfg.openingKicker); s.poss = s.kicker; s.kickSpot = cfg.kickoffSpot;
          s.to = { home: 3, away: 3 };
          desc = 'End of 1st half.';
        } else if (was === 4 && s.score.home !== s.score.away) {
          endDrive('End of game'); s.final = true; s.q = 4; s.clock = 0; desc = 'FINAL.';
        } else if (was >= 4) {
          endDrive('End of regulation');
          desc = was === 4 ? 'End of regulation — overtime.' : `End of OT${was - 4}.`;
          s.to = { home: 1, away: 1 };
        } else desc = `End of ${ORD[was]} quarter.`;
        break;
      }
      case 'spot': {
        const side = p.poss || s.poss;
        let o = n(p.yard) || 25;
        if (p.side === 'opp') o = 100 - o;
        if (side !== s.poss || s.phase !== 'scrimmage' || !drive) { endDrive(p.reason || 'Change'); newPoss(side, o); }
        s.poss = side; s.o = clamp(o, 1, 99); s.phase = 'scrimmage';
        if (has(p.down)) s.down = n(p.down) || 1;
        if (has(p.togo)) s.togo = n(p.togo) || 10; else if (!has(p.down)) setFirstDown(s.o);
        desc = `Ball spotted: ${abbr(side)} ball, ${ddText()} at the ${spotText(side, s.o)}.`;
        break;
      }
      case 'kickset': {
        s.phase = 'kickoff'; s.kicker = p.kicker || s.kicker; s.poss = s.kicker; s.kickSpot = has(p.spot) ? n(p.spot) : cfg.kickoffSpot;
        endDrive('Change');
        desc = `${abbr(s.kicker)} to kick off from the ${spotText(s.kicker, s.kickSpot)}.`;
        break;
      }
      case 'adjust': {
        const t = p.team || 'home';
        addPts(t, n(p.pts), p.label || 'Score adjustment', '');
        desc = `Score adjustment: ${abbr(t)} ${n(p.pts) >= 0 ? '+' : ''}${n(p.pts)}.`;
        break;
      }
      case 'note':
        desc = p.text || 'Note';
        break;
      default:
        desc = `Unknown entry (${p.type})`;
    }
    if (feat) lastFeatured = feat;
    log.push({ id: p.id, i, type: p.type, q: before.q, clock: fmtClock(before.clock), off: before.off, dd: before.dd, spot: before.spot, o0: before.o0, ks0: before.ks0, desc, home: s.score.home, away: s.score.away, scored: s.score.home !== before.score.home || s.score.away !== before.score.away });
  }

  // finalise team totals
  for (const side of ['home', 'away']) {
    const t = team[side];
    t.totalYds = t.rush.yds + t.pass.yds + (cfg.sackAsRush ? 0 : t.sacked.yds);
    t.fd.total = t.fd.rush + t.fd.pass + t.fd.pen;
  }
  if (drive) { drive.end = s.o; drive.yds = Math.round(s.o - drive.start); }

  return {
    cfg, teams, roster, state: Object.assign(s, { dd: ddText(), ballOn: s.phase === 'kickoff' ? spotText(s.kicker, s.kickSpot) : spotText(s.poss, s.o), clockText: fmtClock(s.clock), redZone: s.phase === 'scrimmage' && s.o >= 80 }),
    players, team, drives, currentDrive: drive, log, scoring, lastTouch, lastFeatured,
    helpers: { nm, abbr, spotText },
  };
}

// ---------- stat lines for graphics ----------
const r1 = v => Math.round(v * 10) / 10;
function lines(p) {
  if (!p) return {};
  const tot = p.def.solo + p.def.ast;
  const L = {};
  if (p.pass.att) L.pass = `${p.pass.cmp}-${p.pass.att}, ${p.pass.yds} YDS${p.pass.td ? `, ${p.pass.td} TD` : ''}${p.pass.int ? `, ${p.pass.int} INT` : ''}`;
  if (p.rush.att) L.rush = `${p.rush.att} CAR, ${p.rush.yds} YDS${p.rush.td ? `, ${p.rush.td} TD` : ''}${p.rush.att ? `, LONG ${p.rush.lng}` : ''}`;
  if (p.rec.rec || p.rec.tgt) L.rec = `${p.rec.rec} REC, ${p.rec.yds} YDS${p.rec.td ? `, ${p.rec.td} TD` : ''}${p.rec.rec ? `, LONG ${p.rec.lng}` : ''}`;
  if (tot || p.def.int || p.def.pbu || p.def.sk) {
    const parts = [`${tot} TKL`];
    if (p.def.tfl) parts.push(`${r1(p.def.tfl)} TFL`);
    if (p.def.sk) parts.push(`${r1(p.def.sk)} SACK${p.def.sk > 1 ? 'S' : ''}`);
    if (p.def.int) parts.push(`${p.def.int} INT`);
    if (p.def.pbu) parts.push(`${p.def.pbu} PBU`);
    if (p.def.ff) parts.push(`${p.def.ff} FF`);
    if (p.def.fr) parts.push(`${p.def.fr} FR`);
    L.def = parts.join(', ');
  }
  if (p.kick.fga || p.kick.pata) L.kick = `FG ${p.kick.fgm}/${p.kick.fga}${p.kick.fglng ? ` (LONG ${p.kick.fglng})` : ''}, PAT ${p.kick.patm}/${p.kick.pata}`;
  if (p.punt.no) L.punt = `${p.punt.no} PUNT${p.punt.no > 1 ? 'S' : ''}, ${r1(p.punt.yds / p.punt.no)} AVG, LONG ${p.punt.lng}`;
  if (p.kr.no) L.kr = `${p.kr.no} KR, ${p.kr.yds} YDS${p.kr.td ? `, ${p.kr.td} TD` : ''}`;
  if (p.pr.no) L.pr = `${p.pr.no} PR, ${p.pr.yds} YDS${p.pr.td ? `, ${p.pr.td} TD` : ''}`;
  return L;
}
const CAT_LABEL = { pass: 'PASSING', rush: 'RUSHING', rec: 'RECEIVING', def: 'DEFENSE', kick: 'KICKING', punt: 'PUNTING', kr: 'KICK RETURNS', pr: 'PUNT RETURNS' };
function primaryCat(p) {
  if (!p) return null;
  const score = {
    pass: p.pass.att * 3, rush: p.rush.att * 2 + Math.abs(p.rush.yds) / 10, rec: p.rec.rec * 2.5 + p.rec.yds / 10,
    def: (p.def.solo + p.def.ast) * 2 + p.def.int * 5 + p.def.sk * 4, kick: (p.kick.fga + p.kick.pata) * 1.5, punt: p.punt.no, kr: p.kr.no, pr: p.pr.no,
  };
  let best = null, bv = 0;
  for (const k in score) if (score[k] > bv) { bv = score[k]; best = k; }
  return best;
}
function leaders(R, side) {
  const list = Object.entries(R.players[side]).map(([num, p]) => ({ num, p }));
  const top = (f, min = 1) => { const c = list.filter(x => f(x.p) >= min).sort((a, b) => f(b.p) - f(a.p))[0]; return c || null; };
  return {
    pass: top(p => p.pass.att ? p.pass.yds + 1000 : 0),
    rush: top(p => p.rush.att ? p.rush.yds + 1000 : 0),
    rec: top(p => p.rec.rec ? p.rec.yds + 1000 : 0),
    def: top(p => p.def.solo + p.def.ast + p.def.sk + p.def.int),
  };
}

module.exports = { dn, assignIds, pidOf, replay, lines, leaders, primaryCat, CAT_LABEL, parseClock, fmtClock, other, blankPlayer };
