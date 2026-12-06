# Data schemas

Any schema change updates this doc in the same commit.

Two kinds of time, never mixed:
- **instants**: UTC ISO timestamps (`2026-09-05T16:00Z`) for things with a clock time (F1 sessions, Purdue tipoffs). Rendered in ET by the app.
- **all-day spans**: bare `YYYY-MM-DD` strings (tennis tournament dates). Never timezone-converted.

All files are written by `scripts/*.mjs` with sorted keys and 2-space indent so daily diffs stay readable.

## tennis.json

```
{ season, updated,
  events: [{
    id,            // internal stable slug ("wimbledon"), never changes; UI + join anchor
    espnId,        // ESPN tournament id captured on first scoreboard sighting (null until seen)
    name, tier,    // tier: slam | m1000 | atp500 | atp250 | finals | team | exhibition
    city, country, venue, surface, indoor,
    start, end,    // all-day spans
    lat, lon,      // coarse venue coords (city-level is fine), null if TBC
    notes,         // one-line blurb
    champion, runnerUp,  // filled by the merge from the final, or seeded; FILL-ONLY
    favorites: {   // only players actually seen on court; never a predicted entry list
      "<name>": { results: [{ round, opponent, won }] }
    },
    expectedFavorites?: []  // hand-authored for exhibitions only (never on ESPN's
                            // scoreboard); UI renders it as "expected", not fact
  }]
}
```

### Annual reseed (December)

The one recurring manual chore: rebuild `events` for the new season from the
official ATP calendar (atptour.com calendar PDF + Wikipedia season page).
The fill-only merge makes a careless reseed dangerous: if a completed event
carries last season's `champion` into the new year, the merge will never
record the new champion (it only fills nulls) and nothing will error.

Per event:
- **Reset**: `champion: null`, `runnerUp: null`, `favorites: {}`.
- **Carry over**: `id` (stable slug), `espnId` (year suffix is stripped on
  match, so it stays valid), `lat`/`lon`, `venue`, `surface`, `indoor`,
  unless the tournament moved.
- **Re-enter**: `start`, `end`, `tier` (promotions/relegations happen),
  `notes`, plus any new/dropped events and exhibitions (Six Kings Slam,
  Laver Cup dates).
- Bump top-level `season`, set `updated`, run `npm test`, eyeball the app.

## f1.json

```
{ season, updated,
  races: [{
    round, id, name, circuit, city, country, lat, lon, sprint,
    sessions: [{ label, time }],   // instants
    raceTime,                      // instant
    results: null | {
      podium: [{ pos, driver, team }],
      watched: [{ pos, driver, team, status }]  // favorite teams/drivers from config
    }
  }],
  standings: { drivers: [{ pos, driver, team, points }], constructors: [{ pos, team, points }] }
}
```

## purdue.json

```
{ updated,
  football | basketball: {
    season, label,
    games: [{
      id, date,                    // instant
      opponent, opponentShort, home, venue, city, tv, conferenceGame,
      opponentRank, purdueRank,    // curated rank <= 30 else null; raw factors only,
                                   // the interest score is computed in the app
      result: null | { win, purdueScore, oppScore }   // FILL-ONLY
    }]
  }
}
```

## airports.json

```
{ updated, note,
  airports: [{ iata, name, city, lat, lon, hub, international, ordNonstop, note? }],
  unserved: { note, cities: [] }
}
```

Flags are hand-maintained estimates (calibration knobs), not ground truth.

## config.json

```
{ homeAirport,
  tennis: { favorites: [] },
  f1: { teams: [], drivers: [] },
  purdue: { rivals: { name: 0-100 }, premiumPrograms: [] },
  weights: { getaway: {...}, interest: {...} }   // edit to re-score instantly
}
```

## meta.json

```
{ <source>: { lastRun, lastSuccess, lastError } }
```

App shows a staleness banner when any source's lastSuccess is older than 3 days.

---

# Scoreboard rework (the app in `next/`)

The reworked app reads one file, `data/board.json`, built by
`scripts/board/build.mjs`. The files above belong to the original app and are
untouched by it.

## follows.json (hand-edited)

```
{ teams:  [{ key, kind: basketball|football, label, league, name, teamId }],
  f1:     { drivers: [names], teams: [names] },      // a followed team's drivers are followed too
  tennis: { tour: "atp", players: [{ id, name }] } } // id = ESPN athlete id
```

Adding someone to follow is an edit to this file. There is no in-app editor.

## board.json (written by the pipeline, every run)

```
{ v: 2,
  generatedAt,                       // instant; stamped every run, so every run commits
  sources: { "<key>": { ok, at, tried?, err? } },
                                     // at = last SUCCESS. ok:false keeps the previous
                                     // section in place and says since when.
  teams: [{ key, name, label, kind, league, teamId, season, record, standing, rank,
            phase: live|over|ahead, schedulePending,
            games: [{ id, date, tbd, state: pre|in|post|off, detail, clock, period,
                      where: home|away|neutral, opp: { name, abbr, rank }, usRank,
                      us, them, win, tv, venue, city, note }] }],
  f1: { season, over,
        events: [{ id, name, short, gp?, circuit, city, country, start, end,
                   sessions: [{ id, type: FP1|FP2|FP3|SS|SR|Qual|Race, label, date, tbd,
                                state, tv, order: [{ pos, id }] }] }],
        drivers: [{ pos, id, code, name, points, team, color, named, followed }],
        constructors: [{ pos, name, points, color, followed }],
        names: { "<driver id>": name },   // ids seen in a session but not in the standings
        nextSeason: null | { year, published, events } },
  tennis: { tour, rankingsAsOf,
            players: [{ id, name, short, country, rank, prev, points,
                        season: { year, w, l, titles: [] },
                        run: null | { event, eventId, round, won, champion },
                        live, next, last,       // a match or null
                        recent: [match] }],     // newest first, at most 8
            tournaments: [{ id, name, short, major, start, end, phase: pre|in|post,
                            champion, followed: [surnames] }] } }

match = { id, date, tbd, round, state, detail, court, tv, event, eventId, major,
          players: [{ id, name, short, rank, winner, sets: [{ g, tb }] }] }
```

Rules the pipeline holds itself to:

- **A source is OK only when the fields the app needs actually parsed.** A
  payload that fetches fine and parses to nothing is a failure: the previous
  section is kept and `sources.<key>` says since when.
- **Seasons come from the feeds and the date**, never from a constant. When
  next year's F1 calendar does not exist yet, `nextSeason.published` is false
  and the app says so.
- `tbd: true` (ESPN's `timeValid: false`) renders as "time not set", never as a guessed time.
- Older F1 weekends keep only the race and sprint, top three plus followed
  drivers. The last finished weekend and the next one keep every session in full.
- Exit code is 1 only when every source failed.

## tennis-log.json (written by the pipeline)

`{ events: { "<tournament id>": { id, name, short, major, start, end, champion, matches: { "<match id>": match } } } }`

Only matches that involve a followed player. A finished match is never
replaced by an unfinished copy and a champion is never cleared; an unfinished
match the feed stops listing is dropped. Events older than 400 days are
pruned. `node scripts/board/build.mjs --backfill` rebuilds the last 13 months
(needed once, and again after adding a player to follow).

## The open app's own refreshes (`next/app/lib/live.js`)

The snapshot says what is on; the open app asks ESPN for just those things.
These limits are design, not tuning:

| What | Endpoint size | When | Stops |
|---|---|---|---|
| one team game | about 4 KB | every 30 s in play, 60 s around the start | at the final, or after 480 polls |
| F1 weekend | about 4 KB | every 60 s around a session | when no session is near |
| F1 standings | about 8 KB | every 10 min after a race newer than the snapshot | when the table has moved |
| one tennis match | 3 requests under 1 KB | every 45 s in play | at the final, or after 480 polls |
| tour tournament board | up to about 190 KB in a major | on open, at most once per 15 min, only while a tournament is under way | n/a |

Nothing runs while the page is hidden; a page session makes at most 1,500
requests; errors back off to 5 minutes. Nothing fetched live is stored. The
app's whole localStorage use is one key, `grandstand.v2`, under 2 KB (open-day
list and one timestamp); the snapshot's offline copy lives in the Cache API.
