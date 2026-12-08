import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { getLocale } from "next-intl/server";
import { NewFine } from "@/components/fines/forms";
import { Badge, type Tone } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { members } from "@/lib/db/schema";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { istDate } from "@/lib/services/dues";
import { listFines, type FineItem } from "@/lib/services/fines";

const TONE: Record<FineItem["status"], Tone> = { unpaid: "warn", paid: "ok", waived: "neutral" };

/** S31: fines. Staff see everyone's; a member sees their own. The Chairman and Vice Chairman add. */
export default async function FinesPage() {
  const session = await requireSession();
  const t = (await loadMessages(toLocale(await getLocale()))).fines;
  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const all = await listFines(db, { viewer });
  const leader = session.role === "chairman" || session.role === "vice_chairman";
  const staff = session.role !== "member";
  const people = leader
    ? await db
        .select({ id: members.id, name: members.name })
        .from(members)
        .where(eq(members.status, "active"))
        .orderBy(asc(members.name))
    : [];
  const unpaid = all.filter((f) => f.status === "unpaid");
  const settled = all.filter((f) => f.status !== "unpaid");

  const row = (f: FineItem) => (
    <li key={f.id}>
      <Link
        href={`/fines/${f.id}`}
        data-testid="fine"
        className="flex min-h-14 items-center justify-between gap-3 px-4 py-3"
      >
        <span>
          <span className="block text-body font-medium">{staff ? f.memberName : f.reason}</span>
          <span className="block text-meta text-ink-muted">
            {staff ? `${f.reason} · ` : ""}
            {fill(t.dueOn, { date: dmy(f.dueOn) })}
          </span>
        </span>
        <span className="text-right">
          <span className="block font-serif text-lead">{formatRupees(f.amountPaise)}</span>
          <Badge tone={f.overdue ? "bad" : TONE[f.status]}>
            {f.overdue ? t.overdue : t.statuses[f.status]}
          </Badge>
        </span>
      </Link>
    </li>
  );

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t.title}</h1>
      {leader ? (
        <NewFine today={istDate(new Date())} members={people} labels={t.form} open={t.new} />
      ) : null}
      {all.length === 0 ? <p className="py-6 text-body text-ink-muted">{t.none}</p> : null}
      {unpaid.length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-serif text-lead">{t.unpaid}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {unpaid.map(row)}
          </ul>
        </section>
      ) : null}
      {settled.length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-serif text-lead">{t.settled}</h2>
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {settled.map(row)}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
