// Snapshot pipeline: reads data/follows.json, asks ESPN (and jolpica for the
// driver -> team map), writes data/board.json. The open app paints from this
// file first and then refreshes live scores itself (next/app/live.js).
//
// Rules (docs/SCHEMAS.md, "board.json"):
//  - a source counts as OK only when the fields we need actually parsed;
//    "fetched fine, parsed nothing" is a failure and keeps the last good section
//  - seasons come from the feeds and today's date, never from a constant
//  - every run stamps generatedAt, so every run produces a commit
//  - exit code 1 only when every source failed (a red run), otherwise the
//    good sections ship and the failed ones carry their own age and error
import { existsSync, readFileSync } from "node:fs";
import { fetchJson, saveData, DATA_DIR } from "../lib/common.mjs";
import { normTeamSchedule } from "../../next/app/lib/espn.js";
import { buildTennis, mergeTennisLog, tennisWindowUrl, checkTennisPayload } from "./tennis.mjs";
import { buildF1 } from "./f1.mjs";

const SITE = "https://site.api.espn.com/apis/site/v2/sports";
const args = new Set(process.argv.slice(2));
// Optional part names (teams, f1, tennis) rebuild only those sections and
// carry the rest over untouched; no part name rebuilds everything. The three
// scripts the scheduled workflow calls each run one part.
const PARTS = ["teams", "f1", "tennis"];
const only = PARTS.filter((p) => args.has(p));
const wants = (part) => !only.length || only.includes(part);
const now = new Date();

function load(name, fallback) {
  const p = DATA_DIR + name;
  if (!existsSync(p)) return fallback;
  try {
    return JSON.parse(readFileSync(p, "utf8"));
  } catch {
    return fallback;
  }
}

const follows = load("follows.json", null);
if (!follows) {
  console.error("board: data/follows.json is missing or unreadable");
  process.exit(1);
}
const prev = load("board.json", {});
// Stamps of sections this run does not touch are carried over as they were.
const sources = { ...(prev.sources || {}) };

/** Run one source; on failure keep the previous section and record why. */
async function source(key, fallback, fn) {
  const tried = now.toISOString();
  try {
    const value = await fn();
    sources[key] = { ok: true, at: tried };
    console.log(`board ${key}: ok`);
    return value;
  } catch (err) {
    const last = prev.sources?.[key];
    sources[key] = { ok: false, at: last?.at || null, tried, err: String(err?.message || err).slice(0, 200) };
    console.error(`board ${key}: FAILED, kept last good data (${err?.message || err})`);
    return fallback;
  }
}

// ---- teams -----------------------------------------------------------------

function teamPhase(games) {
  const t = now.getTime();
  const upcoming = games.filter((g) => g.state === "pre" || g.state === "in");
  const last = [...games].reverse().find((g) => g.state === "post");
  if (upcoming.length) {
    const first = new Date(upcoming[0].date).getTime();
    // A first game months away is a published schedule, not a season in play.
    return first - t > 45 * 86400000 && !last ? "ahead" : "live";
  }
  // Nothing scheduled: a few days of grace covers the wait for a bowl or
  // tournament selection, after that the season reads as finished.
  if (last && t - new Date(last.date).getTime() < 4 * 86400000) return "live";
  return "over";
}

async function buildTeam(team) {
  const base = `${SITE}/${team.league}/teams/${team.teamId}/schedule`;
  // seasontype=2 must be explicit: a typeless query returns 0 events before
  // a season starts. 3 = postseason (bowls, conference and NCAA tournaments).
  const regular = normTeamSchedule(await fetchJson(`${base}?seasontype=2`), team.teamId);
  let post = { games: [] };
  try {
    post = normTeamSchedule(await fetchJson(`${base}?seasontype=3`), team.teamId);
  } catch {
    /* postseason is optional; an empty or odd payload is not a failure */
  }
  const byId = new Map();
  for (const g of [...regular.games, ...post.games]) byId.set(g.id, g);
  const games = [...byId.values()].sort((a, b) => a.date.localeCompare(b.date));
  const old = (prev.teams || []).find((x) => x.key === team.key);
  if (!games.length) {
    // New season exists at ESPN but its schedule is not published yet.
    if (old?.games?.length) return { ...old, phase: "over", schedulePending: true };
    throw new Error("no games in the schedule and no earlier snapshot to keep");
  }
  const ranked = [...games].reverse().find((g) => g.state !== "pre" && g.usRank);
  const lastPlayed = [...games].reverse().find((g) => g.state === "post");
  return {
    key: team.key,
    name: team.name,
    label: team.label,
    kind: team.kind,
    league: team.league,
    teamId: String(team.teamId),
    season: regular.season,
    record: regular.record,
    standing: regular.standing,
    rank: lastPlayed && ranked === lastPlayed ? ranked.usRank : (games.find((g) => g.state === "pre")?.usRank ?? null),
    phase: teamPhase(games),
    schedulePending: false,
    games,
  };
}

// ---- run -------------------------------------------------------------------

let teams = prev.teams || [];
if (wants("teams")) {
  teams = [];
  for (const key of Object.keys(sources)) if (key.startsWith("team:")) delete sources[key];
  for (const team of follows.teams || []) {
    const old = (prev.teams || []).find((x) => x.key === team.key) || null;
    const built = await source(`team:${team.key}`, old, () => buildTeam(team));
    if (built) teams.push(built);
  }
}

let f1 = prev.f1 || null;
if (follows.f1 && wants("f1")) f1 = await source("f1", f1, () => buildF1({ follows: follows.f1, fetchJson, now, prev: prev.f1 }));

let tennis = prev.tennis || null;
if (follows.tennis && wants("tennis")) {
  tennis = await source("tennis", tennis, async () => {
    let log = load("tennis-log.json", { events: {} });
    const ids = follows.tennis.players.map((p) => String(p.id));
    const ranges = [];
    if (args.has("--backfill")) {
      // One-off: walk the last 13 months so season records and titles exist.
      for (let i = 13; i >= 1; i--) {
        const a = new Date(now.getTime() - i * 30 * 86400000);
        const b = new Date(a.getTime() + 30 * 86400000);
        ranges.push([a, b]);
      }
    }
    ranges.push([new Date(now.getTime() - 21 * 86400000), new Date(now.getTime() + 120 * 86400000)]);
    let windowPayload = null;
    for (const [a, b] of ranges) {
      const payload = await fetchJson(tennisWindowUrl(follows.tennis.tour, a, b));
      checkTennisPayload(payload, now);
      log = mergeTennisLog(log, payload, ids, now);
      windowPayload = payload;
    }
    const rankings = await fetchJson(`${SITE}/tennis/${follows.tennis.tour}/rankings`);
    const built = buildTennis({ follows: follows.tennis, log, windowPayload, rankings, now, prev: prev.tennis });
    saveData("tennis-log.json", log);
    return built;
  });
}

const board = {
  v: 2,
  generatedAt: now.toISOString(),
  sources,
  teams,
  f1,
  tennis,
};
saveData("board.json", board);

const results = Object.values(sources);
const failed = results.filter((s) => !s.ok).length;
console.log(`board: wrote data/board.json (${results.length - failed}/${results.length} sources ok)`);
// Red run only when nothing at all is healthy: partial failures still ship
// the good sections, each failed one carrying its own age and error.
if (results.length && failed === results.length) process.exitCode = 1;
