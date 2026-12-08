import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { currentPeriod, monthKey } from "@/lib/dates";
import { getDb } from "@/lib/db/client";
import { monthLabel } from "@/lib/format";
import { toLocale } from "@/lib/i18n";
import { istDate } from "@/lib/services/dues";
import { payableMembers } from "@/lib/services/payment-queries";
import { getSettings } from "@/lib/services/settings";
import { CollectSheet } from "./collect-sheet";

const KEYS = [
  "methodAll",
  "dateLabel",
  "selectAll",
  "paidInFull",
  "dueAmount",
  "arrears",
  "lateFee",
  "refNeeded",
  "refTwice",
  "edit",
  "selected",
  "review",
  "reviewTitle",
  "colMember",
  "colAmount",
  "colMethod",
  "colRef",
  "total",
  "submit",
  "back",
  "checking",
  "confirmTitle",
  "confirmBody",
  "postedNow",
  "confirm",
  "cancel",
  "working",
  "resultTitle",
  "recorded",
  "summary",
  "done",
  "retry",
  "editAmount",
  "editMethod",
  "editReference",
  "editReferenceHint",
  "save",
  "none",
  "errAmount",
  "errDuplicate",
  "errLimit",
  "errReference",
  "errDate",
  "errClosed",
  "errInactive",
  "errFailed",
  "errAll",
] as const;

/** S11: the Cashier's collection sheet. Chairman and Vice Chairman may use it too. */
export default async function CollectPage() {
  const session = await requireSession();
  if (!["chairman", "vice_chairman", "cashier"].includes(session.role)) redirect("/forbidden");

  const [t, rawLocale] = await Promise.all([getTranslations("payments"), getLocale()]);
  const locale = toLocale(rawLocale);
  const now = new Date();
  const db = getDb();
  const [members, settings] = await Promise.all([payableMembers(db, now), getSettings(db)]);
  const thisMonth = monthKey(currentPeriod(now));

  const labels = Object.fromEntries(
    KEYS.map((key) => [key, t.raw(`collect.${key}`) as string]),
  ) as Record<(typeof KEYS)[number], string>;

  return (
    <CollectSheet
      heading={t("collect.title", { month: monthLabel(thisMonth, locale) })}
      thisMonth={thisMonth}
      today={istDate(now)}
      members={members}
      postsImmediately={!settings.requireMemberConfirmation}
      labels={labels}
      methods={{ cash: t("methods.cash"), upi: t("methods.upi"), bank: t("methods.bank") }}
    />
  );
}
