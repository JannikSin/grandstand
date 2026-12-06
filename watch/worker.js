// grandstand-watch: a watchdog that lives outside the thing it watches.
//
//  - cron: reads the published snapshot; if it is older than 36 hours (or a
//    source has been failing that long) it sends one push a day until fixed.
//    This is what notices a disabled or silently failing scheduled job.
//  - POST /hit: counts one app open for today. A number per day, nothing else:
//    no ids, no addresses, no user agents are read or stored.
//  - GET /stats: the per-day counts, for the keep-or-retire review.
//
// Bindings: KV namespace GS. Secret: NTFY_URL (the full topic URL to post to).
import { problems, easternDay } from "./check.js";

const SNAPSHOT = "https://janniksin.github.io/grandstand/data/board.json";
const ORIGIN = "https://janniksin.github.io";
const cors = { "access-control-allow-origin": ORIGIN, "access-control-allow-methods": "GET, POST, OPTIONS" };

async function check(env) {
  let board = null;
  try {
    const res = await fetch(`${SNAPSHOT}?t=${Date.now()}`, { cf: { cacheTtl: 0 } });
    if (res.ok) board = await res.json();
  } catch {
    /* handled as unreadable below */
  }
  const found = problems(board, Date.now());
  const today = easternDay(Date.now());
  if (!found.length) {
    await env.GS.put("status", JSON.stringify({ ok: true, at: new Date().toISOString() }));
    return { ok: true };
  }
  await env.GS.put("status", JSON.stringify({ ok: false, at: new Date().toISOString(), problems: found }));
  if ((await env.GS.get("alerted")) === today) return { ok: false, alerted: false, problems: found };
  if (env.NTFY_URL) {
    await fetch(env.NTFY_URL, {
      method: "POST",
      headers: { Title: "Grandstand data is stale", Tags: "warning", Priority: "3" },
      body: found.join(" "),
    });
    await env.GS.put("alerted", today);
  }
  return { ok: false, alerted: Boolean(env.NTFY_URL), problems: found };
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(check(env));
  },
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    if (url.pathname === "/hit" && request.method === "POST") {
      const key = `day:${easternDay(Date.now())}`;
      const n = Number(await env.GS.get(key)) || 0;
      await env.GS.put(key, String(n + 1), { expirationTtl: 400 * 86400 });
      return new Response(null, { status: 204, headers: cors });
    }
    if (url.pathname === "/stats" && request.method === "GET") {
      const list = await env.GS.list({ prefix: "day:" });
      const days = {};
      for (const k of list.keys) days[k.name.slice(4)] = Number(await env.GS.get(k.name)) || 0;
      const status = JSON.parse((await env.GS.get("status")) || "null");
      return Response.json({ openDays: Object.keys(days).length, days, status }, { headers: cors });
    }
    return new Response("grandstand-watch", { status: 200, headers: cors });
  },
};
