import { describe, expect, it } from "vitest";
import {
  addMonths,
  dueStatus,
  formatIst,
  istParts,
  isWithinAdvanceLimit,
  monthKey,
  periodStart,
} from "@/lib/dates";

// 2025-03-05 23:59 IST = 2025-03-05 18:29 UTC; 2025-03-06 00:00 IST = 2025-03-05 18:30 UTC.
const lastMomentOfFifth = new Date("2025-03-05T18:29:59Z");
const firstMomentOfSixth = new Date("2025-03-05T18:30:00Z");

describe("istParts", () => {
  it("reads the calendar date in IST, not UTC", () => {
    expect(istParts(firstMomentOfSixth)).toMatchObject({ year: 2025, month: 3, day: 6 });
    expect(istParts(lastMomentOfFifth)).toMatchObject({ year: 2025, month: 3, day: 5 });
  });
});

describe("dueStatus", () => {
  const period = periodStart(2025, 3);

  it("is on time through the 5th IST", () => {
    expect(dueStatus(period, new Date("2025-03-01T00:00:00Z"))).toBe("on_time");
    expect(dueStatus(period, lastMomentOfFifth)).toBe("on_time");
  });

  it("is overdue from the 6th IST", () => {
    expect(dueStatus(period, firstMomentOfSixth)).toBe("overdue");
    expect(dueStatus(period, new Date("2025-03-20T10:00:00Z"))).toBe("overdue");
  });

  it("is overdue for any earlier month", () => {
    expect(dueStatus(period, new Date("2025-04-01T00:00:00Z"))).toBe("overdue");
  });

  it("is not yet due for a future month", () => {
    expect(dueStatus(period, new Date("2025-02-20T00:00:00Z"))).toBe("not_due");
  });

  it("handles the year rollover", () => {
    const dec = periodStart(2024, 12);
    expect(dueStatus(dec, new Date("2024-12-05T10:00:00Z"))).toBe("on_time");
    expect(dueStatus(dec, new Date("2024-12-06T10:00:00Z"))).toBe("overdue");
    expect(dueStatus(dec, new Date("2025-01-02T00:00:00Z"))).toBe("overdue");
  });

  it("honours a custom due day", () => {
    expect(dueStatus(period, new Date("2025-03-10T00:00:00Z"), 10)).toBe("on_time");
    expect(dueStatus(period, new Date("2025-03-11T10:00:00Z"), 10)).toBe("overdue");
  });
});

describe("period helpers", () => {
  it("builds a month key", () => {
    expect(monthKey(periodStart(2025, 3))).toBe("2025-03");
  });

  it("adds months across a year boundary", () => {
    expect(monthKey(addMonths(periodStart(2024, 11), 3))).toBe("2025-02");
    expect(monthKey(addMonths(periodStart(2025, 1), -1))).toBe("2024-12");
  });
});

describe("isWithinAdvanceLimit", () => {
  const now = new Date("2025-03-10T00:00:00Z");

  it("allows the current month and up to 3 months ahead", () => {
    expect(isWithinAdvanceLimit(periodStart(2025, 3), now)).toBe(true);
    expect(isWithinAdvanceLimit(periodStart(2025, 6), now)).toBe(true);
  });

  it("rejects more than 3 months ahead", () => {
    expect(isWithinAdvanceLimit(periodStart(2025, 7), now)).toBe(false);
  });
});

describe("formatIst", () => {
  it("shows IST wall-clock time", () => {
    expect(formatIst(firstMomentOfSixth)).toBe("6 Mar 2025, 12:00 am");
  });
});
