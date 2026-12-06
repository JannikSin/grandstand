// F1 section of the snapshot. Sessions, grids and results come from ESPN's
// racing scoreboard (it has a session's order within minutes; jolpica lagged
// qualifying by ten hours when checked). jolpica supplies only what ESPN
// lacks: which team each driver races for.
import { normF1Event, parseStandings } from "../../next/app/lib/espn.js";

export { parseStandings };

const SITE = "https://site.api.espn.com/apis/site/v2/sports/racing/f1";
const STANDINGS = "https://site.api.espn.com/apis/v2/sports/racing/f1/standings";
const JOLPICA = "https://api.jolpi.ca/ergast/f1";
const DAY = 86400000;

export const norm = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+f1\s+team$/, "")
    .trim();

/** jolpica driver standings -> Map(normalized family name -> team name). */
export function parseTeamMap(payload) {
  const list = payload?.MRData?.StandingsTable?.StandingsLists?.[0]?.DriverStandings || [];
  const map = new Map();
  for (const row of list) {
    const team = row?.Constructors?.[row.Constructors.length - 1]?.name;
    if (row?.Driver?.familyName && team) map.set(norm(row.Driver.familyName), String(team).replace(/\s+F1\s+Team$/i, ""));
  }
  return map;
}

/** Attach team + colour + followed flag; pure so tests can drive it. */
export function joinStandings({ drivers, constructors }, teamMap, follows, prevDrivers = []) {
  const wantTeams = new Set((follows.teams || []).map(norm));
  const wantDrivers = (follows.drivers || []).map(norm);
  const old = new Map(prevDrivers.map((d) => [d.id, d.team]));
  const cons = constructors.map((c) => ({ ...c, followed: wantTeams.has(norm(c.name)) }));
  const colorOf = (team) => cons.find((c) => norm(c.name) === norm(team))?.color || null;
  const out = drivers.map((d) => {
    const n = norm(d.name);
    const family = [...teamMap.keys()].find((k) => n.endsWith(k));
    const team = (family && teamMap.get(family)) || old.get(d.id) || "";
    const last = n.split(" ").slice(-1)[0];
    const named = wantDrivers.some((w) => w === n || (w.split(" ").slice(-1)[0] === last && w[0] === n[0]));
    // named = followed in his own right; followed also covers a followed team's drivers
    return { ...d, team, color: colorOf(team), named, followed: named || wantTeams.has(norm(team)) };
  });
  return { drivers: out, constructors: cons };
}

function trimEvents(events, followedIds, now) {
  const t = now.getTime();
  const done = events.filter((e) => e.sessions.every((s) => s.state === "post" || s.state === "off"));
  const lastDone = done[done.length - 1];
  const open = events.filter((e) => !done.includes(e));
  const detailed = new Set([lastDone?.id, open[0]?.id].filter(Boolean));
  for (const e of events) {
    if (new Date(e.start).getTime() - DAY < t && new Date(e.end).getTime() + DAY > t) detailed.add(e.id);
  }
  return events.map((e) => {
    if (detailed.has(e.id)) return { ...e, sessions: e.sessions.map((s) => ({ ...s, order: s.order.map(({ pos, id }) => ({ pos, id })) })) };
    return {
      ...e,
      sessions: e.sessions
        .filter((s) => s.type === "Race" || s.type === "SR")
        .map((s) => ({
          ...s,
          order: s.order.filter((o) => o.pos <= 3 || followedIds.has(o.id)).map(({ pos, id }) => ({ pos, id })),
        })),
    };
  });
}

async function seasonEvents(fetchJson, year) {
  const payload = await fetchJson(`${SITE}/scoreboard?dates=${year}0101-${year}1231&limit=100`);
  if (!Array.isArray(payload?.events)) throw new Error("f1 scoreboard has no events array");
  const events = payload.events.map(normF1Event).filter(Boolean);
  events.sort((a, b) => a.start.localeCompare(b.start));
  return { events, raw: payload.events.length };
}

export async function buildF1({ follows, fetchJson, now, prev }) {
  const current = await fetchJson(`${SITE}/scoreboard`);
  const year = Number(current?.leagues?.[0]?.season?.year);
  if (!Number.isInteger(year) || year < 2020) throw new Error("f1 scoreboard did not say which season it is");

  const season = await seasonEvents(fetchJson, year);
  const events = season.events.filter((e) => new Date(e.start).getUTCFullYear() === year);
  if (!events.length) throw new Error(`f1 ${year}: ${season.raw} events listed, none parsed`);

  const standings = parseStandings(await fetchJson(STANDINGS));
  if (standings.drivers.length < 10) throw new Error(`f1 standings parsed only ${standings.drivers.length} drivers`);

  let teamMap = new Map();
  try {
    teamMap = parseTeamMap(await fetchJson(`${JOLPICA}/current/driverstandings.json`));
  } catch (err) {
    console.error(`board f1: team map unavailable, using last known teams (${err?.message || err})`);
  }
  // Official race names without the title sponsor ("Abu Dhabi Grand Prix"),
  // matched to ESPN's weekends by race day. Cosmetic: failure keeps ESPN's name.
  try {
    const cal = await fetchJson(`${JOLPICA}/${year}.json?limit=100`);
    const byDay = new Map((cal?.MRData?.RaceTable?.Races || []).map((r) => [r.date, String(r.raceName || "")]));
    for (const e of events) {
      const race = e.sessions.find((x) => x.type === "Race");
      const gp = race && byDay.get(race.date.slice(0, 10));
      if (gp) e.gp = gp;
    }
  } catch (err) {
    console.error(`board f1: official race names unavailable (${err?.message || err})`);
  }
  const prevGp = new Map((prev?.events || []).filter((e) => e.gp).map((e) => [e.id, e.gp]));
  for (const e of events) if (!e.gp && prevGp.has(e.id)) e.gp = prevGp.get(e.id);

  const joined = joinStandings(standings, teamMap, follows, prev?.drivers || []);
  const followedIds = new Set(joined.drivers.filter((d) => d.followed).map((d) => d.id));

  // Names for ids that appear in a session but not in the standings table
  // (a reserve driver running a practice session).
  const names = {};
  const known = new Set(joined.drivers.map((d) => d.id));
  for (const raw of season.events) {
    for (const s of raw.sessions) for (const o of s.order) if (!known.has(o.id) && o.name) names[o.id] = o.name;
  }

  // Season over: is next year's calendar published yet?
  let nextSeason = null;
  const last = events[events.length - 1];
  const over = events.every((e) => e.sessions.every((s) => s.state === "post" || s.state === "off"));
  if (over || now.getTime() > new Date(last.end).getTime() + DAY) {
    let upcoming = [];
    try {
      const next = await seasonEvents(fetchJson, year + 1);
      upcoming = next.events.filter((e) => new Date(e.start).getUTCFullYear() === year + 1);
    } catch {
      /* not published is the normal case in December */
    }
    nextSeason = {
      year: year + 1,
      published: upcoming.length > 0,
      events: upcoming.slice(0, 3).map((e) => ({ ...e, sessions: e.sessions.map((s) => ({ ...s, order: [] })) })),
    };
  }

  return {
    season: year,
    over,
    events: trimEvents(events, followedIds, now),
    drivers: joined.drivers,
    constructors: joined.constructors,
    names,
    nextSeason,
  };
}
