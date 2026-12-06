// Tennis section of the snapshot. Pure functions (no fetch) so the tests can
// drive them from fixtures. The feed gives whole tournaments; this keeps only
// the followed players' matches, in data/tennis-log.json, and derives each
// player's season line, last result, live match and next match from that log.
import { normTennisEvent, isQualifying, shortEventName } from "../../next/app/lib/espn.js";

const SITE = "https://site.api.espn.com/apis/site/v2/sports";
const DAY = 86400000;

const ymd = (d) => d.toISOString().slice(0, 10).replaceAll("-", "");

export function tennisWindowUrl(tour, from, to) {
  return `${SITE}/tennis/${tour}/scoreboard?dates=${ymd(from)}-${ymd(to)}`;
}

/**
 * Shape guard. An empty events list is legitimate (off-season). What is not
 * legitimate: tournaments under way that list draws but no men's singles
 * draw. That means the feed renamed something, and a quiet "ok" would hide it.
 */
export function checkTennisPayload(payload, now) {
  if (!Array.isArray(payload?.events)) throw new Error("tennis scoreboard has no events array");
  const t = now.getTime();
  const live = payload.events.filter(
    (e) => new Date(e.date).getTime() <= t && new Date(e.endDate || e.date).getTime() >= t && (e.groupings || []).length,
  );
  if (live.length && !live.some((e) => e.groupings.some((g) => g?.grouping?.slug === "mens-singles"))) {
    throw new Error("tournaments are under way but none lists a mens-singles draw (feed shape changed?)");
  }
}

/** Season a tournament belongs to: the "-2027" id suffix, else its start year. */
export function eventYear(ev) {
  const m = /-(\d{4})$/.exec(ev.id || "");
  return m ? Number(m[1]) : new Date(ev.start).getUTCFullYear();
}

/**
 * Fold one scoreboard payload into the log. A finished match is never
 * replaced by an unfinished copy; a champion is never cleared. Unfinished
 * matches that the feed no longer lists are dropped (a rescheduled or
 * withdrawn match must not linger as "next").
 */
export function mergeTennisLog(log, payload, followIds, now) {
  const next = { events: { ...(log?.events || {}) } };
  let seenDraws = 0;
  let unparsed = 0;
  for (const raw of payload.events || []) {
    const ev = normTennisEvent(raw, followIds);
    if (!ev) continue;
    seenDraws += ev.drawSize;
    unparsed += ev.unparsed;
    const old = next.events[ev.id];
    if (!ev.matches.length && !old) continue;
    const matches = {};
    for (const [id, m] of Object.entries(old?.matches || {})) if (m.state === "post") matches[id] = m;
    for (const m of ev.matches) {
      const had = old?.matches?.[m.id];
      if (had && had.state === "post" && m.state !== "post") continue;
      matches[m.id] = m;
    }
    next.events[ev.id] = {
      id: ev.id,
      name: ev.name,
      short: ev.short,
      major: ev.major,
      start: ev.start,
      end: ev.end,
      champion: ev.champion || old?.champion || null,
      matches,
    };
  }
  if (seenDraws >= 8 && unparsed > seenDraws / 2) {
    throw new Error(`tennis: ${unparsed} of ${seenDraws} matches did not parse`);
  }
  const cutoff = now.getTime() - 400 * DAY;
  for (const [id, ev] of Object.entries(next.events)) {
    if (new Date(ev.end).getTime() < cutoff || !Object.keys(ev.matches).length) delete next.events[id];
  }
  return next;
}

/** The rankings feed gives a flag image URL (".../ita.png") or { alt }. */
function countryOf(flag) {
  if (!flag) return "";
  if (typeof flag === "object") return String(flag.alt || "");
  const m = /\/([a-z]{3})\.png/i.exec(flag);
  return m ? m[1].toUpperCase() : /^[A-Z]{3}$/.test(flag) ? flag : "";
}

function withEvent(m, ev) {
  return { ...m, event: ev.short || ev.name, eventId: ev.id, major: ev.major };
}

/** Assemble the tennis section of board.json. */
export function buildTennis({ follows, log, windowPayload, rankings, now, prev }) {
  const table = rankings?.rankings?.[0];
  const ranks = Array.isArray(table?.ranks) ? table.ranks : [];
  let rankingsAsOf = table?.update || null;
  let rankOf = (id) => ranks.find((r) => String(r?.athlete?.id) === String(id)) || null;
  if (ranks.length < 50) {
    // Rankings are a nicety: keep the last good ones instead of failing the
    // whole section, but say how old they are.
    const old = new Map((prev?.players || []).map((p) => [p.id, p]));
    rankingsAsOf = prev?.rankingsAsOf || null;
    rankOf = (id) => {
      const p = old.get(String(id));
      return p ? { current: p.rank, previous: p.prev, points: p.points, athlete: { flag: p.country } } : null;
    };
  }

  const t = now.getTime();
  const events = Object.values(log.events).sort((a, b) => a.start.localeCompare(b.start));
  const year = now.getUTCFullYear();
  const playedThisYear = events.some(
    (ev) => eventYear(ev) === year && Object.values(ev.matches).some((m) => m.state === "post" && !isQualifying(m.round)),
  );
  const statsYear = playedThisYear ? year : year - 1;

  const players = follows.players.map((p) => {
    const id = String(p.id);
    const mine = [];
    for (const ev of events) {
      for (const m of Object.values(ev.matches)) if (m.players.some((x) => x.id === id)) mine.push({ m, ev });
    }
    mine.sort((a, b) => a.m.date.localeCompare(b.m.date));
    let w = 0;
    let l = 0;
    const titles = [];
    for (const ev of events) {
      if (eventYear(ev) === statsYear && ev.champion && ev.champion === p.name) titles.push(ev.short || ev.name);
    }
    for (const { m, ev } of mine) {
      if (eventYear(ev) !== statsYear || m.state !== "post" || isQualifying(m.round) || /walkover/i.test(m.detail)) continue;
      const me = m.players.find((x) => x.id === id);
      if (me.winner) w++;
      else if (m.players.some((x) => x.winner)) l++;
    }
    const done = mine.filter((x) => x.m.state === "post");
    const live = mine.find((x) => x.m.state === "in");
    const next = mine.find((x) => x.m.state === "pre" && new Date(x.m.date).getTime() > t - 12 * 3600000);
    const lastEntry = done[done.length - 1] || null;
    let run = null;
    if (lastEntry) {
      const me = lastEntry.m.players.find((x) => x.id === id);
      run = {
        event: lastEntry.ev.short || lastEntry.ev.name,
        eventId: lastEntry.ev.id,
        round: lastEntry.m.round,
        won: me.winner,
        champion: lastEntry.ev.champion === p.name,
      };
    }
    const r = rankOf(id);
    return {
      id,
      name: p.name,
      short: p.name.split(" ").slice(-1)[0],
      country: countryOf(r?.athlete?.flag),
      rank: Number.isInteger(r?.current) ? r.current : null,
      prev: Number.isInteger(r?.previous) ? r.previous : null,
      points: Number.isFinite(r?.points) ? Math.round(r.points) : null,
      season: { year: statsYear, w, l, titles },
      run,
      live: live ? withEvent(live.m, live.ev) : null,
      next: next ? withEvent(next.m, next.ev) : null,
      last: lastEntry ? withEvent(lastEntry.m, lastEntry.ev) : null,
      recent: done.slice(-8).reverse().map((x) => withEvent(x.m, x.ev)),
    };
  });

  const names = new Map(follows.players.map((p) => [String(p.id), p.name.split(" ").slice(-1)[0]]));
  const tournaments = [];
  for (const raw of windowPayload?.events || []) {
    if (!raw?.id || !raw.date) continue;
    const start = new Date(raw.date).getTime();
    const end = new Date(raw.endDate || raw.date).getTime();
    const phase = t < start ? "pre" : t > end ? "post" : "in";
    if (phase === "post" && t - end > 10 * DAY) continue;
    const logged = log.events[String(raw.id)];
    const followed = new Set();
    for (const m of Object.values(logged?.matches || {})) {
      for (const x of m.players) if (names.has(x.id)) followed.add(names.get(x.id));
    }
    tournaments.push({
      id: String(raw.id),
      name: String(raw.name || ""),
      short: shortEventName(raw.shortName || raw.name || ""),
      major: raw.major === true,
      start: String(raw.date),
      end: String(raw.endDate || raw.date),
      phase,
      champion: logged?.champion || null,
      followed: [...followed].sort(),
    });
  }
  tournaments.sort((a, b) => a.start.localeCompare(b.start));
  const upcoming = tournaments.filter((x) => x.phase === "pre");
  const keep = [
    ...tournaments.filter((x) => x.phase !== "pre"),
    ...upcoming.slice(0, 8),
    ...upcoming.slice(8).filter((x) => x.major),
  ];

  return {
    tour: follows.tour,
    rankingsAsOf,
    players,
    tournaments: keep,
  };
}
