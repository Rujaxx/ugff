import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { CorrectionBadge, targetKind } from "@/components/corrections/correction-badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import { correctionLink, listCorrections } from "@/lib/services/corrections";
import { istDate } from "@/lib/services/dues";
import { CORRECTION_STATUSES } from "@/lib/validation/correction.schema";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** S18: what has been asked to be reversed, newest first. Not for members. */
export default async function CorrectionsPage({ searchParams }: PageProps<"/corrections">) {
  const session = await requireSession();
  if (session.role === "member") redirect("/forbidden");
  const [t, query] = await Promise.all([getTranslations("corrections"), searchParams]);
  const raw = first(query.status);
  const status = CORRECTION_STATUSES.find((s) => s === raw);
  const shown = await listCorrections(getDb(), {
    viewer: { id: session.memberId, role: session.role },
    status,
  });

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t("list.title")}</h1>

      <nav aria-label={t("list.chipsLabel")} className="flex flex-wrap gap-2">
        {([undefined, ...CORRECTION_STATUSES] as const).map((chip) => (
          <Link
            key={chip ?? "all"}
            href={chip ? `/corrections?status=${chip}` : "/corrections"}
            aria-current={status === chip ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-card border px-3 text-body ${
              status === chip ? "border-accent bg-accent-soft font-medium" : "border-line"
            }`}
          >
            {chip ? t(`status.${chip}`) : t("list.all")}
          </Link>
        ))}
      </nav>

      {shown.length === 0 ? (
        <p className="py-6 text-body text-ink-muted">{t("list.empty")}</p>
      ) : (
        <ul className="space-y-2">
          {shown.map((item) => (
            <li key={item.id}>
              <Link
                href={correctionLink(item.id)}
                data-testid="correction-card"
                className="block space-y-1 rounded-card border border-line bg-surface p-4"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 text-lead font-medium break-words">
                    {t(`kind.${targetKind(item.target)}`)}
                    {item.target.memberName ? ` · ${item.target.memberName}` : ""}
                  </span>
                  <CorrectionBadge status={item.status} label={t(`status.${item.status}`)} />
                </span>
                <span className="block text-body">{formatRupees(item.target.amountPaise)}</span>
                <span className="block text-meta break-words text-ink-muted">{item.reason}</span>
                <span className="block text-meta text-ink-muted">
                  {t("list.askedBy", { name: item.requestedByName })} ·{" "}
                  {dmy(istDate(item.createdAt))}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
