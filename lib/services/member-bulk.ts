import { randomUUID } from "node:crypto";
import type { Db } from "@/lib/db/client";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { runEach, tooMany, type BulkOutcome } from "@/lib/services/bulk";
import { setContributionRule } from "@/lib/services/contribution-rules";
import { createMember } from "@/lib/services/member-admin";
import { createMemberSchema, type CreateMemberInput } from "@/lib/validation/member.schema";

/**
 * The Chairman's bulk actions (OWN-21, OWN-22). Each row goes through the same service as the single
 * action, so it is checked and audited the same way; a batch id ties the rows together.
 */

export interface CreatedLink {
  index: number;
  name: string;
  token: string;
  expiresAt: Date;
}

export interface MemberImportOutcome extends BulkOutcome {
  batchId: string | null;
  /** True when rows were refused and nothing at all was created (`skipInvalid` not chosen). */
  blocked: boolean;
  links: CreatedLink[];
}

interface ImportInput {
  actorId: string;
  items: Record<string, unknown>[];
  effectiveFrom?: string;
  dryRun?: boolean;
  skipInvalid?: boolean;
  now?: Date;
  ip?: string | null;
}

/** Check each row's shape and spot a phone or email used twice within the list itself. */
function precheckRows(input: ImportInput) {
  const seen = { phone: new Set<string>(), email: new Set<string>() };
  return input.items.map((raw): { data?: CreateMemberInput; error?: AppError } => {
    const parsed = createMemberSchema.safeParse({
      ...raw,
      ...(raw.contributionPaise === undefined || input.effectiveFrom === undefined
        ? {}
        : { effectiveFrom: input.effectiveFrom }),
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return {
        error: new AppError("invalid_input", issue?.message ?? "This row is not valid.", {
          field: typeof issue?.path[0] === "string" ? issue.path[0] : undefined,
        }),
      };
    }
    const { phone, email } = parsed.data;
    const mail = email?.toLowerCase();
    if (seen.phone.has(phone)) {
      return {
        error: new AppError("phone_taken", "This phone number is in the list twice.", {
          field: "phone",
        }),
      };
    }
    if (mail && seen.email.has(mail)) {
      return {
        error: new AppError("email_taken", "This email address is in the list twice.", {
          field: "email",
        }),
      };
    }
    seen.phone.add(phone);
    if (mail) seen.email.add(mail);
    return { data: parsed.data };
  });
}

export async function importMembers(db: Db, input: ImportInput): Promise<MemberImportOutcome> {
  tooMany(input.items.length);
  const rows = precheckRows(input);
  const batchId = randomUUID();
  const links: CreatedLink[] = [];

  const run = (dryRun: boolean) =>
    runEach(
      db,
      rows,
      dryRun,
      async (tx, row, index) => {
        const made = await createMember(tx, {
          actorId: input.actorId,
          data: row.data!,
          batchId,
          now: input.now,
          ip: input.ip,
        });
        if (!dryRun) {
          links.push({
            index,
            name: made.member.name,
            token: made.inviteToken,
            expiresAt: made.inviteExpiresAt,
          });
        }
        return made.member.id;
      },
      (row) => row.error ?? null,
    );

  const dryRun = input.dryRun ?? false;
  if (dryRun || !input.skipInvalid) {
    const check = await run(true);
    if (dryRun) return { ...check, batchId: null, blocked: false, links };
    if (check.failed > 0) {
      return { ...check, dryRun: false, succeeded: 0, batchId: null, blocked: true, links };
    }
  }

  const outcome = await run(false);
  if (outcome.succeeded > 0) {
    await db.transaction((tx) =>
      audit.log(tx, {
        actorId: input.actorId,
        action: "member.bulk_create",
        entityType: "members",
        entityId: batchId,
        after: { succeeded: outcome.succeeded, failed: outcome.failed, batchId },
        ip: input.ip,
      }),
    );
  }
  return { ...outcome, batchId: outcome.succeeded > 0 ? batchId : null, blocked: false, links };
}

/** One new amount from one month on, for the chosen members. Dues that exist are not touched. */
export async function setContributionsBulk(
  db: Db,
  input: {
    actorId: string;
    memberIds: string[];
    amountPaise: number;
    effectiveFrom: string;
    dryRun?: boolean;
    now?: Date;
    ip?: string | null;
  },
): Promise<BulkOutcome & { batchId: string | null }> {
  const ids = [...new Set(input.memberIds)];
  tooMany(ids.length);
  const dryRun = input.dryRun ?? false;
  const batchId = randomUUID();
  const outcome = await runEach(db, ids, dryRun, async (tx, memberId) => {
    await setContributionRule(tx, {
      memberId,
      amountPaise: input.amountPaise,
      effectiveFrom: input.effectiveFrom,
      actorId: input.actorId,
      batchId,
      now: input.now,
      ip: input.ip,
    });
    return memberId;
  });
  if (!dryRun && outcome.succeeded > 0) {
    await db.transaction((tx) =>
      audit.log(tx, {
        actorId: input.actorId,
        action: "contribution_rule.bulk_set",
        entityType: "members",
        entityId: batchId,
        after: {
          amountPaise: input.amountPaise,
          effectiveFrom: input.effectiveFrom,
          succeeded: outcome.succeeded,
          failed: outcome.failed,
          batchId,
        },
        ip: input.ip,
      }),
    );
  }
  return { ...outcome, batchId: !dryRun && outcome.succeeded > 0 ? batchId : null };
}
