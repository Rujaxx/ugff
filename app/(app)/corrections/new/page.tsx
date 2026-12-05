import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale } from "next-intl/server";
import { targetKind } from "@/components/corrections/correction-badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { correctionLink, correctionTarget } from "@/lib/services/corrections";
import { correctionRequestSchema } from "@/lib/validation/correction.schema";
import { RequestForm } from "./request-form";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** S18: ask for one posted entry to be reversed. Opened from that entry. */
export default async function NewCorrectionPage({ searchParams }: PageProps<"/corrections/new">) {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const query = await searchParams;
  const parsed = correctionRequestSchema
    .pick({ targetType: true, targetId: true })
    .safeParse({ targetType: first(query.type), targetId: first(query.id) });
  if (!parsed.success) notFound();
  const { targetType, targetId } = parsed.data;
  const found = await correctionTarget(
    getDb(),
    { id: session.memberId, role: session.role },
    targetType,
    targetId,
  ).catch((error: unknown) => {
    if (error instanceof AppError && error.code === "not_found") notFound();
    throw error;
  });
  if (found.openCorrectionId) redirect(correctionLink(found.openCorrectionId));

  const labels = (await loadMessages(toLocale(await getLocale()))).corrections;
  const { target } = found;
  const rows: [string, string | null][] = [
    [labels.detail.entry, labels.kind[targetKind(target)]],
    [labels.detail.member, target.memberName],
    [labels.detail.date, dmy(target.date)],
    [labels.detail.reference, target.reference],
    [labels.detail.receipt, target.receiptNo],
  ];

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link href={target.href} className="inline-flex min-h-11 items-center text-body underline">
        {labels.new.back}
      </Link>
      <h1 className="font-serif text-title">{labels.new.title}</h1>
      <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
      <p className="text-center font-serif text-money" data-testid="correction-amount">
        {formatRupees(target.amountPaise)}
      </p>
      <dl className="divide-y divide-line rounded-card border border-line bg-surface">
        {rows.map(([label, value]) =>
          value ? (
            <div key={label} className="flex justify-between gap-3 px-4 py-3">
              <dt className="shrink-0 text-ink-muted">{label}</dt>
              <dd className="min-w-0 text-right break-words">{value}</dd>
            </div>
          ) : null,
        )}
      </dl>
      {found.canRequest ? (
        <>
          <p className="text-body text-ink-muted">{labels.new.explain}</p>
          <RequestForm targetType={targetType} targetId={targetId} labels={labels.new} />
        </>
      ) : (
        <p className="text-body">{labels.new.unavailable}</p>
      )}
    </div>
  );
}
