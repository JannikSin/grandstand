// All clock times render in Eastern time, 12-hour. Pure helpers: `now` is
// always passed in so the tests can pin it.
const TZ = "America/New_York";

const dayKeyFmt = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const timeFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", minute: "2-digit" });
const hourFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hour: "numeric", hour12: false });
const weekdayFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" });
const monthDayFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, month: "short", day: "numeric" });
const longDayFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" });

const ms = (d) => (d instanceof Date ? d.getTime() : typeof d === "number" ? d : new Date(d).getTime());

/** "2026-12-05" in Eastern time. */
export const dayKey = (d) => dayKeyFmt.format(ms(d));

/** Whole Eastern calendar days from `now` to `d` (0 today, 1 tomorrow, -1 yesterday). */
export function dayDiff(d, now) {
  const a = Date.parse(dayKey(d) + "T00:00:00Z");
  const b = Date.parse(dayKey(now) + "T00:00:00Z");
  return Math.round((a - b) / 86400000);
}

/** "8:00 pm" */
export function clock(d) {
  return timeFmt.format(ms(d)).replace(/\s?(AM|PM)$/, (m, p) => " " + p.toLowerCase());
}

/** Day word for a list row: Today, Tonight, Tomorrow, Tue, or Dec 12. */
export function dayWord(d, now) {
  const diff = dayDiff(d, now);
  if (diff === 0) return Number(hourFmt.format(ms(d))) % 24 >= 17 ? "Tonight" : "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff > 1 && diff < 7) return weekdayFmt.format(ms(d));
  if (diff < -1 && diff > -7) return weekdayFmt.format(ms(d));
  return monthDayFmt.format(ms(d));
}

export const monthDay = (d) => monthDayFmt.format(ms(d));
export const longDay = (d) => longDayFmt.format(ms(d));

/** "in 39 min", "in 3 h", "" once it should have started. */
export function until(d, now) {
  const mins = Math.round((ms(d) - ms(now)) / 60000);
  if (mins <= 0) return "";
  if (mins < 60) return `in ${mins} min`;
  if (mins < 24 * 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m && h < 6 ? `in ${h} h ${m} min` : `in ${h} h`;
  }
  return "";
}

/** "3 min ago", "2 h ago", "Thu 5:23 am": how old a stamp is, in words. */
export function ago(d, now) {
  const mins = Math.round((ms(now) - ms(d)) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60 && dayDiff(d, now) === 0) return `${Math.floor(mins / 60)} h ago`;
  return `${dayWord(d, now)} ${clock(d)}`;
}
