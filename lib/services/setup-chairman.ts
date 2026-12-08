import { and, eq } from "drizzle-orm";
import { hashPassword, MIN_PASSWORD_LENGTH } from "@/lib/auth/password";
import { deleteAllSessions } from "@/lib/auth/session";
import type { Tx } from "@/lib/db/client";
import { seedContributionRules } from "@/lib/db/seed";
import { istParts } from "@/lib/dates";
import { members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { normalizePhone, PHONE_ERROR } from "@/lib/validation/phone";

export interface SetupChairmanInput {
  /** Any supported Indian mobile format; stored as +91XXXXXXXXXX. */
  phone: string;
  password: string;
  /** Allow changing the existing Chairman's password (AUTH-06). */
  resetPassword?: boolean;
  ip?: string | null;
  now?: Date;
}

export interface SetupChairmanResult {
  action: "created" | "reset";
  memberId: string;
}

/** Postgres unique-violation (23505) on a named constraint or index, however the driver wraps it. */
export function violatedConstraint(error: unknown): string | null {
  const cause = (error as { cause?: { code?: string; constraint?: string } } | null)?.cause;
  const source = cause ?? (error as { code?: string; constraint?: string } | null);
  return source?.code === "23505" ? (source.constraint ?? "") : null;
}

/**
 * Create the one Chairman, or (with `resetPassword`) reset the existing Chairman's password.
 * Runs in the caller's transaction, so the member, seed rules and audit row go in together.
 * Throws AppError: invalid_input, wrong_state (a Chairman exists), forbidden (reset for the
 * wrong phone), phone_taken.
 */
export async function setupChairman(
  tx: Tx,
  input: SetupChairmanInput,
): Promise<SetupChairmanResult> {
  const phone = normalizePhone(input.phone);
  if (!phone)
    throw new AppError("invalid_input", `CHAIRMAN_PHONE ${PHONE_ERROR}.`, { field: "phone" });
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new AppError(
      "invalid_input",
      `CHAIRMAN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters.`,
      { field: "password" },
    );
  }
  const now = input.now ?? new Date();
  const passwordHash = await hashPassword(input.password);

  const [chairman] = await tx
    .select()
    .from(members)
    .where(and(eq(members.role, "chairman"), eq(members.status, "active")))
    .for("update");

  if (chairman) {
    if (!input.resetPassword) {
      throw new AppError(
        "wrong_state",
        "A Chairman already exists. Run again with --reset-password to change their password.",
      );
    }
    if (chairman.phone !== phone) {
      throw new AppError(
        "forbidden",
        "CHAIRMAN_PHONE does not match the current Chairman's phone.",
      );
    }
    await tx
      .update(members)
      .set({ passwordHash, failedLogins: 0, lockedUntil: null, updatedAt: now })
      .where(eq(members.id, chairman.id));
    await deleteAllSessions(tx, chairman.id);
    await audit.log(tx, {
      actorId: null,
      action: "chairman.reset_password",
      entityType: "members",
      entityId: chairman.id,
      after: { phone },
      ip: input.ip,
    });
    return { action: "reset", memberId: chairman.id };
  }

  const [taken] = await tx.select({ id: members.id }).from(members).where(eq(members.phone, phone));
  if (taken) {
    throw new AppError("phone_taken", "That phone number already belongs to another member.");
  }

  const { year, month, day } = istParts(now);
  let memberId: string;
  try {
    [{ id: memberId }] = await tx
      .insert(members)
      .values({
        name: "Chairman",
        phone,
        passwordHash,
        role: "chairman",
        status: "active",
        joinedOn: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      })
      .returning({ id: members.id });
  } catch (error) {
    // A simultaneous run got there first.
    const constraint = violatedConstraint(error);
    if (constraint === "members_one_active_chairman") {
      throw new AppError("wrong_state", "A Chairman already exists.");
    }
    if (constraint === "members_phone_key") {
      throw new AppError("phone_taken", "That phone number already belongs to another member.");
    }
    throw error;
  }

  await seedContributionRules(tx);
  await audit.log(tx, {
    actorId: null,
    action: "chairman.create",
    entityType: "members",
    entityId: memberId,
    after: { phone, role: "chairman" },
    ip: input.ip,
  });
  return { action: "created", memberId };
}
