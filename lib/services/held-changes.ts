import { and, desc, eq, inArray, or } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { members, pendingChanges } from "@/lib/db/schema";
import { requestInfo } from "@/lib/held/context";
import { HELD_ROUTES } from "@/lib/held-routes.generated";
import { sessionOfMember, type Session } from "@/lib/auth/session";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { holdersOf } from "@/lib/services/loans";
import { notify } from "@/lib/services/notifications";

/**
 * Release 3: a Vice Chairman's change waits for the Chairman. The request is stored as it was
 * sent; the Chairman's approval runs it again as the Vice Chairman, through the same route and
 * the same checks, so nothing can be done this way that the route would not allow.
 */

export type ChangeStatus = "pending" | "applying" | "approved" | "rejected" | "failed";

export interface ChangeItem {
  id: string;
  route: string;
  params: Record<string, string>;
  body: unknown;
  status: ChangeStatus;
  requestedBy: { id: string; name: string };
  decidedBy: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  result: { code?: string; message?: string } | null;
  createdAt: Date;
}

export const CHANGES_LINK = "/changes";

/** Keep the change and tell the Chairman. */
export async function holdChange(
  tx: Tx,
  input: {
    actor: Session;
    route: string;
    params: Record<string, string>;
    body: unknown;
    ip?: string | null;
  },
): Promise<{ id: string }> {
  const [row] = await tx
    .insert(pendingChanges)
    .values({
      requestedBy: input.actor.memberId,
      route: input.route,
      params: input.params,
      body: input.body ?? null,
    })
    .returning({ id: pendingChanges.id });
  await audit.log(tx, {
    actorId: input.actor.memberId,
    action: "change.hold",
    entityType: "pending_changes",
    entityId: row!.id,
    after: { route: input.route, params: input.params, status: "pending" },
    ip: input.ip,
  });
  const chairmen = await holdersOf(tx, "chairman");
  await notify(
    tx,
    chairmen
      .filter((id) => id !== input.actor.memberId)
      .map((memberId) => ({
        memberId,
        type: "change_pending",
        params: { name: input.actor.name },
        link: CHANGES_LINK,
      })),
  );
  return { id: row!.id };
}

const toItem = (row: typeof pendingChanges.$inferSelect, name: string): ChangeItem => ({
  id: row.id,
  route: row.route,
  params: (row.params ?? {}) as Record<string, string>,
  body: row.body,
  status: row.status as ChangeStatus,
  requestedBy: { id: row.requestedBy, name },
  decidedBy: row.decidedBy,
  decidedAt: row.decidedAt,
  decisionNote: row.decisionNote,
  result: (row.result ?? null) as ChangeItem["result"],
  createdAt: row.createdAt,
});

/** The Chairman reads every change; a Vice Chairman reads their own. */
export async function listChanges(
  db: Db | Tx,
  input: { viewer: { id: string; role: string }; status?: ChangeStatus[] },
): Promise<ChangeItem[]> {
  if (input.viewer.role !== "chairman" && input.viewer.role !== "vice_chairman") {
    throw new AppError("forbidden", "Only the Chairman and Vice Chairman can read these.");
  }
  const rows = await db
    .select({ c: pendingChanges, name: members.name })
    .from(pendingChanges)
    .innerJoin(members, eq(members.id, pendingChanges.requestedBy))
    .where(
      and(
        input.viewer.role === "chairman"
          ? undefined
          : eq(pendingChanges.requestedBy, input.viewer.id),
        input.status ? inArray(pendingChanges.status, input.status) : undefined,
      ),
    )
    .orderBy(desc(pendingChanges.createdAt), desc(pendingChanges.id))
    .limit(200);
  return rows.map(({ c, name }) => toItem(c, name));
}

/** How many wait for the Chairman, for the badge. */
export async function waitingCount(db: Db | Tx): Promise<number> {
  const rows = await db
    .select({ id: pendingChanges.id })
    .from(pendingChanges)
    .where(or(eq(pendingChanges.status, "pending"), eq(pendingChanges.status, "applying")));
  return rows.length;
}

function pathOf(route: string, params: Record<string, string>): { method: string; path: string } {
  const space = route.indexOf(" ");
  const method = route.slice(0, space);
  const path = route
    .slice(space + 1)
    .replace(/\[(\w+)\]/g, (_, key: string) => encodeURIComponent(params[key] ?? ""));
  return { method, path: `/api${path}` };
}

/** Run a held change again as the Vice Chairman who asked; returns the route's answer. */
async function run(
  session: Session,
  change: typeof pendingChanges.$inferSelect,
): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  const load = HELD_ROUTES[change.route];
  const { method, path } = pathOf(change.route, (change.params ?? {}) as Record<string, string>);
  const handler = load
    ? ((await load())[method] as
        | ((req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>)
        | undefined)
    : undefined;
  if (!handler)
    return { ok: false, code: "not_found", message: "That change cannot be run any more." };
  const req = new Request(`http://held.local${path}`, {
    method,
    headers: { "content-type": "application/json", origin: "http://held.local" },
    body: change.body === null ? undefined : JSON.stringify(change.body),
  });
  const response = await requestInfo.run({ method, applying: { session } }, () =>
    handler(req, { params: Promise.resolve((change.params ?? {}) as Record<string, string>) }),
  );
  if (response.ok) return { ok: true };
  const json = (await response.json().catch(() => null)) as {
    error?: { code?: string; message?: string };
  } | null;
  return {
    ok: false,
    code: json?.error?.code ?? "failed",
    message: json?.error?.message ?? "It could not be applied.",
  };
}

const requireChairman = (actor: { role: string }) => {
  if (actor.role !== "chairman")
    throw new AppError("forbidden", "Only the Chairman can decide this.");
};

/** Claim a waiting change in its own transaction, so two taps cannot run it twice. */
async function claim(
  db: Db,
  input: { id: string; actorId: string; now: Date; to: "applying" | "rejected"; note?: string },
) {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(pendingChanges)
      .where(eq(pendingChanges.id, input.id))
      .for("update");
    if (!row) throw new AppError("not_found", "That change does not exist.");
    if (row.status !== "pending") {
      throw new AppError("wrong_state", "This change is no longer waiting.");
    }
    await tx
      .update(pendingChanges)
      .set({
        status: input.to,
        decidedBy: input.actorId,
        decidedAt: input.now,
        decisionNote: input.note ?? null,
      })
      .where(eq(pendingChanges.id, row.id));
    return row;
  });
}

/** The Chairman approves: the change is run as the Vice Chairman and its outcome recorded. */
export async function approveChange(
  db: Db,
  input: { actor: { id: string; role: string }; id: string; now?: Date; ip?: string | null },
): Promise<{ status: ChangeStatus; message?: string }> {
  requireChairman(input.actor);
  const now = input.now ?? new Date();
  const row = await claim(db, { id: input.id, actorId: input.actor.id, now, to: "applying" });
  const session = await sessionOfMember(db, row.requestedBy);
  const outcome = session
    ? await run(session, row)
    : ({ ok: false, code: "inactive", message: "The member is no longer active." } as const);
  const status: ChangeStatus = outcome.ok ? "approved" : "failed";
  await db.transaction(async (tx) => {
    await tx
      .update(pendingChanges)
      .set({ status, result: outcome.ok ? null : { code: outcome.code, message: outcome.message } })
      .where(eq(pendingChanges.id, row.id));
    await audit.log(tx, {
      actorId: input.actor.id,
      action: outcome.ok ? "change.approve" : "change.fail",
      entityType: "pending_changes",
      entityId: row.id,
      before: { status: "pending" },
      after: { status, route: row.route, requestedBy: row.requestedBy },
      ip: input.ip,
    });
    await notify(tx, {
      memberId: row.requestedBy,
      type: outcome.ok ? "change_approved" : "change_failed",
      params: { name: "" },
      link: CHANGES_LINK,
    });
  });
  return { status, message: outcome.ok ? undefined : outcome.message };
}

/** The Chairman turns it down; nothing is run. */
export async function rejectChange(
  db: Db,
  input: {
    actor: { id: string; role: string };
    id: string;
    note?: string;
    now?: Date;
    ip?: string | null;
  },
): Promise<void> {
  requireChairman(input.actor);
  const now = input.now ?? new Date();
  const row = await claim(db, {
    id: input.id,
    actorId: input.actor.id,
    now,
    to: "rejected",
    note: input.note,
  });
  await db.transaction(async (tx) => {
    await audit.log(tx, {
      actorId: input.actor.id,
      action: "change.reject",
      entityType: "pending_changes",
      entityId: row.id,
      before: { status: "pending" },
      after: { status: "rejected", note: input.note ?? null, route: row.route },
      ip: input.ip,
    });
    await notify(tx, {
      memberId: row.requestedBy,
      type: "change_rejected",
      params: { name: "" },
      link: CHANGES_LINK,
    });
  });
}
