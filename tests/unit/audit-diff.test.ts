import { describe, expect, it } from "vitest";
import { diffRows, humanize } from "@/lib/audit-diff";

describe("diffRows", () => {
  it("lines up fields and marks what changed", () => {
    const rows = diffRows(
      { dueDay: 5, name: "UGFF" },
      { dueDay: 7, name: "UGFF", extra: { note: "x" } },
    );
    expect(rows).toEqual([
      { label: "Due day", before: "5", after: "7", changed: true },
      { label: "Name", before: "UGFF", after: "UGFF", changed: false },
      { label: "Extra note", before: null, after: "x", changed: true },
    ]);
  });

  it("shows paise as rupees and gaps as a dash", () => {
    const [row] = diffRows(null, { amountPaise: 150000, note: null });
    expect(row).toEqual({ label: "Amount", before: null, after: "₹1,500", changed: true });
    expect(diffRows(null, { note: null })[0]).toMatchObject({ after: "—" });
  });

  it("handles nothing on either side", () => {
    expect(diffRows(null, null)).toEqual([]);
  });

  it("names a field in words", () => {
    expect(humanize("verified_via")).toBe("Verified via");
    expect(humanize("allocations.0.amountPaise")).toBe("Allocations 0 amount");
  });
});
