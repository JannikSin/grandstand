// The only file that differs between the preview in next/ and the app at the
// site root. The go-live step rewrites these three values (docs/GO-LIVE.md).
export const DATA_URL = "../data/board.json";
export const CACHE_PREFIX = "gs2-preview-";
export const SW_URL = "./sw.js";

// Count-only open ping and nothing else (watch/worker.js). Fails silently
// until that Worker is deployed.
export const HIT_URL = "https://grandstand-watch.janniksin.workers.dev/hit";
