// Dates as the home screen shows them, in `locale`. `now` is always passed in.

const DAY = 86400000;
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const daysBetween = (date, now) => Math.round((startOfDay(now) - startOfDay(date)) / DAY);

export function relativeTime(date, now = new Date(), locale = "fr") {
  if (!date) return "";
  const minutes = Math.floor((now - date) / 60000);
  const days = daysBetween(date, now);
  const ago = (amount, unit) => new Intl.RelativeTimeFormat(locale, { numeric: "auto", style: "short" }).format(-amount, unit);
  if (minutes < 1) return ago(0, "second");
  if (minutes < 60) return ago(minutes, "minute");
  if (days === 0) return ago(Math.floor(minutes / 60), "hour");
  if (days < 7) return ago(days, "day");
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString(locale, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

const recencyOf = (date, now) => {
  const days = date ? daysBetween(date, now) : Infinity;
  return days === 0 ? "today" : days < 7 ? "week" : "earlier";
};

// Splits an already sorted list into "today" / "week" / "earlier", skipping empty groups.
export function groupByRecency(drawings, now = new Date()) {
  const groups = [];
  for (const drawing of drawings) {
    const key = recencyOf(drawing.modified, now);
    if (groups.at(-1)?.key !== key) groups.push({ key, drawings: [] });
    groups.at(-1).drawings.push(drawing);
  }
  return groups;
}
