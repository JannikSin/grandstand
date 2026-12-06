import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normTeamSchedule, normGame, normF1Event, normTennisEvent } from "../../next/app/lib/espn.js";
import { buildBoard, applyGame, applyF1Event, applyF1Standings, f1PointsTotal, applyTennisEvents, applyTennisMatch, bumpRecord, followedOrder, gridFor, overdue, collectItems, setsText, HOUR, DAY } from "../../next/app/lib/board.js";
import { watchList, catchUpList, refresh, MAX_POLLS, MAX_REQUESTS, TENNIS_BOARD_EVERY } from "../../next/app/lib/live.js";
import { clock, dayWord, until, ago, dayKey, dayDiff } from "../../next/app/lib/time.js";
import { mergeTennisLog, buildTennis } from "../../scripts/board/tennis.mjs";
import { parseStandings, parseTeamMap, joinStandings } from "../../scripts/board/f1.mjs";
import { fx, FOLLOWS, IDS, NOW } from "./helpers.js";

/** A snapshot assembled from the recorded payloads, the way the pipeline does. */
function snapshot() {
  const mbb = normTeamSchedule(fx("mbb-schedule.json"), "2509");
  const fb = normTeamSchedule(fx("cfb-schedule.json"), "2509");
  const team = (key, kind, label, league, s, phase) => ({ key, kind, label, league, name: "Purdue", teamId: "2509", season: s.season, record: s.record, standing: "12th in Big Ten", rank: null, phase, schedulePending: false, games: s.games });
  const joined = joinStandings(parseStandings(fx("f1-standings.json")), parseTeamMap(fx("jolpica-driverstandings.json")), FOLLOWS.f1);
  const ev = normF1Event(fx("f1-scoreboard.json").events[0]);
  ev.sessions = ev.sessions.map((s) => ({ ...s, order: s.order.map(({ pos, id }) => ({ pos, id })) }));
  const log = mergeTennisLog({ events: {} }, fx("tennis-finals.json"), IDS, new Date(NOW));
  return {
    v: 2,
    generatedAt: new Date(NOW - 10 * 60000).toISOString(),
    sources: { f1: { ok: true, at: new Date(NOW).toISOString() } },
    teams: [team("purdue-mbb", "basketball", "Men's basketball", "basketball/mens-college-basketball", mbb, "live"), team("purdue-fb", "football", "Football", "football/college-football", fb, "over")],
    f1: { season: 2026, over: false, events: [ev], ...joined, names: {}, nextSeason: null },
    tennis: buildTennis({ follows: FOLLOWS.tennis, log, windowPayload: fx("tennis-offseason.json"), rankings: fx("atp-rankings.json"), now: new Date(NOW), prev: null }),
  };
}

test("time: Eastern, 12-hour, plain day words", () => {
  const tip = Date.parse("2026-12-06T01:00:00Z");
  assert.equal(clock(tip), "8:00 pm");
  assert.equal(dayWord(tip, NOW), "Tonight");
  assert.equal(dayWord(Date.parse("2026-12-06T13:00:00Z"), NOW), "Tomorrow");
  assert.equal(dayWord(Date.parse("2026-12-09T02:00:00Z"), NOW), "Tue");
  assert.equal(dayWord(Date.parse("2026-12-05T17:00:00Z"), NOW), "Today");
  assert.equal(dayWord(Date.parse("2027-01-10T05:00:00Z"), NOW), "Jan 10");
  assert.equal(until(tip, NOW), "in 30 min");
  assert.equal(until(tip, tip + 1), "");
  assert.equal(dayKey(NOW), "2026-12-05");
  assert.equal(dayDiff(tip, NOW), 0);
  assert.equal(ago(NOW - 3 * 60000, NOW), "3 min ago");
  assert.equal(clock(Date.parse("2026-07-04T16:05:00Z")), "12:05 pm"); // daylight time
});

test("7:30 pm before an 8:00 pm tip: the game is the hero, the race is next", () => {
  const view = buildBoard(snapshot(), NOW);
  assert.equal(view.hero.kind, "game");
  assert.equal(view.hero.g.opp.abbr, "ISU");
  assert.equal(view.hero.state, "pre");
  assert.equal(view.live.length, 0);
  assert.equal(view.next[0].kind, "f1");
  assert.equal(view.next[0].s.type, "Race");
  assert.equal(view.next[1].g.opp.abbr, "WIS");
  assert.ok(view.results.some((i) => i.kind === "f1" && i.s.type === "Qual"));
  assert.ok(view.results.some((i) => i.kind === "game" && i.g.opp.abbr === "IOWA"));
  assert.deepEqual(view.teams.map((t) => t.key), ["purdue-mbb"]);
  assert.equal(view.stale, false);
  assert.equal(view.empty, false);
});

test("quiet sports get one line each, in words", () => {
  const view = buildBoard(snapshot(), NOW);
  const by = Object.fromEntries(view.quiet.map((q) => [q.key, q.text]));
  assert.match(by["purdue-fb"], /^Football finished 3-9/);
  assert.match(by.tennis, /^Tennis is back /);
  assert.equal(by.f1, undefined);
});

test("f1 after the last race: champion named, next calendar 'not published'", () => {
  const b = snapshot();
  b.f1.over = true;
  b.f1.nextSeason = { year: 2027, published: false, events: [] };
  const text = buildBoard(b, NOW + 3 * DAY).quiet.find((q) => q.key === "f1").text;
  assert.match(text, /Formula 1 2026 is finished: Kimi Antonelli is champion\. The 2027 calendar is not published yet\./);
});

test("past tip-off with no score yet: shown as waiting, never as a guessed score", () => {
  const view = buildBoard(snapshot(), NOW + 40 * 60000);
  assert.equal(view.hero.g.opp.abbr, "ISU");
  assert.equal(overdue(view.hero, NOW + 40 * 60000), true);
  assert.equal(view.hero.g.us, null);
});

test("live refresh folds in: in play, then final with the record bumped once", () => {
  let b = snapshot();
  const pre = normGame(fx("game-pre.json"), "2509");
  const live = { ...pre, state: "in", detail: "11:42 - 2nd Half", clock: "11:42", period: 2, us: 38, them: 41, tv: null };
  b = applyGame(b, "purdue-mbb", live);
  let view = buildBoard(b, NOW + HOUR);
  assert.equal(view.hero.state, "in");
  assert.deepEqual([view.hero.g.us, view.hero.g.them], [38, 41]);
  assert.equal(view.hero.g.tv, "ESPN"); // kept from the snapshot when the live copy has none
  assert.equal(b.teams[0].record, "4-5");

  const final = { ...live, state: "post", detail: "Final", clock: "", period: 0, us: 71, them: 68, win: true };
  b = applyGame(b, "purdue-mbb", final);
  assert.equal(b.teams[0].record, "5-5");
  b = applyGame(b, "purdue-mbb", final);
  assert.equal(b.teams[0].record, "5-5");
  view = buildBoard(b, NOW + 3 * HOUR);
  assert.equal(view.hero.g.win, true); // a fresh final stays on the board
  assert.equal(bumpRecord("4-5", false), "4-6");
  assert.equal(bumpRecord("", true), "");
});

test("a game for a team or id the snapshot does not hold changes nothing", () => {
  const b = snapshot();
  assert.deepEqual(applyGame(b, "nope", normGame(fx("game-pre.json"), "2509")), b);
  const other = { ...normGame(fx("game-pre.json"), "2509"), id: "999" };
  assert.deepEqual(applyGame(b, "purdue-mbb", other).teams[0].games, b.teams[0].games);
});

test("grid for an unrun race is the weekend's qualifying; followed drivers keep session places", () => {
  const b = snapshot();
  const ev = b.f1.events[0];
  const race = ev.sessions.find((s) => s.type === "Race");
  const grid = gridFor(ev, race);
  assert.equal(grid.type, "Qual");
  const mine = followedOrder(b.f1, grid);
  assert.deepEqual(mine.slice(0, 3).map((d) => [d.code, d.pos]), [["ANT", 2], ["RUS", 3], ["VER", 4]]);
  assert.equal(mine.find((d) => d.code === "ANT").rank, 1); // championship place is kept separately
});

test("f1 refresh replaces the weekend in place", () => {
  const b = snapshot();
  const fresh = normF1Event(fx("f1-scoreboard.json").events[0]);
  fresh.sessions.find((s) => s.type === "Race").state = "in";
  b.f1.events[0].gp = "Abu Dhabi Grand Prix";
  const out = applyF1Event(b, fresh);
  assert.equal(out.f1.events[0].gp, "Abu Dhabi Grand Prix"); // the official name survives a refresh
  assert.equal(buildBoard(out, Date.parse("2026-12-06T13:30:00Z")).hero.kind, "f1");
  assert.equal(applyF1Event(b, { ...fresh, id: "other" }), b);
});

test("tennis refresh: a new result moves last, bumps the record, and a live match shows", () => {
  let b = snapshot();
  const sinner = () => b.tennis.players.find((p) => p.short === "Sinner");
  assert.equal(sinner().season.w, 0);
  const payload = structuredClone(fx("tennis-finals.json"));
  const singles = payload.events[0].groupings.find((g) => g.grouping.slug === "mens-singles");
  const c = structuredClone(singles.competitions.find((x) => x.round.displayName === "Final"));
  c.id = "999001";
  c.date = "2027-01-20T03:00Z";
  c.round.displayName = "Round 1";
  c.competitors[1].id = "3623";
  c.competitors[1].athlete = { displayName: "Jannik Sinner", shortName: "J. Sinner" };
  c.competitors[1].winner = false;
  c.competitors[0].winner = true; // Alcaraz beats Sinner in this made-up match
  payload.events[0].id = "154-2027";
  singles.competitions = [c];
  const events = payload.events.map((e) => normTennisEvent(e, IDS));
  b = applyTennisEvents(b, events, Date.parse("2027-01-20T06:00Z"));
  assert.equal(sinner().last.id, "999001");
  assert.deepEqual([sinner().season.w, sinner().season.l], [0, 1]);
  const again = applyTennisEvents(b, events, Date.parse("2027-01-20T06:00Z"));
  assert.deepEqual([again.tennis.players.find((p) => p.short === "Sinner").season.l], [1]); // not counted twice

  const liveC = structuredClone(c);
  liveC.id = "999002";
  liveC.date = "2027-01-22T03:00Z";
  liveC.status.type = { state: "in", name: "STATUS_IN_PROGRESS", description: "In Progress" };
  singles.competitions = [liveC];
  b = applyTennisEvents(b, payload.events.map((e) => normTennisEvent(e, IDS)), Date.parse("2027-01-22T03:30Z"));
  assert.equal(sinner().live.id, "999002");
  const view = buildBoard(b, Date.parse("2027-01-22T03:30Z"));
  assert.equal(view.hero.kind, "tennis");
  assert.equal(view.hero.who.length, 2);

  b = applyTennisMatch(b, "999002", { state: "in", detail: "In Progress", sets: { 3623: [{ g: 6, tb: null }, { g: 2, tb: null }] } });
  assert.deepEqual(sinner().live.players.find((p) => p.id === "3623").sets.map((s) => s.g), [6, 2]);
});

test("set scores read from the first player's side with the tiebreak loser's points", () => {
  const a = { sets: [{ g: 6, tb: 7 }, { g: 7, tb: 7 }, { g: 6, tb: null }] };
  const b = { sets: [{ g: 7, tb: 9 }, { g: 6, tb: 2 }, { g: 3, tb: null }] };
  assert.equal(setsText(a, b), "6-7(7) 7-6(2) 6-3");
});

test("live plan: nothing to poll at 7:30, the game at tip-off, nothing after the final", () => {
  let b = snapshot();
  assert.deepEqual(watchList(b, NOW), []);
  const atTip = watchList(b, NOW + 31 * 60000);
  assert.equal(atTip.length, 1);
  assert.deepEqual([atTip[0].type, atTip[0].eventId, atTip[0].league, atTip[0].every], ["game", "401909777", "basketball/mens-college-basketball", 60000]);
  const pre = normGame(fx("game-pre.json"), "2509");
  b = applyGame(b, "purdue-mbb", { ...pre, state: "in", us: 10, them: 8 });
  assert.equal(watchList(b, NOW + HOUR)[0].every, 30000);
  b = applyGame(b, "purdue-mbb", { ...pre, state: "post", us: 70, them: 60, win: true });
  assert.deepEqual(watchList(b, NOW + 3 * HOUR), []);
});

test("live plan: an f1 session polls the weekend feed only around the session", () => {
  const b = snapshot();
  assert.deepEqual(watchList(b, Date.parse("2026-12-06T13:10:00Z")).map((t) => t.type), ["f1"]);
  assert.deepEqual(watchList(b, Date.parse("2026-12-06T09:00:00Z")), []);
});

test("catch-up on open: a game past its start with no final, the race weekend, and tennis at most every 15 min", () => {
  const b = snapshot();
  assert.deepEqual(catchUpList(b, NOW).map((t) => t.type), ["f1"]);
  assert.deepEqual(catchUpList(b, NOW + 4 * HOUR).map((t) => t.id), ["g:401909777", "f1"]);
  b.tennis.tournaments = [{ id: "154-2027", start: "2027-01-10T05:00Z", end: "2027-02-01T04:59Z", followed: [] }];
  const jan = Date.parse("2027-01-15T12:00:00Z");
  assert.ok(catchUpList(b, jan, 0).some((t) => t.type === "tennis-board"));
  assert.ok(!catchUpList(b, jan, jan - TENNIS_BOARD_EVERY + 1000).some((t) => t.type === "tennis-board"));
});

test("live targets never carry an id or league that is not plain", () => {
  const b = snapshot();
  b.teams[0].league = "basketball/../../evil";
  assert.deepEqual(watchList(b, NOW + 31 * 60000), []);
  const c = snapshot();
  c.teams[0].games.find((g) => g.id === "401909777").id = "1?x=1";
  assert.deepEqual(watchList(c, NOW + 31 * 60000), []);
});

test("refresh: reads the per-game feed and says when it is finished; a feed that does not parse throws", async () => {
  const b = snapshot();
  const target = watchList(b, NOW + 31 * 60000)[0];
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(url);
    return { ok: true, json: async () => fx("game-pre.json") };
  };
  const out = await refresh(target, { fetchFn, now: NOW, followIds: IDS });
  assert.equal(out.done, false);
  assert.deepEqual(urls, ["https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/scoreboard/401909777"]);
  await assert.rejects(() => refresh(target, { fetchFn: async () => ({ ok: true, json: async () => ({}) }), now: NOW, followIds: IDS }), /did not parse/);
  await assert.rejects(() => refresh(target, { fetchFn: async () => ({ ok: false, status: 403 }), now: NOW, followIds: IDS }), /HTTP 403/);
});

test("limits exist and are bounded", () => {
  assert.ok(MAX_POLLS <= 480);
  assert.ok(MAX_REQUESTS <= 1500);
  assert.ok(TENNIS_BOARD_EVERY >= 15 * 60000);
});

test("staleness and failed sources are reported", () => {
  const b = snapshot();
  b.generatedAt = new Date(NOW - 37 * HOUR).toISOString();
  b.sources.tennis = { ok: false, at: "2026-12-01T10:00:00Z", err: "x" };
  const view = buildBoard(b, NOW);
  assert.equal(view.stale, true);
  assert.deepEqual(view.failed, [{ key: "tennis", since: "2026-12-01T10:00:00Z" }]);
  assert.equal(buildBoard({ v: 2, teams: [] }, NOW).empty, true);
});

test("the committed snapshot is a version 2 board the app can read", () => {
  const board = JSON.parse(readFileSync(new URL("../../data/board.json", import.meta.url), "utf8"));
  assert.equal(board.v, 2);
  assert.ok(Date.parse(board.generatedAt) > 0);
  assert.ok(collectItems(board).length > 10);
  buildBoard(board, Date.parse(board.generatedAt));
});

test("after a race the app refreshes the championship table itself, until it has moved", async () => {
  let b = snapshot();
  const raceEnd = Date.parse("2026-12-06T15:00:00Z");
  assert.ok(!watchList(b, NOW).some((x) => x.type === "f1-standings"));
  const fresh = normF1Event(fx("f1-scoreboard.json").events[0]);
  fresh.sessions.find((s) => s.type === "Race").state = "post";
  b = applyF1Event(b, fresh);
  const target = watchList(b, raceEnd).find((x) => x.type === "f1-standings");
  assert.ok(target);
  const same = await refresh(target, { fetchFn: async () => ({ ok: true, json: async () => fx("f1-standings.json") }), now: raceEnd, followIds: IDS });
  assert.equal(same.done, false); // feed has not scored the race yet: keep asking
  const scored = structuredClone(fx("f1-standings.json"));
  const ver = scored.children[0].standings.entries.find((e) => e.athlete.abbreviation === "VER");
  ver.stats.find((s) => s.name === "championshipPts").displayValue = "441";
  ver.stats.find((s) => s.name === "rank").displayValue = "1";
  scored.children[0].standings.entries.find((e) => e.athlete.abbreviation === "ANT").stats.find((s) => s.name === "rank").displayValue = "2";
  const out = await refresh(target, { fetchFn: async () => ({ ok: true, json: async () => scored }), now: raceEnd, followIds: IDS });
  assert.equal(out.done, true);
  b = out.apply(b);
  assert.deepEqual(b.f1.drivers.slice(0, 2).map((d) => [d.code, d.points, d.team]), [["VER", 441, "Red Bull"], ["ANT", 427, "Mercedes"]]);
  assert.equal(f1PointsTotal(applyF1Standings(b, { drivers: [] }).f1), f1PointsTotal(b.f1));
  // a week later the snapshot has long since caught up: no more asking
  assert.ok(!watchList(b, raceEnd + 3 * DAY).some((x) => x.type === "f1-standings"));
});
