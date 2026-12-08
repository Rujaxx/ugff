import { and, desc, eq, gte, isNull, or } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { announcements, members } from "@/lib/db/schema";
import { AppError } from "@/lib/http/errors";
import { audit } from "@/lib/services/audit";
import { istDate, type Viewer } from "@/lib/services/dues";
import { notify } from "@/lib/services/notifications";
import { others } from "@/lib/services/posted-money";
import type { AnnouncementInput } from "@/lib/validation/announcement.schema";

type Executor = Db | Tx;

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  pinned: boolean;
  endsOn: string | null;
  /** Showing now: not ended early and not past its end date. */
  active: boolean;
  postedBy: { id: string; name: string };
  createdAt: Date;
  /** The viewer may end it now. */
  canEnd: boolean;
}

const canPost = (viewer: Viewer) => viewer.role === "chairman" || viewer.role === "vice_chairman";

/**
 * Announcements, pinned first then newest. Members see what is showing; the Chairman and Vice Chairman
 * also see ended ones when `includeEnded` is set.
 */
export async function listAnnouncements(
  db: Executor,
  input: { viewer: Viewer; includeEnded?: boolean; limit?: number; now?: Date },
): Promise<AnnouncementItem[]> {
  const today = istDate(input.now ?? new Date());
  const showing = and(
    isNull(announcements.endedAt),
    or(isNull(announcements.endsOn), gte(announcements.endsOn, today)),
  );
  const rows = await db
    .select({ a: announcements, name: members.name })
    .from(announcements)
    .innerJoin(members, eq(members.id, announcements.createdBy))
    .where(input.includeEnded && canPost(input.viewer) ? undefined : showing)
    .orderBy(desc(announcements.pinned), desc(announcements.createdAt), desc(announcements.id))
    .limit(input.limit ?? 100);
  return rows.map(({ a, name }) => {
    const active = !a.endedAt && (!a.endsOn || a.endsOn >= today);
    return {
      id: a.id,
      title: a.title,
      body: a.body,
      pinned: a.pinned,
      endsOn: a.endsOn,
      active,
      postedBy: { id: a.createdBy, name },
      createdAt: a.createdAt,
      canEnd: active && (a.createdBy === input.viewer.id || input.viewer.role === "chairman"),
    };
  });
}

/** Post an announcement and tell every other active member. */
export async function postAnnouncement(
  tx: Tx,
  input: { actor: Viewer; data: AnnouncementInput; now?: Date; ip?: string | null },
): Promise<{ id: string }> {
  const { actor, data } = input;
  if (!canPost(actor)) {
    throw new AppError("forbidden", "Only the Chairman or Vice Chairman can post an announcement.");
  }
  const today = istDate(input.now ?? new Date());
  if (data.endsOn && data.endsOn < today) {
    throw new AppError("invalid_input", "The end date cannot be in the past.", { field: "endsOn" });
  }
  const [row] = await tx
    .insert(announcements)
    .values({
      title: data.title,
      body: data.body,
      pinned: data.pinned,
      endsOn: data.endsOn ?? null,
      createdBy: actor.id,
    })
    .returning({ id: announcements.id });
  await audit.log(tx, {
    actorId: actor.id,
    action: "announcement.post",
    entityType: "announcements",
    entityId: row!.id,
    after: { title: data.title, pinned: data.pinned, endsOn: data.endsOn ?? null },
    ip: input.ip,
  });
  const everyone = await tx
    .select({ id: members.id })
    .from(members)
    .where(eq(members.status, "active"));
  await notify(
    tx,
    others(
      everyone.map((m) => m.id),
      actor.id,
    ).map((memberId) => ({
      memberId,
      type: "announcement_posted",
      params: { title: data.title },
      link: "/announcements",
    })),
  );
  return { id: row!.id };
}

/** End one early: the person who posted it, or the Chairman. */
export async function endAnnouncement(
  tx: Tx,
  input: { actor: Viewer; id: string; now?: Date; ip?: string | null },
): Promise<void> {
  const { actor } = input;
  const now = input.now ?? new Date();
  const [row] = await tx
    .select()
    .from(announcements)
    .where(eq(announcements.id, input.id))
    .for("update");
  if (!row) throw new AppError("not_found", "That announcement does not exist.");
  if (!canPost(actor) || (row.createdBy !== actor.id && actor.role !== "chairman")) {
    throw new AppError("forbidden", "Only the person who posted it, or the Chairman, can end it.");
  }
  if (row.endedAt) throw new AppError("wrong_state", "This announcement has already ended.");
  await tx
    .update(announcements)
    .set({ endedAt: now, endedBy: actor.id })
    .where(eq(announcements.id, row.id));
  await audit.log(tx, {
    actorId: actor.id,
    action: "announcement.end",
    entityType: "announcements",
    entityId: row.id,
    before: { endedAt: null },
    after: { endedAt: now.toISOString() },
    ip: input.ip,
  });
}
