/** Money is always integer paise. No floating-point arithmetic touches an amount. */

function assertPaise(paise: number): void {
  if (!Number.isSafeInteger(paise)) {
    throw new Error("Amount must be a whole number of paise");
  }
}

/** Indian digit grouping: the last three digits, then pairs. 1234567 -> 12,34,567 */
function groupIndian(digits: string): string {
  if (digits.length <= 3) return digits;
  const last3 = digits.slice(-3);
  const rest = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  return `${rest},${last3}`;
}

/** 10000000 -> "₹1,00,000"; 50050 -> "₹500.50" */
export function formatRupees(paise: number): string {
  assertPaise(paise);
  const negative = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.trunc(abs / 100);
  const rest = abs % 100;
  const fraction = rest === 0 ? "" : `.${String(rest).padStart(2, "0")}`;
  return `${negative ? "-" : ""}₹${groupIndian(String(rupees))}${fraction}`;
}

/** Whole rupees to paise. */
export function rupeesToPaise(rupees: number): number {
  if (!Number.isSafeInteger(rupees)) {
    throw new Error("Rupees must be a whole number; use parseRupees for decimals");
  }
  return rupees * 100;
}

/**
 * Parse text typed by a person into paise. Accepts "500", "500.5", "₹1,00,000".
 * Returns null for anything else (negative, more than 2 decimals, junk).
 */
export function parseRupees(input: string): number | null {
  const text = input.replace(/[₹,\s]/g, "");
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const rupees = Number(match[1]);
  const paise = Number((match[2] ?? "").padEnd(2, "0") || "0");
  const total = rupees * 100 + paise;
  return Number.isSafeInteger(total) ? total : null;
}
