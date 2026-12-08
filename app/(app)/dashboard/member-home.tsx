import { getTranslations } from "next-intl/server";
import { Tile } from "@/components/home/parts";
import type { Session } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { formatRupees } from "@/lib/money";
import { memberFigures } from "@/lib/services/member-figures";

/** S03: a member's Home shows eight figures and nothing else. The rest is in the menu. */
export async function MemberHome({ session }: { session: Session }) {
  const t = await getTranslations("home.figures");
  const f = await memberFigures(getDb(), session.memberId, new Date());
  return (
    <>
      <h2 className="font-serif text-lead">{t("title")}</h2>
      <div className="grid grid-cols-2 gap-3" data-testid="member-figures">
        <Tile label={t("balance")} value={formatRupees(f.balancePaise)} testId="fig-balance" />
        <Tile
          label={t("loanTaken")}
          value={formatRupees(f.loanTakenPaise)}
          testId="fig-loan-taken"
        />
        <Tile label={t("emiCount")} value={String(f.pendingEmiCount)} testId="fig-emi-count" />
        <Tile
          label={t("emiAmount")}
          value={formatRupees(f.pendingEmiPaise)}
          testId="fig-emi-amount"
        />
        <Tile
          label={t("contributions")}
          value={formatRupees(f.contributionsPaidPaise)}
          testId="fig-contributions"
        />
        <Tile label={t("applications")} value={String(f.applications)} testId="fig-applications" />
        <Tile label={t("approved")} value={String(f.approved)} testId="fig-approved" />
        <Tile label={t("rejected")} value={String(f.rejected)} testId="fig-rejected" />
      </div>
    </>
  );
}
