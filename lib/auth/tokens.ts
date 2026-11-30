import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Session, invite and similar tokens: 32 random bytes, handed to the user once, and only the
 * SHA-256 of them is stored. A stolen database therefore does not yield usable tokens. The
 * tokens are high-entropy, so a fast hash is the right tool (unlike passwords).
 */

export interface NewToken {
  /** Give this to the user (cookie or link). Never store it. */
  token: string;
  /** Store this (hex SHA-256 of the token). */
  hash: string;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function generateToken(): NewToken {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashToken(token) };
}

/** Constant-time string comparison. Both sides are hashed first, so length leaks nothing. */
export function tokensEqual(a: string, b: string): boolean {
  const left = createHash("sha256").update(a).digest();
  const right = createHash("sha256").update(b).digest();
  return timingSafeEqual(left, right);
}

/** Does this presented token match the stored hash? */
export function tokenMatchesHash(token: string, storedHash: string): boolean {
  return tokensEqual(hashToken(token), storedHash);
}
