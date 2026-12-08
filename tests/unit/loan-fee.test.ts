import { describe, expect, it } from "vitest";
import { fileChargeOf, netOf } from "@/lib/loan-fee";

describe("loan file charge (AT-29)", () => {
  it("is 5% of the approved amount: 10,000 gives 500 and the member gets 9,500", () => {
    expect(fileChargeOf(1_000_000)).toBe(50_000);
    expect(1_000_000 - fileChargeOf(1_000_000)).toBe(950_000);
    expect(netOf({ approvedPaise: 1_000_000, fileChargePaise: 50_000 })).toBe(950_000);
  });

  it("follows a lowered amount: 8,000 gives 400", () => {
    expect(fileChargeOf(800_000)).toBe(40_000);
  });

  it("rounds half up to the paisa", () => {
    expect(fileChargeOf(10)).toBe(1); // 0.5 -> 1
    expect(fileChargeOf(9)).toBe(0); // 0.45 -> 0
    expect(fileChargeOf(10_010)).toBe(501); // 500.5 -> 501
    expect(fileChargeOf(10_009)).toBe(500); // 500.45 -> 500
  });
});
