// Pure normalizers: ESPN site API payloads -> the compact shapes in
// docs/SCHEMAS.md (board.json). Shared by the snapshot pipeline (node) and
// the open app's live refresh (browser), so both read a feed the same way.
// No fetch, no DOM, no Date.now(): everything here is testable from fixtures.

const str = (v) => (typeof v === "string" ? v : v == null ? "" : String(v));

/** ESPN rank 99 (or 0) means unranked. */
function rank(c) {
  const r = c?.curatedRank?.current;
  return Number.isInteger(r) && r > 0 && r < 99 ? r : null;
}

/** Score arrives as "72" (scoreboard) or { value, displayValue } (schedule). */
function score(c) {
  const raw = c?.score;
  const v = raw && typeof raw === "object" ? (raw.displayValue ?? raw.value) : raw;
  if (v === undefined || v === null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function tvOf(comp) {
  const names = [];
  for (const b of comp?.broadcasts || []) {
    if (b?.media?.shortName) names.push(str(b.media.shortName));
    for (const n of b?.names || []) names.push(str(n));
  }
  for (const b of comp?.geoBroadcasts || []) if (b?.media?.shortName) names.push(str(b.media.shortName));
  if (!names.length && comp?.broadcast) names.push(str(comp.broadcast));
  return [...new Set(names.filter(Boolean))].slice(0, 2).join(", ") || null;
}

/**
 * State is one of: pre | in | post | off (postponed, canceled, anything that
 * is finished without being played). `detail` is ESPN's short human line
 * ("Final/2OT", "Postponed").
 */
function stateOf(status) {
  const t = status?.type || {};
  const name = str(t.name);
  if (/POSTPONED|CANCELED|CANCELLED|SUSPENDED|FORFEIT|ABANDONED/.test(name)) return "off";
  if (t.state === "pre" || t.state === "in" || t.state === "post") return t.state;
  return null;
}

/**
 * One team game (college basketball or football) from either a team
 * schedule event or a scoreboard event. Returns null when the event does
 * not carry the two sides and a date: callers count nulls as parse failures.
 */
export function normGame(ev, teamId) {
  const comp = ev?.competitions?.[0];
  const sides = comp?.competitors;
  if (!comp || !Array.isArray(sides) || sides.length !== 2 || !ev.date) return null;
  const us = sides.find((s) => str(s?.team?.id) === str(teamId));
  const them = sides.find((s) => s !== us);
  if (!us || !them?.team) return null;
  const status = comp.status || ev.status;
  const state = stateOf(status);
  if (!state) return null;
  const usScore = score(us);
  const themScore = score(them);
  const played = state === "post" && usScore !== null && themScore !== null;
  return {
    id: str(ev.id),
    date: str(ev.date),
    tbd: comp.timeValid === false || ev.timeValid === false,
    state,
    detail: str(status?.type?.shortDetail || status?.type?.detail || ""),
    clock: state === "in" ? str(status?.displayClock || "") : "",
    period: state === "in" ? Number(status?.period) || 0 : 0,
    where: comp.neutralSite ? "neutral" : us.homeAway === "home" ? "home" : "away",
    opp: {
      name: str(them.team.shortDisplayName || them.team.location || them.team.displayName),
      abbr: str(them.team.abbreviation),
      rank: rank(them),
    },
    usRank: rank(us),
    us: state === "pre" ? null : usScore,
    them: state === "pre" ? null : themScore,
    win: played ? usScore > themScore : null,
    tv: tvOf(comp),
    venue: str(comp.venue?.fullName || ""),
    city: [comp.venue?.address?.city, comp.venue?.address?.state].filter(Boolean).map(str).join(", "),
    note: str(comp.notes?.[0]?.headline || ""),
  };
}

/** Whole team schedule payload -> { record, standing, season, games }. */
export function normTeamSchedule(payload, teamId) {
  const events = Array.isArray(payload?.events) ? payload.events : null;
  if (!events) throw new Error("schedule payload has no events array");
  const games = [];
  let dropped = 0;
  for (const ev of events) {
    const g = normGame(ev, teamId);
    if (g) games.push(g);
    else dropped++;
  }
  if (events.length && !games.length) throw new Error(`schedule had ${events.length} events, none parsed`);
  games.sort((a, b) => a.date.localeCompare(b.date));
  return {
    record: str(payload.team?.recordSummary || ""),
    standing: str(payload.team?.standingSummary || ""),
    season: str(payload.season?.displayName || payload.season?.year || ""),
    seasonYear: Number(payload.season?.year) || null,
    games,
    dropped,
  };
}

const SESSION_NAMES = {
  FP1: "Practice 1",
  FP2: "Practice 2",
  FP3: "Practice 3",
  SS: "Sprint qualifying",
  SR: "Sprint",
  Qual: "Qualifying",
  Race: "Race",
};

/** One F1 race weekend from the ESPN racing scoreboard. */
export function normF1Event(ev) {
  if (!ev?.id || !Array.isArray(ev.competitions) || !ev.competitions.length) return null;
  const sessions = [];
  for (const c of ev.competitions) {
    const abbr = str(c?.type?.abbreviation);
    const state = stateOf(c?.status);
    if (!abbr || !c.date || !state) continue;
    const order = (c.competitors || [])
      .filter((x) => x?.id && Number.isInteger(x.order))
      .sort((a, b) => a.order - b.order)
      .map((x) => ({ pos: x.order, id: str(x.id), name: str(x.athlete?.displayName || x.athlete?.fullName || "") }));
    sessions.push({
      id: str(c.id),
      type: abbr,
      label: SESSION_NAMES[abbr] || abbr,
      date: str(c.date),
      tbd: c.timeValid === false,
      state,
      tv: tvOf(c),
      // Before a session runs ESPN lists the entry list in an arbitrary
      // order; an order only means something once the session has started.
      order: state === "pre" ? [] : order,
    });
  }
  if (!sessions.length) return null;
  sessions.sort((a, b) => a.date.localeCompare(b.date));
  return {
    id: str(ev.id),
    name: str(ev.name),
    short: str(ev.shortName || ev.name).replace(/\s+GP$/, " Grand Prix"),
    circuit: str(ev.circuit?.fullName || ""),
    city: str(ev.circuit?.address?.city || ""),
    country: str(ev.circuit?.address?.country || ""),
    start: sessions[0].date,
    end: sessions[sessions.length - 1].date,
    sessions,
  };
}

const stat = (entry, name) => (entry?.stats || []).find((s) => s.name === name)?.displayValue;

/** ESPN standings payload -> { drivers, constructors } (no teams yet). */
export function parseStandings(payload) {
  const kids = Array.isArray(payload?.children) ? payload.children : [];
  const pick = (word) => kids.find((c) => new RegExp(word, "i").test(c?.name || ""))?.standings?.entries || [];
  const drivers = pick("driver")
    .map((e) => ({
      pos: Number(stat(e, "rank")),
      id: String(e?.athlete?.id || ""),
      code: String(e?.athlete?.abbreviation || "").slice(0, 3).toUpperCase(),
      name: String(e?.athlete?.displayName || ""),
      points: Number(stat(e, "championshipPts")),
    }))
    .filter((d) => d.id && d.name && Number.isFinite(d.pos) && Number.isFinite(d.points));
  const constructors = pick("constructor")
    .map((e) => ({
      pos: Number(stat(e, "rank")),
      name: String(e?.team?.displayName || e?.team?.name || ""),
      points: Number(stat(e, "points")),
      color: /^[0-9a-f]{6}$/i.test(e?.team?.color || "") ? e.team.color.toLowerCase() : null,
    }))
    .filter((c) => c.name && Number.isFinite(c.pos) && Number.isFinite(c.points));
  drivers.sort((a, b) => a.pos - b.pos);
  constructors.sort((a, b) => a.pos - b.pos);
  return { drivers, constructors };
}

/** One tennis match (a "competition") -> compact match, or null if unusable. */
export function normTennisMatch(c) {
  if (!c?.id || !Array.isArray(c.competitors) || c.competitors.length !== 2) return null;
  const state = stateOf(c.status);
  if (!state) return null;
  const players = c.competitors.map((x) => ({
    id: str(x.id || ""),
    name: str(x.athlete?.displayName || ""),
    short: str(x.athlete?.shortName || x.athlete?.displayName || ""),
    rank: rank(x),
    winner: x.winner === true,
    sets: (x.linescores || []).map((l) => ({
      g: Number(l.value) || 0,
      tb: Number.isInteger(l.tiebreak) ? l.tiebreak : null,
    })),
  }));
  if (!players[0].name && !players[1].name) return null;
  return {
    id: str(c.id),
    date: str(c.date || ""),
    tbd: c.timeValid === false,
    round: str(c.round?.displayName || ""),
    state,
    detail: str(c.status?.type?.description || ""),
    court: str(c.venue?.court || ""),
    tv: tvOf(c),
    players,
  };
}

/**
 * One tournament from the ATP scoreboard. Keeps only men's singles matches
 * that involve a followed player id, plus the final (for the champion).
 */
export function normTennisEvent(ev, followIds) {
  if (!ev?.id || !ev.date) return null;
  const follow = new Set((followIds || []).map(str));
  const singles = (ev.groupings || []).find((g) => g?.grouping?.slug === "mens-singles");
  const all = singles?.competitions || [];
  const matches = [];
  let champion = null;
  let unparsed = 0;
  for (const c of all) {
    const m = normTennisMatch(c);
    if (!m) {
      unparsed++;
      continue;
    }
    if (/^final$/i.test(m.round) && m.state === "post") {
      const w = m.players.find((p) => p.winner);
      if (w) champion = w.name;
    }
    if (m.players.some((p) => follow.has(p.id))) matches.push(m);
  }
  matches.sort((a, b) => a.date.localeCompare(b.date));
  return {
    id: str(ev.id),
    name: str(ev.name),
    short: shortEventName(ev.shortName || ev.name),
    major: ev.major === true,
    start: str(ev.date),
    end: str(ev.endDate || ev.date),
    drawSize: all.length,
    unparsed,
    champion,
    matches,
  };
}

/** "Brisbane International presented by ANZ" -> "Brisbane International". */
export function shortEventName(name) {
  return str(name)
    .replace(/\s+present(ed|ado)\s+(by|por)\s+.*$/i, "")
    .trim();
}

/** Rounds that are not part of the main draw (kept out of season records). */
export function isQualifying(round) {
  return /qualif/i.test(round || "");
}
