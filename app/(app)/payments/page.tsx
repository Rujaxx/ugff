import { Check, CircleDashed, Flag, RotateCcw, X } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ConfirmAllSection } from "@/components/payments/confirm-all-section";
import { Badge, type Tone } from "@/components/ui/badge";
import { buttonClass } from "@/components/ui/state-panel";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import {
  getPaymentDetail,
  listPayments,
  PAYMENT_FILTERS,
  type PaymentFilter,
  type PaymentListItem,
} from "@/lib/services/payment-queries";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const STATUS_LOOK: Record<string, { tone: Tone; icon: typeof Check }> = {
  pending_verification: { tone: "info", icon: CircleDashed },
  verified: { tone: "neutral", icon: Check },
  rejected: { tone: "bad", icon: X },
  reversed: { tone: "neutral", icon: RotateCcw },
};

type Method = "cash" | "upi" | "bank";
const METHODS: Method[] = ["cash", "upi", "bank"];

/** S09: payments, newest first. Staff see everyone's; a member sees their own. */
export default async function PaymentsPage({ searchParams }: PageProps<"/payments">) {
  const session = await requireSession();
  const t = await getTranslations("payments");
  const query = await searchParams;

  const statusRaw = first(query.status);
  const status = PAYMENT_FILTERS.includes(statusRaw as PaymentFilter)
    ? (statusRaw as PaymentFilter)
    : undefined;
  const periodRaw = first(query.period);
  const period = periodRaw && /^\d{4}-(0[1-9]|1[0-2])$/.test(periodRaw) ? periodRaw : undefined;
  const methodRaw = first(query.method);
  const method = METHODS.includes(methodRaw as Method) ? (methodRaw as Method) : undefined;
  const beforeRaw = first(query.before);
  const beforeDate = beforeRaw ? new Date(beforeRaw) : null;
  const before = beforeDate && !Number.isNaN(beforeDate.getTime()) ? beforeDate : undefined;

  const { items, nextBefore } = await listPayments(getDb(), {
    viewer: { id: session.memberId, role: session.role },
    status,
    period,
    method,
    before,
  });

  const staff = session.role !== "member";

  // Just recorded: say what happens next, and highlight the new row.
  const recordedRaw = first(query.recorded);
  const recorded =
    staff && recordedRaw && /^[0-9a-f-]{36}$/i.test(recordedRaw)
      ? await getPaymentDetail(
          getDb(),
          { id: session.memberId, role: session.role },
          recordedRaw,
        ).catch(() => null)
      : null;
  const filtered = Boolean(status || period || method);
  const link = (extra: Record<string, string | undefined>) => {
    const params = new URLSearchParams();
    const all = { status, period, method, ...extra };
    for (const [key, value] of Object.entries(all)) if (value) params.set(key, value);
    const text = params.toString();
    return text ? `/payments?${text}` : "/payments";
  };

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="font-serif text-title">{t("list.title")}</h1>

      {recorded ? (
        <p
          role="status"
          data-testid="recorded-banner"
          className="rounded-card border border-ok px-3 py-2 text-body text-ok"
        >
          {recorded.status === "verified"
            ? t("record.recordedPosted")
            : t("record.recordedPending", { name: recorded.memberName })}
        </p>
      ) : null}

      <ConfirmAllSection memberId={session.memberId} />

      <nav aria-label={t("list.chips.label")} className="flex flex-wrap gap-2">
        {(["all", ...PAYMENT_FILTERS] as const).map((key) => {
          const active = (status ?? "all") === key;
          return (
            <Link
              key={key}
              href={link({ status: key === "all" ? undefined : key, before: undefined })}
              aria-current={active ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-card border px-3 text-body ${
                active ? "border-accent bg-accent-soft font-medium" : "border-line"
              }`}
            >
              {t(`list.chips.${key}`)}
            </Link>
          );
        })}
      </nav>

      <details className="rounded-card border border-line" open={Boolean(period || method)}>
        <summary className="flex min-h-12 cursor-pointer items-center px-4 text-body">
          {t("list.filters")}
        </summary>
        <form action="/payments" method="get" className="space-y-3 px-4 pb-4">
          {status ? <input type="hidden" name="status" value={status} /> : null}
          <label className="block space-y-1.5">
            <span className="block text-body font-medium">{t("list.period")}</span>
            <input
              type="month"
              name="period"
              defaultValue={period ?? ""}
              className="min-h-12 w-full rounded-card border border-line bg-surface px-3 text-body"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="block text-body font-medium">{t("list.method")}</span>
            <select
              name="method"
              defaultValue={method ?? ""}
              className="min-h-12 w-full rounded-card border border-line bg-surface px-3 text-body"
            >
              <option value="">{t("list.anyMethod")}</option>
              {METHODS.map((m) => (
                <option key={m} value={m}>
                  {t(`methods.${m}`)}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button type="submit" className={`${buttonClass} flex-1`}>
              {t("list.apply")}
            </button>
            <Link
              href={link({ period: undefined, method: undefined, before: undefined })}
              className="inline-flex min-h-12 flex-1 items-center justify-center rounded-card border border-line text-body"
            >
              {t("list.clear")}
            </Link>
          </div>
        </form>
      </details>

      {items.length === 0 ? (
        <div className="space-y-3 py-6">
          <p className="text-body text-ink-muted">
            {filtered ? t("list.emptyFiltered") : t("list.empty")}
          </p>
          {session.role === "cashier" && !filtered ? (
            <Link href="/payments/new" className={buttonClass}>
              {t("list.record")}
            </Link>
          ) : null}
        </div>
      ) : (
        <ul className="divide-y divide-line rounded-card border border-line bg-surface">
          {items.map((item) => (
            <PaymentRow
              key={item.id}
              item={item}
              staff={staff}
              highlight={item.id === recorded?.id}
              t={t}
            />
          ))}
        </ul>
      )}

      {nextBefore ? (
        <Link
          href={link({ before: nextBefore })}
          className="inline-flex min-h-11 items-center text-body text-accent"
        >
          {t("list.showOlder")}
        </Link>
      ) : null}
    </div>
  );
}

function PaymentRow({
  item,
  staff,
  highlight,
  t,
}: {
  item: PaymentListItem;
  staff: boolean;
  highlight: boolean;
  t: Awaited<ReturnType<typeof getTranslations<"payments">>>;
}) {
  const look = STATUS_LOOK[item.status] ?? STATUS_LOOK.pending_verification!;
  const statusKey = item.status as "pending_verification" | "verified" | "rejected" | "reversed";
  return (
    <li data-testid="payment-row" className={highlight ? "bg-accent-soft" : undefined}>
      <Link
        href={`/payments/${item.id}`}
        className="flex min-h-14 items-start justify-between gap-3 px-4 py-3"
      >
        <div className="space-y-1">
          <p className="text-body">
            {dmy(item.paidOn)} · {t(`methods.${item.method as Method}`)}
          </p>
          <p className="text-meta text-ink-muted">
            {staff ? item.memberName : null}
            {staff && item.receiptNo ? " · " : null}
            {item.receiptNo ? t("list.receipt", { no: item.receiptNo }) : null}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <p className="font-serif text-lead">{formatRupees(item.amountPaise)}</p>
          <Badge tone={look.tone} icon={look.icon}>
            {item.reversesPaymentId ? t("list.reversal") : t(`list.status.${statusKey}`)}
          </Badge>
          {item.memberResponse === "disputed" ? (
            <Badge tone="bad" icon={Flag}>
              {t("list.status.disputed")}
            </Badge>
          ) : null}
        </div>
      </Link>
    </li>
  );
}
