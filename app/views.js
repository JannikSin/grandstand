import { html } from "htm/preact";
import { clock, dayWord, until, ago, monthDay, dayDiff } from "./lib/time.js";
import { followedOrder, gridFor, overdue, setsText } from "./lib/board.js";

// ---- small pieces ------------------------------------------------------------

const safeColor = (hex) => (/^[0-9a-f]{6}$/i.test(hex || "") ? `#${hex}` : null);

function Rank({ n }) {
  return n ? html`<span class="rank">${n}</span>` : null;
}

function LiveDot() {
  return html`<span class="dot" aria-hidden="true"></span>`;
}

/** "Tonight 8:00 pm", or "Dec 12, time to be set". */
function whenText(item, now) {
  if (item.tbd) return `${dayWord(item.when, now)}, time not set`;
  return `${dayWord(item.when, now)} ${clock(item.when)}`;
}

function oppText(g) {
  const prefix = g.where === "away" ? "at" : "vs";
  return { prefix, name: g.opp.name, rank: g.opp.rank, neutral: g.where === "neutral" };
}

/** A tennis match seen from the followed player's side (or the winner's). */
function matchSides(item) {
  const followedIds = new Set(item.who.map((p) => p.id));
  let first = item.m.players.find((p) => followedIds.has(p.id)) || item.m.players[0];
  if (item.who.length > 1 && item.m.state === "post") first = item.m.players.find((p) => p.winner) || first;
  const second = item.m.players.find((p) => p !== first);
  return { first, second, followedFirst: followedIds.has(first.id) && item.who.length === 1 };
}

/** Official race name when the pipeline found one, else the feed's. */
const gpName = (ev) => ev.gp || ev.short;

const lastName = (p) => (p.name || p.short || "TBD").split(" ").slice(-1)[0];

// ---- hero: the board -----------------------------------------------------------

function Tower({ rows, caption }) {
  if (!rows.length) return null;
  return html`
    <div class="tower">
      ${caption ? html`<div class="tower-cap">${caption}</div>` : null}
      ${rows.map(
        (d) => html`
          <div class="tower-row" key=${d.id}>
            <span class="tower-pos num">${d.pos}</span>
            <span class="stripe" style=${safeColor(d.color) ? `background:${safeColor(d.color)}` : ""}></span>
            <span class="tower-code">${d.code || lastName(d).slice(0, 3).toUpperCase()}</span>
            <span class="tower-name">${lastName(d)}</span>
            <span class="tower-team">${d.team}</span>
          </div>
        `,
      )}
    </div>
  `;
}

function HeroGame({ item, now }) {
  const { g, team } = item;
  const o = oppText(g);
  const live = g.state === "in";
  const late = overdue(item, now);
  let status;
  if (live) status = html`<${LiveDot} /> ${g.detail || "In progress"}`;
  else if (g.state === "post") {
    const margin = Math.abs(g.us - g.them);
    status = g.win === null ? g.detail : `${g.detail || "Final"}. ${team.name} ${g.win ? "won" : "lost"} by ${margin}.`;
  } else if (g.state === "off") status = g.detail || "Not played";
  else if (late) status = `Scheduled for ${clock(item.when)}. Waiting for the first score.`;
  else if (item.tbd) status = whenText(item, now);
  else status = [dayWord(item.when, now), until(item.when, now)].filter(Boolean).join(", ");
  const showScore = g.us !== null && g.them !== null;
  return html`
    <div class="board-meta"><span>${team.label}</span><span>${g.tv || ""}</span></div>
    <div class="line ${g.state === "post" && g.win === false ? "lost" : ""}">
      <span class="side">${team.name} <span class="rec">${team.record}</span></span>
      <span class="score num">${showScore ? g.us : ""}</span>
    </div>
    <div class="line ${g.state === "post" && g.win === true ? "lost" : ""}">
      <span class="side"><span class="prefix">${o.prefix}</span> <${Rank} n=${o.rank} />${o.name}</span>
      <span class="score num">${showScore ? g.them : ""}</span>
    </div>
    ${!showScore && g.state === "pre" && !late && !item.tbd
      ? html`<div class="bigtime num">${clock(item.when).replace(/ (am|pm)$/, "")}<span class="ampm">${clock(item.when).slice(-2)}</span></div>`
      : null}
    <div class="status ${live ? "is-live" : ""}">${status}</div>
    ${o.neutral && g.venue ? html`<div class="sub">Neutral site: ${g.venue}</div>` : null}
  `;
}

function HeroF1({ item, now, f1 }) {
  const { ev, s } = item;
  const live = s.state === "in";
  const grid = gridFor(ev, s);
  const rows = followedOrder(f1, grid || s);
  const top = s.state !== "pre" ? (s.order || []).slice(0, 3).map((o) => f1.drivers.find((d) => d.id === o.id)).filter(Boolean) : [];
  let status;
  if (live) status = html`<${LiveDot} /> ${s.label} under way`;
  else if (s.state === "post") status = top.length ? `${s.label} finished. ${lastName(top[0])} ${s.type === "Race" || s.type === "SR" ? "won" : "fastest"}.` : `${s.label} finished`;
  else if (overdue(item, now)) status = `${s.label} was due at ${clock(item.when)}. Waiting for the order.`;
  else status = [`${s.label} ${whenText(item, now).replace(/^(\w)/, (c) => c.toLowerCase())}`, until(item.when, now)].filter(Boolean).join(", ");
  const caption = grid ? `Starting grid, your drivers` : s.state === "pre" ? null : live ? "Your drivers now" : "Your drivers";
  return html`
    <div class="board-meta"><span>Formula 1</span><span>${s.tv || ""}</span></div>
    <div class="title">${gpName(ev)}</div>
    <div class="status ${live ? "is-live" : ""}">${status}</div>
    <${Tower} rows=${rows} caption=${caption} />
  `;
}

function SetRow({ p, other, state }) {
  const lost = state === "post" && !p.winner && other.winner;
  return html`
    <div class="line set-line ${lost ? "lost" : ""}">
      <span class="side">${lastName(p)} <${Rank} n=${p.rank} /></span>
      <span class="sets num">
        ${p.sets.map((x, i) => html`<span class="set ${other.sets[i] && x.g > other.sets[i].g ? "won" : ""}" key=${i}>${x.g}${x.tb !== null && other.sets[i] && x.g < other.sets[i].g ? html`<sup>${x.tb}</sup>` : null}</span>`)}
      </span>
    </div>
  `;
}

function HeroTennis({ item, now }) {
  const { m } = item;
  const { first, second } = matchSides(item);
  const live = m.state === "in";
  let status;
  if (live) status = html`<${LiveDot} /> In progress${m.court ? `, ${m.court}` : ""}`;
  else if (m.state === "post") status = m.detail && m.detail !== "Final" ? m.detail : "Final";
  else if (overdue(item, now)) status = `Scheduled for ${clock(item.when)}. Waiting for the first game.`;
  else status = [whenText(item, now), until(item.when, now), m.court].filter(Boolean).join(", ");
  return html`
    <div class="board-meta"><span>${m.event}, ${m.round}</span><span>${m.tv || ""}</span></div>
    <${SetRow} p=${first} other=${second} state=${m.state} />
    <${SetRow} p=${second} other=${first} state=${m.state} />
    <div class="status ${live ? "is-live" : ""}">${status}</div>
  `;
}

export function Hero({ item, now, f1, onOpen }) {
  if (!item) return null;
  const body =
    item.kind === "game"
      ? html`<${HeroGame} item=${item} now=${now} />`
      : item.kind === "f1"
        ? html`<${HeroF1} item=${item} now=${now} f1=${f1} />`
        : html`<${HeroTennis} item=${item} now=${now} />`;
  return html`<button class="board" type="button" onClick=${() => onOpen(item)}>${body}</button>`;
}

// ---- rows ----------------------------------------------------------------------

function rowParts(item, now, f1) {
  if (item.kind === "game") {
    const { g, team } = item;
    const o = oppText(g);
    const title = html`${team.name} <span class="prefix">${o.prefix}</span> <${Rank} n=${o.rank} />${o.name}`;
    if (g.state === "post" && g.us !== null) {
      return { mark: g.win ? "W" : "L", markClass: g.win ? "win" : "loss", title, sub: team.label, right: `${g.us}-${g.them}`, rightSub: g.detail && g.detail !== "Final" ? g.detail.replace(/^Final\/?/, "") : "" };
    }
    if (g.state === "in") return { live: true, title, sub: g.detail, right: `${g.us}-${g.them}` };
    if (g.state === "off") return { title, sub: team.label, right: g.detail || "Off" };
    return { title, sub: team.label, right: g.tv || "" };
  }
  if (item.kind === "f1") {
    const { ev, s } = item;
    const name = gpName(ev);
    const mine = followedOrder(f1, s.state === "pre" ? gridFor(ev, s) : s);
    const places = mine.map((d) => `${d.code} P${d.pos}`).join(", ");
    if (s.state === "post") {
      const winner = f1.drivers.find((d) => d.id === s.order[0]?.id);
      return { mark: s.type === "Race" ? "GP" : s.type === "SR" ? "SR" : "Q", markClass: "plain", title: `${name}, ${s.label.toLowerCase()}`, sub: places, right: winner ? winner.code : "", rightSub: winner ? (s.type === "Race" || s.type === "SR" ? "won" : "pole") : "" };
    }
    if (s.state === "in") return { live: true, title: `${name}, ${s.label.toLowerCase()}`, sub: places, right: "" };
    if (s.state === "off") return { title: `${name}, ${s.label.toLowerCase()}`, sub: "Formula 1", right: "Off" };
    return { title: `${name}, ${s.label.toLowerCase()}`, sub: places ? `Grid: ${places}` : "Formula 1", right: s.tv || "" };
  }
  const { m } = item;
  const { first, second, followedFirst } = matchSides(item);
  const title = html`${lastName(first)} <span class="prefix">${m.state === "post" ? (first.winner ? "d." : "lost to") : "vs"}</span> ${lastName(second)}`;
  const sub = `${m.event}, ${m.round}`;
  if (m.state === "post") {
    return { mark: followedFirst ? (first.winner ? "W" : "L") : "F", markClass: followedFirst ? (first.winner ? "win" : "loss") : "plain", title, sub, right: setsText(first, second) || m.detail };
  }
  if (m.state === "in") return { live: true, title, sub, right: setsText(first, second) };
  return { title, sub, right: m.tv || m.court || "" };
}

export function Row({ item, now, f1, mode, onOpen }) {
  const p = rowParts(item, now, f1);
  const upcoming = mode === "next";
  return html`
    <button class="row ${upcoming ? "" : "row-result"}" type="button" onClick=${() => onOpen(item)}>
      ${upcoming
        ? html`<span class="when"><span class="when-day">${dayWord(item.when, now)}</span><span class="when-time num">${item.tbd ? "TBD" : clock(item.when)}</span></span>`
        : p.live
          ? html`<span class="mark live"><${LiveDot} /></span>`
          : html`<span class="mark ${p.markClass || ""}">${p.mark || ""}</span>`}
      <span class="what">
        <span class="what-title">${p.title}</span>
        ${p.sub ? html`<span class="what-sub">${p.sub}</span>` : null}
      </span>
      <span class="right">
        <span class="right-main num">${p.right}</span>
        ${upcoming ? null : html`<span class="right-sub">${p.rightSub || (p.live ? "" : dayWord(item.when, now))}</span>`}
      </span>
    </button>
  `;
}

// ---- standings -----------------------------------------------------------------

export function Standings({ view, now, onOpen }) {
  const { teams, f1, tennis } = view;
  const drivers = (f1?.drivers || []).filter((d) => d.followed);
  const cons = (f1?.constructors || []).filter((c) => c.followed);
  return html`
    ${teams.length
      ? html`
          <div class="group">
            ${teams.map(
              (t) => html`
                <button class="stand stand-team" type="button" key=${t.key} onClick=${() => onOpen({ kind: "team", team: t })}>
                  <span class="stand-name"><${Rank} n=${t.rank} />${t.name} <span class="muted">${t.label.toLowerCase()}</span></span>
                  <span class="stand-a num">${t.record}</span>
                  <span class="stand-b">${t.standing}</span>
                </button>
              `,
            )}
          </div>
        `
      : null}
    ${drivers.length
      ? html`
          <div class="group">
            <div class="group-cap">Formula 1 ${f1.season}${f1.over ? ", final" : ""}</div>
            ${drivers.map(
              (d) => html`
                <button class="stand" type="button" key=${d.id} onClick=${() => onOpen({ kind: "f1sheet" })}>
                  <span class="stand-pos num">${d.pos}</span>
                  <span class="stand-name"><span class="stripe" style=${safeColor(d.color) ? `background:${safeColor(d.color)}` : ""}></span>${lastName(d)} <span class="muted">${d.team}</span></span>
                  <span class="stand-a num">${d.points}</span>
                  <span class="stand-b">pts</span>
                </button>
              `,
            )}
            ${cons.map(
              (c) => html`
                <button class="stand" type="button" key=${c.name} onClick=${() => onOpen({ kind: "f1sheet" })}>
                  <span class="stand-pos num">${c.pos}</span>
                  <span class="stand-name"><span class="stripe" style=${safeColor(c.color) ? `background:${safeColor(c.color)}` : ""}></span>${c.name} <span class="muted">team</span></span>
                  <span class="stand-a num">${c.points}</span>
                  <span class="stand-b">pts</span>
                </button>
              `,
            )}
          </div>
        `
      : null}
    ${tennis?.players?.length
      ? html`
          <div class="group">
            <div class="group-cap">Tennis, ranking${tennis.rankingsAsOf ? ` of ${monthDay(tennis.rankingsAsOf)}` : ""}</div>
            ${[...tennis.players]
              .sort((a, b) => (a.rank || 999) - (b.rank || 999))
              .map(
                (p) => html`
                  <button class="stand" type="button" key=${p.id} onClick=${() => onOpen({ kind: "player", player: p })}>
                    <span class="stand-pos num">${p.rank || ""}</span>
                    <span class="stand-name">${p.name} <span class="muted">${p.season.titles.length ? `${p.season.titles.length} ${p.season.titles.length === 1 ? "title" : "titles"}` : ""}</span></span>
                    <span class="stand-a num">${p.season.w}-${p.season.l}</span>
                    <span class="stand-b">${p.season.year}</span>
                  </button>
                `,
              )}
          </div>
        `
      : null}
  `;
}

// ---- detail sheets -------------------------------------------------------------

const ESPN_TEAM = {
  basketball: "https://www.espn.com/mens-college-basketball/team/_/id/",
  football: "https://www.espn.com/college-football/team/_/id/",
};
const ESPN_GAME = {
  basketball: "https://www.espn.com/mens-college-basketball/game/_/gameId/",
  football: "https://www.espn.com/college-football/game/_/gameId/",
};
const ESPN_PLAYER = "https://www.espn.com/tennis/player/_/id/";
const ESPN_F1 = "https://www.espn.com/f1/";

function Out({ href, children }) {
  return html`<a class="out" href=${href} target="_blank" rel="noopener noreferrer">${children}</a>`;
}

function TeamSheet({ team, now, focusId }) {
  const base = ESPN_TEAM[team.kind];
  return html`
    <h2>${team.name} ${team.label.toLowerCase()}</h2>
    <p class="sheet-lead"><span class="num">${team.record}</span>${team.standing ? `, ${team.standing}` : ""} <span class="muted">${team.season}</span></p>
    <div class="list">
      ${team.games.map((g) => {
        const o = oppText(g);
        const t = Date.parse(g.date);
        const played = g.state === "post" && g.us !== null;
        return html`
          <div class="sheet-row ${g.id === focusId ? "focus" : ""}" key=${g.id}>
            <span class="when-day">${monthDay(t)}</span>
            <span class="what-title"><span class="prefix">${o.prefix}</span> <${Rank} n=${o.rank} />${o.name}</span>
            <span class="right-main num ${played ? (g.win ? "win" : "loss") : ""}">
              ${played ? `${g.win ? "W" : "L"} ${g.us}-${g.them}` : g.state === "in" ? `${g.us}-${g.them}` : g.state === "off" ? g.detail : g.tbd ? "TBD" : clock(t)}
            </span>
          </div>
        `;
      })}
    </div>
    ${base ? html`<${Out} href=${base + encodeURIComponent(team.teamId)}>Open ${team.name} on ESPN<//>` : null}
    ${focusId && ESPN_GAME[team.kind] ? html`<${Out} href=${ESPN_GAME[team.kind] + encodeURIComponent(focusId)}>Open this game on ESPN<//>` : null}
  `;
}

function F1Sheet({ f1, now, focus }) {
  const byId = new Map(f1.drivers.map((d) => [d.id, d]));
  const t = now;
  const ev =
    focus ||
    f1.events.find((e) => Date.parse(e.end) + 12 * 3600000 > t && e.sessions.some((s) => s.state !== "off")) ||
    [...f1.events].reverse().find((e) => e.sessions.some((s) => s.state === "post"));
  const shown = ev ? [...ev.sessions].reverse().find((s) => s.order.length) : null;
  return html`
    <h2>Formula 1 ${f1.season}</h2>
    ${ev
      ? html`
          <p class="sheet-lead">${gpName(ev)}${ev.city ? html` <span class="muted">${ev.city}</span>` : null}</p>
          <div class="list">
            ${ev.sessions.map(
              (s) => html`
                <div class="sheet-row" key=${s.id}>
                  <span class="when-day">${dayWord(Date.parse(s.date), now)}</span>
                  <span class="what-title">${s.label}</span>
                  <span class="right-main num">${s.state === "post" ? (byId.get(s.order[0]?.id)?.code || "Done") : s.state === "in" ? "Live" : s.state === "off" ? "Off" : clock(Date.parse(s.date))}</span>
                </div>
              `,
            )}
          </div>
          ${shown
            ? html`
                <h3>${shown.label} order</h3>
                <div class="list">
                  ${shown.order.map((o) => {
                    const d = byId.get(o.id);
                    const name = d ? d.name : f1.names?.[o.id] || "Driver";
                    return html`
                      <div class="sheet-row ${d?.followed ? "focus" : ""}" key=${o.id}>
                        <span class="stand-pos num">${o.pos}</span>
                        <span class="what-title"><span class="stripe" style=${safeColor(d?.color) ? `background:${safeColor(d.color)}` : ""}></span>${name}</span>
                        <span class="right-sub">${d?.team || ""}</span>
                      </div>
                    `;
                  })}
                </div>
              `
            : null}
        `
      : null}
    <h3>Drivers</h3>
    <div class="list">
      ${f1.drivers.filter((d) => d.pos <= 10 || d.followed).map(
        (d) => html`
          <div class="sheet-row ${d.followed ? "focus" : ""}" key=${d.id}>
            <span class="stand-pos num">${d.pos}</span>
            <span class="what-title"><span class="stripe" style=${safeColor(d.color) ? `background:${safeColor(d.color)}` : ""}></span>${d.name}</span>
            <span class="right-main num">${d.points}</span>
          </div>
        `,
      )}
    </div>
    <h3>Teams</h3>
    <div class="list">
      ${f1.constructors.map(
        (c) => html`
          <div class="sheet-row ${c.followed ? "focus" : ""}" key=${c.name}>
            <span class="stand-pos num">${c.pos}</span>
            <span class="what-title"><span class="stripe" style=${safeColor(c.color) ? `background:${safeColor(c.color)}` : ""}></span>${c.name}</span>
            <span class="right-main num">${c.points}</span>
          </div>
        `,
      )}
    </div>
    <${Out} href=${ESPN_F1}>Open Formula 1 on ESPN<//>
  `;
}

function PlayerSheet({ player: p, tennis, now }) {
  const move = p.rank && p.prev && p.rank !== p.prev ? (p.rank < p.prev ? `up from ${p.prev}` : `down from ${p.prev}`) : "";
  const upcoming = (tennis?.tournaments || []).filter((x) => Date.parse(x.end) >= now).slice(0, 5);
  return html`
    <h2>${p.name}</h2>
    <p class="sheet-lead">
      ${p.rank ? html`World No. <span class="num">${p.rank}</span>` : "Unranked in the top 150"}${move ? html` <span class="muted">${move}</span>` : null}${p.points ? html`, <span class="num">${p.points.toLocaleString("en-US")}</span> points` : null}
    </p>
    <p class="sheet-lead"><span class="num">${p.season.w}-${p.season.l}</span> in ${p.season.year}${p.season.titles.length ? `. Titles: ${p.season.titles.join(", ")}.` : ""}</p>
    ${p.recent.length
      ? html`
          <h3>Recent matches</h3>
          <div class="list">
            ${p.recent.map((m) => {
              const me = m.players.find((x) => x.id === p.id);
              const other = m.players.find((x) => x.id !== p.id);
              return html`
                <div class="sheet-row" key=${m.id}>
                  <span class="mark ${me.winner ? "win" : "loss"}">${me.winner ? "W" : "L"}</span>
                  <span class="what">
                    <span class="what-title">${lastName(other)} <${Rank} n=${other.rank} /></span>
                    <span class="what-sub">${m.event}, ${m.round}</span>
                  </span>
                  <span class="right-main num">${setsText(me, other) || m.detail}</span>
                </div>
              `;
            })}
          </div>
        `
      : null}
    ${upcoming.length
      ? html`
          <h3>Tour calendar</h3>
          <div class="list">
            ${upcoming.map(
              (x) => html`
                <div class="sheet-row" key=${x.id}>
                  <span class="when-day">${monthDay(Date.parse(x.start))}</span>
                  <span class="what-title">${x.short}${x.major ? html` <span class="muted">major</span>` : null}</span>
                  <span class="right-sub">${dayDiff(Date.parse(x.start), now) <= 0 ? "under way" : `to ${monthDay(Date.parse(x.end) - 3600000)}`}</span>
                </div>
              `,
            )}
          </div>
          <p class="fine">Entry lists are not in the feed. A player shows here once the draw puts him on court.</p>
        `
      : null}
    <${Out} href=${ESPN_PLAYER + encodeURIComponent(p.id)}>Open ${p.short} on ESPN<//>
  `;
}

export function Sheet({ open, view, board, now, onClose }) {
  if (!open) return null;
  let body = null;
  if (open.kind === "game") body = html`<${TeamSheet} team=${board.teams.find((t) => t.key === open.team.key) || open.team} now=${now} focusId=${open.g.id} />`;
  else if (open.kind === "team") body = html`<${TeamSheet} team=${board.teams.find((t) => t.key === open.team.key) || open.team} now=${now} />`;
  else if (open.kind === "f1") body = html`<${F1Sheet} f1=${board.f1} now=${now} focus=${board.f1.events.find((e) => e.id === open.ev.id)} />`;
  else if (open.kind === "f1sheet") body = html`<${F1Sheet} f1=${board.f1} now=${now} />`;
  else if (open.kind === "tennis") {
    const p = board.tennis.players.find((x) => open.who.some((w) => w.id === x.id));
    body = p ? html`<${PlayerSheet} player=${p} tennis=${board.tennis} now=${now} />` : null;
  } else if (open.kind === "player") body = html`<${PlayerSheet} player=${board.tennis.players.find((x) => x.id === open.player.id) || open.player} tennis=${board.tennis} now=${now} />`;
  if (!body) return null;
  return html`
    <div class="scrim" onClick=${onClose}></div>
    <div class="sheet" role="dialog" aria-modal="true">
      <button class="close" type="button" onClick=${onClose} aria-label="Close">Close</button>
      ${body}
    </div>
  `;
}

export { ago };
