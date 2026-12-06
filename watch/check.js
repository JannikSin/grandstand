// Pure decision logic for the watchdog (worker.js). Kept separate so the
// repo's node tests can run it.
export const STALE_HOURS = 36;

/** Returns a list of plain-language problems; empty means healthy. */
export function problems(board, nowMs) {
  const out = [];
  const hours = (iso) => (nowMs - Date.parse(iso)) / 3600000;
  if (!board || typeof board !== "object" || !board.generatedAt || Number.isNaN(Date.parse(board.generatedAt))) {
    return ["The snapshot file is missing or unreadable."];
  }
  const age = hours(board.generatedAt);
  if (age > STALE_HOURS) out.push(`The snapshot has not been rebuilt for ${Math.round(age)} hours. The scheduled job may be disabled or failing.`);
  for (const [key, s] of Object.entries(board.sources || {})) {
    if (s && s.ok === false) {
      const since = s.at ? hours(s.at) : Infinity;
      if (since > STALE_HOURS) out.push(`${key.replace(/^team:/, "")} has failed to refresh for ${Number.isFinite(since) ? Math.round(since) + " hours" : "every run so far"}.`);
    }
  }
  return out;
}

/** Eastern calendar day, "2026-12-05". */
export function easternDay(nowMs) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(nowMs);
}
