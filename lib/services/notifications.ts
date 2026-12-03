import { and, count, desc, eq, inArray, isNull, lt } from "drizzle-orm";
import type { Db, Tx } from "@/lib/db/client";
import { notifications } from "@/lib/db/schema";

/** How many notifications a member has not opened yet (the bell badge). */
export async function unreadCount(db: Db, memberId: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(notifications)
    .where(and(eq(notifications.memberId, memberId), isNull(notifications.readAt)));
  return row?.n ?? 0;
}

export interface NotifyInput {
  memberId: string;
  /** e.g. "payment_recorded". The text is rendered from this and `params` in the reader's language. */
  type: string;
  params?: Record<string, string | number | null>;
  link?: string;
  /** A second notification with the same key is skipped (reminders). */
  dedupeKey?: string;
}

/** Add an in-app notification. Pass the transaction of the change it announces. */
export async function notify(tx: Db | Tx, input: NotifyInput | NotifyInput[]): Promise<void> {
  const list = Array.isArray(input) ? input : [input];
  if (list.length === 0) return;
  await tx
    .insert(notifications)
    .values(
      list.map((n) => ({
        memberId: n.memberId,
        type: n.type,
        params: n.params ?? {},
        link: n.link ?? null,
        dedupeKey: n.dedupeKey ?? null,
      })),
    )
    .onConflictDoNothing();
}

export interface NotificationItem {
  id: string;
  type: string;
  params: Record<string, string | number | null>;
  link: string | null;
  read: boolean;
  createdAt: Date;
}

/**
 * A member's own notifications, newest first. `before` (a timestamp from `nextBefore`) pages
 * back in time. One more row than `limit` is read, to know whether there is an older page.
 */
export async function listNotifications(
  db: Db | Tx,
  memberId: string,
  input: { limit?: number; before?: Date } = {},
): Promise<{ items: NotificationItem[]; unread: number; nextBefore: string | null }> {
  const limit = input.limit ?? 30;
  const rows = await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.memberId, memberId),
        input.before ? lt(notifications.createdAt, input.before) : undefined,
      ),
    )
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  return {
    items: page.map((row) => ({
      id: row.id,
      type: row.type,
      params: row.params as NotificationItem["params"],
      link: row.link,
      read: row.readAt !== null,
      createdAt: row.createdAt,
    })),
    unread: await unreadCount(db as Db, memberId),
    nextBefore: rows.length > limit ? page[page.length - 1]!.createdAt.toISOString() : null,
  };
}

/**
 * Mark the member's own notifications read: the given ids, or all of them. Someone else's ids
 * are ignored, never an error and never changed. Returns how many changed.
 */
export async function markRead(
  db: Db | Tx,
  memberId: string,
  input: { ids: string[] } | { all: true },
  now: Date = new Date(),
): Promise<number> {
  const rows = await db
    .update(notifications)
    .set({ readAt: now })
    .where(
      and(
        eq(notifications.memberId, memberId),
        isNull(notifications.readAt),
        "ids" in input ? inArray(notifications.id, input.ids) : undefined,
      ),
    )
    .returning({ id: notifications.id });
  return rows.length;
}
