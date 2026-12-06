import { currentPeriod, isWithinAdvanceLimit, monthKey } from "@/lib/dates";
import { parsePeriod } from "@/lib/services/dues";
import { collectionQuerySchema, statementQuerySchema } from "@/lib/validation/report.schema";

/** What a report screen reads from its address. A bad value is ignored, not an error. */

type Query = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) =>
  (Array.isArray(value) ? value[0] : value) || undefined;

export function dayParam(query: Query, key: "from" | "to"): string | undefined {
  const parsed = statementQuerySchema.shape[key].safeParse(first(query[key]));
  return parsed.success ? parsed.data : undefined;
}

export function memberParam(query: Query): string | undefined {
  const parsed = statementQuerySchema.shape.memberId.safeParse(first(query.memberId));
  return parsed.success ? parsed.data : undefined;
}

/** The month asked for, or the current one if none, or one too far ahead, is asked for. */
export function periodParam(query: Query, now: Date): string {
  const parsed = collectionQuerySchema.shape.period.safeParse(first(query.period));
  const key = parsed.success ? parsed.data : undefined;
  return key && isWithinAdvanceLimit(parsePeriod(key), now) ? key : monthKey(currentPeriod(now));
}
