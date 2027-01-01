function dayStart(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function daysAgo(date: Date, now: Date) {
  return Math.round((dayStart(now) - dayStart(date)) / 86_400_000);
}

export function clockTime(iso: string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

/** Short time for a chat list: a clock time today, then a weekday, then a date. */
export function listTime(iso: string, now = new Date(), locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const age = daysAgo(date, now);
  if (age <= 0) return clockTime(iso, locale);
  if (age === 1) return "Yesterday";
  if (age < 7) return date.toLocaleDateString(locale, { weekday: "short" });
  return date.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

export function dayLabel(iso: string, now = new Date(), locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const age = daysAgo(date, now);
  if (age <= 0) return "Today";
  if (age === 1) return "Yesterday";
  return date.toLocaleDateString(locale, {
    weekday: "long",
    month: "long",
    day: "numeric",
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" as const }),
  });
}

/** The day heading to show above a message, or null when it follows one from the same day. */
export function daySeparator(iso: string, previousIso: string | undefined, now = new Date()) {
  const label = dayLabel(iso, now);
  return label && (!previousIso || dayLabel(previousIso, now) !== label) ? label : null;
}
