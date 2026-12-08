import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { daysBetween } from "@/lib/dates";
import { getDb } from "@/lib/db/client";
import { formatRupees } from "@/lib/money";
import { approvalQueue, type ApprovalItem, type ApprovalKind } from "@/lib/services/approvals";
import { istDate } from "@/lib/services/dues";
import { ApprovalList, type ApprovalLabels, type ApprovalRow } from "./approval-list";

/** The types that have items today; each later module adds its own. */
const KINDS: ApprovalKind[] = ["loan", "expense", "correction", "repayment", "payment"];

/** S07: what is waiting for the Chairman or Vice Chairman. */
export default async function ApprovalsPage({ searchParams }: PageProps<"/approvals">) {
  const session = await requireSession();
  if (session.role !== "chairman" && session.role !== "vice_chairman") redirect("/forbidden");

  const raw = (await searchParams).type;
  const type = KINDS.find((k) => k === (Array.isArray(raw) ? raw[0] : raw));
  const t = await getTranslations("approvals");
  const queue = await approvalQueue(getDb(), { id: session.memberId, role: session.role });
  const today = istDate(new Date());

  const row = (item: ApprovalItem): ApprovalRow => ({
    kind: item.kind,
    id: item.id,
    title: item.memberName
      ? t(`item.${item.kind}`, { name: item.memberName })
      : t("item.openingCorrection"),
    memberName: item.memberName,
    amountPaise: item.amountPaise,
    meta: `${t(item.kind === "payment" || item.kind === "repayment" ? "recordedBy" : "askedBy", { name: item.requestedByName })} · ${t(
      "age",
      {
        days: Math.max(0, daysBetween(istDate(item.requestedAt), today)),
      },
    )}`,
    href: item.href,
    selectable: item.selectable,
    ownRecording: item.ownRecording,
    disputed: item.disputed,
    selectLabel: t("select", { amount: formatRupees(item.amountPaise), name: item.memberName }),
  });

  const all = [...queue.waiting, ...queue.disputed];
  const shown = (items: ApprovalItem[]) => items.filter((i) => !type || i.kind === type).map(row);
  const waiting = shown(queue.waiting);

  const labels: ApprovalLabels = {
    waiting: t("waiting"),
    disputed: t("disputed"),
    empty: t("empty"),
    youRecorded: t("youRecorded"),
    awaiting: t("awaiting"),
    disputedBadge: t("disputedBadge"),
    selectAll: t("selectAll"),
    selected: t.raw("bar.selected") as string,
    verify: t.raw("bar.verify") as string,
    reject: t("bar.reject"),
    verifyConfirm: t("verifySheet.confirm"),
    verifyConfirmBody: t.raw("verifySheet.body") as string,
    rejectTitle: t("rejectSheet.title"),
    rejectReason: t("rejectSheet.reason"),
    rejectSubmit: t("rejectSheet.submit"),
    cancel: t("cancel"),
    working: t("working"),
    resultVerified: t.raw("result.verified") as string,
    resultRejected: t.raw("result.rejected") as string,
    alreadyVerified: t.raw("result.alreadyVerified") as string,
    alreadyRejected: t.raw("result.alreadyRejected") as string,
    alreadyDecided: t("result.alreadyDecided"),
    own: t("result.own"),
    failed: t("result.failed"),
    dismiss: t("result.dismiss"),
    errReason: t("errReason"),
    errAll: t("errAll"),
  };
  const counts = Array.from({ length: Math.min(waiting.length, 50) + 1 }, (_, count) => count);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t("title")}</h1>

      <nav aria-label={t("chips.label")} className="flex flex-wrap gap-2">
        {[undefined, ...KINDS].map((kind) => {
          const active = type === kind;
          const total = all.filter((i) => !kind || i.kind === kind).length;
          return (
            <Link
              key={kind ?? "all"}
              href={kind ? `/approvals?type=${kind}` : "/approvals"}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center gap-2 rounded-card border px-3 text-body ${
                active ? "border-accent bg-accent-soft font-medium" : "border-line"
              }`}
            >
              {t(`chips.${kind ?? "all"}`)} <span className="text-meta">{total}</span>
            </Link>
          );
        })}
      </nav>

      <ApprovalList
        waiting={waiting}
        disputed={shown(queue.disputed)}
        labels={labels}
        verifyTitles={counts.map((count) => t("verifySheet.title", { count }))}
        rejectBodies={counts.map((count) => t("rejectSheet.body", { count, total: "{total}" }))}
      />
    </div>
  );
}
