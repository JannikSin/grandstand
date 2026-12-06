import { test } from "node:test";
import assert from "node:assert/strict";
import { normGame, normTeamSchedule, normF1Event, normTennisEvent, shortEventName, isQualifying } from "../../next/app/lib/espn.js";
import { fx, IDS } from "./helpers.js";

test("team schedule: every event parses, record and next game are right", () => {
  const s = normTeamSchedule(fx("mbb-schedule.json"), "2509");
  assert.equal(s.record, "4-5");
  assert.equal(s.dropped, 0);
  assert.ok(s.games.length > 25);
  const isu = s.games.find((g) => g.opp.abbr === "ISU");
  assert.equal(isu.state, "pre");
  assert.equal(isu.where, "away");
  assert.equal(isu.date, "2026-12-06T01:00Z");
  assert.equal(isu.tv, "ESPN");
  assert.equal(isu.us, null);
  const iowa = s.games.find((g) => g.opp.abbr === "IOWA");
  assert.deepEqual([iowa.us, iowa.them, iowa.win, iowa.where], [66, 67, false, "home"]);
  const val = s.games.find((g) => g.opp.abbr === "VAL");
  assert.equal(val.detail, "Final/2OT");
  const tenn = s.games.find((g) => g.opp.abbr === "TENN");
  assert.equal(tenn.opp.rank, 11);
  const gonz = s.games.find((g) => g.opp.abbr === "GONZ");
  assert.equal(gonz.where, "neutral");
});

test("unranked (99) reads as no rank", () => {
  const s = normTeamSchedule(fx("mbb-schedule.json"), "2509");
  assert.equal(s.games.find((g) => g.opp.abbr === "IOWA").opp.rank, null);
});

test("a schedule whose events do not parse is a failure, not an empty success", () => {
  assert.throws(() => normTeamSchedule({ events: [{ id: "1" }, { id: "2" }] }, "2509"), /none parsed/);
  assert.throws(() => normTeamSchedule({ nope: true }, "2509"), /no events array/);
  assert.equal(normTeamSchedule({ events: [] }, "2509").games.length, 0);
});

test("per-game feed parses the same way as the schedule", () => {
  const g = normGame(fx("game-pre.json"), "2509");
  assert.equal(g.id, "401909777");
  assert.equal(g.state, "pre");
  assert.equal(g.opp.name, "Iowa State");
  assert.equal(g.where, "away");
});

test("postponed and canceled games are 'off', never a result", () => {
  const ev = structuredClone(fx("game-pre.json"));
  ev.competitions[0].status.type = { name: "STATUS_POSTPONED", state: "post", completed: false, shortDetail: "Postponed" };
  const g = normGame(ev, "2509");
  assert.equal(g.state, "off");
  assert.equal(g.win, null);
});

test("a time ESPN marks as not valid is carried as tbd", () => {
  const ev = structuredClone(fx("game-pre.json"));
  ev.competitions[0].timeValid = false;
  assert.equal(normGame(ev, "2509").tbd, true);
});

test("f1 weekend: sessions in order, finished sessions carry an order, unrun ones do not", () => {
  const ev = normF1Event(fx("f1-scoreboard.json").events[0]);
  assert.deepEqual(ev.sessions.map((s) => s.type), ["FP1", "FP2", "FP3", "Qual", "Race"]);
  const q = ev.sessions.find((s) => s.type === "Qual");
  assert.equal(q.state, "post");
  assert.equal(q.order.length, 22);
  assert.deepEqual(q.order.slice(0, 2).map((o) => o.name), ["Isack Hadjar", "Kimi Antonelli"]);
  const race = ev.sessions.find((s) => s.type === "Race");
  assert.equal(race.state, "pre");
  assert.equal(race.order.length, 0);
  assert.equal(race.tv, "Apple TV");
});

test("tennis tournament: keeps followed players' matches and finds the champion", () => {
  const ev = normTennisEvent(fx("tennis-finals.json").events[0], IDS);
  assert.equal(ev.id, "339-2026");
  assert.equal(ev.champion, "Carlos Alcaraz");
  assert.equal(ev.unparsed, 0);
  assert.ok(ev.matches.length >= 8);
  assert.ok(ev.matches.every((m) => m.players.some((p) => IDS.includes(p.id))));
  const final = ev.matches.find((m) => m.round === "Final");
  const alcaraz = final.players.find((p) => p.id === "3782");
  assert.equal(alcaraz.winner, true);
  assert.deepEqual(alcaraz.sets.map((s) => s.g), [6, 7]);
  assert.equal(alcaraz.sets[1].tb, 9);
});

test("tennis tournament before its draw: no matches, no crash", () => {
  const ev = normTennisEvent(fx("tennis-offseason.json").events[0], IDS);
  assert.equal(ev.matches.length, 0);
  assert.equal(ev.champion, null);
});

test("names", () => {
  assert.equal(shortEventName("Brisbane International presented by ANZ"), "Brisbane International");
  assert.equal(shortEventName("Abierto Mexicano Telcel presentado por HSBC"), "Abierto Mexicano Telcel");
  assert.equal(isQualifying("Qualifying 1st Round"), true);
  assert.equal(isQualifying("Round 1"), false);
});

test("the same game recorded in play and at the final", () => {
  const live = normGame(fx("game-live.json"), "2509");
  assert.deepEqual([live.state, live.us, live.them, live.period], ["in", 8, 5, 1]);
  assert.equal(live.win, null);
  const final = normGame(fx("game-final.json"), "2509");
  assert.deepEqual([final.state, final.us, final.them, final.win], ["post", 43, 69, false]);
});
