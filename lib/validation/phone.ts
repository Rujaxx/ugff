import { z } from "zod";

/**
 * Indian mobile numbers, stored as E.164 `+91XXXXXXXXXX` (first digit 6-9), which is what the
 * `members_phone_check` constraint accepts. Input may carry spaces, dashes, brackets, a +91,
 * 91, 0091 or 0 prefix, and Devanagari digits.
 */

const DEVANAGARI_ZERO = 0x0966;

function toAsciiDigits(input: string): string {
  return input.replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - DEVANAGARI_ZERO));
}

/** The normalised `+91XXXXXXXXXX`, or null when the input is not a valid Indian mobile number. */
export function normalizePhone(input: string): string | null {
  const cleaned = toAsciiDigits(input.trim()).replace(/[\s\-()]/g, "");
  const match = /^(?:\+91|0091|91|0)?([6-9]\d{9})$/.exec(cleaned);
  return match ? `+91${match[1]}` : null;
}

export const PHONE_ERROR = "must be a 10-digit Indian mobile number";

/** Zod schema: accepts any supported format, outputs the normalised number. */
export const phoneSchema = z.string({ error: PHONE_ERROR }).transform((value, ctx) => {
  const phone = normalizePhone(value);
  if (phone === null) {
    ctx.addIssue({ code: "custom", message: PHONE_ERROR });
    return z.NEVER;
  }
  return phone;
});
