import { notFound } from "next/navigation";
import { getLocale } from "next-intl/server";
import { CorrectionEntry } from "@/components/corrections/correction-entry";
import { FineActions } from "@/components/fines/forms";
import { Badge, type Tone } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { fill } from "@/lib/fill";
import { dmy } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { istDate } from "@/lib/services/dues";
import { getFine } from "@/lib/services/fines";

const TONE: Record<string, Tone> = { unpaid: "warn", paid: "ok", waived: "neutral" };

/** S31: one fine, what was paid or why it was waived, and what staff can do about it. */
export default async function FinePage({ params }: PageProps<"/fines/[id]">) {
  const session = await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const t = (await loadMessages(toLocale(await getLocale()))).fines;
  const viewer = { id: session.memberId, role: session.role };
  const f = await getFine(getDb(), { viewer, id }).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  const d = t.detail;
  const staff = session.role !== "member";
  const leader = session.role === "chairman" || session.role === "vice_chairman";

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <header className="space-y-1">
        <h1 className="font-serif text-title">{formatRupees(f.amountPaise)}</h1>
        <Badge tone={f.overdue ? "bad" : (TONE[f.status] ?? "neutral")}>
          {f.overdue ? t.overdue : t.statuses[f.status]}
        </Badge>
      </header>
      <dl className="divide-y divide-line rounded-card border border-line bg-surface">
        {[
          [d.member, f.memberName],
          [d.reason, f.reason],
          [d.dueOn, dmy(f.dueOn)],
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 px-4 py-3">
            <dt className="text-ink-muted">{label}</dt>
            <dd className="text-right">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-meta text-ink-muted">{fill(d.setBy, { name: f.createdByName })}</p>
      {f.payment ? (
        <section className="space-y-1" data-testid="fine-payment">
          <p className="text-body">
            {fill(d.paid, {
              date: dmy(f.payment.paidOn),
              method: d.methods[f.payment.method as keyof typeof d.methods],
            })}
          </p>
          <p className="text-body">{fill(d.receipt, { no: f.payment.receiptNo })}</p>
          {f.payment.reference ? (
            <p className="text-meta text-ink-muted">
              {fill(d.reference, { ref: f.payment.reference })}
            </p>
          ) : null}
          <p className="text-meta text-ink-muted">
            {fill(d.recordedBy, { name: f.payment.recordedByName })}
          </p>
        </section>
      ) : null}
      {f.waived ? (
        <p className="text-body" data-testid="fine-waived">
          {fill(d.waived, { name: f.waived.by, reason: f.waived.reason })}
        </p>
      ) : null}
      {f.payment && staff ? (
        <CorrectionEntry viewer={viewer} type="fine_payment" id={f.payment.id} />
      ) : null}
      {staff && f.status === "unpaid" ? (
        <FineActions id={f.id} today={istDate(new Date())} canWaive={leader} labels={d} />
      ) : null}
    </div>
  );
}
