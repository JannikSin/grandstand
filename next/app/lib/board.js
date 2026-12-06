// Snapshot -> what goes on the screen, and how a live refresh folds into the
// snapshot. Pure: no fetch, no DOM, `now` is a parameter.
import { dayDiff } from "./time.js";
import { isQualifying } from "./espn.js";

export const HOUR = 3600000;
export const DAY = 24 * HOUR;

/** Sessions that earn a row on the board. Practice shows only in the detail sheet. */
const F1_LISTED = new Set(["Qual", "SS", "SR", "Race"]);

/** How long each kind of thing can plausibly run, for "should be under way". */
const RUNS_FOR = { basketball: 3 * HOUR, football: 4.5 * HOUR, f1: 3 * HOUR, tennis: 6 * HOUR };

/** Flatten the snapshot into one list of dated things. */
export function collectItems(board) {
  const items = [];
  for (const team of board?.teams || []) {
    for (const g of team.games || []) {
      items.push({ key: `g:${g.id}`, kind: "game", sport: team.kind, team, g, when: Date.parse(g.date), state: g.state, tbd: g.tbd });
    }
  }
  for (const ev of board?.f1?.events || []) {
    for (const s of ev.sessions || []) {
      if (!F1_LISTED.has(s.type)) continue;
      items.push({ key: `f:${s.id}`, kind: "f1", sport: "f1", ev, s, when: Date.parse(s.date), state: s.state, tbd: s.tbd });
    }
  }
  const seen = new Set();
  for (const p of board?.tennis?.players || []) {
    for (const m of [p.live, p.next, ...(p.recent || [])]) {
      if (!m || seen.has(m.id)) continue;
      seen.add(m.id);
      const who = (board.tennis.players || []).filter((x) => m.players.some((y) => y.id === x.id));
      items.push({ key: `t:${m.id}`, kind: "tennis", sport: "tennis", m, who, when: Date.parse(m.date), state: m.state, tbd: m.tbd });
    }
  }
  return items.filter((i) => Number.isFinite(i.when));
}

/** Snapshot says "not started" but the clock says it has: waiting on a score. */
export function overdue(item, now) {
  return item.state === "pre" && !item.tbd && now >= item.when && now < item.when + (RUNS_FOR[item.sport] || 3 * HOUR);
}

function pickHero(items, now) {
  const playable = items.filter((i) => i.state !== "off");
  const live = playable.filter((i) => i.state === "in").sort((a, b) => a.when - b.when);
  if (live.length) return live[0];
  const due = playable.filter((i) => overdue(i, now)).sort((a, b) => a.when - b.when);
  if (due.length) return due[0];
  const soon = playable.filter((i) => i.state === "pre" && i.when > now && i.when - now < 18 * HOUR).sort((a, b) => a.when - b.when);
  const fresh = playable.filter((i) => i.state === "post" && now - i.when < 10 * HOUR).sort((a, b) => b.when - a.when);
  // A result from the last few hours beats something half a day away.
  if (fresh.length && (!soon.length || soon[0].when - now > 6 * HOUR)) return fresh[0];
  if (soon.length) return soon[0];
  if (fresh.length) return fresh[0];
  const next = playable.filter((i) => i.state === "pre" && i.when > now).sort((a, b) => a.when - b.when);
  if (next.length) return next[0];
  const last = playable.filter((i) => i.state === "post").sort((a, b) => b.when - a.when);
  return last[0] || null;
}

/** Followed drivers' places in one session, best first. */
export function followedOrder(f1, session) {
  const byId = new Map((f1?.drivers || []).map((d) => [d.id, d]));
  return (session?.order || [])
    .filter((o) => byId.get(o.id)?.followed)
    .map((o) => ({ ...byId.get(o.id), rank: byId.get(o.id).pos, pos: o.pos }))
    .sort((a, b) => a.pos - b.pos);
}

/** The grid for a race that has not run: the weekend's finished qualifying. */
export function gridFor(ev, session) {
  if (!ev || !session || session.state !== "pre") return null;
  const want = session.type === "SR" ? "SS" : "Qual";
  const q = ev.sessions.find((s) => s.type === want && s.state === "post" && s.order.length);
  return q || null;
}

function quietLines(board, items, now) {
  const lines = [];
  for (const team of board?.teams || []) {
    if (team.phase !== "over") continue;
    const text = team.schedulePending
      ? `${team.label} is between seasons. The new schedule is not published yet.`
      : `${team.label} finished ${team.record}${team.standing ? `, ${team.standing}` : ""}.`;
    lines.push({ key: team.key, kind: "team", team, text });
  }
  const f1 = board?.f1;
  if (f1?.over) {
    const champ = f1.drivers?.[0];
    const next = f1.nextSeason;
    const tail = next?.published && next.events[0] ? `${next.year} starts ${dateWord(next.events[0].start)}.` : `The ${next?.year || f1.season + 1} calendar is not published yet.`;
    lines.push({ key: "f1", kind: "f1", text: `Formula 1 ${f1.season} is finished${champ ? `: ${champ.name} is champion` : ""}. ${tail}` });
  }
  const tennis = board?.tennis;
  if (tennis) {
    const active = items.some((i) => i.kind === "tennis" && Math.abs(i.when - now) < 6 * DAY);
    const under = (tennis.tournaments || []).some((x) => Date.parse(x.start) <= now && Date.parse(x.end) >= now && x.followed.length);
    if (!active && !under) {
      const up = (tennis.tournaments || []).filter((x) => Date.parse(x.start) > now);
      const major = up.find((x) => x.major);
      const first = up.find((x) => !/next gen/i.test(x.name)) || up[0];
      let text = "Tennis is between tournaments.";
      if (first) text = `Tennis is back ${dateWord(first.start)} (${first.short}).`;
      if (major && major !== first) text += ` ${major.short} starts ${dateWord(major.start)}.`;
      lines.push({ key: "tennis", kind: "tennis", text });
    }
  }
  return lines;
}

const mdFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric" });
const dateWord = (iso) => mdFmt.format(new Date(iso));

/**
 * Everything the home screen shows, in order: hero, other live things, what
 * is next, recent results, where everyone stands, and one line per quiet sport.
 */
export function buildBoard(board, now) {
  const items = collectItems(board);
  const hero = pickHero(items, now);
  const rest = items.filter((i) => i !== hero);

  const live = rest.filter((i) => i.state === "in" || overdue(i, now)).sort((a, b) => a.when - b.when);
  const liveKeys = new Set(live.map((i) => i.key));

  let next = rest
    .filter((i) => !liveKeys.has(i.key) && (i.state === "pre" || i.state === "off") && i.when > now - 2 * HOUR)
    .sort((a, b) => a.when - b.when);
  const week = next.filter((i) => i.when - now < 8 * DAY);
  next = (week.length >= 3 ? week : next.filter((i) => i.when - now < 75 * DAY).slice(0, 3)).slice(0, 7);

  let results = rest.filter((i) => i.state === "post" && now - i.when < 7 * DAY).sort((a, b) => b.when - a.when);
  if (!results.length) {
    // Quiet stretch: still show the last thing each in-season follow did.
    const lastOf = new Map();
    for (const i of rest.filter((x) => x.state === "post" && now - x.when < 21 * DAY).sort((a, b) => b.when - a.when)) {
      const group = i.kind === "game" ? i.team.key : i.kind;
      if (!lastOf.has(group)) lastOf.set(group, i);
    }
    results = [...lastOf.values()];
  }
  results = results.slice(0, 6);

  const generated = Date.parse(board?.generatedAt || "");
  const failed = Object.entries(board?.sources || {})
    .filter(([, s]) => !s.ok)
    .map(([key, s]) => ({ key, since: s.at }));

  return {
    hero,
    live,
    next,
    results,
    teams: (board?.teams || []).filter((t) => t.phase !== "over"),
    f1: board?.f1 || null,
    tennis: board?.tennis || null,
    quiet: quietLines(board, items, now),
    generatedAt: Number.isFinite(generated) ? generated : null,
    stale: Number.isFinite(generated) ? now - generated > 36 * HOUR : true,
    failed,
    empty: !items.length,
    today: dayDiff(now, now),
  };
}

/** Set scores from the first-listed player's side: "6-7(7) 7-6(2) 6-3". */
export function setsText(a, b) {
  const out = [];
  for (let i = 0; i < Math.max(a.sets.length, b.sets.length); i++) {
    const x = a.sets[i];
    const y = b.sets[i];
    if (!x || !y) continue;
    const tb = x.tb !== null && y.tb !== null ? `(${Math.min(x.tb, y.tb)})` : "";
    out.push(`${x.g}-${y.g}${tb}`);
  }
  return out.join(" ");
}

// ---- folding live refreshes into the snapshot -------------------------------

/** "4-5" + a new win -> "5-5". Leaves anything it does not recognise alone. */
export function bumpRecord(record, win) {
  const m = /^(\d+)-(\d+)(.*)$/.exec(record || "");
  if (!m) return record;
  return `${Number(m[1]) + (win ? 1 : 0)}-${Number(m[2]) + (win ? 0 : 1)}${m[3]}`;
}

/** Replace one game in a team's list with a fresher copy of itself. */
export function applyGame(board, teamKey, game) {
  if (!board || !game) return board;
  return {
    ...board,
    teams: board.teams.map((team) => {
      if (team.key !== teamKey) return team;
      const old = team.games.find((g) => g.id === game.id);
      if (!old) return team;
      // The per-game feed has no broadcast list worth trusting less than the
      // schedule's; keep what the snapshot knew when the live copy is blank.
      const merged = { ...old, ...game, tv: game.tv || old.tv, note: game.note || old.note };
      const finishedNow = old.state !== "post" && merged.state === "post" && merged.win !== null;
      return {
        ...team,
        record: finishedNow ? bumpRecord(team.record, merged.win) : team.record,
        games: team.games.map((g) => (g.id === game.id ? merged : g)),
      };
    }),
  };
}

/** Replace one F1 weekend with a fresher copy (same id). */
export function applyF1Event(board, ev) {
  if (!board?.f1 || !ev) return board;
  if (!board.f1.events.some((e) => e.id === ev.id)) return board;
  const slim = { ...ev, sessions: ev.sessions.map((s) => ({ ...s, order: s.order.map(({ pos, id }) => ({ pos, id })) })) };
  return { ...board, f1: { ...board.f1, events: board.f1.events.map((e) => (e.id === ev.id ? { ...slim, ...(e.gp ? { gp: e.gp } : {}) } : e)) } };
}

/** Fresh championship tables (parseStandings output) onto the snapshot's drivers and teams. */
export function applyF1Standings(board, fresh) {
  if (!board?.f1 || !fresh?.drivers?.length) return board;
  const d = new Map(fresh.drivers.map((x) => [x.id, x]));
  const c = new Map((fresh.constructors || []).map((x) => [x.name, x]));
  const drivers = board.f1.drivers.map((x) => (d.has(x.id) ? { ...x, pos: d.get(x.id).pos, points: d.get(x.id).points } : x)).sort((a, b) => a.pos - b.pos);
  const constructors = board.f1.constructors.map((x) => (c.has(x.name) ? { ...x, pos: c.get(x.name).pos, points: c.get(x.name).points } : x)).sort((a, b) => a.pos - b.pos);
  return { ...board, f1: { ...board.f1, drivers, constructors } };
}

/** Championship points across the table: changes when a race has been scored. */
export const f1PointsTotal = (f1) => (f1?.drivers || []).reduce((n, x) => n + (Number(x.points) || 0), 0);

/**
 * Fold fresh tournament data (normTennisEvent output) into the players:
 * live match, next match, and any result newer than the snapshot knew.
 */
export function applyTennisEvents(board, events, now) {
  if (!board?.tennis || !Array.isArray(events)) return board;
  const players = board.tennis.players.map((p) => {
    const mine = [];
    for (const ev of events) {
      for (const m of ev.matches) {
        if (m.players.some((x) => x.id === p.id)) mine.push({ ...m, event: ev.short, eventId: ev.id, major: ev.major });
      }
    }
    if (!mine.length) return p;
    mine.sort((a, b) => a.date.localeCompare(b.date));
    const known = new Set((p.recent || []).map((m) => m.id));
    const fresh = mine.filter((m) => m.state === "post" && !known.has(m.id) && (!p.last || m.date > p.last.date));
    let { w, l } = p.season;
    for (const m of fresh) {
      if (isQualifying(m.round) || /walkover/i.test(m.detail)) continue;
      if (m.players.find((x) => x.id === p.id)?.winner) w++;
      else if (m.players.some((x) => x.winner)) l++;
    }
    const recent = [...fresh.reverse(), ...(p.recent || [])].slice(0, 8);
    return {
      ...p,
      season: { ...p.season, w, l },
      live: mine.find((m) => m.state === "in") || null,
      next: mine.find((m) => m.state === "pre" && Date.parse(m.date) > now - 12 * HOUR) || null,
      last: recent[0] || p.last,
      recent,
    };
  });
  return { ...board, tennis: { ...board.tennis, players } };
}

/** Patch one tennis match's state and set scores (from the small per-match feed). */
export function applyTennisMatch(board, matchId, patch) {
  if (!board?.tennis) return board;
  const fix = (m) => {
    if (!m || m.id !== matchId) return m;
    return {
      ...m,
      state: patch.state || m.state,
      detail: patch.detail || m.detail,
      players: m.players.map((x) => ({
        ...x,
        sets: patch.sets?.[x.id] || x.sets,
        winner: patch.winner ? patch.winner === x.id : x.winner,
      })),
    };
  };
  return {
    ...board,
    tennis: { ...board.tennis, players: board.tennis.players.map((p) => ({ ...p, live: fix(p.live), next: fix(p.next) })) },
  };
}
