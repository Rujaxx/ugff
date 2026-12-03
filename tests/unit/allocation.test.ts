import { describe, expect, it } from "vitest";
import { AppError } from "@/lib/http/errors";
import { allocatePayment, type OpenDue } from "@/lib/services/allocation";

// "Today" is 15 Oct 2026 IST, so the current month is 2026-10 and the advance limit is 2027-01.
const NOW = new Date("2026-10-15T06:00:00Z");

const due = (id: string, period: string, outstandingPaise: number): OpenDue => ({
  dueId: id,
  period,
  outstandingPaise,
});

const dues = [
  due("d-oct", "2026-10", 100000),
  due("d-aug", "2026-08", 100000),
  due("d-sep", "2026-09", 100000),
  due("d-nov", "2026-11", 100000),
];

const total = (a: { amountPaise: number }[]) => a.reduce((s, x) => s + x.amountPaise, 0);

function failure(fn: () => unknown): AppError {
  try {
    fn();
  } catch (e) {
    return e as AppError;
  }
  throw new Error("expected an error");
}

describe("allocatePayment: default, oldest first", () => {
  it("fills the oldest due first, whatever order the dues arrive in", () => {
    const a = allocatePayment({ amountPaise: 100000, openDues: dues, now: NOW });
    expect(a).toEqual([{ dueId: "d-aug", amountPaise: 100000 }]);
  });

  it("carries the rest to the next oldest and part-pays the last one", () => {
    const a = allocatePayment({ amountPaise: 250000, openDues: dues, now: NOW });
    expect(a).toEqual([
      { dueId: "d-aug", amountPaise: 100000 },
      { dueId: "d-sep", amountPaise: 100000 },
      { dueId: "d-oct", amountPaise: 50000 },
    ]);
    expect(total(a)).toBe(250000);
  });

  it("respects what is already paid (outstanding, not the full amount)", () => {
    const a = allocatePayment({
      amountPaise: 60000,
      openDues: [due("a", "2026-09", 30000), due("b", "2026-10", 100000)],
      now: NOW,
    });
    expect(a).toEqual([
      { dueId: "a", amountPaise: 30000 },
      { dueId: "b", amountPaise: 30000 },
    ]);
  });

  it("skips dues with nothing outstanding", () => {
    const a = allocatePayment({
      amountPaise: 10000,
      openDues: [due("a", "2026-09", 0), due("b", "2026-10", 100000)],
      now: NOW,
    });
    expect(a).toEqual([{ dueId: "b", amountPaise: 10000 }]);
  });

  it("always adds up to the payment", () => {
    for (const amount of [1, 99999, 100000, 100001, 399999, 400000]) {
      const a = allocatePayment({ amountPaise: amount, openDues: dues, now: NOW });
      expect(total(a)).toBe(amount);
      expect(a.every((x) => x.amountPaise > 0)).toBe(true);
    }
  });
});

describe("allocatePayment: advance limit", () => {
  const far = [
    due("cur", "2026-10", 100000),
    due("p1", "2026-11", 100000),
    due("p3", "2027-01", 100000),
    due("p4", "2027-02", 100000),
  ];

  it("allows the current month plus three months ahead", () => {
    const a = allocatePayment({ amountPaise: 300000, openDues: far, now: NOW });
    expect(a.map((x) => x.dueId)).toEqual(["cur", "p1", "p3"]);
  });

  it("refuses money that would only fit a month beyond the limit (422)", () => {
    const e = failure(() => allocatePayment({ amountPaise: 400000, openDues: far, now: NOW }));
    expect(e.code).toBe("limit_exceeded");
    expect(e.status).toBe(422);
  });

  it("refuses an explicit allocation to a month beyond the limit (422)", () => {
    const e = failure(() =>
      allocatePayment({
        amountPaise: 100000,
        openDues: far,
        explicit: [{ dueId: "p4", amountPaise: 100000 }],
        now: NOW,
      }),
    );
    expect(e.code).toBe("limit_exceeded");
    expect(e.status).toBe(422);
  });
});

describe("allocatePayment: explicit allocations", () => {
  it("honours the chosen dues instead of oldest first", () => {
    const a = allocatePayment({
      amountPaise: 150000,
      openDues: dues,
      explicit: [
        { dueId: "d-oct", amountPaise: 100000 },
        { dueId: "d-nov", amountPaise: 50000 },
      ],
      now: NOW,
    });
    expect(a).toEqual([
      { dueId: "d-oct", amountPaise: 100000 },
      { dueId: "d-nov", amountPaise: 50000 },
    ]);
  });

  it("refuses a total that is not the payment amount", () => {
    for (const amountPaise of [90000, 110000]) {
      const e = failure(() =>
        allocatePayment({
          amountPaise,
          openDues: dues,
          explicit: [{ dueId: "d-oct", amountPaise: 100000 }],
          now: NOW,
        }),
      );
      expect(e.code).toBe("invalid_input");
    }
  });

  it("refuses over-allocating a due beyond what is outstanding (422)", () => {
    const e = failure(() =>
      allocatePayment({
        amountPaise: 120000,
        openDues: dues,
        explicit: [{ dueId: "d-oct", amountPaise: 120000 }],
        now: NOW,
      }),
    );
    expect(e.code).toBe("limit_exceeded");
  });

  it("refuses an unknown due, a repeated due, and a zero or negative amount", () => {
    const base = { amountPaise: 100000, openDues: dues, now: NOW };
    expect(
      failure(() =>
        allocatePayment({ ...base, explicit: [{ dueId: "nope", amountPaise: 100000 }] }),
      ).code,
    ).toBe("invalid_input");
    expect(
      failure(() =>
        allocatePayment({
          ...base,
          explicit: [
            { dueId: "d-oct", amountPaise: 50000 },
            { dueId: "d-oct", amountPaise: 50000 },
          ],
        }),
      ).code,
    ).toBe("invalid_input");
    expect(
      failure(() =>
        allocatePayment({
          ...base,
          explicit: [
            { dueId: "d-oct", amountPaise: 100000 },
            { dueId: "d-sep", amountPaise: 0 },
          ],
        }),
      ).code,
    ).toBe("invalid_input");
    expect(
      failure(() =>
        allocatePayment({
          ...base,
          explicit: [
            { dueId: "d-oct", amountPaise: 200000 },
            { dueId: "d-sep", amountPaise: -100000 },
          ],
        }),
      ).code,
    ).toBe("invalid_input");
  });

  it("treats an empty explicit list as the default", () => {
    const a = allocatePayment({ amountPaise: 100000, openDues: dues, explicit: [], now: NOW });
    expect(a).toEqual([{ dueId: "d-aug", amountPaise: 100000 }]);
  });
});

describe("allocatePayment: bad input", () => {
  it("refuses a payment that is not a positive whole number of paise", () => {
    for (const amountPaise of [0, -5, 10.5, Number.NaN]) {
      expect(failure(() => allocatePayment({ amountPaise, openDues: dues, now: NOW })).code).toBe(
        "invalid_input",
      );
    }
  });

  it("refuses when there is nothing to pay", () => {
    const e = failure(() => allocatePayment({ amountPaise: 1000, openDues: [], now: NOW }));
    expect(e.code).toBe("limit_exceeded");
  });
});
