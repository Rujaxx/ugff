import { isLeader } from "@/lib/auth/roles";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { Badge } from "@/components/ui/badge";
import { DuesBadge } from "@/components/ui/dues-badge";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { dmy, monthBefore, monthLabel } from "@/lib/format";
import { formatRupees } from "@/lib/money";
import { AppError } from "@/lib/http/errors";
import { currentPeriod, monthKey } from "@/lib/dates";
import { deactivationImpact } from "@/lib/services/member-admin";
import { getMemberDetail, rolesOfMember } from "@/lib/services/members";
import { toLocale } from "@/lib/i18n";
import { AccountAdjust } from "@/components/members/account-adjust";
import { listAdjustments } from "@/lib/services/member-account";
import { MemberActions } from "./member-actions";

type RoleKey = "chairman" | "vice_chairman" | "cashier" | "member";

/** S20: one member. Chairman and Vice Chairman see everything; the Cashier sees header and dues only. */
export default async function MemberDetailPage({
  params,
  searchParams,
}: PageProps<"/members/[id]">) {
  const session = await requireSession();
  if (!["chairman", "vice_chairman", "cashier"].includes(session.role)) redirect("/forbidden");

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const detail = await getMemberDetail(getDb(), { memberId: id, viewerRole: session.role }).catch(
    (error: unknown) => {
      if (error instanceof AppError && error.code === "not_found") notFound();
      throw error;
    },
  );

  const heldRoles = detail.role ? await rolesOfMember(getDb(), id, detail.role) : [];
  const [t, rawLocale, query] = await Promise.all([
    getTranslations("members"),
    getLocale(),
    searchParams,
  ]);
  const locale = toLocale(rawLocale);
  const limited = session.role === "cashier";
  const isChairman = isLeader(session.role);
  // For someone who has already joined, the same one-time link resets the password.
  const resetting = detail.status === "active";
  const adjustments = isChairman
    ? await listAdjustments(getDb(), {
        viewer: { id: session.memberId, role: session.role },
        memberId: id,
      })
    : [];
  const impact = isChairman ? await deactivationImpact(getDb(), id) : null;
  const tabParam = Array.isArray(query.tab) ? query.tab[0] : query.tab;
  const tab = !limited && tabParam === "profile" ? "profile" : "dues";
  const thisMonth = detail.history.find(
    (line) => line.period === monthKey(currentPeriod(new Date())),
  );

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <header className="space-y-2">
        <div className="flex items-start justify-between gap-3">
          <h1 className="font-serif text-title">{detail.name}</h1>
          {isChairman && impact ? (
            <MemberActions
              member={{
                id: detail.id,
                name: detail.name,
                phone: detail.phone,
                email: detail.email ?? null,
                role: detail.role as RoleKey,
                roles: heldRoles as RoleKey[],
                status: detail.status as "active" | "invited" | "inactive",
              }}
              impact={impact}
              currentMonth={monthKey(currentPeriod(new Date()))}
              labels={{
                menu: t("actions.menu"),
                edit: t("actions.edit"),
                changeRole: t("actions.changeRole"),
                deactivate: t("actions.deactivate"),
                reactivate: t("actions.reactivate"),
                newInvite: t(resetting ? "actions.resetPassword" : "actions.newInvite"),
                addContribution: t("actions.addContribution"),
                contributionTitle: t("actions.contributionTitle"),
                contributionAmount: t("actions.contributionAmount"),
                contributionAmountHint: t("actions.contributionAmountHint"),
                contributionMonth: t("actions.contributionMonth"),
                errAmount: t("actions.errAmount"),
                errMonth: t("actions.errMonth"),
                cancel: t("actions.cancel"),
                save: t("actions.save"),
                saving: t("actions.saving"),
                name: t("new.name"),
                phone: t("new.phone"),
                phoneHint: t("new.phoneHint"),
                email: t("new.email"),
                role: t("new.role"),
                roleOptions: {
                  member: t("roles.member"),
                  cashier: t("roles.cashier"),
                  vice_chairman: t("roles.vice_chairman"),
                },
                roleHint: t("actions.roleHint"),
                errName: t("actions.errName"),
                errPhone: t("actions.errPhone"),
                errEmail: t("actions.errEmail"),
                errPhoneTaken: t("actions.errPhoneTaken"),
                errEmailTaken: t("actions.errEmailTaken"),
                errLastRole: t("actions.errLastRole"),
                errLastOwner: t("actions.errLastOwner"),
                errFailed: t("actions.errFailed"),
                editTitle: t("actions.editTitle"),
                roleTitle: t("actions.roleTitle"),
                deactivateTitle: t("actions.deactivateTitle", { name: detail.name }),
                deactivateBody: t("actions.deactivateBody"),
                deactivateWarnTemplate: t("actions.deactivateWarn", { items: "{items}" }),
                loansText: t("actions.deactivateLoans", { count: impact.openLoans }),
                duesText: t("actions.deactivateDues", { count: impact.unpaidDues }),
                deactivateConfirm: t("actions.deactivateConfirm"),
                reactivateTitle: t("actions.reactivateTitle", { name: detail.name }),
                reactivateBody: t("actions.reactivateBody"),
                reactivateConfirm: t("actions.reactivateConfirm"),
                inviteTitle: t(resetting ? "actions.resetTitle" : "actions.inviteTitle", {
                  name: detail.name,
                }),
                inviteBody: t(resetting ? "actions.resetBody" : "actions.inviteBody"),
                inviteCreate: t("actions.inviteCreate"),
                close: t("actions.close"),
                invite: {
                  link: t(resetting ? "invite.resetLink" : "invite.link"),
                  copy: t("invite.copy"),
                  copied: t("invite.copied"),
                  copyFailed: t("invite.copyFailed"),
                  expiresTemplate: t("invite.expires", { date: "{date}" }),
                },
              }}
            />
          ) : null}
        </div>
        <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
        <div className="flex flex-wrap items-center gap-2">
          {heldRoles.map((role) => (
            <Badge key={role}>{t(`roles.${role as RoleKey}`)}</Badge>
          ))}
          {detail.status ? (
            <Badge tone={detail.status === "active" ? "ok" : "warn"}>
              {t(`status.${detail.status as "active" | "invited" | "inactive"}`)}
            </Badge>
          ) : null}
        </div>
        <a
          href={`tel:${detail.phone}`}
          aria-label={t("detail.callNow", { name: detail.name })}
          className="inline-flex min-h-11 items-center text-lead text-accent underline"
        >
          {detail.phone}
        </a>
        {detail.email ? (
          <p className="text-body text-ink-muted">
            <a href={`mailto:${detail.email}`} className="underline">
              {detail.email}
            </a>
          </p>
        ) : null}
        {detail.noAmount ? (
          <p
            role="status"
            className="rounded-card border border-warn px-3 py-2 text-body text-warn"
          >
            {t("warn.noAmountNote")}
          </p>
        ) : null}
        {limited ? <p className="text-meta text-ink-muted">{t("detail.limitedNote")}</p> : null}
      </header>

      {!limited ? (
        <nav aria-label={t("detail.tabs")} className="flex gap-2">
          {(["dues", "profile"] as const).map((key) => (
            <Link
              key={key}
              href={key === "dues" ? `/members/${id}` : `/members/${id}?tab=${key}`}
              aria-current={tab === key ? "page" : undefined}
              className={`inline-flex min-h-11 flex-1 items-center justify-center rounded-card border text-body ${
                tab === key ? "border-accent bg-accent-soft font-medium" : "border-line"
              }`}
            >
              {key === "dues" ? t("detail.tabDues") : t("detail.tabProfile")}
            </Link>
          ))}
        </nav>
      ) : null}

      {tab === "dues" ? (
        <section className="space-y-4" aria-label={t("detail.tabDues")}>
          <div className="space-y-2 rounded-card border border-line p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-serif text-lead">{t("detail.thisMonth")}</h2>
              <DuesBadge state={detail.dues} label={t(`dues.${detail.dues}`)} />
            </div>
            {thisMonth ? (
              <dl className="space-y-1 text-body">
                <div className="flex justify-between">
                  <dt>{t("detail.amountDue")}</dt>
                  <dd>{formatRupees(thisMonth.amountDuePaise)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>{t("detail.paid")}</dt>
                  <dd>{formatRupees(thisMonth.paidPaise)}</dd>
                </div>
                <div className="flex justify-between font-medium">
                  <dt>{t("detail.balance")}</dt>
                  <dd>
                    {formatRupees(Math.max(0, thisMonth.amountDuePaise - thisMonth.paidPaise))}
                  </dd>
                </div>
              </dl>
            ) : null}
          </div>

          {isChairman ? (
            <div className="space-y-2">
              <AccountAdjust
                memberId={detail.id}
                labels={
                  Object.fromEntries(
                    [
                      "open",
                      "title",
                      "add",
                      "deduct",
                      "direction",
                      "amount",
                      "account",
                      "cash",
                      "bank",
                      "reason",
                      "save",
                      "cancel",
                      "working",
                      "errAmount",
                      "errReason",
                      "errFunds",
                      "errFailed",
                    ].map((k) => [k, t(`detail.adjust.${k}` as never)]),
                  ) as never
                }
              />
              {adjustments.length > 0 ? (
                <ul className="divide-y divide-line rounded-card border border-line">
                  {adjustments.map((a) => (
                    <li key={a.id} className="px-4 py-3 text-body">
                      <div className="flex justify-between gap-2">
                        <span>
                          {a.direction === "credit"
                            ? t("detail.adjust.added")
                            : t("detail.adjust.deducted")}{" "}
                          {formatRupees(a.amountPaise)}
                        </span>
                        <span className="text-meta text-ink-muted">
                          {dmy(a.createdAt.toISOString().slice(0, 10))}
                        </span>
                      </div>
                      <p className="text-meta text-ink-muted">
                        {a.reason} · {t("detail.adjust.by", { name: a.byName })}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          <h2 className="font-serif text-lead">{t("detail.history")}</h2>
          {detail.history.length === 0 ? (
            <p className="text-body text-ink-muted">{t("detail.historyEmpty")}</p>
          ) : (
            <ul className="divide-y divide-line rounded-card border border-line">
              {detail.history.map((line) => (
                <li key={line.period} className="flex items-center justify-between gap-2 px-4 py-3">
                  <div>
                    <p className="text-body font-medium">{monthLabel(line.period, locale)}</p>
                    <p className="text-meta text-ink-muted">
                      {formatRupees(line.paidPaise)} / {formatRupees(line.amountDuePaise)}
                    </p>
                  </div>
                  <DuesBadge state={line.badge} label={t(`dues.${line.badge}`)} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <section className="space-y-4" aria-label={t("detail.tabProfile")}>
          <dl className="divide-y divide-line rounded-card border border-line">
            {[
              [t("detail.phone"), detail.phone],
              [t("detail.email"), detail.email ?? t("detail.noEmail")],
              [t("detail.language"), detail.language === "hi" ? "हिन्दी" : "English"],
              [t("detail.joined"), detail.joinedOn ? dmy(detail.joinedOn) : t("detail.notJoined")],
            ].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3 px-4 py-3">
                <dt className="text-ink-muted">{label}</dt>
                <dd className="text-right">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="space-y-2">
            <h2 className="font-serif text-lead">{t("detail.contribution")}</h2>
            {detail.contribution && detail.contribution.length > 0 ? (
              <ul className="space-y-1 text-body">
                {detail.contribution.map((step, i, all) => {
                  const next = all[i + 1];
                  return (
                    <li key={step.from}>
                      {next
                        ? t("detail.until", {
                            amount: formatRupees(step.amountPaise),
                            month: monthLabel(monthBefore(next.from), locale),
                          })
                        : t("detail.from", {
                            amount: formatRupees(step.amountPaise),
                            month: monthLabel(step.from, locale),
                          })}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-body text-ink-muted">{t("detail.contributionNone")}</p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
