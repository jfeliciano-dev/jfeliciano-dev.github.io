/* Race to Max — OSRS
 * Live data from the Wise Old Man API (https://docs.wiseoldman.net).
 * Racers come from racers.json, then whatever is saved in this browser, then ?racers=a,b in the URL.
 * Add ?demo=1 to the URL to see the page with made-up data (no network).
 */
(() => {
  'use strict';

  const API = 'https://api.wiseoldman.net/v2';
  const MAX_XP = 13034431; // level 99
  const CACHE_MIN = 10;     // minutes to cache player data
  const RATES_CACHE_H = 24;
  const RECENT_99_DAYS = 30; // how long a new 99 stays highlighted
  const MIN_PACE_DAYS = 14; // need at least this much tracked history before projecting a max date
  const STORE_KEY = 'rtm.racers';
  const COLORS = ['#e8b64c', '#5fb0e8', '#6fcf6a', '#e2695a', '#b88cf0', '#f08cc4', '#4fd1c5', '#f0a35e'];
  const DEFAULT_SKILLS = ['attack', 'defence', 'strength', 'hitpoints', 'ranged', 'prayer', 'magic', 'cooking',
    'woodcutting', 'fletching', 'fishing', 'firemaking', 'crafting', 'smithing', 'mining', 'herblore', 'agility',
    'thieving', 'slayer', 'farming', 'runecrafting', 'hunter', 'construction', 'sailing'];
  const DEMO = new URLSearchParams(location.search).has('demo');

  // Rough fallback EHP rates (xp/hr) used only if the Wise Old Man rates can't be loaded.
  const FALLBACK_RATES = {
    attack: [[0, 60000, 'Slayer / combat'], [3000000, 300000, 'Slayer bonus XP']],
    defence: [[0, 60000, 'Slayer / combat'], [3000000, 300000, 'Slayer bonus XP']],
    strength: [[0, 60000, 'Slayer / combat'], [3000000, 300000, 'Slayer bonus XP']],
    hitpoints: [[0, 0, 'Bonus XP from combat']],
    ranged: [[0, 150000, 'Chinning'], [3000000, 600000, 'Chinning']],
    prayer: [[0, 900000, 'Chaos altar / gilded altar']],
    magic: [[0, 120000, 'Splashing / bursting'], [3000000, 250000, 'Bursting']],
    cooking: [[0, 450000, 'Wines / karambwans'], [3000000, 900000, '1-tick karambwans']],
    woodcutting: [[0, 60000, 'Teaks'], [3000000, 150000, '2-tick teaks']],
    fletching: [[0, 800000, 'Darts / bows'], [3000000, 2500000, 'Darts']],
    fishing: [[0, 50000, 'Barbarian fishing'], [3000000, 100000, '3-tick barbarian']],
    firemaking: [[0, 250000, 'Logs'], [3000000, 450000, 'Redwoods / Wintertodt']],
    crafting: [[0, 300000, 'Battlestaves'], [3000000, 700000, 'Dragonhide bodies']],
    smithing: [[0, 200000, 'Blast furnace'], [3000000, 400000, 'Blast furnace gold']],
    mining: [[0, 50000, 'Iron / granite'], [3000000, 100000, '3-tick granite']],
    herblore: [[0, 250000, 'Potions'], [3000000, 550000, 'Potions']],
    agility: [[0, 50000, 'Rooftops'], [3000000, 90000, 'Sepulchre / Ardougne']],
    thieving: [[0, 150000, 'Blackjacking / pyramid plunder'], [3000000, 280000, 'Pyramid plunder']],
    slayer: [[0, 40000, 'Tasks'], [3000000, 90000, 'Tasks']],
    farming: [[0, 100000, 'Tree runs / tithe'], [3000000, 500000, 'Tree runs']],
    runecrafting: [[0, 40000, 'Runecrafting'], [3000000, 100000, 'Lava / blood runes']],
    hunter: [[0, 120000, 'Chinchompas'], [3000000, 250000, 'Black chinchompas']],
    construction: [[0, 500000, 'Oak larders'], [3000000, 1000000, 'Mahogany tables']],
    sailing: [[0, 60000, 'Sailing'], [3000000, 150000, 'Sailing']],
  };

  // ---------- state ----------
  const state = {
    config: { title: 'Race to Max', goal: 'First to 99 in every skill', racers: ['SubsideZ', 'drux'] },
    racers: [],            // display names in race order as entered
    players: {},           // key -> { details, gains: {day, week, year}, error, loading }
    rates: {},             // skill -> [{startExp, rate, description}]
    bonusSources: {},      // skill -> [origin skills]
    ratesFromWom: false,
    skills: DEFAULT_SKILLS.slice(),
    selectedSkill: null,
  };

  // ---------- helpers ----------
  const $ = (s, el = document) => el.querySelector(s);
  const keyOf = (name) => String(name).toLowerCase().replace(/[-_\s]+/g, ' ').trim();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const nf = new Intl.NumberFormat('en-US');
  const colorOf = (name) => COLORS[state.racers.findIndex((r) => keyOf(r) === keyOf(name)) % COLORS.length] || COLORS[0];
  // The wiki names this skill "Runecraft"; Wise Old Man calls it "runecrafting".
  const iconUrl = (skill) => `https://oldschool.runescape.wiki/images/${skill === 'runecrafting' ? 'Runecraft' : cap(skill)}_icon.png`;
  const iconImg = (skill) => `<img src="${iconUrl(skill)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'">`;

  function fmtXp(n) {
    if (n == null || isNaN(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e8 ? 0 : 2).replace(/\.?0+$/, '') + 'M';
    if (a >= 1e4) return Math.round(n / 1e3) + 'k';
    return nf.format(Math.round(n));
  }
  function fmtHours(h) {
    if (h == null || isNaN(h)) return '—';
    if (h < 1) return Math.round(h * 60) + ' min';
    return (h < 100 ? h.toFixed(1) : nf.format(Math.round(h))) + ' h';
  }
  function fmtDays(d) {
    if (!isFinite(d)) return '—';
    if (d < 1) return '< 1 day';
    if (d < 60) return Math.round(d) + ' days';
    if (d < 730) return (d / 30.44).toFixed(1) + ' months';
    return (d / 365.25).toFixed(1) + ' years';
  }
  function fmtDate(daysFromNow) {
    if (!isFinite(daysFromNow)) return '';
    const d = new Date(Date.now() + daysFromNow * 864e5);
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function ago(iso) {
    if (!iso) return '';
    const m = (Date.now() - new Date(iso).getTime()) / 6e4;
    if (m < 1) return 'just now';
    if (m < 60) return Math.round(m) + ' min ago';
    if (m < 1440) return Math.round(m / 60) + ' h ago';
    return Math.round(m / 1440) + ' d ago';
  }
  function store(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} }
  function load(k) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (_) { return null; } }
  function unstore(k) { try { localStorage.removeItem(k); } catch (_) {} }

  // ---------- API (queued, cached) ----------
  let queue = Promise.resolve();
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  function apiGet(path, ttlMin = CACHE_MIN, force = false) {
    const ck = 'rtm.c:' + path;
    if (!force) {
      const hit = load(ck);
      if (hit && Date.now() - hit.t < ttlMin * 6e4) return Promise.resolve(hit.d);
    }
    const job = queue.then(async () => {
      let res = await fetch(API + path);
      // Rate-limited: wait (honouring Retry-After when given) and try up to 3 more times.
      for (let tries = 0; res.status === 429 && tries < 3; tries++) {
        const ra = Number(res.headers.get('retry-after'));
        await sleep(ra > 0 ? Math.min(ra, 60) * 1000 : 15000);
        res = await fetch(API + path);
      }
      await sleep(250); // be polite: Wise Old Man rate-limits anonymous requests
      if (!res.ok) {
        let msg = 'HTTP ' + res.status;
        try { const j = await res.json(); if (j && j.message) msg = j.message; } catch (_) {}
        const err = new Error(msg); err.status = res.status; throw err;
      }
      const d = await res.json();
      store(ck, { t: Date.now(), d });
      return d;
    });
    queue = job.catch(() => {});
    return job;
  }

  function apiPost(path) {
    const job = queue.then(async () => {
      const res = await fetch(API + path, { method: 'POST' });
      await sleep(250);
      if (!res.ok) {
        let msg = 'HTTP ' + res.status;
        try { const j = await res.json(); if (j && j.message) msg = j.message; } catch (_) {}
        const err = new Error(msg); err.status = res.status; throw err;
      }
      return res.json();
    });
    queue = job.catch(() => {});
    return job;
  }

  function clearCacheFor(name) {
    const enc = encodeURIComponent(name);
    try {
      Object.keys(localStorage).forEach((k) => {
        if (k.startsWith('rtm.c:/players/') && keyOf(decodeURIComponent(k.slice(15).split(/[/?]/)[0])) === keyOf(name)) localStorage.removeItem(k);
      });
    } catch (_) {}
    return enc;
  }

  // ---------- rates ----------
  function setRates(list, fromWom) {
    const rates = {}; const bonus = {};
    list.forEach((s) => {
      rates[s.skill] = (s.methods || []).slice().sort((a, b) => a.startExp - b.startExp);
      (s.bonuses || []).forEach((b) => {
        if (!b.bonusSkill) return;
        (bonus[b.bonusSkill] = bonus[b.bonusSkill] || new Set()).add(b.originSkill);
      });
    });
    state.rates = rates;
    state.bonusSources = Object.fromEntries(Object.entries(bonus).map(([k, v]) => [k, [...v]]));
    state.ratesFromWom = fromWom;
  }
  function fallbackRates() {
    setRates(Object.entries(FALLBACK_RATES).map(([skill, m]) => ({
      skill, methods: m.map(([startExp, rate, description]) => ({ startExp, rate, description })), bonuses: [],
    })), false);
    state.bonusSources.hitpoints = ['attack', 'strength', 'defence', 'ranged', 'magic'];
  }

  // Hours to go from `exp` to `target` using the bracketed EHP rates.
  function hoursLeft(skill, exp, target = MAX_XP) {
    const m = state.rates[skill];
    if (exp >= target) return { hours: 0 };
    if (!m || !m.length) return { hours: null };
    let h = 0; let cur = exp; let bonusOnly = true;
    for (let i = 0; i < m.length && cur < target; i++) {
      const start = m[i].startExp; const end = i + 1 < m.length ? m[i + 1].startExp : Infinity;
      if (cur >= end) continue;
      const from = Math.max(cur, start); const to = Math.min(end, target);
      if (to <= from) continue;
      if (m[i].rate > 0) { h += (to - from) / m[i].rate; bonusOnly = false; }
      cur = to;
    }
    return bonusOnly ? { hours: null, bonusOnly: true } : { hours: h };
  }
  function currentMethod(skill, exp) {
    const m = state.rates[skill];
    if (!m || !m.length) return null;
    let pick = m[0];
    m.forEach((x) => { if (exp >= x.startExp) pick = x; });
    return pick;
  }

  // ---------- derived ----------
  const skillsOf = (p) => (p && p.details && p.details.latestSnapshot && p.details.latestSnapshot.data.skills) || null;

  function summary(p) {
    const sk = skillsOf(p);
    if (!sk) return null;
    const names = state.skills.filter((s) => sk[s]);
    let capped = 0; let maxed = 0; let totalLevel = 0;
    names.forEach((s) => {
      const e = Math.max(0, sk[s].experience);
      capped += Math.min(e, MAX_XP); totalLevel += sk[s].level; if (e >= MAX_XP) maxed++;
    });
    const week = p.gains.week && p.gains.week.data && p.gains.week.data.skills;
    const focus = [];
    if (week) {
      names.forEach((s) => {
        const g = week[s]; if (!g) return;
        if (sk[s].experience >= MAX_XP) return; // already 99: not "working on" it toward max
        const ehp = g.ehp ? g.ehp.gained : 0; const xp = g.experience ? g.experience.gained : 0;
        if (ehp > 0 || xp > 0) focus.push({ skill: s, ehp, xp });
      });
      focus.sort((a, b) => (b.ehp - a.ehp) || (b.xp - a.xp));
    }
    const ttm = p.details.ttm;
    const ehpWeek = week && week.overall && week.overall.ehp ? week.overall.ehp.gained : 0;
    const xpWeek = week && week.overall && week.overall.experience ? week.overall.experience.gained : 0;
    const weekSpan = spanDays(p.gains.week);

    // Max ETA: time to max ÷ the EHP per day that actually moved them toward max,
    // measured over the longest window we have (up to 12 months), not one week.
    const yr = p.gains.year;
    const yrSpan = spanDays(yr);
    let pace = null;
    if (yr && yrSpan != null) {
      const ehp = maxEhp(yr, names);
      pace = { days: yrSpan, ehp, perDay: yrSpan >= MIN_PACE_DAYS ? ehp / yrSpan : null };
    }
    let daysToMax = null; // null = still loading / not enough history
    if (ttm === 0) daysToMax = 0;
    else if (pace && pace.perDay != null) daysToMax = pace.perDay > 0 ? ttm / pace.perDay : Infinity;
    // For comparison only (shown on hover): the same maths using just the last 7 days.
    const wkMax = weekSpan >= MIN_PACE_DAYS ? maxEhp(p.gains.week, names) / weekSpan : null;
    const daysToMaxWeek = ttm > 0 && wkMax > 0 ? ttm / wkMax : null;
    return {
      n: names.length, maxed, totalLevel, maxTotal: names.length * 99,
      pct: capped / (names.length * MAX_XP), ttm, ehpWeek, xpWeek, weekSpan, daysToMax, daysToMaxWeek, pace, focus,
      totalXp: sk.overall ? sk.overall.experience : null, hasWeek: !!week, hasYear: yr !== undefined,
      recent99: recent99s(p),
    };
  }

  // 99s reached in the last RECENT_99_DAYS days, newest first, from Wise Old Man achievements.
  // Achievements earned before tracking began carry a 1970 placeholder date and are skipped.
  function recent99s(p) {
    if (!Array.isArray(p.achievements)) return [];
    const cutoff = Date.now() - RECENT_99_DAYS * 864e5;
    return p.achievements
      .filter((a) => /^99 /.test(a.name) && state.skills.includes(a.metric))
      .map((a) => ({ skill: a.metric, at: new Date(a.createdAt).getTime(), accuracy: a.accuracy }))
      .filter((a) => a.at > cutoff && new Date(a.at).getUTCFullYear() > 1971)
      .sort((a, b) => b.at - a.at);
  }
  function when99(r) {
    // accuracy = ms between the two hiscores snapshots around the level-up; if wide, it's "by" that date.
    const d = new Date(r.at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return (r.accuracy && r.accuracy > 3 * 864e5 ? 'by ' : '') + d;
  }
  function recentSet(name) {
    const p = state.players[keyOf(name)];
    return new Map(p ? recent99s(p).map((r) => [r.skill, r]) : []);
  }

  // How many days a gains window really covers (first to last hiscores snapshot inside it).
  function spanDays(g) {
    if (!g || !g.startsAt || !g.endsAt) return null;
    return Math.max(0, (new Date(g.endsAt) - new Date(g.startsAt)) / 864e5);
  }

  // EHP gained that counts toward max: XP earned past 99 in a skill doesn't bring you closer.
  function maxEhp(g, names) {
    const sk = g && g.data && g.data.skills;
    if (!sk) return 0;
    let h = 0;
    names.forEach((s) => {
      const x = sk[s];
      if (!x || !x.ehp || !x.experience || !(x.ehp.gained > 0) || !(x.experience.gained > 0)) return;
      const start = Math.min(Math.max(0, x.experience.start || 0), MAX_XP);
      const end = Math.min(Math.max(0, x.experience.end || 0), MAX_XP);
      const below99 = Math.max(0, end - start);
      h += x.ehp.gained * Math.min(1, below99 / x.experience.gained);
    });
    return h;
  }

  function paceLabel(days) {
    return days >= 300 ? '12-month pace' : `${Math.max(1, Math.round(days))}-day pace (tracking since ${fmtShort(days)})`;
  }
  function fmtShort(daysAgo) {
    return new Date(Date.now() - daysAgo * 864e5).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function standings() {
    return state.racers
      .map((name) => ({ name, p: state.players[keyOf(name)] }))
      .filter((r) => r.p && r.p.details)
      .sort((a, b) => a.p.details.ttm - b.p.details.ttm);
  }

  // ---------- rendering: overview ----------
  function renderOverview() {
    const grid = $('#racer-grid');
    if (!state.racers.length) { grid.innerHTML = '<div class="empty">No racers yet. Add one below.</div>'; $('#race-summary').textContent = ''; return; }
    const order = standings();
    const leader = order[0];
    const html = state.racers.map((name) => {
      const p = state.players[keyOf(name)] || {};
      const accent = colorOf(name);
      if (p.error) {
        return `<article class="racer-card error" style="--accent:${accent}">
          <div class="rc-head"><h3 class="rc-name">${esc(name)}</h3></div>
          <p class="err-msg">${esc(p.error)}</p>
          ${p.notFound ? `<button class="btn small" data-track="${esc(name)}">Start tracking on Wise Old Man</button>` : `<button class="btn small ghost" data-retry="${esc(name)}">Try again</button>`}
        </article>`;
      }
      if (!p.details) return `<article class="racer-card" style="--accent:${accent}"><div class="rc-head"><h3 class="rc-name">${esc(name)}</h3></div><p class="muted">Loading…</p></article>`;
      const s = summary(p);
      const d = p.details;
      const pos = order.findIndex((r) => keyOf(r.name) === keyOf(name));
      let badge = '';
      if (order.length > 1) {
        badge = pos === 0
          ? `<span class="rank-badge first">#1 · leading</span>`
          : `<span class="rank-badge">#${pos + 1} · ${fmtHours(d.ttm - leader.p.details.ttm)} behind</span>`;
      }
      const top = s.focus[0];
      let working;
      if (!s.hasWeek) working = '<p class="muted">Loading recent gains…</p>';
      else if (!top) working = `<p class="muted">${s.xpWeek > 0 ? 'Only skills already at 99 trained in the last 7 days.' : 'No XP gained in the last 7 days.'}</p>`;
      else {
        const lvl = skillsOf(p)[top.skill].level;
        working = `<div class="focus-main" data-skill="${top.skill}" title="Open ${cap(top.skill)}">
            ${iconImg(top.skill)}
            <div><div class="fname">${cap(top.skill)} <span class="muted" style="font-weight:500;font-size:13px">lvl ${lvl}</span></div>
            <div class="fdetail">${top.ehp > 0 ? top.ehp.toFixed(1) + ' EHP' : 'bonus XP'} · +${fmtXp(top.xp)} xp in the last 7 days</div></div>
          </div>
          ${s.focus.length > 1 ? `<div class="focus-others">${s.focus.slice(1, 5).map((f) => `<span class="focus-pill" data-skill="${f.skill}">${cap(f.skill)} ${f.ehp > 0 ? f.ehp.toFixed(1) + ' EHP' : '+' + fmtXp(f.xp)}</span>`).join('')}</div>` : ''}`;
      }
      const maxDays = s.daysToMax;
      let etaV; let etaS; let etaTitle = '';
      if (s.ttm === 0) { etaV = 'Maxed!'; etaS = ''; }
      else if (!s.hasYear) { etaV = '…'; etaS = 'loading history'; }
      else if (maxDays == null) { etaV = '—'; etaS = `needs ${MIN_PACE_DAYS}+ days of tracking`; }
      else if (!isFinite(maxDays)) { etaV = '—'; etaS = `no progress toward max in the ${paceLabel(s.pace.days).replace(' pace', '')}`; }
      else {
        etaV = fmtDays(maxDays);
        etaS = `${fmtDate(maxDays)} · ${paceLabel(s.pace.days)}`;
        etaTitle = `${s.pace.ehp.toFixed(0)} EHP toward max in ${Math.round(s.pace.days)} days = ${s.pace.perDay.toFixed(2)} h/day.`
          + (s.daysToMaxWeek ? ` At just the last 7 days' pace it would be ${fmtDays(s.daysToMaxWeek)}.` : '');
      }
      const wkDays = s.weekSpan;
      const perDay = (v) => (wkDays >= 1 ? v / wkDays : null);
      const wkNote = s.hasWeek && wkDays != null && wkDays < 1 ? `only ${Math.max(1, Math.round(wkDays * 24))} h of data` : '';
      return `<article class="racer-card" style="--accent:${accent}">
        <div class="rc-head">
          <h3 class="rc-name"><a href="https://wiseoldman.net/players/${encodeURIComponent(d.username)}" target="_blank" rel="noopener">${esc(d.displayName)}</a></h3>
          ${badge}
        </div>
        <div class="goal-row"><span>Progress to max <strong>${(s.pct * 100).toFixed(1)}%</strong></span><span>Total <strong>${nf.format(s.totalLevel)}</strong> / ${nf.format(s.maxTotal)}</span></div>
        <div class="bar"><span style="width:${(s.pct * 100).toFixed(2)}%"></span></div>
        <div class="stat-row">
          <div class="stat"><div class="k">Time to max</div><div class="v">${fmtHours(s.ttm)}</div><div class="s">at EHP rates</div></div>
          <div class="stat"><div class="k">99s</div><div class="v">${s.maxed} / ${s.n}</div><div class="s">${s.n - s.maxed} to go</div></div>
          <div class="stat" title="${esc(etaTitle)}"><div class="k">Max ETA</div><div class="v">${etaV}</div><div class="s">${etaS}</div></div>
          <div class="stat"><div class="k">Total XP</div><div class="v">${fmtXp(s.totalXp)}</div><div class="s">all skills</div></div>
          <div class="stat"><div class="k">XP · 7 days</div><div class="v">${s.hasWeek ? fmtXp(s.xpWeek) : '…'}</div><div class="s">${wkNote || (perDay(s.xpWeek) != null ? fmtXp(perDay(s.xpWeek)) + ' / day' : '')}</div></div>
          <div class="stat"><div class="k">EHP · 7 days</div><div class="v">${s.hasWeek ? s.ehpWeek.toFixed(1) : '…'}</div><div class="s">${wkNote || (perDay(s.ehpWeek) != null ? perDay(s.ehpWeek).toFixed(1) + ' h / day' : '')}</div></div>
        </div>
        ${s.recent99.length ? `<div class="recent99"><h3>Recently maxed</h3><div class="r99-list">${s.recent99.map((r) =>
          `<button class="r99" data-skill="${r.skill}" title="Open ${cap(r.skill)}">${iconImg(r.skill)}<span><strong>99 ${cap(r.skill)}</strong><small>${when99(r)} · ${ago(new Date(r.at).toISOString())}</small></span></button>`).join('')}</div></div>` : ''}
        <div class="working"><h3>Currently working on</h3>${working}</div>
        <p class="muted" style="font-size:11px;margin:12px 0 0;display:flex;justify-content:space-between;align-items:center;gap:8px">
          <span>Hiscores synced ${ago(d.updatedAt)}</span>
          ${DEMO ? '' : `<button class="btn small ghost" data-update="${esc(name)}" title="Ask Wise Old Man to pull the latest hiscores">Update</button>`}
        </p>
      </article>`;
    }).join('');
    grid.innerHTML = html;

    // headline
    if (order.length > 1) {
      const gap = order[1].p.details.ttm - leader.p.details.ttm;
      $('#race-summary').textContent = `${leader.p.details.displayName} leads by ${fmtHours(gap)} of efficient play.`;
    } else if (order.length === 1) {
      $('#race-summary').textContent = `${fmtHours(leader.p.details.ttm)} to max for ${leader.p.details.displayName}.`;
    } else $('#race-summary').textContent = '';
  }

  // ---------- rendering: skills ----------
  function renderSkillGrid() {
    const grid = $('#skill-grid');
    grid.innerHTML = state.skills.map((s) => {
      const dots = state.racers.map((name) => {
        const sk = skillsOf(state.players[keyOf(name)]);
        if (!sk || !sk[s]) return '';
        const lvl = sk[s].level; const maxed = sk[s].experience >= MAX_XP;
        const r = recentSet(name).get(s);
        return `<span class="lvl-dot${maxed ? ' maxed' : ''}${r ? ' recent' : ''}" style="--accent:${colorOf(name)}" title="${esc(name)}${r ? ' · new 99 ' + when99(r) : ''}">${lvl}</span>`;
      }).join('');
      return `<button class="skill-btn" data-skill="${s}" aria-pressed="${state.selectedSkill === s}">
        ${iconImg(s)}<span><span class="sb-name">${cap(s)}</span><span class="sb-levels">${dots}</span></span></button>`;
    }).join('');
  }

  function gainRow(label, g, days) {
    if (g === undefined) return `<tr><td>${label}</td><td colspan="3" class="zero">loading…</td></tr>`;
    if (g === null) return `<tr><td>${label}</td><td colspan="3" class="zero">unavailable</td></tr>`;
    const xp = g.experience ? g.experience.gained : 0; const ehp = g.ehp ? g.ehp.gained : 0;
    const cls = xp > 0 ? 'pos' : 'zero';
    return `<tr><td>${label}</td><td class="${cls}">${xp > 0 ? '+' : ''}${fmtXp(xp)}</td><td class="${cls}">${ehp > 0 ? ehp.toFixed(2) : '0'}</td><td class="zero">${days >= 1 ? fmtXp(xp / days) : '—'}</td></tr>`;
  }

  function renderSkillPanel() {
    const panel = $('#skill-panel');
    const s = state.selectedSkill;
    if (!s) { panel.hidden = true; return; }
    panel.hidden = false;
    const exps = state.racers.map((n) => { const sk = skillsOf(state.players[keyOf(n)]); return sk && sk[s] ? sk[s].experience : -1; });
    const best = Math.max(...exps);
    const cols = state.racers.map((name, i) => {
      const p = state.players[keyOf(name)];
      const sk = skillsOf(p);
      const accent = colorOf(name);
      if (!sk || !sk[s]) return `<div class="sp-racer" style="--accent:${accent}"><h4>${esc(name)}</h4><p class="muted">${p && p.error ? esc(p.error) : 'Loading…'}</p></div>`;
      const exp = Math.max(0, sk[s].experience); const lvl = sk[s].level;
      const left = Math.max(0, MAX_XP - exp);
      const hl = hoursLeft(s, exp);
      const method = currentMethod(s, exp);
      const pick = (period) => {
        const g = p.gains[period];
        if (g === undefined) return undefined;
        if (g === null) return null;
        return (g.data && g.data.skills && g.data.skills[s]) || null;
      };
      const week = pick('week'); const year = pick('year');
      const wxp = week && week.experience ? week.experience.gained : 0;
      const yxp = year && year.experience ? year.experience.gained : 0;
      // Paces use the days each window really covers, so newly tracked players aren't skewed.
      const ws = spanDays(p.gains.week); const ys = spanDays(p.gains.year);
      const lines = [];
      if (left > 0) {
        if (wxp > 0 && ws >= 1) lines.push(`Last 7 days (${fmtXp(wxp / ws)}/day): 99 in about <strong>${fmtDays(left / (wxp / ws))}</strong>.`);
        if (yxp > 0 && ys >= MIN_PACE_DAYS) lines.push(`${ys >= 300 ? 'Last 12 months' : `Last ${Math.round(ys)} days`} (${fmtXp(yxp / ys)}/day): 99 in about <strong>${fmtDays(left / (yxp / ys))}</strong>.`);
        if (!lines.length && year !== undefined) lines.push(yxp > 0 ? 'Not enough tracking history yet for a pace.' : 'No XP in this skill in the tracked history.');
      }
      const pace = lines.join('<br>');
      let hoursHtml;
      if (left === 0) hoursHtml = '<span class="maxed-tag">Maxed</span>';
      else if (hl.bonusOnly) hoursHtml = 'Bonus XP';
      else hoursHtml = fmtHours(hl.hours);
      const bonusNote = hl.bonusOnly && left > 0
        ? `<p class="method">${cap(s)} isn’t trained directly at EHP rates. It comes as bonus XP from ${(state.bonusSources[s] || ['other skills']).map(cap).join(', ')}.</p>`
        : (method && left > 0 ? `<p class="method">Popular method now: <strong>${esc(method.description || '—')}</strong> · ${fmtXp(method.rate)} xp/h</p>` : '');
      return `<div class="sp-racer" style="--accent:${accent}">
        <h4><span>${esc(p.details.displayName)}${exp === best && best > 0 && state.racers.length > 1 ? ' <span title="Most XP in this skill">👑</span>' : ''}</span><span class="lvl">Lvl ${lvl}</span></h4>
        <div class="bar thin"><span style="width:${Math.min(100, (exp / MAX_XP) * 100).toFixed(2)}%;--accent:${accent}"></span></div>
        <dl class="kv">
          <dt>Experience</dt><dd title="${nf.format(exp)}">${nf.format(exp)}</dd>
          <dt>XP left to 99</dt><dd>${left === 0 ? (exp > MAX_XP ? '<span class="maxed-tag">+' + fmtXp(exp - MAX_XP) + ' past 99</span>' : '<span class="maxed-tag">Maxed</span>') : nf.format(left)}</dd>
          ${recentSet(name).get(s) ? `<dt>Hit 99</dt><dd><span class="maxed-tag">🎉 ${when99(recentSet(name).get(s))}</span></dd>` : ''}
          <dt>Hours left (EHP rates)</dt><dd>${hoursHtml}</dd>
          <dt>Skill EHP so far</dt><dd>${sk[s].ehp != null ? sk[s].ehp.toFixed(1) + ' h' : '—'}</dd>
        </dl>
        ${bonusNote}
        <table class="gains">
          <thead><tr><th>Gained</th><th>XP</th><th>EHP</th><th>Avg / day</th></tr></thead>
          <tbody>
            ${gainRow('Day (24h)', pick('day'), 1)}
            ${gainRow('Week (7d)', week, ws)}
            ${gainRow('Year (365d)', year, ys >= MIN_PACE_DAYS ? ys : null)}
          </tbody>
        </table>
        ${pace ? `<p class="pace">${pace}</p>` : ''}
      </div>`;
    }).join('');
    panel.innerHTML = `<div class="sp-head">${iconImg(s)}<h3>${cap(s)}</h3>
      <span class="muted" style="font-size:12px">${state.ratesFromWom ? 'Rates: Wise Old Man EHP (main)' : 'Rates: approximate fallback'}</span>
      <button class="btn small ghost close" data-close>Close</button></div>
      <div class="sp-cols">${cols}</div>`;
  }

  function renderChips() {
    $('#chip-list').innerHTML = state.racers.map((name) =>
      `<li class="chip" style="--accent:${colorOf(name)}"><span>${esc(name)}</span><button title="Remove ${esc(name)}" data-remove="${esc(name)}" aria-label="Remove ${esc(name)}">×</button></li>`).join('');
  }

  function renderAll() {
    renderOverview(); renderSkillGrid(); renderSkillPanel(); renderChips();
  }

  // ---------- loading ----------
  async function loadPlayer(name, force = false) {
    const k = keyOf(name);
    const p = state.players[k] = state.players[k] || { gains: {} };
    p.error = null; p.notFound = false;
    if (DEMO) { Object.assign(p, demoPlayer(name)); renderAll(); return; }
    const enc = encodeURIComponent(k);
    try {
      p.details = await apiGet(`/players/${enc}`, CACHE_MIN, force);
      const keys = Object.keys(p.details.latestSnapshot ? p.details.latestSnapshot.data.skills : {}).filter((x) => x !== 'overall');
      if (keys.length) state.skills = keys;
    } catch (e) {
      p.details = null;
      p.notFound = e.status === 404;
      p.error = e.status === 404 ? `“${name}” isn’t tracked on Wise Old Man yet.` : `Couldn’t load ${name}: ${e.message}`;
      renderAll();
      return;
    }
    renderAll();
    try { p.gains.week = await apiGet(`/players/${enc}/gained?period=week`, CACHE_MIN, force); }
    catch (_) { p.gains.week = null; }
    renderAll();
    // The 12-month window drives the Max ETA, so it loads up front (day gains still wait for a skill click).
    try { p.gains.year = await apiGet(`/players/${enc}/gained?period=year`, CACHE_MIN, force); }
    catch (_) { p.gains.year = null; }
    renderAll();
  }

  async function loadAchievements(name, force = false) {
    const p = state.players[keyOf(name)];
    if (!p || !p.details || DEMO) return;
    try { p.achievements = await apiGet(`/players/${encodeURIComponent(keyOf(name))}/achievements`, 30, force); }
    catch (_) { p.achievements = null; }
    renderOverview(); renderSkillGrid(); renderSkillPanel();
  }

  async function loadExtraGains(force = false) {
    // Day and year gains are only fetched once someone opens a skill, to stay under the API rate limit.
    for (const name of state.racers) {
      const p = state.players[keyOf(name)];
      if (!p || !p.details || DEMO) continue;
      const enc = encodeURIComponent(keyOf(name));
      for (const period of ['day', 'year']) {
        if (p.gains[period] !== undefined && !force) continue;
        try { p.gains[period] = await apiGet(`/players/${enc}/gained?period=${period}`, CACHE_MIN, force); }
        catch (_) { p.gains[period] = null; }
        renderSkillPanel();
      }
    }
  }

  async function loadRates() {
    if (DEMO) { fallbackRates(); return; }
    try {
      const list = await apiGet('/efficiency/rates?type=main&metric=ehp', RATES_CACHE_H * 60);
      if (Array.isArray(list) && list.length) setRates(list, true); else fallbackRates();
    } catch (_) { fallbackRates(); }
  }

  async function loadAll(force = false) {
    if (force) state.racers.forEach(clearCacheFor);
    if (force) state.racers.forEach((n) => { const p = state.players[keyOf(n)]; if (p) p.gains = {}; });
    renderAll();
    await loadRates();
    for (const name of state.racers) await loadPlayer(name, force);
    // Achievements (for "Recently maxed") load after every card has its main stats.
    for (const name of state.racers) await loadAchievements(name, force);
    if (state.selectedSkill) loadExtraGains(force);
    $('#updated-at').textContent = 'Loaded ' + new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (!state.selectedSkill) autoSelect();
  }

  function autoSelect() {
    // Open the skill the race leader is training right now.
    const lead = standings()[0];
    const s = lead && summary(lead.p);
    if (s && s.focus[0]) selectSkill(s.focus[0].skill, false);
  }

  function selectSkill(skill, scroll = true) {
    state.selectedSkill = state.selectedSkill === skill && scroll ? null : skill;
    renderSkillGrid(); renderSkillPanel();
    if (state.selectedSkill) {
      loadExtraGains();
      if (scroll) $('#skill-panel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  // ---------- racer list ----------
  function saveRacers() {
    store(STORE_KEY, state.racers);
    const u = new URL(location.href);
    if (u.searchParams.has('racers')) { u.searchParams.delete('racers'); history.replaceState(null, '', u); }
  }
  function msg(text, cls = '') { const el = $('#form-msg'); el.textContent = text; el.className = 'form-msg ' + cls; }

  async function addRacer(raw) {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!/^[a-zA-Z0-9 _-]{1,12}$/.test(name)) { msg('OSRS names are 1–12 letters, numbers, spaces, - or _.', 'bad'); return; }
    if (state.racers.some((r) => keyOf(r) === keyOf(name))) { msg(`${name} is already racing.`, 'bad'); return; }
    state.racers.push(name);
    saveRacers();
    msg(`Added ${name}.`, 'good');
    renderAll();
    await loadPlayer(name);
    await loadAchievements(name, true);
    if (state.selectedSkill) loadExtraGains();
  }

  function removeRacer(name) {
    state.racers = state.racers.filter((r) => keyOf(r) !== keyOf(name));
    delete state.players[keyOf(name)];
    saveRacers();
    msg(`Removed ${name}.`);
    renderAll();
  }

  async function trackRacer(name, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Tracking…'; }
    try {
      await apiPost(`/players/${encodeURIComponent(keyOf(name))}`);
      clearCacheFor(name);
      await loadPlayer(name, true);
      await loadAchievements(name, true);
    } catch (e) {
      const p = state.players[keyOf(name)];
      p.error = `Couldn’t start tracking ${name}: ${e.message}. Check the spelling, or that they’re on the hiscores.`;
      renderAll();
    }
  }

  async function updateRacer(name, btn) {
    if (btn) { btn.disabled = true; btn.textContent = 'Updating…'; }
    try {
      await apiPost(`/players/${encodeURIComponent(keyOf(name))}`);
    } catch (e) {
      if (btn) { btn.textContent = e.status === 429 ? 'Try again in a minute' : 'Update failed'; }
      return;
    }
    clearCacheFor(name);
    const p = state.players[keyOf(name)]; if (p) p.gains = {};
    await loadPlayer(name, true);
    await loadAchievements(name, true);
    if (state.selectedSkill) loadExtraGains(true);
  }

  // ---------- events ----------
  document.addEventListener('click', (ev) => {
    const t = ev.target.closest('[data-skill],[data-remove],[data-track],[data-retry],[data-update],[data-close]');
    if (!t) return;
    if (t.dataset.skill) {
      const fromCard = !t.classList.contains('skill-btn');
      if (fromCard) { state.selectedSkill = null; selectSkill(t.dataset.skill); $('#skill-panel').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
      else selectSkill(t.dataset.skill);
    } else if (t.dataset.remove) removeRacer(t.dataset.remove);
    else if (t.dataset.track) trackRacer(t.dataset.track, t);
    else if (t.dataset.retry) loadPlayer(t.dataset.retry, true);
    else if (t.dataset.update) updateRacer(t.dataset.update, t);
    else if (t.hasAttribute('data-close')) { state.selectedSkill = null; renderSkillGrid(); renderSkillPanel(); }
  });

  $('#add-form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const input = $('#add-input');
    addRacer(input.value); input.value = '';
  });
  $('#refresh-btn').addEventListener('click', () => loadAll(true));
  $('#reset-btn').addEventListener('click', () => {
    unstore(STORE_KEY);
    const u = new URL(location.href); u.searchParams.delete('racers'); history.replaceState(null, '', u);
    state.racers = state.config.racers.slice(); state.players = {};
    msg('Back to the default racers.');
    loadAll();
  });
  $('#share-btn').addEventListener('click', async () => {
    const u = new URL(location.href);
    u.searchParams.set('racers', state.racers.join(','));
    try { await navigator.clipboard.writeText(u.toString()); msg('Share link copied.', 'good'); }
    catch (_) { msg(u.toString()); }
  });

  // ---------- demo data ----------
  function xpForLevel(L) { let pts = 0; for (let l = 1; l < L; l++) pts += Math.floor(l + 300 * Math.pow(2, l / 7)); return Math.floor(pts / 4); }
  const XP_TABLE = Array.from({ length: 100 }, (_, i) => (i === 0 ? 0 : xpForLevel(i)));
  function levelFor(xp) { let l = 1; while (l < 99 && XP_TABLE[l + 1] <= xp) l++; return l; }
  function rng(seed) { let s = 0; for (const c of seed) s = (s * 31 + c.charCodeAt(0)) >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
  function demoPlayer(name) {
    const r = rng(keyOf(name));
    const skills = {}; let total = 0; let lv = 0; let ttm = 0; let ehpSum = 0;
    const wk = {}; const dy = {}; const yr = {};
    const focusSkills = DEFAULT_SKILLS.filter(() => r() < 0.22);
    DEFAULT_SKILLS.forEach((s) => {
      const exp = Math.round(r() < 0.45 ? MAX_XP + r() * 3e6 : 4e6 + r() * 8.8e6);
      const level = levelFor(exp);
      const h = hoursLeft(s, exp).hours || 0; ttm += h;
      const ehp = hoursLeft(s, 0, Math.min(exp, MAX_XP)).hours || 0; ehpSum += ehp;
      skills[s] = { metric: s, experience: exp, level, rank: 0, ehp };
      total += exp; lv += level;
      const m = currentMethod(s, exp);
      const wxp = focusSkills.includes(s) && exp < MAX_XP ? Math.round(Math.min((MAX_XP - exp) * 0.15, (m && m.rate || 1e5) * (2 + r() * 10))) : 0;
      const mk = (x) => ({ experience: { gained: x, start: exp - x, end: exp }, ehp: { gained: m && m.rate ? x / m.rate : 0 } });
      wk[s] = mk(wxp); dy[s] = mk(Math.round(wxp * r() * 0.4)); yr[s] = mk(Math.round(Math.min(exp * 0.3, wxp * (4 + r() * 8) + r() * 1.5e6)));
    });
    const sumG = (o) => { const xp = Object.values(o).reduce((a, g) => a + g.experience.gained, 0); const e = Object.values(o).reduce((a, g) => a + g.ehp.gained, 0); return { experience: { gained: xp }, ehp: { gained: e } }; };
    skills.overall = { metric: 'overall', experience: total, level: lv, rank: 0, ehp: ehpSum };
    wk.overall = sumG(wk); dy.overall = sumG(dy); yr.overall = sumG(yr);
    return {
      achievements: DEFAULT_SKILLS.filter((s) => skills[s].experience >= MAX_XP).slice(0, 2).map((s, i) => ({ name: '99 ' + cap(s), metric: s, createdAt: new Date(Date.now() - (i ? 45 * 864e5 : (1 + r() * 10) * 864e5)).toISOString(), accuracy: 36e5 })),
      details: { username: keyOf(name), displayName: name, ttm, ehp: ehpSum, updatedAt: new Date(Date.now() - r() * 864e5).toISOString(), latestSnapshot: { data: { skills } } },
      gains: {
        week: { startsAt: new Date(Date.now() - 7 * 864e5).toISOString(), endsAt: new Date().toISOString(), data: { skills: wk } },
        day: { startsAt: new Date(Date.now() - 864e5).toISOString(), endsAt: new Date().toISOString(), data: { skills: dy } },
        year: { startsAt: new Date(Date.now() - 365 * 864e5).toISOString(), endsAt: new Date().toISOString(), data: { skills: yr } },
      },
    };
  }

  // ---------- boot ----------
  async function boot() {
    try {
      const res = await fetch('racers.json', { cache: 'no-cache' });
      if (res.ok) Object.assign(state.config, await res.json());
    } catch (_) { /* opened from disk or file missing: use built-in defaults */ }
    document.title = `${state.config.title} · OSRS`;
    $('#site-title').textContent = state.config.title;
    $('#goal-line').textContent = state.config.goal + (DEMO ? ' · demo data' : '');

    const fromUrl = new URLSearchParams(location.search).get('racers');
    const saved = load(STORE_KEY);
    if (fromUrl) state.racers = fromUrl.split(',').map((s) => s.trim()).filter(Boolean).slice(0, 20);
    else if (Array.isArray(saved) && saved.length) state.racers = saved;
    else state.racers = (state.config.racers || []).slice();

    loadAll();
    lastLoad = Date.now();

    // Hiscores are refreshed hourly by a GitHub Action; an open page picks up the new data on its own.
    if (!DEMO) {
      setInterval(() => {
        if (!document.hidden && Date.now() - lastLoad >= AUTO_REFRESH_MS) { lastLoad = Date.now(); loadAll(true); }
      }, 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Date.now() - lastLoad >= AUTO_REFRESH_MS) { lastLoad = Date.now(); loadAll(true); }
      });
    }
  }
  let lastLoad = 0;
  const AUTO_REFRESH_MS = 60 * 60 * 1000;
  boot();
})();
