import { isLeader } from "@/lib/auth/roles";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { currentPeriod, monthKey } from "@/lib/dates";
import { getDb } from "@/lib/db/client";
import { formatRupees } from "@/lib/money";
import { allRules, resolveAmount } from "@/lib/services/contribution-rules";
import { listMembers } from "@/lib/services/members";
import { ContributionsForm, type ContributionLabels } from "./contributions-form";

const KEYS = [
  "amount",
  "month",
  "members",
  "all",
  "none",
  "review",
  "title",
  "body",
  "confirm",
  "cancel",
  "working",
  "errAmount",
  "errNone",
  "errMany",
  "failed",
  "done",
  "notChanged",
] as const satisfies readonly (keyof ContributionLabels)[];

/** OWN-22: the Chairman changes what many members owe from a chosen month. */
export default async function ContributionsPage() {
  const session = await requireSession();
  if (!isLeader(session.role)) redirect("/forbidden");

  const db = getDb();
  const month = monthKey(currentPeriod(new Date()));
  const t = await getTranslations("members");
  const rules = await allRules(db);
  const people = (await listMembers(db, { viewerRole: "chairman" }))
    .filter((m) => m.status !== "inactive")
    .map((m) => {
      const amount = resolveAmount(rules, m.id, month);
      return {
        id: m.id,
        name: m.name,
        current: amount === null ? t("bulk.noAmount") : formatRupees(amount),
      };
    });
  const labels = Object.fromEntries(
    KEYS.map((key) => [key, t.raw(`bulk.${key}`) as string]),
  ) as unknown as ContributionLabels;

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link href="/members" className="inline-flex min-h-11 items-center text-body underline">
        {t("new.back")}
      </Link>
      <h1 className="font-serif text-title">{t("bulk.heading")}</h1>
      <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
      <p className="text-meta text-ink-muted">{t("bulk.note")}</p>
      <ContributionsForm people={people} labels={labels} currentMonth={month} />
    </div>
  );
}
