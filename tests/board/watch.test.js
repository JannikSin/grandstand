import { test } from "node:test";
import assert from "node:assert/strict";
import { problems, easternDay } from "../../watch/check.js";

const now = Date.parse("2026-12-10T12:00:00Z");
const iso = (hoursAgo) => new Date(now - hoursAgo * 3600000).toISOString();

test("healthy snapshot: no problems", () => {
  assert.deepEqual(problems({ generatedAt: iso(5), sources: { f1: { ok: true, at: iso(5) } } }, now), []);
});

test("snapshot older than 36 hours is a problem (a disabled or failing job)", () => {
  const p = problems({ generatedAt: iso(40), sources: {} }, now);
  assert.equal(p.length, 1);
  assert.match(p[0], /40 hours/);
});

test("one source failing for more than 36 hours is a problem even when the file is fresh", () => {
  const p = problems({ generatedAt: iso(1), sources: { tennis: { ok: false, at: iso(50), err: "x" }, f1: { ok: false, at: iso(3) } } }, now);
  assert.deepEqual(p, ["tennis has failed to refresh for 50 hours."]);
});

test("missing or garbage snapshot is a problem", () => {
  assert.equal(problems(null, now).length, 1);
  assert.equal(problems({ generatedAt: "nope" }, now).length, 1);
});

test("days are counted in Eastern time", () => {
  assert.equal(easternDay(Date.parse("2026-12-06T03:00:00Z")), "2026-12-05");
});
