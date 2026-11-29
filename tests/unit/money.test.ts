import { describe, expect, it } from "vitest";
import { formatRupees, parseRupees, rupeesToPaise } from "@/lib/money";

describe("formatRupees", () => {
  it("uses Indian digit grouping", () => {
    expect(formatRupees(10_000_000)).toBe("₹1,00,000");
    expect(formatRupees(123_456_700)).toBe("₹12,34,567");
    expect(formatRupees(100_000)).toBe("₹1,000");
    expect(formatRupees(50_000)).toBe("₹500");
  });

  it("shows paise only when present", () => {
    expect(formatRupees(50_050)).toBe("₹500.50");
    expect(formatRupees(5)).toBe("₹0.05");
    expect(formatRupees(0)).toBe("₹0");
  });

  it("formats negatives with a leading minus", () => {
    expect(formatRupees(-150_000)).toBe("-₹1,500");
  });

  it("rejects non-integer paise", () => {
    expect(() => formatRupees(10.5)).toThrow();
  });
});

describe("parseRupees", () => {
  it("parses whole and decimal rupees into paise", () => {
    expect(parseRupees("500")).toBe(50_000);
    expect(parseRupees("500.5")).toBe(50_050);
    expect(parseRupees("500.05")).toBe(50_005);
    expect(parseRupees("0.10")).toBe(10);
  });

  it("accepts Indian grouping, the rupee sign and spaces", () => {
    expect(parseRupees("₹1,00,000")).toBe(10_000_000);
    expect(parseRupees(" 1,000 ")).toBe(100_000);
  });

  it("rejects more than two decimals", () => {
    expect(parseRupees("1.234")).toBeNull();
  });

  it("rejects junk, negatives and empty input", () => {
    for (const bad of ["", "abc", "-5", "1e3", "1.2.3", ".", "₹"]) {
      expect(parseRupees(bad)).toBeNull();
    }
  });

  it("has no float error", () => {
    expect(parseRupees("0.29")).toBe(29);
    expect(parseRupees("1.15")).toBe(115);
  });
});

describe("rupeesToPaise", () => {
  it("converts whole rupees", () => {
    expect(rupeesToPaise(500)).toBe(50_000);
  });
  it("rejects non-integers", () => {
    expect(() => rupeesToPaise(1.5)).toThrow();
  });
});
