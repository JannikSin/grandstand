# Going live, and what runs where

## Where things are

| Thing | Where |
|---|---|
| Current app | site root, untouched |
| Reworked app (preview) | `next/`, served at `/grandstand/next/` |
| Snapshot the reworked app reads | `data/board.json`, rebuilt by `scripts/board/build.mjs` |
| Scheduled job | `.github/workflows/update.yml` (GitHub Actions; nothing runs on a personal machine) |
| Swap, ready to merge | branch `golive` |

## The swap

`golive` is `main` after `scripts/golive.sh`: the files in `next/` move to the
root, three values change (`DATA_URL`, the cache prefix in `app/config.js` and
`sw.js`), and `next/` becomes a forward to the root whose worker removes the
preview's caches and itself. Nothing under `data/` is touched, so the branch
merges cleanly however many data commits land on `main` in between.

Go live:

    gh api -X POST repos/JannikSin/grandstand/merges -f base=main -f head=golive -f commit_message="Go live: scoreboard at the site root"

If `main` has had app changes since `golive` was cut, rebuild the branch first:
`git checkout -B golive main && sh scripts/golive.sh && npm test`, commit, push.

Undo: `git revert -m 1 <merge commit>` and push. The old worker's cache name
(`grandstand-v5`) is gone from phones by then; it rebuilds on first open.

## Rehearsal done

The transition was rehearsed in a browser with a persistent profile (old app
installed with its worker and cache, preview visited, then the served tree
switched to `golive`):

- first open after the swap shows the scoreboard (the old worker is network first)
- by the second open the new worker is active and `grandstand-v5` is deleted
- visiting the old preview address removes `gs2-preview-*` caches and that worker
- offline, the app opens from cache with the last snapshot

Not rehearsed: an installed home-screen copy on an iPhone. Safari's rules for
installed apps differ enough that this is worth one look before merging: open
the old app from the home screen, merge, open it twice more.

## Still to do at or after go-live

1. **Watchdog** (`watch/`): `cd watch && npx wrangler kv namespace create GS`,
   paste the id into `wrangler.toml`, `npx wrangler secret put NTFY_URL`,
   `npx wrangler deploy`. Until it is deployed nothing notices a stale
   snapshot except the app's own "data is N hours old" line, and open days are
   not counted.
2. **More frequent snapshots**: `docs/update.yml.proposed` is the workflow with
   runs every three hours and a commit step that runs even when one script
   fails. Replacing `.github/workflows/update.yml` with it needs a token with
   the `workflow` scope.
3. **Retire the original pipeline**: once the root is the scoreboard, the
   scripts `update-f1/purdue/tennis.mjs`, their data files and
   `app/lib/{merge,interest,getaway,dates,util}.js` have no reader. Remove them
   together with their tests, and have the workflow call
   `node scripts/board/build.mjs` directly.
4. GitHub pauses scheduled workflows in a repository with no activity for 60
   days. The data commits count as activity, so a healthy job keeps itself
   alive; a failing one does not. That is the watchdog's job to notice.
