/**
 * Times are stored in UTC and shown in IST (UTC+5:30, no daylight saving).
 * A contribution period is a calendar month; due status is computed, never stored.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const DEFAULT_DUE_DAY = 5;
export const MAX_ADVANCE_MONTHS = 3;

export type Period = { year: number; month: number };
export type DueStatus = "not_due" | "on_time" | "overdue";

export type IstParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

/** Calendar fields of an instant as seen in IST. */
export function istParts(date: Date): IstParts {
  const shifted = new Date(date.getTime() + IST_OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
  };
}

export function periodStart(year: number, month: number): Period {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error("Invalid period");
  }
  return { year, month };
}

export function monthKey(period: Period): string {
  return `${period.year}-${String(period.month).padStart(2, "0")}`;
}

export function addMonths(period: Period, delta: number): Period {
  const index = period.year * 12 + (period.month - 1) + delta;
  return { year: Math.floor(index / 12), month: (((index % 12) + 12) % 12) + 1 };
}

/** The period that contains `now` in IST. */
export function currentPeriod(now: Date): Period {
  const { year, month } = istParts(now);
  return { year, month };
}

function compare(a: Period, b: Period): number {
  return a.year * 12 + a.month - (b.year * 12 + b.month);
}

/** On time through `dueDay` (IST) of the period's month; overdue from the next day on. */
export function dueStatus(period: Period, now: Date, dueDay = DEFAULT_DUE_DAY): DueStatus {
  const current = currentPeriod(now);
  const order = compare(current, period);
  if (order < 0) return "not_due";
  if (order > 0) return "overdue";
  return istParts(now).day <= dueDay ? "on_time" : "overdue";
}

/** A member may pay at most `MAX_ADVANCE_MONTHS` months ahead of the current month. */
export function isWithinAdvanceLimit(period: Period, now: Date): boolean {
  return compare(period, addMonths(currentPeriod(now), MAX_ADVANCE_MONTHS)) <= 0;
}

/** "6 Mar 2025, 12:00 am" in IST. */
export function formatIst(date: Date): string {
  const p = istParts(date);
  const hour12 = p.hour % 12 === 0 ? 12 : p.hour % 12;
  const suffix = p.hour < 12 ? "am" : "pm";
  const minute = String(p.minute).padStart(2, "0");
  return `${p.day} ${MONTHS[p.month - 1]} ${p.year}, ${hour12}:${minute} ${suffix}`;
}

/** Whole calendar days from one YYYY-MM-DD date to another (negative if `to` is earlier). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}
