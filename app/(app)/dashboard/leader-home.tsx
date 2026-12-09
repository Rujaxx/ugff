import { investedTotal } from "@/lib/services/investments";
import { isLeader } from "@/lib/auth/roles";
import { AlertCircle, Check, CircleDashed } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ChangesPanel } from "@/components/changes/home-panel";
import { AnnouncementsPanel } from "@/components/announcements/home-panel";
import { ClosingPanel } from "@/components/closing/home-panel";
import { card, list, Panel, quietLink, RowLink, Tile } from "@/components/home/parts";
import { Badge } from "@/components/ui/badge";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import { fundView } from "@/lib/services/cashbook";
import { overdueMembers, chairmanOverview, waitingFor } from "@/lib/services/dashboard";
import { duesSummary, istDate } from "@/lib/services/dues";
import { loansBehindSchedule } from "@/lib/services/loan-insight";

/** S05 and S06: what is waiting, where the money is, and (Chairman) set-up and backup. */
export async function LeaderHome({ session }: { session: Session }) {
  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const now = new Date();
  const t = await getTranslations("home");
  const waiting = await waitingFor(db, viewer, now);
  const fund = await fundView(db, viewer);
  const overdue = await overdueMembers(db, now);
  const summary = await duesSummary(db, { viewer, now });
  const behind = (await loansBehindSchedule(db, viewer, now)).length;
  const chairman = isLeader(session.role) ? await chairmanOverview(db, viewer, now) : null;
  const split = "cashPaise" in fund ? fund : null;
  const noAmount = summary.noAmountCount ?? 0;
  const alerts = [
    behind > 0
      ? { key: "behind", href: "/loans/behind", text: t("alerts.behind", { count: behind }) }
      : null,
    overdue.length > 0
      ? { key: "overdue", href: "/dues", text: t("alerts.overdue", { count: overdue.length }) }
      : null,
    noAmount > 0
      ? { key: "noAmount", href: "/members", text: t("alerts.noAmount", { count: noAmount }) }
      : null,
  ].filter((a) => a !== null);

  const percent =
    chairman && chairman.expectedPaise > 0
      ? Math.min(100, Math.round((chairman.collectedPaise / chairman.expectedPaise) * 100))
      : 0;
  const steps = chairman
    ? [
        { key: "opening", done: chairman.setup.openingBalance, href: "/settings", note: null },
        {
          key: "joined",
          done: chairman.setup.everyoneJoined,
          href: "/members",
          note:
            chairman.notJoined > 0 ? t("chairman.notJoined", { count: chairman.notJoined }) : null,
        },
        { key: "contributions", done: chairman.setup.contributions, href: "/members", note: null },
      ]
    : [];

  return (
    <>
      <Panel title={t("waiting.title")} testId="waiting">
        {waiting.length === 0 ? (
          <p className="text-body text-ink-muted">{t("waiting.none")}</p>
        ) : (
          <ul className={list}>
            {waiting.map((w) => (
              <RowLink
                key={w.kind}
                href={w.kind === "disputed" ? "/approvals" : `/approvals?type=${w.kind}`}
              >
                <span>
                  <span className="block text-body">{t(`waiting.${w.kind}`)}</span>
                  <span className="block text-meta text-ink-muted">
                    {t("waiting.oldest", { days: w.oldestDays })}
                  </span>
                </span>
                <span className="font-serif text-title">{w.count}</span>
              </RowLink>
            ))}
          </ul>
        )}
      </Panel>

      <Panel
        title={t("fund.title")}
        aside={
          <Link href="/cashbook" className={quietLink}>
            {t("fund.cashbook")}
          </Link>
        }
      >
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Tile testId="fund-tile" label={t("fund.total")} value={formatRupees(fund.totalPaise)} />
          {split ? (
            <>
              <Tile label={t("fund.cash")} value={formatRupees(split.cashPaise)} />
              <Tile label={t("fund.bank")} value={formatRupees(split.bankPaise)} />
              <Tile label={t("fund.loans")} value={formatRupees(split.loansOutstandingPaise)} />
              <Tile
                label={t("fund.invested")}
                value={formatRupees(await investedTotal(getDb()))}
                href="/investments"
                testId="tile-invested"
              />
            </>
          ) : null}
        </div>
      </Panel>

      {session.role === "chairman" ? <ChangesPanel /> : null}

      <AnnouncementsPanel viewer={viewer} />

      <ClosingPanel viewer={viewer} />

      {chairman ? (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <Tile
              testId="tile-members"
              label={t("chairman.members")}
              value={t("chairman.membersCount", {
                active: chairman.activeMembers,
                total: chairman.totalMembers,
              })}
              href="/members"
            />
            <div className={`${card} space-y-2`} data-testid="tile-progress">
              <p className="text-meta text-ink-muted">{t("chairman.collected")}</p>
              <p className="text-body">
                {t("chairman.collectedOf", {
                  collected: formatRupees(chairman.collectedPaise),
                  expected: formatRupees(chairman.expectedPaise),
                })}
              </p>
              <progress
                max={100}
                value={percent}
                aria-label={t("chairman.collected")}
                className="h-2 w-full accent-accent"
              />
            </div>
          </div>

          {steps.some((s) => !s.done) ? (
            <Panel title={t("chairman.setup")} testId="setup-checklist">
              <ul className={list}>
                {steps.map((step) => (
                  <RowLink key={step.key} href={step.href}>
                    <span>
                      <span className="block text-body">
                        {t(`chairman.${step.key as "opening" | "joined" | "contributions"}`)}
                      </span>
                      {step.note ? (
                        <span className="block text-meta text-ink-muted">{step.note}</span>
                      ) : null}
                    </span>
                    <Badge
                      tone={step.done ? "neutral" : "warn"}
                      icon={step.done ? Check : CircleDashed}
                    >
                      {step.done ? t("chairman.done") : t("chairman.toDo")}
                    </Badge>
                  </RowLink>
                ))}
              </ul>
            </Panel>
          ) : null}

          <Panel title={t("chairman.backup")} testId="backup-card">
            <div className={`${card} space-y-1`}>
              <p className="text-body">
                {chairman.lastExport
                  ? t("chairman.lastExport", { date: dmy(istDate(chairman.lastExport)) })
                  : t("chairman.noExport")}
              </p>
              {chairman.backupDue ? (
                <p className="text-body text-warn">{t("chairman.backupDue")}</p>
              ) : null}
            </div>
          </Panel>
        </>
      ) : null}

      <Panel title={t("alerts.title")} testId="home-alerts">
        {alerts.length === 0 ? (
          <p className="text-body text-ink-muted">{t("alerts.none")}</p>
        ) : (
          <ul className={list}>
            {alerts.map((a) => (
              <RowLink key={a.key} href={a.href}>
                <span className="flex items-center gap-2 text-body">
                  <AlertCircle
                    size={20}
                    strokeWidth={1.75}
                    className="text-warn"
                    aria-hidden="true"
                  />
                  {a.text}
                </span>
              </RowLink>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
