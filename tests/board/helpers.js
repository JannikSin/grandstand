import { readFileSync } from "node:fs";
export const fx = (name) => JSON.parse(readFileSync(new URL(`../../fixtures/board/${name}`, import.meta.url), "utf8"));
export const FOLLOWS = JSON.parse(readFileSync(new URL("../../data/follows.json", import.meta.url), "utf8"));
export const IDS = FOLLOWS.tennis.players.map((p) => p.id);
/** The evening the fixtures were recorded: Sat Dec 5 2026, 7:30 pm Eastern. */
export const NOW = Date.parse("2026-12-06T00:30:00Z");
