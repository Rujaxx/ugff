import Link from "next/link";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { CorrectionEntry } from "@/components/corrections/correction-entry";
import { PaymentActions } from "@/components/payments/payment-actions";
import { PaymentAmend, type AmendLabels } from "@/components/payments/payment-amend";
import { ReceiptDownload } from "@/components/payments/receipt-download";
import { Badge, type Tone } from "@/components/ui/badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { istDate } from "@/lib/services/dues";
import { dayTimeIst, dmy, monthLabel } from "@/lib/format";
import { AppError } from "@/lib/http/errors";
import { loadMessages, toLocale } from "@/lib/i18n";
import { formatRupees } from "@/lib/money";
import { getPaymentDetail } from "@/lib/services/payment-queries";
import { getSettings } from "@/lib/services/settings";

const TONE: Record<string, Tone> = {
  pending_verification: "info",
  verified: "neutral",
  rejected: "bad",
  reversed: "neutral",
};

type Method = "cash" | "upi" | "bank";
type RoleKey = "chairman" | "vice_chairman" | "cashier" | "member";

/** S12: one payment, its receipt details and the actions this viewer may take. */
export default async function PaymentDetailPage({ params }: PageProps<"/payments/[id]">) {
  const session = await requireSession();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const p = await getPaymentDetail(db, { id: session.memberId, role: session.role }, id).catch(
    (error: unknown) => {
      if (error instanceof AppError && error.code === "not_found") notFound();
      throw error;
    },
  );

  const [t, tm, rawLocale, settings] = await Promise.all([
    getTranslations("payments"),
    getTranslations("members"),
    getLocale(),
    getSettings(db),
  ]);
  const locale = toLocale(rawLocale);
  const method = t(`methods.${p.method as Method}`);
  const amount = formatRupees(p.amountPaise);
  const disputed = p.memberResponse === "disputed";
  const statusKey = p.status as "pending_verification" | "verified" | "rejected" | "reversed";
  const pending = p.status === "pending_verification";
  const verified = p.status === "verified";
  const reversal = p.reversesPaymentId !== null;

  // What this viewer can do. The recorder cannot verify their own entry while confirmation is ON.
  const selfBlocked = settings.requireMemberConfirmation && p.viewer.isRecorder;
  const actions: ("confirm" | "dispute" | "verify" | "reject" | "clear-dispute")[] = [];
  if (p.viewer.isOwnPayment && pending) actions.push("confirm");
  if (p.viewer.canDecide && pending && !selfBlocked) actions.push("verify", "reject");
  if (p.viewer.canDecide && verified && disputed && !selfBlocked) actions.push("clear-dispute");
  if (p.viewer.isOwnPayment && (pending || verified) && !disputed) actions.push("dispute");
  const showWaiting = pending && !actions.includes("verify") && !p.viewer.isOwnPayment;
  const canDownload = verified && p.receiptNo !== null;

  // Timeline: what happened, oldest first. A dispute time comes from the audit log.
  const events: { key: string; label: string; who: string | null; at: Date | null }[] = [
    {
      key: "recorded",
      label: t("detail.events.recorded"),
      who: p.recordedBy.name,
      at: p.recordedAt,
    },
  ];
  if ((verified || (p.status === "reversed" && !reversal)) && p.verifiedVia) {
    events.push({
      key: "verified",
      label: t(
        p.verifiedVia === "member"
          ? "detail.events.confirmed"
          : p.verifiedVia === "auto"
            ? "detail.events.autoVerified"
            : "detail.events.verified",
      ),
      who: p.verifiedVia === "auto" ? null : (p.verifiedBy?.name ?? null),
      at: p.verifiedAt,
    });
  }
  if (p.status === "rejected") {
    events.push({
      key: "rejected",
      label: t("detail.events.rejected"),
      who: p.verifiedBy?.name ?? null,
      at: p.verifiedAt,
    });
  }
  if (p.reversed) {
    events.push({
      key: "reversed",
      label: t("detail.events.reversed"),
      who: p.reversed.by,
      at: p.reversed.at,
    });
  }
  if (p.disputeCleared) {
    events.push({
      key: "cleared",
      label: t("detail.events.disputeCleared"),
      who: p.disputeCleared.by,
      at: p.disputeCleared.at,
    });
  }
  if (disputed) {
    events.push({
      key: "disputed",
      label: t("detail.events.disputed"),
      who: p.memberName,
      at: p.disputedAt,
    });
  }
  events.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));

  const applied = p.allocations.map(
    (a) =>
      `${monthLabel(a.period, locale)}${a.kind === "late_fee" ? ` ${t("detail.lateFeeWord")}` : ""} ${formatRupees(a.amountPaise)}`,
  );

  const rows: [string, string][] = [
    [
      t("detail.appliedTo"),
      applied.length > 0
        ? applied.join(", ")
        : t(p.status === "reversed" ? "detail.appliedReversed" : "detail.notApplied"),
    ],
    [t("detail.reference"), p.reference ?? t("detail.noReference")],
    [
      t("detail.recordedBy"),
      `${p.recordedBy.name} (${tm(`roles.${p.recordedBy.role as RoleKey}`)}), ${dayTimeIst(p.recordedAt)}`,
    ],
    [t("detail.receipt"), p.receiptNo ?? t("detail.noReceipt")],
  ];

  // The receipt slip shows every label in English and Hindi, so the JPG reads for anyone.
  const [en, hi] = await Promise.all([loadMessages("en"), loadMessages("hi")]);

  const actionLabels = {
    confirm: t("detail.actions.confirm"),
    dispute: t("detail.actions.dispute"),
    verify: t("detail.actions.verify"),
    reject: t("detail.actions.reject"),
    cancel: t("detail.actions.cancel"),
    working: t("detail.actions.working"),
    confirmTitle: t("detail.confirmSheet.title", { amount }),
    confirmBody: t("detail.confirmSheet.body", { amount, method }),
    verifyTitle: t("detail.verifySheet.title", { amount }),
    verifyBody: t("detail.verifySheet.body", { name: p.memberName, amount, method }),
    disputeTitle: t("detail.disputeSheet.title"),
    disputeBody: t("detail.disputeSheet.body", { amount, method }),
    disputeNote: t("detail.disputeSheet.noteLabel"),
    disputeSubmit: t("detail.disputeSheet.submit"),
    rejectTitle: t("detail.rejectSheet.title", { amount, name: p.memberName }),
    rejectBody: t("detail.rejectSheet.body"),
    rejectReason: t("detail.rejectSheet.reasonLabel"),
    rejectSubmit: t("detail.rejectSheet.submit"),
    "clear-dispute": t("detail.actions.clearDispute"),
    clearTitle: t("detail.clearSheet.title"),
    clearBody: t("detail.clearSheet.body", { name: p.memberName, amount }),
    clearNote: t("detail.clearSheet.noteLabel"),
    clearSubmit: t("detail.clearSheet.submit"),
    errNote: t("detail.errNote"),
    errWrongState: t("detail.errWrongState"),
    errFailed: t("detail.errFailed"),
  };

  return (
    <div className="mx-auto max-w-xl space-y-5 pb-4">
      <header className="space-y-2 text-center">
        <h1 className="sr-only">{t("detail.title")}</h1>
        <p className="font-serif text-money" data-testid="payment-amount">
          {amount}
        </p>
        <p className="text-body text-ink-muted">
          {p.memberName} · {method} · {dmy(p.paidOn)}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Badge tone={TONE[statusKey] ?? "neutral"}>{t(`list.status.${statusKey}`)}</Badge>
          {disputed ? <Badge tone="bad">{t("list.status.disputed")}</Badge> : null}
        </div>
        <p className="text-meta text-ink-muted">
          {reversal ? t("detail.reversalHint") : t(`detail.statusHint.${statusKey}`)}
        </p>
      </header>

      <dl className="divide-y divide-line rounded-card border border-line bg-surface">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3 px-4 py-3">
            <dt className="shrink-0 text-ink-muted">{label}</dt>
            <dd className="text-right">{value}</dd>
          </div>
        ))}
      </dl>

      {p.status === "rejected" && p.rejectReason ? (
        <section
          aria-label={t("detail.rejectReason")}
          data-testid="reject-reason"
          className="space-y-1 rounded-card border border-bad px-4 py-3"
        >
          <p className="text-body font-medium text-bad">{t("detail.rejectReason")}</p>
          <p className="text-body">{p.rejectReason}</p>
        </section>
      ) : null}

      {p.disputeCleared ? (
        <section
          aria-label={t("detail.clearedTitle")}
          className="space-y-1 rounded-card border border-line px-4 py-3"
        >
          <p className="text-body font-medium">{t("detail.clearedTitle")}</p>
          <p className="text-body">{p.disputeCleared.note}</p>
        </section>
      ) : null}

      {disputed ? (
        <section
          aria-label={t("detail.disputeNote")}
          className="space-y-1 rounded-card border border-bad px-4 py-3"
        >
          <p className="text-body font-medium text-bad">{t("detail.flagged")}</p>
          {p.disputeNote ? <p className="text-body">{p.disputeNote}</p> : null}
        </section>
      ) : null}

      <section className="space-y-2" aria-label={t("detail.timeline")}>
        <h2 className="font-serif text-lead">{t("detail.timeline")}</h2>
        <ol className="space-y-2">
          {events.map((event) => (
            <li key={event.key} className="flex gap-3 text-body">
              <span className="mt-2 size-2 shrink-0 rounded-full bg-accent" aria-hidden="true" />
              <span className="flex-1">
                {event.label}
                {event.who ? <span className="text-ink-muted"> · {event.who}</span> : null}
              </span>
              <span className="text-meta text-ink-muted">
                {event.at ? dayTimeIst(event.at) : ""}
              </span>
            </li>
          ))}
        </ol>
      </section>

      {reversal ? (
        <Link
          href={`/payments/${p.reversesPaymentId}`}
          className="inline-flex min-h-11 items-center text-body underline"
        >
          {t("detail.original")}
        </Link>
      ) : null}
      <CorrectionEntry
        viewer={{ id: session.memberId, role: session.role }}
        type="payment"
        id={p.reversesPaymentId ?? p.id}
      />

      {p.replacedById ? (
        <Link
          href={`/payments/${p.replacedById}`}
          className="inline-flex min-h-11 items-center text-body underline"
        >
          {t("detail.amend.replacedBy")}
        </Link>
      ) : null}
      {p.replacesPaymentId ? (
        <Link
          href={`/payments/${p.replacesPaymentId}`}
          className="inline-flex min-h-11 items-center text-body underline"
        >
          {t("detail.amend.replaces")}
        </Link>
      ) : null}

      <div className="sticky bottom-16 space-y-2 border-t border-line bg-page pt-3 md:bottom-0">
        {canDownload ? (
          <ReceiptDownload
            data={{
              receiptNo: p.receiptNo!,
              date: dmy(p.paidOn),
              member: p.memberName,
              amount,
              method,
              reference: p.reference,
              periods: applied,
              recordedBy: p.recordedBy.name,
              verifiedBy: p.verifiedBy?.name ?? null,
            }}
            en={en.payments.receipt}
            hi={hi.payments.receipt}
            labels={{
              download: t("detail.actions.download"),
              preparing: t("detail.actions.preparing"),
              saved: t("detail.actions.saved"),
              error: t("detail.errDownload"),
            }}
          />
        ) : null}
        {actions.length > 0 ? (
          <PaymentActions
            endpoint={`/api/payments/${p.id}`}
            actions={actions}
            labels={actionLabels}
          />
        ) : null}
        {p.viewer.canDecide && verified && !reversal ? (
          <PaymentAmend
            id={p.id}
            current={{
              amountPaise: p.amountPaise,
              method: p.method as Method,
              reference: p.reference,
              paidOn: p.paidOn,
            }}
            today={istDate(new Date())}
            labels={
              {
                ...Object.fromEntries(
                  [
                    "edit",
                    "remove",
                    "editTitle",
                    "removeTitle",
                    "removeBody",
                    "amount",
                    "method",
                    "reference",
                    "paidOn",
                    "reason",
                    "save",
                    "confirmRemove",
                    "cancel",
                    "working",
                    "errAmount",
                    "errReference",
                    "errReason",
                    "errFailed",
                  ].map((k) => [k, t(`detail.amend.${k}` as never)]),
                ),
                methods: {
                  cash: t("methods.cash"),
                  upi: t("methods.upi"),
                  bank: t("methods.bank"),
                },
              } as AmendLabels
            }
          />
        ) : null}
        {showWaiting ? (
          <p className="text-body text-ink-muted">{t("detail.waiting", { name: p.memberName })}</p>
        ) : null}
      </div>
    </div>
  );
}
