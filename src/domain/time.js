// Dates as the home screen shows them. `now` is always passed in.

const DAY = 86400000;
const startOfDay = (date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());
const daysBetween = (date, now) => Math.round((startOfDay(now) - startOfDay(date)) / DAY);

export function relativeTime(date, now = new Date()) {
  if (!date) return "";
  const minutes = Math.floor((now - date) / 60000);
  const days = daysBetween(date, now);
  if (minutes < 1) return "à l'instant";
  if (minutes < 60) return `il y a ${minutes} min`;
  if (days === 0) return `il y a ${Math.floor(minutes / 60)} h`;
  if (days === 1) return "hier";
  if (days < 7) return `il y a ${days} j`;
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString("fr-FR", { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

const recencyLabel = (date, now) => {
  const days = date ? daysBetween(date, now) : Infinity;
  return days === 0 ? "Aujourd'hui" : days < 7 ? "Cette semaine" : "Plus tôt";
};

// Splits an already sorted list into "Aujourd'hui" / "Cette semaine" / "Plus tôt", skipping empty groups.
export function groupByRecency(drawings, now = new Date()) {
  const groups = [];
  for (const drawing of drawings) {
    const label = recencyLabel(drawing.modified, now);
    if (groups.at(-1)?.label !== label) groups.push({ label, drawings: [] });
    groups.at(-1).drawings.push(drawing);
  }
  return groups;
}
