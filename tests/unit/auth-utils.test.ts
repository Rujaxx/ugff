import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword, verifyAgainstNothing } from "@/lib/auth/password";
import { generateToken, hashToken, tokenMatchesHash, tokensEqual } from "@/lib/auth/tokens";
import { normalizePhone, phoneSchema } from "@/lib/validation/phone";

describe("passwords (argon2id)", () => {
  it("hashes to an argon2id string, never the password itself", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(hash.startsWith("$argon2id$")).toBe(true);
    expect(hash).not.toContain("correct horse");
  });

  it("verifies the right password and rejects a wrong one", async () => {
    const hash = await hashPassword("correct horse battery");
    expect(await verifyPassword(hash, "correct horse battery")).toBe(true);
    expect(await verifyPassword(hash, "correct horse batterY")).toBe(false);
    expect(await verifyPassword(hash, "")).toBe(false);
  });

  it("salts: the same password hashes differently each time", async () => {
    const [a, b] = await Promise.all([
      hashPassword("same-password-1"),
      hashPassword("same-password-1"),
    ]);
    expect(a).not.toBe(b);
  });

  it("handles unicode passwords", async () => {
    const hash = await hashPassword("पासवर्ड-१२३४५६");
    expect(await verifyPassword(hash, "पासवर्ड-१२३४५६")).toBe(true);
  });

  it("returns false (never throws) for a missing or malformed stored hash", async () => {
    expect(await verifyPassword(null, "whatever-123")).toBe(false);
    expect(await verifyPassword(undefined, "whatever-123")).toBe(false);
    expect(await verifyPassword("", "whatever-123")).toBe(false);
    expect(await verifyPassword("not-a-hash", "whatever-123")).toBe(false);
  });

  it("offers a dummy check that always fails, to even out timing for unknown users", async () => {
    expect(await verifyAgainstNothing("whatever-123")).toBe(false);
  });
});

describe("tokens", () => {
  it("generates 32 random bytes as base64url, different every time", () => {
    const a = generateToken();
    const b = generateToken();
    expect(a.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Buffer.from(a.token, "base64url")).toHaveLength(32);
    expect(a.token).not.toBe(b.token);
  });

  it("returns the SHA-256 hex of the token as the value to store", () => {
    const { token, hash } = generateToken();
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(createHash("sha256").update(token).digest("hex"));
    expect(hash).toBe(hashToken(token));
    expect(hash).not.toContain(token);
  });

  it("matches a presented token against the stored hash", () => {
    const { token, hash } = generateToken();
    expect(tokenMatchesHash(token, hash)).toBe(true);
    expect(tokenMatchesHash(`${token}x`, hash)).toBe(false);
    expect(tokenMatchesHash(generateToken().token, hash)).toBe(false);
    expect(tokenMatchesHash("", hash)).toBe(false);
  });

  it("never throws on malformed input", () => {
    const { hash } = generateToken();
    expect(tokenMatchesHash("short", "also short")).toBe(false);
    expect(tokenMatchesHash("x", "")).toBe(false);
    expect(tokenMatchesHash(hash, hash)).toBe(false);
  });

  it("compares strings in constant time, including different lengths", () => {
    expect(tokensEqual("abc", "abc")).toBe(true);
    expect(tokensEqual("abc", "abd")).toBe(false);
    expect(tokensEqual("abc", "abcd")).toBe(false);
    expect(tokensEqual("", "")).toBe(true);
    expect(tokensEqual("", "a")).toBe(false);
  });
});

describe("phone normalisation", () => {
  it.each([
    ["9876543210", "+919876543210"],
    ["+919876543210", "+919876543210"],
    ["919876543210", "+919876543210"],
    ["09876543210", "+919876543210"],
    ["0091 98765 43210", "+919876543210"],
    ["+91 98765-43210", "+919876543210"],
    ["  (+91) 98765 43210 ", "+919876543210"],
    ["6000000000", "+916000000000"],
    ["७०००००००००", "+917000000000"],
    ["+९१ ९८७६५ ४३२१०", "+919876543210"],
  ])("accepts %j as %s", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "12345",
    "98765432",
    "98765432101",
    "5876543210",
    "0876543210",
    "+449876543210",
    "+91987654321",
    "+9198765432101",
    "98765abcde",
    "9876543210x",
    "+91+9876543210",
    "98765 43210 9",
    "٩٨٧٦٥٤٣٢١٠",
  ])("rejects %j", (input) => {
    expect(normalizePhone(input)).toBeNull();
  });

  it("only produces numbers the database accepts (+91, first digit 6-9, 10 digits)", () => {
    for (const input of ["9876543210", "6123456789", "7000000000", "8999999999"]) {
      expect(normalizePhone(input)).toMatch(/^\+91[6-9][0-9]{9}$/);
    }
  });

  it("is idempotent", () => {
    const once = normalizePhone("98765 43210")!;
    expect(normalizePhone(once)).toBe(once);
  });

  it("has a zod schema that normalises and gives a clear error", () => {
    expect(phoneSchema.parse(" 98765 43210 ")).toBe("+919876543210");
    const result = phoneSchema.safeParse("12345");
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0].message).toMatch(/10-digit Indian mobile/i);
    expect(phoneSchema.safeParse(12345).success).toBe(false);
  });
});
