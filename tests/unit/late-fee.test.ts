import { describe, expect, it } from "vitest";
import { lateFeeOf } from "@/lib/late-fee";
import { allocatePayment } from "@/lib/services/allocation";

const due = { dueDate: "2026-12-05", amountDuePaise: 100000 };

describe("late fee (AT-30)", () => {
  it("is nothing up to and including the 5th", () => {
    expect(lateFeeOf({ ...due, paid: [], today: "2026-12-05" }).feePaise).toBe(0);
    expect(
      lateFeeOf({
        ...due,
        paid: [{ paidOn: "2026-12-05", amountPaise: 100000 }],
        today: "2026-12-30",
      }).feePaise,
    ).toBe(0);
  });

  it("is ₹50 on the 6th and grows ₹50 a day while unpaid", () => {
    expect(lateFeeOf({ ...due, paid: [], today: "2026-12-06" })).toMatchObject({
      days: 1,
      feePaise: 5000,
      clearedOn: null,
    });
    expect(lateFeeOf({ ...due, paid: [], today: "2026-12-12" }).feePaise).toBe(35000);
  });

  it("stops on the day the month is fully paid, even when paid in parts", () => {
    const fee = lateFeeOf({
      ...due,
      paid: [
        { paidOn: "2026-12-09", amountPaise: 40000 },
        { paidOn: "2026-12-07", amountPaise: 30000 },
        { paidOn: "2026-12-10", amountPaise: 30000 },
      ],
      today: "2026-12-30",
    });
    expect(fee).toMatchObject({ days: 5, feePaise: 25000, clearedOn: "2026-12-10" });
  });

  it("keeps counting while only part is paid", () => {
    expect(
      lateFeeOf({
        ...due,
        paid: [{ paidOn: "2026-12-07", amountPaise: 99999 }],
        today: "2026-12-08",
      }).feePaise,
    ).toBe(15000);
  });
});

describe("paying contributions before late fees, fees before months ahead", () => {
  const now = new Date("2026-12-12T04:30:00.000Z");
  const open = [
    { dueId: "dec", period: "2026-12", outstandingPaise: 100000 },
    { dueId: "dec", kind: "late_fee" as const, period: "2026-12", outstandingPaise: 35000 },
    { dueId: "jan", period: "2027-01", outstandingPaise: 100000 },
  ];

  it("settles December, then its fee, then January", () => {
    expect(allocatePayment({ amountPaise: 150000, openDues: open, now })).toEqual([
      { dueId: "dec", amountPaise: 100000 },
      { dueId: "dec", kind: "late_fee", amountPaise: 35000 },
      { dueId: "jan", amountPaise: 15000 },
    ]);
  });

  it("leaves the fee unpaid when only the month is paid", () => {
    expect(allocatePayment({ amountPaise: 100000, openDues: open, now })).toEqual([
      { dueId: "dec", amountPaise: 100000 },
    ]);
  });

  it("lets the recorder pay a fee alone, and refuses more than the fee", () => {
    const fee = { dueId: "dec", kind: "late_fee" as const };
    expect(
      allocatePayment({
        amountPaise: 35000,
        openDues: open,
        explicit: [{ ...fee, amountPaise: 35000 }],
        now,
      }),
    ).toEqual([{ ...fee, amountPaise: 35000 }]);
    expect(() =>
      allocatePayment({
        amountPaise: 36000,
        openDues: open,
        explicit: [{ ...fee, amountPaise: 36000 }],
        now,
      }),
    ).toThrow();
  });
});
