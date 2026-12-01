import { eq } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { assertFree, conflictFor } from "@/lib/services/member-admin";
import type { UpdateProfileInput } from "@/lib/validation/profile.schema";

export interface Profile {
  id: string;
  name: string;
  phone: string;
  role: string;
  status: string;
  email: string | null;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  language: string;
}

const columns = {
  id: members.id,
  name: members.name,
  phone: members.phone,
  role: members.role,
  status: members.status,
  email: members.email,
  address: members.address,
  emergencyContactName: members.emergencyContactName,
  emergencyContactPhone: members.emergencyContactPhone,
  language: members.language,
};

export async function getProfile(db: Db | Tx, memberId: string): Promise<Profile> {
  const [row] = await db.select(columns).from(members).where(eq(members.id, memberId));
  if (!row) throw new AppError("not_found", "That member does not exist.");
  return row;
}

const FIELDS = [
  "address",
  "emergencyContactName",
  "emergencyContactPhone",
  "email",
  "language",
] as const;

/**
 * A member edits their own details. Only fields that actually change are written, and the audit
 * row keeps the previous values. Role, status and phone cannot be reached from here.
 */
export async function updateProfile(
  tx: Tx,
  input: { memberId: string; changes: UpdateProfileInput; now?: Date; ip?: string | null },
): Promise<Profile> {
  const current = await getProfile(tx, input.memberId);
  const patch: Partial<typeof members.$inferInsert> = {};
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};

  for (const key of FIELDS) {
    const value = input.changes[key];
    if (value === undefined || value === current[key]) continue;
    before[key] = current[key];
    after[key] = value;
    (patch as Record<string, unknown>)[key] = value;
  }
  if (Object.keys(after).length === 0) return current;

  if (typeof patch.email === "string") {
    await assertFree(tx, { email: patch.email, exceptId: current.id });
  }
  try {
    await tx
      .update(members)
      .set({ ...patch, updatedAt: input.now ?? new Date() })
      .where(eq(members.id, current.id));
  } catch (error) {
    throw conflictFor(error) ?? error;
  }
  await audit.log(tx, {
    actorId: current.id,
    action: "member.profile_update",
    entityType: "members",
    entityId: current.id,
    before,
    after,
    ip: input.ip,
  });
  return { ...current, ...(patch as Partial<Profile>) };
}
