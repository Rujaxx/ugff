import { AlertCircle, Check, CircleDashed } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AnnouncementsPanel } from "@/components/announcements/home-panel";
import { ClosingPanel } from "@/components/closing/home-panel";
import { card, list, Panel, quietLink, RowLink, Tile } from "@/components/home/parts";
import { Badge } from "@/components/ui/badge";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { dmy } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import { fundView } from "@/lib/services/cashbook";
import { overdueMembers, ownerOverview, waitingFor } from "@/lib/services/dashboard";
import { duesSummary, istDate } from "@/lib/services/dues";

/** S05 and S06: what is waiting, where the money is, and (Owner) set-up and backup. */
export async function LeaderHome({ session }: { session: Session }) {
  const db = getDb();
  const viewer = { id: session.memberId, role: session.role };
  const now = new Date();
  const t = await getTranslations("home");
  const waiting = await waitingFor(db, viewer, now);
  const fund = await fundView(db, viewer);
  const overdue = await overdueMembers(db, now);
  const summary = await duesSummary(db, { viewer, now });
  const owner = session.role === "owner" ? await ownerOverview(db, viewer, now) : null;
  const split = "cashPaise" in fund ? fund : null;
  const noAmount = summary.noAmountCount ?? 0;
  const alerts = [
    overdue.length > 0
      ? { key: "overdue", href: "/dues", text: t("alerts.overdue", { count: overdue.length }) }
      : null,
    noAmount > 0
      ? { key: "noAmount", href: "/members", text: t("alerts.noAmount", { count: noAmount }) }
      : null,
  ].filter((a) => a !== null);

  const percent =
    owner && owner.expectedPaise > 0
      ? Math.min(100, Math.round((owner.collectedPaise / owner.expectedPaise) * 100))
      : 0;
  const steps = owner
    ? [
        { key: "opening", done: owner.setup.openingBalance, href: "/settings", note: null },
        {
          key: "joined",
          done: owner.setup.everyoneJoined,
          href: "/members",
          note: owner.notJoined > 0 ? t("owner.notJoined", { count: owner.notJoined }) : null,
        },
        { key: "contributions", done: owner.setup.contributions, href: "/members", note: null },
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
            </>
          ) : null}
        </div>
      </Panel>

      <AnnouncementsPanel viewer={viewer} />

      <ClosingPanel viewer={viewer} />

      {owner ? (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <Tile
              testId="tile-members"
              label={t("owner.members")}
              value={t("owner.membersCount", {
                active: owner.activeMembers,
                total: owner.totalMembers,
              })}
              href="/members"
            />
            <div className={`${card} space-y-2`} data-testid="tile-progress">
              <p className="text-meta text-ink-muted">{t("owner.collected")}</p>
              <p className="text-body">
                {t("owner.collectedOf", {
                  collected: formatRupees(owner.collectedPaise),
                  expected: formatRupees(owner.expectedPaise),
                })}
              </p>
              <progress
                max={100}
                value={percent}
                aria-label={t("owner.collected")}
                className="h-2 w-full accent-accent"
              />
            </div>
          </div>

          {steps.some((s) => !s.done) ? (
            <Panel title={t("owner.setup")} testId="setup-checklist">
              <ul className={list}>
                {steps.map((step) => (
                  <RowLink key={step.key} href={step.href}>
                    <span>
                      <span className="block text-body">
                        {t(`owner.${step.key as "opening" | "joined" | "contributions"}`)}
                      </span>
                      {step.note ? (
                        <span className="block text-meta text-ink-muted">{step.note}</span>
                      ) : null}
                    </span>
                    <Badge
                      tone={step.done ? "neutral" : "warn"}
                      icon={step.done ? Check : CircleDashed}
                    >
                      {step.done ? t("owner.done") : t("owner.toDo")}
                    </Badge>
                  </RowLink>
                ))}
              </ul>
            </Panel>
          ) : null}

          <Panel title={t("owner.backup")} testId="backup-card">
            <div className={`${card} space-y-1`}>
              <p className="text-body">
                {owner.lastExport
                  ? t("owner.lastExport", { date: dmy(istDate(owner.lastExport)) })
                  : t("owner.noExport")}
              </p>
              {owner.backupDue ? (
                <p className="text-body text-warn">{t("owner.backupDue")}</p>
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
