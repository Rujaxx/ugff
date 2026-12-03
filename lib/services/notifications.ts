import { and, count, eq, isNull } from "drizzle-orm";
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
