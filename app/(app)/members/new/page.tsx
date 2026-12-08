import { isLeader } from "@/lib/auth/roles";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireSession } from "@/lib/auth/server-session";
import { currentPeriod, monthKey } from "@/lib/dates";
import { NewMemberForm } from "./new-member-form";

/** S21 (new): the Chairman adds one member and gets their one-time invite link. */
export default async function NewMemberPage() {
  const session = await requireSession();
  if (!isLeader(session.role)) redirect("/forbidden");

  const t = await getTranslations("members");
  const labels = {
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
    contribution: t("new.contribution"),
    contributionHint: t("new.contributionHint"),
    month: t("new.month"),
    submit: t("new.submit"),
    submitting: t("new.submitting"),
    errName: t("new.errName"),
    errPhone: t("new.errPhone"),
    errEmail: t("new.errEmail"),
    errAmount: t("new.errAmount"),
    errMonth: t("new.errMonth"),
    errPhoneTaken: t("new.errPhoneTaken"),
    errEmailTaken: t("new.errEmailTaken"),
    errFailed: t("new.errFailed"),
    doneTitle: t("new.doneTitle"),
    doneBodyTemplate: t("new.doneBody", { name: "{name}" }),
    addAnother: t("new.addAnother"),
    openMember: t("new.openMember"),
    invite: {
      link: t("invite.link"),
      copy: t("invite.copy"),
      copied: t("invite.copied"),
      copyFailed: t("invite.copyFailed"),
      expiresTemplate: t("invite.expires", { date: "{date}" }),
    },
  };

  return (
    <div className="mx-auto max-w-xl space-y-4">
      <Link href="/members" className="inline-flex min-h-11 items-center text-body underline">
        {t("new.back")}
      </Link>
      <h1 className="font-serif text-title">{t("new.title")}</h1>
      <div className="h-0.5 w-8 bg-accent" aria-hidden="true" />
      <NewMemberForm labels={labels} currentMonth={monthKey(currentPeriod(new Date()))} />
    </div>
  );
}
