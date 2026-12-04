import { describe, expect, it } from "vitest";
import { addMonthsToDate, equalSplit, scheduleState } from "@/lib/loan-schedule";

describe("repayment schedule", () => {
  it("keeps the day of the month, clamped to the month's end", () => {
    expect(addMonthsToDate("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsToDate("2026-01-31", 2)).toBe("2026-03-31");
    expect(addMonthsToDate("2026-11-05", 3)).toBe("2027-02-05");
  });

  it("splits equally and always adds up exactly", () => {
    const split = equalSplit(1000000, 3, "2027-01-05");
    expect(split.map((i) => i.amountPaise)).toEqual([333300, 333300, 333400]);
    expect(split.map((i) => i.dueDate)).toEqual(["2027-01-05", "2027-02-05", "2027-03-05"]);
    expect(equalSplit(5, 3, "2027-01-05").map((i) => i.amountPaise)).toEqual([1, 1, 3]);
    expect(equalSplit(2, 3, "2027-01-05")).toEqual([]);
    expect(equalSplit(100, 0, "2027-01-05")).toEqual([]);
  });

  it("fills the oldest installment first and marks what is overdue", () => {
    const plan = equalSplit(300000, 3, "2027-01-05");
    expect(scheduleState(plan, 150000, "2027-02-06").map((i) => [i.paidPaise, i.status])).toEqual([
      [100000, "paid"],
      [50000, "overdue"],
      [0, "due"],
    ]);
    expect(scheduleState(plan, 50000, "2027-01-05")[0]!.status).toBe("partial");
  });
});
