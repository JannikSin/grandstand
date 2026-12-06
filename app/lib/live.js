// Live refresh for the open app. The snapshot (data/board.json) says what is
// on; this asks ESPN for just those things while the page is visible.
//
// Limits that are part of the design, not tuning (see docs/SCHEMAS.md):
//  - only per-game, per-match and per-weekend endpoints (a few KB each);
//    the one heavier call, the tour's tournament board, runs at most once
//    per 15 minutes and only while a tournament is under way
//  - nothing runs while the page is hidden
//  - a target stops when its game is final, and after MAX_POLLS regardless
//  - a session makes at most MAX_REQUESTS requests in total
//  - errors back off (doubling, up to 5 minutes)
// Nothing fetched here is stored: the refreshed board lives in memory only.
import { normGame, normF1Event, normTennisEvent, parseStandings } from "./espn.js";
import { applyGame, applyF1Event, applyF1Standings, f1PointsTotal, applyTennisEvents, applyTennisMatch, collectItems, overdue, HOUR, DAY } from "./board.js";

const SITE = "https://site.api.espn.com/apis/site/v2/sports";
const CORE = "https://sports.core.api.espn.com/v2/sports";
const STANDINGS = "https://site.api.espn.com/apis/v2/sports/racing/f1/standings";

export const MAX_POLLS = 480; // per target: four hours at 30 s
export const MAX_REQUESTS = 1500; // per page session
export const TENNIS_BOARD_EVERY = 15 * 60000;
const TICK = 15000;
const MAX_BACKOFF = 5 * 60000;

const okLeague = (s) => /^[a-z-]+\/[a-z-]+$/.test(s || "");
const okId = (s) => /^\d+$/.test(s || "");
const okEventId = (s) => /^\d+(-\d{4})?$/.test(s || "");
const okTour = (s) => /^[a-z]+$/.test(s || "");

/**
 * What to poll right now. Pure: board + clock in, targets out.
 * A target is polled while its thing is in play, should be in play, or is
 * about to start.
 */
export function watchList(board, now) {
  const targets = [];
  let f1 = false;
  for (const item of collectItems(board)) {
    const startsSoon = item.state === "pre" && !item.tbd && item.when - now < 5 * 60000 && item.when > now;
    const active = item.state === "in" || overdue(item, now) || startsSoon;
    if (!active) continue;
    if (item.kind === "game" && okLeague(item.team.league) && okId(item.g.id)) {
      targets.push({
        id: item.key,
        type: "game",
        league: item.team.league,
        teamKey: item.team.key,
        teamId: item.team.teamId,
        eventId: item.g.id,
        every: item.state === "in" ? 30000 : 60000,
      });
    } else if (item.kind === "f1") {
      f1 = true;
    } else if (item.kind === "tennis" && okEventId(item.m.eventId) && okId(item.m.id) && okTour(board.tennis.tour)) {
      targets.push({
        id: item.key,
        type: "match",
        tour: board.tennis.tour,
        eventId: item.m.eventId,
        matchId: item.m.id,
        playerIds: item.m.players.map((p) => p.id).filter(okId),
        every: 45000,
      });
    }
  }
  // Practice sessions are not on the board, but a weekend in progress still
  // deserves a fresh order when the sheet is open.
  for (const ev of board?.f1?.events || []) {
    for (const s of ev.sessions) {
      const t = Date.parse(s.date);
      if (s.state === "in" || (s.state === "pre" && !s.tbd && now > t - 5 * 60000 && now < t + 3 * HOUR)) f1 = true;
    }
  }
  if (f1) targets.push({ id: "f1", type: "f1", every: 60000 });
  // A race or sprint that finished after the snapshot was built: the
  // snapshot's championship table is one race behind until the next build.
  const builtAt = Date.parse(board?.sources?.f1?.at || board?.generatedAt || "");
  for (const ev of board?.f1?.events || []) {
    for (const s of ev.sessions) {
      const t = Date.parse(s.date);
      if ((s.type === "Race" || s.type === "SR") && s.state === "post" && t > builtAt - 3 * HOUR && now - t < 2 * DAY) {
        targets.push({ id: `f1-standings:${s.id}`, type: "f1-standings", every: 10 * 60000, before: f1PointsTotal(board.f1) });
      }
    }
  }
  return targets;
}

/** One-off refreshes worth doing when the app opens or comes back to the front. */
export function catchUpList(board, now, lastTennisBoard = 0) {
  const targets = [];
  for (const item of collectItems(board)) {
    if (item.kind !== "game" || item.state === "post" || item.state === "off") continue;
    // Started (by the clock) within the last two days but the snapshot has no final.
    if (item.when < now && now - item.when < 2 * DAY && okLeague(item.team.league) && okId(item.g.id)) {
      targets.push({ id: item.key, type: "game", league: item.team.league, teamKey: item.team.key, teamId: item.team.teamId, eventId: item.g.id });
    }
  }
  const f1Weekend = (board?.f1?.events || []).some(
    (ev) => Date.parse(ev.start) - DAY < now && Date.parse(ev.end) + DAY > now && ev.sessions.some((s) => s.state !== "post" && s.state !== "off"),
  );
  if (f1Weekend) targets.push({ id: "f1", type: "f1" });
  const tour = board?.tennis?.tour;
  const tournamentOn = (board?.tennis?.tournaments || []).some((x) => Date.parse(x.start) <= now && Date.parse(x.end) >= now);
  if (tournamentOn && okTour(tour) && now - lastTennisBoard >= TENNIS_BOARD_EVERY) {
    targets.push({ id: "tennis-board", type: "tennis-board", tour });
  }
  return targets;
}

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, { cache: "no-store", signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Fetch one target and return a function that folds it into a board. */
export async function refresh(target, { fetchFn, now, followIds }) {
  if (target.type === "game") {
    const ev = await getJson(fetchFn, `${SITE}/${target.league}/scoreboard/${target.eventId}`);
    const game = normGame(ev, target.teamId);
    if (!game) throw new Error("game feed did not parse");
    return { done: game.state === "post" || game.state === "off", apply: (b) => applyGame(b, target.teamKey, game) };
  }
  if (target.type === "f1") {
    const payload = await getJson(fetchFn, `${SITE}/racing/f1/scoreboard`);
    const events = (payload?.events || []).map(normF1Event).filter(Boolean);
    if (!events.length) throw new Error("f1 feed did not parse");
    return { done: false, apply: (b) => events.reduce((acc, ev) => applyF1Event(acc, ev), b) };
  }
  if (target.type === "f1-standings") {
    const fresh = parseStandings(await getJson(fetchFn, STANDINGS));
    if (fresh.drivers.length < 10) throw new Error("f1 standings did not parse");
    // Done once the table has moved; until then the feed has not scored the race yet.
    return { done: f1PointsTotal(fresh) !== target.before, apply: (b) => applyF1Standings(b, fresh) };
  }
  if (target.type === "tennis-board") {
    const payload = await getJson(fetchFn, `${SITE}/tennis/${target.tour}/scoreboard`);
    if (!Array.isArray(payload?.events)) throw new Error("tennis feed did not parse");
    const events = payload.events.map((ev) => normTennisEvent(ev, followIds)).filter(Boolean);
    return { done: true, apply: (b) => applyTennisEvents(b, events, now) };
  }
  if (target.type === "match") {
    const base = `${CORE}/tennis/leagues/${target.tour}/events/${target.eventId}/competitions/${target.matchId}`;
    const status = await getJson(fetchFn, `${base}/status`);
    const state = status?.type?.state;
    if (state !== "pre" && state !== "in" && state !== "post") throw new Error("match status did not parse");
    const sets = {};
    for (const pid of target.playerIds) {
      const lines = await getJson(fetchFn, `${base}/competitors/${pid}/linescores`);
      sets[pid] = (lines?.items || []).map((l) => ({ g: Number(l.value) || 0, tb: Number.isInteger(l.tiebreak) ? l.tiebreak : null }));
    }
    const patch = { state, detail: String(status.type.description || ""), sets };
    return { done: state === "post", requests: 1 + target.playerIds.length, apply: (b) => applyTennisMatch(b, target.matchId, patch) };
  }
  throw new Error(`unknown target ${target.type}`);
}

/**
 * The runner. `getBoard`/`setBoard` own the in-memory board; `onStatus`
 * reports { at, ok } after each round so the footer can say how fresh it is.
 */
export function startLive({ getBoard, setBoard, onStatus, getLastTennisBoard, setLastTennisBoard, fetchFn = fetch, doc = document }) {
  const polls = new Map(); // target id -> { count, nextAt, wait, done }
  let requests = 0;
  let timer = null;
  let busy = false;

  const followIds = () => (getBoard()?.tennis?.players || []).map((p) => p.id);

  async function run(target, now) {
    if (requests >= MAX_REQUESTS) return;
    const slot = polls.get(target.id) || { count: 0, nextAt: 0, wait: target.every || 60000, done: false };
    polls.set(target.id, slot);
    if (slot.done || slot.count >= MAX_POLLS || now < slot.nextAt) return;
    slot.count++;
    try {
      const out = await refresh(target, { fetchFn, now, followIds: followIds() });
      requests += out.requests || 1;
      const board = getBoard();
      if (board) setBoard(out.apply(board));
      slot.wait = target.every || 60000;
      slot.done = out.done && target.type !== "f1";
      if (target.type === "tennis-board") setLastTennisBoard(now);
      onStatus?.({ at: Date.now(), ok: true });
    } catch {
      requests++;
      slot.wait = Math.min((slot.wait || 60000) * 2, MAX_BACKOFF);
      onStatus?.({ at: Date.now(), ok: false });
    }
    slot.nextAt = Date.now() + slot.wait;
  }

  async function round(includeCatchUp) {
    if (busy || doc.visibilityState === "hidden") return;
    const board = getBoard();
    if (!board) return;
    busy = true;
    try {
      const now = Date.now();
      const targets = new Map();
      if (includeCatchUp) for (const t of catchUpList(board, now, getLastTennisBoard())) targets.set(t.id, t);
      for (const t of watchList(board, now)) targets.set(t.id, t);
      for (const t of targets.values()) await run(t, now);
    } finally {
      busy = false;
    }
  }

  function wake() {
    clearInterval(timer);
    timer = null;
    if (doc.visibilityState === "hidden") return;
    // Coming back to the front: finished one-off targets may have new work.
    for (const [id, slot] of polls) if (slot.done && (id === "tennis-board" || id === "f1")) slot.done = false;
    round(true);
    timer = setInterval(() => round(false), TICK);
  }

  doc.addEventListener("visibilitychange", wake);
  wake();
  return {
    kick: () => round(true),
    stop() {
      clearInterval(timer);
      doc.removeEventListener("visibilitychange", wake);
    },
  };
}
