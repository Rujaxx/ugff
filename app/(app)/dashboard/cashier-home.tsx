import { Phone } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { list, Panel, quietLink, RowLink, secondaryButton, Tile } from "@/components/home/parts";
import { AnnouncementsPanel } from "@/components/announcements/home-panel";
import { ClosingPanel } from "@/components/closing/home-panel";
import { Remind } from "@/components/home/remind";
import { buttonClass } from "@/components/ui/state-panel";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { listCorrections } from "@/lib/services/corrections";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import { overdueMembers, pendingCount, recentRecordedBy } from "@/lib/services/dashboard";
import { duesSummary } from "@/lib/services/dues";
import { listExpenses } from "@/lib/services/expenses";
import { listLoans } from "@/lib/services/loans";
import { getSettings } from "@/lib/services/settings";

type Status = "pending_verification" | "verified" | "rejected" | "reversed";

/** S04: what the Cashier does at a meeting and who still owes. */
export async function CashierHome({ session }: { session: Session }) {
  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const now = new Date();
  const [t, tp] = await Promise.all([getTranslations("home"), getTranslations("payments")]);
  const summary = await duesSummary(db, { viewer, now });
  const settings = await getSettings(db);
  const awaiting = settings.requireMemberConfirmation ? await pendingCount(db) : null;
  const overdue = await overdueMembers(db, now);
  const recent = await recentRecordedBy(db, session.memberId);
  const running = await listLoans(db, { viewer, now });
  const toPay = await listExpenses(db, { viewer, status: "approved" });
  const asked = await listCorrections(db, { viewer, status: "requested" });

  return (
    <>
      <div className="flex flex-col gap-2">
        <Link href="/payments/collect" className={buttonClass}>
          {t("cashier.collect")}
        </Link>
        <Link href="/payments/new" className={secondaryButton}>
          {t("cashier.record")}
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <Tile
          testId="tile-collected"
          label={t("cashier.collected")}
          value={formatRupees(summary.collectedPaise)}
          note={t("cashier.of", { amount: formatRupees(summary.expectedPaise) })}
          href="/dues"
        />
        {awaiting === null ? null : (
          <Tile
            testId="tile-awaiting"
            label={t("cashier.awaiting")}
            value={String(awaiting)}
            href="/payments?status=awaiting"
          />
        )}
        <Tile testId="tile-overdue" label={t("cashier.overdue")} value={String(overdue.length)} />
      </div>

      <Panel
        title={t("cashier.overdueTitle")}
        testId="overdue-list"
        aside={overdue.length > 1 ? <Remind count={overdue.length} /> : null}
      >
        {overdue.length === 0 ? (
          <p className="text-body text-ink-muted">{t("cashier.noOverdue")}</p>
        ) : (
          <ul className={list}>
            {overdue.map((m) => (
              <li
                key={m.id}
                data-testid="overdue-row"
                className="flex items-center gap-3 px-4 py-2"
              >
                <span className="flex-1">
                  <span className="block text-body">{m.name}</span>
                  <span className="block text-meta text-ink-muted">
                    {formatRupees(m.balancePaise)} · {t("cashier.months", { count: m.months })}
                  </span>
                </span>
                <Remind member={m} />
                <a
                  href={`tel:${m.phone}`}
                  aria-label={t("cashier.call", { name: m.name })}
                  className="inline-flex size-11 items-center justify-center rounded-card border border-line"
                >
                  <Phone size={20} strokeWidth={1.75} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title={t("loans.title")}
        testId="home-loans"
        aside={
          <Link href="/loans" className={quietLink}>
            {t("loans.all")}
          </Link>
        }
      >
        <ul className={list}>
          <RowLink href="/loans?status=approved">
            <span className="text-body">{t("loans.toPayOut")}</span>
            <span className="font-serif text-title">
              {running.filter((l) => l.status === "approved").length}
            </span>
          </RowLink>
          <RowLink href="/loans/repayments">
            <span className="text-body">{t("loans.round")}</span>
            <span className="font-serif text-title">
              {running.filter((l) => l.status === "disbursed").length}
            </span>
          </RowLink>
        </ul>
      </Panel>

      <Panel
        title={t("expenses.title")}
        testId="home-expenses"
        aside={
          <Link href="/expenses" className={quietLink}>
            {t("expenses.all")}
          </Link>
        }
      >
        <ul className={list}>
          <RowLink href="/expenses?status=approved">
            <span className="text-body">{t("expenses.toPay")}</span>
            <span className="font-serif text-title">{toPay.length}</span>
          </RowLink>
          <RowLink href="/expenses/new">
            <span className="text-body">{t("expenses.new")}</span>
          </RowLink>
        </ul>
      </Panel>

      <Panel
        title={t("corrections.title")}
        testId="home-corrections"
        aside={
          <Link href="/corrections" className={quietLink}>
            {t("corrections.all")}
          </Link>
        }
      >
        <ul className={list}>
          <RowLink href="/corrections?status=requested">
            <span className="text-body">{t("corrections.waiting")}</span>
            <span className="font-serif text-title">{asked.length}</span>
          </RowLink>
        </ul>
      </Panel>

      <AnnouncementsPanel viewer={viewer} />

      <ClosingPanel viewer={viewer} />

      <Panel
        title={t("recent.mine")}
        aside={
          <Link href="/cashbook" className={quietLink}>
            {t("fund.cashbook")}
          </Link>
        }
      >
        {recent.length === 0 ? (
          <p className="text-body text-ink-muted">{t("recent.empty")}</p>
        ) : (
          <ul className={list}>
            {recent.map((p) => (
              <RowLink key={p.id} href={`/payments/${p.id}`}>
                <span>
                  <span className="block text-body">{p.memberName}</span>
                  <span className="block text-meta text-ink-muted">
                    {dmy(p.paidOn)} · {tp(`list.status.${p.status as Status}`)}
                    {p.memberResponse === "disputed" ? ` · ${tp("list.status.disputed")}` : ""}
                  </span>
                </span>
                <span className="font-serif text-lead">{formatRupees(p.amountPaise)}</span>
              </RowLink>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
