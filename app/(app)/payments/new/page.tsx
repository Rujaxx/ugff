import { redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { getDb } from "@/lib/db/client";
import { toLocale } from "@/lib/i18n";
import { payableMembers } from "@/lib/services/payment-queries";
import { istDate } from "@/lib/services/dues";
import { getSettings } from "@/lib/services/settings";
import { RecordForm } from "./record-form";

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** S10: record one payment. The Cashier does this; the Chairman and Vice Chairman may too. */
export default async function NewPaymentPage({ searchParams }: PageProps<"/payments/new">) {
  const session = await requireSession();
  if (!["chairman", "vice_chairman", "cashier"].includes(session.role)) redirect("/forbidden");

  const [t, rawLocale, query] = await Promise.all([
    getTranslations("payments"),
    getLocale(),
    searchParams,
  ]);
  const now = new Date();
  const db = getDb();
  const [members, settings] = await Promise.all([payableMembers(db, now), getSettings(db)]);
  const asked = first(query.member);
  const memberId = members.some((m) => m.id === asked) ? (asked ?? null) : null;

  const keys = [
    "title",
    "member",
    "memberSearch",
    "noMember",
    "amount",
    "amountHint",
    "method",
    "reference",
    "referenceHint",
    "paidOn",
    "appliedTo",
    "lateFeeLine",
    "splitForFee",
    "inAdvance",
    "nothingOpen",
    "review",
    "confirmTitle",
    "confirmBody",
    "postedNow",
    "confirm",
    "cancel",
    "working",
    "errMember",
    "errAmount",
    "errReference",
    "errDate",
    "errClosed",
    "errDuplicate",
    "errLimit",
    "errInactive",
    "errFailed",
    "split",
    "splitAuto",
    "splitTotal",
    "splitFor",
    "errSplit",
  ] as const;
  const labels = Object.fromEntries(
    keys.map((key) => [
      key,
      // Templates keep their {placeholders}; the form fills them in.
      t.raw(`record.${key}`) as string,
    ]),
  ) as Record<(typeof keys)[number], string>;

  return (
    <RecordForm
      locale={toLocale(rawLocale)}
      members={members}
      initialMemberId={memberId}
      today={istDate(now)}
      postsImmediately={!settings.requireMemberConfirmation}
      labels={labels}
      methods={{ cash: t("methods.cash"), upi: t("methods.upi"), bank: t("methods.bank") }}
    />
  );
}
