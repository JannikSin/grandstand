import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { html } from "htm/preact";
import { buildBoard } from "./lib/board.js";
import { startLive } from "./lib/live.js";
import { noteOpen, lastTennisBoard, setLastTennisBoard } from "./lib/store.js";
import { clock, longDay, ago } from "./lib/time.js";
import { Hero, Row, Standings, Sheet } from "./views.js";
import { DATA_URL, CACHE_PREFIX, SW_URL, HIT_URL } from "./config.js";

const DATA_CACHE = `${CACHE_PREFIX}data-v1`;

/** Last good snapshot from the Cache API (instant paint, works offline). */
async function cachedSnapshot() {
  try {
    const hit = await (await caches.open(DATA_CACHE)).match(DATA_URL);
    return hit ? await hit.json() : null;
  } catch {
    return null;
  }
}

async function freshSnapshot() {
  const res = await fetch(DATA_URL, { cache: "no-store" });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const copy = res.clone();
  const board = await res.json();
  if (!board || board.v !== 2 || !Array.isArray(board.teams)) throw new Error("snapshot has an unexpected shape");
  try {
    await (await caches.open(DATA_CACHE)).put(DATA_URL, copy);
  } catch {
    /* no cache available: still fine online */
  }
  return board;
}

function App() {
  const [board, setBoard] = useState(null);
  const [now, setNow] = useState(Date.now());
  const [open, setOpen] = useState(null);
  const [net, setNet] = useState({ loading: true, offline: false, liveAt: null });
  const boardRef = useRef(null);
  const liveRef = useRef(null);
  boardRef.current = board;

  async function load() {
    setNet((n) => ({ ...n, loading: true }));
    try {
      const fresh = await freshSnapshot();
      setBoard(fresh);
      boardRef.current = fresh;
      setNet((n) => ({ ...n, loading: false, offline: false }));
      liveRef.current?.kick();
    } catch {
      setNet((n) => ({ ...n, loading: false, offline: true }));
    }
  }

  useEffect(() => {
    let dead = false;
    cachedSnapshot().then((b) => {
      if (b && !dead && !boardRef.current) setBoard(b);
    });
    load();
    const tick = setInterval(() => setNow(Date.now()), 20000);
    const onShow = () => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      // A snapshot older than ten minutes is worth re-reading on return.
      const at = Date.parse(boardRef.current?.generatedAt || "");
      if (!boardRef.current || Date.now() - at > 600000) load();
    };
    document.addEventListener("visibilitychange", onShow);
    liveRef.current = startLive({
      getBoard: () => boardRef.current,
      setBoard: (b) => {
        boardRef.current = b;
        setBoard(b);
      },
      onStatus: (s) => s.ok && setNet((n) => ({ ...n, liveAt: s.at })),
      getLastTennisBoard: lastTennisBoard,
      setLastTennisBoard,
    });
    if (noteOpen(Date.now())) fetch(HIT_URL, { method: "POST", mode: "no-cors", keepalive: true }).catch(() => {});
    return () => {
      dead = true;
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onShow);
      liveRef.current?.stop();
    };
  }, []);

  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && setOpen(null);
    document.addEventListener("keydown", onKey);
    document.documentElement.classList.toggle("has-sheet", !!open);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!board) {
    return html`
      <main class="page">
        <header class="top"><h1>${longDay(now)}</h1></header>
        <p class="notice">
          ${net.loading ? "Getting the scores." : "Could not reach the scores, and there is no saved copy on this phone yet. Check the connection and try again."}
        </p>
        ${net.loading ? null : html`<button class="refresh" type="button" onClick=${load}>Try again</button>`}
      </main>
    `;
  }

  const view = buildBoard(board, now);
  const f1 = board.f1;
  const fresh = Math.max(view.generatedAt || 0, net.liveAt || 0);

  return html`
    <main class="page">
      <header class="top">
        <h1>${longDay(now)}</h1>
      </header>

      ${view.stale
        ? html`<p class="notice">The daily snapshot is old (${view.generatedAt ? ago(view.generatedAt, now) : "no date"}). Standings and schedules may be behind. Live scores still refresh while this is open.</p>`
        : null}
      ${net.offline ? html`<p class="notice">Offline. Showing the copy saved ${view.generatedAt ? ago(view.generatedAt, now) : "earlier"}.</p>` : null}

      ${view.empty ? html`<p class="notice">Nothing to show yet. The snapshot has no games, sessions or matches in it.</p>` : null}

      <${Hero} item=${view.hero} now=${now} f1=${f1} onOpen=${setOpen} />

      ${view.live.length
        ? html`<section><h2 class="sec">Also on now</h2>${view.live.map((i) => html`<${Row} key=${i.key} item=${i} now=${now} f1=${f1} mode="live" onOpen=${setOpen} />`)}</section>`
        : null}
      ${view.next.length
        ? html`<section><h2 class="sec">Coming up</h2>${view.next.map((i) => html`<${Row} key=${i.key} item=${i} now=${now} f1=${f1} mode="next" onOpen=${setOpen} />`)}</section>`
        : null}
      ${view.results.length
        ? html`<section><h2 class="sec">Results</h2>${view.results.map((i) => html`<${Row} key=${i.key} item=${i} now=${now} f1=${f1} mode="result" onOpen=${setOpen} />`)}</section>`
        : null}

      <section>
        <h2 class="sec">Standings</h2>
        <${Standings} view=${view} now=${now} onOpen=${setOpen} />
      </section>

      ${view.quiet.length
        ? html`<section class="quiet">${view.quiet.map((q) => html`<p key=${q.key}>${q.text}</p>`)}</section>`
        : null}

      <footer class="foot">
        <p>
          Updated ${fresh ? ago(fresh, now) : "never"}${net.liveAt ? "" : view.generatedAt ? ` (snapshot from ${clock(view.generatedAt)})` : ""}. Times are Eastern.
        </p>
        ${view.failed.map(
          (f) => html`<p key=${f.key}>${f.key.replace(/^team:/, "")} could not be refreshed${f.since ? `; last good ${ago(Date.parse(f.since), now)}` : ""}.</p>`,
        )}
        <button class="refresh" type="button" onClick=${load} disabled=${net.loading}>${net.loading ? "Refreshing" : "Refresh"}</button>
        <p class="fine">Scores and schedules from ESPN's public listings. Personal, non-commercial.</p>
      </footer>
    </main>
    <${Sheet} open=${open} view=${view} board=${board} now=${now} onClose=${() => setOpen(null)} />
  `;
}

render(html`<${App} />`, document.getElementById("app"));

if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register(SW_URL).catch(() => {});
}
