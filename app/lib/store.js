// The app's whole localStorage footprint: one small key. The origin's quota
// is shared with sibling apps, so the snapshot itself is kept in the Cache
// API (main.js) and never here.
import { dayKey } from "./time.js";

const KEY = "grandstand.v2";
const MAX_CHARS = 2000;

function read() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "{}");
    return { days: Array.isArray(v.days) ? v.days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)) : [], tennisAt: Number(v.tennisAt) || 0 };
  } catch {
    return { days: [], tennisAt: 0 };
  }
}

function write(v) {
  try {
    let s = JSON.stringify(v);
    while (s.length > MAX_CHARS && v.days.length > 1) {
      v.days.shift();
      s = JSON.stringify(v);
    }
    if (s.length <= MAX_CHARS) localStorage.setItem(KEY, s);
  } catch {
    /* storage full or blocked: the app works without it */
  }
}

/** Record that the app was opened today. Returns true the first time each day. */
export function noteOpen(now) {
  const v = read();
  const today = dayKey(now);
  if (v.days.includes(today)) return false;
  v.days = [...v.days, today].slice(-90);
  write(v);
  return true;
}

export const openDays = () => read().days;
export const lastTennisBoard = () => read().tennisAt;
export function setLastTennisBoard(at) {
  const v = read();
  v.tennisAt = at;
  write(v);
}
