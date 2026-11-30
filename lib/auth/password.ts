import { randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";

/**
 * Password hashing: argon2id through @node-rs/argon2 (prebuilt binaries, nothing to compile).
 * Parameters are the OWASP minimum for argon2id: 19 MiB of memory, 2 passes, 1 lane.
 * If this package ever fails to build or load on Vercel, swap the two functions below for
 * bcryptjs (cost 12); nothing else in the app touches the hash format.
 */
/** Shortest password accepted anywhere (AUTH-03). */
export const MIN_PASSWORD_LENGTH = 10;

const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export async function hashPassword(plain: string): Promise<string> {
  return hash(plain, OPTIONS);
}

/** True only for a correct password. A missing or malformed stored hash is simply false. */
export async function verifyPassword(
  storedHash: string | null | undefined,
  plain: string,
): Promise<boolean> {
  if (!storedHash) return false;
  try {
    return await verify(storedHash, plain);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;

/**
 * Do the same work as a real check and always fail. Login calls this when the phone number is
 * unknown, so an unknown number and a wrong password take about the same time.
 */
export async function verifyAgainstNothing(plain: string): Promise<boolean> {
  dummyHash ??= hashPassword(randomBytes(16).toString("hex"));
  await verifyPassword(await dummyHash, plain);
  return false;
}
