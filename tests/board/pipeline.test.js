import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeTennisLog, buildTennis, checkTennisPayload, eventYear } from "../../scripts/board/tennis.mjs";
import { parseStandings, parseTeamMap, joinStandings, buildF1 } from "../../scripts/board/f1.mjs";
import { fx, FOLLOWS, IDS, NOW } from "./helpers.js";

const now = new Date(NOW);

test("tennis log: finished matches are never replaced by an unfinished copy", () => {
  const finals = fx("tennis-finals.json");
  const log = mergeTennisLog({ events: {} }, finals, IDS, now);
  const ev = log.events["339-2026"];
  assert.equal(ev.champion, "Carlos Alcaraz");
  const n = Object.keys(ev.matches).length;

  const regress = structuredClone(finals);
  for (const g of regress.events[0].groupings) for (const c of g.competitions) c.status.type = { state: "pre", name: "STATUS_SCHEDULED" };
  const again = mergeTennisLog(log, regress, IDS, now);
  assert.equal(Object.keys(again.events["339-2026"].matches).length, n);
  assert.ok(Object.values(again.events["339-2026"].matches).every((m) => m.state === "post"));
  assert.equal(again.events["339-2026"].champion, "Carlos Alcaraz");
});

test("tennis log: an unfinished match the feed stops listing is dropped", () => {
  const payload = structuredClone(fx("tennis-finals.json"));
  const singles = payload.events[0].groupings.find((g) => g.grouping.slug === "mens-singles");
  const final = singles.competitions.find((c) => c.round.displayName === "Final");
  final.status.type = { state: "pre", name: "STATUS_SCHEDULED" };
  let log = mergeTennisLog({ events: {} }, payload, IDS, now);
  assert.equal(log.events["339-2026"].matches[final.id].state, "pre");
  singles.competitions = singles.competitions.filter((c) => c !== final);
  log = mergeTennisLog(log, payload, IDS, now);
  assert.equal(log.events["339-2026"].matches[final.id], undefined);
});

test("tennis log: a feed where most matches fail to parse is an error", () => {
  const bad = structuredClone(fx("tennis-finals.json"));
  for (const g of bad.events[0].groupings) for (const c of g.competitions) delete c.competitors;
  assert.throws(() => mergeTennisLog({ events: {} }, bad, IDS, now), /did not parse/);
});

test("tennis shape guard: off-season emptiness passes, a renamed draw does not", () => {
  checkTennisPayload(fx("tennis-offseason.json"), now);
  checkTennisPayload({ events: [] }, now);
  assert.throws(() => checkTennisPayload({}, now), /no events array/);
  const renamed = structuredClone(fx("tennis-finals.json"));
  for (const g of renamed.events[0].groupings) g.grouping.slug = g.grouping.slug.replace("mens-singles", "men-singles");
  assert.throws(() => checkTennisPayload(renamed, new Date("2026-11-18T12:00:00Z")), /mens-singles/);
});

test("tennis section: season line, titles, last result, calendar", () => {
  const log = mergeTennisLog({ events: {} }, fx("tennis-finals.json"), IDS, now);
  const t = buildTennis({ follows: FOLLOWS.tennis, log, windowPayload: fx("tennis-offseason.json"), rankings: fx("atp-rankings.json"), now, prev: null });
  const by = Object.fromEntries(t.players.map((p) => [p.short, p]));
  assert.equal(by.Alcaraz.rank, 3);
  assert.equal(by.Sinner.rank, 2);
  assert.equal(by.Sinner.country, "ITA");
  assert.equal(by.Alcaraz.season.year, 2026);
  assert.deepEqual(by.Alcaraz.season.titles, ["Nitto ATP Finals"]);
  assert.equal(by.Alcaraz.run.champion, true);
  assert.equal(by.Medvedev.run.round, "Semifinal");
  assert.equal(by.Medvedev.run.won, false);
  assert.equal(by.Alcaraz.last.round, "Final");
  assert.equal(by.Sinner.last, null); // did not play the Finals
  assert.equal(by.Alcaraz.live, null);
  assert.equal(by.Alcaraz.next, null);
  assert.equal(t.tournaments[0].phase, "pre");
  assert.equal(t.rankingsAsOf, "2026-11-26T08:00Z");
});

test("tennis section: a broken rankings feed keeps the last good rankings", () => {
  const log = mergeTennisLog({ events: {} }, fx("tennis-finals.json"), IDS, now);
  const good = buildTennis({ follows: FOLLOWS.tennis, log, windowPayload: fx("tennis-offseason.json"), rankings: fx("atp-rankings.json"), now, prev: null });
  const t = buildTennis({ follows: FOLLOWS.tennis, log, windowPayload: fx("tennis-offseason.json"), rankings: { rankings: [] }, now, prev: good });
  assert.equal(t.players.find((p) => p.short === "Sinner").rank, 2);
  assert.equal(t.rankingsAsOf, good.rankingsAsOf);
});

test("event year comes from the id suffix (a late-December start belongs to the new season)", () => {
  assert.equal(eventYear({ id: "970-2027", start: "2026-12-29T05:00Z" }), 2027);
  assert.equal(eventYear({ id: "x", start: "2026-07-01T05:00Z" }), 2026);
});

test("f1 standings: parsed, joined to teams, followed by name and by team", () => {
  const st = parseStandings(fx("f1-standings.json"));
  assert.ok(st.drivers.length >= 20);
  assert.equal(st.constructors[0].name, "Mercedes");
  const teams = parseTeamMap(fx("jolpica-driverstandings.json"));
  const { drivers, constructors } = joinStandings(st, teams, FOLLOWS.f1);
  const by = Object.fromEntries(drivers.map((d) => [d.code, d]));
  assert.deepEqual([by.ANT.pos, by.ANT.points, by.ANT.team], [1, 427, "Mercedes"]);
  assert.equal(by.ANT.named, true);
  assert.equal(by.VER.named, true);
  assert.equal(by.VER.team, "Red Bull");
  assert.equal(by.HAM.followed, true); // via Ferrari
  assert.equal(by.HAM.named, false);
  assert.equal(by.NOR.followed, false);
  assert.equal(by.HUL.team, "Audi"); // accent-insensitive join
  assert.equal(by.LEC.color, "dc0000");
  assert.deepEqual(constructors.filter((c) => c.followed).map((c) => c.name), ["Mercedes", "Ferrari"]);
});

function fakeFetch(map) {
  return async (url) => {
    for (const [needle, value] of map) if (url.includes(needle)) return typeof value === "function" ? value(url) : value;
    throw new Error(`unexpected fetch ${url}`);
  };
}

test("f1 build: the season comes from the feed; next year reads 'not published' until it is", async () => {
  const sb = fx("f1-scoreboard.json");
  const finished = structuredClone(sb);
  for (const c of finished.events[0].competitions) c.status.type = { state: "post", name: "STATUS_FINAL" };
  const fetchJson = fakeFetch([
    ["dates=20270101", { events: [] }],
    ["dates=20260101", finished],
    ["f1/scoreboard", finished],
    ["f1/standings", fx("f1-standings.json")],
    ["driverstandings", fx("jolpica-driverstandings.json")],
    ["/2026.json", { MRData: { RaceTable: { Races: [{ date: "2026-12-06", raceName: "Abu Dhabi Grand Prix" }] } } }],
  ]);
  const f1 = await buildF1({ follows: FOLLOWS.f1, fetchJson, now: new Date("2026-12-08T12:00:00Z"), prev: null });
  assert.equal(f1.season, 2026);
  assert.equal(f1.over, true);
  assert.deepEqual(f1.nextSeason, { year: 2027, published: false, events: [] });
  assert.equal(f1.events[0].gp, "Abu Dhabi Grand Prix");
});

test("f1 build: standings that do not parse fail the source", async () => {
  const sb = fx("f1-scoreboard.json");
  const fetchJson = fakeFetch([
    ["f1/scoreboard", sb],
    ["f1/standings", { children: [] }],
  ]);
  await assert.rejects(() => buildF1({ follows: FOLLOWS.f1, fetchJson, now: new Date(NOW), prev: null }), /standings parsed only 0/);
});

test("f1 build: a scoreboard that does not name its season fails the source", async () => {
  await assert.rejects(() => buildF1({ follows: FOLLOWS.f1, fetchJson: fakeFetch([["f1/scoreboard", { events: [] }]]), now: new Date(NOW), prev: null }), /which season/);
});
