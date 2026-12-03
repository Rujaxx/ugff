/** Display formatting for dates the database stores as text (YYYY-MM or YYYY-MM-DD). */

/** "2026-12-05" -> "05-12-2026" (DD-MM-YYYY, as everywhere in the app). */
export function dmy(date: string): string {
  return date.slice(0, 10).split("-").reverse().join("-");
}

/** "2026-12" or "2026-12-01" -> "Dec 2026" (in Hindi, the Hindi month name). */
export function monthLabel(value: string, locale: "en" | "hi"): string {
  const [year, month] = value.split("-").map(Number);
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

/** The month before a YYYY-MM-DD date, as "YYYY-MM". */
export function monthBefore(date: string): string {
  const [year, month] = date.split("-").map(Number);
  const d = new Date(Date.UTC(year, month - 2, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/** An instant as "03-12 18:42" in IST (day-month and 24-hour time). */
export function dayTimeIst(at: Date): string {
  const shifted = new Date(at.getTime() + 5.5 * 3_600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(shifted.getUTCDate())}-${p(shifted.getUTCMonth() + 1)} ${p(shifted.getUTCHours())}:${p(shifted.getUTCMinutes())}`;
}
