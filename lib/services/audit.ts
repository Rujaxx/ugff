import type { Db, Tx } from "@/lib/db/client";
import { auditLog } from "@/lib/db/schema";

type Executor = Db | Tx;

export interface AuditEntry {
  /** Null for system jobs. */
  actorId: string | null;
  /** e.g. "payment.verify" */
  action: string;
  entityType: string;
  entityId?: string | null;
  before?: unknown;
  after?: unknown;
  ip?: string | null;
}

/** Keys that must never reach the audit log, compared ignoring case, `_` and `-`. */
const SECRET_KEYS = new Set(["password", "passwordhash", "token", "tokenhash"]);

/** A JSON copy of `value` without any secret-looking keys, at any depth. */
function redact(value: unknown): unknown {
  if (value === undefined || value === null) return null;
  const copy: unknown = JSON.parse(JSON.stringify(value));
  const strip = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(strip);
    if (node && typeof node === "object") {
      return Object.fromEntries(
        Object.entries(node)
          .filter(([key]) => !SECRET_KEYS.has(key.toLowerCase().replace(/[_-]/g, "")))
          .map(([key, inner]) => [key, strip(inner)]),
      );
    }
    return node;
  };
  return strip(copy);
}

export const audit = {
  /**
   * Record a write. Pass the same `tx` as the write itself: the audit row then commits or
   * rolls back together with it. Never pass a bare `db` from a service.
   */
  async log(tx: Executor, entry: AuditEntry): Promise<void> {
    await tx.insert(auditLog).values({
      actorId: entry.actorId,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      before: redact(entry.before),
      after: redact(entry.after),
      ip: entry.ip ?? null,
    });
  },
};
